// lib/watch-captions.ts — 一起看：伺服器端抓影片標題與公開字幕（瀏覽器直連會被 CORS 擋）。
// 只認 YouTube／Bilibili 兩個站的公開資料：不帶任何 cookie、不用金鑰、不記錄使用者資料。
// 沒有字幕不算錯誤：回傳 cues 為空，前端改成只講片名與播到哪。
// 本檔不 import 任何東西，方便直接用 node 跑單元驗證。

export type WatchPlatform = "youtube" | "bilibili";

export type WatchCue = [start: number, text: string];

export type WatchInfo = {
  platform: WatchPlatform;
  id: string;
  title: string;
  author: string;
  /** 秒；未知為 0 */
  duration: number;
  cues: WatchCue[];
  /** 字幕語言代碼；沒有字幕為空字串 */
  captionLang: string;
};

const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const BV_ID_RE = /^BV1[A-Za-z0-9]{9}$/;

const FETCH_TIMEOUT_MS = 8000;
const MAX_BYTES = 2_000_000;
const MAX_CUES = 4000;
const MAX_CUE_CHARS = 200;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export function isValidWatchId(platform: string, id: string): boolean {
  if (platform === "youtube") return YT_ID_RE.test(id);
  if (platform === "bilibili") return BV_ID_RE.test(id);
  return false;
}

/** 字幕語言偏好：台灣繁體優先，其次其他中文，再英文，最後第一條。 */
const LANG_PREFERENCE = ["zh-Hant", "zh-TW", "zh-HK", "zh-Hans", "zh-CN", "zh", "ai-zh", "en"];

export function pickLangIndex(langs: string[]): number {
  if (!langs.length) return -1;
  for (const want of LANG_PREFERENCE) {
    const idx = langs.findIndex((l) => l === want || l.startsWith(`${want}-`));
    if (idx >= 0) return idx;
  }
  return 0;
}

async function fetchLimited(url: string, init: RequestInit = {}): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      redirect: "follow",
      cache: "no-store",
      headers: { "user-agent": UA, "accept-language": "zh-TW,zh;q=0.9,en;q=0.8", ...(init.headers ?? {}) },
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const reader = res.body?.getReader();
    if (!reader) return await res.text();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw new Error("too large");
      }
      chunks.push(value);
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
    return new TextDecoder("utf-8").decode(buf);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string, init: RequestInit = {}): Promise<unknown> {
  return JSON.parse(await fetchLimited(url, init));
}

function cleanCueText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_CUE_CHARS);
}

function finishCues(cues: WatchCue[]): WatchCue[] {
  return cues
    .filter((c) => c[1] && Number.isFinite(c[0]))
    .sort((a, b) => a[0] - b[0])
    .slice(0, MAX_CUES);
}

// ── YouTube ──

type YtTrack = { baseUrl?: string; languageCode?: string; kind?: string };

function isYoutubeTimedtextUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    if (u.hostname !== "www.youtube.com") return null;
    if (u.pathname !== "/api/timedtext") return null;
    return u;
  } catch {
    return null;
  }
}

async function youtubeCaptionTracks(id: string): Promise<YtTrack[]> {
  // 先走 innertube（ANDROID 用戶端回傳的字幕軌網址可直接取）
  try {
    const data = (await fetchJson("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip" },
      body: JSON.stringify({
        videoId: id,
        context: { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 34, hl: "zh-TW" } },
      }),
    })) as { captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: YtTrack[] } } };
    const tracks = data.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (tracks?.length) return tracks;
  } catch { /* 改走網頁解析 */ }
  // 退路：從觀看頁抓 captionTracks
  const html = await fetchLimited(`https://www.youtube.com/watch?v=${id}`, { headers: { cookie: "CONSENT=YES+1; SOCS=CAI" } });
  const m = html.match(/"captionTracks":(\[.*?\])(?:,"audioTracks"|,"translationLanguages")/s);
  if (!m) return [];
  try {
    return JSON.parse(m[1]) as YtTrack[];
  } catch {
    return [];
  }
}

function parseYoutubeJson3(data: unknown): WatchCue[] {
  const events = (data as { events?: Array<{ tStartMs?: number; segs?: Array<{ utf8?: string }> }> })?.events;
  if (!Array.isArray(events)) return [];
  const cues: WatchCue[] = [];
  for (const ev of events) {
    if (!ev.segs || typeof ev.tStartMs !== "number") continue;
    const text = cleanCueText(ev.segs.map((s) => s.utf8 ?? "").join(""));
    if (text) cues.push([Math.round(ev.tStartMs / 100) / 10, text]);
  }
  return cues;
}

