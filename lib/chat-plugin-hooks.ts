// lib/chat-plugin-hooks.ts
// 聊天外掛系統 · hook 匯流排：transform（瀑布式改寫）與 event（只讀廣播）。
// 鐵律：任何外掛的任何異常都不得打斷宿主流程 —— 每次呼叫獨立 try/catch、
// 非同步 transform 帶超時、錯誤歸因到外掛並計數，連續失敗自動停用。

import type {
    ChatPluginEventPayloadMap,
    ChatPluginEventPoint,
    ChatPluginTransformPayloadMap,
    ChatPluginTransformPoint,
    Disposable,
} from "./chat-plugin-types";
import { recordChatPluginLog, setChatPluginEnabled } from "./chat-plugin-storage";

const TRANSFORM_TIMEOUT_MS = 8000;
/** 連續失敗達到該次數自動停用外掛（成功一次即清零） */
const AUTO_DISABLE_THRESHOLD = 5;

type AnyFn = (payload: unknown) => unknown;

type HookHandler = {
    pluginId: string;
    fn: AnyFn;
    priority: number;
    seq: number;
    /** transform 專用：覆蓋預設超時 */
    timeoutMs?: number;
};

class ChatPluginHookBus {
    private transforms = new Map<string, HookHandler[]>();
    private events = new Map<string, HookHandler[]>();
    private failureCounts = new Map<string, number>();
    private seq = 0;
    /** 執行時注入：自動停用時同步反註冊該外掛（避免迴圈依賴） */
    onAutoDisable: ((pluginId: string) => void) | null = null;

    private add(map: Map<string, HookHandler[]>, point: string, handler: HookHandler): Disposable {
        const list = map.get(point) ?? [];
        list.push(handler);
        list.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
        map.set(point, list);
        return () => {
            const cur = map.get(point);
            if (!cur) return;
            const idx = cur.indexOf(handler);
            if (idx >= 0) cur.splice(idx, 1);
        };
    }

    registerTransform(pluginId: string, point: ChatPluginTransformPoint, fn: AnyFn, priority = 100, timeoutMs?: number): Disposable {
        return this.add(this.transforms, point, { pluginId, fn, priority, seq: ++this.seq, timeoutMs });
    }

    registerEvent(pluginId: string, point: ChatPluginEventPoint, fn: AnyFn, priority = 100): Disposable {
        return this.add(this.events, point, { pluginId, fn, priority, seq: ++this.seq });
    }

    /** 反註冊某外掛的全部 hook（停用/解除安裝時由執行時呼叫） */
    removePlugin(pluginId: string): void {
        for (const map of [this.transforms, this.events]) {
            for (const [point, list] of map) {
                map.set(point, list.filter(h => h.pluginId !== pluginId));
            }
        }
        this.failureCounts.delete(pluginId);
    }

    hasHandlers(point: ChatPluginTransformPoint | ChatPluginEventPoint): boolean {
        return (this.transforms.get(point)?.length ?? 0) > 0
            || (this.events.get(point)?.length ?? 0) > 0;
    }

    private reportFailure(pluginId: string, where: string, error: unknown): void {
        const message = error instanceof Error ? error.message : String(error);
        recordChatPluginLog({ pluginId, where, message, level: "error" });
        const count = (this.failureCounts.get(pluginId) ?? 0) + 1;
        this.failureCounts.set(pluginId, count);
        if (count >= AUTO_DISABLE_THRESHOLD) {
            this.failureCounts.delete(pluginId);
            recordChatPluginLog({
                pluginId,
                where: "runtime",
                message: `連續失敗 ${AUTO_DISABLE_THRESHOLD} 次，已自動停用該外掛（可在外掛管理頁重新啟用）`,
                level: "error",
            });
            setChatPluginEnabled(pluginId, false);
            this.onAutoDisable?.(pluginId);
        }
    }

    private reportSuccess(pluginId: string): void {
        this.failureCounts.delete(pluginId);
    }

