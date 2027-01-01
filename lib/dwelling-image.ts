import type { DwellingRoom } from "./dwelling-storage";
import { loadDwellingImageEnabled } from "./dwelling-storage";
import { loadBindingConfig, loadImageGenerationSettings, resolveBinding } from "./settings-storage";
import { generateImageFromConfiguredApi } from "./image-generation-service";
import { applyImageGenerationBinding } from "./image-generation-binding";

// ── Availability ──────────────────────────────

export type DwellingImageAvailability = {
    /** 全域性生圖配置齊全且已開啟 */
    configured: boolean;
    /** 棲所獨立生圖開關 */
    dwellingEnabled: boolean;
    /** 二者同時滿足才真正生圖 */
    available: boolean;
};

export function getDwellingImageAvailability(characterId?: string): DwellingImageAvailability {
    const stored = loadImageGenerationSettings();
    const binding = resolveBinding(loadBindingConfig(), characterId, "dwelling");
    const s = applyImageGenerationBinding(stored, binding.imageConfigId);
    const providerConfigured = s.provider === "novelai"
        ? Boolean(s.novelai?.apiKey?.trim())
        : Boolean(s.apiKey.trim() && s.baseUrl.trim() && s.model.trim());
    const configured = Boolean(s.enabled && providerConfigured);
    const dwellingEnabled = loadDwellingImageEnabled();
    return { configured, dwellingEnabled, available: configured && dwellingEnabled };
}

// ── Room image generation ─────────────────────

/** 描述裡寫了時段或光線就照它，畫面不一律壓暗；字看得清楚靠畫面上的遮罩 */
const SAYS_LIGHT = /清晨|凌晨|早晨|早上|晨光|上午|中午|正午|午後|下午|傍晚|黃昏|夕陽|夜|晚上|月光|日光|陽光|天光|逆光|燭光|燈光|爐火|亮著|開著燈|關著燈|昏暗|幽暗|陰天|雨天|光線/;
const styleSuffix = (light: string): string =>
    `電影感室內空間攝影，廣角鏡頭拍攝整個房間，${light}，光影層次豐富，氛圍沉靜有質感，構圖簡潔乾淨，畫面中沒有任何人物、動物和文字，真實材質細節`;

export function buildRoomImagePrompt(room: DwellingRoom): string {
    const labels = (room.furniture || []).map(f => f.label).filter(Boolean);
    const base = room.imagePrompt?.trim()
        || `${room.name}的室內場景，${labels.join("、")}自然分佈在畫面中`;
    const mustLine = labels.length
        ? `畫面中必須同時出現以下家具，缺一不可：${labels.join("、")}；採用能看到整個房間的廣角視角，禁止只拍某件家具的局部特寫。`
        : "";
    const details = (room.furniture || [])
        .map(f => {
            const names = (f.items || []).map(i => i.name).filter(Boolean).slice(0, 3);
            return names.length ? `${f.label}上有${names.join("、")}` : "";
        })
        .filter(Boolean)
        .join("；");
    const detailLine = details
        ? `畫面細節參考（從中挑選有畫面感的自然呈現，小物件只需模糊暗示，畫面中不要出現任何可讀的文字、字母或數字）：${details}。`
        : "";
    return `${base}。${mustLine}${detailLine}${styleSuffix(SAYS_LIGHT.test(room.imagePrompt ?? "") ? "時段和光線照前面的描述" : "自然柔和的室內光")}`;
}

export type DwellingRoomImageResult = { assetId: string | null; error?: string };

const inflightByRoom = new Map<string, Promise<DwellingRoomImageResult>>();

function roomKey(characterId: string, roomId: string) { return JSON.stringify([characterId, roomId]); }

export function isDwellingRoomImageGenerating(characterId: string, roomId: string): boolean {
    return inflightByRoom.has(roomKey(characterId, roomId));
}

/** 生圖請求硬超時兜底：網路切換/切後臺可能讓請求永遠掛起（使用者隨時可手動停止） */
const ROOM_IMAGE_TIMEOUT_MS = 600_000;

/** 使用者主動停止時的錯誤標記（UI 據此顯示"已停止"而非"失敗"） */
export const DWELLING_IMAGE_CANCELED_ERROR = "已停止生成";

const inflightControllers = new Map<string, { controller: AbortController; userCanceled: boolean }>();

/** 手動停止某個房間的生圖請求 */
export function cancelDwellingRoomImage(characterId: string, roomId: string): void {
    const entry = inflightControllers.get(roomKey(characterId, roomId));
    if (entry) {
        entry.userCanceled = true;
        entry.controller.abort();
    }
}

/**
 * 為房間生成主視覺圖。影像 blob 由 generateImageFromConfiguredApi 存入媒體庫，
 * 返回 mediaRef（assetId）；把它寫回佈局並儲存由呼叫方負責。
 * 同一房間的併發呼叫會合併到同一次請求。
 */
export async function generateDwellingRoomImage(
    characterId: string,
    room: DwellingRoom,
): Promise<DwellingRoomImageResult> {
    const key = roomKey(characterId, room.id);
    const existing = inflightByRoom.get(key);
    if (existing) return existing;

    const run = (async (): Promise<DwellingRoomImageResult> => {
        const controller = new AbortController();
        const entry = { controller, userCanceled: false };
        inflightControllers.set(key, entry);
        const timer = setTimeout(() => controller.abort(), ROOM_IMAGE_TIMEOUT_MS);
        try {
            const availability = getDwellingImageAvailability(characterId);
            if (!availability.available) return { assetId: null, error: "生圖未開啟" };
            const result = await generateImageFromConfiguredApi({
                description: buildRoomImagePrompt(room),
                characterId,
                appId: "dwelling",
                signal: controller.signal,
            });
            if (!result) return { assetId: null, error: "生圖還沒設定或已關閉" };
            return { assetId: result.mediaRef };
        } catch (e) {
            if (controller.signal.aborted) {
                return { assetId: null, error: entry.userCanceled ? DWELLING_IMAGE_CANCELED_ERROR : "生成超時，請重試" };
            }
            const msg = e instanceof Error ? e.message : "生成失敗";
            return { assetId: null, error: msg };
        } finally {
            clearTimeout(timer);
            inflightControllers.delete(key);
        }
    })();

    // 登記好才掛清除：沒開生圖會當場結束，寫在裡面會先清掉才登記，這間房就一直拿到同一個失敗
    inflightByRoom.set(key, run);
    void run.then(() => { inflightByRoom.delete(key); });
    return run;
}
