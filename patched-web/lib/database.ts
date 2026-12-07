import Database from "better-sqlite3";
import { Pool } from "pg";
import fs from "fs";
import path from "path";
import { ForecastRecord } from "@/types/weather";
import { ParsedCwaRecord } from "@/lib/cwa";
import { redactSecrets, resolvePgSslConfig } from "@/lib/security";

interface RawDbRow {
  id: number;
  city: string;
  forecast_start: string;
  forecast_end: string;
  forecast_date: string;
  min_temp: number | string;
  max_temp: number | string;
  avg_temp: number | string;
  weather_description: string;
  rain_probability: number | null;
  source_updated_at: string | null;
  created_at: string;
}

// 獨立使用 patched-web/data/weather.db，絕不寫入或改動原專案正式資料庫
const PATCHED_DB_PATH = path.resolve(process.cwd(), "data", "weather.db");
const READONLY_PARENT_DB_PATH = path.resolve(process.cwd(), "..", "data", "weather.db");

const DATABASE_URL = process.env.DATABASE_URL;
const isProduction = process.env.NODE_ENV === "production" || process.env.VERCEL === "1";

let pgPool: Pool | null = null;
if (DATABASE_URL && DATABASE_URL.trim().length > 0) {
  try {
    const sslConfig = resolvePgSslConfig(DATABASE_URL, isProduction);
    pgPool = new Pool({
      connectionString: DATABASE_URL,
      ssl: sslConfig,
      max: 5,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
    });
  } catch (err) {
    console.error("Invalid DATABASE_URL security configuration:", redactSecrets((err as Error).message));
  }
}

function getReadableSqlitePath(): string | null {
  if (fs.existsSync(PATCHED_DB_PATH)) {
    return PATCHED_DB_PATH;
  }
  if (!isProduction && fs.existsSync(READONLY_PARENT_DB_PATH)) {
    return READONLY_PARENT_DB_PATH;
  }
  return null;
}

export async function getDatabaseStatus(): Promise<{
  ready: boolean;
  isProduction: boolean;
  hasDatabaseUrl: boolean;
  error?: string;
}> {
  const hasDatabaseUrl = Boolean(DATABASE_URL && DATABASE_URL.trim().length > 0);

  if (isProduction) {
    if (!hasDatabaseUrl || !pgPool) {
      return {
        ready: false,
        isProduction: true,
        hasDatabaseUrl,
        error: "缺少有效之雲端資料庫連線設定",
      };
    }

    try {
      const client = await pgPool.connect();
      client.release();
      return {
        ready: true,
        isProduction: true,
        hasDatabaseUrl: true,
      };
    } catch (err) {
      const error = err as Error & { code?: string };
      console.error(
        "Database connection failure:",
        error.code || error.name,
        redactSecrets(error.message)
      );
      return {
        ready: false,
        isProduction: true,
        hasDatabaseUrl: true,
        error: "雲端資料庫連線失敗",
      };
    }
  }

  if (hasDatabaseUrl && pgPool) {
    try {
      const client = await pgPool.connect();
      client.release();
      return {
        ready: true,
        isProduction: false,
        hasDatabaseUrl: true,
      };
    } catch {
      // 本機開發環境連線失敗可退回唯讀 SQLite
    }
  }

  if (getReadableSqlitePath()) {
    return {
      ready: true,
      isProduction: false,
      hasDatabaseUrl,
    };
  }

  return {
    ready: false,
    isProduction: false,
    hasDatabaseUrl,
    error: "資料庫尚未初始化",
  };
}

function formatRow(row: RawDbRow): ForecastRecord {
  return {
    id: Number(row.id),
    city: row.city,
    forecastStart: row.forecast_start,
    forecastEnd: row.forecast_end,
    forecastDate: row.forecast_date,
    minTemp: Number(row.min_temp),
    maxTemp: Number(row.max_temp),
    avgTemp: Number(row.avg_temp),
    weatherDescription: row.weather_description,
    rainProbability: row.rain_probability !== null ? Number(row.rain_probability) : null,
    sourceUpdatedAt: row.source_updated_at ? String(row.source_updated_at) : null,
    createdAt: String(row.created_at),
  };
}

