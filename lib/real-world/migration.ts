// lib/real-world/migration.ts — 偵測匯入的天氣 App（weather.aurora）資料。唯讀，不改不刪。
import { kvGet } from "@/lib/kv-db";
import { loadInstalledCustomApps } from "@/lib/custom-app-storage";
import { loadChatPlugins } from "@/lib/chat-plugin-storage";
import { loadRealWorldSettings, saveRealWorldSettings } from "./types";

const PREFIX = "ai_phone_custom_app_data_v1:";
const NAME_FIELDS = /^(city|cityname|name|place|location|title|label)$/i;

export type ImportedWeatherInfo = { found: boolean; cities: string[]; hasAuthCode: boolean; authCode?: string };

function walk(value: unknown, out: { cities: Set<string>; code?: string }, depth: number, field = ""): void {
  if (depth > 6 || value == null) return;
  if (typeof value === "string") {
    const t = value.trim();
    if (/^CWA-/.test(t)) {
      out.code = out.code ?? t;
    } else if (t && t.length <= 40 && NAME_FIELDS.test(field) && !/^https?:/i.test(t) && !/^data:/i.test(t)) {
      if (out.cities.size < 20) out.cities.add(t);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value.slice(0, 200)) walk(v, out, depth + 1, field);
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, out, depth + 1, k);
  }
}

function readParsed(key: string): unknown {
  try {
    const raw = kvGet(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function findImportedWeatherApp(): ImportedWeatherInfo {
  try {
    const app = loadInstalledCustomApps().find(a => a.manifest?.id === "weather.aurora");
    if (!app) return { found: false, cities: [], hasAuthCode: false };
    const out: { cities: Set<string>; code?: string } = { cities: new Set() };
    for (const key of [`${PREFIX}${app.id}/settings`, `${PREFIX}${app.id}/places`, `${PREFIX}${app.id}`]) {
      walk(readParsed(key), out, 0);
    }
    return { found: true, cities: [...out.cities], hasAuthCode: !!out.code, authCode: out.code };
  } catch {
    return { found: false, cities: [], hasAuthCode: false };
  }
}

export function isWeatherCompanionPluginActive(): boolean {
  try {
    return loadChatPlugins().some(p => p.manifest.id === "app-card-tap-fix" && p.enabled);
  } catch {
    return false;
  }
}

/** 自動帶入一次（Amber 同意天氣合併）：只複製、不刪舊 App 的資料；已帶過就不再動。 */
export function autoImportWeatherAppOnce(): boolean {
  try {
    if (loadRealWorldSettings().migratedFromImported) return false;
    const info = findImportedWeatherApp();
    if (!info.found) return false;
    importWeatherAppData(info);
    return true;
  } catch {
    return false;
  }
}

/** 使用者按「帶入」：城市和授權碼都只在我這邊為空時填入。 */
export function importWeatherAppData(info: ImportedWeatherInfo): void {
  const s = loadRealWorldSettings();
  if (!s.user.city && info.cities[0]) s.user.city = info.cities[0];
  if (info.authCode && !s.cwaAuthCode) s.cwaAuthCode = info.authCode;
  s.migratedFromImported = true;
  saveRealWorldSettings(s);
}
