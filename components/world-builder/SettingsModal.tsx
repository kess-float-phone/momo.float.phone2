"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { kvGet, kvSet } from "@/lib/kv-db";

export interface SceneSettings {
  shadows: boolean;
  hdri: boolean;
  doubleSide: boolean;
  snap: boolean;
  bloom: boolean;
  /** 角色化身漫步動畫（弱機可關；同屏最多 3 個化身活動） */
  avatarMotion?: boolean;
  globalBrightness: number;
  globalWarmth: number;
  theme: string;
}

export const THEMES: { name: string; bg: string; light: boolean }[] = [
  { name: "奶白", bg: "radial-gradient(circle at 50% 50%, #fff 0%, #f5f0eb 50%, #e8e0d8 100%)", light: true },
  { name: "深空", bg: "radial-gradient(circle at 50% 50%, #706560 0%, #4a4540 40%, #353030 100%)", light: false },
];

export function isLightTheme(theme: string): boolean {
  return THEMES.find((t) => t.bg === theme)?.light ?? false;
}

const STORAGE_KEY = "wb-settings";

const DEFAULT_SETTINGS: SceneSettings = {
  // 預設關閉重負載選項（陰影/環境反射），弱機不閃退；想要畫質的使用者可在偏好設定開。
  // 雙面渲染保持開：它不是視訊記憶體大戶，關了反而會讓部分模型出現破面/空洞。
  shadows: false,
  hdri: false,
  doubleSide: true,
  snap: false,
  bloom: false,
  avatarMotion: true,
  globalBrightness: 1.0,
  globalWarmth: 0.3,
  theme: THEMES[1].bg,
};

export function useSceneSettings() {
  const [settings, setSettings] = useState<SceneSettings>(DEFAULT_SETTINGS);

  // 這次開啟後改過的項目：晚到的讀取不蓋掉它們
  const changed = useRef<Partial<SceneSettings>>({});

  const reload = useCallback(() => {
    try {
      const stored = kvGet(STORAGE_KEY);
      if (stored) setSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(stored), ...changed.current });
    } catch {}
  }, []);

  useEffect(() => { reload(); }, [reload]);

  function update(changes: Partial<SceneSettings>) {
    changed.current = { ...changed.current, ...changes };
    setSettings((prev) => {
      const next = { ...prev, ...changes };
      kvSet(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }

  return { settings, update, reload };
}

interface Props {
  open: boolean;
  settings: SceneSettings;
  onUpdate: (changes: Partial<SceneSettings>) => void;
  onClose: () => void;
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="wb-setting-row">
      <span>{label}</span>
      <button
        className={`wb-setting-toggle ${value ? "on" : ""}`}
        onClick={() => onChange(!value)}
      >
        <span className="wb-setting-knob" />
      </button>
    </div>
  );
}

export default function SettingsModal({ open, settings, onUpdate, onClose }: Props) {
  if (!open) return null;

  return (
    <div className="wb-modal-overlay" onClick={onClose}>
      <div className="wb-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wb-modal-header">
          <span>偏好設定</span>
          <button className="wb-float-close" onClick={onClose}>✕</button>
        </div>

        <div className="wb-modal-section">
          <label className="wb-modal-label">主題色</label>
          <div className="wb-theme-list">
            {THEMES.map((t) => (
              <button
                key={t.name}
                className={`wb-theme-btn ${settings.theme === t.bg ? "active" : ""}`}
                style={{ background: t.bg }}
                onClick={() => onUpdate({ theme: t.bg })}
                title={t.name}
              />
            ))}
          </div>
        </div>

        <Toggle label="陰影" value={settings.shadows} onChange={(v) => onUpdate({ shadows: v })} />
        <Toggle label="化身走動" value={settings.avatarMotion !== false} onChange={(v) => onUpdate({ avatarMotion: v })} />
        <Toggle label="環境反射" value={settings.hdri} onChange={(v) => onUpdate({ hdri: v })} />
        <Toggle label="雙面渲染" value={settings.doubleSide} onChange={(v) => onUpdate({ doubleSide: v })} />
        <Toggle label="物體吸附" value={settings.snap} onChange={(v) => onUpdate({ snap: v })} />
        <Toggle label="光暈效果" value={settings.bloom} onChange={(v) => onUpdate({ bloom: v })} />

        <div className="wb-setting-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
          <span>亮度 {settings.globalBrightness.toFixed(1)}</span>
          <input type="range" className="wb-scale-slider" min={0.3} max={3} step="any"
            value={settings.globalBrightness}
            onChange={(e) => onUpdate({ globalBrightness: parseFloat(e.target.value) })}
          />
        </div>

        <div className="wb-setting-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
          <span>色溫 {settings.globalWarmth > 0 ? "暖" : settings.globalWarmth < 0 ? "冷" : "中性"}</span>
          <input type="range" className="wb-scale-slider" min={-1} max={1} step="any"
            value={settings.globalWarmth}
            onChange={(e) => onUpdate({ globalWarmth: parseFloat(e.target.value) })}
          />
        </div>

        <div className="wb-modal-hint" style={{ marginTop: 12 }}>
          關閉選項可提升效能
        </div>
      </div>
    </div>
  );
}
