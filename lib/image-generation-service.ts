import { savingBlocked } from "./save-gate";
import type { ImageGenerationSettings, NovelAiPreset } from "./settings-types";
import { loadBindingConfig, loadImageGenerationSettings, resolveBinding, resolveUserIdentity, DEFAULT_NOVELAI_PRESET } from "./settings-storage";
import {
  applyImageGenerationBinding,
  getImageGenerationBindingOptions,
  getImageGenerationLabel,
  getMissingImageGenerationFields,
  resolveGlobalImageBindingId,
} from "./image-generation-binding";
import { GOOGLE_NATIVE_BASE_URL, buildGoogleImageRequest, isGoogleImageBaseUrl, parseGoogleImageResponse, usesGoogleNativeImage } from "./google-image-api";
import { buildPhotoPrompt, describeForImage, detectPhotoShot, maxReferenceImages, resolvePhotoCast, type PhotoCast, type PhotoPerson } from "./image-photo-cast";
import { loadCharacters } from "./character-storage";
import { explainProviderError } from "./provider-error-text";
import JSZip from "jszip";
import { getChatImageFromIndexedDB } from "./chat-asset-storage";
import { storeMediaBlob } from "./media-cache-storage";
import { createAbortError, throwIfAborted } from "./abort-utils";
import {
  NOVELAI_COMMON_MODELS,
  getNovelAiResolution,
  normalizeNovelAiModel,
  normalizeNovelAiNoiseSchedule,
  normalizeNovelAiSampler,
  normalizeNovelAiScale,
  normalizeNovelAiSteps,
} from "./novelai-image-config";

export type ImageGenerationResult = {
  mediaRef: string;
  dataUrl: string;
  blob: Blob;
  mimeType: string;
  prompt: string;
  usedReferenceImage: boolean;
  revisedPrompt?: string;
};

type ExtractedImage =
  | { kind: "b64"; b64: string; mimeType?: string; revisedPrompt?: string }
  | { kind: "url"; url: string; revisedPrompt?: string };

type ImageGenerationApiResponse = {
  b64: string;
  mimeType?: string;
  revisedPrompt?: string;
};

const IMAGE_MODEL_HINTS = [
  "image",
  "img",
  "dall",
  "flux",
  "stable",
  "sd",
  "midjourney",
  "mj",
  "ideogram",
  "imagen",
  "qwen-image",
  "kolors",
  "wan",
];

function base64ToBlob(b64: string, mimeType: string): Blob {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: mimeType });
}

function dataUrlMimeType(dataUrl: string): string {
  const match = /^data:([^;]+);base64,/.exec(dataUrl);
  return match?.[1]?.toLowerCase() || "";
}

function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  return { blob: base64ToBlob(match[2], match[1] || "image/png"), mimeType: match[1] || "image/png" };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(blob);
  });
}

function loadDataUrlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("參考圖解碼失敗"));
    image.src = dataUrl;
  });
}

async function normalizeReferenceImageForEdit(
  dataUrl: string,
  crop?: { x: number; y: number; size: number },
): Promise<string> {
  if (!crop && dataUrlMimeType(dataUrl) === "image/png") return dataUrl;
  if (typeof document === "undefined") return dataUrl;

  try {
    const image = await loadDataUrlImage(dataUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return dataUrl;

    const canvas = document.createElement("canvas");
    const normalizedSize = crop ? Math.max(0.18, Math.min(1, crop.size)) : 1;
    const sourceSize = Math.max(1, Math.round(Math.min(width, height) * normalizedSize));
    const sourceX = crop
      ? Math.round(Math.max(0, Math.min(width - sourceSize, crop.x * width)))
      : 0;
    const sourceY = crop
      ? Math.round(Math.max(0, Math.min(height - sourceSize, crop.y * height)))
      : 0;
    canvas.width = crop ? sourceSize : width;
    canvas.height = crop ? sourceSize : height;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    if (crop) {
      context.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, sourceSize, sourceSize);
    } else {
      context.drawImage(image, 0, 0, width, height);
    }
    return canvas.toDataURL("image/png");
  } catch {
    return dataUrl;
  }
}

function imageExtension(mimeType: string): string {
  const subtype = mimeType.split("/")[1] || "png";
  return subtype.replace("jpeg", "jpg");
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/images\/(?:generations|edits)$/i, "")
    .replace(/\/images$/i, "");
}

function buildImageUrl(baseUrl: string, mode: "generations" | "edits"): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (/\/images\/(?:generations|edits)$/i.test(trimmed)) {
    return trimmed.replace(/\/images\/(?:generations|edits)$/i, `/images/${mode}`);
  }
  if (/\/images$/i.test(trimmed)) return `${trimmed}/${mode}`;
  return `${normalizeBaseUrl(trimmed)}/images/${mode}`;
}

function buildModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (/\/models$/i.test(trimmed)) return trimmed;
  return `${normalizeBaseUrl(trimmed)}/models`;
}

function cleanBase64(value: string): { b64: string; mimeType?: string } {
  const match = /^data:([^;]+);base64,([\s\S]+)$/.exec(value.trim());
  if (match) return { mimeType: match[1], b64: match[2] };
  return { b64: value.trim() };
}

