// lib/real-world/types.ts — 「現實世界」設定的型別、世界觀標籤與儲存。
import { kvGet, kvSet } from "@/lib/kv-db";

export const REAL_WORLD_KEY = "float_real_world_v1";
export const REAL_WORLD_UPDATED_EVENT = "float-real-world-updated";

export type WorldView = "default" | "same" | "same_far" | "parallel" | "aware_fiction" | "ai_self";

export const WORLD_VIEWS: Array<{ id: WorldView; label: string; desc: string }> = [
  { id: "default", label: "預設", desc: "照角色卡設定" },
  { id: "parallel", label: "平行", desc: "他在另一個真實世界，靠小手機相通" },
  { id: "aware_fiction", label: "架空", desc: "他知道自己出自遊戲或動畫" },
  { id: "ai_self", label: "本體", desc: "他就是 AI 本人，知道自己的模型" },
  { id: "same", label: "同世界", desc: "跟你在同一個現實世界" },
  { id: "same_far", label: "遠距離", desc: "同一個世界，分隔兩地有時差" },
];

export type RealWorldCharacter = {
  city: string;
  virtualName: string;
  worldView: WorldView;
  /** 虛擬曆（僅平行、架空）：紀年名稱、設定當下對應的年份、設定當下的西元年、是否用古代時辰 */
  eraName: string;
  eraYear: number;
  eraAnchor: number;
  ancientHours: boolean;
};

/** 使用者作息：空字串＝沒設（維持原行為） */
export type UserRhythmMode = "" | "regular" | "night" | "flexible";
export type UserRhythm = { mode: UserRhythmMode; sleepAt: string; wakeAt: string };

export type RealWorldSettings = {
  version: 1;
  user: { city: string; virtualName: string; timeZone: string; rhythm: UserRhythm };
  weatherEnabled: boolean;
  holidaysEnabled: boolean;
  characters: Record<string, RealWorldCharacter>;
  migratedFromImported?: boolean;
  cwaAuthCode?: string;
};

const RHYTHM_MODES = new Set<string>(["regular", "night", "flexible"]);

function hhmm(v: unknown): string {
  const m = typeof v === "string" ? /^(\d{1,2}):(\d{2})$/.exec(v.trim()) : null;
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return "";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

export function normalizeUserRhythm(input: unknown): UserRhythm {
  const r = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const mode = typeof r.mode === "string" && RHYTHM_MODES.has(r.mode) ? (r.mode as UserRhythmMode) : "";
  return { mode, sleepAt: hhmm(r.sleepAt), wakeAt: hhmm(r.wakeAt) };
}

const VIEW_IDS = new Set<string>(WORLD_VIEWS.map(v => v.id));

function str(v: unknown, max = 80): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export function defaultRealWorldCharacter(): RealWorldCharacter {
  return { city: "", virtualName: "", worldView: "default", eraName: "", eraYear: 0, eraAnchor: 0, ancientHours: false };
}

export function defaultRealWorldSettings(): RealWorldSettings {
  return {
    version: 1,
    user: { city: "", virtualName: "", timeZone: "", rhythm: { mode: "", sleepAt: "", wakeAt: "" } },
    weatherEnabled: false,
    holidaysEnabled: false,
    characters: {},
  };
}

export function normalizeRealWorldSettings(input: unknown): RealWorldSettings {
  const out = defaultRealWorldSettings();
  try {
    if (!input || typeof input !== "object") return out;
    const raw = input as Record<string, unknown>;
    const u = (raw.user && typeof raw.user === "object" ? raw.user : {}) as Record<string, unknown>;
    out.user = { city: str(u.city), virtualName: str(u.virtualName), timeZone: str(u.timeZone, 60), rhythm: normalizeUserRhythm(u.rhythm) };
    out.weatherEnabled = raw.weatherEnabled === true;
    out.holidaysEnabled = raw.holidaysEnabled === true;
    if (raw.migratedFromImported === true) out.migratedFromImported = true;
    if (typeof raw.cwaAuthCode === "string" && raw.cwaAuthCode.trim()) out.cwaAuthCode = raw.cwaAuthCode.trim().slice(0, 100);
    if (raw.characters && typeof raw.characters === "object") {
      for (const [id, v] of Object.entries(raw.characters as Record<string, unknown>)) {
        if (!id || !v || typeof v !== "object") continue;
        const c = v as Record<string, unknown>;
        const view = typeof c.worldView === "string" && VIEW_IDS.has(c.worldView) ? (c.worldView as WorldView) : "default";
        const eraYear = typeof c.eraYear === "number" && Number.isFinite(c.eraYear) && c.eraYear > 0 ? Math.min(Math.floor(c.eraYear), 99999) : 0;
        const eraAnchor = typeof c.eraAnchor === "number" && Number.isFinite(c.eraAnchor) && c.eraAnchor > 0 ? Math.floor(c.eraAnchor) : 0;
        const entry: RealWorldCharacter = {
          city: str(c.city), virtualName: str(c.virtualName), worldView: view,
          eraName: str(c.eraName, 12), eraYear, eraAnchor, ancientHours: c.ancientHours === true,
        };
        out.characters[id] = entry;
      }
    }
  } catch {
    /* 回傳預設 */
  }
  return out;
}

export function loadRealWorldSettings(): RealWorldSettings {
  try {
    const raw = kvGet(REAL_WORLD_KEY);
    if (!raw) return defaultRealWorldSettings();
    return normalizeRealWorldSettings(JSON.parse(raw));
  } catch {
    return defaultRealWorldSettings();
  }
}

export function saveRealWorldSettings(settings: RealWorldSettings): void {
  kvSet(REAL_WORLD_KEY, JSON.stringify(normalizeRealWorldSettings(settings)));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(REAL_WORLD_UPDATED_EVENT));
}
