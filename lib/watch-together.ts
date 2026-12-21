// lib/watch-together.ts — 一起看：貼影片連結，他陪你看、跟著字幕聊。
// 和「共讀」（讀書）無關。本檔管：連結解析、每個私聊的進行中場次（KV）、看過的影片紀錄（備份）、
// 畫面開著時的即時狀態（只在記憶體）與私聊提示詞段落。取字幕在伺服器 /api/watch。
import { kvGet, kvSet } from "./kv-db";
import type { WatchCue, WatchPlatform } from "./watch-captions";

export type { WatchCue, WatchPlatform };

/** 進行中場次；不進備份（快取性質）。 */
export const WATCH_SESSION_KEY = "float_watch_session_v1";
/** 看過的影片（片名＋連結＋日期），進備份。 */
export const WATCH_HISTORY_KEY = "float_watch_history_v1";
export const WATCH_HISTORY_MAX = 50;

export type WatchTarget = { platform: WatchPlatform; id: string; page: number; startSec: number };

export type WatchSession = WatchTarget & {
  title: string;
  url: string;
  startedAt: number;
  /** 上次離開時播到幾秒，下次接著看 */
  lastPosition: number;
};

export type WatchHistoryItem = { platform: WatchPlatform; id: string; title: string; url: string; at: number };

export type WatchInfoResponse = {
  platform: WatchPlatform;
  id: string;
  title: string;
  author: string;
  duration: number;
  cues: WatchCue[];
  captionLang: string;
};

function parseSeconds(raw: string | null): number {
  if (!raw) return 0;
  const m = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

/** 從貼上的文字找出 YouTube／Bilibili 影片；認不得回 null。 */
export function parseWatchUrl(input: string): WatchTarget | null {
  const text = input.trim();
  if (!text) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
  if (host === "youtu.be") {
    const id = u.pathname.split("/")[1] ?? "";
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? { platform: "youtube", id, page: 1, startSec: parseSeconds(u.searchParams.get("t")) } : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    const id = u.searchParams.get("v") || (["shorts", "embed", "live", "v"].includes(parts[0]) ? parts[1] : "") || "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
    return { platform: "youtube", id, page: 1, startSec: parseSeconds(u.searchParams.get("t") || u.searchParams.get("start")) };
  }
  if (host === "bilibili.com") {
    const m = u.pathname.match(/\/video\/(BV1[A-Za-z0-9]{9})/);
    if (!m) return null;
    const page = Math.max(1, Math.min(200, Math.floor(Number(u.searchParams.get("p")) || 1)));
    return { platform: "bilibili", id: m[1], page, startSec: parseSeconds(u.searchParams.get("t")) };
  }
  return null;
}

export function buildWatchEmbedUrl(t: WatchTarget, startSec = t.startSec): string {
  if (t.platform === "youtube") {
    const origin = typeof window !== "undefined" ? `&origin=${encodeURIComponent(window.location.origin)}` : "";
    const start = startSec > 0 ? `&start=${Math.floor(startSec)}` : "";
    return `https://www.youtube.com/embed/${t.id}?enablejsapi=1&playsinline=1&rel=0${start}${origin}`;
  }
  const start = startSec > 0 ? `&t=${Math.floor(startSec)}` : "";
  return `https://player.bilibili.com/player.html?bvid=${t.id}&page=${t.page}&autoplay=0&high_quality=1&danmaku=0${start}`;
}

export function watchCanonicalUrl(t: WatchTarget): string {
  return t.platform === "youtube"
    ? `https://www.youtube.com/watch?v=${t.id}`
    : `https://www.bilibili.com/video/${t.id}${t.page > 1 ? `?p=${t.page}` : ""}`;
}

export function fmtWatchClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// ── 場次與歷史（KV）──

function readMap<T>(key: string): Record<string, T> {
  try {
    const parsed = JSON.parse(kvGet(key) || "null") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, T>) : {};
  } catch {
    return {};
  }
}

export function loadWatchSession(chatSessionId: string): WatchSession | null {
  const s = readMap<WatchSession>(WATCH_SESSION_KEY)[chatSessionId];
  return s && typeof s.id === "string" && parseWatchUrl(watchCanonicalUrl(s)) ? s : null;
}

