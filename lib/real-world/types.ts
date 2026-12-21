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
};

export type RealWorldSettings = {
  version: 1;
  user: { city: string; virtualName: string; timeZone: string };
  weatherEnabled: boolean;
  holidaysEnabled: boolean;
  characters: Record<string, RealWorldCharacter>;
  migratedFromImported?: boolean;
  cwaAuthCode?: string;
};

const VIEW_IDS = new Set<string>(WORLD_VIEWS.map(v => v.id));

function str(v: unknown, max = 80): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export function defaultRealWorldCharacter(): RealWorldCharacter {
  return { city: "", virtualName: "", worldView: "default" };
}

export function defaultRealWorldSettings(): RealWorldSettings {
  return {
    version: 1,
    user: { city: "", virtualName: "", timeZone: "" },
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
    out.user = { city: str(u.city), virtualName: str(u.virtualName), timeZone: str(u.timeZone, 60) };
    out.weatherEnabled = raw.weatherEnabled === true;
    out.holidaysEnabled = raw.holidaysEnabled === true;
    if (raw.migratedFromImported === true) out.migratedFromImported = true;
    if (typeof raw.cwaAuthCode === "string" && raw.cwaAuthCode.trim()) out.cwaAuthCode = raw.cwaAuthCode.trim().slice(0, 100);
    if (raw.characters && typeof raw.characters === "object") {
      for (const [id, v] of Object.entries(raw.characters as Record<string, unknown>)) {
        if (!id || !v || typeof v !== "object") continue;
        const c = v as Record<string, unknown>;
        const view = typeof c.worldView === "string" && VIEW_IDS.has(c.worldView) ? (c.worldView as WorldView) : "default";
        const entry: RealWorldCharacter = { city: str(c.city), virtualName: str(c.virtualName), worldView: view };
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
