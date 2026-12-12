// lib/chat-plugin-types.ts
// 聊天外掛系統 · 契約層（apiVersion 1）
//
// 外掛 = 一段 ES Module 原始碼（方案 B：與宿主同環境直接執行，無沙箱），形如：
//
//   export default {
//     manifest: { id: "my-plugin", name: "我的外掛", apiVersion: 1 },
//     setup(ctx) {
//       const off = ctx.hooks.transform("llm.response", async (p) => { ...; return p; });
//       return () => off();   // 可選：返回額外清理函式
//     },
//   };
//
// 契約穩定性承諾：本檔案裡出現的 API 形狀即 apiVersion 1 的全部承諾面，
// 只加不改；破壞性變更必須升 apiVersion 並保留舊版本相容分發。
// 所有註冊型 API 一律返回 Disposable —— 宿主據此實現免重新整理啟停外掛。

import type { ChatMessage, ChatSession, ChatContact } from "./chat-storage";
import type { Character } from "./character-types";

/** 反註冊函式：撤銷對應的註冊動作 */
export type Disposable = () => void;

export const CHAT_PLUGIN_API_VERSION = 1;

// ── manifest ──────────────────────────────────────────────

export type ChatPluginSettingField = {
    key: string;
    label: string;
    type: "text" | "number" | "boolean" | "select";
    default?: string | number | boolean;
    /** type === "select" 時的選項 */
    options?: { value: string; label: string }[];
    description?: string;
};

export type ChatPluginManifest = {
    /** 2~64 位字母/數字/橫線/下劃線/點，全域性唯一 */
    id: string;
    name: string;
    /** 外掛面向的契約版本，當前宿主為 1；不相容時拒絕載入並明確報錯 */
    apiVersion: number;
    version?: string;
    author?: string;
    description?: string;
    /**
     * 誠信披露用途宣告（方案 B 下無技術強制力，管理頁展示給使用者）。
     * 約定值示例："chat.read" "chat.write" "ai" "network" "ui" "storage"
     */
    permissions?: string[];
    /** 聲明後宿主在管理頁自動渲染設定表單，外掛經 ctx.system.settings 讀取 */
    settings?: ChatPluginSettingField[];
};

export type ChatPluginModule = {
    manifest: ChatPluginManifest;
    /** 啟用時呼叫；返回的函式會在停用/解除安裝時執行（與各 Disposable 一併清理） */
    setup: (ctx: ChatPluginContext) => void | Disposable | Promise<void | Disposable>;
};

// ── 管線：transform（瀑布式，可修改）與 event（只讀廣播） ──

/**
 * 非同步 transform 點（handler 可為 async，按 priority 升序序列，前一個的返回值是後一個的輸入）：
 *   user.beforeSend   使用者訊息落庫前。payload.text 可改寫；cancelled=true 則取消傳送
 *   prompt.system     單聊/群聊系統提示片語裝時。payload.hint 追加/改寫擴充套件提示詞區
 *   llm.request       每次請求體發出前（含流式/工具通道）。可改 messages/model/temperature
 *   llm.response      模型原始回覆文本落地前（正則式改寫在這裡做）
 * 同步 transform 點（handler 必須同步返回，返回 Promise 會被忽略並記一次警告）：
 *   message.beforePersist  任何訊息寫入儲存前（使用者/角色/系統/群聊全路徑）
 */
export type ChatPluginTransformPoint =
    | "user.beforeSend"
    | "prompt.system"
    | "llm.request"
    | "llm.response"
    | "message.beforePersist";

export type UserBeforeSendPayload = {
    text: string;
    sessionId: string;
    isGroup: boolean;
    /** 置為 true 取消這次傳送 */
    cancelled: boolean;
};

export type PromptSystemPayload = {
    sessionId: string;
    isGroup: boolean;
    characterId?: string;
    /** 擴充套件提示詞區：初值為各外掛持久片段（ctx.prompts）聚合，可繼續追加/改寫 */
    hint: string;
};

export type LlmRequestPayload = {
    /** 即將傳送的完整 messages 陣列（OpenAI 形狀 {role, content}），可增刪改 */
    messages: { role: string; content: unknown;[k: string]: unknown }[];
    /** 請求用途：appId（"chat" 單聊等）；群聊等場景可結合 sessionId 自查 session.isGroup */
    purpose: string;
    sessionId?: string;
    /** 取樣引數改寫（留空則用使用者配置；僅在該次請求帶預設時生效） */
    temperature?: number;
    maxTokens?: number;
};

export type LlmResponsePayload = {
    /** 模型原始回覆文本（內建正則處理之前），可改寫 */
    text: string;
    sessionId?: string;
    purpose: string;
};

export type MessageBeforePersistPayload = {
    message: ChatMessage;
};

