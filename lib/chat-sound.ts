"use client";

// 聊天提示音：新訊息 / 傳送訊息 / 來電 / 致電 / 結束通話。
// 配置優先順序：私聊角色專屬（單獨會話 sounds，在私聊聊天資訊裡設定）
// ＞ 全域性聊天資訊（ChatAppSettings.globalChatSounds）。
// 音訊來源支援上傳檔案（IndexedDB 資產）或音訊 URL。

import { useEffect, useRef } from "react";
import {
    CHAT_MESSAGE_PUSHED_EVENT,
    findChatSessionById,
    getActiveChatSessionId,
    resolveChatSoundConfig,
    type ChatMessage,
    type ChatSession,
    type ChatSoundKind,
} from "./chat-storage";
import { getChatAudioFromIndexedDB } from "./chat-asset-storage";

/** 提示音解析用的會話上下文（帶 sounds 欄位即可） */
type SessionLike = Pick<ChatSession, "sounds"> | null | undefined;

// ── 音訊來源解析 ────────────────────────────────────────────────
// IndexedDB 資產每次讀取都要開庫，data URL 也可能較大：按資產 id 快取。

const dataUrlCache = new Map<string, string>();

async function resolveChatSoundSrc(kind: ChatSoundKind, session?: SessionLike): Promise<string | null> {
    const config = resolveChatSoundConfig(kind, session);
    if (!config.value) return null;
    if (config.sourceType === "url") return config.value;
    // 相容歷史資料 / 手寫配置：直接是 data: 或 http(s) 地址時原樣使用
    if (config.value.startsWith("data:") || /^https?:/i.test(config.value)) return config.value;
    const cached = dataUrlCache.get(config.value);
    if (cached) return cached;
    const dataUrl = await getChatAudioFromIndexedDB(config.value);
    if (!dataUrl) return null;
    dataUrlCache.set(config.value, dataUrl);
    return dataUrl;
}

/** 設定頁“試聽”：不檢查開關，只要配置了音訊來源就播放（傳會話時試聽角色專屬音訊）。 */
export async function previewChatSound(kind: ChatSoundKind, session?: SessionLike): Promise<void> {
    const src = await resolveChatSoundSrc(kind, session);
    if (!src) return;
    const audio = new Audio(src);
    audio.play().catch(() => { /* 自動播放被攔截時靜默 */ });
}

/** 播放一次提示音（開啟且配置了來源才會響；傳會話時優先用該角色專屬配置）。 */
export async function playChatSoundOnce(kind: ChatSoundKind, session?: SessionLike): Promise<void> {
    const config = resolveChatSoundConfig(kind, session);
    if (!config.enabled || !config.value) return;
    const src = await resolveChatSoundSrc(kind, session);
    if (!src) return;
    const audio = new Audio(src);
    audio.play().catch(() => { /* 自動播放被攔截時靜默 */ });
}

// ── 迴圈鈴聲（來電等待 / 致電等待）───────────────────────────────
// 同一時間只保留一個迴圈：來電橫幅與通話屏切換時後啟動的會頂掉先前的；
// 停止函式帶令牌，只停自己啟動的那個迴圈，不會誤停後來者。

type ActiveSoundLoop = { audio: HTMLAudioElement; token: object };
let activeSoundLoop: ActiveSoundLoop | null = null;
let soundLoopSeq = 0;

function stopActiveSoundLoop(): void {
    if (!activeSoundLoop) return;
    activeSoundLoop.audio.pause();
    activeSoundLoop = null;
}

/** 迴圈播放某提示音（如鈴聲），返回停止函式；傳會話時優先用該角色專屬配置。 */
export function startChatSoundLoop(kind: ChatSoundKind, session?: SessionLike): () => void {
    const config = resolveChatSoundConfig(kind, session);
    if (!config.enabled || !config.value) return () => {};
    let cancelled = false;
    const token = {};
    const mySeq = ++soundLoopSeq;
    void resolveChatSoundSrc(kind, session).then(src => {
        if (cancelled || !src) return;
        // 非同步解析亂序完成時，只認最新啟動的那個迴圈
        if (mySeq !== soundLoopSeq) return;
        stopActiveSoundLoop();
        const audio = new Audio(src);
        audio.loop = true;
        activeSoundLoop = { audio, token };
        audio.play().catch(() => { /* 自動播放被攔截時靜默 */ });
    });
    return () => {
        cancelled = true;
        if (activeSoundLoop?.token === token) stopActiveSoundLoop();
    };
}

// ── 通話屏聲音 Hook（來電鈴聲 / 致電等待音 / 結束通話音）──────────────

/**
 * 通話屏（語音/影片/群聊）統一接入：
 * - CONNECTING 且對方發起 → 迴圈來電鈴聲；自己發起 → 迴圈致電等待音；
 * - callState 變為 ENDED 時立即播結束通話音；未經 ENDED 直接退出（拒絕、返回、切會話）在解除安裝時補播。
 * 傳入 session 時優先用該會話（角色專屬）的音效配置。
 */
