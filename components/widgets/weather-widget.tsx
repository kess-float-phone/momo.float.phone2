"use client";

import { useEffect, useReducer } from "react";
import { Cloud, CloudFog, CloudLightning, CloudMoon, CloudOff, CloudRain, CloudSnow, CloudSun, Droplet, MapPin, Moon, Sun, Umbrella } from "lucide-react";
import { getSystemTimeZone } from "@/lib/character-time";
import { getLocationResult, LOCATION_UPDATED_EVENT } from "@/lib/real-world/location";
import { loadRealWorldSettings, REAL_WORLD_UPDATED_EVENT } from "@/lib/real-world/types";
import { readWeatherCache, WEATHER_UPDATED_EVENT } from "@/lib/real-world/weather";
import { buildWeatherWidgetView, demoWeatherWidgetView, type WeatherIconKind } from "@/lib/real-world/weather-widget";
import { useMinuteClock } from "@/lib/use-visible-timer";

const ICONS: Record<WeatherIconKind, typeof Sun> = {
  sun: Sun, moon: Moon, partly: CloudSun, partlyNight: CloudMoon, cloud: Cloud, fog: CloudFog,
  rain: CloudRain, thunder: CloudLightning, snow: CloudSnow, unknown: CloudOff,
};

/** 桌面天氣：只讀快取，更新交給現實世界的背景排程。 */
export function WeatherWidget({ preview }: { preview?: boolean }) {
  const now = useMinuteClock().getTime();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const events = [REAL_WORLD_UPDATED_EVENT, LOCATION_UPDATED_EVENT, WEATHER_UPDATED_EVENT];
    events.forEach(name => window.addEventListener(name, refresh));
    return () => events.forEach(name => window.removeEventListener(name, refresh));
  }, []);

  // 事件可能比分鐘時鐘早到，資料時間會比 now 新一點
  const real = buildWeatherWidgetView({ settings: loadRealWorldSettings(), location: getLocationResult(), readWeather: readWeatherCache, now: Math.max(now, Date.now()) });
  const view = preview && real.status !== "ready" ? demoWeatherWidgetView(getSystemTimeZone(), now) : real;

  const open = (el: Element) => {
    if (preview || el.closest(".edit-mode")) return;
    window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "realworld" } }));
  };
  const today = <div className="wg-weather-today"><strong>{view.weekday}</strong><span>{view.date}</span></div>;
  const place = view.place ? <span className="wg-weather-place"><MapPin aria-hidden />{" "}<span>{view.place}</span></span> : <span />;
  const Icon = view.status === "ready" ? ICONS[view.icon] : view.reason === "no-place" ? MapPin : CloudOff;

  return (
    <div
      className="wg-frame68 wg-weather"
      data-state={view.status === "ready" ? (view.stale ? "stale" : "ready") : view.reason}
      role={preview ? undefined : "button"}
      tabIndex={preview ? undefined : 0}
      onClick={e => open(e.currentTarget)}
      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(e.currentTarget); } }}
    >
      {today}
      {view.status === "ready" ? (
        <>
          <div className="wg-weather-main">
            <span className="wg-weather-temp">{view.tempC}°</span>
            <dl className="wg-weather-facts">
              {view.rainPct !== null && <div><dt aria-label="降雨機率"><Umbrella aria-hidden /></dt><dd>{view.rainPct}%</dd></div>}
              {view.humidity !== null && <div><dt aria-label="濕度"><Droplet aria-hidden /></dt><dd>{view.humidity}%</dd></div>}
              {view.maxC !== null && <div><dt aria-label="最高溫">H</dt><dd>{view.maxC}°</dd></div>}
              {view.minC !== null && <div><dt aria-label="最低溫">L</dt><dd>{view.minC}°</dd></div>}
            </dl>
            <div className="wg-weather-sky"><Icon aria-hidden /><span>{view.text}</span></div>
          </div>
          <div className="wg-weather-foot">{place}<span className="wg-weather-updated">{view.updated}</span></div>
        </>
      ) : (
        <>
          <div className="wg-weather-main">
            <div className="wg-weather-message"><strong>{view.title}</strong><span>{view.hint}</span></div>
            <div className="wg-weather-sky"><Icon aria-hidden /></div>
          </div>
          {view.place && <div className="wg-weather-foot">{place}</div>}
        </>
      )}
    </div>
  );
}
