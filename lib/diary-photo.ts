"use client";

// 日記上那張照片：自己放、生成、換回角色頭像。
// 圖放在主題素材庫（跟聊天圖片同一個地方），備份、還原、清理都走原本那一套；日記只記編號。

import { useEffect, useState } from "react";

import { setDiaryEntryPhoto, DIARY_PHOTO_ID_PREFIX } from "./diary-entry-storage";
import { DIARY_ENTRIES_UPDATED_EVENT } from "./diary-entry-timer-service";
import type { DiaryEntry, DiaryEntryPhoto } from "./diary-entry-types";
import { describeEmptyImageResult, explainImageGenerationGap, generateImageFromConfiguredApi, ImageGenerationError, photoPeople } from "./image-generation-service";
import { dropPeopleNames, resolvePhotoCast, type PhotoPerson } from "./image-photo-cast";
import { deleteMediaRef } from "./media-cache-storage";
import { deleteThemeAsset, getThemeAssetDataUrl, saveThemeAssetFromBlob } from "./theme-storage";
import type { ThemeAssetType } from "./theme-types";
import { explainRequestFailure } from "./usage-log";

/** 生圖還缺什麼（照這位角色在手記用的方案看）；設定好了就是 null */
export function explainDiaryImageGap(characterId: string): string | null {
  return explainImageGenerationGap(characterId, "diary");
}

export function isDiaryImageReady(characterId: string): boolean {
  return explainDiaryImageGap(characterId) === null;
}

/** 正文裡認得出來的地方、物件；長的寫前面，「咖啡店」才不會又算成「咖啡」 */
const PLACES = /河堤|海邊|海灘|沙灘|碼頭|湖邊|溪邊|山頂|步道|公園|植物園|動物園|遊樂園|車站|月台|機場|咖啡[店廳館]|書店|花店|唱片行|便利商店|超市|菜市場|市場|夜市|百貨公司|餐廳|麵店|酒吧|電影院|美術館|博物館|圖書館|教室|操場|辦公室|醫院|診所|健身房|游泳池|廚房|陽台|客廳|臥室|書房|浴室|頂樓|天台|騎樓|巷口|天橋/g;
const THINGS = /咖啡|熱茶|雨傘|蛋糕|麵包|便當|吉他|鋼琴|相機|腳踏車|機車|書桌|檯燈|盆栽|花束|玫瑰|向日葵|晚霞|夕陽|日出|彩虹|月亮|星空|貓|狗/g;
/** 沒發生、以後才要、別人那邊的不算 */
const NOT_THERE = /沒|不|想|要|如果|要是|夢|以前|小時候|明天|下次|改天|計畫|打算|約|聽說|像/;

/** 正文裡寫得明確的一個地點；沒有地點才找一個物件。兩個以上或都沒有就不猜 */
export function pickDiarySubject(body: string): string {
  const clauses = body.split(/[，。！？；、,.!?;\n]+/);
  const found = (pattern: RegExp, text: (clause: string) => string) => new Set(clauses.flatMap(clause =>
    [...text(clause).matchAll(pattern)].filter(match => !NOT_THERE.test(text(clause).slice(0, match.index))).map(match => match[0])));
  const places = found(PLACES, clause => clause);
  if (places.size > 0) return places.size === 1 ? [...places][0] : "";
  const things = found(THINGS, clause => clause.replace(PLACES, ""));
  return things.size === 1 ? [...things][0] : "";
}

const imageBlock = (entry: DiaryEntry) => entry.blocks.find((block): block is Extract<DiaryEntry["blocks"][number], { type: "image" }> => block.type === "image");

/** 畫面描述：角色自己寫了畫面就用那個；沒有就只送標題、天氣、氣氛和正文裡明確的一個地點或物件。不另外呼叫文字模型 */
export function buildDiaryPhotoPrompt(entry: DiaryEntry, people: PhotoPerson[] = []): string {
  const image = imageBlock(entry);
  const all = people.some(person => person.id === entry.characterId) ? people : [...people, { id: entry.characterId, name: entry.characterName }];
  const title = dropPeopleNames(entry.title, all);
  const named = image && resolvePhotoCast({ description: image.description, people: all, senderId: entry.characterId, userId: people.find(person => person.id.startsWith("user:"))?.id }).kind === "named";
  const subject = image ? "" : pickDiarySubject(entry.body);
  const scene = image
    ? [image.description, named ? image.caption : image.caption && dropPeopleNames(image.caption, all)]
    : [
        `一張夾在日記裡的生活照，拍的是這一天看見的景物${title ? `。日記標題：${title}` : ""}`,
        entry.weather && `天氣：${entry.weather}`,
        entry.mood && `氣氛：${dropPeopleNames(entry.mood, all)}`,
        subject && !title.includes(subject) && `畫面主體：${subject}`,
      ];
  return `${scene.filter(Boolean).map(part => String(part).trim().replace(/[。，]+$/, "")).join("。")}。構圖簡單，接近正方形，畫面裡不要出現文字。`;
}

