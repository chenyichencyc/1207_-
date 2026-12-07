"use client";
import React, { useEffect, useState, useMemo } from "react";
import { MapContainer, TileLayer, GeoJSON } from "react-leaflet";
import type { FeatureCollection, Feature, Geometry } from "geojson";
import type { Layer, PathOptions, LeafletMouseEvent } from "leaflet";
import "leaflet/dist/leaflet.css";
import { ForecastRecord } from "@/types/weather";
import { normalizeCityName, getTemperatureColor } from "@/lib/cityNames";

interface CountyProperties {
  COUNTYNAME?: string;
  COUNTYSN?: string;
  name?: string;
  [key: string]: unknown;
}

interface TaiwanMapProps {
  weatherData: ForecastRecord[];
  selectedCity: string;
  onSelectCity: (city: string) => void;
  intervalLabel: string;
}

/**
 * 使用 DOM API 與 textContent 安全建構 Tooltip 節點，完全避免 HTML 字串注入 (修正 VULN-01)
 */
function buildTooltipElement(
  cityName: string,
  avgText: string,
  weatherDescription: string | undefined
): HTMLElement {
  const wrapper = document.createElement("span");
  const title = document.createElement("strong");
  title.textContent = cityName;
  wrapper.appendChild(title);

  const summaryText = weatherDescription
    ? `: ${avgText} · ${weatherDescription}`
    : `: ${avgText}`;
  wrapper.appendChild(document.createTextNode(summaryText));
  return wrapper;
}

/**
 * 使用 DOM API 與 textContent 安全建構 Popup 節點，徹底阻絕 DOM XSS (修正 VULN-01)
 */
function buildPopupElement(
  cityName: string,
  weather: ForecastRecord | undefined
): HTMLElement {
  const avgText = weather?.avgTemp !== undefined ? `${weather.avgTemp}°C` : "無資料";
  const minText = weather?.minTemp !== undefined ? `${weather.minTemp}°C` : "--";
  const maxText = weather?.maxTemp !== undefined ? `${weather.maxTemp}°C` : "--";
  const rainText =
    weather?.rainProbability !== null && weather?.rainProbability !== undefined
      ? `${weather.rainProbability}%`
      : "--";
  const timeText = weather ? `${weather.forecastStart} ~ ${weather.forecastEnd}` : "無資料";

  const container = document.createElement("div");
  container.style.fontFamily = "system-ui, sans-serif";
  container.style.minWidth = "180px";
  container.style.padding = "4px";

  const heading = document.createElement("h4");
  heading.style.margin = "0 0 6px 0";
  heading.style.fontSize = "15px";
  heading.style.fontWeight = "bold";
  heading.style.color = "#0f172a";
  heading.style.borderBottom = "1px solid #e2e8f0";
  heading.style.paddingBottom = "4px";
  heading.textContent = `📍 ${cityName}`;
  container.appendChild(heading);

  const timeDiv = document.createElement("div");
  timeDiv.style.fontSize = "11px";
  timeDiv.style.color = "#64748b";
  timeDiv.style.marginBottom = "6px";
  timeDiv.textContent = `時段: ${timeText}`;
  container.appendChild(timeDiv);

  const rows: Array<{ label: string; value: string; color?: string; bold: boolean }> = [
    { label: "平均溫:", value: avgText, bold: true },
    { label: "最高溫:", value: maxText, color: "#ef4444", bold: true },
    { label: "最低溫:", value: minText, color: "#3b82f6", bold: true },
    { label: "降雨機率:", value: rainText, color: "#6366f1", bold: true },
  ];

  for (const row of rows) {
    const rowDiv = document.createElement("div");
    rowDiv.style.display = "flex";
    rowDiv.style.justifyContent = "space-between";
    rowDiv.style.fontSize = "12px";
    rowDiv.style.marginBottom = "3px";
    if (row.color) rowDiv.style.color = row.color;

    const labelSpan = document.createElement("span");
    labelSpan.textContent = row.label;
    const valEl = document.createElement(row.bold ? "strong" : "span");
    if (!row.color) valEl.style.color = "#0f172a";
    valEl.textContent = row.value;

    rowDiv.appendChild(labelSpan);
    rowDiv.appendChild(valEl);
    container.appendChild(rowDiv);
  }

  const wxRow = document.createElement("div");
  wxRow.style.display = "flex";
  wxRow.style.justifyContent = "space-between";
  wxRow.style.fontSize = "12px";
  wxRow.style.marginTop = "4px";
  wxRow.style.paddingTop = "4px";
  wxRow.style.borderTop = "1px dashed #e2e8f0";

  const wxLabel = document.createElement("span");
  wxLabel.textContent = "天氣現象:";
  const wxVal = document.createElement("span");
  wxVal.style.fontWeight = "500";
  wxVal.textContent = weather?.weatherDescription || "無";

  wxRow.appendChild(wxLabel);
  wxRow.appendChild(wxVal);
  container.appendChild(wxRow);

  return container;
}

