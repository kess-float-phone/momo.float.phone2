// lib/stt-cloud.ts — 雲端語音識別（按住說話）
//
// 非 iOS 裝置的通話不再依賴瀏覽器 Web Speech API（國內安卓基本不可用，且持續
// 開麥會把整頁音訊會話釘在通話模式）。改為微信式按住說話：按住用 MediaRecorder
// 錄一段音，鬆手後發給 OpenAI 相容的 /audio/transcriptions 轉文字。麥克風只在
// 按住的幾秒內開啟，鬆手立刻釋放，不再有音訊會話殘留問題。
// iOS 保持原有 Web Speech 擴音方案（見 tts-service.ts 的會話說明）。

import { loadBindingConfig, loadVoiceConfigs, resolveBinding } from "./settings-storage";
import type { VoiceApiConfig } from "./settings-types";

export type CloudSttConfig = {
    baseUrl: string;
    apiKey: string;
    model: string;
};

const DEFAULT_STT_MODEL = "whisper-1";
const TRANSCRIBE_TIMEOUT_MS = 60_000;
// 錄音兜底上限：忘記鬆手/指標事件丟失時自動停，避免無限佔用麥克風
const MAX_RECORDING_MS = 60_000;

function toCloudSttConfig(config: VoiceApiConfig | undefined | null): CloudSttConfig | null {
    if (!config || config.provider !== "OpenAI") return null;
    if (!config.apiKey?.trim()) return null;
    if (config.enableSTT === false) return null;
    return {
        baseUrl: (config.baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, ""),
        apiKey: config.apiKey.trim(),
        model: config.sttModel?.trim() || DEFAULT_STT_MODEL,
    };
}

/**
 * 解析可用的雲端識別配置：優先角色繫結的語音配置（須為 OpenAI 相容且啟用 STT），
 * 否則取第一個滿足條件的語音配置。沒有則返回 null（通話回落到舊輸入方式）。
 */
export function resolveCloudSttConfig(characterId?: string): CloudSttConfig | null {
    const configs = loadVoiceConfigs();
    if (characterId) {
        const bindings = loadBindingConfig();
        const slot = resolveBinding(bindings, characterId, "chat");
        const bound = configs.find(c => c.id === slot.voiceConfigId);
        const fromBound = toCloudSttConfig(bound);
        if (fromBound) return fromBound;
    }
    for (const config of configs) {
        const cloud = toCloudSttConfig(config);
        if (cloud) return cloud;
    }
    return null;
}

export function isCallRecordingSupported(): boolean {
    return typeof navigator !== "undefined"
        && !!navigator.mediaDevices?.getUserMedia
        && typeof MediaRecorder !== "undefined";
}

export type ActiveCallRecording = {
    /** 鬆手：停止錄音並返回音訊（沒錄到內容返回 null）。 */
    stop: () => Promise<Blob | null>;
    /** 取消：丟棄已錄內容，立即釋放麥克風。 */
    cancel: () => void;
};

/** 按下開始錄音。resolve 時麥克風已經在錄；許可權被拒等失敗會 reject。 */
export async function startCallRecording(): Promise<ActiveCallRecording> {
    if (!isCallRecordingSupported()) throw new Error("當前環境不支援錄音");

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
        throw new Error("麥克風許可權被拒絕或不可用");
    });

    // 優先 opus：體積小、轉寫介面普遍支援
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]
        .find(m => { try { return MediaRecorder.isTypeSupported(m); } catch { return false; } });
    const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 })
        : new MediaRecorder(stream);

    const chunks: Blob[] = [];
    let finished = false;
    let cancelled = false;
    let resolveStop: ((blob: Blob | null) => void) | null = null;

    const releaseMic = () => {
        try { stream.getTracks().forEach(track => track.stop()); } catch { /* ignore */ }
    };

    recorder.ondataavailable = event => {
        if (event.data && event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(maxTimer);
        releaseMic();
        if (cancelled) { resolveStop?.(null); return; }
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        resolveStop?.(blob.size > 0 ? blob : null);
    };
    recorder.onerror = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(maxTimer);
        releaseMic();
        resolveStop?.(null);
    };

    const maxTimer = window.setTimeout(() => {
        try { recorder.stop(); } catch { /* ignore */ }
    }, MAX_RECORDING_MS);

    recorder.start();

    return {
        stop: () => new Promise<Blob | null>(resolve => {
            resolveStop = resolve;
            if (finished) { resolve(null); return; }
            try { recorder.stop(); } catch { recorder.onstop?.(new Event("stop") as never); }
        }),
        cancel: () => {
            cancelled = true;
            if (finished) return;
            try { recorder.stop(); } catch {
                finished = true;
                window.clearTimeout(maxTimer);
                releaseMic();
            }
        },
    };
}

/** 調 OpenAI 相容 /audio/transcriptions 把錄音轉文字。 */
export async function transcribeAudioBlob(blob: Blob, config: CloudSttConfig): Promise<string> {
    const type = (blob.type || "").toLowerCase();
    const ext = type.includes("mp4") ? "mp4"
        : type.includes("ogg") ? "ogg"
        : type.includes("wav") ? "wav"
        : "webm";
    const form = new FormData();
    form.set("model", config.model);
    form.set("file", blob, `speech.${ext}`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);
    try {
        const res = await fetch(`${config.baseUrl}/audio/transcriptions`, {
            method: "POST",
            headers: { Authorization: `Bearer ${config.apiKey}` },
            body: form,
            signal: controller.signal,
        });
        if (!res.ok) {
            const text = await res.text().catch(() => "");
            throw new Error(`語音識別 API 錯誤 ${res.status}: ${text.slice(0, 200)}`);
        }
        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("json")) {
            const data = await res.json() as { text?: unknown };
            return typeof data.text === "string" ? data.text.trim() : "";
        }
        // response_format=text 風格的中轉直接回純文本
        return (await res.text()).trim();
    } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") {
            throw new Error(`語音識別超時（超過 ${Math.round(TRANSCRIBE_TIMEOUT_MS / 1000)} 秒無響應）`);
        }
        throw e;
    } finally {
        clearTimeout(timer);
    }
}