/** 這篇在存圖、生圖的時候被刪了 */
export const DIARY_GONE_MESSAGE = "這篇日記已經刪掉了，照片沒有留";
/** 每一篇最後選的是第幾次：先選的那張晚存好，不蓋掉後選的 */
const picks = new Map<string, number>();
const nextPick = (entryId: string): number => { const turn = (picks.get(entryId) ?? 0) + 1; picks.set(entryId, turn); return turn; };

/** 回傳這篇還在不在 */
async function storePhoto(entryId: string, blob: Blob, source: DiaryEntryPhoto["source"], turn: number): Promise<boolean> {
  const uuid = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const assetId = await saveThemeAssetFromBlob(blob, "diary_photo" as ThemeAssetType, DIARY_PHOTO_ID_PREFIX + uuid);
  if (picks.get(entryId) !== turn) {
    await deleteThemeAsset(assetId).catch(() => undefined);
    return true;
  }
  if (!setDiaryEntryPhoto(entryId, { source, assetId })) {
    // 存圖的時候這篇被刪了，不留沒人用的圖
    await deleteThemeAsset(assetId).catch(() => undefined);
    return false;
  }
  window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT));
  return true;
}

/** 回傳這篇還在不在 */
export function uploadDiaryPhoto(entryId: string, file: File): Promise<boolean> {
  return storePhoto(entryId, file, "upload", nextPick(entryId));
}

export function resetDiaryPhoto(entryId: string): void {
  nextPick(entryId);
  setDiaryEntryPhoto(entryId, null);
  window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT));
}

export type DiaryPhotoJob = { status: "generating" } | { status: "failed"; error: string };

const jobs = new Map<string, DiaryPhotoJob>();
const listeners = new Set<() => void>();
const setJob = (entryId: string, job: DiaryPhotoJob | null) => {
  if (job) jobs.set(entryId, job);
  else jobs.delete(entryId);
  listeners.forEach(listener => listener());
};
/** 切到背景時請求可能一直掛著 */
const TIMEOUT_MS = 600_000;

/** 按一次呼叫一次生圖 API。離開手記也會繼續，回來看得到狀態；失敗時原本的照片不動。成功回傳 null，失敗回傳原因 */
export async function generateDiaryPhoto(entry: DiaryEntry): Promise<string | null> {
  if (jobs.get(entry.id)?.status === "generating") return null;
  setJob(entry.id, { status: "generating" });
  const turn = nextPick(entry.id);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const result = await generateImageFromConfiguredApi({
      description: buildDiaryPhotoPrompt(entry, photoPeople(entry.characterId, "diary").people),
      characterId: entry.characterId,
      appId: "diary",
      // 寫明誰入鏡才帶參考圖和特徵；風景照不把寫日記的人塞進去
      useReferenceImage: true,
      castFrom: imageBlock(entry)?.description ?? "",
      signal: controller.signal,
    });
    if (!result) throw new ImageGenerationError(describeEmptyImageResult(entry.characterId, "diary"));
    let here = true;
    try {
      here = await storePhoto(entry.id, result.blob, "generated", turn);
    } finally {
      // 生圖服務另外存了一份原圖在媒體快取，日記用自己的那份就好
      await deleteMediaRef(result.mediaRef).catch(() => undefined);
    }
    setJob(entry.id, null);
    return here ? null : DIARY_GONE_MESSAGE;
  } catch (error) {
    const message = controller.signal.aborted ? "等太久了，沒有收到圖"
      : error instanceof ImageGenerationError ? error.message : explainRequestFailure(error);
    setJob(entry.id, { status: "failed", error: message });
    return message;
  } finally {
    clearTimeout(timer);
  }
}

export function useDiaryPhotoJob(entryId: string): DiaryPhotoJob | null {
  const [job, setState] = useState(() => jobs.get(entryId) ?? null);
  useEffect(() => {
    const sync = () => setState(jobs.get(entryId) ?? null);
    sync();
    listeners.add(sync);
    return () => { listeners.delete(sync); };
  }, [entryId]);
  return job;
}

const urls = new Map<string, string>();

/** 這篇夾的照片。讀不到（只還原了文字）就退回頭像，再沒有就用預設那張 */
export function useDiaryPhotoSrc(entry: DiaryEntry, avatar: string): string {
  const fallback = avatar || "/art/diary/photo-default.webp";
  const assetId = entry.photo?.assetId;
  const [loaded, setLoaded] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => {
    if (!assetId || urls.has(assetId)) return;
    let alive = true;
    void getThemeAssetDataUrl(assetId).catch(() => null).then(url => {
      if (url) {
        if (urls.size > 5) urls.delete(urls.keys().next().value as string);
        urls.set(assetId, url);
      }
      if (alive) setLoaded({ id: assetId, url: url || "" });
    });
    return () => { alive = false; };
  }, [assetId]);
  if (!assetId) return fallback;
  const url = urls.get(assetId) ?? (loaded?.id === assetId ? loaded.url : null);
  // null 是還在讀：先空著，不閃一下頭像
  return url === null ? "" : url || fallback;
}
