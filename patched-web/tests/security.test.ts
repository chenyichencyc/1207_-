import assert from "node:assert/strict";
import test from "node:test";
import {
  checkRateLimit,
  isValidCalendarDate,
  normalizeAndValidateCity,
  redactSecrets,
  resolvePgSslConfig,
} from "../lib/security";

test("normalizeAndValidateCity accepts official 22 cities and rejects invalid values", () => {
  assert.equal(normalizeAndValidateCity("台北市"), "臺北市");
  assert.equal(normalizeAndValidateCity("  台中市 "), "臺中市");
  assert.equal(normalizeAndValidateCity("桃園縣"), "桃園市");
  assert.equal(normalizeAndValidateCity("臺北市"), "臺北市");

  assert.equal(normalizeAndValidateCity(""), null);
  assert.equal(normalizeAndValidateCity("不存在縣市"), null);
  assert.equal(normalizeAndValidateCity("臺北市' OR '1'='1"), null);
  assert.equal(normalizeAndValidateCity("<script>alert(1)</script>"), null);
  assert.equal(normalizeAndValidateCity("臺".repeat(25)), null);
});

test("isValidCalendarDate validates both format and real calendar dates", () => {
  assert.equal(isValidCalendarDate("2026-10-12"), true);
  assert.equal(isValidCalendarDate("2024-02-29"), true);

  assert.equal(isValidCalendarDate("2026-02-30"), false);
  assert.equal(isValidCalendarDate("2025-02-29"), false);
  assert.equal(isValidCalendarDate("2026-99-99"), false);
  assert.equal(isValidCalendarDate("2026/10/12"), false);
});

test("resolvePgSslConfig enforces TLS certificate validation for remote hosts", () => {
  const remoteSsl = resolvePgSslConfig(
    "postgresql://user:pass@db.example.supabase.co:5432/postgres",
    true
  );
  assert.deepEqual(remoteSsl, { rejectUnauthorized: true });

  assert.throws(() =>
    resolvePgSslConfig(
      "postgresql://user:pass@localhost.attacker.example:5432/postgres?sslmode=disable",
      false
    )
  );

  assert.equal(
    resolvePgSslConfig("postgresql://user:pass@localhost:5432/weather?sslmode=disable", false),
    false
  );
});

test("redactSecrets masks CWA API keys and PostgreSQL passwords", () => {
  const raw =
    "GET https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-D0047-091?Authorization=CWA-SECRET-XYZ failed; postgresql://postgres:MySecret123@db.example.supabase.co:5432/postgres";
  const cleaned = redactSecrets(raw);
  assert.equal(cleaned.includes("CWA-SECRET-XYZ"), false);
  assert.equal(cleaned.includes("MySecret123"), false);
  assert.ok(cleaned.includes("Authorization=[REDACTED]"));
  assert.ok(cleaned.includes("postgresql://postgres:[REDACTED]@db.example.supabase.co"));
});

test("checkRateLimit blocks requests exceeding quota within window", () => {
  const baseNow = 1_700_000_000_000;
  for (let i = 0; i < 3; i += 1) {
    const res = checkRateLimit("198.51.100.10", 3, 60_000, baseNow + i);
    assert.equal(res.allowed, true);
  }
  const blocked = checkRateLimit("198.51.100.10", 3, 60_000, baseNow + 10);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);

  const afterReset = checkRateLimit("198.51.100.10", 3, 60_000, baseNow + 60_001);
  assert.equal(afterReset.allowed, true);
});
