// lib/mixology/connectors.ts
// 獨家特調 · 聯結器：讓沙盒裡的機括介面能"借宿主的手"調外部介面。
//
// 沙盒是斷網的（見 mechanism-runtime / mechanism-panel），而且必須一直斷——
// 材料能在大廳分享，給它出網能力等於讓任何一件機括都能把金鑰和聊天記錄帶走。
// 這裡的做法是把地址和金鑰交給玩家而不是材料：玩家在酒櫃裡配好一個聯結器
// （名字 + 地址 + 請求頭 + 請求體模板），材料只宣告"我要用叫 tts 的聯結器"，
// 介面調 mix.call("tts", { text }) 時由宿主套上玩家的配置真正發請求，再把響應遞回去。
// 材料自始至終碰不到金鑰，資料也只會發往玩家自己填的地址。
//
// 模板替換 / 請求組裝是純函式，可脫離瀏覽器單測。

import type { MixConnector, MixConnectorResponse } from "./types";

/** 一次呼叫的引數：只收扁平的字串/數字/布林，別的形狀一律拒絕 */
export type MixConnectorParams = Record<string, string | number | boolean>;

/** 單次請求的上限，防止介面寫出迴圈把玩家的額度燒光 */
export const MIX_CONNECTOR_TIMEOUT_MS = 60_000;
export const MIX_CONNECTOR_MAX_PARAMS_CHARS = 20_000;
export const MIX_CONNECTOR_MAX_RESPONSE_BYTES = 24 * 1024 * 1024;
/** 每件機括每分鐘最多調多少次 */
export const MIX_CONNECTOR_RATE_PER_MINUTE = 30;
/** 預設裡金鑰位置的佔位文案：還留著它就說明使用者沒填金鑰 */
export const MIX_CONNECTOR_KEY_PLACEHOLDER = "你的金鑰";

// ── 預設 ──────────────────────────────────────────────

export type MixConnectorPreset = {
    id: string;
    label: string;
    /** 一句話說明這個預設接的是什麼、引數怎麼傳 */
    note: string;
    build: () => Pick<MixConnector, "name" | "url" | "method" | "headers" | "body" | "response" | "note">;
};

const MINIMAX_TTS_BODY = [
    "{",
    '  "model": "{{model|speech-02-turbo}}",',
    '  "text": "{{text}}",',
    '  "stream": false,',
    '  "voice_setting": { "voice_id": "{{voice_id|male-qn-qingse}}", "speed": {{speed|1}}, "vol": 1, "pitch": 0 },',
    '  "audio_setting": { "sample_rate": 44100, "bitrate": 256000, "format": "mp3", "channel": 1 }',
    "}",
].join("\n");

const MINIMAX_NOTE = "MiniMax 語音合成（t2a_v2）。參數：text 必填，voice_id / speed / model 選填。回應 JSON 的 data.audio 是十六進位制編碼的 mp3，介面裡解開再播（官方「朗讀」機括就是這麼做的）。";

