// 現實橋服務端聯動：客戶端與 Netlify 執行函式共享的純常量/型別/小函式。
// 保持零瀏覽器、零儲存依賴。

/** prompt 快照裡預留的事件文本佔位哨兵（私有區字元，正常文本不會出現） */
export const BRIDGE_EVENT_SENTINEL = "BRIDGE_EVENT_TEXT";

/** 螢幕速聊：快照在 push_bridge_snapshots 裡的保留 rule_id（不會與聯動規則撞名） */
export const SCREEN_CHAT_SNAPSHOT_ID = "screen-chat";
/** 螢幕速聊快照請求體裡的對話佔位哨兵（screen-chat 函式替換成會話文本） */
export const SCREEN_CHAT_SENTINEL = "SCREEN_CHAT_TURNS_TEXT";

/** 服務端可執行的精簡規則形態（客戶端從 BridgeRule 裁剪同步上來） */
export type ServerBridgeRule = {
    id: string;
    name: string;
    matchType: string;
    cooldownMinutes?: number;
    process: {
        mode: "raw" | "template" | "ai";
        template?: string;
    };
    chat?: {
        characterId: string;
        sessionId: string;
        role: "user" | "assistant" | "system";
        historyRole?: "user" | "assistant" | "system";
        requestReply: boolean;
        characterName: string;
    };
    notify?: boolean;
    /** 出站快捷動作快照（從本機快捷動作解析）：規則命中時服務端直接建立
     *  快捷命令並推送執行通知，不等回端補賬 */
    shortcut?: {
        actionId: string;
        name: string;
        shortcutName: string;
        resultMode: "none" | "text" | "image";
        expiresInSeconds?: number;
    };
    /** 除 chat/notify/shortcut 外還有哪些動作（memory/timeline/...）——服務端不執行，回端補賬 */
    deferredActions: string[];
};

/** template 模式的佔位替換（與 engine.fillTemplate 同規則） */
export function fillBridgeTemplate(template: string, item: { type: string; payload: string }): string {
    return template
        .replace(/\{payload\}/g, item.payload)
        .replace(/\{type\}/g, item.type);
}

/** 把處理後的事件文本安全替換進序列化後的請求體 JSON（JSON 轉義後再替換哨兵）。 */
export function substituteSentinelInRequestBody(bodyJson: string, text: string): string {
    const escaped = JSON.stringify(text).slice(1, -1);
    return bodyJson.split(BRIDGE_EVENT_SENTINEL).join(escaped);
}
