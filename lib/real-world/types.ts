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
  /** 和使用者的關係：標籤（可複選）＋自由描述；空＝沒設，照人設 */
  relations: string[];
  relationNote: string;
  /** 能不能見面：空＝依世界觀預設；special 時 meetNote 是描述 */
  meetMode: MeetMode;
  meetNote: string;
};

export type MeetMode = "" | "yes" | "sometimes" | "no" | "special";

/** 使用者作息：空字串＝沒設（維持原行為） */
export type UserRhythmMode = "" | "regular" | "night" | "flexible";
export type UserRhythm = { mode: UserRhythmMode; sleepAt: string; wakeAt: string };

/** 隱藏地點：在圈內不查地圖，只說「在○○附近」。中心是使用者自己設的點，不是行蹤。 */
export type PrivacyZone = { id: string; name: string; lat: number; lng: number; radiusM: number; /** 那裡是哪個城市、哪個國家（查一次就記著，天氣和「在不在外地」用）；還沒查到就沒有 */ city?: string; country?: string };
export type LocationPrecision = "city" | "district";
/** 定位開著時，角色會知道什麼。outings 出門和回來；trips 去外地和出國；where 現在在哪裡；weather 那邊的天氣 */
export type LocationShare = { outings: boolean; trips: boolean; where: boolean; weather: boolean };
export const LOCATION_SHARE_ALL: LocationShare = { outings: true, trips: true, where: true, weather: true };
export const LOCATION_SHARE_WEATHER: LocationShare = { outings: false, trips: false, where: false, weather: true };
/** 天氣從哪裡來：兩個免費的，或中央氣象署（只有台灣縣市，要授權碼） */
export type WeatherSource = "openmeteo" | "wttr" | "cwa";
/** 跟隨手機位置。visibleTo：null＝所有角色，陣列＝只有這些角色（空陣列＝沒有人）。 */
export type UserLocationSettings = {
  enabled: boolean;
  precision: LocationPrecision;
  zones: PrivacyZone[];
  visibleTo: string[] | null;
  weatherFollow: boolean;
  /** 沒有＝還沒選過（第一次打開時問） */
  share?: LocationShare;
};
export const ZONE_RADIUS_OPTIONS = [200, 500, 1000, 2000, 5000] as const;
export const MAX_PRIVACY_ZONES = 8;

export function defaultUserLocationSettings(): UserLocationSettings {
  return { enabled: false, precision: "city", zones: [], visibleTo: null, weatherFollow: true };
}

/** 空白、沒填是缺值，不是 0 */
const numberOf = (value: unknown) => value === null || String(value).trim() === "" ? Number.NaN : Number(value);

/** 照字數上限裁掉，不把表情符號切成一半 */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

function normalizeLocation(input: unknown): UserLocationSettings {
  const out = defaultUserLocationSettings();
  if (!input || typeof input !== "object") return out;
  const r = input as Record<string, unknown>;
  out.enabled = r.enabled === true;
  out.precision = r.precision === "district" ? "district" : "city";
  out.weatherFollow = r.weatherFollow !== false;
  if (r.share && typeof r.share === "object") {
    const share = r.share as Record<string, unknown>;
    out.share = { outings: share.outings === true, trips: share.trips === true, where: share.where === true, weather: share.weather === true };
    out.weatherFollow = out.share.weather;
  } else if (out.enabled) out.share = { ...LOCATION_SHARE_ALL, weather: out.weatherFollow }; // 以前就開著的：四項照舊都給
  if (Array.isArray(r.zones)) {
    for (const z of r.zones) {
      if (out.zones.length >= MAX_PRIVACY_ZONES) break; // 壞掉的不佔名額
      if (!z || typeof z !== "object") continue;
      const zz = z as Record<string, unknown>;
      const lat = numberOf(zz.lat);
      const lng = numberOf(zz.lng);
      const radiusM = numberOf(zz.radiusM);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      out.zones.push({
        id: typeof zz.id === "string" && zz.id ? zz.id : `zone-${out.zones.length}`,
        name: (typeof zz.name === "string" ? clipText(zz.name.trim(), 12) : "") || "隱藏地點",
        lat, lng,
        radiusM: Number.isFinite(radiusM) ? Math.min(Math.max(Math.round(radiusM), 100), 20000) : 500,
        ...(typeof zz.city === "string" && zz.city.trim() ? { city: clipText(zz.city.trim(), 40) } : {}),
        ...(typeof zz.country === "string" && zz.country.trim() ? { country: clipText(zz.country.trim(), 40) } : {}),
      });
    }
  }
  // 範圍資料壞掉時當作「沒有人」，不放寬成所有角色
  if (r.visibleTo === null || r.visibleTo === undefined) out.visibleTo = null;
  else out.visibleTo = Array.isArray(r.visibleTo) ? r.visibleTo.filter((id): id is string => typeof id === "string" && !!id) : [];
  return out;
}

