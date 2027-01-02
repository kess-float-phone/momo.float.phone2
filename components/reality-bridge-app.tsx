"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackIcon } from "@/components/ui/back-icon";

import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import { CLOUD_BACKUP_BUCKET, normalizeBackupUrl } from "@/lib/cloud-backup/config";
import { pollRealityBridgeNow, REALITY_BRIDGE_FEED_UPDATED_EVENT } from "@/components/reality-bridge-scheduler";
import {
  bridgeConnection,
  clearBridgeFeed,
  getBridgeRuleLastRunAt,
  loadBridgeDataItems,
  loadBridgeFeed,
  loadBridgeRules,
  loadBridgeSettings,
  loadBridgeShortcutActions,
  saveShortcutEmailReady,
  loadScreenChatSettings,
  parseBridgeActionParameterSchema,
  readBridgeStateSnapshot,
  sanitizeBridgeDataKey,
  saveBridgeDataItems,
  saveBridgeRules,
  saveBridgeSettings,
  saveBridgeShortcutActions,
  saveScreenChatSettings,
  type BridgeDataItem,
  type BridgeShortcutAction,
  type ScreenChatSettings,
} from "@/lib/reality-bridge/storage";
import type { BridgeRule } from "@/lib/reality-bridge/types";
import { createShortcutCommand, loadRecentShortcutCommands, type ShortcutCommand } from "@/lib/shortcut-command-client";
import { enableOfflinePush, isShellEnvironment } from "@/lib/push-client";
import {
  isPersonalPushCloudActive,
  isPersonalScreenChatCloudReady,
  personalPushFetch,
} from "@/lib/personal-push-cloud";
import { isValidShortcutEmailAddress, shortcutEmailSubjectTag } from "@/lib/shortcut-email";
import { bridgeCharacterId } from "@/lib/reality-bridge/text";
import { copyText } from "@/lib/copy-text";
import { mascotNavigate } from "@/lib/mascot-events";
import { pickDefaultCharacterId } from "@/lib/recent-character";

type TabId = "main" | "history";

type ShortcutEmailStatus = {
  providerConfigured: boolean;
  senderAddress: string;
  recipient: string;
  verified: boolean;
  verificationExpiresAt?: string;
};

function newRule(): BridgeRule {
  return {
    id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    matchType: "",
    enabled: true,
    process: { mode: "raw", template: "", prompt: "" },
    actions: {},
    createdAt: new Date().toISOString(),
  };
}

/* 上限與 storage 的裁切一致：超過就擋下並保留草稿，不讓舊的被擠掉 */
const RULE_LIMIT = 100;
const DATA_ITEM_LIMIT = 30;
const SHORTCUT_LIMIT = 30;

function autoRuleName(matchType: string): string {
  return `當收到「${matchType.trim()}」`.slice(0, 30);
}

/** 加工方式選了卻沒填內容時的提示；沒問題回空字串 */
function processMissing(rule: BridgeRule): string {
  if (rule.process.mode === "template" && !rule.process.template?.trim()) return "請先填寫句式";
  if (rule.process.mode === "ai" && !rule.process.prompt?.trim()) return "請先填寫要 AI 怎麼處理";
  return "";
}

/** 畫面上只顯示看得懂的中文原因；瀏覽器丟出的英文換成通用說法 */
function readableError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return /[\u4e00-\u9fff]/.test(text) ? text : "請檢查網路後再試一次";
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

const SHORTCUT_PARAMETER_SCHEMAS = {
  none: "{}",
  text: JSON.stringify({
    type: "object",
    properties: {
      content: { type: "string", description: "要交給快捷指令處理的內容" },
    },
    required: ["content"],
  }, null, 2),
  wait: JSON.stringify({
    type: "object",
    properties: {
      waitSeconds: { type: "number", description: "開啟目標 APP 後等待多少秒，預設 2", minimum: 0, maximum: 10 },
    },
  }, null, 2),
} as const;

/* 引數清單 ↔ JSON Schema 互轉：使用者只填引數行，Schema 自動生成 */
type ShortcutParamRow = {
  key: string;
  type: "string" | "number";
  description: string;
  /** 原本的定義與是否必填：清單上看不到的條件（整數、上限、可不填）要原樣留著；新增的列沒有 */
  def?: Record<string, unknown>;
  required?: boolean;
};

function parseShortcutParamRows(schemaText: string): ShortcutParamRow[] | null {
  try {
    const parsed = JSON.parse(schemaText || "{}") as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const props = (parsed as { properties?: unknown }).properties;
    if (props === undefined) return [];
    if (!props || typeof props !== "object" || Array.isArray(props)) return null;
    const list = (parsed as { required?: unknown }).required;
    const required = new Set(Array.isArray(list) ? list : []);
    const rows: ShortcutParamRow[] = [];
    for (const [key, def] of Object.entries(props as Record<string, unknown>)) {
      if (!def || typeof def !== "object" || Array.isArray(def)) return null;
      const type = String((def as { type?: unknown }).type ?? "string");
      if (type !== "string" && type !== "number" && type !== "integer") return null;
      rows.push({
        key,
        type: type === "integer" ? "number" : type as ShortcutParamRow["type"],
        description: String((def as { description?: unknown }).description ?? ""),
        def: def as Record<string, unknown>,
        required: required.has(key),
      });
    }
    return rows;
  } catch {
    return null;
  }
}

function buildShortcutParamSchema(rows: ShortcutParamRow[], previous: string): string {
  const clean = rows.filter(row => row.key.trim());
  if (clean.length === 0) return "{}";
  const properties: Record<string, unknown> = {};
  for (const row of clean) {
    const oldType = row.def?.type === "integer" ? "number" : String(row.def?.type ?? "string");
    // 改了型別，舊的範圍和選項就不適用了
    const def: Record<string, unknown> = oldType === row.type ? { ...row.def } : {};
    def.type = def.type === "integer" ? "integer" : row.type;
    const description = row.description.trim();
    if (description) def.description = description;
    else delete def.description;
    properties[row.key.trim()] = def;
  }
  const required = [...new Set(clean.filter(row => row.required !== false).map(row => row.key.trim()))];
  const base = parseBridgeActionParameterSchema(previous) ?? {};
  delete base.required;
  return JSON.stringify({ ...base, type: "object", properties, ...(required.length ? { required } : {}) }, null, 2);
}

function newDataItem(): BridgeDataItem {
  return {
    id: `data_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    key: "",
    description: "",
    createdAt: new Date().toISOString(),
  };
}

function newShortcutAction(): BridgeShortcutAction {
  return {
    id: `shortcut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: "",
    shortcutName: "",
    description: "",
    parameterSchema: SHORTCUT_PARAMETER_SCHEMAS.none,
    resultMode: "none",
    deliveryMode: "push",
    expiresInSeconds: 120,
    enabled: true,
    createdAt: new Date().toISOString(),
  };
}

function shortcutStatusLabel(status: ShortcutCommand["status"]): string {
  if (status === "pending") return "等待執行";
  if (status === "claimed") return "執行中";
  if (status === "succeeded") return "已完成";
  if (status === "failed") return "失敗";
  if (status === "expired") return "已過期";
  return "已取消";
}

