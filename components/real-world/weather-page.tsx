// components/real-world/weather-page.tsx — 現實世界 › 天氣：開關、現在的天氣、來源三選一。
"use client";

import { useRef, useState } from "react";
import { Toggle } from "@/components/ui/form";
import { getSystemTimeZone, normalizeTimeZone } from "@/lib/character-time";
import { getLocationResult, homeWeatherCity, locatedWeatherCity, locationShare } from "@/lib/real-world/location";
import { weatherSourceOf, type RealWorldSettings, type WeatherSource } from "@/lib/real-world/types";
import { describeWeather, readWeatherCache, refreshRealWorldWeather, testWeatherSource, usedWeatherSource, weatherSourceName } from "@/lib/real-world/weather";
import { formatWhen, WIDGET_EXPIRED_MS, WIDGET_STALE_MS } from "@/lib/real-world/weather-widget";
import type { RealWorldEdit } from "./where-pages";

const SOURCES: Array<{ id: WeatherSource; label: string; desc: string }> = [
  { id: "openmeteo", label: "全球天氣 1", desc: "Open-Meteo，免費，不用填東西" },
  { id: "wttr", label: "全球天氣 2", desc: "wttr.in，免費，不用填東西" },
  { id: "cwa", label: "中央氣象署", desc: "只有台灣縣市，要授權碼" },
];

export const myWeatherCity = (s: RealWorldSettings): string => locatedWeatherCity(s) || homeWeatherCity(s);

/** 現在這裡的天氣；沒有就寫原因和怎麼辦 */
export function myWeather(s: RealWorldSettings): { short: string; line: string; problem: string } {
  if (!s.weatherEnabled) return { short: "關", line: "", problem: "天氣還沒開" };
  const city = myWeatherCity(s), here = getLocationResult();
  if (!city) {
    const problem = !s.location.enabled ? "還沒填我住的城市，到「我們在哪裡」填"
      : !locationShare(s).weather ? "「那邊的天氣」關著，又沒填城市；到「角色會知道什麼」打開"
      : here?.kind === "zone" ? `還沒查到${here.zoneName}在哪個城市，連上網路後會自己再試`
      : here?.kind === "fail" ? `${here.reason}；定位成功後就會有` : "還沒定位，到「我們在哪裡」按重新定位";
    return { short: "沒有資料", line: "", problem };
  }
  const w = readWeatherCache(city);
  if (!w) return { short: "沒有資料", line: "", problem: `還沒查到「${city}」，按「立即更新」；一直沒有就換個來源，或把城市加「市」、改英文` };
  // 跟桌面天氣元件同一套時效：超過一天或時間不對就不列數字，超過 3 小時標成舊資料
  const now = Date.now(), age = now - w.fetchedAt;
  const when = () => formatWhen(w.fetchedAt, now, normalizeTimeZone(s.user.timeZone) ?? getSystemTimeZone());
  if (age > WIDGET_EXPIRED_MS || age < -10 * 60 * 1000) return { short: "資料太舊", line: "", problem: `天氣資料太舊了（上次更新 ${when()}），按「立即更新」` };
  const stale = age > WIDGET_STALE_MS;
  return { short: `${w.text}${Number.isFinite(w.tempC) ? ` ${w.tempC}°C` : ""}${stale ? "（舊）" : ""}`, line: `${city}：${describeWeather(w)}${stale ? `（${when()} 的舊資料）` : ""}`, problem: "" };
}

export function WeatherPage({ settings, update, flush }: RealWorldEdit) {
  const [busy, setBusy] = useState<"" | "refresh" | WeatherSource>("");
  const [message, setMessage] = useState("");
  const [tests, setTests] = useState<Partial<Record<WeatherSource, { ok: boolean; text: string }>>>({});
  const source = weatherSourceOf(settings), city = myWeatherCity(settings), now = myWeather(settings), w = city ? readWeatherCache(city) : null;
  const used = w ? usedWeatherSource(w) : null;
  // 授權碼改過幾次：改了之後，舊碼的測試結果就不算數
  const codeVersion = useRef(0);
  const changeCode = (value: string) => {
    codeVersion.current++;
    setTests(prev => ({ ...prev, cwa: undefined }));
    update(s => ({ ...s, cwaAuthCode: value }));
  };

  const refresh = async () => {
    flush();
    setBusy("refresh");
    setMessage("");
    try {
      const r = await refreshRealWorldWeather({ force: true });
      setMessage(r.failed > 0 ? "有些城市暫時查不到，確認名稱或晚點再試" : r.updated === 0 ? "" : "已更新");
    } catch { setMessage("更新失敗，晚點再試"); }
    setBusy("");
  };
  const pick = (id: WeatherSource) => { update(s => ({ ...s, weatherSource: id })); void refresh(); };
  const test = async (id: WeatherSource) => {
    setBusy(id);
    const version = codeVersion.current;
    const result = await testWeatherSource(id, city, settings.cwaAuthCode);
    if (id !== "cwa" || version === codeVersion.current) setTests(prev => ({ ...prev, [id]: result }));
    setBusy("");
  };

  return (
    <>
      <div className="rw-card">
        <div className="rw-row">
          <h3 className="rw-title">天氣</h3>
          <Toggle label="天氣" checked={settings.weatherEnabled} onChange={v => update(s => ({ ...s, weatherEnabled: v }))} />
        </div>
        <p className="rw-hint">每半小時更新一次，角色知道你和他那邊的天氣</p>
        {settings.weatherEnabled ? (
          <>
            <div className="rw-preview">{now.line || now.problem}</div>
            {used ? <p className="rw-hint">{`現在用的是 ${weatherSourceName(used)}`}{used !== source ? source === "cwa" ? "，這裡不是台灣縣市、沒填授權碼，或氣象署沒回應" : `，${weatherSourceName(source)} 連不上，先換這個` : ""}</p> : null}
            <div className="rw-row">
              <button type="button" className="rw-btn" disabled={busy !== ""} onClick={() => void refresh()}>{busy === "refresh" ? "更新中…" : "立即更新"}</button>
              <span className="rw-hint">{message}</span>
            </div>
          </>
        ) : null}
      </div>
      {settings.weatherEnabled ? (
        <div className="rw-card">
          <h3 className="rw-title">天氣從哪裡來</h3>
          {SOURCES.map(item => (
            <div key={item.id} className="rw-source">
              <div className="rw-row">
                <button type="button" className="rw-view" aria-pressed={source === item.id} onClick={() => { if (source !== item.id) pick(item.id); }}>
                  <span className="rw-view-name">{item.label}</span>
                  <span className="rw-view-desc">{item.desc}</span>
                </button>
                <button type="button" className="rw-btn rw-btn-ghost" disabled={busy !== ""} onClick={() => void test(item.id)}>{busy === item.id ? "測試中…" : "測試"}</button>
              </div>
              {item.id === "cwa" && source === "cwa" ? (
                <div className="rw-field">
                  <input className="rw-input" type="password" aria-label="氣象署授權碼" value={settings.cwaAuthCode ?? ""} placeholder="授權碼，CWA-…" autoComplete="off" spellCheck={false} onChange={e => changeCode(e.target.value.trim())} />
                  <p className="rw-hint">到氣象資料開放平台免費申請。查不到、連不上或在國外時，自動用全球天氣。</p>
                </div>
              ) : null}
              {tests[item.id] ? <p className="rw-hint" role="status">{tests[item.id]!.text}</p> : null}
            </div>
          ))}
          <p className="rw-hint">兩個全球天氣連不上時會自動換另一個。換掉氣象署時，授權碼會留著。</p>
        </div>
      ) : null}
    </>
  );
}
