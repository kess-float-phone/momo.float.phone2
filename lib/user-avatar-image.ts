import { canvasToSmallDataUrl } from "./canvas-encode";

/** 將相簿圖片壓縮為適合本地使用者頭像儲存的 data URL。 */
export function fileToUserAvatarDataUrl(file: File, maxSize = 640, quality = 0.86): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("無法讀取圖片"));
        reader.onload = () => {
            const image = new Image();
            image.onerror = () => reject(new Error("無法處理圖片"));
            image.onload = () => {
                const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(image.width * scale));
                canvas.height = Math.max(1, Math.round(image.height * scale));
                const context = canvas.getContext("2d");
                if (!context) { reject(new Error("無法處理圖片")); return; }
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                resolve(canvasToSmallDataUrl(canvas, quality));
            };
            image.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
    });
}