function minimaxPreset(id: string, label: string, base: string): MixConnectorPreset {
    return {
        id,
        label,
        note: MINIMAX_NOTE,
        build: () => ({
            name: "tts",
            note: `${label}：把 Authorization 裡的「你的金鑰」換成 MiniMax API Key`,
            url: `${base}/t2a_v2`,
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${MIX_CONNECTOR_KEY_PLACEHOLDER}`,
            },
            body: MINIMAX_TTS_BODY,
            response: "json",
        }),
    };
}

export const MIX_CONNECTOR_PRESETS: MixConnectorPreset[] = [
    minimaxPreset("minimax-cn", "MiniMax 語音（國內版）", "https://api.minimaxi.com/v1"),
    minimaxPreset("minimax-global", "MiniMax 語音（海外版）", "https://api.minimax.io/v1"),
];

// ── 模板替換 ────────────────────────────────────────────

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_一-龥.-]+)\s*(?:\|((?:[^{}]|\{(?!\{)|\}(?!\}))*?))?\s*\}\}/g;

/** 模板整體像 JSON 時，替進字串位置的值要按 JSON 規則轉義，否則一個引號就把請求體弄壞 */
function looksLikeJson(template: string): boolean {
    const t = template.trim();
    return (t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"));
}

/**
 * 把 {{引數名}} / {{引數名|預設值}} 換成呼叫引數。沒傳又沒預設值的換成空串。
 * jsonMode 下字串值按 JSON 字串內容轉義（不帶外層引號，模板裡的引號是作者寫的）；
 * 數字與布林原樣放，方便寫在引號外面。
 */
export function renderMixConnectorTemplate(template: string, params: MixConnectorParams, jsonMode: boolean, encode?: (value: string) => string): string {
    return template.replace(PLACEHOLDER_RE, (_all, key: string, fallback: string | undefined) => {
        const raw = Object.prototype.hasOwnProperty.call(params, key) ? params[key] : undefined;
        if (raw === undefined || raw === null) return fallback ?? "";
        const value = typeof raw === "string" && jsonMode ? JSON.stringify(raw).slice(1, -1) : String(raw);
        return encode ? encode(value) : value;
    });
}

/**
 * 地址裡「?」之後的佔位按查詢參數編碼，否則值裡的 & + # 換行會把地址切壞；
 * 「?」之前的（主機、路徑）照原樣放，參數本身可能就帶斜線。
 */
function renderUrlTemplate(template: string, params: MixConnectorParams): string {
    const query = template.replace(PLACEHOLDER_RE, (all) => "x".repeat(all.length)).indexOf("?");
    if (query < 0) return renderMixConnectorTemplate(template, params, false);
    return renderMixConnectorTemplate(template.slice(0, query), params, false)
        + renderMixConnectorTemplate(template.slice(query), params, false, (value) => encodeURIComponent(value.replace(/\p{Surrogate}/gu, "\uFFFD")));
}

const SECRET_QUERY_RE = /([?&#][^=&#?]*(?:key|token|secret|auth|sig|passw|pwd)[^=&#?]*=)([^&#]*)/gi;

/** 地址裡像金鑰的部分打碼（給畫面與工具結果用）；單純的佔位（沒帶預設值）不是金鑰，原樣留著 */
export function maskMixUrlSecrets(url: string): string {
    return url
        .replace(/(\/\/)[^/?#@]+@/, "$1•••@")
        .replace(SECRET_QUERY_RE, (all, head: string, value: string) => {
            if (!value || /^\{\{[^|{}]*\}\}$/.test(value)) return all;
            return `${head}${value.includes(MIX_CONNECTOR_KEY_PLACEHOLDER) ? "（金鑰還是佔位）" : "•••"}`;
        });
}

export type MixConnectorRequest = { url: string; init: { method: "POST" | "GET"; headers: Record<string, string>; body?: string } };

/** 組裝一次請求（純函式）：地址、請求頭、請求體都過一遍模板 */
export function buildMixConnectorRequest(connector: MixConnector, params: MixConnectorParams): MixConnectorRequest {
    const url = renderUrlTemplate(connector.url, params);
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(connector.headers ?? {})) {
        const name = key.trim();
        if (!name) continue;
        headers[name] = renderMixConnectorTemplate(value, params, false);
    }
    const init: MixConnectorRequest["init"] = { method: connector.method === "GET" ? "GET" : "POST", headers };
    if (init.method === "POST") {
        init.body = renderMixConnectorTemplate(connector.body ?? "", params, looksLikeJson(connector.body ?? ""));
    }
    return { url, init };
}

/** 請求頭文本框 ↔ 物件：一行一條「名字: 值」 */
export function parseMixConnectorHeaders(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of text.split(/\r?\n/)) {
        const idx = line.indexOf(":");
        if (idx <= 0) continue;
        const key = line.slice(0, idx).trim();
        const value = line.slice(idx + 1).trim();
        if (key) out[key] = value;
    }
    return out;
}

/** 第幾行寫了東西卻拆不出「名字: 值」（儲存時會整行消失）；都沒問題回 0 */
export function findBadMixConnectorHeaderLine(text: string): number {
    return text.split(/\r?\n/).findIndex((line) => line.trim() && !(line.indexOf(":") > 0 && line.slice(0, line.indexOf(":")).trim())) + 1;
}

export function formatMixConnectorHeaders(headers: Record<string, string> | undefined): string {
    return Object.entries(headers ?? {}).map(([key, value]) => `${key}: ${value}`).join("\n");
}

// ── 引數把關 ────────────────────────────────────────────

/** 沙盒遞上來的引數：只認扁平物件、值只認字串/數字/布林，總量有上限 */
export function normalizeMixConnectorParams(value: unknown): { params: MixConnectorParams } | { err: string } {
    if (value === undefined || value === null) return { params: {} };
    if (!value || typeof value !== "object" || Array.isArray(value)) return { err: "參數必須是一個物件，如 { text: \"…\" }。" };
    const out: MixConnectorParams = {};
    let chars = 0;
    for (const [rawKey, raw] of Object.entries(value as Record<string, unknown>)) {
        const key = rawKey.trim();
        if (!key) continue;
        if (typeof raw === "string") { out[key] = raw; chars += raw.length; }
        else if (typeof raw === "number" && Number.isFinite(raw)) out[key] = raw;
        else if (typeof raw === "boolean") out[key] = raw;
        else return { err: `參數 ${key} 只能是字串、數字或布林。` };
        if (chars > MIX_CONNECTOR_MAX_PARAMS_CHARS) return { err: `參數總長超過 ${MIX_CONNECTOR_MAX_PARAMS_CHARS} 字。` };
    }
    return { params: out };
}

// ── 限流 ────────────────────────────────────────────────

const callLog = new Map<string, number[]>();

/** 每件機括一分鐘內的呼叫次數：超了就拒，介面寫出迴圈也燒不掉玩家的額度 */
export function takeMixConnectorQuota(materialId: string, now = Date.now()): boolean {
    const window = now - 60_000;
    const list = (callLog.get(materialId) ?? []).filter((t) => t > window);
    if (list.length >= MIX_CONNECTOR_RATE_PER_MINUTE) { callLog.set(materialId, list); return false; }
    list.push(now);
    callLog.set(materialId, list);
    return true;
}

// ── 真正發請求 ───────────────────────────────────────────

export type MixConnectorResult =
    | { ok: true; status: number; data: unknown }
    | { ok: false; error: string; status?: number };

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("回應讀取失敗"));
        reader.readAsDataURL(blob);
    });
}

async function readResponse(response: Response, mode: MixConnectorResponse): Promise<unknown> {
    const length = Number(response.headers.get("content-length") || 0);
    if (length > MIX_CONNECTOR_MAX_RESPONSE_BYTES) throw new Error("回應太大，超過 24MB。");
    if (mode === "blob") {
        const blob = await response.blob();
        if (blob.size > MIX_CONNECTOR_MAX_RESPONSE_BYTES) throw new Error("回應太大，超過 24MB。");
        return blobToDataUrl(blob);
    }
    const text = await response.text();
    // 上限按位元組算；一個字最多佔三個位元組，明顯不超過的就不用另外量
    if (text.length * 3 > MIX_CONNECTOR_MAX_RESPONSE_BYTES && new Blob([text]).size > MIX_CONNECTOR_MAX_RESPONSE_BYTES) {
        throw new Error("回應太大，超過 24MB。");
    }
    if (mode === "text") return text;
    try {
        return JSON.parse(text);
    } catch {
        // 介面在出錯時常常回一段純文本：別因為解析失敗把狀態碼也吞掉
        return text;
    }
}

/**
 * 代調一次。網路層面的失敗（連不上、超時、CORS 拒絕）回 ok:false；
 * 介面回了非 2xx 也照樣把狀態碼和響應體交回去，讓介面自己解釋錯誤。
 */
export async function runMixConnector(connector: MixConnector, params: MixConnectorParams): Promise<MixConnectorResult> {
    let request: MixConnectorRequest;
    try {
        request = buildMixConnectorRequest(connector, params);
        new URL(request.url);
    } catch {
        return { ok: false, error: "聯結器地址不合法。" };
    }
    if (!/^https?:$/.test(new URL(request.url).protocol)) return { ok: false, error: "聯結器地址必須是 http(s)。" };
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), MIX_CONNECTOR_TIMEOUT_MS);
    try {
        const response = await fetch(request.url, { ...request.init, signal: controller.signal });
        const data = await readResponse(response, connector.response);
        return { ok: true, status: response.status, data };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (controller.signal.aborted) return { ok: false, error: "請求超時（60 秒）。" };
        if (/failed to fetch|networkerror|load failed/i.test(message)) {
            return { ok: false, error: "請求發不出去：網路不通，或介面不允許瀏覽器跨網域存取（CORS）。" };
        }
        return { ok: false, error: message };
    } finally {
        window.clearTimeout(timer);
    }
}
