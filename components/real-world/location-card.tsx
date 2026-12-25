// components/real-world/location-card.tsx — 現實世界「我這邊」裡的跟隨手機位置設定。
"use client";

import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import {
  captureZoneCenter,
  formatPlace,
  getLocationResult,
  LOCATION_UPDATED_EVENT,
  refreshUserLocation,
  type LocationResult,
} from "@/lib/real-world/location";
import {
  MAX_PRIVACY_ZONES,
  saveRealWorldSettings,
  ZONE_RADIUS_OPTIONS,
  type RealWorldSettings,
  type UserLocationSettings,
} from "@/lib/real-world/types";

type CharLite = { id: string; name: string };

function radiusLabel(m: number): string {
  return m >= 1000 ? `${m / 1000} 公里` : `${m} 公尺`;
}

function describeResult(r: LocationResult | null, loc: UserLocationSettings, virtualName: string): string {
  if (!r) return "還沒定位";
  if (r.kind === "fail") return r.reason;
  if (r.kind === "zone") return `角色會看到：${r.maybe ? "可能" : ""}在${r.zoneName}附近（沒有查地圖）`;
  if (virtualName) return `角色只看到你填的虛擬地名「${virtualName}」`;
  return `角色會看到：在${formatPlace(r, loc.precision)}一帶`;
}

