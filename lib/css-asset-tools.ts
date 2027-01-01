import type { ToolResult } from "./tool-executor";
import type { CssAssetKind, CssAssetRecord } from "./css-asset-storage";
import { generatedImageFilename, generateImageFromConfiguredApi } from "./image-generation-service";
import { getImageGenerationLabel, getMissingImageGenerationFields } from "./image-generation-binding";
import { loadImageGenerationSettings } from "./settings-storage";
import { loadMediaBlob, storeMediaBlob } from "./media-cache-storage";
import {
    getCssAssetRecord,
    loadCssAssetRecords,
    saveCssAssetRecord,
    updateCssAssetRecord,
} from "./css-asset-storage";

type CropMode = "coordinates" | "auto_trim";
type CropUnit = "pixel" | "percent";
type ConvertFormat = "webp" | "png" | "jpeg";
type TransparentFormat = "png" | "webp";

type ImageDimensions = {
    width: number;
    height: number;
};

type LoadedImage = ImageDimensions & {
    image: HTMLImageElement;
};

export type CssAssetUserImageHistoryMessage = {
    role?: string;
    text?: string;
    images?: string[];
};

type UserImageEntry = {
    sourceImageId: string;
    messageOffset: number;
    imageIndex: number;
    ref: string;
    messageText: string;
};

type BoundingBox = {
    x: number;
    y: number;
    width: number;
    height: number;
};

export type NineSliceValues = {
    selector: string;
    sliceTop: number;
    sliceRight: number;
    sliceBottom: number;
    sliceLeft: number;
    displayTop: number;
    displayRight: number;
    displayBottom: number;
    displayLeft: number;
    paddingTop: number;
    paddingRight: number;
    paddingBottom: number;
    paddingLeft: number;
    minWidth?: number;
    minHeight?: number;
};

export type NineSliceCalibrationRequest = {
    assetId: string;
    label: string;
    mediaRef: string;
    width: number;
    height: number;
    publicUrl?: string;
    initial: NineSliceValues;
};

export type NineSliceCalibrationEventDetail = {
    request: NineSliceCalibrationRequest;
    handled: boolean;
    resolve: (values: NineSliceValues) => void;
    reject: (error: Error) => void;
};

export const NINE_SLICE_CALIBRATION_EVENT = "mascot:nine-slice-calibration";

const KIND_LABELS: Record<CssAssetKind, string> = {
    bubble: "氣泡",
    icon: "圖示",
    texture: "紋理",
    background: "背景",
    misc: "其他",
};

const FORMAT_MIME: Record<ConvertFormat, string> = {
    webp: "image/webp",
    png: "image/png",
    jpeg: "image/jpeg",
};

function ensureBrowserCanvas(): void {
    if (typeof window === "undefined" || typeof document === "undefined") {
        throw new Error("影像素材工具只能在瀏覽器裡使用。");
    }
}

function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}

function normalizeKind(value: unknown): CssAssetKind {
    if (value === "bubble" || value === "icon" || value === "texture" || value === "background" || value === "misc") {
        return value;
    }
    return "misc";
}

function extensionFromMime(mimeType: string): string {
    if (mimeType === "image/jpeg") return "jpg";
    if (mimeType === "image/webp") return "webp";
    if (mimeType === "image/gif") return "gif";
    return "png";
}

function sanitizeFilename(value: string, fallback: string): string {
    const safe = value
        .trim()
        .replace(/\s+/g, "-")
        .replace(/[^\u4e00-\u9fa5A-Za-z0-9._-]+/g, "")
        .replace(/^-+|-+$/g, "")
        .slice(0, 64);
    return safe || fallback;
}

function parseHexColor(value: string | undefined): [number, number, number, number] | null {
    const raw = value?.trim().replace(/^#/, "");
    if (!raw) return null;
    if (raw.length === 3) {
        const r = Number.parseInt(raw[0] + raw[0], 16);
        const g = Number.parseInt(raw[1] + raw[1], 16);
        const b = Number.parseInt(raw[2] + raw[2], 16);
        if ([r, g, b].every(Number.isFinite)) return [r, g, b, 255];
    }
    if (raw.length === 6 || raw.length === 8) {
        const r = Number.parseInt(raw.slice(0, 2), 16);
        const g = Number.parseInt(raw.slice(2, 4), 16);
        const b = Number.parseInt(raw.slice(4, 6), 16);
        const a = raw.length === 8 ? Number.parseInt(raw.slice(6, 8), 16) : 255;
        if ([r, g, b, a].every(Number.isFinite)) return [r, g, b, a];
    }
    return null;
}

function base64ToBlob(b64: string, mimeType: string): Blob {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: mimeType });
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
    const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(dataUrl);
    if (!match) return null;
    const mimeType = match[1] || "image/png";
    return { blob: base64ToBlob(match[2], mimeType), mimeType };
}

function blobToObjectUrl(blob: Blob): string {
    return URL.createObjectURL(blob);
}

async function loadImageFromBlob(blob: Blob): Promise<LoadedImage> {
    ensureBrowserCanvas();
    const url = blobToObjectUrl(blob);
    try {
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("圖片解碼失敗"));
            img.src = url;
        });
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        if (!width || !height) throw new Error("無法讀取圖片尺寸。");
        return { image, width, height };
    } finally {
        URL.revokeObjectURL(url);
    }
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error("圖片匯出失敗。"));
                return;
            }
            resolve(blob);
        }, mimeType, quality);
    });
}

async function readDimensions(blob: Blob): Promise<ImageDimensions> {
    const loaded = await loadImageFromBlob(blob);
    return { width: loaded.width, height: loaded.height };
}

async function drawBlobToCanvas(blob: Blob): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
    const loaded = await loadImageFromBlob(blob);
    const canvas = document.createElement("canvas");
    canvas.width = loaded.width;
    canvas.height = loaded.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("無法建立圖片畫布。");
    context.drawImage(loaded.image, 0, 0, loaded.width, loaded.height);
    return { canvas, width: loaded.width, height: loaded.height };
}