async function youtubeInfo(id: string): Promise<WatchInfo> {
  const info: WatchInfo = { platform: "youtube", id, title: "", author: "", duration: 0, cues: [], captionLang: "" };
  try {
    const oe = (await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`,
    )) as { title?: string; author_name?: string };
    info.title = String(oe.title ?? "").slice(0, 200);
    info.author = String(oe.author_name ?? "").slice(0, 100);
  } catch { /* 標題取不到就留空 */ }
  try {
    const tracks = (await youtubeCaptionTracks(id)).filter((t) => t.baseUrl && isYoutubeTimedtextUrl(t.baseUrl));
    const idx = pickLangIndex(tracks.map((t) => t.languageCode ?? ""));
    if (idx >= 0) {
      const url = isYoutubeTimedtextUrl(tracks[idx].baseUrl!)!;
      url.searchParams.set("fmt", "json3");
      const cues = parseYoutubeJson3(await fetchJson(url.toString()));
      if (cues.length) {
        info.cues = finishCues(cues);
        info.captionLang = tracks[idx].languageCode ?? "";
      }
    }
  } catch { /* 字幕失敗不影響標題 */ }
  return info;
}

// ── Bilibili ──

function isBilibiliSubtitleUrl(raw: string): string | null {
  try {
    const u = new URL(raw.startsWith("//") ? `https:${raw}` : raw);
    if (u.protocol !== "https:") return null;
    if (u.hostname !== "hdslb.com" && !u.hostname.endsWith(".hdslb.com")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

async function bilibiliInfo(bvid: string, page: number): Promise<WatchInfo> {
  const info: WatchInfo = { platform: "bilibili", id: bvid, title: "", author: "", duration: 0, cues: [], captionLang: "" };
  const headers = { referer: "https://www.bilibili.com/" };
  let cid = 0;
  try {
    // wbi/view 不必簽章也能讀；舊的 view 端點在部分網路會被擋成驗證頁
    const view = (await fetchJson(`https://api.bilibili.com/x/web-interface/wbi/view?bvid=${bvid}`, { headers })) as {
      data?: { title?: string; owner?: { name?: string }; duration?: number; cid?: number; pages?: Array<{ cid: number; duration?: number }> };
    };
    const d = view.data;
    info.title = String(d?.title ?? "").slice(0, 200);
    info.author = String(d?.owner?.name ?? "").slice(0, 100);
    const p = d?.pages?.[page - 1];
    cid = p?.cid ?? d?.cid ?? 0;
    info.duration = Number(p?.duration ?? d?.duration ?? 0) || 0;
  } catch { /* 取不到就只回空資訊 */ }
  if (!cid) return info;
  try {
    const player = (await fetchJson(`https://api.bilibili.com/x/player/v2?bvid=${bvid}&cid=${cid}`, { headers })) as {
      data?: { subtitle?: { subtitles?: Array<{ lan?: string; subtitle_url?: string }> } };
    };
    const list = (player.data?.subtitle?.subtitles ?? []).filter((s) => s.subtitle_url && isBilibiliSubtitleUrl(s.subtitle_url));
    const idx = pickLangIndex(list.map((s) => s.lan ?? ""));
    if (idx >= 0) {
      const body = (await fetchJson(isBilibiliSubtitleUrl(list[idx].subtitle_url!)!)) as {
        body?: Array<{ from?: number; content?: string }>;
      };
      const cues: WatchCue[] = [];
      for (const row of body.body ?? []) {
        const text = cleanCueText(String(row.content ?? ""));
        if (text && typeof row.from === "number") cues.push([Math.round(row.from * 10) / 10, text]);
      }
      if (cues.length) {
        info.cues = finishCues(cues);
        info.captionLang = list[idx].lan ?? "";
      }
    }
  } catch { /* 字幕失敗不影響標題 */ }
  return info;
}

export async function fetchWatchInfo(platform: WatchPlatform, id: string, page = 1): Promise<WatchInfo> {
  if (!isValidWatchId(platform, id)) throw new Error("bad id");
  const p = Number.isInteger(page) && page >= 1 && page <= 200 ? page : 1;
  return platform === "youtube" ? youtubeInfo(id) : bilibiliInfo(id, p);
}
