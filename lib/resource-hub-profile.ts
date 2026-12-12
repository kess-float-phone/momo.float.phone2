// lib/resource-hub-profile.ts
// 資源集市的"攤主資料"：暱稱 + 頭像，只存在本機。
// 暱稱會作為投稿人預設值；頭像在上傳/編輯時壓成 64×64 PNG 一併釋出，
// 這樣別人在詳情頁也能看到作者頭像。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";

const PROFILE_KEY = "ai_phone_resource_hub_profile_v1";
registerKvMigration(PROFILE_KEY);

/** 釋出用頭像邊長：夠清晰又不至於把資源倉庫撐大 */
const AVATAR_SIZE = 64;
/** 中間處理畫布的最大邊長，避免超大照片撐爆手機的畫布上限 */
const WORK_MAX = 512;

export type HubProfile = {
    nickname: string;
    /** data URL（image/png），空表示用預設畫素頭像 */
    avatarDataUrl: string;
};

export function loadHubProfile(): HubProfile {
    try {
        const raw = kvGet(PROFILE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<HubProfile>;
            return {
                nickname: typeof parsed.nickname === "string" ? parsed.nickname : "",
                avatarDataUrl: typeof parsed.avatarDataUrl === "string" ? parsed.avatarDataUrl : "",
            };
        }
    } catch { /* 壞資料當沒設過 */ }
    return { nickname: "", avatarDataUrl: "" };
}

export function saveHubProfile(profile: HubProfile): void {
    kvSet(PROFILE_KEY, JSON.stringify({
        nickname: profile.nickname.trim().slice(0, 24),
        avatarDataUrl: profile.avatarDataUrl,
    }));
}

/** 掃描 alpha 通道，找出真正有內容的範圍（全透明的圖返回整張） */
function contentBounds(ctx: CanvasRenderingContext2D, width: number, height: number) {
    let left = width, right = -1, top = height, bottom = -1;
    try {
        const { data } = ctx.getImageData(0, 0, width, height);
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (data[(y * width + x) * 4 + 3] > 8) {
                    if (x < left) left = x;
                    if (x > right) right = x;
                    if (y < top) top = y;
                    if (y > bottom) bottom = y;
                }
            }
        }
    } catch {
        // 跨源圖片會汙染畫布導致讀取失敗，那就按整張算
    }
    if (right < left || bottom < top) return { x: 0, y: 0, width, height };
    return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * 把使用者選的圖片處理成 64×64 PNG（data URL）：
 * 先裁掉四周全透明的留白（很多頭像 PNG 都帶一圈透明邊，不裁的話在方框裡
 * 看起來就是"沒鋪滿"），再居中裁成正方形，最後鋪白底壓到目標尺寸。
 */
export async function fileToAvatarDataUrl(file: File): Promise<string> {
    const bitmap = await createImageBitmap(file);
    try {
        // 先縮到安全尺寸再處理：手機拍的照片動輒四五千畫素，
        // 按原尺寸開畫布會超過 iOS 的畫布上限，畫出來是空白或只有一角。
        const scale = Math.min(1, WORK_MAX / Math.max(bitmap.width, bitmap.height));
        const workW = Math.max(1, Math.round(bitmap.width * scale));
        const workH = Math.max(1, Math.round(bitmap.height * scale));
        const work = document.createElement("canvas");
        work.width = workW;
        work.height = workH;
        const workCtx = work.getContext("2d", { willReadFrequently: true });
        if (!workCtx) throw new Error("無法處理圖片");
        workCtx.drawImage(bitmap, 0, 0, workW, workH);

        const bounds = contentBounds(workCtx, workW, workH);
        // 在有內容的範圍里居中取正方形，避免非正方形頭像被拉變形
        const side = Math.min(bounds.width, bounds.height);
        const sx = bounds.x + (bounds.width - side) / 2;
        const sy = bounds.y + (bounds.height - side) / 2;

        const canvas = document.createElement("canvas");
        canvas.width = AVATAR_SIZE;
        canvas.height = AVATAR_SIZE;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("無法處理圖片");
        // 半透明畫素落到白底上，而不是透出方框的灰色
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
        // 從縮好的中間畫布再取一次，全程不碰原始大圖
        ctx.drawImage(work, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
        return canvas.toDataURL("image/png");
    } finally {
        bitmap.close?.();
    }
}

/** data URL → 純 base64（上傳介面要的格式）；沒頭像返回空串 */
export function avatarBase64(dataUrl: string): string {
    const comma = dataUrl.indexOf(",");
    return dataUrl.startsWith("data:image/") && comma > 0 ? dataUrl.slice(comma + 1) : "";
}
