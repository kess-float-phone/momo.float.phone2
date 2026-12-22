// 現實橋離線聯動·客戶端同步器：
// 把規則/雲配置/觸發狀態 + 每條「讓TA回話」規則的 prompt 快照（帶佔位哨兵）
// 同步到服務端。快照用前臺同一條組裝鏈路構建，服務端只做佔位符替換。
// 觸發時機：規則變更、App 切後臺、啟動後延遲一次。內容沒變則跳過上傳。

import { buildChatPromptMessages } from "./chat-engine";
import { buildProviderRequest, stripPromptCacheControl, toLlmRequestMessages } from "./llm-provider-adapter";
import {
    CHAT_MESSAGES_DELETED_EVENT,
    CHAT_MESSAGE_PUSHED_EVENT,
    createOrGetSession,
    addChatContact,
    loadChatContacts,
    type ChatMessage,
    loadChatMessages,
} from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { kvGet, kvRemove, kvSet } from "./kv-db";
import { loadActiveAccountId } from "./account-client";
import {
    BRIDGE_EVENT_SENTINEL,
    SCREEN_CHAT_SENTINEL,
    SCREEN_CHAT_SNAPSHOT_ID,
    type ServerBridgeRule,
} from "./push-bridge-shared";
import { hasAccountPushSubscription } from "./push-client";
import {
    buildOfflineShortcutContinuation,
    hasConfiguredEmailShortcutActions,
    listEmailShortcutActionIds,
    listOfflineShortcutActions,
    maybeAppendShortcutCapability,
    maybeAppendWeixinChannel,
} from "./offline-shortcut-capability";
import {
    isPersonalPushCloudActive,
    isPersonalScreenChatCloudReady,
    personalPushFetch,
} from "./personal-push-cloud";
import { isSelfHostedModeEnabled } from "./self-hosting";
import { loadApiConfigs, resolveAuxiliaryApiConfig } from "./settings-storage";
import {
    bridgeConnection,
    getBridgeRuleRunsMap,
    loadBridgeRules,
    loadBridgeSettings,
    loadBridgeShortcutActions,
    loadScreenChatSettings,
    loadScreenChatAck,
    saveShortcutEmailReady,
    shortcutEmailReadyNeedsRefresh,
} from "./reality-bridge/storage";
import type { BridgeRule } from "./reality-bridge/types";

const SYNC_HASH_KV = "push_bridge_sync_hash_v1";
const SITE_EMAIL_RELAY_KV = "push_bridge_site_email_relay_v1";
let syncing = false;
let debounceTimer: number | null = null;

function ensureSessionFor(characterId: string) {
    if (!loadChatContacts().some(contact => contact.characterId === characterId)) {
        addChatContact(characterId);
    }
    return createOrGetSession(characterId);
}

function toServerRule(rule: BridgeRule): (ServerBridgeRule & { actions: BridgeRule["actions"] }) | null {
    const chat = rule.actions?.chat;
    let chatMeta: ServerBridgeRule["chat"];
    if (chat?.characterId) {
        const session = ensureSessionFor(chat.characterId);
        const characterName = loadCharacters().find(c => c.id === chat.characterId)?.name ?? "小手機";
        chatMeta = {
            characterId: chat.characterId,
            sessionId: session.id,
            role: chat.role,
            historyRole: chat.historyRole,
            requestReply: chat.requestReply === true,
            characterName,
        };
    }
    // 出站快捷動作：把本機配置解析成服務端可直接執行的快照（僅推送模式）
    const shortcutAction = rule.actions?.shortcut?.actionId
        ? loadBridgeShortcutActions().find(entry =>
            entry.id === rule.actions?.shortcut?.actionId && entry.enabled && entry.deliveryMode !== "email")
        : undefined;
    const shortcutMeta: ServerBridgeRule["shortcut"] = shortcutAction
        ? {
            actionId: shortcutAction.id,
            name: shortcutAction.name,
            shortcutName: shortcutAction.shortcutName,
            resultMode: shortcutAction.resultMode,
            expiresInSeconds: shortcutAction.expiresInSeconds,
        }
        : undefined;
    const deferredActions = Object.entries(rule.actions ?? {})
        .filter(([key, value]) => value && key !== "chat" && key !== "notify" && key !== "shortcut")
        .map(([key]) => key);
    return {
        id: rule.id,
        name: rule.name,
        matchType: rule.matchType,
        cooldownMinutes: rule.cooldownMinutes,
        process: { mode: rule.process?.mode ?? "raw", template: rule.process?.template },
        chat: chatMeta,
        notify: rule.actions?.notify === true,
        shortcut: shortcutMeta,
        deferredActions,
        actions: rule.actions ?? {},
    };
}

