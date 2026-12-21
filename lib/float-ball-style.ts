// 懸浮球外觀：背景色、小圖、閒置透明度。存在 kv（float_ball_style_v1），隨聊天模組備份。
import { kvGet, kvSet } from "@/lib/kv-db";

export const FLOAT_BALL_STYLE_KEY = "float_ball_style_v1";
export const FLOAT_BALL_STYLE_UPDATED_EVENT = "float-ball-style-updated";

export type FloatBallOpacityLevel = "low" | "normal" | "high";

export type FloatBallStyle = {
    /** null = 跟主題 */
    color: string | null;
    /** webp/png data URL；null = 不用圖片 */
    image: string | null;
    opacity: FloatBallOpacityLevel;
};

export const FLOAT_BALL_OPACITY_VALUES: Record<FloatBallOpacityLevel, number> = {
    low: 0.4,
    normal: 0.6,
    high: 0.85,
};

export const FLOAT_BALL_OPACITY_LABELS: Record<FloatBallOpacityLevel, string> = {
    low: "低調",
    normal: "一般",
    high: "清楚",
};

export const DEFAULT_FLOAT_BALL_STYLE: FloatBallStyle = { color: null, image: null, opacity: "normal" };

const MAX_IMAGE_EDGE = 128;

export function loadFloatBallStyle(): FloatBallStyle {
    try {
        const raw = kvGet(FLOAT_BALL_STYLE_KEY);
        if (!raw) return DEFAULT_FLOAT_BALL_STYLE;
        const parsed = JSON.parse(raw) as Partial<FloatBallStyle>;
        return {
            color: typeof parsed.color === "string" && /^#[0-9a-fA-F]{6}$/.test(parsed.color) ? parsed.color : null,
            image: typeof parsed.image === "string" && parsed.image.startsWith("data:image/") ? parsed.image : null,
            opacity: parsed.opacity === "low" || parsed.opacity === "high" ? parsed.opacity : "normal",
        };
    } catch {
        return DEFAULT_FLOAT_BALL_STYLE;
    }
}

export function saveFloatBallStyle(style: FloatBallStyle): void {
    kvSet(FLOAT_BALL_STYLE_KEY, JSON.stringify(style));
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(FLOAT_BALL_STYLE_UPDATED_EVENT));
    }
}

/** 使用者自選底色上的圖示要看得清，只能依亮度挑黑或白（唯一寫死的色值）。 */
export function readableForeground(hex: string): string {
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "black" : "white";
}

/** 置中裁成正方形並縮到最大 128px，輸出 webp（不支援時退回 png）。 */
export async function cropImageToBallDataUrl(file: File): Promise<string> {
    const bitmap = await createImageBitmap(file);
    try {
        const side = Math.min(bitmap.width, bitmap.height);
        const target = Math.min(MAX_IMAGE_EDGE, side);
        const canvas = document.createElement("canvas");
        canvas.width = target;
        canvas.height = target;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("canvas unavailable");
        ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, target, target);
        const webp = canvas.toDataURL("image/webp", 0.85);
        return webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/png");
    } finally {
        bitmap.close();
    }
}
