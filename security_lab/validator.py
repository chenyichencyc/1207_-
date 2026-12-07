"""獨立防禦性安全驗證模組 (Security Lab Teaching Module).

針對本專案靜態安全審查所發現之弱點，提供可單獨測試與複用的防禦性驗證函式，
不修改原始網站主程式與正式資料庫。
"""

from __future__ import annotations

from datetime import date
import html
import re
from urllib.parse import urlparse, parse_qs

TAIWAN_CITIES: tuple[str, ...] = (
    "基隆市",
    "臺北市",
    "新北市",
    "桃園市",
    "新竹市",
    "新竹縣",
    "苗栗縣",
    "臺中市",
    "彰化縣",
    "南投縣",
    "雲林縣",
    "嘉義市",
    "嘉義縣",
    "臺南市",
    "高雄市",
    "屏東縣",
    "宜蘭縣",
    "花蓮縣",
    "臺東縣",
    "澎湖縣",
    "金門縣",
    "連江縣",
)

_TAIWAN_CITY_SET = frozenset(TAIWAN_CITIES)
_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_MAX_CITY_LEN = 16

_AUTH_QUERY_RE = re.compile(r"(Authorization=)[^&\s]+", re.IGNORECASE)
_DB_CRED_RE = re.compile(r"(postgres(?:ql)?://[^:\s/]+:)[^@\s]+(@)", re.IGNORECASE)


class ValidationError(ValueError):
    """輸入驗證或安全設定檢查失敗時擲出之例外。"""


def normalize_city_name(raw_city: str) -> str:
    """正規化台灣縣市名稱（例如將開頭「台」轉為「臺」，「桃園縣」轉為「桃園市」）。"""
    if not isinstance(raw_city, str):
        raise ValidationError("縣市參數必須為字串")

    cleaned = raw_city.strip()
    if not cleaned:
        raise ValidationError("縣市名稱不可為空")
    if len(cleaned) > _MAX_CITY_LEN:
        raise ValidationError("縣市名稱長度超過允許上限")

    if cleaned == "桃園縣":
        cleaned = "桃園市"
    if cleaned.startswith("台"):
        cleaned = "臺" + cleaned[1:]
    return cleaned


def validate_city(raw_city: str) -> str:
    """使用官方 22 縣市白名單驗證 `city` 查詢參數，防範無效 DB 查詢與錯誤反射。"""
    normalized = normalize_city_name(raw_city)
    if normalized not in _TAIWAN_CITY_SET:
        raise ValidationError("不支援的縣市名稱，請使用台灣 22 縣市官方名稱")
    return normalized


def validate_forecast_date(raw_date: str) -> str:
    """嚴格驗證 `date` 查詢參數格式與真實曆法日期 (YYYY-MM-DD)。"""
    if not isinstance(raw_date, str):
        raise ValidationError("日期參數必須為字串")

    cleaned = raw_date.strip()
    if not _DATE_PATTERN.match(cleaned):
        raise ValidationError("日期格式無效，請使用 YYYY-MM-DD 格式")

    try:
        date.fromisoformat(cleaned)
    except ValueError as exc:
        raise ValidationError("日期非有效之曆法日期") from exc

    return cleaned


def validate_weather_query(
    *,
    forecast_date: str | None = None,
    city: str | None = None,
) -> tuple[str, str]:
    """驗證 /api/weather 的查詢參數互斥性與內容合法性，回傳 (查詢類型, 正規化值)。"""
    if forecast_date is not None and city is not None:
        raise ValidationError("不可同時提供 date 與 city 參數")
    if forecast_date is None and city is None:
        raise ValidationError("必須提供 date 或 city 查詢參數")

    if forecast_date is not None:
        return ("date", validate_forecast_date(forecast_date))
    return ("city", validate_city(city or ""))


def escape_html_text(value: object) -> str:
    """對即將插入 Leaflet / Folium HTML 模板之文字執行嚴格 HTML 跳脫，防禦 DOM XSS。"""
    if value is None:
        return ""
    return html.escape(str(value), quote=True)


def validate_postgres_dsn(database_url: str, *, allow_local_insecure: bool = False) -> str:
    """驗證 PostgreSQL 連線字串之主機名稱與 TLS 安全設定，避免誤停用憑證驗證。"""
    if not isinstance(database_url, str) or not database_url.strip():
        raise ValidationError("DATABASE_URL 不可為空")

    parsed = urlparse(database_url.strip())
    if parsed.scheme not in ("postgres", "postgresql"):
        raise ValidationError("僅允許 postgres 或 postgresql 連線協定")

    hostname = (parsed.hostname or "").lower()
    if not hostname:
        raise ValidationError("DATABASE_URL 缺少有效主機名稱")

    is_loopback = hostname in ("localhost", "127.0.0.1", "::1")
    query_params = parse_qs(parsed.query)
    sslmode_values = [v.lower() for v in query_params.get("sslmode", [])]

    if not is_loopback:
        if "disable" in sslmode_values or "allow" in sslmode_values or "prefer" in sslmode_values:
            raise ValidationError("遠端資料庫不可停用或降級 TLS 連線")
        if sslmode_values and not any(m in ("require", "verify-ca", "verify-full") for m in sslmode_values):
            raise ValidationError("遠端資料庫 sslmode 設定無效")
    elif not allow_local_insecure and "disable" in sslmode_values:
        raise ValidationError("目前設定不允許停用 TLS")

    return database_url.strip()


def redact_secrets(message: str) -> str:
    """遮罩錯誤訊息或日誌中可能洩漏的 CWA API Key 與資料庫密碼。"""
    if not isinstance(message, str):
        return ""
    masked = _AUTH_QUERY_RE.sub(r"\1[REDACTED]", message)
    masked = _DB_CRED_RE.sub(r"\1[REDACTED]\2", masked)
    return masked
