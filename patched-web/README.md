# 🛡️ 台灣天氣 GIS 儀表板 — 獨立安全修補版 (`patched-web/`)

本目錄為獨立建置之**安全修補版 Next.js 網頁**，完全不修改原專案主程式（根目錄 `app/`、`components/`、`lib/`、`next.config.ts`）與原資料庫（`data/weather.db`）。

## 已實作的安全修補項目

| 對應弱點 | 修補檔案 | 修補方式 |
| :--- | :--- | :--- |
| **VULN-01 (DOM XSS)** | `components/TaiwanMap.tsx` | 改用 `document.createElement` + `textContent` 安全建構 Leaflet Tooltip 與 Popup 節點，移除 HTML 字串拼接。 |
| **VULN-02 (TLS 驗證關閉)** | `lib/database.ts`, `lib/security.ts` | 以 `new URL()` 嚴格檢查主機名稱是否為本機 loopback，遠端連線一律強制 `rejectUnauthorized: true`，並阻擋降級 `sslmode`。 |
| **VULN-03 (輸入白名單)** | `app/api/weather/route.ts`, `lib/security.ts` | 加入真實曆法日期驗證（阻擋 `2026-02-30` 等無效日期）與台灣 22 縣市官方白名單檢查，避免無效查詢穿透至資料庫與反射未驗證字串。 |
| **VULN-04 (HTTP 安全標頭 / CSP)** | `next.config.ts` | 設定 `Content-Security-Policy`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`、`Permissions-Policy` 與 `Strict-Transport-Security`。 |
| **VULN-05 (速率限制與快取保護)** | `app/api/weather/route.ts`, `lib/security.ts` | 加入每 IP 固定視窗速率限制（HTTP `429`）、並發上游請求去重 (`inFlightCwaFetch`) 與 `Cache-Control` 標頭。 |
| **VULN-06 (日誌憑證遮罩)** | `lib/cwa.ts`, `lib/database.ts`, `app/api/weather/route.ts`, `lib/security.ts` | 所有警告與錯誤日誌統一透過 `redactSecrets()` 遮罩 `Authorization=` 與 PostgreSQL 連線密碼。 |
| **VULN-08 (`"use client"` 誤植)** | `components/TemperatureCards.tsx` | 將 `"useContent";` 修正為 `"use client";`。 |
| **資料庫隔離** | `lib/database.ts` | 本機開發僅讀取（`readonly: true`）或寫入 `patched-web/data/weather.db`，絕不寫入原專案的 `../data/weather.db`。 |

## 本地啟動方式（預設埠 `3001`，不與原網頁 `3000` 衝突）

```bash
cd patched-web
npm install
# 若本機需要 CWA API Key，可複製上層環境設定（請勿提交 .env）
cp ../.env .env
npm run dev
```

啟動後開啟 http://localhost:3001 即可同時與原版 http://localhost:3000 對照測試。
