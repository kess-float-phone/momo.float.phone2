import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { parseRows } from "./json-rows";
// lib/line-storage.ts
// LINE Messaging API Bot 配置持久化（localStorage，與微信 weixin-storage.ts 同模式）。
// 注意：channel secret 不存在這裡——它只放 Vercel 環境變數 LINE_CHANNEL_SECRET，
// 供服務端 webhook 驗簽用；手機設定裡的 token 只供本機中繼發送時帶給 /api/line。

const STORAGE_KEY = "line_bots_v1";

export type LineBotConfig = {
    id: string;           // 唯一ID
    characterId: string;  // 繫結的角色ID（預設夏以晝）
    channelAccessToken: string; // LINE channel access token（long-lived，console 簽發）
    enabled: boolean;     // 是否啟用
    nickname?: string;    // 顯示名（預設用角色名）
    addedAt: string;      // ISO 日期
};

export function loadLineBots(): LineBotConfig[] {
    try {
        const raw = typeof window !== "undefined" ? kvGet(STORAGE_KEY) : null;
        return parseRows<LineBotConfig>(raw);
    } catch {
        return [];
    }
}

function saveLineBots(bots: LineBotConfig[]): void {
    try {
        kvSet(STORAGE_KEY, JSON.stringify(bots));
    } catch { /* quota exceeded — ignore */ }
}

export function addLineBot(bot: Omit<LineBotConfig, "id" | "addedAt">): LineBotConfig {
    const newBot: LineBotConfig = {
        ...bot,
        id: `linebot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        addedAt: new Date().toISOString(),
    };
    const bots = loadLineBots();
    saveLineBots([...bots, newBot]);
    return newBot;
}

/** 一台小手機只留一個啟用的 LINE Bot（新 Bot 啟用時舊的自動停用，與微信同模式）。 */
export function addExclusiveLineBot(bot: Omit<LineBotConfig, "id" | "addedAt">): LineBotConfig {
    const newBot: LineBotConfig = {
        ...bot,
        id: `linebot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        addedAt: new Date().toISOString(),
        enabled: true,
    };
    const disabledBots = loadLineBots().map(item => ({ ...item, enabled: false }));
    saveLineBots([...disabledBots, newBot]);
    return newBot;
}

export function updateLineBot(id: string, updates: Partial<Omit<LineBotConfig, "id" | "addedAt">>): void {
    const bots = loadLineBots();
    const idx = bots.findIndex(b => b.id === id);
    if (idx === -1) return;
    bots[idx] = { ...bots[idx], ...updates };
    saveLineBots(bots);
}

export function removeLineBot(id: string): void {
    saveLineBots(loadLineBots().filter(b => b.id !== id));
}

// ── 服務端擁有者／白名單快照（僅供設定頁顯示；來源是服務端 line_bot_config） ──
const SERVER_CONFIG_KEY = "line_server_config_v1";

export type LineServerConfigSnapshot = {
    ownerUserId: string | null;
    whitelist: string[];
    queuePending: number;
    updatedAt: string;
};

export function loadLineServerConfig(): LineServerConfigSnapshot | null {
    try {
        const raw = typeof window !== "undefined" ? kvGet(SERVER_CONFIG_KEY) : null;
        return raw ? (JSON.parse(raw) as LineServerConfigSnapshot) : null;
    } catch {
        return null;
    }
}

export function saveLineServerConfig(snapshot: LineServerConfigSnapshot): void {
    try {
        kvSet(SERVER_CONFIG_KEY, JSON.stringify(snapshot));
    } catch { /* ignore */ }
}

registerKvMigration(STORAGE_KEY);
registerKvMigration(SERVER_CONFIG_KEY);