/** 為一條「讓TA回話」規則構建 prompt 快照：正文=聊天上下文+佔位哨兵訊息。 */
async function buildRuleSnapshot(rule: BridgeRule): Promise<Record<string, unknown> | null> {
    const chat = rule.actions?.chat;
    if (!chat?.characterId || !chat.requestReply) return null;
    try {
        const session = ensureSessionFor(chat.characterId);
        const history = loadChatMessages(session.id);
        const historyRole = chat.historyRole && chat.historyRole !== chat.role ? chat.historyRole : undefined;
        const synthetic: ChatMessage = {
            id: `_bridge_sentinel_${rule.id}`,
            sessionId: session.id,
            role: chat.role,
            content: BRIDGE_EVENT_SENTINEL,
            status: "sent",
            createdAt: new Date().toISOString(),
            ...(historyRole ? { mediaData: { appHistoryRole: historyRole } as ChatMessage["mediaData"] } : {}),
        };
        const { llmMessages, character, config, preset, regexes, userIdentity } = await buildChatPromptMessages(
            session,
            [...history, synthetic],
            { noLiveLocation: true, snapshotForLater: true, appTags: ["chat", "text"] },
        );
        maybeAppendShortcutCapability(llmMessages, { continuationAvailable: true });
        const weixinBotId = maybeAppendWeixinChannel(llmMessages, chat.characterId);
        const request = buildProviderRequest(config, preset, toLlmRequestMessages(llmMessages));
        const shortcutContinuation = buildOfflineShortcutContinuation(llmMessages, messages => {
            const req = buildProviderRequest(config, preset, toLlmRequestMessages(messages));
            return { url: req.url, headers: req.headers, body: stripPromptCacheControl(req.body), providerKind: req.providerKind };
        }, config.enableImageRecognition === true);

        // ai 加工模式：預掛一個輕量加工請求（提示詞裡的 {payload} 也換成哨兵）
        let processRequest: Record<string, unknown> | undefined;
        if (rule.process?.mode === "ai" && rule.process.prompt) {
            const auxConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") ?? loadApiConfigs()[0];
            if (auxConfig) {
                const promptWithSentinel = rule.process.prompt
                    .replace(/\{payload\}/g, BRIDGE_EVENT_SENTINEL)
                    .replace(/\{type\}/g, rule.matchType === "*" ? "資料" : rule.matchType);
                const processReq = buildProviderRequest(auxConfig, null, [
                    { role: "system", content: "你是「現實橋」的資料加工器。按使用者指令處理資料，只輸出處理結果本身，不要解釋。" },
                    { role: "user", content: `${promptWithSentinel}\n\n資料內容：${BRIDGE_EVENT_SENTINEL}` },
                ]);
                processRequest = {
                    url: processReq.url,
                    headers: processReq.headers,
                    body: processReq.body,
                    providerKind: processReq.providerKind,
                };
            }
        }

        return {
            replyRequest: {
                url: request.url,
                headers: request.headers,
                body: stripPromptCacheControl(request.body),
                providerKind: request.providerKind,
            },
            ...(weixinBotId ? { weixin: { botId: weixinBotId } } : {}),
            ...(shortcutContinuation ? { shortcutContinuation } : {}),
            ...(processRequest ? { processRequest } : {}),
            reply: {
                sessionId: session.id,
                regexes,
                characterName: character.name,
                userName: userIdentity?.name ?? "使用者",
                appId: "chat",
                appTags: ["chat", "text"],
            },
        };
    } catch (err) {
        console.warn("[BridgeSync] snapshot build failed for rule:", rule.name, err);
        return null;
    }
}

