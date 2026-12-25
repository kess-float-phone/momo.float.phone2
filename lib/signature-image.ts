// 角色簽名圖：跟頭像一樣以 data URL 存在角色資料裡（只在裝置上，跟著角色卡備份、還原、刪除）。
// 有透明背景的存 PNG，顯示時拿透明度當遮罩上色；沒有透明背景的存 JPEG，照原圖顯示。

/** 只留頭尾空白以外的範圍後，透明至少要佔這麼多才當成「去背的簽名」；圓角照片之類不算 */
const MIN_TRANSPARENT_RATIO = 0.3;
const VISIBLE_ALPHA = 16;
const READ_MAX_SIDE = 1600;
const SAVE_MAX_SIDES = [900, 680, 480] as const;
/** 角色卡的歷史版本會各存一份，不能太大 */
const TARGET_BYTES = 160 * 1024;

const SIGNATURE_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

/** 不是我們存的格式（外部網址、壞掉的值）就當作沒有 */
export function readSignatureImage(value: unknown): string | null {
  return typeof value === "string" && SIGNATURE_RE.test(value) ? value : null;
}

export function isSignatureMask(dataUrl: string): boolean {
  return dataUrl.startsWith("data:image/png");
}

export type InkArea = { x: number; y: number; width: number; height: number; transparent: boolean };

/** 找出看得見的範圍，順便判斷是不是去背圖；整張都透明回 null */
export function measureInk(rgba: ArrayLike<number>, width: number, height: number): InkArea | null {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] <= VISIBLE_ALPHA) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  let clear = 0;
  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) if (rgba[(y * width + x) * 4 + 3] < 128) clear += 1;
  }
  const area = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  return { ...area, transparent: clear / (area.width * area.height) >= MIN_TRANSPARENT_RATIO };
}

/** 從檔頭讀寬高，畫面在圖解碼前就能留好位置 */
export function signatureAspect(dataUrl: string): number | null {
  try {
    const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1).slice(0, 16384)), char => char.charCodeAt(0));
    const u16 = (at: number) => bytes[at] * 256 + bytes[at + 1];
    const ratio = (width: number, height: number) => (width > 0 && height > 0 ? width / height : null);
    if (isSignatureMask(dataUrl)) return ratio(u16(18), u16(22));
    for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + u16(at + 2)) {
      const marker = bytes[at + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return ratio(u16(at + 7), u16(at + 5));
    }
  } catch {
    // 讀不出來就讓畫面用預設比例
  }
  return null;
}

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("這台裝置現在處理不了圖片，請稍後再試");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

/** 選到的檔案 → 裁掉四周空白、縮小、保留透明的 data URL */
export async function prepareSignatureImage(file: File): Promise<string> {
  if (file.type && !file.type.startsWith("image/")) throw new Error("這不是圖片，請選 PNG 或照片");
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("這張圖打不開，請換一張"));
      element.src = url;
    });
    const width = image.naturalWidth || 600;
    const height = image.naturalHeight || 300;
    const readScale = Math.min(1, READ_MAX_SIDE / Math.max(width, height));
    const source = makeCanvas(width * readScale, height * readScale);
    source.context.drawImage(image, 0, 0, source.canvas.width, source.canvas.height);
    const ink = measureInk(
      source.context.getImageData(0, 0, source.canvas.width, source.canvas.height).data,
      source.canvas.width,
      source.canvas.height,
    );
    if (!ink) throw new Error("這張圖是空白的，請換一張");

    let result = "";
    for (const side of SAVE_MAX_SIDES) {
      const scale = Math.min(1, side / Math.max(ink.width, ink.height));
      const output = makeCanvas(ink.width * scale, ink.height * scale);
      if (!ink.transparent) {
        output.context.fillStyle = "#fff";
        output.context.fillRect(0, 0, output.canvas.width, output.canvas.height);
      }
      output.context.drawImage(source.canvas, ink.x, ink.y, ink.width, ink.height, 0, 0, output.canvas.width, output.canvas.height);
      result = ink.transparent ? output.canvas.toDataURL("image/png") : output.canvas.toDataURL("image/jpeg", 0.86);
      if (result.length * 0.75 <= TARGET_BYTES) break;
    }
    if (!readSignatureImage(result)) throw new Error("這張圖存不起來，請換一張");
    return result;
  } finally {
    URL.revokeObjectURL(url);
  }
}