function distanceToColor(data: Uint8ClampedArray, offset: number, color: [number, number, number, number]): number {
    return Math.max(
        Math.abs(data[offset] - color[0]),
        Math.abs(data[offset + 1] - color[1]),
        Math.abs(data[offset + 2] - color[2]),
        Math.abs(data[offset + 3] - color[3]),
    );
}

function averageCornerColor(data: Uint8ClampedArray, width: number, height: number): [number, number, number, number] {
    const sampleSize = Math.max(2, Math.min(12, Math.floor(Math.min(width, height) / 10)));
    const points: Array<[number, number]> = [];
    for (let y = 0; y < sampleSize; y += 1) {
        for (let x = 0; x < sampleSize; x += 1) {
            points.push([x, y], [width - 1 - x, y], [x, height - 1 - y], [width - 1 - x, height - 1 - y]);
        }
    }
    const sums = [0, 0, 0, 0];
    for (const [x, y] of points) {
        const offset = (y * width + x) * 4;
        sums[0] += data[offset];
        sums[1] += data[offset + 1];
        sums[2] += data[offset + 2];
        sums[3] += data[offset + 3];
    }
    return [
        Math.round(sums[0] / points.length),
        Math.round(sums[1] / points.length),
        Math.round(sums[2] / points.length),
        Math.round(sums[3] / points.length),
    ];
}

function detectTrimBox(canvas: HTMLCanvasElement, tolerance: number): BoundingBox {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("無法讀取圖片畫素。");
    const { width, height } = canvas;
    const imageData = context.getImageData(0, 0, width, height);
    const { data } = imageData;
    const corner = averageCornerColor(data, width, height);
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const offset = (y * width + x) * 4;
            const alpha = data[offset + 3];
            const differsFromEdge = distanceToColor(data, offset, corner) > tolerance;
            const visible = alpha > 8 && (corner[3] < 16 || differsFromEdge);
            if (!visible) continue;
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
        }
    }

    if (maxX < minX || maxY < minY) {
        return { x: 0, y: 0, width, height };
    }
    return {
        x: minX,
        y: minY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
    };
}

function pixelMatchesColor(data: Uint8ClampedArray, offset: number, color: [number, number, number, number], tolerance: number): boolean {
    if (data[offset + 3] <= 8) return true;
    return Math.max(
        Math.abs(data[offset] - color[0]),
        Math.abs(data[offset + 1] - color[1]),
        Math.abs(data[offset + 2] - color[2]),
    ) <= tolerance;
}

function removeConnectedEdgeBackground(canvas: HTMLCanvasElement, options: {
    backgroundColor?: [number, number, number, number];
    tolerance: number;
    feather: number;
}): { removedPixels: number; color: [number, number, number, number] } {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("無法讀取圖片畫素。");
    const { width, height } = canvas;
    const imageData = context.getImageData(0, 0, width, height);
    const { data } = imageData;
    const color = options.backgroundColor || averageCornerColor(data, width, height);
    const tolerance = clamp(options.tolerance, 0, 255);
    const marked = new Uint8Array(width * height);
    const queue: number[] = [];

    const enqueue = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const index = y * width + x;
        if (marked[index]) return;
        const offset = index * 4;
        if (!pixelMatchesColor(data, offset, color, tolerance)) return;
        marked[index] = 1;
        queue.push(index);
    };

    for (let x = 0; x < width; x += 1) {
        enqueue(x, 0);
        enqueue(x, height - 1);
    }
    for (let y = 1; y < height - 1; y += 1) {
        enqueue(0, y);
        enqueue(width - 1, y);
    }

    for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const index = queue[cursor];
        const x = index % width;
        const y = Math.floor(index / width);
        enqueue(x + 1, y);
        enqueue(x - 1, y);
        enqueue(x, y + 1);
        enqueue(x, y - 1);
    }

    for (let index = 0; index < marked.length; index += 1) {
        if (marked[index]) data[index * 4 + 3] = 0;
    }

    const featherRadius = Math.max(0, Math.min(4, Math.round(options.feather)));
    if (featherRadius > 0) {
        const featherTolerance = tolerance + featherRadius * 12;
        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
                const index = y * width + x;
                if (marked[index]) continue;
                let touchesBackground = false;
                for (let dy = -featherRadius; dy <= featherRadius && !touchesBackground; dy += 1) {
                    for (let dx = -featherRadius; dx <= featherRadius; dx += 1) {
                        if (dx === 0 && dy === 0) continue;
                        const nx = x + dx;
                        const ny = y + dy;
                        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
                        if (marked[ny * width + nx]) {
                            touchesBackground = true;
                            break;
                        }
                    }
                }
                if (!touchesBackground) continue;
                const offset = index * 4;
                const distance = Math.max(
                    Math.abs(data[offset] - color[0]),
                    Math.abs(data[offset + 1] - color[1]),
                    Math.abs(data[offset + 2] - color[2]),
                );
                if (distance > featherTolerance) continue;
                const keepRatio = clamp((distance - tolerance) / Math.max(1, featherTolerance - tolerance), 0, 1);
                data[offset + 3] = Math.round(data[offset + 3] * keepRatio);
            }
        }
    }

    context.putImageData(imageData, 0, 0);
    return { removedPixels: queue.length, color };
}

function cropBoxFromArgs(args: {
    unit: CropUnit;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
}, imageWidth: number, imageHeight: number): BoundingBox {
    const unit = args.unit;
    const scaleX = unit === "percent" ? imageWidth / 100 : 1;
    const scaleY = unit === "percent" ? imageHeight / 100 : 1;
    const x = clamp(Math.round((args.x ?? 0) * scaleX), 0, imageWidth - 1);
    const y = clamp(Math.round((args.y ?? 0) * scaleY), 0, imageHeight - 1);
    const width = clamp(Math.round((args.width ?? imageWidth) * scaleX), 1, imageWidth - x);
    const height = clamp(Math.round((args.height ?? imageHeight) * scaleY), 1, imageHeight - y);
    return { x, y, width, height };
}