/**
 * 建立「個人雲 ↔ 站點」的郵件代發關聯，返回站點的橋令牌（失敗返回空串）。
 *
 * 站點側登記個人雲源站：雲端請站點代發信時，信裡的結果回傳地址必須落在這個
 * 源站上，否則站點拒發——令牌萬一洩露也沒法把快捷指令的輸出引去別處。
 * 只登記源站，不傳金鑰；個人雲的 service key 始終不出使用者自己的專案。
 */
async function registerSiteEmailRelay(cloudUrl: string, emailActionIds: string[]): Promise<string> {
    try {
        const tokenResponse = await fetch("/api/push/bridge-config", {
            credentials: "include",
            cache: "no-store",
        }).catch(() => null);
        if (!tokenResponse?.ok) return "";
        const tokenData = await tokenResponse.json().catch(() => ({})) as { ok?: boolean; bridgeToken?: string };
        const bridgeToken = tokenData.ok && tokenData.bridgeToken ? tokenData.bridgeToken : "";
        if (!bridgeToken) return "";

        const registered = await fetch("/api/push/bridge-config", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            // 只帶 cloudOrigin 與郵件動作白名單：規則與觸發狀態留在個人雲，
            // 別被這次呼叫洗掉
            body: JSON.stringify({ cloudOrigin: cloudUrl, emailActionIds }),
        }).catch(() => null);
        return registered?.ok ? bridgeToken : "";
    } catch {
        return "";
    }
}

/**
 * 續期「郵件通道是否可用」的就緒快取（到期才打介面）。
 *
 * 放在橋同步裡而不是隻靠現實橋頁面：頁面不是每臺裝置都會進，快取會長期停在
 * 舊結論上——使用者取消了郵箱驗證，角色還在承諾自動執行；或者換了臺裝置，
 * 明明配好了卻一個郵件動作都拿不到。同步是每臺裝置都會跑的。
 */
async function refreshShortcutEmailReady(): Promise<void> {
    if (!shortcutEmailReadyNeedsRefresh()) return;
    try {
        const response = await fetch("/api/push/shortcut-email", {
            credentials: "include",
            cache: "no-store",
        }).catch(() => null);
        if (!response?.ok) return; // 拿不到就維持原狀，別把網路抖動記成"不可用"
        const data = await response.json().catch(() => ({})) as {
            ok?: boolean;
            providerConfigured?: boolean;
            verified?: boolean;
        };
        if (data.ok === false) return;
        saveShortcutEmailReady(data.providerConfigured === true && data.verified === true);
    } catch { /* 續期失敗維持原狀 */ }
}

/** 郵件動作全沒了：把站點白名單清空並丟掉本地登記快取。沒登記過就什麼都不做。 */
async function clearSiteEmailRelay(): Promise<void> {
    try {
        if (!kvGet(SITE_EMAIL_RELAY_KV)) return;
        const cleared = await fetch("/api/push/bridge-config", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ emailActionIds: [] }),
        }).catch(() => null);
        // 清不掉就留著快取，下一輪再試；這時站點白名單仍是舊的，但代發要用的
        // 令牌本來也已經不再同步，實際打不進來。
        if (cleared?.ok) kvRemove(SITE_EMAIL_RELAY_KV);
    } catch { /* 清理失敗不影響本輪同步 */ }
}

/**
 * 取站點橋令牌，登記結果按雲地址快取。
 * 這一步跑在同步指紋短路之前，不快取的話每個同步週期都會白打兩次站點請求。
 */