export type RealWorldSettings = {
  version: 1;
  user: { city: string; virtualName: string; timeZone: string; rhythm: UserRhythm };
  location: UserLocationSettings;
  weatherEnabled: boolean;
  holidaysEnabled: boolean;
  characters: Record<string, RealWorldCharacter>;
  migratedFromImported?: boolean;
  cwaAuthCode?: string;
  /** 沒有＝照有沒有授權碼決定（見 weatherSourceOf） */
  weatherSource?: WeatherSource;
};

/** 舊設定：填過授權碼的照用氣象署，其他用 Open-Meteo */
export const weatherSourceOf = (s: Pick<RealWorldSettings, "weatherSource" | "cwaAuthCode">): WeatherSource => s.weatherSource ?? (s.cwaAuthCode?.trim() ? "cwa" : "openmeteo");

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

const MEET_MODES = new Set<string>(["yes", "sometimes", "no", "special"]);
const RELATION_LABELS = new Set<string>(["朋友", "曖昧", "交往", "伴侶", "家人", "兄妹", "姊弟", "青梅竹馬", "同事", "師生"]);

const VIEW_IDS = new Set<string>(WORLD_VIEWS.map(v => v.id));

function str(v: unknown, max = 80): string {
  return typeof v === "string" ? clipText(v.trim(), max) : "";
}

export function defaultRealWorldCharacter(): RealWorldCharacter {
  return { city: "", virtualName: "", worldView: "default", eraName: "", eraYear: 0, eraAnchor: 0, ancientHours: false, relations: [], relationNote: "", meetMode: "", meetNote: "" };
}

export function defaultRealWorldSettings(): RealWorldSettings {
  return {
    version: 1,
    user: { city: "", virtualName: "", timeZone: "", rhythm: { mode: "", sleepAt: "", wakeAt: "" } },
    location: defaultUserLocationSettings(),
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
    out.location = normalizeLocation(raw.location);
    out.weatherEnabled = raw.weatherEnabled === true;
    out.holidaysEnabled = raw.holidaysEnabled === true;
    if (raw.migratedFromImported === true) out.migratedFromImported = true;
    if (typeof raw.cwaAuthCode === "string" && raw.cwaAuthCode.trim()) out.cwaAuthCode = raw.cwaAuthCode.trim().slice(0, 100);
    if (raw.weatherSource === "openmeteo" || raw.weatherSource === "wttr" || raw.weatherSource === "cwa") out.weatherSource = raw.weatherSource;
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
          relations: Array.isArray(c.relations) ? Array.from(new Set(c.relations.filter((l): l is string => typeof l === "string" && RELATION_LABELS.has(l)))) : [],
          relationNote: str(c.relationNote, 200),
          meetMode: typeof c.meetMode === "string" && MEET_MODES.has(c.meetMode) ? (c.meetMode as MeetMode) : "",
          meetNote: str(c.meetNote, 100),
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
