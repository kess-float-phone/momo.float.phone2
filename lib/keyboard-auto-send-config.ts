// 「收起鍵盤自動觸發回覆」的獨立配置。
// 刻意不復用 settings-storage：整個功能只由新增檔案 + 少量純插入組成，
// 與主設定檔案互不影響，全部關閉時行為與原版完全一致。
//
// 開關和等待秒數都按聊天視窗（sessionId）各存各的：設定頁本來就是單個聊天的，
// 在哪撥開就只對哪個聊天生效，「這個角色開、那個角色不開」天然成立。
const CONFIG_KEY = "float_keyboard_auto_send_v1";

export interface KeyboardAutoSendConfig {
    /** 按會話的開關。預設 = 關（不改變任何存量行為）。key = sessionId。 */
    sessionEnabled: Record<string, boolean>;
    /** 按會話的等待時長（毫秒）。預設用 DEFAULT_DEBOUNCE_MS。key = sessionId。 */
    sessionDebounceMs: Record<string, number>;
}

export const MIN_AUTO_SEND_DEBOUNCE_MS = 0;
export const MAX_AUTO_SEND_DEBOUNCE_MS = 30_000;
export const DEFAULT_DEBOUNCE_MS = 1000;

const DEFAULT_CONFIG: KeyboardAutoSendConfig = {
    sessionEnabled: {},
    sessionDebounceMs: {},
};

export function normalizeDebounceMs(value: unknown, fallback = DEFAULT_DEBOUNCE_MS): number {
    const raw = Number(value);
    if (!Number.isFinite(raw)) return fallback;
    return Math.max(MIN_AUTO_SEND_DEBOUNCE_MS, Math.min(MAX_AUTO_SEND_DEBOUNCE_MS, Math.round(raw)));
}

export function loadKeyboardAutoSendConfig(): KeyboardAutoSendConfig {
    if (typeof window === "undefined") return { sessionEnabled: {}, sessionDebounceMs: {} };
    try {
        const raw = localStorage.getItem(CONFIG_KEY);
        if (!raw) return { sessionEnabled: {}, sessionDebounceMs: {} };
        const saved = JSON.parse(raw) as Partial<KeyboardAutoSendConfig>;
        const enabledMap: Record<string, boolean> = {};
        if (saved.sessionEnabled && typeof saved.sessionEnabled === "object") {
            for (const [key, value] of Object.entries(saved.sessionEnabled)) {
                if (typeof value === "boolean") enabledMap[key] = value;
            }
        }
        const debounceMap: Record<string, number> = {};
        if (saved.sessionDebounceMs && typeof saved.sessionDebounceMs === "object") {
            for (const [key, value] of Object.entries(saved.sessionDebounceMs)) {
                const ms = Number(value);
                if (Number.isFinite(ms)) debounceMap[key] = normalizeDebounceMs(ms);
            }
        }
        return { sessionEnabled: enabledMap, sessionDebounceMs: debounceMap };
    } catch {
        return { sessionEnabled: {}, sessionDebounceMs: {} };
    }
}

function saveConfig(config: KeyboardAutoSendConfig): void {
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch { /* ignore */ }
}

/** 該會話是否開啟了收起鍵盤自動觸發（預設關）。 */
export function isKeyboardAutoSendEnabled(sessionId: string): boolean {
    return loadKeyboardAutoSendConfig().sessionEnabled[sessionId] === true;
}

export function setSessionKeyboardAutoSendEnabled(sessionId: string, enabled: boolean): void {
    const config = loadKeyboardAutoSendConfig();
    const enabledMap = { ...config.sessionEnabled };
    if (enabled) enabledMap[sessionId] = true;
    else delete enabledMap[sessionId];
    saveConfig({ ...config, sessionEnabled: enabledMap });
}

/** 取該會話生效的等待時長：存過用存的，否則用預設 1 秒。 */
export function getKeyboardAutoSendDebounceMs(sessionId?: string): number {
    const config = loadKeyboardAutoSendConfig();
    if (sessionId && sessionId in config.sessionDebounceMs) {
        return config.sessionDebounceMs[sessionId];
    }
    return DEFAULT_DEBOUNCE_MS;
}

/** 寫該會話的等待時長；傳 null 表示清掉、回到預設。 */
export function setSessionKeyboardAutoSendDebounce(sessionId: string, ms: number | null): void {
    const config = loadKeyboardAutoSendConfig();
    const debounceMap = { ...config.sessionDebounceMs };
    if (ms === null) {
        delete debounceMap[sessionId];
    } else {
        debounceMap[sessionId] = normalizeDebounceMs(ms);
    }
    saveConfig({ ...config, sessionDebounceMs: debounceMap });
}