export type ChatPluginTransformPayloadMap = {
    "user.beforeSend": UserBeforeSendPayload;
    "prompt.system": PromptSystemPayload;
    "llm.request": LlmRequestPayload;
    "llm.response": LlmResponsePayload;
    "message.beforePersist": MessageBeforePersistPayload;
};

/**
 * 事件點（只讀廣播，handler 可為 async，異常不影響宿主與其他外掛）：
 *   app.ready          外掛全部載入完成（每次執行時構建後觸發一次）
 *   session.opened     進入聊天介面
 *   message.persisted  訊息已落庫（含使用者/角色/系統全路徑）
 *   message.updated    訊息被修改
 *   message.deleted    訊息被刪除
 *   llm.streamChunk    流式分片（高頻，勿做重活）
 *   plugins.changed    外掛列表/啟停狀態變化
 */
export type ChatPluginEventPoint =
    | "app.ready"
    | "session.opened"
    | "message.persisted"
    | "message.updated"
    | "message.deleted"
    | "llm.streamChunk"
    | "plugins.changed";

export type ChatPluginEventPayloadMap = {
    "app.ready": Record<string, never>;
    "session.opened": { sessionId: string; isGroup: boolean };
    "message.persisted": { message: ChatMessage };
    "message.updated": { id: string; patch: Partial<ChatMessage> };
    "message.deleted": { id: string; sessionId?: string };
    "llm.streamChunk": { chunk: string; sessionId?: string; purpose: string };
    "plugins.changed": Record<string, never>;
};

// ── UI 坑位 ────────────────────────────────────────────────

/**
 * DOM 坑位：宿主把一個 React 不管轄的裸 HTMLElement 交給外掛，外掛自由渲染。
 *   chat.header        聊天室標題欄下方（每會話一個）
 *   chat.inputToolbar  輸入欄"+"擴充套件面板內（外掛工具按鈕區）
 *   message.footer     每條文本訊息氣泡下方
 *   settings.section   外掛管理頁內該外掛的自定義設定區
 */
export type ChatPluginSlotName =
    | "chat.header"
    | "chat.inputToolbar"
    | "message.footer"
    | "settings.section";

export type ChatPluginSlotProps = {
    sessionId?: string;
    isGroup?: boolean;
    /** message.footer 坑位攜帶當前訊息 */
    message?: ChatMessage;
};

export type ChatPluginSlotMount = (
    el: HTMLElement,
    props: ChatPluginSlotProps,
) => Disposable | void;

/** 訊息長按/操作選單的外掛選單項 */
export type ChatPluginMessageAction = {
    id: string;
    label: string;
    /** 僅對滿足條件的訊息顯示（預設全部顯示） */
    filter?: (msg: ChatMessage) => boolean;
    onSelect: (msg: ChatMessage, helpers: {
        updateMessage: (patch: Partial<ChatMessage>) => void;
        toast: (text: string) => void;
    }) => void | Promise<void>;
};

/** 自定義訊息型別渲染器：訊息 mediaType === `plugin:<kind>` 時由該外掛渲染氣泡 */
export type ChatPluginMessageKindRenderer = (
    el: HTMLElement,
    msg: ChatMessage,
) => Disposable | void;

// ── 變數（跨外掛共享的世界狀態；外掛私有資料請用 ctx.system.storage） ──

export type ChatPluginVarScope = "session" | "character" | "global";

// ── ctx：注入給 setup 的完整宿主 API ─────────────────────────

