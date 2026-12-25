// lib/canvas-encode.ts — 把畫布壓成小圖檔。
// iPhone Safari 的 canvas 寫不出 webp，也不報錯，會悄悄給一張大好幾倍的 PNG，品質參數也沒作用。
// 這時沒有透明的改用 JPEG；有透明的照舊用 PNG，才不會變黑底。

/** 像素裡有沒有透明的（RGBA 排列） */
export function hasTransparentPixel(rgba: ArrayLike<number>): boolean {
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 250) return true;
    return false;
}

function isOpaque(canvas: HTMLCanvasElement): boolean {
    try {
        const context = canvas.getContext("2d");
        return Boolean(context) && !hasTransparentPixel(context!.getImageData(0, 0, canvas.width, canvas.height).data);
    } catch {
        return false;
    }
}

export function canvasToSmallDataUrl(canvas: HTMLCanvasElement, quality: number): string {
    const webp = canvas.toDataURL("image/webp", quality);
    return webp.startsWith("data:image/webp") || !isOpaque(canvas) ? webp : canvas.toDataURL("image/jpeg", quality);
}

export async function canvasToSmallBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
    const encode = (type: string) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
    const webp = await encode("image/webp");
    return !webp || webp.type === "image/webp" || !isOpaque(canvas) ? webp : encode("image/jpeg");
}