async function resolveSiteEmailRelayToken(cloudUrl: string, emailActionIds: string[]): Promise<string> {
    try {
        const accountId = loadActiveAccountId();
        // 白名單變了就必須重登記，否則新加的郵件動作會被站點按"表外動作"拒掉
        const actionSignature = [...emailActionIds].sort().join(",");
        const raw = kvGet(SITE_EMAIL_RELAY_KV);
        const cached = raw ? JSON.parse(raw) as {
            token?: string;
            cloudUrl?: string;
            accountId?: string;
            actionSignature?: string;
        } : null;
        // 必須帶賬號維度：同一臺裝置換了站點賬號、個人雲地址又沒變時，複用上一個
        // 賬號的令牌會讓雲端請站點代發時被解析成上一個賬號——郵件發進別人的收件箱。
        if (cached?.token
            && cached.cloudUrl === cloudUrl
            && (cached.accountId || "") === accountId
            && (cached.actionSignature || "") === actionSignature) {
            return cached.token;
        }
        const token = await registerSiteEmailRelay(cloudUrl, emailActionIds);
        // 失敗不寫快取：下個週期再試，別把一次網路抖動記成"這個賬號沒有令牌"
        if (token) {
            kvSet(SITE_EMAIL_RELAY_KV, JSON.stringify({ token, cloudUrl, accountId, actionSignature }));
        }
        return token;
    } catch {
        return "";
    }
}

/** 螢幕速聊 prompt 快照：與聯動規則快照同鏈路（rule_id 固定為 screen-chat），
 *  正文 = 所選角色的完整聊天上下文 + 對話佔位哨兵；screen-chat 函式只做替換與注圖。 */
async function buildScreenChatSnapshot(): Promise<Record<string, unknown> | null> {
    const screen = loadScreenChatSettings();
    if (!screen.enabled || !screen.characterId) return null;
    try {
        const session = ensureSessionFor(screen.characterId);
        const history = loadChatMessages(session.id);
        const synthetic: ChatMessage = {
            id: "_screen_chat_sentinel",
            sessionId: session.id,
            role: "user",
            content: SCREEN_CHAT_SENTINEL,
            status: "sent",
            createdAt: new Date().toISOString(),
        };
        const { llmMessages, character, config, preset, regexes, userIdentity } = await buildChatPromptMessages(
            session,
            [...history, synthetic],
            { noLiveLocation: true, snapshotForLater: true, appTags: ["chat", "text"] },
        );
        const request = buildProviderRequest(config, preset, toLlmRequestMessages(llmMessages));
        return {
            replyRequest: {
                url: request.url,
                headers: request.headers,
                body: stripPromptCacheControl(request.body),
                providerKind: request.providerKind,
            },
            // 影像識別開關跟隨該角色繫結的 API 配置：開 = 服務端注入截圖，關 = 代入 OCR 文字
            enableVision: config.enableImageRecognition === true,
            // 每日上限已取消。新函式不讀這個欄位；還沒重新部署的舊函式會把它鉗到 500——
            // 傳 500 讓老部署立刻從預設 120 提到它能達到的最大值，重新部署後徹底無限
            dailyCap: 500,
            // 雲端只保留尚未回端的增量；已合併輪次由該水位裁掉，避免和完整本地歷史重複。
            ackSequence: loadScreenChatAck(screen.characterId),
            chat: { characterId: screen.characterId, sessionId: session.id, characterName: character.name },
            reply: {
                sessionId: session.id,
                regexes,
                characterName: character.name,
                userName: userIdentity?.name ?? "使用者",
                appId: "chat",
                appTags: ["chat", "text"],
            },
        };
    } catch (err) {
        console.warn("[BridgeSync] screen chat snapshot build failed", err);
        return null;
    }
}

/**
 * 解除舊版個人雲 push-bridge 的每日回話上限：新函式已無上限，但沒重新部署的
 * 舊函式還在讀 push_bridge_config.daily_cap（預設 20 且無 UI 可調）。同步鏈路
 * 手裡本來就有使用者自己專案的 service key，直接把這一列改成夠不著的大數，
 * 老部署不用重新部署也立刻解除。寬容執行：列不存在（更老的庫）或網路失敗
 * 都不致命——那類部署遲早要重灌，重灌後本就無上限。成功一次後不再重複。
 */
const BRIDGE_CAP_LIFTED_KV = "bridge_daily_cap_lifted_v1";