export function useCallScreenSounds(opts: { initiator: "user" | "character"; callState: string; session?: SessionLike }): void {
    const hangupPlayedRef = useRef(false);
    // React 嚴格模式（dev）會在掛載瞬間做一次假解除安裝：300ms 內的解除安裝不當作真實退出
    const realMountRef = useRef(false);
    // 會話物件在通話期間可能被換引用（訊息預覽重新整理等）：用 ref 讀最新配置，
    // 不進 effect 依賴，避免鈴聲因依賴變化被重啟
    const sessionRef = useRef(opts.session);
    sessionRef.current = opts.session;

    useEffect(() => {
        if (opts.callState !== "CONNECTING") return;
        return startChatSoundLoop(opts.initiator === "character" ? "incomingCall" : "outgoingCall", sessionRef.current);
    }, [opts.callState, opts.initiator]);

    useEffect(() => {
        if (opts.callState === "ENDED" && !hangupPlayedRef.current) {
            hangupPlayedRef.current = true;
            void playChatSoundOnce("hangup", sessionRef.current);
        }
    }, [opts.callState]);

    useEffect(() => {
        const timer = setTimeout(() => { realMountRef.current = true; }, 300);
        return () => {
            clearTimeout(timer);
            if (realMountRef.current && !hangupPlayedRef.current) {
                hangupPlayedRef.current = true;
                void playChatSoundOnce("hangup", sessionRef.current);
            }
        };
    }, []);
}

// ── 新訊息 / 傳送訊息音效監聽 ────────────────────────────────────

// 通話系統訊息（“[我向XX發起了語音通話]”“[我結束通話了語音通話]”等）：
// 來電由鈴聲負責，不當作普通新訊息再響一聲。
const CALL_SYS_MSG_RE = /\[我(?:向.+?)?(?:發起了|发起了|結束通話了|挂断了|掛斷了|拒絕了|拒绝了|取消了)群?(?:語音|语音|視訊|视频|影片)通話/;

// 不應觸發新訊息音效的 assistant 訊息：工具內部流轉、來電邀請卡片、
// 系統指令、群管理通知等（與未讀計數的過濾口徑保持一致）。
const SILENT_ASSISTANT_MEDIA_TYPES = new Set([
    "tool_call",
    "tool_result",
    "tool_notice",
    "memory_write_request",
    "voice_call",
    "video_call",
    "system_instruction",
    "group_admin_notice",
]);

// 有獨立上下文的訊息來源不在聊天 App 裡，不播聊天提示音
const SILENT_ORIGINS = new Set(["reading_discuss", "story_floating_phone"]);

// 桌面小窗聊天正開啟的會話：開啟“即時聊天不通知”時同樣視為正在即時聊天
let miniChatSoundSessionId: string | null = null;

/** 由桌面殼維護：小窗聊天當前開啟的會話（關閉小窗時傳 null）。 */
export function setMiniChatSoundSessionId(sessionId: string | null): void {
    miniChatSoundSessionId = sessionId;
}

function isSessionBeingWatched(sessionId: string): boolean {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return false;
    return getActiveChatSessionId() === sessionId || miniChatSoundSessionId === sessionId;
}

// “多條訊息只通知1次”：同一角色在這個時間視窗內連續多條訊息只響一次。
const BURST_NOTIFY_WINDOW_MS = 10_000;
const burstLastSoundAt = new Map<string, number>();

function getBurstKey(msg: ChatMessage): string {
    // 群聊按角色去重；單聊角色訊息沒有 senderCharacterId 時按會話去重
    return msg.senderCharacterId || msg.sessionId;
}

function shouldPlayNewMessageSound(msg: ChatMessage, muteActiveChat: boolean, notifyOnce: boolean): boolean {
    if (SILENT_ASSISTANT_MEDIA_TYPES.has(msg.mediaType || "")) return false;
    if (msg.origin && SILENT_ORIGINS.has(msg.origin)) return false;
    if (CALL_SYS_MSG_RE.test(msg.content)) return false;
    // 純面板馱載氣泡（無文字無媒體）不算一條“新訊息”
    if (!msg.content.trim() && !msg.mediaType) return false;
    // 即時聊天不通知：正開啟該聊天（主聊天室或桌面小窗）且頁面可見時靜音
    if (muteActiveChat && isSessionBeingWatched(msg.sessionId)) return false;
    if (notifyOnce) {
        const key = getBurstKey(msg);
        const last = burstLastSoundAt.get(key) ?? 0;
        if (Date.now() - last < BURST_NOTIFY_WINDOW_MS) return false;
    }
    return true;
}

function markBurstPlayed(msg: ChatMessage): void {
    burstLastSoundAt.set(getBurstKey(msg), Date.now());
}

/**
 * 安裝全域性訊息提示音監聽（新訊息音效 + 傳送訊息音效）。
 * 每條訊息按其所屬會話解析配置：角色專屬（私聊聊天資訊）優先於全域性聊天資訊。
 * 掛在常駐的殼元件上一次即可，返回解除安裝函式。
 */
export function installChatSoundListener(): () => void {
    if (typeof window === "undefined") return () => {};

    const onPushed = (e: Event) => {
        const detail = (e as CustomEvent<{ message?: ChatMessage }>).detail;
        const msg = detail?.message;
        if (!msg) return; // 匯入等不帶訊息體的事件不響

        if (msg.role === "user") {
            // 傳送訊息音效：使用者訊息落庫時播放；通話屏寫入的系統訊息除外
            if (msg.origin && SILENT_ORIGINS.has(msg.origin)) return;
            if (CALL_SYS_MSG_RE.test(msg.content)) return;
            void playChatSoundOnce("sendMessage", findChatSessionById(msg.sessionId));
            return;
        }

        if (msg.role === "assistant") {
            const session = findChatSessionById(msg.sessionId);
            const config = resolveChatSoundConfig("newMessage", session);
            if (!config.enabled || !config.value) return;
            if (!shouldPlayNewMessageSound(msg, config.muteActiveChat === true, config.notifyOncePerBurst === true)) return;
            markBurstPlayed(msg);
            void playChatSoundOnce("newMessage", session);
        }
    };

    window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, onPushed);
    return () => window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, onPushed);
}