function extractFromObject(data: unknown): ExtractedImage | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const revisedPrompt = typeof record.revised_prompt === "string" ? record.revised_prompt : undefined;

  for (const key of ["b64_json", "base64", "b64", "image", "result"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      if (/^https?:\/\//i.test(value.trim())) return { kind: "url", url: value.trim(), revisedPrompt };
      const cleaned = cleanBase64(value);
      return { kind: "b64", ...cleaned, revisedPrompt };
    }
  }

  for (const key of ["url", "image_url"]) {
    const value = record[key];
    if (typeof value === "string" && /^https?:\/\//i.test(value.trim())) {
      return { kind: "url", url: value.trim(), revisedPrompt };
    }
    // 有的服務把圖直接放在 url 欄位裡
    if (typeof value === "string" && /^data:image\//i.test(value.trim())) {
      return { kind: "b64", ...cleanBase64(value), revisedPrompt };
    }
    if (value && typeof value === "object") {
      const nested = (value as Record<string, unknown>).url;
      if (typeof nested === "string" && /^https?:\/\//i.test(nested.trim())) {
        return { kind: "url", url: nested.trim(), revisedPrompt };
      }
    }
  }

  for (const key of ["data", "images", "output", "content"]) {
    const value = record[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string" && item.trim()) {
          if (/^https?:\/\//i.test(item.trim())) return { kind: "url", url: item.trim(), revisedPrompt };
          const cleaned = cleanBase64(item);
          return { kind: "b64", ...cleaned, revisedPrompt };
        }
        const nested = extractFromObject(item);
        if (nested) return { ...nested, revisedPrompt: nested.revisedPrompt || revisedPrompt };
      }
    }
  }

  return null;
}

function extractModels(data: unknown): string[] {
  const results: string[] = [];
  const push = (value: unknown) => {
    if (typeof value !== "string") return;
    const normalized = value.replace(/^models\//, "").trim();
    if (normalized) results.push(normalized);
  };

  if (Array.isArray(data)) {
    data.forEach(item => {
      if (typeof item === "string") push(item);
      else if (item && typeof item === "object") {
        const row = item as Record<string, unknown>;
        push(row.id ?? row.name ?? row.model);
      }
    });
  } else if (data && typeof data === "object") {
    const row = data as Record<string, unknown>;
    for (const key of ["data", "models", "items"]) {
      const value = row[key];
      if (Array.isArray(value)) results.push(...extractModels(value));
    }
    push(row.id ?? row.name ?? row.model);
  }

  return Array.from(new Set(results));
}

/** 圖做好了但下載不到：不自動重做，再做一次要她自己按 */
class ImageMadeButBlockedError extends Error {}

async function fetchImageUrlAsBase64(url: string, signal?: AbortSignal): Promise<{ b64: string; mimeType: string }> {
  throwIfAborted(signal);
  const res = await fetch(url, { signal }).catch((error: unknown) => {
    // 開頭不能寫「瀏覽器直連失敗」：圖已經做好、算過錢了，不能靠它自動再做一張
    if (error instanceof TypeError) {
      throw new ImageMadeButBlockedError("圖已經做好，但服務商的圖片網址不讓瀏覽器下載，到「影像生成 API」把請求方式改成「伺服器轉發」");
    }
    throw error;
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`圖片 URL 下載失敗 ${res.status}: ${text.slice(0, 160)}`);
  }
  const blob = await res.blob();
  const dataUrl = await blobToDataUrl(blob);
  const cleaned = cleanBase64(dataUrl);
  return { b64: cleaned.b64, mimeType: cleaned.mimeType || blob.type || "image/png" };
}

async function parseImageGenerationResponse(res: Response, signal?: AbortSignal, googleNative = false): Promise<ImageGenerationApiResponse> {
  throwIfAborted(signal);
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`生圖 API 錯誤 ${res.status}: ${text.slice(0, 600)}`);
  }

  if (contentType.startsWith("image/")) {
    const blob = await res.blob();
    throwIfAborted(signal);
    const dataUrl = await blobToDataUrl(blob);
    const cleaned = cleanBase64(dataUrl);
    return { b64: cleaned.b64, mimeType: cleaned.mimeType || contentType };
  }

  const json = await res.json();
  throwIfAborted(signal);
  if (googleNative) return parseGoogleImageResponse(json);
  const extracted = extractFromObject(json);
  if (!extracted) {
    throw new Error(`服務商有回應，但裡面沒有圖片，到「影像生成 API」檢查模型名稱（收到的欄位：${Object.keys(json || {}).join("、").slice(0, 120) || "無"}）`);
  }

  if (extracted.kind === "url") {
    const downloaded = await fetchImageUrlAsBase64(extracted.url, signal);
    return { ...downloaded, revisedPrompt: extracted.revisedPrompt };
  }

  return {
    b64: extracted.b64,
    mimeType: extracted.mimeType || "image/png",
    revisedPrompt: extracted.revisedPrompt,
  };
}

export function filterLikelyImageModels(models: string[]): string[] {
  const filtered = models.filter(model => {
    const lower = model.toLowerCase();
    return IMAGE_MODEL_HINTS.some(hint => lower.includes(hint));
  });
  return filtered.length > 0 ? filtered : models;
}