function fmtHM(ms: number): string {
  const d = new Date(ms);
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

const FREQ_OPTIONS = [
  { value: 15, label: "15秒" },
  { value: 20, label: "20秒" },
  { value: 30, label: "30秒" },
  { value: 60, label: "1分" },
  { value: 300, label: "5分" },
] as const;

/* 細線圖示（與參考風格一致的 stroke 圖形） */
const RB_SVG = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
const RB_ICON_PHONE = <svg {...RB_SVG}><rect x="7" y="2" width="10" height="20" rx="2.5" /><path d="M11 18h2" /></svg>;
const RB_ICON_CHAT = <svg {...RB_SVG}><path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z" /></svg>;
const RB_ICON_BOOK = <svg {...RB_SVG}><path d="M4 19V5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z" /><path d="M9 7h6" /></svg>;
const RB_ICON_CALENDAR = <svg {...RB_SVG}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>;
const RB_ICON_BELL = <svg {...RB_SVG}><path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>;
const RB_ICON_CARD = <svg {...RB_SVG}><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3 10h18" /></svg>;
const RB_ICON_BROADCAST = <svg {...RB_SVG}><circle cx="12" cy="12" r="2" /><path d="M7.5 7.5a6.5 6.5 0 0 0 0 9M16.5 7.5a6.5 6.5 0 0 1 0 9" /></svg>;
const RB_ICON_INBOX = <svg {...RB_SVG}><path d="M3 13h5l2 3h4l2-3h5" /><path d="M5 5h14l2 8v6H3v-6z" /></svg>;
const RB_ICON_GEAR = <svg {...RB_SVG}><circle cx="12" cy="12" r="3" /><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /></svg>;
const RB_ICON_HISTORY = <svg {...RB_SVG}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></svg>;
const RB_ICON_REFRESH = <svg {...RB_SVG}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>;
const RB_ICON_CHEVRON = <svg {...RB_SVG}><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>;
const RB_ICON_DOTS = <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg>;
const RB_ICON_ARROW = <svg {...RB_SVG}><path d="M9.5 5.5 16 12l-6.5 6.5" /></svg>;
const RB_ICON_TRASH = <svg {...RB_SVG}><path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M10 11v6M14 11v6" /></svg>;
const RB_ICON_CROSS = <svg {...RB_SVG}><path d="M6 6l12 12M18 6 6 18" /></svg>;
const RB_ICON_CLOCK = <svg {...RB_SVG}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
const RB_ICON_CHECK = <svg {...RB_SVG}><path d="M4.5 12.5 10 18 19.5 6.5" /></svg>;

const WIZ_STEP_NAMES = ["接通管道", "建立捷徑", "選擇訊號", "加工內容", "決定動作", "測試與儲存"] as const;
const SWIZ_STEP_NAMES = ["接通通道", "動作是什麼", "觸發方式", "參數與結果", "建立捷徑", "測試與儲存"] as const;
const DWIZ_STEP_NAMES = ["接通通道", "資料項是什麼", "建立上傳捷徑", "測試與儲存"] as const;
const SCREEN_WIZ_STEP_NAMES = ["接通個人雲", "選擇角色", "建立捷徑", "確認與啟用"] as const;
const SCREEN_CHAT_SHORTCUT_URL = "https://www.icloud.com/shortcuts/d0ce177469a34aceb4c44b6eb14baae0";

function ruleIcon(rule: BridgeRule) {
  const a = rule.actions ?? {};
  if (a.chat) return RB_ICON_CHAT;
  if (a.card) return RB_ICON_CARD;
  if (a.memory || a.timeline) return RB_ICON_BOOK;
  if (a.calendar) return RB_ICON_CALENDAR;
  if (a.notify) return RB_ICON_BELL;
  if (a.outbox) return RB_ICON_PHONE;
  if (a.broadcast) return RB_ICON_BROADCAST;
  return RB_ICON_INBOX;
}

export function RealityBridgeApp({ onClose, onNotice }: {
  onClose: () => void;
  onNotice?: (text: string) => void;
}) {
  const [tab, setTab] = useState<TabId>("main");
  const [settings, setSettings] = useState(() => loadBridgeSettings());
  const [rules, setRules] = useState<BridgeRule[]>(() => loadBridgeRules());
  const [feed, setFeed] = useState(() => loadBridgeFeed());
  const [editing, setEditing] = useState<BridgeRule | null>(null);
  const [dataItems, setDataItems] = useState<BridgeDataItem[]>(() => loadBridgeDataItems());
  const [editingItem, setEditingItem] = useState<BridgeDataItem | null>(null);
  const [shortcutActions, setShortcutActions] = useState<BridgeShortcutAction[]>(() => loadBridgeShortcutActions());
  const [editingShortcut, setEditingShortcut] = useState<BridgeShortcutAction | null>(null);
  const [recentCommands, setRecentCommands] = useState<ShortcutCommand[]>([]);
  const [commandsError, setCommandsError] = useState("");
  const commandsSeqRef = useRef(0);
  const [testingShortcut, setTestingShortcut] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // 換動作、重開精靈或改了送出的內容：上次的測試結果不算數，晚回來的也不再顯示
  const testSeqRef = useRef(0);
  useEffect(() => {
    testSeqRef.current += 1;
    setTestResult(null);
    setTestingShortcut(false);
  }, [editingShortcut?.id, editingShortcut?.shortcutName, editingShortcut?.deliveryMode,
    editingShortcut?.parameterSchema, editingShortcut?.resultMode]);
  const [shortcutEmailStatus, setShortcutEmailStatus] = useState<ShortcutEmailStatus | null>(null);
  const [shortcutEmailInput, setShortcutEmailInput] = useState("");
  const [shortcutEmailCode, setShortcutEmailCode] = useState("");
  const [shortcutEmailBusy, setShortcutEmailBusy] = useState<"send" | "verify" | "remove" | null>(null);
  const [copiedText, setCopiedText] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [bridgeToken, setBridgeToken] = useState("");
  const [closing, setClosing] = useState(false);
  const [spinTurns, setSpinTurns] = useState(0);
  const [mainSec, setMainSec] = useState<"rules" | "shortcuts" | "queries" | "screen">("rules");
  const [screenChat, setScreenChat] = useState<ScreenChatSettings>(() => loadScreenChatSettings());
  const [editingScreenChat, setEditingScreenChat] = useState<ScreenChatSettings | null>(null);
  const [histSec, setHistSec] = useState<"feed" | "commands">("feed");
  const [confirmClear, setConfirmClear] = useState(false);
  /** 刪除聯動／快捷動作／資料項前的確認 */
  const [confirmDelete, setConfirmDelete] = useState<{ title: string; message: string; confirmLabel?: string; onConfirm: () => void } | null>(null);
  // 嚮導打開時的內容；填到一半點到旁邊時，跟它不一樣就先問
  const wizardBaseRef = useRef("");
  const leaveWizard = (value: unknown, close: () => void) => {
    if (JSON.stringify(value) === wizardBaseRef.current) {
      close();
      return;
    }
    setConfirmDelete({ title: "還沒存，要離開嗎？", message: "剛才填的內容會不見。", confirmLabel: "不存，離開", onConfirm: close });
  };
  const [menuOpen, setMenuOpen] = useState(false);
  const [wizStep, setWizStep] = useState(1);
  const [wizMax, setWizMax] = useState(1);
  const [swizStep, setSwizStep] = useState(1);
  const [swizMax, setSwizMax] = useState(1);
  const [paramRows, setParamRows] = useState<ShortcutParamRow[]>([]);
  const [paramAdvanced, setParamAdvanced] = useState(false);
  const [dwizStep, setDwizStep] = useState(1);
  const [dwizMax, setDwizMax] = useState(1);
  const [screenWizStep, setScreenWizStep] = useState(1);
  const [screenWizMax, setScreenWizMax] = useState(1);
  const [dataSnapshot, setDataSnapshot] = useState<{ text: string; updatedAt?: string } | "none" | null>(null);
  const [dataSnapshotBusy, setDataSnapshotBusy] = useState(false);
  const characters = useMemo(() => orderCharacters(loadCharacters()).map(c => ({ id: c.id, name: c.name })), []);
  const charName = useCallback((id?: string) => characters.find(c => c.id === id)?.name ?? "角色", [characters]);
  const { config, ready } = bridgeConnection();

  useEffect(() => {
    const refresh = () => setFeed(loadBridgeFeed());
    window.addEventListener(REALITY_BRIDGE_FEED_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(REALITY_BRIDGE_FEED_UPDATED_EVENT, refresh);
  }, []);


  const loadCommands = useCallback(async () => {
    const seq = ++commandsSeqRef.current;
    try {
      const commands = await loadRecentShortcutCommands(8);
      if (seq !== commandsSeqRef.current) return;
      setRecentCommands(commands);
      setCommandsError("");
    } catch (err) {
      if (seq !== commandsSeqRef.current) return;
      setCommandsError(readableError(err));
    }
  }, []);

  useEffect(() => {
    if (tab === "history") void loadCommands();
  }, [tab, loadCommands]);

  const refreshShortcutEmailStatus = useCallback(async () => {
    const response = await fetch("/api/push/shortcut-email", { credentials: "include", cache: "no-store" });
    const data = await response.json().catch(() => ({})) as ShortcutEmailStatus & { ok?: boolean; error?: string };
    if (!response.ok || data.ok === false) throw new Error(data.error || "郵箱狀態讀取失敗。");
    setShortcutEmailStatus(data);
    setShortcutEmailInput(data.recipient || "");
    // 離線目錄要同步知道郵件通道能不能用（提示片語裝是同步的，取不了介面）
    saveShortcutEmailReady(data.providerConfigured === true && data.verified === true);
  }, []);

  /* 快捷動作嚮導選了郵件模式時，拉取郵箱驗證狀態 */
  const editingShortcutDelivery = editingShortcut?.deliveryMode;
  useEffect(() => {
    if (editingShortcutDelivery === "email") void refreshShortcutEmailStatus().catch(() => undefined);
  }, [editingShortcutDelivery, refreshShortcutEmailStatus]);

  /* 已經登記過郵件送達的動作：進頁面就刷一次狀態，把離線目錄的就緒快取校準。
     只在"有郵件動作"時打這個介面，沒用郵件的使用者不會平白多一次請求。 */
  const hasEnabledEmailAction = shortcutActions.some(item => item.enabled && item.deliveryMode === "email");
  useEffect(() => {
    if (!hasEnabledEmailAction) {
      saveShortcutEmailReady(false);
      return;
    }
    void refreshShortcutEmailStatus().catch(() => undefined);
  }, [hasEnabledEmailAction, refreshShortcutEmailStatus]);

  const sendShortcutEmailCode = useCallback(async () => {
    const recipient = shortcutEmailInput.trim().toLowerCase();
    if (!isValidShortcutEmailAddress(recipient)) {
      onNotice?.("請輸入有效的郵箱地址");
      return;
    }
    setShortcutEmailBusy("send");
    try {
      const response = await fetch("/api/push/shortcut-email", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipient }),
      });
      const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string; verificationExpiresAt?: string };
      if (!response.ok || data.ok === false) throw new Error(data.error || "驗證碼傳送失敗。");
      setShortcutEmailStatus(previous => ({
        providerConfigured: previous?.providerConfigured ?? true,
        senderAddress: previous?.senderAddress || "",
        recipient,
        verified: false,
        verificationExpiresAt: data.verificationExpiresAt,
      }));
      onNotice?.("驗證碼已傳送");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutEmailBusy(null);
    }
  }, [shortcutEmailInput, onNotice]);

  const verifyShortcutEmailCode = useCallback(async () => {
    if (!/^\d{6}$/.test(shortcutEmailCode.trim())) {
      onNotice?.("請輸入六位驗證碼");
      return;
    }
    setShortcutEmailBusy("verify");
    try {
      const response = await fetch("/api/push/shortcut-email", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: shortcutEmailCode.trim() }),
      });
      const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!response.ok || data.ok === false) throw new Error(data.error || "郵箱驗證失敗。");
      setShortcutEmailCode("");
      await refreshShortcutEmailStatus();
      onNotice?.("接收郵箱已驗證");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutEmailBusy(null);
    }
  }, [shortcutEmailCode, refreshShortcutEmailStatus, onNotice]);

  const removeShortcutEmail = useCallback(async () => {
    setShortcutEmailBusy("remove");
    try {
      const response = await fetch("/api/push/shortcut-email", { method: "DELETE", credentials: "include" });
      const data = await response.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!response.ok || data.ok === false) throw new Error(data.error || "郵箱解綁失敗。");
      setShortcutEmailStatus(previous => previous ? { ...previous, recipient: "", verified: false } : null);
      setShortcutEmailInput("");
      setShortcutEmailCode("");
      saveShortcutEmailReady(false);
      onNotice?.("接收郵箱已解綁");
    } catch (err) {
      onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutEmailBusy(null);
    }
  }, [onNotice]);

  const updateSettings = useCallback((patch: Partial<ReturnType<typeof loadBridgeSettings>>) => {
    setSettings(prev => {
      const next = { ...prev, ...patch };
      saveBridgeSettings(next);
      return next;
    });
  }, []);

  const updateScreenChat = useCallback((patch: Partial<ScreenChatSettings>) => {
    setScreenChat(prev => {
      const next = { ...prev, ...patch };
      saveScreenChatSettings(next);
      return next;
    });
  }, []);

  const persistRules = useCallback((next: BridgeRule[]) => {
    setRules(next);
    saveBridgeRules(next);
  }, []);

  const syncNow = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      // 「最近捷徑」頁的重新整理讀的是呼叫記錄，不是收件箱
      if (tab === "history" && histSec === "commands") {
        await loadCommands();
        return;
      }
      const count = await pollRealityBridgeNow();
      setFeed(loadBridgeFeed());
      onNotice?.(count > 0 ? `收到 ${count} 條新訊息` : "暫時沒有新訊息");
    } catch (err) {
      setFeed(loadBridgeFeed());
      onNotice?.(`同步失敗：${readableError(err)}`);
    } finally {
      setSyncing(false);
    }
  }, [syncing, tab, histSec, loadCommands, onNotice]);

  const saveEditing = useCallback(() => {
    if (!editing) return;
    if (!editing.matchType.trim()) {
      onNotice?.("請填寫要接收的訊號名");
      return;
    }
    const missing = processMissing(editing);
    if (missing) {
      onNotice?.(missing);
      return;
    }
    const before = rules.find(rule => rule.id === editing.id);
    // 自動取的名稱跟著訊號走；自己取的名稱不動
    const stale = before && editing.name === autoRuleName(before.matchType);
    const name = (stale ? "" : editing.name.trim()) || autoRuleName(editing.matchType);
    const cleaned: BridgeRule = { ...editing, name: name.slice(0, 30), matchType: editing.matchType.trim().slice(0, 60) };
    const exists = Boolean(before);
    if (!exists && rules.length >= RULE_LIMIT) {
      onNotice?.(`聯動最多 ${RULE_LIMIT} 條，請先刪掉不用的再新增`);
      return;
    }
    persistRules(exists ? rules.map(rule => rule.id === cleaned.id ? cleaned : rule) : [cleaned, ...rules]);
    setEditing(null);
    onNotice?.("聯動已儲存");
  }, [editing, rules, persistRules, onNotice]);

  const summarize = useCallback((rule: BridgeRule): string => {
    const parts: string[] = [];
    const a = rule.actions;
    if (a.chat) {
      const who = charName(a.chat.characterId);
      const effectiveRole = a.chat.historyRole || a.chat.role;
      const base = a.chat.role === "assistant" ? `以${who}的口吻記下`
        : a.chat.role === "system" ? `旁白記給${who}`
        : `告訴${who}`;
      parts.push(base + (a.chat.requestReply && effectiveRole !== "assistant" ? "並等TA回話" : ""));
    }
    if (a.memory) parts.push(`讓${charName(a.memory.characterId)}記住`);
    if (a.timeline) parts.push("記入短期記憶");
    if (a.card) parts.push("做成卡片發過去");
    if (a.notify) parts.push("彈通知提醒我");
    if (a.calendar) parts.push("記到日曆");
    if (a.shortcut) {
      const shortcutName = shortcutActions.find(item => item.id === a.shortcut?.actionId)?.name;
      parts.push(shortcutName ? `執行「${shortcutName}」` : "執行快捷動作");
    }
    if (a.outbox) parts.push("回傳到 iPhone");
    if (a.broadcast) parts.push("轉發給其他 APP");
    const summary = parts.length ? parts.join("、") : "只是收下來看看";
    const cooldown = Number(rule.cooldownMinutes) || 0;
    if (cooldown <= 0) return summary;
    const label = cooldown % 60 === 0 ? `${cooldown / 60} 小時` : `${cooldown} 分鐘`;
    return `${summary}（${label}內只觸發一次）`;
  }, [charName, shortcutActions]);

  const uploadUrl = `${config.url || "https://你的專案.supabase.co"}/storage/v1/object/${CLOUD_BACKUP_BUCKET}/bridge-inbox/[檔名].json`;
  const siteOrigin = typeof window !== "undefined" ? window.location.origin : "https://你的小手機域名";
  // 個人雲啟用時喚醒入口在使用者自己的閘道器（離線掃描由使用者庫的 cron 驅動）；否則走站點
  const personalPushActive = isPersonalPushCloudActive();
  const personalScreenChatReady = isPersonalScreenChatCloudReady();
  const wakeUrl = bridgeToken
    ? personalPushActive
      ? `${normalizeBackupUrl(config.url)}/functions/v1/ai-phone-push?action=bridge-wake&token=${bridgeToken}`
      : `${siteOrigin}/api/push/bridge-wake?token=${bridgeToken}`
    : "";

  // 螢幕速聊同步入口（部署在使用者個人雲上的 screen-chat 函式）
  const screenChatUrl = `${normalizeBackupUrl(config.url) || "https://你的專案.supabase.co"}/functions/v1/screen-chat`;

  // 螢幕速聊令牌只從個人雲讀取，絕不回退到站點主專案。
  const wantWakeToken = editing !== null || mainSec === "screen";
  useEffect(() => {
    if (!wantWakeToken || bridgeToken) return;
    if (mainSec === "screen" && !personalScreenChatReady) return;
    let cancelled = false;
    const request = personalPushActive
      ? personalPushFetch("bridge-config")
      : fetch("/api/push/bridge-config", { credentials: "include" });
    void request
      .then(response => response.ok ? response.json() : null)
      .then((data: { ok?: boolean; bridgeToken?: string } | null) => {
        if (!cancelled && data?.ok && data.bridgeToken) setBridgeToken(data.bridgeToken);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [wantWakeToken, bridgeToken, personalPushActive, personalScreenChatReady, mainSec]);
  const stateUrl = useCallback((key: string) =>
    `${config.url || "https://你的專案.supabase.co"}/storage/v1/object/${CLOUD_BACKUP_BUCKET}/bridge-state/${key || "[標識]"}.json`, [config.url]);

  const persistDataItems = useCallback((next: BridgeDataItem[]) => {
    setDataItems(next);
    saveBridgeDataItems(next);
  }, []);

  const persistShortcutActions = useCallback((next: BridgeShortcutAction[]) => {
    setShortcutActions(next);
    saveBridgeShortcutActions(next);
  }, []);

  const saveEditingItem = useCallback(() => {
    if (!editingItem) return;
    const name = editingItem.name.trim().slice(0, 20);
    const key = sanitizeBridgeDataKey(editingItem.key);
    if (!name || !key) {
      onNotice?.("名稱和標識都需要填寫");
      return;
    }
    if (dataItems.some(item => item.id !== editingItem.id && (item.name === name || item.key === key))) {
      onNotice?.("名稱或標識與已有資料項重複");
      return;
    }
    if (name === "檢視全部手機資料" || shortcutActions.some(action => action.name === name)) {
      onNotice?.("名稱與現實橋已有動作重複");
      return;
    }
    const cleaned: BridgeDataItem = { ...editingItem, name, key, description: editingItem.description.trim().slice(0, 200) };
    const exists = dataItems.some(item => item.id === cleaned.id);
    if (!exists && dataItems.length >= DATA_ITEM_LIMIT) {
      onNotice?.(`資料項最多 ${DATA_ITEM_LIMIT} 個，請先刪掉不用的再新增`);
      return;
    }
    persistDataItems(exists ? dataItems.map(item => item.id === cleaned.id ? cleaned : item) : [...dataItems, cleaned]);
    setEditingItem(null);
    onNotice?.("資料項已儲存");
  }, [editingItem, dataItems, shortcutActions, persistDataItems, onNotice]);

  const saveEditingShortcut = useCallback(() => {
    if (!editingShortcut) return;
    const name = editingShortcut.name.trim().slice(0, 30);
    const shortcutName = editingShortcut.shortcutName.trim().slice(0, 80);
    const description = editingShortcut.description.trim().slice(0, 300);
    const parameterSchema = editingShortcut.parameterSchema.trim() || "{}";
    if (!name || !shortcutName || !description) {
      onNotice?.("工具名稱、捷徑名稱和用途說明都需要填寫");
      return;
    }
    const paramKeys = paramRows.map(row => row.key.trim()).filter(Boolean);
    if (!paramAdvanced && new Set(paramKeys).size < paramKeys.length) {
      onNotice?.("參數名重複了，請改成不同的名字");
      return;
    }
    if (!parseBridgeActionParameterSchema(parameterSchema)) {
      onNotice?.("參數定義不是有效的 JSON 物件");
      return;
    }
    if (parameterSchema.length > 8000) {
      onNotice?.("參數定義過長");
      return;
    }
    const reservedNames = new Set(["檢視全部手機資料", ...dataItems.map(item => item.name)]);
    if (reservedNames.has(name)) {
      onNotice?.("工具名稱與現實橋已有動作重複");
      return;
    }
    if (shortcutActions.some(item => item.id !== editingShortcut.id && item.name === name)) {
      onNotice?.("工具名稱與已有快捷動作重複");
      return;
    }
    const cleaned: BridgeShortcutAction = {
      ...editingShortcut,
      name,
      shortcutName,
      description,
      parameterSchema,
      expiresInSeconds: Math.max(30, Math.min(900, Number(editingShortcut.expiresInSeconds) || 120)),
    };
    const exists = shortcutActions.some(item => item.id === cleaned.id);
    if (!exists && shortcutActions.length >= SHORTCUT_LIMIT) {
      onNotice?.(`快捷動作最多 ${SHORTCUT_LIMIT} 個，請先刪掉不用的再新增`);
      return;
    }
    persistShortcutActions(exists
      ? shortcutActions.map(item => item.id === cleaned.id ? cleaned : item)
      : [...shortcutActions, cleaned]);
    setEditingShortcut(null);
    onNotice?.("快捷動作已加入現實橋工具箱");
  }, [editingShortcut, shortcutActions, dataItems, paramRows, paramAdvanced, persistShortcutActions, onNotice]);

  const testEditingShortcut = useCallback(async () => {
    if (!editingShortcut || testingShortcut) return;
    setTestingShortcut(true);
    const seq = testSeqRef.current;
    const report = (result: { ok: boolean; text: string }) => { if (seq === testSeqRef.current) setTestResult(result); };
    try {
      // "已傳送"只代表推送服務接收，舊裝置的殭屍訂閱也會計入——先把本裝置
      // 的訂閱強制重新整理一遍，保證測試通知一定包含當前手機。
      if (editingShortcut.deliveryMode !== "email" && !isShellEnvironment()) {
        const enabled = await enableOfflinePush();
        if (!enabled.ok) {
          report({ ok: false, text: `本裝置推送訂閱未就緒：${enabled.error || "未知原因"}` });
          return;
        }
      }
      const schema = parseBridgeActionParameterSchema(editingShortcut.parameterSchema) || {};
      const properties = schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
        ? schema.properties as Record<string, { type?: unknown }>
        : {};
      const args: Record<string, unknown> = {};
      for (const [key, definition] of Object.entries(properties)) {
        args[key] = definition?.type === "number" || definition?.type === "integer"
          ? (key === "waitSeconds" ? 2 : 1)
          : definition?.type === "boolean" ? true : "來自小手機的測試";
      }
      const created = await createShortcutCommand(editingShortcut, args);
      if (created.delivered) {
        report({
          ok: true,
          text: editingShortcut.deliveryMode === "email"
            ? "測試郵件已傳送"
            : created.line === "personal"
              ? "已傳送，點彈出的通知即可執行"
              : isPersonalPushCloudActive()
                ? "已傳送（網站舊通道）。請到「雲服務部署」重新部署離線推送後再測"
                : "已傳送。前臺不彈通知，鎖屏或退後台等通知即可",
        });
      } else {
        const detail = created.push?.error || created.email?.error || "";
        report({ ok: false, text: `測試命令未能送達${detail ? `：${detail}` : "，請確認本裝置已開啟離線推送"}` });
      }
    } catch (err) {
      report({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      if (seq === testSeqRef.current) setTestingShortcut(false);
    }
  }, [editingShortcut, testingShortcut]);

  /* 重新整理鍵絲滑旋轉：每次同步期間按 850ms 一圈遞增角度，CSS 過渡負責緩動 */
  useEffect(() => {
    if (!syncing) return;
    setSpinTurns(t => t + 1);
    const id = window.setInterval(() => setSpinTurns(t => t + 1), 850);
    return () => window.clearInterval(id);
  }, [syncing]);

  /* 返回：按鈕先漸隱再真正關閉 */
  const handleClose = useCallback(() => {
    setClosing(true);
    window.setTimeout(onClose, 80);
  }, [onClose]);

  /* 聯動向導：開啟時重置步驟；編輯已有聯動可自由跳步 */
  const openRuleEditor = useCallback((rule: BridgeRule, existing: boolean) => {
    wizardBaseRef.current = JSON.stringify(rule);
    setEditing(rule);
    setWizStep(1);
    setWizMax(existing ? 6 : 1);
  }, []);

  const wizNext = useCallback(() => {
    if (!editing) return;
    if (wizStep === 3 && !editing.matchType.trim()) {
      onNotice?.("請先填寫或點選一個訊號名");
      return;
    }
    if (wizStep === 4 && processMissing(editing)) {
      onNotice?.(processMissing(editing));
      return;
    }
    if (wizStep >= 6) {
      saveEditing();
      return;
    }
    const next = wizStep + 1;
    setWizStep(next);
    setWizMax(m => Math.max(m, next));
  }, [editing, wizStep, saveEditing, onNotice]);

  /* 快捷動作嚮導：開啟時重置步驟；編輯已有動作可自由跳步 */
  const openShortcutEditor = useCallback((action: BridgeShortcutAction, existing: boolean) => {
    wizardBaseRef.current = JSON.stringify(action);
    setEditingShortcut(action);
    setSwizStep(1);
    setSwizMax(existing ? 6 : 1);
    const rows = parseShortcutParamRows(action.parameterSchema);
    setParamRows(rows ?? []);
    setParamAdvanced(rows === null);
  }, []);

  const swizNext = useCallback(() => {
    if (!editingShortcut) return;
    if (swizStep === 2 && !editingShortcut.name.trim()) {
      onNotice?.("請先給這個動作起個名字");
      return;
    }
    if (swizStep === 5 && !editingShortcut.shortcutName.trim()) {
      onNotice?.("請填寫捷徑名稱");
      return;
    }
    if (swizStep >= 6) {
      saveEditingShortcut();
      return;
    }
    const next = swizStep + 1;
    setSwizStep(next);
    setSwizMax(m => Math.max(m, next));
  }, [editingShortcut, swizStep, saveEditingShortcut, onNotice]);

  /* 資料項嚮導：開啟時重置步驟與快照預覽 */
  const openDataItemEditor = useCallback((item: BridgeDataItem, existing: boolean) => {
    wizardBaseRef.current = JSON.stringify(item);
    setEditingItem(item);
    setDwizStep(1);
    setDwizMax(existing ? 4 : 1);
    setDataSnapshot(null);
  }, []);

  const dwizNext = useCallback(() => {
    if (!editingItem) return;
    if (dwizStep === 2 && (!editingItem.name.trim() || !sanitizeBridgeDataKey(editingItem.key))) {
      onNotice?.("請先填寫名稱和標識");
      return;
    }
    if (dwizStep >= 4) {
      saveEditingItem();
      return;
    }
    const next = dwizStep + 1;
    setDwizStep(next);
    setDwizMax(m => Math.max(m, next));
  }, [editingItem, dwizStep, saveEditingItem, onNotice]);

  /* 螢幕速聊嚮導：單例配置也沿用其他能力的「卡片 → 分步編輯」互動。 */
  const openScreenChatEditor = useCallback((existing: boolean) => {
    const draft = {
      enabled: existing ? screenChat.enabled : true,
      characterId: screenChat.characterId || pickDefaultCharacterId(characters),
    };
    wizardBaseRef.current = JSON.stringify(draft);
    setEditingScreenChat(draft);
    setScreenWizStep(1);
    setScreenWizMax(existing ? 4 : 1);
  }, [screenChat, characters]);

  const screenWizNext = useCallback(() => {
    if (!editingScreenChat) return;
    if (screenWizStep === 1 && !personalScreenChatReady) {
      onNotice?.(personalPushActive ? "請先重新部署最新版個人雲" : "請先部署個人雲");
      return;
    }
    if (screenWizStep === 2 && !editingScreenChat.characterId) {
      onNotice?.("請先選擇一個角色");
      return;
    }
    if (screenWizStep >= 4) {
      setScreenChat(editingScreenChat);
      saveScreenChatSettings(editingScreenChat);
      setEditingScreenChat(null);
      onNotice?.("螢幕速聊已儲存");
      return;
    }
    const next = screenWizStep + 1;
    setScreenWizStep(next);
    setScreenWizMax(max => Math.max(max, next));
  }, [editingScreenChat, screenWizStep, personalScreenChatReady, personalPushActive, onNotice]);

  // 換資料項、改標識或關掉精靈：讀到的內容作廢，晚回來的也不再顯示
  const snapshotSeqRef = useRef(0);
  useEffect(() => {
    snapshotSeqRef.current += 1;
    setDataSnapshot(null);
    setDataSnapshotBusy(false);
  }, [editingItem?.id, editingItem?.key]);

  /* 讀取雲端最新快照，驗證上傳鏈路是否打通 */
  const checkDataSnapshot = useCallback(async () => {
    if (!editingItem || dataSnapshotBusy) return;
    const key = sanitizeBridgeDataKey(editingItem.key);
    if (!key) {
      onNotice?.("請先在第②步填寫標識");
      return;
    }
    setDataSnapshotBusy(true);
    const seq = snapshotSeqRef.current;
    try {
      const snapshot = await readBridgeStateSnapshot(config, key);
      if (seq === snapshotSeqRef.current) setDataSnapshot(snapshot ?? "none");
    } catch (err) {
      if (seq === snapshotSeqRef.current) onNotice?.(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === snapshotSeqRef.current) setDataSnapshotBusy(false);
    }
  }, [editingItem, dataSnapshotBusy, config, onNotice]);

  /* 收到過的訊號名去重，供嚮導第②步點選 */
  const feedSignals = useMemo(() => {
    const seen: string[] = [];
    for (const entry of feed) {
      const t = (entry.type || "").trim();
      if (t && !seen.includes(t)) seen.push(t);
      if (seen.length >= 8) break;
    }
    return seen;
  }, [feed]);

  /** 沒複製成功時給人自己選取的內容；金鑰不攤開，只能再試 */
  const [copyFailed, setCopyFailed] = useState<{ text: string; label: string; secret?: boolean } | null>(null);
  const copy = useCallback(async (text: string, label: string, secret?: boolean) => {
    if (!await copyText(text)) { setCopyFailed({ text, label, secret }); return; }
    setCopyFailed(null);
    setCopiedText(text);
    window.setTimeout(() => setCopiedText(current => current === text ? "" : current), 1600);
    onNotice?.(label + "已複製");
  }, [onNotice]);
  /** 要先設好雲端儲存才有的地址和金鑰：還沒設時只給看範例，不能複製 */
  const cloudCode = (text: string, label: string, shown = text, secret = false) => ready ? (
    <div className="rb-code" onClick={() => void copy(text, label, secret)}><code>{shown}</code><span className="rb-copy">複製</span></div>
  ) : (
    <div className="rb-code is-example">
      <code>{secret ? "設好雲端儲存後，金鑰會出現在這裡" : `範例：${text}`}</code>
      <button type="button" className="rb-copy" onClick={() => mascotNavigate("settings", "data")}>去設定</button>
    </div>
  );
  const keyCode = () => cloudCode(`Bearer ${config.key}`, "金鑰", `Bearer ${config.key.slice(0, 12)}……${config.key.slice(-6)}`, true);

  const isExistingRule = editing !== null && rules.some(rule => rule.id === editing.id);

  /* 聯動向導第②步內聯的捷徑教程 */
  const shortcutSteps = (
    <>
      <div className="rb-substep">
        <i>1</i>
        <div className="rb-substep-body">
          <p><b>新建自動化</b>：開啟系統「捷徑」→「自動化」→ 新建，觸發條件按需選擇。</p>
          <div className="rb-kv"><span className="rb-eg">範例</span><span>收到包含“消費”的簡訊時</span></div>
        </div>
      </div>
      <div className="rb-substep">
        <i>2</i>
        <div className="rb-substep-body">
          <p><b>新增操作</b>：選擇「取得 URL 內容」，URL 填寫以下地址：</p>
          {cloudCode(uploadUrl, "地址")}
          <p>貼上後把地址裡的 <b>[檔名]</b> 三個字刪掉，在原位置插入「目前日期」變數，再輕點該變數把日期格式選「自定義」填 <button type="button" className="rb-copychip" onClick={() => copy("yyyyMMddHHmmss", "日期格式")}>yyyyMMddHHmmss</button>，變數後保留 .json——這樣每條資料的檔名都不會重複。</p>
        </div>
      </div>
      <div className="rb-substep">
        <i>3</i>
        <div className="rb-substep-body">
          <p><b>設定請求</b>：展開地址下方的選項，方法選 <b>POST</b>，請求體選 <b>JSON</b>。</p>
          <p>「頭部」新增一項：名稱填 <button type="button" className="rb-copychip" onClick={() => copy("Authorization", "頭部名稱")}>Authorization</button>，值填下方金鑰：</p>
          {keyCode()}
          <p>再到「請求體」裡新增兩個「<b>文本</b>」型別欄位：<b>type</b> 填訊號名（例：duanxin）；<b>payload</b> 填要回傳給小手機的正文（可插入「簡訊正文」等變數）。</p>
          <p className="rb-hint">{"payload 裡可以寫 {{user}}/{{char}} 宏，送達時會自動替換成對應名字。"}</p>
        </div>
      </div>
      <div className="rb-substep">
        <i>4</i>
        <div className="rb-substep-body">
          <p><b>完成</b>：關閉「執行前詢問」並儲存，然後<b>手動執行一次</b>傳送測試資料。</p>
        </div>
      </div>
    </>
  );

  const isExistingShortcut = editingShortcut !== null && shortcutActions.some(item => item.id === editingShortcut.id);

  /* 快捷動作嚮導第⑤步：從引數 Schema 提取鍵名，生成個性化施工清單 */
  const shortcutParamKeys = (() => {
    if (!editingShortcut) return [] as string[];
    const schema = parseBridgeActionParameterSchema(editingShortcut.parameterSchema);
    const properties = schema?.properties;
    return properties && typeof properties === "object" && !Array.isArray(properties)
      ? Object.keys(properties as Record<string, unknown>)
      : [];
  })();

  /* 郵箱驗證互動塊：快捷動作嚮導第③步郵件 tab 使用 */
  const shortcutEmailVerifyBlock = shortcutEmailStatus && !shortcutEmailStatus.providerConfigured ? (
    <p className="rb-hint">伺服器還沒設定 RESEND_API_KEY 與 REALITY_BRIDGE_EMAIL_FROM。</p>
  ) : shortcutEmailStatus?.verified ? (
    <div className="rb-email-verified">
      <span className="rb-email-verified-value">
        <small>已驗證</small>
        <b>{shortcutEmailStatus.recipient}</b>
      </span>
      <button type="button" className="rb-btn ghost rb-email-unlink" disabled={shortcutEmailBusy !== null}
        onClick={() => void removeShortcutEmail()}>
        {shortcutEmailBusy === "remove" ? "解綁中…" : "解綁郵箱"}
      </button>
    </div>
  ) : (
    <>
      <div className="rb-email-form">
        <input type="email" value={shortcutEmailInput} placeholder="你的接收郵箱"
          aria-label="接收郵箱" autoComplete="email" inputMode="email"
          onChange={event => setShortcutEmailInput(event.target.value)} />
        <button type="button"
          className={`rb-btn ghost rb-email-submit${shortcutEmailBusy === "send" ? " is-busy" : shortcutEmailStatus?.verificationExpiresAt ? " is-sent" : ""}`}
          disabled={shortcutEmailBusy !== null || shortcutEmailStatus?.providerConfigured === false}
          onClick={() => void sendShortcutEmailCode()}>
          {shortcutEmailBusy === "send" ? "傳送中…" : shortcutEmailStatus?.verificationExpiresAt ? "重新傳送" : "傳送驗證碼"}
        </button>
      </div>
      {shortcutEmailStatus?.verificationExpiresAt ? (
        <div className="rb-email-form">
          <input inputMode="numeric" maxLength={6} value={shortcutEmailCode} placeholder="六位驗證碼"
            aria-label="六位驗證碼" autoComplete="one-time-code"
            onChange={event => setShortcutEmailCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
          <button type="button"
            className={`rb-btn rb-email-submit${shortcutEmailBusy === "verify" ? " is-busy" : ""}`}
            disabled={shortcutEmailBusy !== null}
            onClick={() => void verifyShortcutEmailCode()}>
            {shortcutEmailBusy === "verify" ? "驗證中…" : "確認驗證"}
          </button>
        </div>
      ) : null}
    </>
  );

  return (
    <div className="reality-bridge-app-shell">
      <div className="reality-bridge-app">
        <header className={`rb-header${closing ? " closing" : ""}`}>
          <button type="button" className="rb-back" onClick={handleClose} aria-label="返回桌面"><BackIcon /></button>
          <h1>iOS現實橋</h1>
          {tab === "history" ? (
            <div className="rb-header-actions">
              {histSec === "feed" && feed.length > 0 ? (
                <button type="button" className="rb-iconbtn rb-trash" onClick={() => setConfirmClear(true)} aria-label="清空接收記錄">{RB_ICON_TRASH}</button>
              ) : null}
              <button
                type="button"
                className="rb-iconbtn"
                onClick={() => void syncNow()}
                disabled={syncing || (histSec === "feed" && !ready)}
                aria-label="重新整理"
              ><span className="rb-refresh" style={{ transform: `rotate(${spinTurns * 360}deg)` }}>{RB_ICON_REFRESH}</span></button>
            </div>
          ) : (
            <div className="rb-header-actions">
              <button
                type="button"
                className="rb-iconbtn rb-add"
                disabled={mainSec === "screen" && Boolean(screenChat.characterId)}
                aria-label={mainSec === "rules" ? "新建聯動" : mainSec === "shortcuts" ? "新建快捷動作" : mainSec === "queries" ? "新建資料項" : screenChat.characterId ? "螢幕速聊已設定" : "設定螢幕速聊"}
                onClick={() => {
                  if (mainSec === "rules") openRuleEditor(newRule(), false);
                  else if (mainSec === "shortcuts") openShortcutEditor(newShortcutAction(), false);
                  else if (mainSec === "queries") openDataItemEditor(newDataItem(), false);
                  else openScreenChatEditor(false);
                }}
              >＋</button>
              <button type="button" className="rb-iconbtn" onClick={() => setMenuOpen(true)} aria-label="橋接設定">{RB_ICON_DOTS}</button>
            </div>
          )}
        </header>

        {tab === "history" ? (
          <div className="rb-chipbar rb-fixedbar">
            <div className="rb-chips">
              <button type="button" className={`rb-chip${histSec === "feed" ? " active" : ""}`} onClick={() => setHistSec("feed")}>最近收到</button>
              <button type="button" className={`rb-chip${histSec === "commands" ? " active" : ""}`} onClick={() => setHistSec("commands")}>最近捷徑</button>
            </div>
          </div>
        ) : null}

        <div className="rb-body">
          {tab === "main" ? (
            <section>
              <div className="rb-tiles">
                <div className="rb-tile"><i>雲端儲存</i><b className={ready ? "ok" : "warn"}>{ready ? "已連線" : "還沒設定"}</b></div>
                <div className="rb-tile"><i>今日收到</i><b>{feed.filter(entry => isToday(entry.receivedAt)).length} 條</b></div>
                <div className="rb-tile"><i>聯動啟用</i><b>{rules.filter(rule => rule.enabled).length} / {rules.length}</b></div>
              </div>
              {!ready ? (
                <p className="rb-hint" style={{ padding: "8px 4px 0" }}>請前往「設定 → 資料管理 → 雲端備份」填寫 Supabase 設定；現實橋與雲端備份共用同一儲存空間。</p>
              ) : null}

            </section>
          ) : null}

          {tab === "history" ? (
            <section>
              {histSec === "feed" ? (
                <>
                  {feed.length === 0 ? (
                    <div className="rb-empty">
                      <b>還沒有收到資料</b>
                      <p>在「設定」頁新建聯動，嚮導會帶你完成捷徑設定；執行一次後點右上角重新整理。</p>
                      <button type="button" className="rb-btn" onClick={() => { setMainSec("rules"); setTab("main"); }}>去建立聯動</button>
                    </div>
                  ) : feed.slice(0, 20).map(entry => (
                    <div key={entry.id + entry.receivedAt} className="rb-card rb-feed-item">
                      <div className="rb-feed-head">
                        <span className="rb-type">{entry.type}</span>
                        <span className="rb-time">{fmtTime(entry.receivedAt)}</span>
                      </div>
                      <p className="rb-payload">{(entry.processed || entry.payload).slice(0, 120)}</p>
                      <p className="rb-meta">{entry.actions.join("、")}{entry.error ? ` · 出了點問題：${entry.error}` : ""}</p>
                    </div>
                  ))}
                </>
              ) : (
                recentCommands.length === 0 ? (
                  <div className="rb-empty">
                    <b>{commandsError ? "讀不到呼叫記錄" : "還沒有呼叫記錄"}</b>
                    <p>{commandsError || "角色呼叫快捷動作後，這裡會顯示每條命令的執行狀態。"}</p>
                  </div>
                ) : (<>
                  {commandsError ? <p className="rb-hint">{commandsError}</p> : null}
                  {recentCommands.map(command => (
                    <div className="rb-card rb-feed-item" key={command.id}>
                      <div className="rb-feed-head">
                        <span className="rb-type">{command.deliveryMode === "email" ? "郵件" : "推送"}</span>
                        <span className="rb-time">{fmtTime(command.createdAt)}</span>
                      </div>
                      <p className="rb-payload rb-cmd-name">
                        {command.actionName}
                        <span className={`rb-cmd-mark ${command.status}`} title={shortcutStatusLabel(command.status)} aria-label={shortcutStatusLabel(command.status)}>
                          {command.status === "succeeded" ? RB_ICON_CHECK
                            : command.status === "failed" || command.status === "expired" || command.status === "cancelled" ? RB_ICON_CROSS
                            : RB_ICON_CLOCK}
                        </span>
                      </p>
                    </div>
                  ))}
                </>)
              )}
            </section>
          ) : null}

          {tab === "main" ? (
            <section>
              <>
                  <div className="rb-chipbar">
                    <div className="rb-chips">
                      <button type="button" className={`rb-chip${mainSec === "rules" ? " active" : ""}`} onClick={() => setMainSec("rules")}>自動聯動</button>
                      <button type="button" className={`rb-chip${mainSec === "shortcuts" ? " active" : ""}`} onClick={() => setMainSec("shortcuts")}>快捷動作</button>
                      <button type="button" className={`rb-chip${mainSec === "queries" ? " active" : ""}`} onClick={() => setMainSec("queries")}>主動查詢</button>
                      <button type="button" className={`rb-chip${mainSec === "screen" ? " active" : ""}`} onClick={() => setMainSec("screen")}>螢幕速聊</button>
                    </div>
                  </div>
                  {mainSec === "rules" ? (rules.length === 0 ? (
                    <div className="rb-empty">
                      <b>還沒有聯動</b>
                      <p>聯動會在收到指定訊號時自動執行動作，例如收到銀行簡訊時告知角色並等待回覆。</p>
                      <button type="button" className="rb-btn" onClick={() => openRuleEditor(newRule(), false)}>新建聯動</button>
                    </div>
                  ) : (
                    <div className="rb-grid">
                      {rules.map(rule => {
                        const lastRun = getBridgeRuleLastRunAt(rule.id);
                        const fired = rule.enabled && lastRun > 0 && Date.now() - lastRun < 10 * 60_000;
                        return (
                          <div
                            key={rule.id}
                            className={`rb-rcard${rule.enabled ? "" : " off"}`}
                            onClick={() => openRuleEditor({ ...rule, process: { ...rule.process }, actions: { ...rule.actions } }, true)}
                          >
                            <div className="rb-rtop">
                              <span className="rb-icchip">{ruleIcon(rule)}</span>
                              {fired ? <span className="rb-fired-tag">{fmtHM(lastRun)} 已觸發</span> : null}
                            </div>
                            <b>{rule.name || `當收到「${rule.matchType}」`}</b>
                            <p className="rb-rsum">{summarize(rule)}</p>
                            <div className="rb-rfoot">
                              <span className="rb-rstate">{rule.enabled ? "開啟" : "已停用"}</span>
                              <button
                                type="button"
                                className={`rb-switch small ${rule.enabled ? "on" : ""}`}
                                onClick={event => {
                                  event.stopPropagation();
                                  persistRules(rules.map(r => r.id === rule.id ? { ...r, enabled: !r.enabled } : r));
                                }}
                                aria-label="啟用聯動"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )) : null}

                  {mainSec === "shortcuts" ? (shortcutActions.length === 0 ? (
                    <div className="rb-empty">
                      <b>還沒有快捷動作</b>
                      <p>把角色工具綁定到你已有的 iOS 捷徑。角色呼叫時會發系統通知，輕點後執行。</p>
                      <button type="button" className="rb-btn" onClick={() => openShortcutEditor(newShortcutAction(), false)}>新建快捷動作</button>
                    </div>
                  ) : (
                    <div className="rb-grid">
                      {shortcutActions.map(action => (
                        <div key={action.id} className={`rb-rcard${action.enabled ? "" : " off"}`}
                          onClick={() => openShortcutEditor({ ...action }, true)}>
                          <div className="rb-rtop">
                            <span className="rb-icchip">{RB_ICON_PHONE}</span>
                            <span className="rb-type">{action.deliveryMode === "email" ? "郵件自動" : "通知點選"}</span>
                          </div>
                          <b>{action.name}</b>
                          <p className="rb-rsum">{action.shortcutName} · {action.description}</p>
                          <div className="rb-rfoot">
                            <span className="rb-rstate">{action.resultMode === "none" ? "不等待結果" : action.resultMode === "image" ? "回傳圖片" : "回傳文字"}</span>
                            <button
                              type="button"
                              className={`rb-switch small ${action.enabled ? "on" : ""}`}
                              onClick={event => {
                                event.stopPropagation();
                                persistShortcutActions(shortcutActions.map(item => item.id === action.id ? { ...item, enabled: !item.enabled } : item));
                              }}
                              aria-label="啟用快捷動作"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )) : null}

                  {mainSec === "queries" ? (dataItems.length === 0 ? (
                    <div className="rb-empty">
                      <b>還沒有資料項</b>
                      <p>定義資料項後，角色即可查詢手機的即時狀態，需配合捷徑定期上傳，設定方法見教學。</p>
                      <button type="button" className="rb-btn" onClick={() => openDataItemEditor(newDataItem(), false)}>新建資料項</button>
                    </div>
                  ) : (
                    <>
                      <div className="rb-grid">
                        {dataItems.map(item => (
                          <div key={item.id} className="rb-rcard" onClick={() => openDataItemEditor({ ...item }, true)}>
                            <div className="rb-rtop">
                              <span className="rb-type">{item.key}</span>
                            </div>
                            <b>{item.name}</b>
                            <p className="rb-rsum">{item.description || "（未填寫說明）"}</p>
                            <div className="rb-rfoot">
                              <button type="button" className="rb-link" onClick={event => { event.stopPropagation(); if (ready) void copy(stateUrl(item.key), "上傳地址"); else mascotNavigate("settings", "data"); }}>{ready ? "複製上傳地址" : "先設好雲端儲存"}</button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </>
                  )) : null}

                  {mainSec === "screen" ? (
                    screenChat.characterId ? (
                      <div className="rb-grid">
                        <div className={`rb-rcard${screenChat.enabled ? "" : " off"}`} onClick={() => openScreenChatEditor(true)}>
                          <div className="rb-rtop">
                            <span className="rb-icchip">{RB_ICON_CHAT}</span>
                            <span className="rb-type">{personalScreenChatReady ? "個人雲已連線" : "需要更新個人雲"}</span>
                          </div>
                          <b>螢幕速聊</b>
                          <p className="rb-rsum">雙擊懸浮球，把目前螢幕交給 {charName(screenChat.characterId)}，並在系統彈窗裡連續聊天。</p>
                          <div className="rb-rfoot">
                            <span className="rb-rstate">{screenChat.enabled ? "開啟" : "已停用"}</span>
                            <button
                              type="button"
                              className={`rb-switch small ${screenChat.enabled ? "on" : ""}`}
                              onClick={event => {
                                event.stopPropagation();
                                if (!screenChat.enabled && !personalScreenChatReady) {
                                  onNotice?.(personalPushActive ? "請先重新部署最新版個人雲" : "請先部署個人雲");
                                  return;
                                }
                                updateScreenChat({ enabled: !screenChat.enabled });
                              }}
                              aria-label={screenChat.enabled ? "停用螢幕速聊" : "啟用螢幕速聊"}
                            />
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="rb-empty">
                        <b>還沒設定螢幕速聊</b>
                        <p>雙擊 iPhone 懸浮球，把目前螢幕發給角色，並直接在系統彈窗裡連續聊天。</p>
                        <button type="button" className="rb-btn" onClick={() => openScreenChatEditor(false)}>開始設定</button>
                      </div>
                    )
                  ) : null}
              </>
            </section>
          ) : null}

        </div>

        {confirmClear ? (
          <div className="rb-modal-mask rb-menu-mask" onClick={() => setConfirmClear(false)}>
            <div className="rb-modal rb-glass-modal" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">清空接收記錄？</b>
              <p className="rb-help">只刪除本機流水列表；已執行的動作（寫入的訊息、記憶、日曆）不受影響。</p>
              <div className="rb-editor-btns">
                <button type="button" className="rb-btn ghost" onClick={() => setConfirmClear(false)}>取消</button>
                <button type="button" className="rb-btn ghost danger" onClick={() => {
                  clearBridgeFeed();
                  setFeed([]);
                  setConfirmClear(false);
                  onNotice?.("接收記錄已清空");
                }}>清空</button>
              </div>
            </div>
          </div>
        ) : null}

        {menuOpen ? (
          <div className="rb-modal-mask rb-menu-mask" onClick={() => setMenuOpen(false)}>
            <div className="rb-modal rb-glass-modal" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">橋接設定</b>
              <div className="rb-main-row">
                <span className="rb-icchip">{RB_ICON_PHONE}</span>
                <div className="rb-main-text">
                  <b>接收捷徑訊息</b>
                  <p>{ready ? "應用開啟或後台保活期間自動接收" : "請先設定雲端儲存（設定 → 資料管理 → 雲端備份）"}</p>
                </div>
                <button
                  type="button"
                  className={`rb-switch ${settings.enabled ? "on" : ""}`}
                  onClick={() => updateSettings({ enabled: !settings.enabled })}
                  aria-label="接收捷徑訊息"
                />
              </div>
              {settings.enabled ? (
                <div className="rb-freq">
                  {FREQ_OPTIONS.map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      className={settings.pollSeconds === opt.value ? "sel" : ""}
                      onClick={() => updateSettings({ pollSeconds: opt.value })}
                    >{opt.label}</button>
                  ))}
                </div>
              ) : null}
              <div className="rb-main-row">
                <span className="rb-icchip">{RB_ICON_BROADCAST}</span>
                <div className="rb-main-text">
                  <b>允許自訂 App 接收每筆資料</b>
                  <p>收到的每筆資料都轉給有申請接收的自訂 App</p>
                </div>
                <button
                  type="button"
                  className={`rb-switch ${settings.broadcastToApps ? "on" : ""}`}
                  onClick={() => updateSettings({ broadcastToApps: !settings.broadcastToApps })}
                  aria-label="允許自訂 App 接收每筆資料"
                />
              </div>
            </div>
          </div>
        ) : null}

        {editing ? (
          <div className="rb-modal-mask" onClick={() => leaveWizard(editing, () => setEditing(null))}>
          <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
            <b className="rb-modal-title">{isExistingRule ? "編輯聯動" : "新建聯動"}</b>

            <div className="rb-wiz-steps">
              {[1, 2, 3, 4, 5, 6].map(n => (
                <Fragment key={n}>
                  {n > 1 ? <i className={`rb-wiz-line${n <= wizMax ? " done" : ""}`} /> : null}
                  <button
                    type="button"
                    className={`rb-wiz-dot${n === wizStep ? " cur" : n < wizStep ? " done" : ""}`}
                    disabled={!isExistingRule && n > wizMax}
                    onClick={() => setWizStep(n)}
                    aria-label={`第${n}步 ${WIZ_STEP_NAMES[n - 1]}`}
                  >{n < wizStep ? RB_ICON_CHECK : n}</button>
                </Fragment>
              ))}
            </div>
            <p className="rb-wiz-label">{WIZ_STEP_NAMES[wizStep - 1]}</p>

            {wizStep === 1 ? (
              <div className="rb-wiz-page">
                <p className="rb-wiz-intro">聯動的作用：當 iPhone 發來某個訊號時，自動執行你安排好的動作。開始前先確認資料管道已接通。</p>
                {ready ? (
                  <div className="rb-wiz-ok">{RB_ICON_CHECK}雲端儲存已連線，這一步自動完成</div>
                ) : (
                  <>
                    <div className="rb-wiz-warn">還沒設定雲端儲存</div>
                    <p className="rb-help">前往「設定 → 資料管理 → 雲端備份」填寫 Supabase 專案地址與金鑰。現實橋與雲端備份共用同一個儲存空間，無需重複設定。</p>
                  </>
                )}
                <p className="rb-hint">iPhone 那頭還需要一個負責上傳資料的捷徑；如果還沒建立，下一步會給你指引。</p>
              </div>
            ) : null}

            {wizStep === 2 ? (
              <div className="rb-wiz-page">
                {feedSignals.length > 0 ? (
                  <>
                    <div className="rb-wiz-ok">{RB_ICON_CHECK}已收到過訊號，說明捷徑在正常工作，可直接下一步</div>
                    <details className="rb-more">
                      <summary>需要再建一條捷徑？展開教學</summary>
                      <div className="rb-more-body">{shortcutSteps}</div>
                    </details>
                  </>
                ) : (
                  <>
                    <p className="rb-wiz-tip">在 iPhone 的「捷徑」裡建立一個上傳資料的自動化：</p>
                    {shortcutSteps}
                    <p className="rb-hint">建立好後手動執行一次傳送測試資料，下一步就能直接點選它的訊號名。</p>
                  </>
                )}
                <details className="rb-more">
                  <summary>可選：離線增強（小手機關著也能觸發）</summary>
                  <div className="rb-more-body">
                    <p className="rb-hint">在這條自動化的「取得 URL 內容」（上傳資料）之後，<b>再新增一個「取得 URL 內容」</b>，以 GET 方法請求以下地址（無需任何頭部與請求體）。加上後，小手機完全關閉時，帶「讓TA回話」的聯動會由伺服器代為執行、回覆通過系統通知推送；小手機線上時伺服器自動讓位，沒有任何副作用。</p>
                    {wakeUrl ? (
                      <div className="rb-code" onClick={() => copy(wakeUrl, "喚醒地址")}><code>{wakeUrl}</code><span className="rb-copy">複製</span></div>
                    ) : (
                      <p className="rb-hint">（登入帳號後這裡會生成你的專屬喚醒地址）</p>
                    )}
                    <p className="rb-hint">前提：聊天設定已開啟「離線推送」。喚醒地址含你的專屬權杖，請勿分享。</p>
                  </div>
                </details>
              </div>
            ) : null}

            {wizStep === 3 ? (
            <div className="rb-wiz-page">
            {feedSignals.length > 0 ? (
              <>
                <p className="rb-wiz-tip">從最近收到過的訊號裡點選，保證和捷徑那頭一致：</p>
                <div className="rb-signal-chips">
                  {feedSignals.map(signal => (
                    <button
                      key={signal}
                      type="button"
                      className={`rb-signal-chip${editing.matchType === signal ? " sel" : ""}`}
                      onClick={() => setEditing({ ...editing, matchType: signal })}
                    >{signal}</button>
                  ))}
                </div>
              </>
            ) : (
              <p className="rb-help">還沒收到過訊號。回上一步照教學建立捷徑，並在 iPhone 上手動執行一次。</p>
            )}
            <button type="button" className="rb-btn ghost" disabled={syncing || !ready} onClick={() => void syncNow()}>
              {syncing ? "正在重新整理…" : "剛發了測試資料？點此重新整理"}
            </button>
            <label>訊號名
              <input value={editing.matchType} maxLength={60} placeholder="例如 duanxin（要和捷徑裡填的一致）"
                onChange={event => setEditing({ ...editing, matchType: event.target.value })} />
            </label>
            <p className="rb-hint">訊號名是你給這類訊息起的名字。填 * 表示什麼訊息都算。</p>
            <label>觸發間隔
              <select
                value={editing.cooldownMinutes ?? 0}
                onChange={event => setEditing({ ...editing, cooldownMinutes: Number(event.target.value) || 0 })}
              >
                <option value={0}>不限制，每次都觸發</option>
                <option value={5}>5 分鐘內只觸發一次</option>
                <option value={15}>15 分鐘內只觸發一次</option>
                <option value={30}>30 分鐘內只觸發一次</option>
                <option value={60}>1 小時內只觸發一次</option>
                <option value={180}>3 小時內只觸發一次</option>
                <option value={720}>12 小時內只觸發一次</option>
                <option value={1440}>24 小時內只觸發一次</option>
              </select>
            </label>
            <p className="rb-hint">短時間反覆收到同一訊號（比如一小時內多次開啟某個 APP）時，間隔內的重複訊息只存檔，不再打擾角色。</p>
            </div>
            ) : null}

            {wizStep === 4 ? (
            <div className="rb-wiz-page">
            <p className="rb-wiz-tip">收到的原始內容（比如整條簡訊）交給角色前，可以先加工一下：</p>
            <div className="rb-seg">
              {([["raw", "原樣使用"], ["template", "套個句式"], ["ai", "AI 先處理"]] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  className={editing.process.mode === mode ? "sel" : ""}
                  onClick={() => setEditing({ ...editing, process: { ...editing.process, mode } })}
                >{label}</button>
              ))}
            </div>
            {editing.process.mode === "template" ? (
              <label>句式（{"{payload}"} 代表收到的內容）
                <input value={editing.process.template ?? ""} placeholder="例：我今天走了 {payload} 步"
                  onChange={event => setEditing({ ...editing, process: { ...editing.process, template: event.target.value } })} />
              </label>
            ) : null}
            {editing.process.mode === "ai" ? (
              <label>告訴 AI 怎麼處理
                <textarea value={editing.process.prompt ?? ""} rows={2} placeholder="例：把這條銀行簡訊濃縮成「花了多少錢、在哪花的」一句話"
                  onChange={event => setEditing({ ...editing, process: { ...editing.process, prompt: event.target.value } })} />
              </label>
            ) : null}
            </div>
            ) : null}

            {wizStep === 5 ? (
            <div className="rb-wiz-page">
            <p className="rb-wiz-tip">收到訊號後要做的事，可多選：</p>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.chat}
                  onChange={event => setEditing({
                    ...editing,
                    actions: {
                      ...editing.actions,
                      chat: event.target.checked
                        ? { characterId: characters[0]?.id ?? "", role: "user", requestReply: true }
                        : undefined,
                    },
                  })} />
                告訴一個角色
              </label>
              {editing.actions.chat ? (
                <div className="rb-action-body grid2">
                  <select value={editing.actions.chat.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, chat: { ...editing.actions.chat!, characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  {(editing.actions.chat.historyRole || editing.actions.chat.role) !== "assistant" ? (
                    <label className="rb-check small">
                      <input type="checkbox" checked={editing.actions.chat.requestReply}
                        onChange={event => setEditing({ ...editing, actions: { ...editing.actions, chat: { ...editing.actions.chat!, requestReply: event.target.checked } } })} />
                      讓TA回話
                    </label>
                  ) : <span aria-hidden="true" />}
                  <select value={editing.actions.chat.role}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, chat: { ...editing.actions.chat!, role: event.target.value as "user" | "assistant" | "system" } } })}>
                    <option value="user">顯示為我說的</option>
                    <option value="assistant">顯示為TA說的</option>
                    <option value="system">顯示為旁白小字</option>
                  </select>
                  <select value={editing.actions.chat.historyRole ?? ""}
                    onChange={event => setEditing({
                      ...editing,
                      actions: {
                        ...editing.actions,
                        chat: {
                          ...editing.actions.chat!,
                          historyRole: (event.target.value || undefined) as "user" | "assistant" | "system" | undefined,
                        },
                      },
                    })}>
                    <option value="">TA記成：跟顯示一致</option>
                    <option value="user">TA記成：我說的話</option>
                    <option value="assistant">TA記成：自己說的話</option>
                    <option value="system">TA記成：發生的事件</option>
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.memory}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, memory: event.target.checked ? { characterId: characters[0]?.id ?? "", type: "long_term" } : undefined },
                  })} />
                讓角色記住這件事
              </label>
              {editing.actions.memory ? (
                <div className="rb-action-body grid2">
                  <select value={editing.actions.memory.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, memory: { ...editing.actions.memory!, characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <select value={editing.actions.memory.type}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, memory: { ...editing.actions.memory!, type: event.target.value as "long_term" | "core" } } })}>
                    <option value="long_term">普通記憶</option>
                    <option value="core">重要記憶</option>
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.timeline}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, timeline: event.target.checked ? { characterId: characters[0]?.id ?? "" } : undefined },
                  })} />
                記入和角色的短期記憶
              </label>
              {editing.actions.timeline ? (
                <div className="rb-action-body grid2">
                  <select value={editing.actions.timeline.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, timeline: { characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.card}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, card: event.target.checked ? { characterId: characters[0]?.id ?? "" } : undefined },
                  })} />
                做成卡片發到聊天裡
              </label>
              {editing.actions.card ? (
                <div className="rb-action-body">
                  <select value={editing.actions.card.characterId}
                    onChange={event => setEditing({ ...editing, actions: { ...editing.actions, card: { characterId: event.target.value } } })}>
                    {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.calendar}
                  onChange={event => setEditing({
                    ...editing,
                    actions: { ...editing.actions, calendar: event.target.checked ? { direction: "future" as const, durationMinutes: 60 } : undefined },
                  })} />
                記到今天的日曆上
              </label>
              {editing.actions.calendar ? (
                <div className="rb-action-body grid2">
                  <select
                    value={editing.actions.calendar.direction ?? "future"}
                    onChange={event => setEditing({
                      ...editing,
                      actions: { ...editing.actions, calendar: { ...editing.actions.calendar!, direction: event.target.value === "past" ? "past" : "future", durationMinutes: editing.actions.calendar!.durationMinutes ?? 60 } },
                    })}
                  >
                    <option value="past">記錄剛過去的</option>
                    <option value="future">記錄接下來的</option>
                  </select>
                  <select
                    value={editing.actions.calendar.durationMinutes ?? 60}
                    onChange={event => setEditing({
                      ...editing,
                      actions: { ...editing.actions, calendar: { ...editing.actions.calendar!, direction: editing.actions.calendar!.direction ?? "future", durationMinutes: Number(event.target.value) || 60 } },
                    })}
                  >
                    <option value={15}>15 分鐘</option>
                    <option value={30}>30 分鐘</option>
                    <option value={60}>1 小時</option>
                    <option value={90}>1.5 小時</option>
                    <option value={120}>2 小時</option>
                    <option value={180}>3 小時</option>
                  </select>
                  {characters.length > 0 && (editing.actions.calendar.characterId || !bridgeCharacterId(editing.actions)) ? (
                    <label className="rb-cal-who">{"標題裡的 {{char}} 是誰"}
                      <select value={editing.actions.calendar.characterId ?? ""}
                        onChange={event => setEditing({ ...editing, actions: { ...editing.actions, calendar: { ...editing.actions.calendar!, characterId: event.target.value || undefined } } })}>
                        <option value="">不指定（寫成「角色」）</option>
                        {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="rb-action">
              <label className="rb-check">
                <input type="checkbox" checked={!!editing.actions.shortcut}
                  onChange={event => setEditing({
                    ...editing,
                    actions: {
                      ...editing.actions,
                      shortcut: event.target.checked
                        ? { actionId: shortcutActions.find(item => item.enabled && item.deliveryMode !== "email")?.id ?? "" }
                        : undefined,
                    },
                  })} />
                執行一個快捷動作
              </label>
              {editing.actions.shortcut ? (
                <div className="rb-action-body">
                  {shortcutActions.some(item => item.enabled && item.deliveryMode !== "email") ? (
                    <>
                      <select value={editing.actions.shortcut.actionId}
                        onChange={event => setEditing({ ...editing, actions: { ...editing.actions, shortcut: { actionId: event.target.value } } })}>
                        {shortcutActions.filter(item => item.enabled && item.deliveryMode !== "email").map(item => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                      <p className="rb-help">命中時發出該快捷動作的執行通知，點通知即執行；App 被殺時由個人雲代發。</p>
                    </>
                  ) : (
                    <p className="rb-help">還沒有可用的推送類快捷動作——先到「快捷動作」頁建立一個。</p>
                  )}
                </div>
              ) : null}
            </div>

            </div>
            ) : null}

            {wizStep === 6 ? (
              <div className="rb-wiz-page">
                <div className="rb-wiz-summary">
                  <b>{(editing.name !== autoRuleName(rules.find(rule => rule.id === editing.id)?.matchType ?? "") && editing.name.trim()) || `當收到「${editing.matchType.trim() || "……"}」`}</b>
                  <p>{summarize(editing)}</p>
                </div>
                <p className="rb-help">儲存後，在 iPhone 上執行一次對應的捷徑，再到「歷史」頁點右上角重新整理；看到這條資料出現，說明聯動已經生效。</p>
                {isExistingRule ? (
                  <button
                    type="button"
                    className="rb-del-link"
                    onClick={() => setConfirmDelete({
                      title: "刪除這條聯動？",
                      message: `「${editing.name.trim() || editing.matchType.trim() || "未命名"}」刪掉後無法復原；已收到的記錄不受影響。`,
                      onConfirm: () => {
                        persistRules(rules.filter(rule => rule.id !== editing.id));
                        setEditing(null);
                        onNotice?.("聯動已刪除");
                      },
                    })}
                  >刪除這條聯動</button>
                ) : null}
              </div>
            ) : null}

            <div className="rb-wiz-nav">
              {wizStep > 1 ? (
                <button type="button" className="rb-wiz-back" onClick={() => setWizStep(wizStep - 1)} aria-label="上一步">{RB_ICON_CHEVRON}</button>
              ) : null}
              <button
                type="button"
                className={`rb-wiz-next${wizStep === 3 && !editing.matchType.trim() ? " dim" : ""}`}
                onClick={wizNext}
                aria-label={wizStep === 6 ? "儲存聯動" : "下一步"}
              >{wizStep === 6 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
            </div>
          </div>
          </div>
        ) : null}

        {editingShortcut ? (
          <div className="rb-modal-mask" onClick={() => leaveWizard(editingShortcut, () => setEditingShortcut(null))}>
            <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">{isExistingShortcut ? "編輯快捷動作" : "新建快捷動作"}</b>

              <div className="rb-wiz-steps">
                {[1, 2, 3, 4, 5, 6].map(n => (
                  <Fragment key={n}>
                    {n > 1 ? <i className={`rb-wiz-line${n <= swizMax ? " done" : ""}`} /> : null}
                    <button
                      type="button"
                      className={`rb-wiz-dot${n === swizStep ? " cur" : n < swizStep ? " done" : ""}`}
                      disabled={!isExistingShortcut && n > swizMax}
                      onClick={() => setSwizStep(n)}
                      aria-label={`第${n}步 ${SWIZ_STEP_NAMES[n - 1]}`}
                    >{n < swizStep ? RB_ICON_CHECK : n}</button>
                  </Fragment>
                ))}
              </div>
              <p className="rb-wiz-label">{SWIZ_STEP_NAMES[swizStep - 1]}</p>

              {swizStep === 1 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">快捷動作是角色的「手」：角色呼叫工具後，你的 iPhone 彈出系統通知，輕點即執行對應的捷徑，還可以把結果回傳給角色。</p>
                  {ready ? (
                    <div className="rb-wiz-ok">{RB_ICON_CHECK}雲端儲存已連線，這一步自動完成</div>
                  ) : (
                    <>
                      <div className="rb-wiz-warn">還沒設定雲端儲存</div>
                      <p className="rb-help">前往「設定 → 資料管理 → 雲端備份」填寫 Supabase 專案地址與金鑰。</p>
                    </>
                  )}
                </div>
              ) : null}

              {swizStep === 2 ? (
                <div className="rb-wiz-page">
                  <label>工具名稱（角色看到的動作名）
                    <input value={editingShortcut.name} maxLength={30} placeholder="例如：開啟微信並截圖"
                      onChange={event => {
                        const value = event.target.value;
                        const follows = !editingShortcut.shortcutName.trim() || editingShortcut.shortcutName === editingShortcut.name;
                        setEditingShortcut({ ...editingShortcut, name: value, shortcutName: follows ? value : editingShortcut.shortcutName });
                      }} />
                  </label>
                  <label>用途說明（告訴角色何時呼叫）
                    <textarea value={editingShortcut.description} rows={3} maxLength={300}
                      placeholder="例如：使用者允許時開啟微信，等待指定秒數後截圖，並把圖片回傳"
                      onChange={event => setEditingShortcut({ ...editingShortcut, description: event.target.value })} />
                  </label>
                  <p className="rb-hint">用途說明會進入角色的工具列表，是角色判斷「什麼時候該用它」的唯一依據，寫得越具體越好。</p>
                </div>
              ) : null}

              {swizStep === 3 ? (
                <div className="rb-wiz-page">
                  <div className="rb-seg">
                    <button type="button" className={editingShortcut.deliveryMode === "push" ? "sel" : ""}
                      onClick={() => setEditingShortcut({ ...editingShortcut, deliveryMode: "push" })}>系統通知</button>
                    <button type="button" className={editingShortcut.deliveryMode === "email" ? "sel" : ""}
                      onClick={() => setEditingShortcut({ ...editingShortcut, deliveryMode: "email" })}>郵件自動（實驗）</button>
                  </div>
                  {editingShortcut.deliveryMode === "push" ? (
                    <>
                      <p className="rb-help">角色呼叫後，你的 iPhone 彈出系統通知，輕點通知即執行對應的捷徑。</p>
                      <p className="rb-hint">前提：小手機已新增到 iPhone 主螢幕，並在聊天設定中開啟「離線推送」。</p>
                    </>
                  ) : (
                    <>
                      <p className="rb-help">收到觸發郵件時由 iOS 自動化「立即執行」，全程無需點按。實驗功能：首次執行可能仍要求權限，鎖屏下部分動作可能受 iOS 限制。</p>
                      <p className="rb-hint">郵件只是動作的觸發通道：角色說的話仍走離線推送送達，所以離線推送要保持開啟，否則 App 關著時這條動作也不會被觸發。</p>
                      <p className="rb-wiz-tip">驗證 iPhone「郵件」App 裡能即時收信的郵箱（僅 iCloud / Exchange 支援即時推送）：</p>
                      {shortcutEmailVerifyBlock}
                      <p className="rb-hint">還要把發件人 <button type="button" className="rb-copychip" onClick={() => copy(shortcutEmailStatus?.senderAddress || "bridge@notify.floatbubble.top", "發件人地址")}>{shortcutEmailStatus?.senderAddress || "bridge@notify.floatbubble.top"}</button> 加入郵箱白名單，防止觸發郵件進垃圾箱、自動化收不到。</p>
                      <details className="rb-more">
                        <summary>郵箱怎麼開通 / 白名單怎麼設</summary>
                        <div className="rb-more-body">
                          <p className="rb-hint"><b>iCloud 郵箱（推薦）</b>：設定 → 頂部你的名字 → iCloud → 開啟“iCloud 郵件”，按提示建立 @icloud.com 地址（建立一次永久使用）。國區 Apple ID 同樣支援，只是預設沒開通。</p>
                          <p className="rb-hint"><b>QQ 郵箱（Exchange 方式）</b>：先在 QQ 郵箱 App/網頁「設定 → 帳戶」開啟服務並生成<b>授權碼</b>；再到 iPhone「設定 → 郵件 → 帳戶 → 新增帳戶 → Microsoft Exchange」，郵箱填 QQ 郵箱地址，密碼填<b>授權碼</b>（不是 QQ 密碼），伺服器填 ex.qq.com。用“其他(IMAP)”方式新增的郵箱最長 15 分鐘才收一次信，會慢到超時。</p>
                          <p className="rb-hint"><b>白名單</b>：QQ 郵箱在「設定 → 反垃圾 → 設定郵件地址白名單」添加發件人；iCloud 把發件人存入“通訊錄”，或在“垃圾郵件”資料夾裡把誤判的信標記為“非垃圾郵件”。</p>
                        </div>
                      </details>
                    </>
                  )}
                </div>
              ) : null}

              {swizStep === 4 ? (
                <div className="rb-wiz-page">
                  <fieldset className="rb-fieldset">
                    <legend>需要角色輸出的捷徑執行參數（文本/數字）</legend>
                    <p className="rb-hint">例如：讓角色輸出要傳送到你真實手機備忘錄的文字——參數名：memo，型別：文本，參數描述：要寫入備忘錄的內容。不需要參數就保持為空。</p>
                    {paramAdvanced ? (
                      <>
                        <textarea className="rb-schema-input" value={editingShortcut.parameterSchema} rows={7} maxLength={8000}
                          aria-label="參數 JSON Schema"
                          onChange={event => setEditingShortcut({ ...editingShortcut, parameterSchema: event.target.value })} />
                        <p className="rb-hint">高階模式：直接編輯 JSON Schema。
                          <button type="button" className="rb-link" onClick={() => {
                            const rows = parseShortcutParamRows(editingShortcut.parameterSchema);
                            if (rows === null) { onNotice?.("目前 JSON 結構較複雜，無法轉為簡易清單"); return; }
                            setParamRows(rows);
                            setParamAdvanced(false);
                          }}>返回簡易模式</button>
                        </p>
                      </>
                    ) : (
                      <>
                        {paramRows.map((row, index) => (
                          <div className="rb-param-row" key={index}>
                            <input className="rb-param-key" value={row.key} maxLength={40} placeholder="參數名（英文）"
                              onChange={event => {
                                const value = event.target.value.replace(/[^a-zA-Z0-9_]/g, "");
                                const rows = paramRows.map((r, i) => i === index ? { ...r, key: value } : r);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows, editingShortcut.parameterSchema) });
                              }} />
                            <select value={row.type}
                              onChange={event => {
                                const value = (event.target.value === "number" ? "number" : "string") as ShortcutParamRow["type"];
                                const rows = paramRows.map((r, i) => i === index ? { ...r, type: value } : r);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows, editingShortcut.parameterSchema) });
                              }}>
                              <option value="string">文本</option>
                              <option value="number">數字</option>
                            </select>
                            <input className="rb-param-desc" value={row.description} maxLength={120} placeholder="參數描述"
                              onChange={event => {
                                const rows = paramRows.map((r, i) => i === index ? { ...r, description: event.target.value } : r);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows, editingShortcut.parameterSchema) });
                              }} />
                            <button type="button" className="rb-param-remove" aria-label="刪除參數"
                              onClick={() => {
                                const rows = paramRows.filter((_, i) => i !== index);
                                setParamRows(rows);
                                setEditingShortcut({ ...editingShortcut, parameterSchema: buildShortcutParamSchema(rows, editingShortcut.parameterSchema) });
                              }}>−</button>
                          </div>
                        ))}
                        <button type="button" className="rb-btn rb-param-add" onClick={() => {
                          const rows = [...paramRows, { key: "", type: "string" as const, description: "" }];
                          setParamRows(rows);
                        }}>＋ 新增參數</button>
                        <p className="rb-hint">參數會自動生成 JSON 定義，執行時作為「捷徑輸入」傳入。
                          <button type="button" className="rb-link" onClick={() => setParamAdvanced(true)}>高階：編輯 JSON</button>
                        </p>
                      </>
                    )}
                  </fieldset>
                  <label>執行結果
                    <select value={editingShortcut.resultMode}
                      onChange={event => setEditingShortcut({ ...editingShortcut, resultMode: event.target.value as BridgeShortcutAction["resultMode"] })}>
                      <option value="none">發出後立即返回，不等待結果</option>
                      <option value="text">等待捷徑回傳文字</option>
                      <option value="image">等待捷徑上傳圖片（可附文字）</option>
                    </select>
                  </label>
                  {editingShortcut.resultMode !== "none" ? (
                    <label>等待回傳時長
                      <select value={editingShortcut.expiresInSeconds}
                        onChange={event => setEditingShortcut({ ...editingShortcut, expiresInSeconds: Number(event.target.value) })}>
                        <option value={30}>30 秒</option>
                        <option value={60}>1 分鐘</option>
                        <option value={120}>2 分鐘</option>
                        <option value={300}>5 分鐘</option>
                        <option value={600}>10 分鐘（郵件模式推薦）</option>
                        <option value={900}>15 分鐘</option>
                      </select>
                    </label>
                  ) : null}
                </div>
              ) : null}

              {swizStep === 5 ? (() => {
                const hasParams = shortcutParamKeys.length > 0;
                const wantsResult = editingShortcut.resultMode !== "none";
                const isEmailMode = editingShortcut.deliveryMode === "email";
                const resultNo = 2 + (hasParams ? 1 : 0);
                const emailNo = resultNo + (wantsResult ? 1 : 0);
                const lastNo = emailNo + (isEmailMode ? 1 : 0);
                return (
                  <div className="rb-wiz-page">
                    <p className="rb-wiz-tip">按這份清單在 iPhone「捷徑」App 裡建立（內容根據你前幾步的選擇生成）：</p>
                    <label>捷徑名稱（預設與工具名一致，可改）
                      <input value={editingShortcut.shortcutName} maxLength={80} placeholder="必須和“捷徑”App 中的名稱完全一致"
                        onChange={event => setEditingShortcut({ ...editingShortcut, shortcutName: event.target.value })} />
                    </label>
                    <div className="rb-substep">
                      <i>1</i>
                      <div className="rb-substep-body">
                        <p><b>新建並命名</b>：在「捷徑」標籤頁新建一條（注意不是自動化），名字設為 {editingShortcut.shortcutName.trim() ? (
                          <button type="button" className="rb-copychip" onClick={() => copy(editingShortcut.shortcutName.trim(), "捷徑名稱")}>{editingShortcut.shortcutName.trim()}</button>
                        ) : <b>（先填上方名稱）</b>}（必須一字不差），然後搭好要執行的動作。</p>
                      </div>
                    </div>
                    {hasParams ? (
                      <div className="rb-substep">
                        <i>2</i>
                        <div className="rb-substep-body">
                          <p><b>接收參數</b>：先新增「取得文字」（輸入選「捷徑輸入」），再新增「取得字典值」：字典選「文字」，鍵名填 {shortcutParamKeys.map((key, index) => (
                            <Fragment key={key}>{index > 0 ? "、" : null}<button type="button" className="rb-copychip" onClick={() => copy(key, "參數名")}>{key}</button></Fragment>
                          ))}，取到的值供後續操作使用。</p>
                        </div>
                      </div>
                    ) : null}
                    {wantsResult ? (
                      <div className="rb-substep">
                        <i>{resultNo}</i>
                        <div className="rb-substep-body">
                          {editingShortcut.resultMode === "image" ? (
                            <p><b>回傳圖片</b>：{hasParams ? null : <>先新增「取得文字」（輸入選「捷徑輸入」），</>}用「取得字典值」取上傳地址：字典選「文字」，鍵名填 <button type="button" className="rb-copychip" onClick={() => copy("resultUrl", "鍵名")}>resultUrl</button>；再用「取得 URL 內容」POST 到該變數。只傳圖：請求體選「檔案」，檔案選圖片（≤8MB）。圖+附文字（如截圖配 OCR 螢幕文字）：先對圖片用「Base64 編碼」，請求體選 JSON，加文本欄位 <button type="button" className="rb-copychip" onClick={() => copy("image", "鍵名")}>image</button>（填編碼結果）和 <button type="button" className="rb-copychip" onClick={() => copy("ocr", "鍵名")}>ocr</button>（填附帶文字），文字會和圖一起交給角色。</p>
                          ) : (
                            <p><b>回傳文字</b>：{hasParams ? null : <>先新增「取得文字」（輸入選「捷徑輸入」），</>}用「取得字典值」取上傳地址：字典選「文字」，鍵名填 <button type="button" className="rb-copychip" onClick={() => copy("resultUrl", "鍵名")}>resultUrl</button>；再用「取得 URL 內容」POST 到該變數，請求體選 JSON，加文本欄位 text 填結果。</p>
                          )}
                        </div>
                      </div>
                    ) : null}
                    {isEmailMode ? (
                      <div className="rb-substep">
                        <i>{emailNo}</i>
                        <div className="rb-substep-body">
                          <p><b>建郵件自動化</b>：在「自動化」新建「電子郵件」自動化——發件人填下方地址，主題包含下方標記，選「立即執行」，動作設為執行上面這條捷徑並把郵件正文作為輸入。</p>
                          {shortcutEmailStatus?.senderAddress ? (
                            <div className="rb-kv"><span className="rb-k">發件人</span><span style={{ wordBreak: "break-all" }}><button type="button" className="rb-copychip" onClick={() => copy(shortcutEmailStatus.senderAddress, "發件人地址")}>{shortcutEmailStatus.senderAddress}</button></span></div>
                          ) : null}
                          <div className="rb-kv"><span className="rb-k">主題標記</span><span style={{ wordBreak: "break-all" }}><button type="button" className="rb-copychip" onClick={() => copy(shortcutEmailSubjectTag(editingShortcut.id), "主題標記")}>{shortcutEmailSubjectTag(editingShortcut.id)}</button></span></div>
                        </div>
                      </div>
                    ) : null}
                    <div className="rb-substep">
                      <i>{lastNo}</i>
                      <div className="rb-substep-body">
                        <p><b>先手動跑通</b>：自己執行一次，確認捷徑本身沒問題，再進入下一步測試整條鏈路。</p>
                      </div>
                    </div>
                  </div>
                );
              })() : null}

              {swizStep === 6 ? (
                <div className="rb-wiz-page">
                  <div className="rb-wiz-summary">
                    <b>{editingShortcut.name.trim() || "未命名動作"}</b>
                    <p>{`執行「${editingShortcut.shortcutName.trim() || "……"}」 · ${editingShortcut.deliveryMode === "email" ? "郵件自動觸發" : "通知點選執行"} · ${editingShortcut.resultMode === "none" ? "不等待結果" : editingShortcut.resultMode === "image" ? "回傳圖片" : "回傳文字"}`}</p>
                  </div>
                  <button type="button" className="rb-btn ghost" disabled={testingShortcut}
                    onClick={() => void testEditingShortcut()}>
                    {testingShortcut ? "正在傳送…" : editingShortcut.deliveryMode === "email" ? "傳送測試郵件" : "傳送測試通知"}
                  </button>
                  {testResult && (
                    <p className="rb-hint" style={{ color: testResult.ok ? "var(--rb-ok)" : "var(--rb-danger)", wordBreak: "break-word" }} role="status">
                      {testResult.text}
                    </p>
                  )}
                  <p className="rb-hint">建議先發一條測試確認鏈路通了再儲存；儲存後角色即可呼叫這個工具。</p>
                  {isExistingShortcut ? (
                    <button type="button" className="rb-del-link" onClick={() => setConfirmDelete({
                      title: "刪除這個快捷動作？",
                      message: `「${editingShortcut.name.trim() || "未命名"}」刪掉後角色不能再呼叫它，無法復原；iPhone 上的捷徑不會被刪。`,
                      onConfirm: () => {
                        persistShortcutActions(shortcutActions.filter(item => item.id !== editingShortcut.id));
                        setEditingShortcut(null);
                        onNotice?.("快捷動作已刪除");
                      },
                    })}>刪除這個快捷動作</button>
                  ) : null}
                </div>
              ) : null}

              <div className="rb-wiz-nav">
                {swizStep > 1 ? (
                  <button type="button" className="rb-wiz-back" onClick={() => setSwizStep(swizStep - 1)} aria-label="上一步">{RB_ICON_CHEVRON}</button>
                ) : null}
                <button
                  type="button"
                  className={`rb-wiz-next${(swizStep === 2 && !editingShortcut.name.trim()) || (swizStep === 5 && !editingShortcut.shortcutName.trim()) ? " dim" : ""}`}
                  onClick={swizNext}
                  aria-label={swizStep === 6 ? "儲存快捷動作" : "下一步"}
                >{swizStep === 6 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
              </div>
            </div>
          </div>
        ) : null}

        {editingItem ? (
          <div className="rb-modal-mask" onClick={() => leaveWizard(editingItem, () => setEditingItem(null))}>
            <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">{dataItems.some(item => item.id === editingItem.id) ? "編輯資料項" : "新建資料項"}</b>

              <div className="rb-wiz-steps">
                {[1, 2, 3, 4].map(n => (
                  <Fragment key={n}>
                    {n > 1 ? <i className={`rb-wiz-line${n <= dwizMax ? " done" : ""}`} /> : null}
                    <button
                      type="button"
                      className={`rb-wiz-dot${n === dwizStep ? " cur" : n < dwizStep ? " done" : ""}`}
                      disabled={!dataItems.some(item => item.id === editingItem.id) && n > dwizMax}
                      onClick={() => setDwizStep(n)}
                      aria-label={`第${n}步 ${DWIZ_STEP_NAMES[n - 1]}`}
                    >{n < dwizStep ? RB_ICON_CHECK : n}</button>
                  </Fragment>
                ))}
              </div>
              <p className="rb-wiz-label">{DWIZ_STEP_NAMES[dwizStep - 1]}</p>

              {dwizStep === 1 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">主動查詢是角色的「儀表盤」：你的 iPhone 定期上傳狀態快照（電量、步數……），角色聊天時可以隨時調工具檢視最新資料，回答自動帶上更新時間。</p>
                  {ready ? (
                    <div className="rb-wiz-ok">{RB_ICON_CHECK}雲端儲存已連線，這一步自動完成</div>
                  ) : (
                    <>
                      <div className="rb-wiz-warn">還沒設定雲端儲存</div>
                      <p className="rb-help">前往「設定 → 資料管理 → 雲端備份」填寫 Supabase 專案地址與金鑰。</p>
                    </>
                  )}
                </div>
              ) : null}

              {dwizStep === 2 ? (
                <div className="rb-wiz-page">
                  <label>名稱（角色看到的工具名）
                    <input value={editingItem.name} maxLength={20} placeholder="例如：檢視健康資料"
                      onChange={event => setEditingItem({ ...editingItem, name: event.target.value })} />
                  </label>
                  <label>標識（決定上傳地址，僅小寫字母、數字、-、_）
                    <input value={editingItem.key} maxLength={40} placeholder="例如：health"
                      onChange={event => setEditingItem({ ...editingItem, key: event.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })} />
                  </label>
                  <label>說明（告訴角色這是什麼資料）
                    <textarea value={editingItem.description} rows={2} maxLength={200}
                      placeholder="例如：今日步數、靜息心率與昨晚睡眠時長"
                      onChange={event => setEditingItem({ ...editingItem, description: event.target.value })} />
                  </label>
                </div>
              ) : null}

              {dwizStep === 3 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-tip">在 iPhone 上建一條定期上傳資料的自動化：</p>
                  <div className="rb-substep">
                    <i>1</i>
                    <div className="rb-substep-body">
                      <p><b>新建自動化</b>：在「捷徑 → 自動化」新建，觸發時機按資料特點選擇。</p>
                      <div className="rb-kv"><span className="rb-eg">範例</span><span>電量 → 「充電時」+「每小時」；健康資料 → 每天早晚各一次</span></div>
                    </div>
                  </div>
                  <div className="rb-substep">
                    <i>2</i>
                    <div className="rb-substep-body">
                      <p><b>取得並上傳資料</b>：先用系統動作取資料（如「取得電池電量」「查詢健康樣本」），再用「取得 URL 內容」以 POST 發到下方地址，請求體選 JSON，內容格式自由（例：{"{\"電量\":\"85%\",\"充電中\":\"是\"}"}）。</p>
                      {cloudCode(stateUrl(sanitizeBridgeDataKey(editingItem.key) || "標識"), "上傳地址")}
                    </div>
                  </div>
                  <div className="rb-substep">
                    <i>3</i>
                    <div className="rb-substep-body">
                      <p><b>設定頭部</b>（兩項都要）：<button type="button" className="rb-copychip" onClick={() => copy("Authorization", "頭部名稱")}>Authorization</button> 填下方金鑰；<button type="button" className="rb-copychip" onClick={() => copy("x-upsert", "頭部名稱")}>x-upsert</button> 填 <button type="button" className="rb-copychip" onClick={() => copy("true", "頭部值")}>true</button>（快照反覆覆蓋同一地址，缺它第二次上傳會報 409）。</p>
                      {keyCode()}
                    </div>
                  </div>
                </div>
              ) : null}

              {dwizStep === 4 ? (
                <div className="rb-wiz-page">
                  <div className="rb-wiz-summary">
                    <b>{editingItem.name.trim() || "未命名資料項"}</b>
                    <p>{editingItem.description.trim() || "（未填寫說明）"}</p>
                  </div>
                  <button type="button" className="rb-btn ghost" disabled={dataSnapshotBusy || !ready}
                    onClick={() => void checkDataSnapshot()}>
                    {dataSnapshotBusy ? "正在讀取…" : "已上傳過資料？讀取看看"}
                  </button>
                  {dataSnapshot === "none" ? (
                    <p className="rb-hint">還沒讀到資料。執行一次上一步的自動化後再試；剛上傳的話等幾秒。</p>
                  ) : dataSnapshot ? (
                    <div className="rb-wiz-snapshot">
                      <small>{dataSnapshot.updatedAt ? `更新於 ${fmtTime(dataSnapshot.updatedAt)}` : "已讀到資料"}</small>
                      <code>{dataSnapshot.text.slice(0, 400)}</code>
                    </div>
                  ) : null}
                  <p className="rb-hint">儲存後角色即可通過工具查詢這項資料（需在「工具箱 → 內建能力」啟用「現實橋」）。</p>
                  {dataItems.some(item => item.id === editingItem.id) ? (
                    <button type="button" className="rb-del-link" onClick={() => setConfirmDelete({
                      title: "刪除這個資料項？",
                      message: `「${editingItem.name.trim() || "未命名"}」刪掉後角色不能再查詢它，無法復原；iPhone 上的自動化不會被刪。`,
                      onConfirm: () => {
                        persistDataItems(dataItems.filter(item => item.id !== editingItem.id));
                        setEditingItem(null);
                        onNotice?.("資料項已刪除");
                      },
                    })}>刪除這個資料項</button>
                  ) : null}
                </div>
              ) : null}

              <div className="rb-wiz-nav">
                {dwizStep > 1 ? (
                  <button type="button" className="rb-wiz-back" onClick={() => setDwizStep(dwizStep - 1)} aria-label="上一步">{RB_ICON_CHEVRON}</button>
                ) : null}
                <button
                  type="button"
                  className={`rb-wiz-next${dwizStep === 2 && (!editingItem.name.trim() || !sanitizeBridgeDataKey(editingItem.key)) ? " dim" : ""}`}
                  onClick={dwizNext}
                  aria-label={dwizStep === 4 ? "儲存資料項" : "下一步"}
                >{dwizStep === 4 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
              </div>
            </div>
          </div>
        ) : null}

        {editingScreenChat ? (
          <div className="rb-modal-mask" onClick={() => leaveWizard(editingScreenChat, () => setEditingScreenChat(null))}>
            <div className="rb-modal rb-editor" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">設定螢幕速聊</b>

              <div className="rb-wiz-steps">
                {[1, 2, 3, 4].map(n => (
                  <Fragment key={n}>
                    {n > 1 ? <i className={`rb-wiz-line${n <= screenWizMax ? " done" : ""}`} /> : null}
                    <button
                      type="button"
                      className={`rb-wiz-dot${n === screenWizStep ? " cur" : n < screenWizStep ? " done" : ""}`}
                      disabled={n > screenWizMax}
                      onClick={() => setScreenWizStep(n)}
                      aria-label={`第${n}步 ${SCREEN_WIZ_STEP_NAMES[n - 1]}`}
                    >{n < screenWizStep ? RB_ICON_CHECK : n}</button>
                  </Fragment>
                ))}
              </div>
              <p className="rb-wiz-label">{SCREEN_WIZ_STEP_NAMES[screenWizStep - 1]}</p>

              {screenWizStep === 1 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">螢幕速聊會把目前螢幕交給角色，TA 的回覆以系統彈窗直接出現，還能在彈窗裡繼續聊，全程不用開啟小手機。</p>
                  {personalScreenChatReady ? (
                    <div className="rb-wiz-ok">{RB_ICON_CHECK}最新版個人雲已連線，這一步自動完成</div>
                  ) : (
                    <>
                      <div className="rb-wiz-warn">{personalPushActive ? "個人雲版本需要更新" : "尚未部署個人雲"}</div>
                      <p className="rb-help">前往「設定 → 雲服務部署」{personalPushActive ? "重新部署最新版個人雲" : "完成個人雲部署"}，螢幕速聊介面會隨部署一起建立。</p>
                    </>
                  )}
                  <p className="rb-hint">截圖只用於目前一次 AI 生成，不儲存到 Supabase；雲端僅暫存尚未同步回小手機的文字訊息。</p>
                </div>
              ) : null}

              {screenWizStep === 2 ? (
                <div className="rb-wiz-page">
                  {characters.length > 0 ? (
                    <label>誰來接彈窗
                      <select
                        value={editingScreenChat.characterId}
                        onChange={event => setEditingScreenChat({ ...editingScreenChat, characterId: event.target.value })}
                      >
                        <option value="" disabled>請選擇角色</option>
                        {characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
                      </select>
                    </label>
                  ) : (
                    <div className="rb-wiz-warn">請先在小手機裡建立一個角色</div>
                  )}
                  <p className="rb-hint">螢幕速聊始終接入這個角色原有的同一個聊天視窗。換 App、隔很久再雙擊也不會新開對話；開啟小手機後，雲端暫存的問答會按順序進入原聊天記錄。</p>
                </div>
              ) : null}

              {screenWizStep === 3 ? (
                <div className="rb-wiz-page">
                  <p className="rb-wiz-intro">推薦直接匯入已經搭好的「螢幕速聊」，匯入時按提示填寫你的介面地址和權杖。</p>
                  <a
                    className="rb-btn rb-shortcut-import"
                    href={SCREEN_CHAT_SHORTCUT_URL}
                    target="_blank"
                    rel="noreferrer noopener"
                    aria-label="開啟 iCloud 匯入螢幕速聊捷徑"
                  >一鍵匯入螢幕速聊</a>
                  <div>
                    <p className="rb-wiz-tip">問題 1 · 介面地址</p>
                    {cloudCode(screenChatUrl, "介面地址")}
                  </div>
                  <div>
                    <p className="rb-wiz-tip">問題 2 · 權杖</p>
                    {bridgeToken ? (
                      <div className="rb-code" onClick={() => copy(bridgeToken, "權杖")}><code>{bridgeToken}</code><span className="rb-copy">複製</span></div>
                    ) : (
                      <p className="rb-hint">個人雲連通後這裡會顯示你的專屬權杖。</p>
                    )}
                  </div>
                  <p className="rb-hint rb-screen-chat-bind-hint">匯入完成後，到系統「設定 → 輔助功能 → 觸控 → 輔助觸控」，把「輕點兩下」設為這條捷徑。</p>

                  <details className="rb-more rb-screen-chat-manual">
                    <summary>需要手動搭建？展開完整步驟</summary>
                    <div className="rb-more-body">
                      <div className="rb-substep">
                        <i>1</i>
                        <div className="rb-substep-body">
                          <p><b>新建捷徑</b>：新建一條捷徑（不是自動化），起名如「螢幕速聊」。</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>2</i>
                        <div className="rb-substep-body">
                          <p><b>截圖並壓縮</b>：依次新增「截圖」→「調整影像大小」（寬度 960，高度自動）→「轉換影像」（JPEG）→「Base64 編碼」。</p>
                          <p className="rb-hint">再加「從影像中提取文本」，輸入選擇調整大小後的影像，作為影像識別不可用時的兜底。</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>3</i>
                        <div className="rb-substep-body">
                          <p><b>發給角色</b>：新增「取得 URL 內容」，URL 填：</p>
                          {cloudCode(screenChatUrl, "介面地址")}
                          <p>方法選 <b>POST</b>，請求體選 <b>JSON</b>，新增 4 個文本欄位：
                            <button type="button" className="rb-copychip" onClick={() => copy("token", "欄位名")}>token</button> 填下方權杖、
                            <button type="button" className="rb-copychip" onClick={() => copy("image", "欄位名")}>image</button> 插入 Base64 變數、
                            <button type="button" className="rb-copychip" onClick={() => copy("imageType", "欄位名")}>imageType</button> 填 <button type="button" className="rb-copychip" onClick={() => copy("image/jpeg", "欄位值")}>image/jpeg</button>、
                            <button type="button" className="rb-copychip" onClick={() => copy("ocr", "欄位名")}>ocr</button> 插入影像文本變數。</p>
                          {bridgeToken ? (
                            <div className="rb-code" onClick={() => copy(bridgeToken, "權杖")}><code>{bridgeToken}</code><span className="rb-copy">複製</span></div>
                          ) : (
                            <p className="rb-hint">個人雲連通後這裡會顯示你的專屬權杖。</p>
                          )}
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>4</i>
                        <div className="rb-substep-body">
                          <p><b>彈出回覆</b>：從「URL 內容」取得字典值 <button type="button" className="rb-copychip" onClick={() => copy("reply", "鍵名")}>reply</button>，再用「顯示提醒」彈出它。</p>
                          <p className="rb-hint">也可讀取 <button type="button" className="rb-copychip" onClick={() => copy("error", "鍵名")}>error</button>，在請求失敗時顯示原因。</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>5</i>
                        <div className="rb-substep-body">
                          <p><b>續聊迴圈</b>：新增「重複」（15 次），內部放「要求輸入」→ 再次 POST 同一地址（<button type="button" className="rb-copychip" onClick={() => copy("token", "欄位名")}>token</button> 與 <button type="button" className="rb-copychip" onClick={() => copy("text", "欄位名")}>text</button>）→ 取得 reply →「顯示提醒」。</p>
                          <p className="rb-hint">彈窗點「取消」即可結束本次對話。</p>
                        </div>
                      </div>
                      <div className="rb-substep">
                        <i>6</i>
                        <div className="rb-substep-body">
                          <p><b>綁定懸浮球</b>：系統「設定 → 輔助功能 → 觸控 → 輔助觸控」，把「輕點兩下」設為這條捷徑。</p>
                          <p className="rb-hint">首次執行請允許網路與截圖權限；每輪回覆通常需要 3～8 秒。</p>
                        </div>
                      </div>
                    </div>
                  </details>
                </div>
              ) : null}

              {screenWizStep === 4 ? (
                <div className="rb-wiz-page">
                  <div className="rb-wiz-summary">
                    <b>螢幕速聊</b>
                    <p>{editingScreenChat.characterId ? `${charName(editingScreenChat.characterId)} 會接收螢幕並在原聊天視窗連續回覆。` : "尚未選擇角色"}</p>
                  </div>
                  <div className="rb-main-row">
                    <span className="rb-icchip">{RB_ICON_CHAT}</span>
                    <div className="rb-main-text">
                      <b>啟用螢幕速聊</b>
                      <p>儲存後可隨時在設定卡片上暫停或恢復</p>
                    </div>
                    <button
                      type="button"
                      className={`rb-switch ${editingScreenChat.enabled ? "on" : ""}`}
                      onClick={() => setEditingScreenChat({ ...editingScreenChat, enabled: !editingScreenChat.enabled })}
                      aria-label={editingScreenChat.enabled ? "儲存後停用螢幕速聊" : "儲存後啟用螢幕速聊"}
                    />
                  </div>
                  <p className="rb-hint">儲存只更新小手機裡的設定，不會重建個人雲，也不會清空已有聊天或同步記錄。</p>
                </div>
              ) : null}

              <div className="rb-wiz-nav">
                {screenWizStep > 1 ? (
                  <button type="button" className="rb-wiz-back" onClick={() => setScreenWizStep(screenWizStep - 1)} aria-label="上一步">{RB_ICON_CHEVRON}</button>
                ) : null}
                <button
                  type="button"
                  className={`rb-wiz-next${(screenWizStep === 1 && !personalScreenChatReady) || (screenWizStep === 2 && !editingScreenChat.characterId) ? " dim" : ""}`}
                  onClick={screenWizNext}
                  aria-label={screenWizStep === 4 ? "儲存螢幕速聊" : "下一步"}
                >{screenWizStep === 4 ? RB_ICON_CHECK : RB_ICON_ARROW}</button>
              </div>
            </div>
          </div>
        ) : null}

        {/* 放在各精靈後面，才會疊在上面 */}
        {confirmDelete ? (
          <div className="rb-modal-mask rb-menu-mask" onClick={() => setConfirmDelete(null)}>
            <div className="rb-modal rb-glass-modal" role="dialog" aria-modal="true" aria-label={confirmDelete.title} onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">{confirmDelete.title}</b>
              <p className="rb-help">{confirmDelete.message}</p>
              <div className="rb-editor-btns">
                <button type="button" className="rb-btn ghost" onClick={() => setConfirmDelete(null)}>取消</button>
                <button type="button" className="rb-btn ghost danger" onClick={() => {
                  confirmDelete.onConfirm();
                  setConfirmDelete(null);
                }}>{confirmDelete.confirmLabel ?? "刪除"}</button>
              </div>
            </div>
          </div>
        ) : null}

        {copyFailed ? (
          <div className="rb-modal-mask rb-menu-mask" onClick={() => setCopyFailed(null)}>
            <div className="rb-modal rb-glass-modal" role="dialog" aria-modal="true" aria-label="沒有複製成功" onClick={event => event.stopPropagation()}>
              <b className="rb-modal-title">沒有複製成功</b>
              <p className="rb-help">{copyFailed.secret ? `瀏覽器不讓網頁複製。允許剪貼簿之後再試一次；${copyFailed.label}不會顯示在這裡。` : `瀏覽器不讓網頁複製。長按下面的${copyFailed.label}，全選後複製。`}</p>
              {copyFailed.secret ? null : <textarea className="rb-copy-manual" readOnly rows={3} value={copyFailed.text} aria-label={copyFailed.label} onFocus={event => event.currentTarget.select()} />}
              <div className="rb-editor-btns">
                <button type="button" className="rb-btn ghost" onClick={() => setCopyFailed(null)}>關閉</button>
                <button type="button" className="rb-btn" onClick={() => void copy(copyFailed.text, copyFailed.label, copyFailed.secret)}>再試一次</button>
              </div>
            </div>
          </div>
        ) : null}

        <nav className="rb-dock" aria-label="頁面切換">
          <button type="button" className={tab === "main" ? "active" : ""} onClick={() => setTab("main")} aria-label="設定與聯動">{RB_ICON_GEAR}</button>
          <button type="button" className={tab === "history" ? "active" : ""} onClick={() => setTab("history")} aria-label="接收歷史">{RB_ICON_HISTORY}</button>
        </nav>
      </div>
    </div>
  );
}
