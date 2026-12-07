import { TAIWAN_CITIES } from "../types/weather";

const TAIWAN_CITY_SET = new Set<string>(TAIWAN_CITIES);
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CITY_LENGTH = 16;

/**
 * 正規化並以白名單驗證台灣 22 縣市名稱 (修正 VULN-03)
 */
export function normalizeAndValidateCity(rawCity: string): string | null {
  if (typeof rawCity !== "string") return null;
  const trimmed = rawCity.trim();
  if (!trimmed || trimmed.length > MAX_CITY_LENGTH) {
    return null;
  }

  let normalized = trimmed;
  if (normalized === "桃園縣") {
    normalized = "桃園市";
  }
  normalized = normalized.replace(/^台/, "臺");

  return TAIWAN_CITY_SET.has(normalized) ? normalized : null;
}

/**
 * 嚴格驗證 YYYY-MM-DD 格式與真實曆法日期 (修正 VULN-03)
 */
export function isValidCalendarDate(rawDate: string): boolean {
  if (typeof rawDate !== "string") return false;
  const trimmed = rawDate.trim();
  if (!DATE_REGEX.test(trimmed)) return false;

  const [yearStr, monthStr, dayStr] = trimmed.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * 遮罩錯誤訊息與日誌中可能包含的 CWA API Key 與資料庫密碼 (修正 VULN-06)
 */
export function redactSecrets(message: string): string {
  if (!message) return "";
  return message
    .replace(/(Authorization=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi, "$1[REDACTED]$2");
}

/**
 * 依連線字串精確判斷是否為本機 loopback，遠端一律強制驗證 TLS 憑證 (修正 VULN-02)
 */
export function resolvePgSslConfig(
  databaseUrl: string,
  isProduction: boolean
): false | { rejectUnauthorized: true; ca?: string } {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl.trim());
  } catch {
    throw new Error("DATABASE_URL 格式無效");
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLoopback =
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();

  if (!isLoopback) {
    if (sslMode === "disable" || sslMode === "allow" || sslMode === "prefer") {
      throw new Error("遠端資料庫連線不可停用或降級 TLS");
    }
    const ca = process.env.PG_CA_CERT?.replace(/\\n/g, "\n");
    return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true };
  }

  if (!isProduction && sslMode === "disable") {
    return false;
  }

  return isProduction ? { rejectUnauthorized: true } : false;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKETS = 2000;

/**
 * 固定視窗速率限制器，防止單一來源大量請求耗盡上游配額與連線池 (修正 VULN-05)
 */
export function checkRateLimit(
  clientKey: string,
  limit = 60,
  windowMs = 60_000,
  now = Date.now()
): { allowed: boolean; remaining: number; retryAfterSec: number } {
  if (rateBuckets.size >= MAX_RATE_BUCKETS) {
    for (const [k, b] of rateBuckets.entries()) {
      if (b.resetAt <= now) {
        rateBuckets.delete(k);
      }
    }
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey !== undefined) {
        rateBuckets.delete(oldestKey);
      }
    }
  }

  const existing = rateBuckets.get(clientKey);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(clientKey, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, limit - 1),
      retryAfterSec: Math.ceil(windowMs / 1000),
    };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}