export function LocationCard({ settings, chars, update, flush }: {
  settings: RealWorldSettings;
  chars: CharLite[];
  update: (fn: (s: RealWorldSettings) => RealWorldSettings) => void;
  flush: () => void;
}) {
  const loc = settings.location;
  const [result, setResult] = useState<LocationResult | null>(() => getLocationResult());
  const [busy, setBusy] = useState(false);
  const [zoneName, setZoneName] = useState("家");
  const [zoneRadius, setZoneRadius] = useState<number>(500);
  const [zoneMsg, setZoneMsg] = useState("");
  const [deletingZone, setDeletingZone] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    const onUpdate = () => setResult(getLocationResult());
    window.addEventListener(LOCATION_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(LOCATION_UPDATED_EVENT, onUpdate);
  }, []);

  const setLoc = (patch: Partial<UserLocationSettings>) => update(s => ({ ...s, location: { ...s.location, ...patch } }));
  /** 馬上存（接著要定位時用，免得定位讀到舊設定） */
  const setLocNow = (patch: Partial<UserLocationSettings>) => {
    flush();
    saveRealWorldSettings({ ...settings, location: { ...settings.location, ...patch } });
    setLoc(patch);
  };

  const relocate = async () => {
    setBusy(true);
    try {
      setResult(await refreshUserLocation({ fresh: true }));
    } finally {
      setBusy(false);
    }
  };

  const turnOn = (on: boolean) => {
    setLocNow({ enabled: on });
    // 打開時才向手機要定位
    if (on) void relocate();
  };

  const addZoneHere = async () => {
    if (loc.zones.length >= MAX_PRIVACY_ZONES) return;
    setBusy(true);
    setZoneMsg("");
    try {
      const { lat, lng } = await captureZoneCenter();
      const name = zoneName.trim().slice(0, 12) || "隱藏地點";
      setLocNow({ zones: [...loc.zones, { id: `zone-${Date.now()}`, name, lat, lng, radiusM: zoneRadius }] });
      setZoneMsg(`已把現在的位置設為「${name}」`);
      setZoneName("");
      void relocate();
    } catch (err) {
      setZoneMsg(err instanceof Error ? err.message : "拿不到定位");
    } finally {
      setBusy(false);
    }
  };

  const onlySome = loc.visibleTo !== null;
  const visible = new Set(loc.visibleTo ?? []);

  return (
    <div className="rw-location">
      {/* 開關放在標題列，跟時間感知、天氣、節假日一樣 */}
      <div className="rw-row">
        <h3 className="rw-title">定位</h3>
        <Toggle checked={loc.enabled} onChange={turnOn} />
      </div>
      <p className="rw-hint">跟隨手機位置，只告訴角色大概在哪個城市或區，不到街道和店名。座標只在手機記憶體裡暫留幾分鐘，不存、不備份、不給模型。</p>

      {loc.enabled && (
        <>
          <div className="rw-row rw-location-status">
            <span className="rw-preview rw-location-status-text">{busy ? "定位中…" : describeResult(result, loc, settings.user.virtualName)}</span>
            <button type="button" className="rw-btn rw-btn-ghost" disabled={busy} onClick={() => { flush(); void relocate(); }}>重新定位</button>
          </div>

          <div className="rw-field">
            <span className="rw-label">要說到多細</span>
            <div className="rw-views">
              {([["city", "只到城市", "例：臺北市"], ["district", "城市＋區", "例：臺北市大安區"]] as const).map(([id, label, desc]) => (
                <button key={id} type="button" className="rw-view" aria-pressed={loc.precision === id} onClick={() => setLoc({ precision: id })}>
                  <span className="rw-view-name">{label}</span>
                  <span className="rw-view-desc">{desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="rw-field">
            <span className="rw-label">隱藏地點</span>
            <p className="rw-hint">像在地圖上蓋一塊布：在圈裡就不查地圖，角色只知道「在家附近」。定位誤差碰到圈邊也算在圈裡。</p>
            {loc.zones.map(z => (
              <div key={z.id} className="rw-row rw-zone">
                <span className="rw-zone-name">{z.name}</span>
                <select className="rw-input rw-zone-radius" value={z.radiusM} aria-label={`${z.name}的範圍`} onChange={e => setLoc({ zones: loc.zones.map(x => (x.id === z.id ? { ...x, radiusM: Number(e.target.value) } : x)) })}>
                  {[...new Set([...ZONE_RADIUS_OPTIONS, z.radiusM])].sort((a, b) => a - b).map(m => <option key={m} value={m}>{radiusLabel(m)}</option>)}
                </select>
                <button type="button" className="rw-btn rw-btn-ghost" onClick={() => setDeletingZone({ id: z.id, name: z.name })}>刪除</button>
              </div>
            ))}
            {loc.zones.length < MAX_PRIVACY_ZONES && (
              <div className="rw-row rw-zone-add">
                <input className="rw-input" value={zoneName} maxLength={12} placeholder="名字，例：家、公司" onChange={e => setZoneName(e.target.value)} />
                <select className="rw-input rw-zone-radius" value={zoneRadius} aria-label="範圍" onChange={e => setZoneRadius(Number(e.target.value))}>
                  {ZONE_RADIUS_OPTIONS.map(m => <option key={m} value={m}>{radiusLabel(m)}</option>)}
                </select>
              </div>
            )}
            {loc.zones.length < MAX_PRIVACY_ZONES && (
              <div>
                <button type="button" className="rw-btn rw-btn-block" disabled={busy} onClick={() => void addZoneHere()}>把現在的位置設為隱藏地點</button>
              </div>
            )}
            {deletingZone && (
              <ConfirmDialog
                title={`刪除隱藏地點「${deletingZone.name}」？`}
                message="刪掉後，你在那裡時會照平常查地名，角色看得到你在哪一帶。無法復原，要再隱藏得回到那裡重新設定。"
                icon={AlertCircle}
                variant="danger"
                confirmLabel="刪除"
                onConfirm={() => {
                  setLoc({ zones: loc.zones.filter(x => x.id !== deletingZone.id) });
                  setDeletingZone(null);
                }}
                onCancel={() => setDeletingZone(null)}
              />
            )}
            {zoneMsg && <p className="rw-hint">{zoneMsg}</p>}
            <p className="rw-hint">名字別寫真實地址。隱藏地點的圓心存在這台手機，會跟著備份，這樣換手機還原後保護還在。</p>
          </div>

          <div className="rw-field">
            <span className="rw-label">哪些角色看得到</span>
            <div className="rw-views">
              <button type="button" className="rw-view" aria-pressed={!onlySome} onClick={() => setLoc({ visibleTo: null })}>
                <span className="rw-view-name">所有角色</span>
              </button>
              <button type="button" className="rw-view" aria-pressed={onlySome} onClick={() => setLoc({ visibleTo: loc.visibleTo ?? [] })}>
                <span className="rw-view-name">只有選的</span>
              </button>
            </div>
            {onlySome && (
              <div className="rw-location-chars">
                {chars.length === 0 && <p className="rw-hint">還沒有角色，先到「角色」建一個</p>}
                {chars.map(c => (
                  <label key={c.id} className="rw-row rw-location-char">
                    <span>{c.name}</span>
                    <input type="checkbox" checked={visible.has(c.id)} onChange={e => {
                      const next = new Set(visible);
                      if (e.target.checked) next.add(c.id); else next.delete(c.id);
                      setLoc({ visibleTo: [...next] });
                    }} />
                  </label>
                ))}
                <p className="rw-hint">新角色預設看不到</p>
              </div>
            )}
          </div>

          <div className="rw-row">
            <span className="rw-label">天氣跟著定位的城市</span>
            <Toggle checked={loc.weatherFollow} onChange={v => setLoc({ weatherFollow: v })} />
          </div>
          <p className="rw-hint">只用城市名查天氣；在隱藏地點或定位不準時用上面填的城市。</p>
          <p className="rw-hint">查地名用免費的 BigDataCloud，由手機直接問，不經過 Float 的伺服器；在隱藏地點以外時，對方會收到當下座標和網路位址。誤差超過約 1 公里就不查。</p>
        </>
      )}
    </div>
  );
}