export type ChatPluginContext = {
    meta: {
        id: string;
        name: string;
        version?: string;
        /** 宿主契約版本 */
        hostApiVersion: number;
    };

    hooks: {
        transform<P extends ChatPluginTransformPoint>(
            point: P,
            fn: (payload: ChatPluginTransformPayloadMap[P]) =>
                ChatPluginTransformPayloadMap[P] | Promise<ChatPluginTransformPayloadMap[P]> | void | Promise<void>,
            /** timeoutMs 覆蓋該 transform 的超時（預設 8000）；做 OCR/聯網等慢活時調大 */
            opts?: { priority?: number; timeoutMs?: number },
        ): Disposable;
        on<P extends ChatPluginEventPoint>(
            point: P,
            fn: (payload: ChatPluginEventPayloadMap[P]) => void | Promise<void>,
        ): Disposable;
    };

    data: {
        messages: {
            list(sessionId: string): ChatMessage[];
            push(input: { sessionId: string; role: "user" | "assistant" | "system"; content: string;[k: string]: unknown }): ChatMessage;
            update(id: string, patch: Partial<ChatMessage>): void;
            /**
             * 把訊息的二進位制媒體（圖片/語音/影片/檔案）解析成真實位元組。
             * 聊天裡的媒體存的是 mediastore:// 引用，無法直接使用；本方法統一解析。
             * 無媒體或解析失敗返回 null。category：image/audio/video/file。
             */
            resolveMedia(msg: ChatMessage): Promise<{
                dataURL: string;
                blob: Blob | null;
                mimeType: string;
                category: string;
            } | null>;
        };
        sessions: {
            list(): ChatSession[];
            get(id: string): ChatSession | null;
        };
        contacts: { list(): ChatContact[] };
        characters: {
            list(): Character[];
            get(id: string): Character | null;
        };
        /** 跨外掛共享變數池（好感度、心情這類"世界狀態"），按作用域隔離 */
        variables: {
            get(name: string, scope?: ChatPluginVarScope, targetId?: string): unknown;
            set(name: string, value: unknown, scope?: ChatPluginVarScope, targetId?: string): void;
            update(name: string, patch: Record<string, unknown>, scope?: ChatPluginVarScope, targetId?: string): Record<string, unknown>;
            unset(name: string, scope?: ChatPluginVarScope, targetId?: string): void;
        };
    };

    ai: {
        /**
         * 裸通道 LLM 呼叫：直連使用者配置的 API，不掛角色、不進聊天記錄、不寫記憶。
         * 走輔助 API 配置（若使用者配置了）否則主配置。
         */
        chat(opts: {
            prompt: string;
            system?: string;
            temperature?: number;
            maxTokens?: number;
        }): Promise<string>;
    };

    /** 持久提示詞片段：無需每次事件重設，聚合後注入 prompt.system 的 hint 初值 */
    prompts: {
        /** text 傳空串等於清除；sessionId 預設為全域性片段 */
        set(text: string, opts?: { sessionId?: string }): void;
        clear(opts?: { sessionId?: string }): void;
    };

    ui: {
        /**
         * 頂部輕提示。預設約 2.4s 自動消失。
         * 做"進行中/載入"指示時傳 { durationMs: 0 } 讓它常駐，用返回的 close() 手動關閉。
         */
        toast(text: string, opts?: { durationMs?: number }): { close: () => void };
        /** 認領一個 DOM 坑位 */
        slot(name: ChatPluginSlotName, mount: ChatPluginSlotMount): Disposable;
        /** 註冊訊息操作選單項 */
        messageAction(action: ChatPluginMessageAction): Disposable;
        /** 註冊自定義訊息型別渲染器（mediaType = `plugin:<kind>`） */
        messageKind(kind: string, renderer: ChatPluginMessageKindRenderer): Disposable;
        /** 注入全域性 CSS（停用時自動移除） */
        injectCSS(css: string): Disposable;
        /**
         * 開啟一個外掛完全掌控的浮層：宿主提供全屏遮罩 + 一塊居中的裸容器（預設卡片樣式，
         * 可自行覆蓋），外掛在裡面自由渲染任意介面。點遮罩空白處或調 api.close() 關閉；
         * 外掛被停用時自動關閉。mount 可返回清理函式。
         */
        openModal(mount: (el: HTMLElement, api: { close: () => void }) => Disposable | void): { close: () => void };
    };

    system: {
        /** 外掛私有 KV 儲存（按外掛 id 分桶，解除安裝時隨外掛清除） */
        storage: {
            get<T = unknown>(key: string): T | null;
            set(key: string, value: unknown): void;
            remove(key: string): void;
            keys(): string[];
        };
        /** 定時器：停用外掛時自動清除 */
        timers: {
            setTimeout(fn: () => void, ms: number): Disposable;
            setInterval(fn: () => void, ms: number): Disposable;
        };
        /** 外掛間通訊匯流排 */
        bus: {
            emit(topic: string, data?: unknown): void;
            on(topic: string, fn: (data: unknown) => void): Disposable;
        };
        /** 網路請求（顯式提供，便於將來統計與代理） */
        fetch: typeof fetch;
        /** manifest.settings 宣告的使用者設定 */
        settings: {
            get<T = unknown>(key: string): T | undefined;
            all(): Record<string, unknown>;
            /** 寫回自己的設定（如"拉取模型"後把選中的模型填進 model 欄位） */
            set(key: string, value: unknown): void;
            onChange(fn: (settings: Record<string, unknown>) => void): Disposable;
        };
        /** 帶外掛 id 字首的日誌（也進管理頁錯誤日誌的 info 級） */
        log(...args: unknown[]): void;
    };
};

// ── 安裝態 ────────────────────────────────────────────────

export type InstalledChatPlugin = {
    manifest: ChatPluginManifest;
    /** 外掛 ES Module 原始碼全文 */
    code: string;
    enabled: boolean;
    installedAt: string;
    updatedAt: string;
    /** manifest.settings 對應的使用者配置值 */
    settings: Record<string, unknown>;
};

export type ChatPluginErrorEntry = {
    pluginId: string;
    /** 出錯位置："setup" | transform/event 點名 | "slot:<name>" 等 */
    where: string;
    message: string;
    level: "error" | "info";
    at: string;
};