// 截字時不把表情符號切成半個
function truncateText(value: string, max: number): string {
    return value.slice(0, max).replace(/[\ud800-\udbff]$/, "");
}

function sizeLine(record: Pick<CssAssetRecord, "width" | "height" | "size" | "mimeType">): string {
    const dimensions = record.width && record.height ? `${record.width}x${record.height}` : "未知尺寸";
    const kb = record.size ? `${Math.max(1, Math.round(record.size / 1024))}KB` : "未知大小";
    return `${dimensions} / ${record.mimeType} / ${kb}`;
}

export function formatCssAssetRecord(record: CssAssetRecord): string {
    const parts = [
        `id: ${record.id}`,
        `名稱: ${record.label}`,
        `型別: ${KIND_LABELS[record.kind]}`,
        `規格: ${sizeLine(record)}`,
    ];
    if (record.publicUrl) parts.push(`圖床URL: ${record.publicUrl}`);
    if (record.prompt) parts.push(`提示詞: ${truncateText(record.prompt, 240)}${record.prompt.length > 240 ? "..." : ""}`);
    return parts.join("\n");
}

// 依最外層逗號拆開選擇器清單；括號、方括號與引號裡的逗號不算
function splitSelectorList(selector: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote = "";
    let start = 0;
    for (let index = 0; index < selector.length; index += 1) {
        const char = selector[index];
        if (char === "\\") index += 1;
        else if (quote) {
            if (char === quote) quote = "";
        } else if (char === '"' || char === "'") quote = char;
        else if (char === "(" || char === "[") depth += 1;
        else if (char === ")" || char === "]") depth -= 1;
        else if (char === "," && depth === 0) {
            parts.push(selector.slice(start, index));
            start = index + 1;
        }
    }
    parts.push(selector.slice(start));
    return parts.map(part => part.trim()).filter(Boolean);
}

function buildNineSliceSnippet(options: {
    selector: string;
    url: string;
    sliceTop: number;
    sliceRight: number;
    sliceBottom: number;
    sliceLeft: number;
    displayTop: number;
    displayRight: number;
    displayBottom: number;
    displayLeft: number;
    paddingTop: number;
    paddingRight: number;
    paddingBottom: number;
    paddingLeft: number;
    minWidth?: number;
    minHeight?: number;
}): string {
    const {
        selector,
        url,
        sliceTop,
        sliceRight,
        sliceBottom,
        sliceLeft,
        displayTop,
        displayRight,
        displayBottom,
        displayLeft,
        paddingTop,
        paddingRight,
        paddingBottom,
        paddingLeft,
        minWidth,
        minHeight,
    } = options;
    const targets = splitSelectorList(selector).map(part => `${part}:not(.chat-bubble-media)`);
    const selectorFor = (suffix: string) => targets.map(target => `${target}${suffix}`).join(",\n");
    const minSizeLines = [
        typeof minWidth === "number" && minWidth > 0 ? `  min-width: ${Math.round(minWidth)}px;` : "",
        typeof minHeight === "number" && minHeight > 0 ? `  min-height: ${Math.round(minHeight)}px;` : "",
    ].filter(Boolean);
    return [
        `/* slice 是源圖切片畫素；border-width 是圖片保護區顯示寬度；padding 只控制文字留白，可進入保護區。 */`,
        `${selectorFor("")} {`,
        `  position: relative;`,
        `  isolation: isolate;`,
        `  overflow: visible !important;`,
        `  background: transparent !important;`,
        `  border: 0 !important;`,
        `  box-shadow: none;`,
        `  padding: ${paddingTop}px ${paddingRight}px ${paddingBottom}px ${paddingLeft}px;`,
        ...minSizeLines,
        `  box-sizing: border-box;`,
        `}`,
        `${selectorFor("::before")} {`,
        `  content: "";`,
        `  position: absolute;`,
        `  inset: 0;`,
        `  z-index: -1;`,
        `  pointer-events: none;`,
        `  border-style: solid;`,
        `  border-width: ${displayTop}px ${displayRight}px ${displayBottom}px ${displayLeft}px;`,
        `  border-image-source: url("${url}");`,
        `  border-image-slice: ${sliceTop} ${sliceRight} ${sliceBottom} ${sliceLeft} fill;`,
        `  border-image-width: 1;`,
        `  border-image-repeat: stretch;`,
        `  box-sizing: border-box;`,
        `}`,
        `${selectorFor(" > *")} {`,
        `  position: relative;`,
        `  z-index: 1;`,
        `}`,
    ].join("\n");
}

function nineSliceCssFromValues(values: NineSliceValues, url: string): string {
    return buildNineSliceSnippet({ ...values, url });
}

function defaultDisplayWidth(sourceSlice: number, side: "top" | "right" | "bottom" | "left"): number {
    const max = side === "top" ? 64 : side === "bottom" ? 56 : 48;
    const min = side === "top" || side === "bottom" ? 14 : 12;
    const ratio = side === "left" || side === "right" ? 0.55 : 0.42;
    return Math.round(clamp(sourceSlice * ratio, min, max));
}