    /**
     * 非同步 transform：按 priority 序列，handler 返回新 payload（或原地修改後返回 undefined）。
     * 單個 handler 超時/異常 → 跳過該外掛，payload 保持上一步結果。
     */
    async runTransform<P extends ChatPluginTransformPoint>(
        point: P,
        payload: ChatPluginTransformPayloadMap[P],
    ): Promise<ChatPluginTransformPayloadMap[P]> {
        const list = this.transforms.get(point);
        if (!list || list.length === 0) return payload;
        let current = payload;
        for (const handler of [...list]) {
            try {
                const timeout = handler.timeoutMs && handler.timeoutMs > 0 ? handler.timeoutMs : TRANSFORM_TIMEOUT_MS;
                const result = await withTimeout(
                    Promise.resolve(handler.fn(current)),
                    timeout,
                    `${point} 處理超時（${Math.round(timeout / 1000)}s）`,
                );
                if (result !== undefined && result !== null) {
                    current = result as ChatPluginTransformPayloadMap[P];
                }
                this.reportSuccess(handler.pluginId);
            } catch (e) {
                this.reportFailure(handler.pluginId, point, e);
            }
        }
        return current;
    }

    /**
     * 同步 transform（message.beforePersist 用）：handler 必須同步返回；
     * 返回 Promise 視為無效並記警告（宿主同步路徑等不了）。
     */
    runTransformSync<P extends ChatPluginTransformPoint>(
        point: P,
        payload: ChatPluginTransformPayloadMap[P],
    ): ChatPluginTransformPayloadMap[P] {
        const list = this.transforms.get(point);
        if (!list || list.length === 0) return payload;
        let current = payload;
        for (const handler of [...list]) {
            try {
                const result = handler.fn(current);
                if (result instanceof Promise) {
                    result.catch(() => { /* 吞掉，避免 unhandled rejection */ });
                    recordChatPluginLog({
                        pluginId: handler.pluginId,
                        where: point,
                        message: `${point} 是同步 transform 點，async handler 的返回值被忽略`,
                        level: "info",
                    });
                    continue;
                }
                if (result !== undefined && result !== null) {
                    current = result as ChatPluginTransformPayloadMap[P];
                }
                this.reportSuccess(handler.pluginId);
            } catch (e) {
                this.reportFailure(handler.pluginId, point, e);
            }
        }
        return current;
    }

    /** 事件廣播：fire-and-forget，async handler 的 rejection 也會被歸因記錄 */
    emitEvent<P extends ChatPluginEventPoint>(point: P, payload: ChatPluginEventPayloadMap[P]): void {
        const list = this.events.get(point);
        if (!list || list.length === 0) return;
        for (const handler of [...list]) {
            try {
                const result = handler.fn(payload);
                if (result instanceof Promise) {
                    result.catch(e => this.reportFailure(handler.pluginId, point, e));
                }
            } catch (e) {
                this.reportFailure(handler.pluginId, point, e);
            }
        }
    }
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(message)), ms);
        promise.then(
            v => { clearTimeout(timer); resolve(v); },
            e => { clearTimeout(timer); reject(e); },
        );
    });
}

// 單例存到 globalThis：見 chat-plugin-runtime.ts 同款說明。hook 匯流排若各 chunk
// 各存一份，會導致 ctx.hooks 註冊進 A 例項、管線 transform 讀 B 例項（攔截靜默失效）。
const HOOK_BUS_KEY = "__aiPhoneChatPluginHookBus";
export function getChatPluginHookBus(): ChatPluginHookBus {
    const g = globalThis as unknown as Record<string, ChatPluginHookBus | undefined>;
    if (!g[HOOK_BUS_KEY]) g[HOOK_BUS_KEY] = new ChatPluginHookBus();
    return g[HOOK_BUS_KEY]!;
}

// ── 織入點輔助（宿主管線呼叫；SSR/無外掛時零開銷直通）────────
// 注意：本模組不依賴 chat-storage 的執行時程式碼，chat-storage 等底層模組
// 可以安全 import 這些輔助函式而不形成迴圈依賴。

export async function runChatPluginTransform<P extends ChatPluginTransformPoint>(
    point: P,
    payload: ChatPluginTransformPayloadMap[P],
): Promise<ChatPluginTransformPayloadMap[P]> {
    if (typeof window === "undefined") return payload;
    return getChatPluginHookBus().runTransform(point, payload);
}

export function runChatPluginTransformSync<P extends ChatPluginTransformPoint>(
    point: P,
    payload: ChatPluginTransformPayloadMap[P],
): ChatPluginTransformPayloadMap[P] {
    if (typeof window === "undefined") return payload;
    return getChatPluginHookBus().runTransformSync(point, payload);
}

export function emitChatPluginEvent<P extends ChatPluginEventPoint>(
    point: P,
    payload: ChatPluginEventPayloadMap[P],
): void {
    if (typeof window === "undefined") return;
    getChatPluginHookBus().emitEvent(point, payload);
}