export async function upsertForecastRecords(records: ParsedCwaRecord[]): Promise<number> {
  if (records.length === 0) return 0;

  if (pgPool) {
    const client = await pgPool.connect();
    try {
      await client.query("BEGIN");
      const upsertSql = `
        INSERT INTO forecasts (
          city, forecast_start, forecast_end, forecast_date,
          min_temp, max_temp, avg_temp, weather_description,
          rain_probability, source_updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (city, forecast_start, forecast_end) DO UPDATE SET
          forecast_date = EXCLUDED.forecast_date,
          min_temp = EXCLUDED.min_temp,
          max_temp = EXCLUDED.max_temp,
          avg_temp = EXCLUDED.avg_temp,
          weather_description = EXCLUDED.weather_description,
          rain_probability = EXCLUDED.rain_probability,
          source_updated_at = EXCLUDED.source_updated_at;
      `;

      for (const r of records) {
        await client.query(upsertSql, [
          r.city,
          r.forecastStart,
          r.forecastEnd,
          r.forecastDate,
          r.minTemp,
          r.maxTemp,
          r.avgTemp,
          r.weatherDescription,
          r.rainProbability,
          r.sourceUpdatedAt,
        ]);
      }
      await client.query("COMMIT");
      return records.length;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  if (isProduction) {
    throw new Error("Missing valid DATABASE_URL in production environment");
  }

  // 僅寫入 patched-web 自有的 SQLite 資料庫，絕不改動原專案的 ../data/weather.db
  if (fs.existsSync(PATCHED_DB_PATH)) {
    const db = new Database(PATCHED_DB_PATH);
    try {
      const stmt = db.prepare(`
        INSERT INTO forecasts (
          city, forecast_start, forecast_end, forecast_date,
          min_temp, max_temp, avg_temp, weather_description,
          rain_probability, source_updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(city, forecast_start, forecast_end) DO UPDATE SET
          forecast_date = excluded.forecast_date,
          min_temp = excluded.min_temp,
          max_temp = excluded.max_temp,
          avg_temp = excluded.avg_temp,
          weather_description = excluded.weather_description,
          rain_probability = excluded.rain_probability,
          source_updated_at = excluded.source_updated_at;
      `);

      const insertMany = db.transaction((rows: ParsedCwaRecord[]) => {
        for (const r of rows) {
          stmt.run(
            r.city,
            r.forecastStart,
            r.forecastEnd,
            r.forecastDate,
            r.minTemp,
            r.maxTemp,
            r.avgTemp,
            r.weatherDescription,
            r.rainProbability,
            r.sourceUpdatedAt
          );
        }
      });

      insertMany(records);
      return records.length;
    } finally {
      db.close();
    }
  }

  return 0;
}

export async function getForecastsByDate(date: string): Promise<ForecastRecord[]> {
  if (pgPool) {
    const res = await pgPool.query<RawDbRow>(
      `SELECT id, city, forecast_start, forecast_end, forecast_date,
              min_temp, max_temp, avg_temp, weather_description,
              rain_probability, source_updated_at, created_at
       FROM forecasts
       WHERE forecast_date = $1
       ORDER BY city ASC, forecast_start ASC`,
      [date]
    );
    return res.rows.map(formatRow);
  }

  if (isProduction) {
    return [];
  }

  const sqlitePath = getReadableSqlitePath();
  if (sqlitePath) {
    const db = new Database(sqlitePath, { readonly: true, fileMustExist: true });
    try {
      const stmt = db.prepare<[string], RawDbRow>(`
        SELECT id, city, forecast_start, forecast_end, forecast_date,
               min_temp, max_temp, avg_temp, weather_description,
               rain_probability, source_updated_at, created_at
        FROM forecasts
        WHERE forecast_date = ?
        ORDER BY city ASC, forecast_start ASC
      `);
      const rows = stmt.all(date);
      return rows.map(formatRow);
    } finally {
      db.close();
    }
  }

  return [];
}

export async function getForecastsByCity(city: string): Promise<ForecastRecord[]> {
  if (pgPool) {
    const res = await pgPool.query<RawDbRow>(
      `SELECT id, city, forecast_start, forecast_end, forecast_date,
              min_temp, max_temp, avg_temp, weather_description,
              rain_probability, source_updated_at, created_at
       FROM forecasts
       WHERE city = $1
       ORDER BY forecast_start ASC`,
      [city]
    );
    return res.rows.map(formatRow);
  }

  if (isProduction) {
    return [];
  }

  const sqlitePath = getReadableSqlitePath();
  if (sqlitePath) {
    const db = new Database(sqlitePath, { readonly: true, fileMustExist: true });
    try {
      const stmt = db.prepare<[string], RawDbRow>(`
        SELECT id, city, forecast_start, forecast_end, forecast_date,
               min_temp, max_temp, avg_temp, weather_description,
               rain_probability, source_updated_at, created_at
        FROM forecasts
        WHERE city = ?
        ORDER BY forecast_start ASC
      `);
      const rows = stmt.all(city);
      return rows.map(formatRow);
    } finally {
      db.close();
    }
  }

  return [];
}