function defaultNineSliceNumbers(record: Pick<CssAssetRecord, "width" | "height">): {
    sliceTop: number;
    sliceRight: number;
    sliceBottom: number;
    sliceLeft: number;
    displayTop: number;
    displayRight: number;
    displayBottom: number;
    displayLeft: number;
    paddingTop: number;
    paddingRight: number;
    paddingBottom: number;
    paddingLeft: number;
} {
    const width = record.width || 480;
    const height = record.height || 220;
    const sliceTop = Math.max(24, Math.round(height * 0.32));
    const sliceRight = Math.max(24, Math.round(width * 0.16));
    const sliceBottom = Math.max(22, Math.round(height * 0.24));
    const sliceLeft = Math.max(28, Math.round(width * 0.22));
    const displayTop = defaultDisplayWidth(sliceTop, "top");
    const displayRight = defaultDisplayWidth(sliceRight, "right");
    const displayBottom = defaultDisplayWidth(sliceBottom, "bottom");
    const displayLeft = defaultDisplayWidth(sliceLeft, "left");
    return {
        sliceTop,
        sliceRight,
        sliceBottom,
        sliceLeft,
        displayTop,
        displayRight,
        displayBottom,
        displayLeft,
        paddingTop: 4,
        paddingRight: 8,
        paddingBottom: 4,
        paddingLeft: 8,
    };
}

function defaultCalibrationValues(record: Pick<CssAssetRecord, "width" | "height">, selector = ".chat-bubble-role-assistant"): NineSliceValues {
    const values = defaultNineSliceNumbers(record);
    return { selector, ...values };
}

function formatNineSliceValues(values: NineSliceValues): string {
    const lines = [
        `selector: ${values.selector}`,
        `sliceTop: ${values.sliceTop}`,
        `sliceRight: ${values.sliceRight}`,
        `sliceBottom: ${values.sliceBottom}`,
        `sliceLeft: ${values.sliceLeft}`,
        `displayTop: ${values.displayTop}`,
        `displayRight: ${values.displayRight}`,
        `displayBottom: ${values.displayBottom}`,
        `displayLeft: ${values.displayLeft}`,
        `paddingTop: ${values.paddingTop}`,
        `paddingRight: ${values.paddingRight}`,
        `paddingBottom: ${values.paddingBottom}`,
        `paddingLeft: ${values.paddingLeft}`,
    ];
    if (typeof values.minWidth === "number") lines.push(`minWidth: ${values.minWidth}`);
    if (typeof values.minHeight === "number") lines.push(`minHeight: ${values.minHeight}`);
    return lines.join("\n");
}

function requestNineSliceCalibration(request: NineSliceCalibrationRequest): Promise<NineSliceValues> {
    ensureBrowserCanvas();
    return new Promise((resolve, reject) => {
        const detail: NineSliceCalibrationEventDetail = {
            request,
            handled: false,
            resolve,
            reject,
        };
        window.dispatchEvent(new CustomEvent<NineSliceCalibrationEventDetail>(NINE_SLICE_CALIBRATION_EVENT, { detail }));
        if (!detail.handled) {
            reject(new Error("九宮格校準彈窗沒有可用的前端處理器。"));
        }
    });
}

function resultWithPreview(name: string, data: string, record: CssAssetRecord): ToolResult {
    return {
        name,
        success: true,
        data,
        mediaAttachments: [{ type: "image", url: record.mediaRef, title: record.label }],
    };
}

function collectUserImageEntries(history: CssAssetUserImageHistoryMessage[] | undefined, limit = 20): UserImageEntry[] {
    if (!Array.isArray(history)) return [];
    const entries: UserImageEntry[] = [];
    let imageCounter = 1;
    let messageOffset = 0;
    for (let index = history.length - 1; index >= 0; index -= 1) {
        const message = history[index];
        if (message.role !== "user" || !Array.isArray(message.images) || message.images.length === 0) continue;
        const text = typeof message.text === "string" ? message.text.trim() : "";
        for (let imageIndex = 0; imageIndex < message.images.length; imageIndex += 1) {
            const ref = message.images[imageIndex];
            if (!ref) continue;
            entries.push({
                sourceImageId: `user_image_${imageCounter}`,
                messageOffset,
                imageIndex,
                ref,
                messageText: text,
            });
            imageCounter += 1;
            if (entries.length >= limit) return entries;
        }
        messageOffset += 1;
    }
    return entries;
}

async function resolveUserImageBlob(ref: string): Promise<{ blob: Blob; mimeType: string }> {
    if (ref.startsWith("data:")) {
        const converted = dataUrlToBlob(ref);
        if (!converted) throw new Error("使用者圖片 data URL 格式無效。");
        return converted;
    }
    const media = await loadMediaBlob(ref);
    if (!media || media.category !== "image") throw new Error("找不到這張使用者圖片，可能歷史已被清理。");
    return { blob: media.blob, mimeType: media.mimeType };
}

function summarizeUserImageEntry(entry: UserImageEntry): string {
    const summary = entry.messageText
        ? truncateText(entry.messageText.replace(/\s+/g, " "), 48)
        : "（該訊息沒有文字）";
    return `· ${entry.sourceImageId} — 第 ${entry.messageOffset + 1} 條帶圖使用者訊息 / 第 ${entry.imageIndex + 1} 張 / ${summary}`;
}

export async function listUserUploadedImages(args: {
    history?: CssAssetUserImageHistoryMessage[];
    limit?: number;
}): Promise<ToolResult> {
    if (typeof args.limit === "number" && args.limit < 1) {
        return { name: "列出使用者圖片", success: false, error: "limit 必須是 1 到 20 的數字。" };
    }
    const limit = Math.max(1, Math.min(20, Math.round(args.limit || 12)));
    const entries = collectUserImageEntries(args.history, limit);
    if (entries.length === 0) {
        return { name: "列出使用者圖片", success: true, data: "最近的小卷對話裡沒有使用者上傳圖片。" };
    }
    return {
        name: "列出使用者圖片",
        success: true,
        data: [
            `找到 ${entries.length} 張最近使用者圖片：`,
            ...entries.map(summarizeUserImageEntry),
            "",
            "需要加工哪張圖時，把 sourceImageId 傳給「匯入使用者圖片為素材」。不傳 sourceImageId 預設匯入 user_image_1。",
        ].join("\n"),
        mediaAttachments: entries.slice(0, 4).map(entry => ({ type: "image", url: entry.ref, title: entry.sourceImageId })),
    };
}

