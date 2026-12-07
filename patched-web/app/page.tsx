import WeatherDashboard from "@/components/WeatherDashboard";

export default function Home() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* 頂部導覽列 */}
      <header className="sticky top-0 z-30 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-cyan-500 flex items-center justify-center text-white text-xl shadow-md">
              🛡️
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
                台灣天氣 GIS 儀表板
                <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  安全修補版
                </span>
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                中央氣象署 (CWA) 官方開放資料即時解析 · 已套用輸入白名單、DOM XSS 防護、TLS 憑證驗證與 CSP
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3" />
        </div>
      </header>

      {/* 主要內容區 */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <WeatherDashboard />
      </main>

      {/* 頁尾 */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto px-4">
          <p>© 2026 台灣天氣 GIS 儀表板（安全修補版）· 資料來源：交通部中央氣象署開放資料平台</p>
        </div>
      </footer>
    </div>
  );
}