export function saveWatchSession(chatSessionId: string, session: WatchSession): void {
  const map = readMap<WatchSession>(WATCH_SESSION_KEY);
  map[chatSessionId] = session;
  kvSet(WATCH_SESSION_KEY, JSON.stringify(map));
}

export function clearWatchSession(chatSessionId: string): void {
  const map = readMap<WatchSession>(WATCH_SESSION_KEY);
  if (!(chatSessionId in map)) return;
  delete map[chatSessionId];
  kvSet(WATCH_SESSION_KEY, JSON.stringify(map));
}

export function loadWatchHistory(): WatchHistoryItem[] {
  try {
    const parsed = JSON.parse(kvGet(WATCH_HISTORY_KEY) || "[]") as unknown;
    return Array.isArray(parsed) ? (parsed as WatchHistoryItem[]).filter((x) => x && typeof x.id === "string") : [];
  } catch {
    return [];
  }
}

export function recordWatchHistory(item: WatchHistoryItem): void {
  const rest = loadWatchHistory().filter((x) => !(x.platform === item.platform && x.id === item.id));
  kvSet(WATCH_HISTORY_KEY, JSON.stringify([item, ...rest].slice(0, WATCH_HISTORY_MAX)));
}

// ── 畫面開著時的即時狀態（只在記憶體）──

type LiveState = {
  chatSessionId: string;
  platform: WatchPlatform;
  title: string;
  cues: WatchCue[];
  hasCaptions: boolean;
  /** 最近一次回報的播放位置（秒） */
  position: number;
  playing: boolean;
  /** 回報當下的時間，用來把「播放中」往後推算 */
  reportedAt: number;
  /** 位置是否為估算（Bilibili 播放器不對外回報） */
  estimated: boolean;
};

let live: LiveState | null = null;

export function setWatchLive(state: LiveState | null): void {
  live = state;
}

export function patchWatchLive(patch: Partial<LiveState>): void {
  if (live) live = { ...live, ...patch };
}

function currentPosition(l: LiveState): number {
  return l.playing ? l.position + (Date.now() - l.reportedAt) / 1000 : l.position;
}

/** 目前時間前後的字幕：最近 60 秒內、到現在為止的最後幾句。 */
export function cuesAround(cues: WatchCue[], pos: number, maxLines = 6): WatchCue[] {
  let hi = -1;
  let lo = 0;
  let r = cues.length - 1;
  while (lo <= r) {
    const mid = (lo + r) >> 1;
    if (cues[mid][0] <= pos + 2) { hi = mid; lo = mid + 1; } else r = mid - 1;
  }
  if (hi < 0) return [];
  return cues.slice(Math.max(0, hi - maxLines + 1), hi + 1).filter((c) => pos - c[0] <= 60);
}

/** 私聊提示詞段落；沒開著這個聊天的一起看畫面時回空字串。 */
export function buildWatchTogetherBlock(chatSessionId: string): string {
  const l = live;
  if (!l || l.chatSessionId !== chatSessionId) return "";
  const pos = currentPosition(l);
  const site = l.platform === "youtube" ? "YouTube" : "Bilibili";
  const state = l.playing ? "播放中" : "暫停或尚未開始";
  const head = `正在一起看影片：${l.title ? `《${l.title.slice(0, 80)}》` : "（片名未知）"}（${site}，約播到 ${fmtWatchClock(pos)}，${state}${l.estimated ? "，位置是估算的" : ""}）`;
  if (!l.hasCaptions) {
    return `${head}\n這支影片沒有字幕：你只知道片名和播到哪，看不到畫面內容，不要假裝看到或編造劇情；使用者可能會傳截圖給你。\n（使用者正開著影片和你一起看，自然地聊，不必每句都提影片。）`;
  }
  const lines = cuesAround(l.cues, pos).map((c) => `${fmtWatchClock(c[0])} ${c[1].slice(0, 100)}`);
  const sub = lines.length ? `這一刻前後的字幕：\n${lines.join("\n")}` : "這一刻附近沒有字幕台詞。";
  return `${head}\n${sub}\n（字幕只是台詞，看不到畫面；使用者正開著影片和你一起看，自然地聊，不必逐句評論。）`;
}