export async function importUserImageAsCssAsset(args: {
    history?: CssAssetUserImageHistoryMessage[];
    sourceImageId?: string;
    messageOffset?: number;
    imageIndex?: number;
    kind?: unknown;
    label?: string;
}): Promise<ToolResult> {
    const entries = collectUserImageEntries(args.history, 40);
    if (entries.length === 0) {
        return { name: "匯入使用者圖片為素材", success: false, error: "最近的小卷對話裡沒有可匯入的使用者圖片。" };
    }
    const sourceImageId = args.sourceImageId?.trim();
    if (!sourceImageId && ((args.messageOffset ?? 0) < 0 || (args.imageIndex ?? 0) < 0)) {
        return { name: "匯入使用者圖片為素材", success: false, error: "messageOffset 和 imageIndex 不能是負數。" };
    }
    const entry = sourceImageId
        ? entries.find(item => item.sourceImageId === sourceImageId)
        : typeof args.messageOffset === "number" || typeof args.imageIndex === "number"
            ? entries.find(item => item.messageOffset === Math.floor(args.messageOffset || 0) && item.imageIndex === Math.floor(args.imageIndex || 0))
            : entries[0];
    if (!entry) {
        return {
            name: "匯入使用者圖片為素材",
            success: false,
            error: `找不到使用者圖片：${sourceImageId || `messageOffset=${args.messageOffset || 0}, imageIndex=${args.imageIndex || 0}`}。請先呼叫「列出使用者圖片」。`,
        };
    }

    const media = await resolveUserImageBlob(entry.ref);
    const dimensions = await readDimensions(media.blob).catch(() => ({ width: undefined, height: undefined }));
    const mediaRef = await storeMediaBlob(media.blob, media.mimeType || media.blob.type || "image/png", "image");
    const kind = normalizeKind(args.kind);
    const label = args.label?.trim() || `${entry.sourceImageId}-使用者素材`;
    const record = saveCssAssetRecord({
        label,
        kind,
        mediaRef,
        mimeType: media.mimeType || media.blob.type || "image/png",
        size: media.blob.size,
        width: dimensions.width,
        height: dimensions.height,
        prompt: `使用者上傳圖片：${entry.messageText || entry.sourceImageId}`,
    });
    const data = [
        "已把使用者上傳圖片匯入 CSS 素材庫。",
        `來源: ${summarizeUserImageEntry(entry).replace(/^· /, "")}`,
        formatCssAssetRecord(record),
        "後續可以繼續呼叫「去底透明」「裁切素材」「壓縮轉換素材」「上傳圖床」或「生成九宮格CSS」。",
    ].join("\n");
    return resultWithPreview("匯入使用者圖片為素材", data, record);
}

export async function createCssAssetFromGeneratedImage(args: {
    description: string;
    kind?: unknown;
    label?: string;
    characterId?: string;
    useReferenceImage?: boolean;
}): Promise<ToolResult> {
    const description = args.description.trim();
    if (!description) return { name: "生成影像素材", success: false, error: "description 不能為空。" };

    const settings = loadImageGenerationSettings();
    const result = await generateImageFromConfiguredApi({
        description,
        characterId: args.characterId,
        useReferenceImage: args.useReferenceImage === true,
        settings: { ...settings, enabled: true, extraPrompt: "" },
        plain: true,
    });
    if (!result) {
        return { name: "生成影像素材", success: false, error: `「${getImageGenerationLabel(settings)}」還沒填 ${getMissingImageGenerationFields(settings).join("、")}，到「影像生成 API」補上。` };
    }
    const dimensions = await readDimensions(result.blob).catch(() => ({ width: undefined, height: undefined }));
    const kind = normalizeKind(args.kind);
    const label = args.label?.trim() || generatedImageFilename(description, result.mimeType).replace(/\.[^.]+$/, "");
    const record = saveCssAssetRecord({
        label,
        kind,
        mediaRef: result.mediaRef,
        mimeType: result.mimeType,
        size: result.blob.size,
        width: dimensions.width,
        height: dimensions.height,
        prompt: result.prompt,
    });
    const data = [
        "已生成影像素材。",
        formatCssAssetRecord(record),
        result.revisedPrompt ? `模型改寫提示詞: ${result.revisedPrompt}` : "",
        "下一步可以用「裁切素材」自動裁邊，或用「壓縮轉換素材」轉成 WebP，再用「上傳圖床」拿 CSS URL。",
    ].filter(Boolean).join("\n");
    return resultWithPreview("生成影像素材", data, record);
}