async function liftPersonalBridgeDailyCap(cloudConfig: { url: string; key: string }): Promise<void> {
    if (kvGet(BRIDGE_CAP_LIFTED_KV) === "done") return;
    try {
        const base = cloudConfig.url.replace(/\/+$/, "");
        // 個人雲的 push_bridge_config 只有擁有者一行，not.is.null 過濾只為滿足語義
        const response = await fetch(`${base}/rest/v1/push_bridge_config?user_id=not.is.null`, {
            method: "PATCH",
            headers: {
                apikey: cloudConfig.key,
                Authorization: `Bearer ${cloudConfig.key}`,
                "Content-Type": "application/json",
                Prefer: "return=minimal",
            },
            body: JSON.stringify({ daily_cap: 1_000_000_000 }),
        });
        if (response.ok) kvSet(BRIDGE_CAP_LIFTED_KV, "done");
    } catch { /* 盡力而為 */ }
}

async function runSync(): Promise<void> {
    if (syncing || typeof window === "undefined") return;
    syncing = true;
    try {
        const settings = loadBridgeSettings();
        const screenSettings = loadScreenChatSettings();
        const { config: cloudConfig, ready } = bridgeConnection();
        const usePersonal = isPersonalPushCloudActive();
        const screenCloudReady = isPersonalScreenChatCloudReady();
        if ((!settings.enabled && !screenSettings.enabled) || !ready) return;
        // 自部署站點沒有共享回傳身份，但配置好個人云後應完整支援規則和螢幕速聊。
        if (isSelfHostedModeEnabled() && !usePersonal) return;
        // 螢幕速聊不依賴推送訂閱（快捷指令直連 screen-chat 函式），啟用時照常同步快照
        if (!screenSettings.enabled && !(await hasAccountPushSubscription())) return;

        const rules = settings.enabled ? loadBridgeRules().filter(rule => rule.enabled) : [];
        const serverRules = rules.map(toServerRule).filter(Boolean);
        const ruleRuns = getBridgeRuleRunsMap();

        // 離線快捷動作目錄：角色離線回覆裡的【快捷動作：名稱】按它匹配執行
        const shortcutActions = listOfflineShortcutActions();
        // 郵件送達的動作個人雲自己發不了信，要請站點代發。為此兩邊各登記一次：
        // 站點側存個人雲源站（校驗結果回傳地址），個人雲側存站點橋令牌（認賬號）。
        // 只在確實有郵件動作時才建立這層關聯，純推送使用者不會平白多幾次請求。
        //
        // 判定用 hasConfiguredEmailShortcutActions 而不是上面篩過的 shortcutActions：
        // 後者會被就緒快取過濾掉，快取為假時這裡就永遠進不來，快取也就永遠續不上。
        const needsSiteEmailRelay = usePersonal && hasConfiguredEmailShortcutActions();
        if (needsSiteEmailRelay) await refreshShortcutEmailReady();
        const emailActionIds = needsSiteEmailRelay ? listEmailShortcutActionIds() : [];
        const siteBridgeToken = needsSiteEmailRelay
            ? await resolveSiteEmailRelayToken(cloudConfig.url, emailActionIds)
            : "";
        // 最後一個郵件動作被刪/停用後 needsSiteEmailRelay 直接變 false，登記流程
        // 不再走，站點裡的舊白名單就會殘留。既然做了白名單，這條邊界要收乾淨：
        // 有過登記記錄才去清一次，清完丟掉快取，避免每輪都白打一次請求。
        if (!needsSiteEmailRelay && usePersonal) await clearSiteEmailRelay();
        // 就緒狀態可能剛被重新整理（例如使用者去站點驗完郵箱），重取一次目錄，
        // 否則這一輪同步上去的目錄還是缺郵件動作，要等下一輪才生效。
        const syncedShortcutActions = needsSiteEmailRelay ? listOfflineShortcutActions() : shortcutActions;

        // 內容指紋：觸發狀態也必須參與，否則本地剛執行過的規則不會重新整理服務端冷卻。
        const configFingerprint = JSON.stringify({
            serverRules,
            cloud: { url: cloudConfig.url, key: cloudConfig.key },
            ruleRuns,
            shortcutActions: syncedShortcutActions,
            siteEmailRelay: needsSiteEmailRelay && Boolean(siteBridgeToken),
            emailActionIds,
        });
        const snapshotRules = rules.filter(rule => rule.actions?.chat?.requestReply);
        const snapshots: { ruleId: string; payload: Record<string, unknown> }[] = [];
        for (const rule of snapshotRules) {
            const payload = await buildRuleSnapshot(rule);
            if (payload) snapshots.push({ ruleId: rule.id, payload });
        }
        // 螢幕截圖和包含 API 金鑰的生成快照絕不允許回退到站點主專案。
        const screenSnapshot = usePersonal && screenCloudReady ? await buildScreenChatSnapshot() : null;
        if (screenSnapshot) snapshots.push({ ruleId: SCREEN_CHAT_SNAPSHOT_ID, payload: screenSnapshot });
        // 個人雲啟用時規則/快照落到使用者自己的庫（push-bridge 也部署在那邊）；
        // 指紋帶上通道標記，切換通道後必然重傳一次。
        const fullFingerprint = `${usePersonal ? "p" : "s"}:${hashString(configFingerprint)}:${hashString(JSON.stringify(snapshots))}`;
        if (kvGet(SYNC_HASH_KV) === fullFingerprint) return;

        const knownIds = new Set(snapshotRules.map(rule => rule.id));
        const allRuleIds = loadBridgeRules().map(rule => rule.id);
        const deleteRuleIds = allRuleIds.filter(id => !knownIds.has(id));
        // 螢幕速聊被關閉（或角色未選）時刪除服務端快照，令 screen-chat 入口隨之失效
        // 只在個人雲上管理保留的螢幕快照；共享站點從不收發這項資料。
        if (usePersonal && !screenSnapshot) deleteRuleIds.push(SCREEN_CHAT_SNAPSHOT_ID);

        if (usePersonal) {
            const response = await personalPushFetch("bridge-sync", {
                method: "POST",
                body: JSON.stringify({
                    rules: serverRules,
                    cloudConfig: { url: cloudConfig.url, key: cloudConfig.key },
                    ruleRuns,
                    shortcutActions: syncedShortcutActions,
                    ...(siteBridgeToken ? { siteBridgeToken } : {}),
                    snapshots,
                    deleteRuleIds,
                }),
            }).catch(() => null);
            if (response?.ok) kvSet(SYNC_HASH_KV, fullFingerprint);
            void liftPersonalBridgeDailyCap(cloudConfig);
            return;
        }

        const configResponse = await fetch("/api/push/bridge-config", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                rules: serverRules,
                cloudConfig: { url: cloudConfig.url, key: cloudConfig.key },
                ruleRuns,
            }),
        }).catch(() => null);
        if (!configResponse || !configResponse.ok) return;

        const snapshotResponse = await fetch("/api/push/bridge-snapshots", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ snapshots, deleteRuleIds }),
        }).catch(() => null);
        if (snapshotResponse && snapshotResponse.ok) {
            kvSet(SYNC_HASH_KV, fullFingerprint);
        }
    } finally {
        syncing = false;
    }
}

function hashString(input: string): string {
    let hash = 5381;
    for (let i = 0; i < input.length; i += 1) {
        hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
    }
    return hash.toString(36) + ":" + input.length.toString(36);
}

function scheduleSync(delayMs: number): void {
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void runSync();
    }, delayMs);
}

/** 安裝同步鉤子：規則變更 / 切後臺 / 啟動後一次。 */
export function installBridgeServerSync(): void {
    if (typeof window === "undefined") return;
    window.addEventListener("reality-bridge-rules-updated", () => scheduleSync(3_000));
    // 唯一聊天視窗一有新增/刪除/外部合併就重新整理基礎快照，雲端始終接著本地最新上下文。
    window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, () => scheduleSync(3_000));
    window.addEventListener(CHAT_MESSAGES_DELETED_EVENT, () => scheduleSync(3_000));
    window.addEventListener("chat-messages-updated", () => scheduleSync(3_000));
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) void runSync();
    });
    scheduleSync(15_000);
}
