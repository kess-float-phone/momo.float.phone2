// app/api/watch/route.ts — 一起看：回傳影片標題與公開字幕。
// 只收 platform=youtube|bilibili 與固定格式的影片編號；不收任何網址，所以不會被拿去打別的站。
// 不記錄請求內容、不用金鑰、不帶 cookie。同一支影片在實例記憶體留 10 分鐘，擋掉連續重打。

import { NextResponse } from "next/server";
import OpenCC from "opencc-js/cn2t";
import { fetchWatchInfo, isValidWatchId, type WatchInfo, type WatchPlatform } from "@/lib/watch-captions";

export const maxDuration = 30;

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 40;
// 外部片名與字幕若是簡體，轉成台灣繁體再給畫面和提示詞（CLAUDE.md 繁體規則）
const toTw = OpenCC.Converter({ from: "cn", to: "twp" });
function toTraditional(info: WatchInfo): WatchInfo {
  return { ...info, title: toTw(info.title), author: toTw(info.author), cues: info.cues.map(([t, text]) => [t, toTw(text)] as [number, string]) };
}

const cache = new Map<string, { at: number; data: WatchInfo }>();

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const platform = sp.get("platform") ?? "";
  const id = sp.get("id") ?? "";
  const page = Number(sp.get("page") ?? "1");
  if ((platform !== "youtube" && platform !== "bilibili") || !isValidWatchId(platform, id)) {
    return NextResponse.json({ error: "影片連結格式不對" }, { status: 400 });
  }
  const key = `${platform}:${id}:${page}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(hit.data, { headers: { "cache-control": "private, max-age=300" } });
  }
  try {
    const data = toTraditional(await fetchWatchInfo(platform as WatchPlatform, id, page));
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, { at: Date.now(), data });
    return NextResponse.json(data, { headers: { "cache-control": "private, max-age=300" } });
  } catch {
    return NextResponse.json({ error: "暫時抓不到影片資料" }, { status: 502 });
  }
}