export async function cropCssAsset(args: {
    assetId: string;
    cropMode?: CropMode;
    unit?: CropUnit;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    padding?: number;
    tolerance?: number;
    outputWidth?: number;
    outputHeight?: number;
    label?: string;
}): Promise<ToolResult> {
    ensureBrowserCanvas();
    const source = getCssAssetRecord(args.assetId);
    if (!source) return { name: "裁切素材", success: false, error: `找不到素材：${args.assetId}` };
    const media = await loadMediaBlob(source.mediaRef);
    if (!media) return { name: "裁切素材", success: false, error: `素材圖片丟失：${args.assetId}` };

    const { canvas, width: imageWidth, height: imageHeight } = await drawBlobToCanvas(media.blob);
    const mode = args.cropMode === "auto_trim" ? "auto_trim" : "coordinates";
    const tolerance = clamp(args.tolerance ?? 18, 0, 255);
    let cropBox = mode === "auto_trim"
        ? detectTrimBox(canvas, tolerance)
        : cropBoxFromArgs({
            unit: args.unit === "percent" ? "percent" : "pixel",
            x: args.x,
            y: args.y,
            width: args.width,
            height: args.height,
        }, imageWidth, imageHeight);
    const padding = Math.round(args.padding ?? 0);
    if (padding !== 0) {
        const nextX = clamp(cropBox.x - padding, 0, imageWidth - 1);
        const nextY = clamp(cropBox.y - padding, 0, imageHeight - 1);
        const nextRight = clamp(cropBox.x + cropBox.width + padding, nextX + 1, imageWidth);
        const nextBottom = clamp(cropBox.y + cropBox.height + padding, nextY + 1, imageHeight);
        cropBox = { x: nextX, y: nextY, width: nextRight - nextX, height: nextBottom - nextY };
    }

    const outputWidth = Math.max(1, Math.floor(args.outputWidth || cropBox.width));
    const outputHeight = Math.max(1, Math.floor(args.outputHeight || cropBox.height));
    const output = document.createElement("canvas");
    output.width = outputWidth;
    output.height = outputHeight;
    const context = output.getContext("2d");
    if (!context) throw new Error("無法建立裁剪畫布。");
    context.drawImage(
        canvas,
        cropBox.x,
        cropBox.y,
        cropBox.width,
        cropBox.height,
        0,
        0,
        outputWidth,
        outputHeight,
    );

    const outputMimeType = media.mimeType === "image/webp"
        ? "image/webp"
        : media.mimeType === "image/jpeg"
            ? "image/jpeg"
            : "image/png";
    const blob = await canvasToBlob(output, outputMimeType, outputMimeType === "image/png" ? undefined : 0.92);
    const mediaRef = await storeMediaBlob(blob, blob.type || "image/png", "image");
    const record = saveCssAssetRecord({
        label: args.label?.trim() || `${source.label}-裁切`,
        kind: source.kind,
        mediaRef,
        mimeType: blob.type || "image/png",
        size: blob.size,
        width: outputWidth,
        height: outputHeight,
        prompt: source.prompt,
        sourceAssetId: source.id,
    });
    const data = [
        mode === "auto_trim" ? "已自動裁掉透明/近似純色邊緣。" : "已按座標裁切素材。",
        `原圖: ${source.id} (${imageWidth}x${imageHeight})`,
        `裁剪框: x=${cropBox.x}, y=${cropBox.y}, width=${cropBox.width}, height=${cropBox.height}`,
        formatCssAssetRecord(record),
    ].join("\n");
    return resultWithPreview("裁切素材", data, record);
}

export async function removeCssAssetBackground(args: {
    assetId: string;
    tolerance?: number;
    feather?: number;
    backgroundColor?: string;
    format?: TransparentFormat;
    label?: string;
}): Promise<ToolResult> {
    ensureBrowserCanvas();
    const source = getCssAssetRecord(args.assetId);
    if (!source) return { name: "去底透明", success: false, error: `找不到素材：${args.assetId}` };
    const media = await loadMediaBlob(source.mediaRef);
    if (!media) return { name: "去底透明", success: false, error: `素材圖片丟失：${args.assetId}` };

    const { canvas, width, height } = await drawBlobToCanvas(media.blob);
    const backgroundColor = parseHexColor(args.backgroundColor);
    const removed = removeConnectedEdgeBackground(canvas, {
        backgroundColor: backgroundColor || undefined,
        tolerance: clamp(args.tolerance ?? 36, 0, 255),
        feather: clamp(args.feather ?? 2, 0, 4),
    });
    const format = args.format === "webp" ? "webp" : "png";
    const mimeType = format === "webp" ? "image/webp" : "image/png";
    const blob = await canvasToBlob(canvas, mimeType, format === "webp" ? 0.9 : undefined);
    const mediaRef = await storeMediaBlob(blob, blob.type || mimeType, "image");
    const record = saveCssAssetRecord({
        label: args.label?.trim() || `${source.label}-透明底`,
        kind: source.kind,
        mediaRef,
        mimeType: blob.type || mimeType,
        size: blob.size,
        width,
        height,
        prompt: source.prompt,
        sourceAssetId: source.id,
    });
    const data = [
        "已把與圖片外緣連通的白底/純色底轉為透明。",
        `背景取樣色: rgba(${removed.color.join(", ")})`,
        `處理畫素: ${removed.removedPixels}`,
        "說明: 只刪除從邊緣連通進來的底色，氣泡內部封閉區域會保留；如果邊緣仍有白邊，可提高 tolerance 或 feather 後再試。",
        formatCssAssetRecord(record),
    ].join("\n");
    return resultWithPreview("去底透明", data, record);
}

