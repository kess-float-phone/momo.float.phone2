/** 現實橋：iPhone 快捷指令 ↔ 小手機 的雙向資料管道。 */

export type BridgeItem = {
  id: string;
  /** 使用者在快捷指令裡自定的型別名，規則按它匹配 */
  type: string;
  /** 原始資料（文本或任意 JSON 序列化後的字串） */
  payload: string;
  createdAt: string;
  /** 全部暫停時先收下的：收下那一刻各條聯動的對象（規則編號 → bridgeTargets）。舊資料沒有 */
  targets?: Record<string, string>;
};

export type BridgeProcessMode = "raw" | "template" | "ai";

export type BridgeRuleActions = {
  /** 寫進與某角色的聊天：role 決定聊天室裡怎麼顯示；
   *  historyRole 可選，決定在角色記憶（prompt 歷史）裡算誰說的，預設跟隨 role */
  chat?: {
    characterId: string;
    role: "user" | "assistant" | "system";
    historyRole?: "user" | "assistant" | "system";
    requestReply: boolean;
  };
  /** 寫入角色記憶 */
  memory?: { characterId: string; type: "long_term" | "core" };
  /** 寫入角色時間線 */
  timeline?: { characterId: string };
  /** 瀏覽器系統通知 */
  notify?: boolean;
  /** 寫入使用者日曆（今天，標題=加工結果）。
   *  新版：以觸發時刻為錨點，direction=past 記錄剛過去的 durationMinutes 分鐘，future 記錄接下來的；
   *  舊版規則仍帶 startTime/endTime 固定時段，引擎相容執行。 */
  calendar?: { startTime?: string; endTime?: string; direction?: "past" | "future"; durationMinutes?: number;
    /** 標題裡的 {{char}} 是哪位；這條聯動沒有角色、或不只一位時才需要選 */
    characterId?: string };
  /** 以卡片形式發進聊天 */
  card?: { characterId: string };
  /** 執行一個已配置的快捷動作：建立命令並推送執行通知，點通知即執行；
   *  App 被殺時由個人雲的聯動執行器代發（僅推送模式的快捷動作） */
  shortcut?: { actionId: string };
  /** 回傳 iPhone 發件箱 */
  outbox?: { type: string };
  /** 廣播 bridge.data 事件給已訂閱的自定義 APP */
  broadcast?: boolean;
};

export type BridgeRule = {
  id: string;
  name: string;
  /** 匹配的資料型別；"*" 匹配全部 */
  matchType: string;
  enabled: boolean;
  process: {
    mode: BridgeProcessMode;
    /** template 模式：{payload} / {type} 佔位 */
    template?: string;
    /** ai 模式：加工提示詞，{payload} / {type} 佔位 */
    prompt?: string;
  };
  actions: BridgeRuleActions;
  /** 觸發間隔（分鐘）：間隔內再次收到同訊號只存檔不執行；0/預設 = 每次都觸發 */
  cooldownMinutes?: number;
  createdAt: string;
  /** 對象改過的紀錄：until 之前收到的資料，原本是給 targets 那些角色的。由儲存時自動記 */
  targetHistory?: { until: string; targets: string }[];
};

export type BridgeFeedEntry = {
  id: string;
  type: string;
  payload: string;
  /** 加工後的文本（未加工時等於 payload） */
  processed?: string;
  /** 命中的規則名列表 */
  rules: string[];
  /** 執行的動作摘要 */
  actions: string[];
  error?: string;
  receivedAt: string;
};

export type BridgeOutboxEntry = {
  id: string;
  type: string;
  payload: string;
  createdAt: string;
  /** 來源：rule=規則回傳 / tool=角色工具 / manual=手動測試 / app=自定義APP */
  source: "rule" | "tool" | "manual" | "app";
};

export const BRIDGE_INBOX_PREFIX = "bridge-inbox/";
export const BRIDGE_OUTBOX_QUEUE_PATH = "bridge-outbox/queue.json";
/** 狀態快照目錄：快捷指令覆蓋寫 bridge-state/<key>.json，角色工具按需讀取 */
export const BRIDGE_STATE_PREFIX = "bridge-state/";
export const REALITY_BRIDGE_DATA_EVENT = "reality-bridge-data";
export const REALITY_BRIDGE_APP_EVENT_NAME = "bridge.data";