export default function TaiwanMap({
  weatherData,
  selectedCity,
  onSelectCity,
  intervalLabel,
}: TaiwanMapProps) {
  const [geoData, setGeoData] = useState<FeatureCollection<Geometry, CountyProperties> | null>(null);
  const [isLoadingGeo, setIsLoadingGeo] = useState<boolean>(true);
  const [geoError, setGeoError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    async function loadGeoJson() {
      try {
        const res = await fetch("/data/taiwan-cities.geojson");
        if (!res.ok) {
          throw new Error(`無法載入台灣縣市 GeoJSON (HTTP ${res.status})`);
        }
        const data: FeatureCollection<Geometry, CountyProperties> = await res.json();
        if (isMounted) {
          setGeoData(data);
          setIsLoadingGeo(false);
        }
      } catch (err) {
        if (isMounted) {
          setGeoError((err as Error).message || "GeoJSON 載入失敗");
          setIsLoadingGeo(false);
        }
      }
    }
    loadGeoJson();
    return () => {
      isMounted = false;
    };
  }, []);

  const weatherMap = useMemo(() => {
    const map = new Map<string, ForecastRecord>();
    weatherData.forEach((rec) => {
      const normalized = normalizeCityName(rec.city);
      map.set(normalized, rec);
    });
    return map;
  }, [weatherData]);

  const styleFeature = (feature: Feature<Geometry, CountyProperties> | undefined): PathOptions => {
    if (!feature || !feature.properties) {
      return {
        fillColor: "#94a3b8",
        weight: 1.5,
        opacity: 1,
        color: "#ffffff",
        fillOpacity: 0.7,
      };
    }

    const rawName = String(feature.properties.COUNTYNAME || feature.properties.name || "");
    const cityName = normalizeCityName(rawName);
    const weather = weatherMap.get(cityName);
    const isSelected = cityName === selectedCity;

    const fillColor = getTemperatureColor(weather?.avgTemp);

    return {
      fillColor: fillColor,
      weight: isSelected ? 3 : 1.5,
      opacity: 1,
      color: isSelected ? "#1e293b" : "#ffffff",
      fillOpacity: isSelected ? 0.95 : 0.75,
    };
  };

  const onEachFeature = (feature: Feature<Geometry, CountyProperties>, layer: Layer) => {
    if (!feature.properties) return;

    const rawName = String(feature.properties.COUNTYNAME || feature.properties.name || "");
    const cityName = normalizeCityName(rawName);
    const weather = weatherMap.get(cityName);

    const avgText = weather?.avgTemp !== undefined ? `${weather.avgTemp}°C` : "無資料";

    layer.bindTooltip(
      () => buildTooltipElement(cityName, avgText, weather?.weatherDescription),
      { sticky: true, direction: "top", className: "custom-leaflet-tooltip" }
    );

    layer.bindPopup(() => buildPopupElement(cityName, weather));

    layer.on({
      click: () => {
        onSelectCity(cityName);
      },
      mouseover: (e: LeafletMouseEvent) => {
        const target = e.target;
        target.setStyle({
          weight: 3,
          color: "#0284c7",
          fillOpacity: 0.9,
        });
      },
      mouseout: (e: LeafletMouseEvent) => {
        const isSelected = cityName === selectedCity;
        e.target.setStyle({
          weight: isSelected ? 3 : 1.5,
          color: isSelected ? "#1e293b" : "#ffffff",
          fillOpacity: isSelected ? 0.95 : 0.75,
        });
      },
    });
  };

  if (isLoadingGeo) {
    return (
      <div className="h-96 rounded-2xl bg-white/70 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400">
        <div className="flex items-center gap-2 text-sm font-medium">
          <span className="animate-spin text-lg">🌀</span> 載入台灣 GIS 地圖圖資中...
        </div>
      </div>
    );
  }

  if (geoError || !geoData) {
    return (
      <div className="h-96 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-6 flex items-center justify-center text-red-600 text-sm">
        ⚠️ 地圖圖資載入失敗：{geoError || "未知錯誤"}
      </div>
    );
  }

  return (
    <div className="p-6 rounded-2xl bg-white/80 dark:bg-slate-800/80 backdrop-blur border border-slate-200 dark:border-slate-700 shadow-sm relative">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 pb-3 border-b border-slate-100 dark:border-slate-700/60 gap-2">
        <div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <span>🗺️</span> 台灣縣市氣溫 GIS 互動地圖
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            依據預報時段【{intervalLabel}】平均氣溫填色 · 點擊縣市可連動儀表板
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>目前選定：</span>
          <span className="px-2 py-0.5 bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-bold rounded-md">
            {selectedCity}
          </span>
        </div>
      </div>

      <div className="w-full h-[450px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 relative z-0">
        <MapContainer
          center={[23.7, 120.95]}
          zoom={7.2}
          minZoom={6}
          maxZoom={12}
          scrollWheelZoom={false}
          className="w-full h-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <GeoJSON
            key={`${selectedCity}-${weatherData.length}-${weatherData[0]?.sourceUpdatedAt || ""}-${intervalLabel}`}
            data={geoData}
            style={styleFeature}
            onEachFeature={onEachFeature}
          />
        </MapContainer>

        <div className="absolute bottom-4 right-4 z-[400] p-3 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 pointer-events-auto">
          <div className="font-bold text-slate-900 dark:text-white mb-2 flex items-center gap-1">
            <span>🌡️</span> 平均氣溫圖例
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-md bg-[#ef4444] shadow-sm"></span>
              <span>≥ 30°C (炎熱)</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-md bg-[#f59e0b] shadow-sm"></span>
              <span>25–29.9°C (溫暖)</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-md bg-[#10b981] shadow-sm"></span>
              <span>20–24.9°C (舒適)</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3.5 h-3.5 rounded-md bg-[#3b82f6] shadow-sm"></span>
              <span>&lt; 20°C (偏涼)</span>
            </div>
            <div className="flex items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 text-slate-400">
              <span className="w-3.5 h-3.5 rounded-md bg-[#94a3b8] shadow-sm"></span>
              <span>無資料</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