export async function convertCssAsset(args: {
    assetId: string;
    format?: ConvertFormat;
    quality?: number;
    maxWidth?: number;
    maxHeight?: number;
    label?: string;
}): Promise<ToolResult> {
    ensureBrowserCanvas();
    const source = getCssAssetRecord(args.assetId);
    if (!source) return { name: "壓縮轉換素材", success: false, error: `找不到素材：${args.assetId}` };
    const media = await loadMediaBlob(source.mediaRef);
    if (!media) return { name: "壓縮轉換素材", success: false, error: `素材圖片丟失：${args.assetId}` };

    const loaded = await loadImageFromBlob(media.blob);
    const maxWidth = args.maxWidth && args.maxWidth > 0 ? args.maxWidth : loaded.width;
    const maxHeight = args.maxHeight && args.maxHeight > 0 ? args.maxHeight : loaded.height;
    const scale = Math.min(1, maxWidth / loaded.width, maxHeight / loaded.height);
    const width = Math.max(1, Math.round(loaded.width * scale));
    const height = Math.max(1, Math.round(loaded.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("無法建立轉換畫布。");
    context.drawImage(loaded.image, 0, 0, width, height);

    const format = args.format === "png" || args.format === "jpeg" || args.format === "webp" ? args.format : "webp";
    const quality = clamp(args.quality ?? 0.82, 0.1, 1);
    const mimeType = FORMAT_MIME[format];
    const blob = await canvasToBlob(canvas, mimeType, format === "png" ? undefined : quality);
    const mediaRef = await storeMediaBlob(blob, blob.type || mimeType, "image");
    const record = saveCssAssetRecord({
        label: args.label?.trim() || `${source.label}-${format}`,
        kind: source.kind,
        mediaRef,
        mimeType: blob.type || mimeType,
        size: blob.size,
        width,
        height,
        prompt: source.prompt,
        sourceAssetId: source.id,
    });
    const beforeKb = Math.max(1, Math.round(source.size / 1024));
    const afterKb = Math.max(1, Math.round(blob.size / 1024));
    const data = [
        `已轉換為 ${format.toUpperCase()}。`,
        `體積: ${beforeKb}KB -> ${afterKb}KB`,
        `尺寸: ${loaded.width}x${loaded.height} -> ${width}x${height}`,
        formatCssAssetRecord(record),
    ].join("\n");
    return resultWithPreview("壓縮轉換素材", data, record);
}

export async function listOrReadCssAssets(args: { assetId?: string }): Promise<ToolResult> {
    const assetId = args.assetId?.trim();
    if (assetId) {
        const record = getCssAssetRecord(assetId);
        if (!record) return { name: "列出讀取素材", success: false, error: `找不到素材：${assetId}` };
        return resultWithPreview("列出讀取素材", formatCssAssetRecord(record), record);
    }

    const records = loadCssAssetRecords().slice(0, 20);
    if (records.length === 0) {
        return { name: "列出讀取素材", success: true, data: "還沒有 CSS 圖片素材。可以先呼叫「生成影像素材」。" };
    }
    const lines = records.map(record => [
        `· ${record.id}`,
        `  名稱: ${record.label}`,
        `  型別: ${KIND_LABELS[record.kind]} / ${sizeLine(record)}${record.publicUrl ? " / 已上傳" : ""}`,
    ].join("\n"));
    return { name: "列出讀取素材", success: true, data: `最近 ${records.length} 個素材：\n${lines.join("\n")}` };
}

export function buildCssAssetNineSliceCss(args: {
    assetId?: string;
    url?: string;
    selector?: string;
    sliceTop?: number;
    sliceRight?: number;
    sliceBottom?: number;
    sliceLeft?: number;
    displayTop?: number;
    displayRight?: number;
    displayBottom?: number;
    displayLeft?: number;
    paddingTop?: number;
    paddingRight?: number;
    paddingBottom?: number;
    paddingLeft?: number;
    minWidth?: number;
    minHeight?: number;
}): ToolResult {
    const record = args.assetId ? getCssAssetRecord(args.assetId) : null;
    const url = args.url?.trim() || record?.publicUrl || "";
    if (!url) {
        return { name: "生成九宮格CSS", success: false, error: "請先上傳素材拿到 publicUrl，或直接傳 url 參數。" };
    }
    const required: Array<keyof Omit<NineSliceValues, "selector">> = [
        "sliceTop",
        "sliceRight",
        "sliceBottom",
        "sliceLeft",
        "displayTop",
        "displayRight",
        "displayBottom",
        "displayLeft",
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft",
    ];
    const missing = required.filter((key) => typeof args[key] !== "number");
    if (missing.length > 0) {
        return {
            name: "生成九宮格CSS",
            success: false,
            error: `缺少九宮格參數：${missing.join(", ")}。請先呼叫「校準九宮格」讓使用者手動確認切線和顯示尺寸，不要自動猜參數。`,
        };
    }
    const values: NineSliceValues = {
        selector: args.selector?.trim() || ".chat-bubble-role-assistant",
        sliceTop: Math.max(0, Math.round(args.sliceTop || 0)),
        sliceRight: Math.max(0, Math.round(args.sliceRight || 0)),
        sliceBottom: Math.max(0, Math.round(args.sliceBottom || 0)),
        sliceLeft: Math.max(0, Math.round(args.sliceLeft || 0)),
        displayTop: Math.max(1, Math.round(args.displayTop || 1)),
        displayRight: Math.max(1, Math.round(args.displayRight || 1)),
        displayBottom: Math.max(1, Math.round(args.displayBottom || 1)),
        displayLeft: Math.max(1, Math.round(args.displayLeft || 1)),
        paddingTop: Math.max(0, Math.round(args.paddingTop || 0)),
        paddingRight: Math.max(0, Math.round(args.paddingRight || 0)),
        paddingBottom: Math.max(0, Math.round(args.paddingBottom || 0)),
        paddingLeft: Math.max(0, Math.round(args.paddingLeft || 0)),
        minWidth: typeof args.minWidth === "number" ? Math.max(1, Math.round(args.minWidth)) : undefined,
        minHeight: typeof args.minHeight === "number" ? Math.max(1, Math.round(args.minHeight)) : undefined,
    };
    const snippet = nineSliceCssFromValues(values, url);
    const data = [
        "已生成偽元素九宮格 CSS。把這段寫入 CSS，不要再給同一氣泡疊加 background-size: 100% 100% 或 background-size: cover。",
        "這些參數來自使用者校準；不要用系統自動猜的參數覆蓋它們。",
        "",
        snippet,
    ].join("\n");
    return { name: "生成九宮格CSS", success: true, data };
}

export async function calibrateCssAssetNineSlice(args: {
    assetId: string;
    selector?: string;
}): Promise<ToolResult> {
    ensureBrowserCanvas();
    const record = getCssAssetRecord(args.assetId);
    if (!record) return { name: "校準九宮格", success: false, error: `找不到素材：${args.assetId}` };
    const media = await loadMediaBlob(record.mediaRef);
    if (!media) return { name: "校準九宮格", success: false, error: `素材圖片丟失：${args.assetId}` };
    const dimensions = record.width && record.height
        ? { width: record.width, height: record.height }
        : await readDimensions(media.blob);
    const initial = defaultCalibrationValues(dimensions, args.selector?.trim() || ".chat-bubble-role-assistant");
    const values = await requestNineSliceCalibration({
        assetId: record.id,
        label: record.label,
        mediaRef: record.mediaRef,
        width: dimensions.width,
        height: dimensions.height,
        publicUrl: record.publicUrl,
        initial,
    });
    const css = record.publicUrl ? nineSliceCssFromValues(values, record.publicUrl) : "";
    const data = [
        "九宮格校準完成。",
        formatNineSliceValues(values),
        "",
        css
            ? `CSS:\n${css}`
            : "該素材還沒有圖床URL。請先呼叫「上傳圖床」，再用以上參數呼叫「生成九宮格CSS」。",
    ].join("\n");
    return { name: "校準九宮格", success: true, data };
}

async function convertBlobForUpload(record: CssAssetRecord, blob: Blob, mimeType: string): Promise<{ blob: Blob; mimeType: string; converted: boolean }> {
    const settings = loadImageGenerationSettings();
    if (!settings.imageHosting.autoConvertToWebp || mimeType === "image/webp" || mimeType === "image/gif") {
        return { blob, mimeType, converted: false };
    }
    try {
        ensureBrowserCanvas();
        const loaded = await loadImageFromBlob(blob);
        const canvas = document.createElement("canvas");
        canvas.width = loaded.width;
        canvas.height = loaded.height;
        const context = canvas.getContext("2d");
        if (!context) return { blob, mimeType, converted: false };
        context.drawImage(loaded.image, 0, 0, loaded.width, loaded.height);
        const converted = await canvasToBlob(canvas, "image/webp", 0.82);
        // iPhone Safari 寫不出 webp，會給更大的 PNG：照原圖上傳
        if (converted.type !== "image/webp") return { blob, mimeType, converted: false };
        return { blob: converted, mimeType: converted.type, converted: true };
    } catch {
        return { blob, mimeType, converted: false };
    }
}

function imageHostingBlocker(hosting: ReturnType<typeof loadImageGenerationSettings>["imageHosting"]): string | null {
    if (!hosting.allowMascotUpload) return "目前未允許小卷上傳圖床。請到 Image Generation 設定裡開啟「允許小卷上傳圖床」。";
    if (hosting.provider !== "imgbb") return "圖床提供方還沒有選擇 ImgBB。";
    if (!hosting.imgbbApiKey.trim()) return "請先填寫 ImgBB API Key。";
    return null;
}

export async function uploadCssAssetToImageHost(args: {
    assetId: string;
    filename?: string;
    expirationSeconds?: number;
}): Promise<ToolResult> {
    const hosting = loadImageGenerationSettings().imageHosting;
    const blocker = imageHostingBlocker(hosting);
    if (blocker) return { name: "上傳圖床", success: false, error: blocker };

    const record = getCssAssetRecord(args.assetId);
    if (!record) return { name: "上傳圖床", success: false, error: `找不到素材：${args.assetId}` };
    const media = await loadMediaBlob(record.mediaRef);
    if (!media) return { name: "上傳圖床", success: false, error: `素材圖片丟失：${args.assetId}` };
    const prepared = await convertBlobForUpload(record, media.blob, media.mimeType);
    if (prepared.blob.size > hosting.maxUploadBytes) {
        const currentKb = Math.round(prepared.blob.size / 1024);
        const maxKb = Math.round(hosting.maxUploadBytes / 1024);
        return {
            name: "上傳圖床",
            success: false,
            error: `素材仍然太大：${currentKb}KB，目前上限 ${maxKb}KB。請先用「壓縮轉換素材」縮小尺寸或降低畫質。`,
        };
    }

    // 0 是永久；負數不是有效期限，改用設定頁預設值
    const expiration = typeof args.expirationSeconds === "number" && args.expirationSeconds >= 0
        ? args.expirationSeconds
        : hosting.defaultExpirationSeconds;
    const normalizedExpiration = expiration > 0 ? Math.max(60, Math.min(15552000, Math.floor(expiration))) : 0;
    const fallbackName = `${record.label}.${extensionFromMime(prepared.mimeType)}`;
    const filename = sanitizeFilename(args.filename || fallbackName, fallbackName);
    const file = new File([prepared.blob], filename, { type: prepared.mimeType });
    const form = new FormData();
    // 讀圖、轉檔期間設定可能改了，送出前再確認一次
    const latest = loadImageGenerationSettings().imageHosting;
    const lateBlocker = imageHostingBlocker(latest);
    if (lateBlocker) return { name: "上傳圖床", success: false, error: lateBlocker };
    form.set("apiKey", latest.imgbbApiKey);
    form.set("expiration", String(normalizedExpiration));
    form.set("name", filename.replace(/\.[^.]+$/, ""));
    form.set("file", file);

    const response = await fetch("/api/image-hosting/imgbb", {
        method: "POST",
        body: form,
    });
    const data = await response.json().catch(() => ({})) as {
        url?: string;
        displayUrl?: string;
        deleteUrl?: string;
        width?: number;
        height?: number;
        size?: number;
        error?: string;
    };
    if (!response.ok || data.error || !data.url) {
        return { name: "上傳圖床", success: false, error: data.error || `ImgBB 上傳失敗 ${response.status}` };
    }

    if (getCssAssetRecord(record.id)?.mediaRef !== record.mediaRef) {
        return { name: "上傳圖床", success: false, error: `上傳期間素材已更換或刪除，網址沒有寫回素材。剛上傳的是原本那張圖：${data.url}` };
    }
    const updated = updateCssAssetRecord(record.id, {
        publicUrl: data.url,
        deleteUrl: data.deleteUrl,
        width: data.width || record.width,
        height: data.height || record.height,
    }) || record;
    const resultData = [
        "已上傳圖床。",
        prepared.converted ? "上傳前已自動轉為 WebP 副本。" : "",
        formatCssAssetRecord(updated),
    ].filter(Boolean).join("\n");
    return { name: "上傳圖床", success: true, data: resultData };
}
