"""針對 security_lab/validator.py 的防禦性單元測試。"""

import unittest

from security_lab.validator import (
    TAIWAN_CITIES,
    ValidationError,
    escape_html_text,
    redact_secrets,
    validate_city,
    validate_forecast_date,
    validate_postgres_dsn,
    validate_weather_query,
)


class TestCityValidation(unittest.TestCase):
    def test_accepts_all_official_cities_and_tai_normalization(self) -> None:
        for city in TAIWAN_CITIES:
            self.assertEqual(validate_city(city), city)
        self.assertEqual(validate_city("台北市"), "臺北市")
        self.assertEqual(validate_city("  台中市 "), "臺中市")
        self.assertEqual(validate_city("桃園縣"), "桃園市")

    def test_rejects_arbitrary_or_oversized_city(self) -> None:
        invalid_inputs = [
            "",
            "   ",
            "不存在的城市",
            "臺北市' OR '1'='1",
            "<script>alert(1)</script>",
            "臺" * 30,
        ]
        for raw in invalid_inputs:
            with self.assertRaises(ValidationError):
                validate_city(raw)


class TestDateValidation(unittest.TestCase):
    def test_accepts_valid_calendar_date(self) -> None:
        self.assertEqual(validate_forecast_date("2026-10-12"), "2026-10-12")
        self.assertEqual(validate_forecast_date(" 2024-02-29 "), "2024-02-29")

    def test_rejects_invalid_format_or_nonexistent_calendar_date(self) -> None:
        invalid_dates = [
            "2026-2-3",
            "2026/10/12",
            "2026-02-30",
            "2026-99-99",
            "2025-02-29",
            "2026-10-12; DROP TABLE forecasts;",
        ]
        for raw in invalid_dates:
            with self.assertRaises(ValidationError):
                validate_forecast_date(raw)


class TestWeatherQueryValidation(unittest.TestCase):
    def test_enforces_mutual_exclusivity(self) -> None:
        self.assertEqual(
            validate_weather_query(forecast_date="2026-10-12"),
            ("date", "2026-10-12"),
        )
        self.assertEqual(
            validate_weather_query(city="台東縣"),
            ("city", "臺東縣"),
        )
        with self.assertRaises(ValidationError):
            validate_weather_query()
        with self.assertRaises(ValidationError):
            validate_weather_query(forecast_date="2026-10-12", city="臺北市")


class TestHtmlEscaping(unittest.TestCase):
    def test_escapes_html_metacharacters_for_map_popup(self) -> None:
        unsafe = '<img src=x onerror="alert(1)"> & \'test\''
        escaped = escape_html_text(unsafe)
        self.assertNotIn("<", escaped)
        self.assertNotIn(">", escaped)
        self.assertIn("&lt;img", escaped)
        self.assertIn("&quot;alert(1)&quot;", escaped)
        self.assertIn("&#x27;test&#x27;", escaped)
        self.assertIn("&amp;", escaped)


class TestPostgresDsnValidation(unittest.TestCase):
    def test_accepts_remote_tls_dsn(self) -> None:
        dsn = "postgresql://user:pass@db.example.supabase.co:5432/postgres?sslmode=verify-full"
        self.assertEqual(validate_postgres_dsn(dsn), dsn)

    def test_rejects_disabled_tls_and_localhost_substring_trick(self) -> None:
        tricky_remote = "postgresql://user:pass@localhost.attacker.example:5432/postgres?sslmode=disable"
        with self.assertRaises(ValidationError):
            validate_postgres_dsn(tricky_remote, allow_local_insecure=True)

        remote_disabled = "postgresql://user:pass@db.example.supabase.co:5432/postgres?sslmode=disable"
        with self.assertRaises(ValidationError):
            validate_postgres_dsn(remote_disabled)

    def test_allows_true_loopback_only_when_explicitly_enabled(self) -> None:
        local_dsn = "postgresql://user:pass@localhost:5432/weather?sslmode=disable"
        with self.assertRaises(ValidationError):
            validate_postgres_dsn(local_dsn, allow_local_insecure=False)
        self.assertEqual(validate_postgres_dsn(local_dsn, allow_local_insecure=True), local_dsn)


class TestSecretRedaction(unittest.TestCase):
    def test_redacts_cwa_key_and_database_password(self) -> None:
        raw_log = (
            "Request to https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-D0047-091"
            "?Authorization=CWA-SECRET-12345&format=JSON failed; "
            "db postgresql://postgres:SuperSecretPwd@db.example.supabase.co:5432/postgres"
        )
        cleaned = redact_secrets(raw_log)
        self.assertNotIn("CWA-SECRET-12345", cleaned)
        self.assertNotIn("SuperSecretPwd", cleaned)
        self.assertIn("Authorization=[REDACTED]", cleaned)
        self.assertIn("postgresql://postgres:[REDACTED]@db.example.supabase.co", cleaned)


if __name__ == "__main__":
    unittest.main()