export async function fetchImageGenerationModels(settings: Pick<ImageGenerationSettings, "apiKey" | "baseUrl" | "requestMode">): Promise<string[]> {
  if (settings.requestMode === "direct") {
    try {
      const res = await fetch(buildModelsUrl(settings.baseUrl), {
        method: "GET",
        headers: { Authorization: `Bearer ${settings.apiKey}` },
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`模型列表 API 錯誤 ${res.status}: ${text.slice(0, 400)}`);
      }
      return extractModels(JSON.parse(text));
    } catch (error) {
      if (error instanceof TypeError) {
        throw new Error("瀏覽器直連失敗：該 API 可能未允許跨域請求。");
      }
      throw error;
    }
  }

  const res = await fetch("/api/image-generation/models", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
    }),
  });
  const data = await res.json().catch(() => ({})) as { models?: string[]; error?: string };
  if (!res.ok || data.error) {
    throw new Error(data.error || `模型列表請求失敗 ${res.status}`);
  }
  return Array.isArray(data.models) ? data.models : [];
}

// 通用生圖代理(Cloudflare Worker)。配置後,「服務端中轉」模式改為:
// 瀏覽器 → 本代理(帶CORS、等待無時長限制) → 使用者自己的生圖API,
// 不再經過 Netlify 函式(其流式響應有 60s 硬上限,慢生圖必死且中轉站照樣計費)。
// 留空 = 關閉,沿用 Netlify 心跳流式路由。自部署請配置自己的代理地址。
export const IMAGE_GEN_PROXY_URL = (process.env.NEXT_PUBLIC_IMAGE_GEN_PROXY_URL || "").trim().replace(/\/+$/, "");

