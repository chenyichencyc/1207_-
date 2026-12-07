import { NextRequest, NextResponse } from "next/server";
import {
  getForecastsByDate,
  getForecastsByCity,
  upsertForecastRecords,
} from "@/lib/database";
import { fetchCwaForecasts, ParsedCwaRecord } from "@/lib/cwa";
import { ForecastRecord, WeatherApiResponse } from "@/types/weather";
import {
  checkRateLimit,
  isValidCalendarDate,
  normalizeAndValidateCity,
  redactSecrets,
} from "@/lib/security";

export const runtime = "nodejs";

let cwaCache: { records: ParsedCwaRecord[]; timestamp: number } | null = null;
let inFlightCwaFetch: Promise<ParsedCwaRecord[]> | null = null;
const CWA_CACHE_TTL_MS = 5 * 60 * 1000;

function extractClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp ? realIp.slice(0, 64) : "local";
}

function toForecastRecord(r: ParsedCwaRecord, index: number): ForecastRecord {
  return {
    id: index + 1,
    city: r.city,
    forecastStart: r.forecastStart,
    forecastEnd: r.forecastEnd,
    forecastDate: r.forecastDate,
    minTemp: r.minTemp,
    maxTemp: r.maxTemp,
    avgTemp: r.avgTemp,
    weatherDescription: r.weatherDescription,
    rainProbability: r.rainProbability,
    sourceUpdatedAt: r.sourceUpdatedAt,
    createdAt: r.sourceUpdatedAt,
  };
}

async function getOrFetchCwaRecords(): Promise<ParsedCwaRecord[] | null> {
  const now = Date.now();
  if (cwaCache && now - cwaCache.timestamp < CWA_CACHE_TTL_MS) {
    return cwaCache.records;
  }

  const cwaApiKey = process.env.CWA_API_KEY?.trim();
  if (!cwaApiKey) {
    return null;
  }

  if (!inFlightCwaFetch) {
    inFlightCwaFetch = fetchCwaForecasts(cwaApiKey)
      .then((freshRecords) => {
        if (freshRecords && freshRecords.length > 0) {
          cwaCache = { records: freshRecords, timestamp: Date.now() };
          Promise.race([
            upsertForecastRecords(freshRecords),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error("Database upsert timeout")), 3000)
            ),
          ]).catch((err) => {
            console.warn(
              "Best-effort DB upsert notice (non-fatal):",
              redactSecrets((err as Error).message)
            );
          });
        }
        return freshRecords;
      })
      .finally(() => {
        inFlightCwaFetch = null;
      });
  }

  try {
    return await inFlightCwaFetch;
  } catch (err) {
    console.warn(
      "CWA API fetch failed, falling back to database cache:",
      redactSecrets((err as Error).message)
    );
    return null;
  }
}

export async function GET(request: NextRequest) {
  // 1. 速率限制防護 (修正 VULN-05)
  const clientIp = extractClientIp(request);
  const rate = checkRateLimit(clientIp, 60, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "請求過於頻繁，請稍後再試" },
      {
        status: 429,
        headers: {
          "Retry-After": String(rate.retryAfterSec),
          "X-RateLimit-Remaining": "0",
        },
      }
    );
  }

  const searchParams = request.nextUrl.searchParams;
  const dateParam = searchParams.get("date");
  const cityParam = searchParams.get("city");

  // 2. 參數互斥與嚴格白名單驗證 (修正 VULN-03)
  if (dateParam !== null && cityParam !== null) {
    return NextResponse.json(
      { error: "不可同時提供 date 與 city 參數" },
      { status: 400 }
    );
  }

  if (dateParam === null && cityParam === null) {
    return NextResponse.json(
      { error: "必須提供 date 或 city 查詢參數 (例如: ?date=2026-09-21 或 ?city=臺北市)" },
      { status: 400 }
    );
  }

  let validatedDate: string | null = null;
  if (dateParam !== null) {
    if (!isValidCalendarDate(dateParam)) {
      return NextResponse.json(
        { error: "日期格式或曆法日期無效，請使用有效之 YYYY-MM-DD 日期" },
        { status: 400 }
      );
    }
    validatedDate = dateParam.trim();
  }

  let validatedCity: string | null = null;
  if (cityParam !== null) {
    validatedCity = normalizeAndValidateCity(cityParam);
    if (!validatedCity) {
      return NextResponse.json(
        { error: "無效的縣市名稱，僅支援台灣 22 縣市官方名稱" },
        { status: 400 }
      );
    }
  }

  const baseHeaders = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=60",
    "X-RateLimit-Remaining": String(rate.remaining),
  };

  // 3. CWA 直接優先策略 (含並發去重與 5 分鐘快取)
  const cwaRecords = await getOrFetchCwaRecords();

  if (cwaRecords && cwaRecords.length > 0) {
    if (validatedDate) {
      const filtered = cwaRecords.filter((r) => r.forecastDate === validatedDate);
      if (filtered.length === 0) {
        return NextResponse.json(
          { error: `找不到日期為 ${validatedDate} 的預報資料` },
          { status: 404 }
        );
      }
      const responseBody: WeatherApiResponse = {
        source: "cwa",
        count: filtered.length,
        data: filtered.map(toForecastRecord),
      };
      return NextResponse.json(responseBody, { headers: baseHeaders });
    }

    if (validatedCity) {
      const filtered = cwaRecords.filter((r) => r.city === validatedCity);
      if (filtered.length === 0) {
        return NextResponse.json(
          { error: `找不到縣市為「${validatedCity}」的預報資料` },
          { status: 404 }
        );
      }
      const responseBody: WeatherApiResponse = {
        source: "cwa",
        count: filtered.length,
        data: filtered.map(toForecastRecord),
      };
      return NextResponse.json(responseBody, { headers: baseHeaders });
    }
  }

  // 4. 資料庫備援查詢
  try {
    if (validatedDate) {
      const dbRecords = await getForecastsByDate(validatedDate);
      if (dbRecords && dbRecords.length > 0) {
        const responseBody: WeatherApiResponse = {
          source: "database-cache",
          count: dbRecords.length,
          data: dbRecords,
        };
        return NextResponse.json(responseBody, { headers: baseHeaders });
      }
    }

    if (validatedCity) {
      const dbRecords = await getForecastsByCity(validatedCity);
      if (dbRecords && dbRecords.length > 0) {
        const responseBody: WeatherApiResponse = {
          source: "database-cache",
          count: dbRecords.length,
          data: dbRecords,
        };
        return NextResponse.json(responseBody, { headers: baseHeaders });
      }
    }
  } catch (err) {
    console.warn(
      "Database fallback query failed:",
      redactSecrets((err as Error).message)
    );
  }

  return NextResponse.json(
    { error: "天氣資料服務暫時無法使用 (CWA 與資料庫備援皆無法取得資料)" },
    { status: 503 }
  );
}