async function generateImageDirect(params: {
  settings: ImageGenerationSettings;
  prompt: string;
  referenceImageDataUrls: string[];
  signal?: AbortSignal;
  /** 走通用代理:請求發往代理地址,真實上游放進 x-upstream-base-url 頭 */
  proxyBaseUrl?: string;
}): Promise<ImageGenerationApiResponse> {
  const { settings, prompt, referenceImageDataUrls, signal, proxyBaseUrl } = params;
  throwIfAborted(signal);
  const hasReference = referenceImageDataUrls.length > 0;
  let url = buildImageUrl(proxyBaseUrl || settings.baseUrl, hasReference ? "edits" : "generations");
  let headers: Record<string, string> = { Authorization: `Bearer ${settings.apiKey}` };
  if (proxyBaseUrl) headers["x-upstream-base-url"] = normalizeBaseUrl(settings.baseUrl);
  let body: BodyInit;
  const google = usesGoogleNativeImage(settings.baseUrl, settings.model, hasReference)
    ? buildGoogleImageRequest({ apiKey: settings.apiKey.trim(), model: settings.model, prompt, size: settings.size, referenceImageDataUrls })
    : null;

  if (google) {
    url = `${proxyBaseUrl || GOOGLE_NATIVE_BASE_URL}${google.path}`;
    headers = { ...google.headers, ...(proxyBaseUrl ? { "x-upstream-base-url": GOOGLE_NATIVE_BASE_URL } : {}) };
    body = google.body;
  } else if (hasReference) {
    const form = new FormData();
    form.set("model", settings.model);
    form.set("prompt", prompt);
    if (settings.size && settings.size !== "auto") form.set("size", settings.size);
    if (settings.quality && settings.quality !== "auto") form.set("quality", settings.quality);
    referenceImageDataUrls.forEach((dataUrl, index) => {
      const converted = dataUrlToBlob(dataUrl);
      if (!converted) throw new Error("參考圖格式無效");
      const extension = imageExtension(converted.mimeType);
      // OpenAI 的多張寫法是 image[]；只有一張時照舊用 image，相容服務都認得
      if (referenceImageDataUrls.length === 1) form.append("image", converted.blob, `reference.${extension}`);
      else form.append("image[]", converted.blob, `reference-${index + 1}.${extension}`);
    });
    body = form;
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      model: settings.model,
      prompt,
      ...(settings.size && settings.size !== "auto" ? { size: settings.size } : {}),
      ...(settings.quality && settings.quality !== "auto" ? { quality: settings.quality } : {}),
    });
  }

  // 總超時 360s,外部 signal 聯動;防止上游懸掛導致介面永久轉圈。
  // 部分中轉的按次生圖（如 gpt-image 系）單張實測 3~5 分鐘,180s 會在完成前掐斷(錢照扣圖丟失)。
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
  const totalTimer = setTimeout(() => controller.abort(), 360_000);
  try {
    return await parseImageGenerationResponse(await fetch(url, { method: "POST", headers, body, signal: controller.signal }), controller.signal, Boolean(google));
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new Error(proxyBaseUrl ? "生圖代理超時（360 秒未返回）" : "生圖請求超時（360 秒未返回）");
    }
    if (error instanceof TypeError) {
      throw new Error(proxyBaseUrl ? "生圖代理連線失敗" : "瀏覽器直連失敗：連不上，或服務商不讓瀏覽器直接連，到「影像生成 API」檢查 Base URL，或把請求方式改成「伺服器轉發」");
    }
    throw error;
  } finally {
    clearTimeout(totalTimer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

// 「代理中轉」模式:配置了通用代理(CF Worker)就只走它——使用者選擇什麼模式就走什麼鏈路,
// 不做隱藏回落(不再兜底到 Netlify 函式,那會消耗站點額度且有 60s 上限)。
// 常量未配置時保留舊的 Netlify 心跳流式路由(自部署無 Worker 的場景)。
//
// Netlify 心跳路由是站點額度的最大計算開銷之一(每張圖佔用函式 30~120s),而不少
// 選了「服務端轉發」的使用者,其生圖 API 其實允許跨域。因此走 Netlify 前先試一次
// 瀏覽器直連:直連因 CORS 失敗(預檢被拒,真實請求未發出,上游不會計費)才回落
// 到服務端,並按 baseUrl 記住失敗結果,本次會話內不再重複探測。
const directCorsFailedBaseUrls = new Set<string>();

async function generateImageViaServerOrProxy(params: {
  settings: ImageGenerationSettings;
  prompt: string;
  referenceImageDataUrls: string[];
  signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
  if (IMAGE_GEN_PROXY_URL) {
    try {
      return await generateImageDirect({ ...params, proxyBaseUrl: IMAGE_GEN_PROXY_URL });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("生圖代理連線失敗")) {
        throw new Error("生圖代理連線失敗:目前網路可能連不上代理伺服器(部分地區需開啟代理),或稍後重試。");
      }
      throw error;
    }
  }
  const baseUrlKey = normalizeBaseUrl(params.settings.baseUrl);
  if (!directCorsFailedBaseUrls.has(baseUrlKey)) {
    try {
      return await generateImageDirect(params);
    } catch (error) {
      if (error instanceof ImageMadeButBlockedError) {
        // 記住這一家：她再按一次就直接走伺服器
        directCorsFailedBaseUrls.add(baseUrlKey);
        throw new Error("圖已經做好，但服務商的圖片網址不讓瀏覽器下載。再按一次會改走伺服器重新做一張（會再算一次）");
      }
      const message = error instanceof Error ? error.message : String(error);
      // 只有連線層失敗(CORS/斷網)才回落;API 自身的錯誤(金鑰無效、餘額不足等)
      // 說明直連是通的,換服務端轉發也會得到同樣錯誤,直接丟擲避免重複計費。
      if (!message.includes("瀏覽器直連失敗")) throw error;
      throwIfAborted(params.signal);
      directCorsFailedBaseUrls.add(baseUrlKey);
    }
  }
  return generateImageViaServer(params);
}

async function generateImageViaServer(params: {
  settings: ImageGenerationSettings;
  prompt: string;
  referenceImageDataUrls: string[];
  signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
  const { settings, prompt, referenceImageDataUrls, signal } = params;
  throwIfAborted(signal);
  // 防"無限卡住":函式被平臺中途擊殺時流可能既不關閉也不報錯。
  // 總超時 180s + 斷流檢測(心跳每 3s 一個位元組,超過 25s 沒有任何位元組視為斷流)。
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
  const totalTimer = setTimeout(() => controller.abort(), 180_000);
  try {
    // x-stream-heartbeat:服務端以心跳流響應,真正的結果附在流末尾的 @@RESULT@@ 標記後。
    // 避免託管平臺對緩衝響應的 10~26s 超時把慢生圖(30~120s)掐成 504。
    const res = await fetch("/api/image-generation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-stream-heartbeat": "1" },
      signal: controller.signal,
      body: JSON.stringify({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        prompt,
        size: settings.size,
        quality: settings.quality,
        ...(referenceImageDataUrls.length > 1 ? { referenceImageDataUrls } : { referenceImageDataUrl: referenceImageDataUrls[0] }),
      }),
    });
    throwIfAborted(signal);
    // 託管平台嫌請求太大會直接擋下，還沒送到服務商
    if (res.status === 413) throw new Error("生圖請求錯誤 413");

    type ServerImagePayload = { httpStatus?: number; b64?: string; mimeType?: string; revisedPrompt?: string; error?: string };
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    let data: ServerImagePayload;
    if (contentType.includes("text/plain")) {
      let text = "";
      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          for (;;) {
            idleTimer = setTimeout(() => controller.abort(), 25_000);
            const { done, value } = await reader.read();
            clearTimeout(idleTimer);
            if (done) break;
            text += decoder.decode(value, { stream: true });
          }
          text += decoder.decode();
        } catch (err) {
          clearTimeout(idleTimer);
          if (controller.signal.aborted && !signal?.aborted) {
            throw new Error("生圖請求失敗（伺服器連線中斷,超過 25 秒沒有響應）");
          }
          throw err;
        }
      } else {
        text = await res.text();
      }
      const marker = "@@RESULT@@";
      const idx = text.lastIndexOf(marker);
      if (idx < 0) throw new Error(`生圖請求失敗 ${res.status}（串流響應中斷,未收到結果）`);
      try {
        data = JSON.parse(text.slice(idx + marker.length)) as ServerImagePayload;
      } catch {
        throw new Error("生圖請求失敗（串流結果解析出錯）");
      }
      throwIfAborted(signal);
      if (data.error || !data.b64) {
        throw new Error(data.error || `生圖請求失敗 ${data.httpStatus ?? res.status}`);
      }
    } else {
      // 非流式回退(舊服務端等)
      data = await res.json().catch(() => ({})) as ServerImagePayload;
      throwIfAborted(signal);
      if (!res.ok || data.error || !data.b64) {
        throw new Error(data.error || `生圖請求失敗 ${res.status}`);
      }
    }
    return { b64: data.b64, mimeType: data.mimeType, revisedPrompt: data.revisedPrompt };
  } finally {
    clearTimeout(totalTimer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

async function generateNovelAiDirect(params: {
  apiKey: string;
  preset: NovelAiPreset;
  prompt: string;
  signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
  const { apiKey, preset, prompt, signal } = params;
  throwIfAborted(signal);

  const { width, height } = getNovelAiResolution(preset.resolution);

  const url = "https://image.novelai.net/ai/generate-image";
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  const body = JSON.stringify({
    input: prompt,
    model: normalizeNovelAiModel(preset.model),
    action: "generate",
    parameters: {
      width,
      height,
      scale: normalizeNovelAiScale(preset.scale),
      sampler: normalizeNovelAiSampler(preset.sampler),
      steps: normalizeNovelAiSteps(preset.steps),
      n_samples: 1,
      ucPreset: 0,
      qualityToggle: preset.qualityToggle !== false,
      sm: preset.smea === true,
      sm_dyn: preset.smeaDyn === true,
      dynamic_thresholding: false,
      controlnet_strength: 1,
      legacy: false,
      add_original_image: false,
      uncond_scale: 1,
      cfg_rescale: 0,
      noise_schedule: normalizeNovelAiNoiseSchedule(preset.noiseSchedule),
      negative_prompt: preset.negativePrompt || "",
    },
  });

  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
  const totalTimer = setTimeout(() => controller.abort(), 180_000);

  try {
    const res = await fetch(url, { method: "POST", headers, body, signal: controller.signal });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`NovelAI 錯誤 ${res.status}: ${errText.slice(0, 200)}`);
    }

    const arrayBuf = await res.arrayBuffer();
    const uint8 = new Uint8Array(arrayBuf);
    const isZip = (uint8[0] === 0x50 && uint8[1] === 0x4b && uint8[2] === 0x03 && uint8[3] === 0x04)
      || (res.headers.get("content-type") || "").toLowerCase().includes("zip");

    if (isZip) {
      const zip = await JSZip.loadAsync(arrayBuf);
      const files = Object.keys(zip.files);
      const pngFile = files.find(f => f.endsWith(".png")) || files[0];
      if (!pngFile) throw new Error("NovelAI 返回的壓縮包內未找到圖片");
      const b64 = await zip.files[pngFile].async("base64");
      return { b64, mimeType: "image/png" };
    }

    let binary = "";
    for (let i = 0; i < uint8.length; i++) {
      binary += String.fromCharCode(uint8[i]);
    }
    return { b64: btoa(binary), mimeType: res.headers.get("content-type") || "image/png" };
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new Error("NovelAI 直連請求超時（180 秒未返回）");
    }
    if (error instanceof TypeError) {
      throw new Error("NovelAI 瀏覽器直連失敗：連不上，或被瀏覽器擋下，到「影像生成 API」把請求方式改成「伺服器轉發」");
    }
    throw error;
  } finally {
    clearTimeout(totalTimer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

async function generateNovelAiViaServer(params: {
  apiKey: string;
  preset: NovelAiPreset;
  prompt: string;
  signal?: AbortSignal;
}): Promise<ImageGenerationApiResponse> {
  const { apiKey, preset, prompt, signal } = params;
  throwIfAborted(signal);

  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onOuterAbort, { once: true });
  const totalTimer = setTimeout(() => controller.abort(), 180_000);

  try {
    const resolution = getNovelAiResolution(preset.resolution);
    const res = await fetch("/api/image-generation", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-stream-heartbeat": "1" },
      signal: controller.signal,
      body: JSON.stringify({
        provider: "novelai",
        apiKey,
        model: normalizeNovelAiModel(preset.model),
        prompt,
        size: resolution.value,
        negativePrompt: preset.negativePrompt || "",
        steps: normalizeNovelAiSteps(preset.steps),
        scale: normalizeNovelAiScale(preset.scale),
        sampler: normalizeNovelAiSampler(preset.sampler),
        noiseSchedule: normalizeNovelAiNoiseSchedule(preset.noiseSchedule),
        qualityToggle: preset.qualityToggle,
        smea: preset.smea,
        smeaDyn: preset.smeaDyn,
      }),
    });
    throwIfAborted(signal);

    type ServerImagePayload = { httpStatus?: number; b64?: string; mimeType?: string; revisedPrompt?: string; error?: string };
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    let data: ServerImagePayload;

    if (contentType.includes("text/plain")) {
      let text = "";
      if (res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          for (;;) {
            idleTimer = setTimeout(() => controller.abort(), 25_000);
            const { done, value } = await reader.read();
            clearTimeout(idleTimer);
            if (done) break;
            text += decoder.decode(value, { stream: true });
          }
          text += decoder.decode();
        } catch (err) {
          clearTimeout(idleTimer);
          if (controller.signal.aborted && !signal?.aborted) {
            throw new Error("NovelAI 請求失敗（伺服器連線中斷，超過 25 秒沒有響應）");
          }
          throw err;
        }
      } else {
        text = await res.text();
      }
      const marker = "@@RESULT@@";
      const idx = text.lastIndexOf(marker);
      if (idx < 0) throw new Error(`NovelAI 請求失敗 ${res.status}（串流響應中斷，未收到結果）`);
      try {
        data = JSON.parse(text.slice(idx + marker.length)) as ServerImagePayload;
      } catch {
        throw new Error("NovelAI 請求失敗（串流結果解析出錯）");
      }
      throwIfAborted(signal);
      if (data.error || !data.b64) {
        throw new Error(data.error || `NovelAI 請求失敗 ${data.httpStatus ?? res.status}`);
      }
    } else {
      data = await res.json().catch(() => ({})) as ServerImagePayload;
      throwIfAborted(signal);
      if (!res.ok || data.error || !data.b64) {
        throw new Error(data.error || `NovelAI 請求失敗 ${res.status}`);
      }
    }
    return { b64: data.b64, mimeType: data.mimeType, revisedPrompt: data.revisedPrompt };
  } finally {
    clearTimeout(totalTimer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

export async function fetchNovelAiModels(apiKey: string): Promise<string[]> {
  const token = apiKey.trim();
  if (!token) throw new Error("請先填寫 NovelAI API Token。");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch("https://image.novelai.net/user/data", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      if (res.status === 401 || res.status === 403) {
        throw new Error("NovelAI API Token 無效或已失效，請重新取得後再試。");
      }
      throw new Error(`NovelAI Token 驗證失敗 ${res.status}${detail ? `: ${detail.slice(0, 160)}` : ""}`);
    }
    return [...NOVELAI_COMMON_MODELS];
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("NovelAI Token 驗證超時，請檢查網路後重試。");
    }
    if (error instanceof TypeError) {
      throw new Error("無法連線 NovelAI，請檢查網路後重試。");
    }
    if (error instanceof Error) throw error;
    throw new Error("NovelAI Token 驗證失敗，請檢查網路後重試。");
  } finally {
    clearTimeout(timeout);
  }
}

/** 生圖失敗，message 已經是給使用者看的句子（不含金鑰） */
export class ImageGenerationError extends Error {
  name = "ImageGenerationError";
}

/** 廠商有時會把收到的金鑰原樣放回錯誤訊息，顯示前先拿掉 */
export function redactImageSecrets(text: string, settings: ImageGenerationSettings): string {
  const keys = [settings.apiKey, settings.novelai?.apiKey, ...(settings.openaiPresets ?? []).map(preset => preset.apiKey)]
    .map(key => key?.trim() ?? "")
    .filter(key => key.length >= 4);
  let out = text;
  for (const key of keys) out = out.split(key).join("（金鑰已隱藏）");
  return out.replace(/\b(?:sk|pst)-[\w*.-]{3,}/gi, "（金鑰已隱藏）");
}

/** 這位角色在這個 App 生圖時實際用的設定；rule 是誰指定的，沒有就是全域。 */
export function resolveImageGenerationTarget(characterId?: string, appId?: string): {
  settings: ImageGenerationSettings;
  rule: "character" | "app" | null;
} {
  const stored = loadImageGenerationSettings();
  const config = loadBindingConfig();
  // 角色和 App 的規則只可能是使用者自己選的，照用；全域那格才需要判斷要不要跟著影像頁
  const withoutGlobal = { ...config, globalDefaults: { ...config.globalDefaults, imageConfigId: undefined } };
  const ownId = resolveBinding(withoutGlobal, characterId, appId).imageConfigId;
  if (ownId && getImageGenerationBindingOptions(stored).some(option => option.id === ownId)) {
    const appRuleId = resolveBinding(withoutGlobal, undefined, appId).imageConfigId;
    return { settings: applyImageGenerationBinding(stored, ownId), rule: ownId === appRuleId ? "app" : "character" };
  }
  return {
    settings: applyImageGenerationBinding(stored, resolveGlobalImageBindingId(stored, config.globalDefaults.imageConfigId)),
    rule: null,
  };
}

/** 現在不能生圖的原因（哪一套、缺什麼）；可以生圖就回傳 null。 */
export function explainImageGenerationGap(characterId?: string, appId?: string): string | null {
  const { settings, rule } = resolveImageGenerationTarget(characterId, appId);
  if (!settings.enabled) return "自動生圖還沒打開，到「影像生成 API」打開「啟用自動生圖」";
  const missing = getMissingImageGenerationFields(settings);
  if (missing.length === 0) return null;
  const who = rule === "character" ? "這個角色指定的" : rule === "app" ? "這個 App 指定的" : "目前生圖用的";
  return `${who}「${getImageGenerationLabel(settings)}」還沒填 ${missing.join("、")}，到「影像生成 API」補上`;
}

/** 生圖服務回傳空結果時給使用者看的話 */
export function describeEmptyImageResult(characterId?: string, appId?: string): string {
  return explainImageGenerationGap(characterId, appId) ?? "沒有拿到圖片，再試一次";
}

/** 帶了參考圖才會有的失敗：服務沒有這條路、圖太大。其他的照原樣往外丟 */
function explainReferenceFailure(error: unknown): unknown {
  const raw = error instanceof Error ? error.message : String(error);
  if (/錯誤 413\b|payload size exceeds/i.test(raw)) {
    return new Error("參考圖太大，送不出去，到「影像生成 API」把臉部選區縮小，或換一張小一點的（413）");
  }
  const status = /生圖 API 錯誤 (40[45])\b/.exec(raw)?.[1];
  if (status && explainProviderError(error)?.startsWith("Base URL 不對")) {
    return new Error(`這個服務不支援參考圖，到「影像生成 API」換一組支援的，或關掉這個角色的參考圖（${status}）`);
  }
  return error;
}

function toImageGenerationError(error: unknown, settings: ImageGenerationSettings): ImageGenerationError {
  const raw = redactImageSecrets(error instanceof Error ? error.message : String(error), settings);
  const named = Object.assign(new Error(raw), { name: error instanceof Error ? error.name : "Error" });
  let reason = explainProviderError(named)?.split("「API 設定」").join("「影像生成 API」") ?? raw.slice(0, 200);
  const preset = settings.openaiPresets?.find(item => item.id === settings.activeOpenAiPresetId) ?? settings.openaiPresets?.[0] ?? settings;
  if (settings.provider !== "novelai" && isGoogleImageBaseUrl(preset.baseUrl)) reason = reason.replace("通常結尾是 /v1", "Google 的結尾是 /v1beta/openai");
  return new ImageGenerationError(`「${getImageGenerationLabel(settings)}」生圖失敗：${reason}`);
}

export async function generateImageFromConfiguredApi(params: {
  description: string;
  characterId?: string;
  /** 內容所屬 APP；用於按“角色 > APP > 全域性”解析生圖方案。 */
  appId?: string;
  useReferenceImage?: boolean;
  settings?: ImageGenerationSettings;
  signal?: AbortSignal;
  /** 只照這段字認誰入鏡，認不出就誰都不帶（日記：後面接的標題不算數） */
  castFrom?: string;
  /** 不是照片（助手做的素材）：不加手機照片的拍法，描述照原文 */
  plain?: boolean;
}): Promise<ImageGenerationResult | null> {
  const blocked = savingBlocked();
  if (blocked) throw new Error(blocked);
  // 顯式傳入 settings 的配置測試/工具呼叫保持原樣；正常業務呼叫才讀取繫結。
  const settings = params.settings ?? resolveImageGenerationTarget(params.characterId, params.appId).settings;
  try {
    return await runImageGeneration(params, settings);
  } catch (error) {
    // 使用者自己停止的照中斷處理；其他的（含內部逾時）換成看得懂的說明
    if (params.signal?.aborted) throw createAbortError();
    throw toImageGenerationError(error, settings);
  }
}

/** 這張圖入鏡的人和名字；沒寫名字就是發圖者 */
function resolveImageCast(params: {
  description: string;
  characterId?: string;
  appId?: string;
  useReferenceImage?: boolean;
  castFrom?: string;
}): { cast: PhotoCast; nameOf: (id: string) => string; people: PhotoPerson[] } {
  const { characterId, appId } = params;
  const unnamed: PhotoCast = { kind: "unnamed", subjects: characterId ? [characterId] : [] };
  // 棲所只畫沒有人的房間，角色長相不送；沒有指定角色也不用參考圖的（素材、頭像）照描述畫就好
  if (appId === "dwelling") return { cast: { kind: "unnamed", subjects: [] }, nameOf: () => "", people: [] };
  if ((!characterId && !params.useReferenceImage)) return { cast: unnamed, nameOf: () => "", people: [] };
  const { people, userId } = photoPeople(characterId, appId);
  const strict = params.castFrom !== undefined;
  let cast = resolvePhotoCast({ description: params.castFrom ?? params.description, people, senderId: characterId, userId, useReferenceImage: !strict && params.useReferenceImage });
  if (strict && cast.kind === "unnamed") cast = { kind: "unnamed", subjects: [] };
  return { cast, nameOf: id => people.find(person => person.id === id)?.name.trim() || "", people };
}

/** 照片裡可能寫到的人：所有角色和她。她沒有參考圖設定，認得出她入鏡只是為了不帶錯別人的 */
export function photoPeople(characterId?: string, appId?: string): { people: PhotoPerson[]; userId?: string } {
  const user = resolveUserIdentity(characterId, appId);
  const userId = user ? `user:${user.id}` : undefined;
  const people: PhotoPerson[] = loadCharacters().map(({ id, name }) => ({ id, name: name || "" }));
  if (user && userId) people.push({ id: userId, name: user.name || "" });
  return { people, userId };
}

/** 沒有人的照片也加手機實拍的地方；自裝 App、棲所照原文 */
const PHONE_PHOTO_APPS = new Set(["chat", "group_chat", "moments", "diary"]);

async function runImageGeneration(
  params: Omit<Parameters<typeof generateImageFromConfiguredApi>[0], "settings">,
  settings: ImageGenerationSettings,
): Promise<ImageGenerationResult | null> {
  if (!settings.enabled) return null;

  const original = params.description.trim();
  if (!original) return null;

  const { cast, nameOf, people } = resolveImageCast({ ...params, description: original });
  const description = params.plain ? original : describeForImage(original, cast, people);
  // 只有一個人、又是照舊用發圖者時不加名字，跟以前送的一樣
  const featureName = (id: string) => cast.kind === "named" ? nameOf(id) || undefined : undefined;

  // NovelAI 模式
  if (settings.provider === "novelai") {
    const naiApiKey = settings.novelai?.apiKey?.trim();
    if (!naiApiKey) return null;

    const presets = settings.novelai?.presets && settings.novelai.presets.length > 0
      ? settings.novelai.presets
      : [DEFAULT_NOVELAI_PRESET];
    const activePreset = presets.find(p => p.id === settings.novelai?.activePresetId) || presets[0];

    const positiveParts: string[] = [];
    if (activePreset.positivePrompt?.trim()) positiveParts.push(activePreset.positivePrompt.trim());
    // NovelAI 不帶參考圖，只帶入鏡的人的特徵；兩個人以上才標名字
    for (const id of cast.subjects) {
      const reference = settings.characterReferences?.[id];
      const feature = reference?.novelAiFeaturePromptEnabled !== false ? reference?.featurePrompt?.trim() : "";
      if (feature) positiveParts.push(cast.subjects.length > 1 && nameOf(id) ? `${nameOf(id)}: ${feature}` : feature);
    }
    if (description) positiveParts.push(description);
    const fullPrompt = positiveParts.join(", ");

    const novelAiRequestMode = settings.novelai?.requestMode || settings.requestMode;
    const data = novelAiRequestMode === "direct"
      ? await generateNovelAiDirect({ apiKey: naiApiKey, preset: activePreset, prompt: fullPrompt, signal: params.signal })
      : await generateNovelAiViaServer({ apiKey: naiApiKey, preset: activePreset, prompt: fullPrompt, signal: params.signal });

    throwIfAborted(params.signal);
    const mimeType = data.mimeType || "image/png";
    const blob = base64ToBlob(data.b64, mimeType);
    throwIfAborted(params.signal);
    const mediaRef = await storeMediaBlob(blob, mimeType, "image");
    throwIfAborted(params.signal);
    return {
      mediaRef,
      dataUrl: `data:${mimeType};base64,${data.b64}`,
      blob,
      mimeType,
      prompt: fullPrompt,
      usedReferenceImage: false,
      revisedPrompt: data.revisedPrompt,
    };
  }

  // OpenAI 相容模式：使用當前啟用預設（舊配置由儲存層遷移後仍保持相容）
  const openaiPreset = settings.openaiPresets?.find(preset => preset.id === settings.activeOpenAiPresetId)
    || settings.openaiPresets?.[0];
  const openaiSettings = openaiPreset ? { ...settings, ...openaiPreset } : settings;
  if (!openaiSettings.apiKey.trim() || !openaiSettings.baseUrl.trim() || !openaiSettings.model.trim()) return null;

  // 「非自拍不使用參考圖」開關已從生圖設定頁刪除：參考圖啟用後始終參與生成
  const limit = maxReferenceImages(openaiSettings.model, isGoogleImageBaseUrl(openaiSettings.baseUrl));
  const sent: Array<{ id: string; dataUrl: string }> = [];
  for (const id of params.useReferenceImage ? cast.subjects : []) {
    const reference = settings.characterReferences?.[id];
    if (sent.length >= limit || !reference?.assetId || reference.enabled === false) continue;
    const raw = await getChatImageFromIndexedDB(reference.assetId);
    throwIfAborted(params.signal);
    if (raw) sent.push({ id, dataUrl: await normalizeReferenceImageForEdit(raw, reference.faceCrop) });
    throwIfAborted(params.signal);
  }
  const referenceImageDataUrls = sent.map(item => item.dataUrl);
  const prompt = buildPhotoPrompt({
    description,
    extraPrompt: openaiSettings.extraPrompt,
    referenceNames: sent.map(item => nameOf(item.id) || "發這張圖的角色"),
    withoutReference: cast.subjects.filter(id => !sent.some(item => item.id === id)).map(nameOf).filter(Boolean),
    features: cast.subjects.flatMap(id => {
      const text = settings.characterReferences?.[id]?.featurePrompt?.trim();
      return text ? [{ name: featureName(id), text }] : [];
    }),
    peopleInFrame: cast.kind === "named",
    shot: detectPhotoShot(params.castFrom ?? original, cast, params.characterId),
    style: params.plain ? "none" : PHONE_PHOTO_APPS.has(params.appId ?? "") ? "objects" : "people",
  });

  const send = openaiSettings.requestMode === "direct" ? generateImageDirect : generateImageViaServerOrProxy;
  const data = await send({ settings: openaiSettings, prompt, referenceImageDataUrls, signal: params.signal })
    .catch((error: unknown) => {
      // Google 原生的網址是固定的，404 就是模型名稱不對
      if (usesGoogleNativeImage(openaiSettings.baseUrl, openaiSettings.model, sent.length > 0) && /生圖 API 錯誤 404\b/.test(error instanceof Error ? error.message : String(error))) {
        throw new Error("找不到這個模型，到「影像生成 API」檢查模型名稱（404）");
      }
      throw sent.length > 0 ? explainReferenceFailure(error) : error;
    });

  throwIfAborted(params.signal);
  const mimeType = data.mimeType || "image/png";
  const blob = base64ToBlob(data.b64, mimeType);
  throwIfAborted(params.signal);
  const mediaRef = await storeMediaBlob(blob, mimeType, "image");
  throwIfAborted(params.signal);
  return {
    mediaRef,
    dataUrl: `data:${mimeType};base64,${data.b64}`,
    blob,
    mimeType,
    prompt,
    usedReferenceImage: sent.length > 0,
    revisedPrompt: data.revisedPrompt,
  };
}

export function generatedImageFilename(description: string, mimeType = "image/png"): string {
  const safe = description
    .replace(/\s+/g, "-")
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]+/g, "")
    .slice(0, 28) || "generated-image";
  return `${safe}.${imageExtension(mimeType)}`;
}

/** 重新生成時要不要給「使用參考圖」開關：發圖者有參考圖，或描述裡入鏡的人有 */
export function hasCharacterReferenceImage(characterId?: string, description?: string): boolean {
  if (!characterId) return false;
  const references = loadImageGenerationSettings().characterReferences;
  if (references?.[characterId]?.assetId) return true;
  if (!description?.trim()) return false;
  return resolveImageCast({ description, characterId, useReferenceImage: true }).cast.subjects.some(id => references?.[id]?.assetId);
}
