"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { canvasToSmallDataUrl } from "@/lib/canvas-encode";
import {
    CHAT_INITIAL_VISIBLE_MESSAGE_COUNT,
    CHAT_LOAD_MORE_MESSAGE_COUNT,
    CHAT_REQUEST_REPLY_EVENT,
    ChatSession,
    clearChatSessionMessages,
    clearChatSessionToolHistory,
    saveChatSessions,
    loadChatSessions,
    loadChatMessages,
    loadChatContacts,
    getChatMessagePreview,
    pushChatMessage,
    removeChatContact,
    normalizeVisionImagePromptLimit,
    MAX_VISION_IMAGE_PROMPT_LIMIT,
    loadChatAppSettings,
    saveChatAppSettings,
    resolveChatUserAvatar,
    resolveVisionImagePromptLimit,
    type ChatMessage,
} from "@/lib/chat-storage";
import {
    GROUP_SELF_KEY,
    applyGroupAdminAction,
    buildGroupAdminNoticeText,
    canGroupAdminAct,
    formatMuteDurationLabel,
    formatMuteRemainingLabel,
    getGroupMemberDisplayName,
    getGroupMuteRemainingMs,
    getGroupOwnerKey,
    getGroupRole,
    pruneExpiredGroupMutes,
    type GroupAdminAction,
} from "@/lib/group-admin";
import { clearChatOfflineTurns } from "@/lib/chat-offline-storage";
import { removeChatSessionCompletely } from "@/lib/chat-session-remove";
import { triggerDeleteFriendReaction } from "@/lib/friend-request-engine";
import { loadCharacters, saveCharacters } from "@/lib/character-storage";
import { isAgentComputerConfigured } from "@/lib/agent-computer";
import { CharacterComputerPage } from "./character-computer-page";
import { ChatInfoSky } from "./chat-info-sky";
import { resolveUserIdentity, loadApiConfigs, loadBindingConfig, loadPresets, resolveBinding } from "@/lib/settings-storage";
import { sendLLMRequest } from "@/lib/chat-engine";
import { clearStatusRegionConfig, getStatusRegionConfig, hasOwnStatusRegionConfig, saveStatusRegionConfig, presetSupportsStatusRegion, isCustomStatusRegionActive, STATUS_REGION_SCHEME_TARGET, STATUS_REGION_UPDATED_EVENT, type StatusRegionConfig } from "@/lib/chat-status-region";
import { downloadFile } from "@/lib/download-utils";
import { createChatRecordExport, importChatRecordFile } from "@/lib/chat-record-transfer";
import { getSchemes, saveScheme, deleteScheme, type CSSScheme } from "@/lib/css-scheme-storage";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { KeyboardAutoSendDebounceItem } from "@/components/chat/keyboard-auto-send-debounce-item";
import { ChatRulesUpdateItem } from "./chat-rules-update-item";
import { OfflineRulesUpdateItem } from "./offline-rules-update-item";
import { MoodTrackItem } from "./mood-track-item";
import { GroupTopicItem } from "./group-topic-item";
import { SessionChatSoundsSection } from "@/components/chat/session-chat-sounds";
import { FutureLettersSection } from "@/components/chat/future-letters-section";
import { FloatInviteSection } from "@/components/chat/float-invite-section";
import { AutoScheduleSection } from "@/components/chat/auto-schedule-section";
import { PeekPhoneSection } from "@/components/chat/peek-phone-section";
import { ChatTextImportDialog } from "@/components/chat/chat-text-import-dialog";
import { ChevronRight, Image as ImageIcon, Video, Mic, UserMinus, UserPlus, Users, Pin, Ban, MessageSquare, Search, AlertCircle, Code, Laptop, Trash2, Smile, Sparkles, X, Play, Upload, Download, Save, FolderOpen, Camera, RefreshCw, type LucideIcon } from "lucide-react";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import { ConfirmDialog } from "@/components/ui/modal";
import { CHAT_SESSION_CSS_EXAMPLE } from "@/lib/css-examples";
import { Toggle, Input } from "@/components/ui/form";
import { normalizeOfflineStyle, OFFLINE_STYLE_LABELS, type OfflineStyle } from "@/lib/chat-offline-bridge";
import { isAiSelfCharacter } from "@/lib/real-world/prompt";
import { PageShell } from "@/components/ui/page-shell";
import { AfterPaint } from "@/components/ui/after-paint";

// 自定義狀態列預填模板：微博主頁（契約=「狀態列」章節整段正文，含【邏輯】【格式】與包裹要求）
// 預覽用的預設示例資料：契約沒有自帶示例時兜底，欄位與下面的微博模板對應
const STATUS_REGION_STARTER_PREVIEW = "名字=林晚\n認證=美食探店博主 · 深夜覓食團成員\n簡介=白天寫方案，晚上尋宵夜｜私信不回工作請走郵箱\n關注=132\n粉絲=8.7萬\n帖子=23分鐘前|誰懂啊，加班到十點，樓下面館居然還給我留了最後一碗牛肉麵🥹 #深夜食堂# 老闆說看我常來……突然就不想跳槽了|🍜🌃✨|56|203|1.2萬\n評論=小奶糖|這就是深夜的意義吧|贊 231\n評論=風住了|老闆收留我當洗碗工吧，只求管飯|贊 89\n評論=momo不吃香菜|蹲一個麵館定位！|贊 156";

const STATUS_REGION_STARTER_CONTRACT = [
    "【邏輯】你在維護自己的微博主頁。每行一個欄位，用=分隔，除格式列出的欄位外不要輸出其他內容；帖子與評論要符合當前劇情與你的心境，網友評論可玩梗。按生成的內容整塊用 [狀態列]...[/狀態列] 包裹輸出。",
    "【格式】",
    "[狀態列]",
    "名字=<微博暱稱>",
    "認證=<一句認證/身份標籤>",
    "簡介=<一句個性簽名，隨劇情心境更新>",
    "關注=<數字>",
    "粉絲=<數字，可帶萬>",
    "帖子=<時間，如 5分鐘前>|<微博正文，可帶 #話題#>|<0~4個emoji當配圖，沒有留空>|<轉發數>|<評論數>|<點贊數>",
    "評論=<網友暱稱>|<評論內容>|<點贊數>",
    "評論=<網友暱稱>|<評論內容>|<點贊數>",
    "評論=<網友暱稱>|<評論內容>|<點贊數>",
    "[/狀態列]",
].join("\n");

const STATUS_REGION_STARTER_RENDER = `<style>
  :root{--bg:#fff;--text:#333;--sub:#93999f;--accent:#ff8200;--soft:#f6f7f9;--line:#f0f1f3}
  @media (prefers-color-scheme:dark){:root{--bg:#1c1c1e;--text:#e8e8ea;--sub:#8e8e93;--soft:#2a2a2c;--line:#333}}
  body{margin:0;font:12.5px/1.6 -apple-system,system-ui,sans-serif;color:var(--text);background:transparent}
  .wb{background:var(--bg);border-radius:14px;overflow:hidden;box-shadow:0 2px 10px rgba(0,0,0,.06)}
  .cover{height:44px;background:linear-gradient(120deg,#ffb46b,#ff7d52 55%,#f65e7c)}
  .head{padding:0 14px 10px}
  .ava{width:52px;height:52px;border-radius:50%;margin-top:-24px;border:3px solid var(--bg);
       display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:700;color:#fff}
  .nrow{display:flex;align-items:center;gap:5px;margin-top:6px}
  .name{font-size:15px;font-weight:700}
  .vip{width:15px;height:15px;border-radius:50%;background:#ffa100;color:#fff;font-size:10px;font-weight:800;
       display:inline-flex;align-items:center;justify-content:center}
  .verify{color:var(--accent);font-size:11px;margin-top:2px}
  .bio{color:var(--sub);font-size:11.5px;margin-top:3px}
  .stats{display:flex;gap:16px;margin-top:8px;font-size:11px;color:var(--sub)}
  .stats b{color:var(--text);font-size:12.5px;margin-right:3px}
  .post{margin:0 10px;padding:10px 4px 8px;border-top:1px solid var(--line)}
  .ptime{font-size:10.5px;color:var(--sub)}
  .ptxt{margin-top:4px;white-space:pre-wrap;word-break:break-word}
  .topic{color:#ff8200}
  .pics{display:flex;gap:5px;margin-top:8px}
  .pic{flex:0 0 30%;aspect-ratio:1;border-radius:8px;background:var(--soft);
       display:flex;align-items:center;justify-content:center;font-size:30px}
  .bar{display:flex;margin-top:8px;color:var(--sub);font-size:11px}
  .bar span{flex:1;text-align:center}
  .cmts{margin:0 10px 10px;background:var(--soft);border-radius:10px;padding:8px 10px}
  .cmt{display:flex;gap:7px;padding:5px 0}
  .cmt+.cmt{border-top:1px solid var(--line)}
  .cava{width:22px;height:22px;border-radius:50%;flex:none;
        display:flex;align-items:center;justify-content:center;font-size:10px;color:#fff}
  .cbody{flex:1;min-width:0}
  .cname{color:#eb7340;font-size:11px}
  .ctxt{font-size:11.5px;word-break:break-word}
  .clike{font-size:10px;color:var(--sub);flex:none;padding-top:2px}
</style>
<div id="app"></div>
<script>
(function(){
  var G=[["#f89b6c","#f65e7c"],["#6cb6f8","#5e7cf6"],["#8ce08a","#3cb98f"],["#c99bf5","#8a6cf6"],["#f8d06c","#f6975e"]];
  function grad(s){var n=0;for(var i=0;i<s.length;i++)n+=s.charCodeAt(i);var g=G[n%G.length];
    return "linear-gradient(135deg,"+g[0]+","+g[1]+")";}
  function el(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;
    if(txt!=null)e.textContent=txt;return e;}
  var d={},cmts=[];
  (window.STATUS_RAW||"").split(/\\r?\\n/).forEach(function(line){
    var i=line.indexOf("=");if(i<1)return;
    var k=line.slice(0,i).trim(),v=line.slice(i+1).trim();
    if(k==="評論")cmts.push(v);else d[k]=v;
  });
  var name=d["名字"]||"微博使用者";
  var app=document.getElementById("app"),wb=el("div","wb");
  wb.appendChild(el("div","cover"));
  var head=el("div","head");
  var ava=el("div","ava",name.slice(0,1));ava.style.background=grad(name);head.appendChild(ava);
  var nrow=el("div","nrow");nrow.appendChild(el("span","name",name));
  nrow.appendChild(el("span","vip","V"));head.appendChild(nrow);
  if(d["認證"])head.appendChild(el("div","verify","\\u5fae\\u535a\\u8ba4\\u8bc1\\uff1a"+d["認證"]));
  if(d["簡介"])head.appendChild(el("div","bio",d["簡介"]));
  var st=el("div","stats"),s1=el("span"),s2=el("span");
  s1.appendChild(el("b",null,d["關注"]||"0"));s1.appendChild(document.createTextNode("關注"));
  s2.appendChild(el("b",null,d["粉絲"]||"0"));s2.appendChild(document.createTextNode("粉絲"));
  st.appendChild(s1);st.appendChild(s2);head.appendChild(st);wb.appendChild(head);
  if(d["帖子"]){
    var f=d["帖子"].split("|"),post=el("div","post");
    post.appendChild(el("div","ptime",(f[0]||"剛剛")+" \\u00b7 來自微博手機版"));
    var ptxt=el("div","ptxt");
    (f[1]||"").split(/(#[^#]{1,20}#)/).forEach(function(seg){
      if(!seg)return;
      ptxt.appendChild(seg.charAt(0)==="#"&&seg.charAt(seg.length-1)==="#"?el("span","topic",seg):document.createTextNode(seg));
    });
    post.appendChild(ptxt);
    var emo=Array.from(f[2]||"").filter(function(c){return c.trim()&&!/[\\ufe0f\\u200d]/.test(c)});
    if(emo.length){var pics=el("div","pics");
      emo.slice(0,3).forEach(function(c){pics.appendChild(el("div","pic",c));});
      post.appendChild(pics);}
    var bar=el("div","bar");
    bar.appendChild(el("span",null,"\\u21bb "+(f[3]||"0")));
    bar.appendChild(el("span",null,"\\ud83d\\udcac "+(f[4]||"0")));
    bar.appendChild(el("span",null,"\\u2661 "+(f[5]||"0")));
    post.appendChild(bar);wb.appendChild(post);
  }
  if(cmts.length){
    var box=el("div","cmts");
    cmts.forEach(function(line){
      var p=line.split("|"),c=el("div","cmt");
      var ca=el("div","cava",(p[0]||"?").slice(0,1));ca.style.background=grad(p[0]||"?");
      var body=el("div","cbody");
      body.appendChild(el("div","cname",p[0]||"網友"));
      body.appendChild(el("div","ctxt",p[1]||""));
      c.appendChild(ca);c.appendChild(body);
      c.appendChild(el("div","clike","\\u2661 "+String(p[2]||"").replace(/[^0-9.\\u4e07\\u4ebf]/g,"")));
      box.appendChild(c);
    });
    wb.appendChild(box);
  }
  app.appendChild(wb);
})();
</` + `script>`;

import {
    DEFAULT_CHAT_BILINGUAL_PROMPT,
    DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT,
    DEFAULT_GROUP_OFFLINE_CHAT_BILINGUAL_PROMPT,
    DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT,
    normalizeStoredBilingualPrompt,
} from "@/lib/bilingual-prompt-defaults";
import { CHAR_LANGUAGE_PRESETS, loadCharLanguage, saveCharLanguage } from "@/lib/char-language";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import { MessageBubble, isStandaloneHtmlPreviewContent } from "./message-bubble";
import { ScreenEffectSettingsModal } from "./screen-effect-settings-modal";

type ChatSettingsPanelProps = {
    /** 跟聊天室同一片天空；使用者自己設了顏色或自訂 CSS 時是 false */
    art?: boolean;
    /** 使用者自己放的背景圖；有的話鋪這張，不鋪天空 */
    photo?: string | null;
    session: ChatSession;
    onClose: () => void;
    onJumpToMessage?: (messageId: string) => void;
    onDeleteFriend?: () => void;
    onSessionDeleted?: () => void;
    onToolHistoryCleared?: () => void;
    onOfflineHistoryCleared?: () => void;
    offlineHistoryBusy?: boolean;
};

const chatInfoIconStyle = (color: string): CSSProperties => ({
    "--icon-color": color,
} as CSSProperties);

type SearchResultRole = "user" | "assistant" | "system";
type SearchResultMediaType = NonNullable<ChatMessage["mediaType"]>;
const SEARCH_RESULT_LIMIT = 80;
const SEARCH_TEXT_SCAN_LIMIT = 20_000;
const SEARCH_SCAN_CHUNK_SIZE = 120;

const SEARCH_MEDIA_BUBBLE_TYPES = new Set<SearchResultMediaType>([
    "sticker",
    "red_packet",
    "transfer",
    "payment_request",
    "gift",
    "image",
    "location",
    "music_share",
    "xiaohongshu_note_share",
    "media_file",
]);

const SEARCH_VISUAL_MEDIA_TYPES = new Set<SearchResultMediaType>([
    ...SEARCH_MEDIA_BUBBLE_TYPES,
    "audio",
    "video",
    "quote",
]);

const SEARCH_ACTION_MEDIA_TYPES = new Set<SearchResultMediaType>([
    "poke",
    "accept_red_packet",
    "decline_red_packet",
    "accept_transfer",
    "decline_transfer",
    "accept_payment_request",
    "decline_payment_request",
    "group_admin_notice",
]);

function getSearchResultRole(msg: ChatMessage): SearchResultRole {
    if (msg.role === "system" || (msg.mediaType && SEARCH_ACTION_MEDIA_TYPES.has(msg.mediaType))) return "system";
    return msg.role === "user" ? "user" : "assistant";
}

function isSearchHiddenMessage(msg: ChatMessage): boolean {
    return msg.role === "tool"
        || msg.mediaType === "tool_call"
        || msg.mediaType === "tool_result"
        || msg.mediaType === "tool_notice"
        || msg.mediaType === "memory_write_request"
        || Boolean(msg.nativeToolCalls?.length && !msg.content.trim());
}

function isSearchVisibleMessage(msg: ChatMessage): boolean {
    if (isSearchHiddenMessage(msg)) return false;
    if (msg.mediaType && SEARCH_VISUAL_MEDIA_TYPES.has(msg.mediaType)) return true;
    if (msg.statusPanel || msg.innerMonologue) return true;
    return Boolean(getSearchResultText(msg));
}

function getSearchResultText(msg: ChatMessage): string {
    return (msg.content.trim() || getChatMessagePreview(msg)).trim();
}

function clipSearchText(value: unknown): string {
    return String(value ?? "").slice(0, SEARCH_TEXT_SCAN_LIMIT);
}

function getSearchHaystack(msg: ChatMessage): string {
    return [
        clipSearchText(msg.content),
        clipSearchText(getChatMessagePreview(msg)),
        clipSearchText(msg.mediaData?.label),
        clipSearchText(msg.mediaData?.musicTitle),
        clipSearchText(msg.mediaData?.xiaohongshuTitle),
        clipSearchText(msg.mediaData?.giftName),
        clipSearchText(msg.senderName),
    ].filter(Boolean).join("\n");
}

function ChatInfoIcon({ icon: Icon, color }: { icon: LucideIcon; color: string }) {
    return (
        <span className="chat-info-icon" style={chatInfoIconStyle(color)}>
            <Icon size={22} strokeWidth={1.75} />
        </span>
    );
}

function fileToAvatarDataUrl(file: File, maxSize = 640, quality = 0.86): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => {
            const image = new Image();
            image.onerror = reject;
            image.onload = () => {
                const scale = Math.min(maxSize / image.width, maxSize / image.height, 1);
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(image.width * scale));
                canvas.height = Math.max(1, Math.round(image.height * scale));
                const context = canvas.getContext("2d");
                if (!context) { reject(new Error("無法處理圖片")); return; }
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                resolve(canvasToSmallDataUrl(canvas, quality));
            };
            image.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
    });
}

export function ChatSettingsPanel({
    art,
    photo,
    session,
    onClose,
    onJumpToMessage,
    onDeleteFriend,
    onSessionDeleted,
    onToolHistoryCleared,
    onOfflineHistoryCleared,
    offlineHistoryBusy = false,
}: ChatSettingsPanelProps) {
    const [backgroundImage, setBackgroundImage] = useState<string>(session.backgroundImage || "");
    const [alias, setAlias] = useState<string>(session.alias || "");
    const [characterRemarkForUser, setCharacterRemarkForUser] = useState<string>(session.characterRemarkForUser || "");
    const [notifyAliasChange, setNotifyAliasChange] = useState(session.notifyCharacterOnAliasChange === true);
    const [refreshingCharacterRemark, setRefreshingCharacterRemark] = useState(false);
    const [videoBackground, setVideoBackground] = useState<string>(session.videoBackground || "");
    const [voiceBackground, setVoiceBackground] = useState<string>(session.voiceBackground || "");
    const [isPinned, setIsPinned] = useState(session.isPinned || false);
    // 模擬拉黑：拉黑期間使用者發出的訊息會被對方拒收（仿微信紅色感嘆號）
    const [isBlacklisted, setIsBlacklisted] = useState(session.isBlacklisted || false);
    // 自定義狀態列（狀態區）
    const [statusRegion, setStatusRegion] = useState<StatusRegionConfig>(() => getStatusRegionConfig(session.id, !session.isGroup));
    const [statusUsesGlobal, setStatusUsesGlobal] = useState(() => !session.isGroup && !hasOwnStatusRegionConfig(session.id));
    const [showStatusRegionDialog, setShowStatusRegionDialog] = useState(false);
    const [draftContract, setDraftContract] = useState("");
    const [draftRender, setDraftRender] = useState("");
    const [statusPreviewRaw, setStatusPreviewRaw] = useState(STATUS_REGION_STARTER_PREVIEW);
    const [previewHtml, setPreviewHtml] = useState("");
    const statusImportInputRef = useRef<HTMLInputElement | null>(null);
    // 狀態列方案庫：複用 CSS 方案儲存，負載為 JSON（契約+渲染+示例資料），全域跨會話
    const STATUS_SCHEME_TARGET = STATUS_REGION_SCHEME_TARGET;
    const [showStatusSchemes, setShowStatusSchemes] = useState(false);
    const [statusSchemes, setStatusSchemes] = useState<CSSScheme[]>([]);
    const [statusSchemeName, setStatusSchemeName] = useState("");
    const [statusSchemeDeleteId, setStatusSchemeDeleteId] = useState<string | null>(null);
    const applyStatusScheme = (scheme: CSSScheme) => {
        try {
            const parsed = JSON.parse(scheme.css) as Record<string, unknown>;
            const contract = typeof parsed.contract === "string" ? parsed.contract : "";
            const renderHtml = typeof parsed.renderHtml === "string" ? parsed.renderHtml : "";
            if (!contract && !renderHtml) throw new Error("empty");
            setDraftContract(contract);
            setDraftRender(renderHtml);
            if (typeof parsed.previewRaw === "string" && parsed.previewRaw) setStatusPreviewRaw(parsed.previewRaw);
            setPreviewHtml(renderHtml);
        } catch {
            alert("方案資料損壞，無法套用");
        }
    };
    const exportStatusRegion = () => {
        const payload = { type: "ai-phone-status-region", version: 1, contract: draftContract, renderHtml: draftRender, previewRaw: statusPreviewRaw };
        void downloadFile(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), "自訂狀態列.json");
    };
    const importStatusRegion = (file: File) => {
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(String(reader.result || "")) as Record<string, unknown>;
                const contract = typeof parsed.contract === "string" ? parsed.contract : "";
                const renderHtml = typeof parsed.renderHtml === "string" ? parsed.renderHtml : "";
                if (!contract && !renderHtml) throw new Error("empty");
                setDraftContract(contract);
                setDraftRender(renderHtml);
                if (typeof parsed.previewRaw === "string" && parsed.previewRaw) setStatusPreviewRaw(parsed.previewRaw);
                setPreviewHtml(renderHtml);
            } catch {
                alert("匯入失敗：不是有效的狀態列配置檔案");
            }
        };
        reader.readAsText(file);
    };
    const statusPresetSupported = useMemo(() => {
        if (session.isGroup) return false;
        try {
            const slot = resolveBinding(loadBindingConfig(), session.contactId, "chat");
            const presets = loadPresets();
            const preset = (slot.presetId ? presets.find(item => item.id === slot.presetId) : null) ?? presets.find(item => item.builtIn) ?? null;
            return !!preset && presetSupportsStatusRegion(preset.prompts.map(item => item.content));
        } catch { return false; }
    }, [session.isGroup, session.contactId]);
    const saveStatusRegion = (next: StatusRegionConfig) => {
        setStatusRegion(next);
        saveStatusRegionConfig(session.id, next);
        setStatusUsesGlobal(!session.isGroup && !hasOwnStatusRegionConfig(session.id));
    };
    // 小卷的狀態列工具寫入後廣播，這裡同步重新整理——否則本頁狀態只在掛載時初始化一次，
    // 面板開著的時候被寫入就會停在舊值，表現為「後臺寫了、前臺看不到」。
    // 彈窗正開著時連草稿一起換掉，使用者看到的就是小卷剛寫的那份，可繼續手改。
    useEffect(() => {
        const onExternalWrite = (event: Event) => {
            const detail = (event as CustomEvent<{ sessionId?: string }>).detail;
            if (detail?.sessionId && detail.sessionId !== session.id) return;
            const next = getStatusRegionConfig(session.id, !session.isGroup);
            setStatusRegion(next);
            setStatusUsesGlobal(!session.isGroup && !hasOwnStatusRegionConfig(session.id));
            if (showStatusRegionDialog) {
                setDraftContract(next.contract || STATUS_REGION_STARTER_CONTRACT);
                setDraftRender(next.renderHtml || STATUS_REGION_STARTER_RENDER);
                setStatusPreviewRaw(next.previewRaw || STATUS_REGION_STARTER_PREVIEW);
                setPreviewHtml("");
            }
        };
        window.addEventListener(STATUS_REGION_UPDATED_EVENT, onExternalWrite);
        return () => window.removeEventListener(STATUS_REGION_UPDATED_EVENT, onExternalWrite);
    }, [session.id, session.isGroup, showStatusRegionDialog]);
    const openStatusRegionDialog = () => {
        setDraftContract(statusRegion.contract || STATUS_REGION_STARTER_CONTRACT);
        setDraftRender(statusRegion.renderHtml || STATUS_REGION_STARTER_RENDER);
        // 示例資料跟著契約走：小卷寫入時會一併給出，否則內建樣例的欄位對不上新契約
        setStatusPreviewRaw(statusRegion.previewRaw || STATUS_REGION_STARTER_PREVIEW);
        setPreviewHtml("");
        setShowStatusRegionDialog(true);
    };
    const [visionImagePromptLimit, setVisionImagePromptLimit] = useState(() => resolveVisionImagePromptLimit(session));
    const [visionLimitUsesGlobal, setVisionLimitUsesGlobal] = useState(session.visionImagePromptLimitUsesGlobal !== false);
    const [taiwanPhrasing, setTaiwanPhrasing] = useState(() => loadChatAppSettings().taiwanPhrasing !== false);
    const [bilingualTranslationEnabled, setBilingualTranslationEnabled] = useState(session.bilingualTranslationEnabled !== false);
    const [offlineSummaryRetry, setOfflineSummaryRetry] = useState(session.offlineSummaryRetry !== false);
    const [offlineStyle, setOfflineStyle] = useState<OfflineStyle>(normalizeOfflineStyle(session.offlineStyle));
    // 本體私聊的線下照本體規則，不顯示寫法選項
    const showOfflineStyle = !!session.isGroup || !isAiSelfCharacter(session.contactId);
    const [collapseBilingualTranslation, setCollapseBilingualTranslation] = useState(session.collapseBilingualTranslation !== false);
    const [discardInvalidStickers, setDiscardInvalidStickers] = useState(session.discardInvalidStickers === true);
    // 流式生成：按會話區分（線上/線下），存 ChatSession 欄位，預設關
    const [streamOnline, setStreamOnline] = useState(session.streamOnline === true);
    const [streamOffline, setStreamOffline] = useState(session.streamOffline === true);
    const defaultBilingualPrompt = session.isGroup ? DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT : DEFAULT_CHAT_BILINGUAL_PROMPT;
    const defaultOfflineBilingualPrompt = session.isGroup ? DEFAULT_GROUP_OFFLINE_CHAT_BILINGUAL_PROMPT : DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT;
    // 儲存值若仍是舊版出廠預設（簡體譯文），讀取時換成現行預設，不回寫
    const [bilingualTranslationPrompt, setBilingualTranslationPrompt] = useState(normalizeStoredBilingualPrompt(session.bilingualTranslationPrompt, defaultBilingualPrompt));
    const [bilingualPromptDraft, setBilingualPromptDraft] = useState(normalizeStoredBilingualPrompt(session.bilingualTranslationPrompt, defaultBilingualPrompt));
    const [offlineBilingualTranslationPrompt, setOfflineBilingualTranslationPrompt] = useState(normalizeStoredBilingualPrompt(session.offlineBilingualTranslationPrompt, defaultOfflineBilingualPrompt));
    const [offlineBilingualPromptDraft, setOfflineBilingualPromptDraft] = useState(normalizeStoredBilingualPrompt(session.offlineBilingualTranslationPrompt, defaultOfflineBilingualPrompt));
    // 他說的語言：每個角色一個設定；空＝跟著聊天
    const [charLanguage, setCharLanguage] = useState(() => (session.isGroup ? "" : loadCharLanguage(session.contactId)));
    const charLanguageIsPreset = !charLanguage || (CHAR_LANGUAGE_PRESETS as readonly string[]).includes(charLanguage);
    const [charLanguageOther, setCharLanguageOther] = useState(!charLanguageIsPreset);
    const changeCharLanguage = (value: string) => {
        setCharLanguage(value);
        saveCharLanguage(session.contactId, value);
    };
    const [customCSS, setCustomCSS] = useState(() => {
        // Read latest CSS from storage (in case 小卷 updated it)
        const sessions = loadChatSessions();
        const latest = sessions.find(s => s.id === session.id);
        return (latest as Record<string, unknown>)?.customCSS as string || session.customCSS || "";
    });

    const [showConfirmClear, setShowConfirmClear] = useState(false);
    const [showConfirmStatusGlobal, setShowConfirmStatusGlobal] = useState(false);
    const [showConfirmClearOffline, setShowConfirmClearOffline] = useState(false);
    const [showConfirmClearTools, setShowConfirmClearTools] = useState(false);
    const [showConfirmDeleteSession, setShowConfirmDeleteSession] = useState(false);
    const [showConfirmDelete, setShowConfirmDelete] = useState(false);
    const [editingAlias, setEditingAlias] = useState(false);
    const [editingBilingualPrompt, setEditingBilingualPrompt] = useState(false);
    const [editingCSS, setEditingCSS] = useState(false);
    const [showScreenEffects, setShowScreenEffects] = useState(false);
    const [showSearch, setShowSearch] = useState(false);
    // TA 的電腦：翻看角色雲端電腦（連線了角色電腦才顯示入口）
    const [showComputer, setShowComputer] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [submittedSearchQuery, setSubmittedSearchQuery] = useState("");
    const [searchHistoryMessages, setSearchHistoryMessages] = useState<ChatMessage[]>([]);
    const [searchHasMore, setSearchHasMore] = useState(false);
    const [searchResults, setSearchResults] = useState<ChatMessage[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const searchRunRef = useRef(0);
    const chatRecordImportRef = useRef<HTMLInputElement | null>(null);
    const [showTextImport, setShowTextImport] = useState(false);
    const [chatTransferBusy, setChatTransferBusy] = useState(false);
    const [chatTransferStatus, setChatTransferStatus] = useState<{ success: boolean; message: string } | null>(null);
    const [showAvatarDialog, setShowAvatarDialog] = useState(false);
    const [, setAvatarRevision] = useState(0);
    const ownAvatarInputRef = useRef<HTMLInputElement | null>(null);
    const characterAvatarInputRef = useRef<HTMLInputElement | null>(null);

    const loadSearchHistoryWindow = (count = CHAT_INITIAL_VISIBLE_MESSAGE_COUNT) => {
        const visibleMessages = loadChatMessages(session.id).filter(isSearchVisibleMessage);
        const nextCount = Math.min(Math.max(count, CHAT_INITIAL_VISIBLE_MESSAGE_COUNT), visibleMessages.length);
        setSearchHistoryMessages(visibleMessages.slice(-nextCount).reverse());
        setSearchHasMore(nextCount < visibleMessages.length);
    };

    const openSearchPanel = () => {
        searchRunRef.current += 1;
        setSearchQuery("");
        setSubmittedSearchQuery("");
        setSearchResults([]);
        setIsSearching(false);
        loadSearchHistoryWindow();
        setShowSearch(true);
    };

    const closeSearchPanel = () => {
        searchRunRef.current += 1;
        setShowSearch(false);
        setSearchQuery("");
        setSubmittedSearchQuery("");
        setSearchResults([]);
        setSearchHistoryMessages([]);
        setSearchHasMore(false);
        setIsSearching(false);
    };

    const loadMoreSearchHistory = () => {
        const visibleMessages = loadChatMessages(session.id).filter(isSearchVisibleMessage);
        const nextCount = Math.min(searchHistoryMessages.length + CHAT_LOAD_MORE_MESSAGE_COUNT, visibleMessages.length);
        setSearchHistoryMessages(visibleMessages.slice(-nextCount).reverse());
        setSearchHasMore(nextCount < visibleMessages.length);
    };

    const runSearch = () => {
        const rawQuery = searchQuery.trim();
        const runId = searchRunRef.current + 1;
        searchRunRef.current = runId;
        setSubmittedSearchQuery(rawQuery);

        if (!rawQuery) {
            setSearchResults([]);
            setIsSearching(false);
            loadSearchHistoryWindow();
            return;
        }

        const needle = rawQuery.toLowerCase();
        const results: ChatMessage[] = [];
        setSearchResults([]);
        setIsSearching(true);

        window.setTimeout(() => {
            if (searchRunRef.current !== runId) return;
            const msgs = loadChatMessages(session.id);
            let index = msgs.length - 1;

            const scanChunk = () => {
                if (searchRunRef.current !== runId) return;

                const stop = Math.max(-1, index - SEARCH_SCAN_CHUNK_SIZE);
                for (; index > stop && results.length < SEARCH_RESULT_LIMIT; index -= 1) {
                    const msg = msgs[index];
                    if (!isSearchVisibleMessage(msg)) continue;
                    const haystack = getSearchHaystack(msg);
                    if (haystack && haystack.toLowerCase().includes(needle)) results.push(msg);
                }

                if (results.length >= SEARCH_RESULT_LIMIT || index < 0) {
                    setSearchResults([...results]);
                    setIsSearching(false);
                    return;
                }

                window.setTimeout(scanChunk, 0);
            };

            scanChunk();
        }, 0);
    };

    const [groupName, setGroupName] = useState(session.groupName || "");

    const characters = loadCharacters();
    const character = characters.find(c => c.id === session.contactId);

    const characterName = session.isGroup
        ? (groupName || session.groupName || "群聊")
        : (alias || character?.name || `User_${session.contactId.slice(-4)}`);

    const exportChatRecords = async () => {
        if (chatTransferBusy) return;
        setChatTransferBusy(true);
        setChatTransferStatus(null);
        try {
            const blob = await createChatRecordExport(session, characterName);
            const safeName = characterName.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 40) || "聊天";
            await downloadFile(blob, `Float-${safeName}-聊天記錄.json`);
            setChatTransferStatus({ success: true, message: `已匯出 ${loadChatMessages(session.id).length} 條訊息。` });
        } catch (error) {
            setChatTransferStatus({ success: false, message: error instanceof Error ? error.message : "匯出失敗" });
        } finally {
            setChatTransferBusy(false);
        }
    };

    const importChatRecords = async (file: File) => {
        if (chatTransferBusy) return;
        setChatTransferBusy(true);
        setChatTransferStatus(null);
        try {
            const result = await importChatRecordFile(file, session);
            setChatTransferStatus({
                success: true,
                message: `已匯入 ${result.inserted} 條訊息，恢復 ${result.mediaRestored} 個媒體檔案${result.skipped ? `，跳過 ${result.skipped} 條重複或無效記錄` : ""}。`,
            });
        } catch (error) {
            setChatTransferStatus({ success: false, message: error instanceof Error ? error.message : "匯入失敗" });
        } finally {
            setChatTransferBusy(false);
            if (chatRecordImportRef.current) chatRecordImportRef.current.value = "";
        }
    };

    // Group members
    const groupChars = session.isGroup
        ? (session.participantIds || []).map(id => characters.find(c => c.id === id)).filter(Boolean)
        : [];
    const userIdentity = resolveUserIdentity(session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
    const effectiveUserAvatar = resolveChatUserAvatar(session, userIdentity?.avatarUrl);
    const [notifyAvatarChange, setNotifyAvatarChange] = useState(session.notifyCharacterOnUserAvatarChange !== false);

    const updateOwnAvatar = async (file: File) => {
        const avatarUrl = await fileToAvatarDataUrl(file);
        updateSession({ userAvatarOverride: avatarUrl });
        if (notifyAvatarChange) {
            const occurredAt = new Date();
            const eventTime = occurredAt.toLocaleString("zh-CN", { hour12: false });
            const userLabel = userIdentity?.name || "使用者";
            pushChatMessage({
                sessionId: session.id,
                role: "system",
                mediaType: "system_instruction",
                mediaData: { compactSystemInstruction: true, shortTermMemoryEvent: true },
                content: `${userLabel}更換了頭像\n<hidden-system>私聊頭像更新：時間：${eventTime}；${userLabel}更換了當前私聊頭像，並希望${character?.name || characterName}對此做出反應。這是需要保留的近期私聊事件。</hidden-system>`,
            });
            window.setTimeout(() => {
                window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail: { sessionId: session.id } }));
            }, 0);
        }
        setAvatarRevision(value => value + 1);
    };

    const updateCharacterAvatar = async (file: File) => {
        const avatar = await fileToAvatarDataUrl(file);
        const latest = loadCharacters();
        saveCharacters(latest.map(item => item.id === session.contactId
            ? { ...item, avatar, updatedAt: new Date().toISOString() }
            : item));
        setAvatarRevision(value => value + 1);
    };

    const handleAvatarInput = async (event: React.ChangeEvent<HTMLInputElement>, action: "own" | "character") => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        try {
            if (action === "own") await updateOwnAvatar(file);
            else await updateCharacterAvatar(file);
        } catch (error) {
            console.error("Failed to update avatar", error);
            alert("頭像圖片處理失敗，請換一張圖片重試");
        }
    };

    // ── Group member management ──
    const [, setRosterVersion] = useState(0); // bump to re-render after admin actions
    const [memberActionKey, setMemberActionKey] = useState<string | null>(null);
    const [mutePickerKey, setMutePickerKey] = useState<string | null>(null);
    const [showInvitePicker, setShowInvitePicker] = useState(false);
    const [allowAdminOnUser, setAllowAdminOnUser] = useState(session.allowAdminActionsOnUser === true);
    if (session.isGroup) pruneExpiredGroupMutes(session);
    const userName = userIdentity?.name || "使用者";
    const ownerKey = session.isGroup ? getGroupOwnerKey(session) : "";
    const roleLabel = (key: string): string => {
        const role = getGroupRole(session, key);
        return role === "owner" ? "群主" : role === "admin" ? "管理員" : "";
    };
    type MemberEntry = { key: string; name: string; avatar?: string; muteMs: number };
    const memberEntries: MemberEntry[] = session.isGroup
        ? [
            ...(session.isSpectator ? [] : [{
                key: GROUP_SELF_KEY,
                name: `${userName}（我）`,
                avatar: effectiveUserAvatar || undefined,
                muteMs: getGroupMuteRemainingMs(session, GROUP_SELF_KEY),
            }]),
            ...groupChars.map(c => ({
                key: c!.id,
                name: c!.name,
                avatar: c!.avatar || undefined,
                muteMs: getGroupMuteRemainingMs(session, c!.id),
            })),
        ]
        : [];
    const memberActionsFor = (key: string): { action: GroupAdminAction; label: string; danger?: boolean }[] => {
        if (!session.isGroup || session.isSpectator) return [];
        const items: { action: GroupAdminAction; label: string; danger?: boolean }[] = [];
        if (canGroupAdminAct(session, GROUP_SELF_KEY, "transfer_owner", key)) items.push({ action: "transfer_owner", label: "轉讓群主" });
        if (canGroupAdminAct(session, GROUP_SELF_KEY, "set_admin", key)) items.push({ action: "set_admin", label: "設為管理員" });
        if (canGroupAdminAct(session, GROUP_SELF_KEY, "unset_admin", key)) items.push({ action: "unset_admin", label: "取消管理員" });
        if (canGroupAdminAct(session, GROUP_SELF_KEY, "mute", key)) items.push({ action: "mute", label: "禁言" });
        if (canGroupAdminAct(session, GROUP_SELF_KEY, "unmute", key)) items.push({ action: "unmute", label: "解除禁言" });
        if (canGroupAdminAct(session, GROUP_SELF_KEY, "kick", key)) items.push({ action: "kick", label: "移出群聊", danger: true });
        return items;
    };
    const pushAdminNotice = (action: GroupAdminAction, actorName: string, targetKey: string, muteMinutes?: number) => {
        const targetName = getGroupMemberDisplayName(targetKey, userName);
        // role 用 user（操作人是使用者本人）：與 AI 側 assistant 動作訊息對稱，
        // UI 仍按系統通知渲染，進歷史時還原為 [A將B移出了群聊] 協議格式
        pushChatMessage({
            sessionId: session.id,
            role: "user",
            content: buildGroupAdminNoticeText(action, actorName, targetName, muteMinutes),
            mediaType: "group_admin_notice",
            mediaData: {
                adminAction: action,
                adminActorName: actorName,
                adminTargetName: targetName,
                ...(action === "mute" ? { adminMuteMinutes: muteMinutes || 10 } : {}),
            },
        });
    };
    const performAdminAction = (action: GroupAdminAction, targetKey: string, muteMinutes?: number) => {
        if (!canGroupAdminAct(session, GROUP_SELF_KEY, action, targetKey)) return;
        applyGroupAdminAction(session, action, GROUP_SELF_KEY, targetKey, muteMinutes);
        pushAdminNotice(action, userName, targetKey, muteMinutes);
        setMemberActionKey(null);
        setMutePickerKey(null);
        setShowInvitePicker(false);
        setRosterVersion(v => v + 1);
    };
    // 上帝按鈕：不走許可權矩陣，防止使用者把自己鎖死
    const reclaimOwnership = () => {
        const updates: Partial<ChatSession> = { groupOwnerId: GROUP_SELF_KEY };
        const sessions = loadChatSessions();
        const idx = sessions.findIndex(s => s.id === session.id);
        if (idx !== -1) {
            sessions[idx] = { ...sessions[idx], ...updates };
            saveChatSessions(sessions);
        }
        Object.assign(session, updates);
        pushChatMessage({
            sessionId: session.id,
            role: "user",
            content: `${userName}收回了群主身份`,
            mediaType: "group_admin_notice",
            mediaData: { adminAction: "transfer_owner", adminActorName: userName, adminTargetName: userName },
        });
        setRosterVersion(v => v + 1);
    };
    const inviteCandidates = session.isGroup
        ? loadChatContacts()
            .map(c => characters.find(ch => ch.id === c.characterId))
            .filter((c): c is NonNullable<typeof c> => Boolean(c && !(session.participantIds || []).includes(c.id)))
        : [];
    const canInvite = session.isGroup && !session.isSpectator
        && getGroupRole(session, GROUP_SELF_KEY) !== "member";
    const MUTE_DURATION_OPTIONS = [10, 60, 720, 1440, 4320];

    const updateSession = (updates: Partial<ChatSession>) => {
        const sessions = loadChatSessions();
        const sessIdx = sessions.findIndex(s => s.id === session.id);
        if (sessIdx !== -1) {
            sessions[sessIdx] = { ...sessions[sessIdx], ...updates };
            saveChatSessions(sessions);
            Object.assign(session, updates);
        }
    };

    const requestCharacterRemark = async () => {
        if (refreshingCharacterRemark || session.isGroup) return;
        setRefreshingCharacterRemark(true);
        try {
            const charLabel = character?.name || characterName;
            const userLabel = userIdentity?.name || "使用者";
            const slot = resolveBinding(loadBindingConfig(), session.contactId, "chat");
            const config = loadApiConfigs().find(item => item.id === slot.apiConfigId);
            if (!config) throw new Error(`請先給${charLabel}綁定聊天 API`);

            const presets = loadPresets();
            const preset = (slot.presetId ? presets.find(item => item.id === slot.presetId) : null)
                ?? presets.find(item => item.builtIn)
                ?? null;
            const recentMessages = loadChatMessages(session.id)
                .filter(msg => !msg.isRetracted && (msg.role === "user" || msg.role === "assistant"))
                .slice(-30);
            const historyMessages: Parameters<typeof sendLLMRequest>[2] = recentMessages.map(msg => ({
                role: msg.role === "user" ? "user" : "assistant",
                content: msg.content?.trim() || getChatMessagePreview(msg),
            }));
            const promptMessages: Parameters<typeof sendLLMRequest>[2] = [
                {
                    role: "system",
                    content: `你是${charLabel}。\n\n【角色人設】\n${character?.persona?.trim() || "未填寫"}`,
                },
                ...historyMessages,
                {
                    role: "user",
                    content: `請結合你的人設、以上最近30條聊天記錄和當前關係，給${userLabel}設定一個不超過20字的私聊備註。只輸出備註內容，不要解釋，不要模擬聊天，不要輸出標籤。`,
                },
            ];
            const rawRemark = await sendLLMRequest(
                config,
                preset,
                promptMessages,
                [],
                { characterName: charLabel, userName: userLabel },
                { skipOutputRegex: true, appId: "chat-remark", debugSessionId: session.id },
            );
            const unwrappedRemark = rawRemark
                .trim()
                .replace(/^\[給使用者備註[:：]\s*([\s\S]*?)\]$/, "$1")
                .replace(/^[“\"']|[”\"']$/g, "")
                .split(/\r?\n/, 1)[0]
                .trim();
            const nextRemark = Array.from(unwrappedRemark).slice(0, 20).join("");
            if (!nextRemark) throw new Error("AI 沒有生成有效備註，請重試");

            const updatedAt = new Date().toISOString();
            updateSession({
                characterRemarkForUser: nextRemark,
                characterRemarkForUserUpdatedAt: updatedAt,
            });
            setCharacterRemarkForUser(nextRemark);
        } catch (error) {
            alert(error instanceof Error ? error.message : "生成備註失敗，請重試");
        } finally {
            setRefreshingCharacterRemark(false);
        }
    };

    // 模擬拉黑：寫成明確的私聊系統事件，直接進入該角色的短期記憶。
    // 只做本地訊息落庫，不額外請求 AI。
    const handleToggleBlacklist = (blocked: boolean) => {
        setIsBlacklisted(blocked);
        updateSession({ isBlacklisted: blocked });

        const charLabel = character?.name || characterName;
        const userLabel = userIdentity?.name || "使用者";
        const occurredAt = new Date();
        const padTimePart = (value: number) => String(value).padStart(2, "0");
        const occurredAtText = `${occurredAt.getFullYear()}-${padTimePart(occurredAt.getMonth() + 1)}-${padTimePart(occurredAt.getDate())} ${padTimePart(occurredAt.getHours())}:${padTimePart(occurredAt.getMinutes())}:${padTimePart(occurredAt.getSeconds())}`;
        const eventContent = blocked
            ? `私聊：時間：${occurredAtText}；${userLabel}把${charLabel}私聊拉黑了，${charLabel}發出的訊息會被拒收`
            : `私聊：時間：${occurredAtText}；${userLabel}解除了對${charLabel}的私聊拉黑，${charLabel}發出的訊息恢復正常接收`;

        pushChatMessage({
            sessionId: session.id,
            role: "system",
            content: eventContent,
            mediaData: {
                blacklistEvent: blocked ? "block" : "unblock",
                blacklistCharacterName: charLabel,
                blacklistUserName: userLabel,
            },
        });
    };

    const handleClearHistory = () => {
        clearChatSessionMessages(session.id);
        setShowConfirmClear(false);
    };

    const handleClearOfflineHistory = () => {
        if (offlineHistoryBusy) return;
        clearChatOfflineTurns(session.id);
        onOfflineHistoryCleared?.();
        setShowConfirmClearOffline(false);
    };

    const handleClearToolHistory = () => {
        clearChatSessionToolHistory(session.id);
        onToolHistoryCleared?.();
        setShowConfirmClearTools(false);
    };

    const handleDeleteSession = () => {
        if (offlineHistoryBusy) return;
        removeChatSessionCompletely(session.id);
        setShowConfirmDeleteSession(false);
        onSessionDeleted?.();
    };

    const updateVisionImagePromptLimit = (value: unknown) => {
        const next = normalizeVisionImagePromptLimit(value);
        setVisionImagePromptLimit(next);
        setVisionLimitUsesGlobal(false);
        updateSession({ visionImagePromptLimit: next, visionImagePromptLimitUsesGlobal: false });
    };

    const openBilingualPromptEditor = () => {
        setBilingualPromptDraft(bilingualTranslationPrompt || defaultBilingualPrompt);
        setOfflineBilingualPromptDraft(offlineBilingualTranslationPrompt || defaultOfflineBilingualPrompt);
        setEditingBilingualPrompt(true);
    };

    const saveBilingualPromptDraft = () => {
        setBilingualTranslationPrompt(bilingualPromptDraft);
        setOfflineBilingualTranslationPrompt(offlineBilingualPromptDraft);
        updateSession({
            bilingualTranslationPrompt: bilingualPromptDraft,
            offlineBilingualTranslationPrompt: offlineBilingualPromptDraft,
        });
        setEditingBilingualPrompt(false);
    };

    const handleImageUpload = async (
        e: React.ChangeEvent<HTMLInputElement>,
        setter: React.Dispatch<React.SetStateAction<string>>,
        key: keyof ChatSession
    ) => {
        const file = e.target.files?.[0];
        if (!file) return;

        try {
            const { saveChatImageToIndexedDB } = await import("@/lib/chat-asset-storage");
            const id = await saveChatImageToIndexedDB(file);
            setter(id);
            updateSession({ [key]: id });
        } catch (error) {
            console.error("Failed to save image", error);
            alert("圖片儲存失敗，請重試");
        }
    };

    // Group video: per-participant background upload
    const [groupVideoBgs, setGroupVideoBgs] = useState<Record<string, string>>(session.groupVideoBackgrounds || {});
    const handleGroupVideoBgUpload = async (e: React.ChangeEvent<HTMLInputElement>, participantKey: string) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
            const { saveChatImageToIndexedDB } = await import("@/lib/chat-asset-storage");
            const id = await saveChatImageToIndexedDB(file);
            const updated = { ...groupVideoBgs, [participantKey]: id };
            setGroupVideoBgs(updated);
            updateSession({ groupVideoBackgrounds: updated });
        } catch {
            alert("圖片儲存失敗，請重試");
        }
    };

    const jumpToSearchMessage = (messageId: string) => {
        if (onJumpToMessage) {
            onJumpToMessage(messageId);
        }
        closeSearchPanel();
        onClose();
    };

    const renderSearchMessage = (msg: ChatMessage) => {
        const resultRole = getSearchResultRole(msg);
        const senderChar = session.isGroup && msg.senderCharacterId
            ? characters.find(c => c.id === msg.senderCharacterId) || character
            : character;
        const senderName = msg.role === "user"
            ? "我"
            : (session.isGroup ? (msg.senderName || senderChar?.name || characterName) : characterName);
        const isSystemMessage = resultRole === "system";
        const isStandaloneHtmlPreview = !msg.mediaType && isStandaloneHtmlPreviewContent(msg.content);
        const isMediaBubble = (msg.mediaType && SEARCH_MEDIA_BUBBLE_TYPES.has(msg.mediaType)) || isStandaloneHtmlPreview;
        const bubbleRole = msg.role === "user" ? "user" : "assistant";

        return (
            <div key={msg.id} className="flex flex-col gap-2">
                <div className="flex justify-center">
                    <span className="chat-sys-msg py-[2px] px-2 rounded select-none">
                        {new Date(msg.createdAt).toLocaleString(undefined, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                </div>
                {isSystemMessage ? (
                    <div className="chat-msg-wrapper" data-role="system">
                        <div
                            role="button"
                            tabIndex={0}
                            className="chat-sys-msg relative cursor-pointer"
                            onClick={() => jumpToSearchMessage(msg.id)}
                            onKeyDown={e => {
                                if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    jumpToSearchMessage(msg.id);
                                }
                            }}
                        >
                            {msg.mediaType === "poke"
                                ? <MessageBubble msg={msg} charName={senderChar?.name} userName={userIdentity?.name || "你"} characterId={msg.senderCharacterId || session.contactId} />
                                : getSearchResultText(msg)}
                        </div>
                    </div>
                ) : (
                    <div className="chat-msg-wrapper" data-role={resultRole}>
                        {resultRole === "assistant" && (
                            <div className="chat-msg-avatar w-[40px] h-[40px] rounded-[20px] bg-[var(--c-page-body-bg)] shrink-0 flex items-center justify-center overflow-hidden">
                                {senderChar?.avatar ? (
                                    <img src={senderChar.avatar} className="w-full h-full object-cover" alt="" />
                                ) : (
                                    <ChatFallbackAvatar />
                                )}
                            </div>
                        )}
                        <div className={`chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%] ${isStandaloneHtmlPreview ? "chat-msg-content-wrap-html" : ""}`}>
                            {session.isGroup && msg.role !== "user" && (
                                <span className="chat-group-sender-name">
                                    {senderName}
                                    {msg.senderCharacterId && (session.participantIds || []).includes(msg.senderCharacterId) && (() => {
                                        const role = getGroupRole(session, msg.senderCharacterId);
                                        if (role === "owner") return <span className="chat-role-badge chat-role-badge-owner">群主</span>;
                                        if (role === "admin") return <span className="chat-role-badge chat-role-badge-admin">管理員</span>;
                                        return null;
                                    })()}
                                </span>
                            )}
                            <div
                                role="button"
                                tabIndex={0}
                                onClick={() => jumpToSearchMessage(msg.id)}
                                onKeyDown={e => {
                                    if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        jumpToSearchMessage(msg.id);
                                    }
                                }}
                                className={`chat-bubble-role-${bubbleRole} ${isMediaBubble ? "chat-bubble-media" : ""} ${isStandaloneHtmlPreview ? "chat-bubble-html-preview" : ""} ${msg.mediaType === "music_share" ? "chat-bubble-music-share" : ""} ${msg.mediaType === "gift" || msg.mediaType === "image" || isStandaloneHtmlPreview ? "rounded-none" : "rounded-md"} break-words relative cursor-pointer select-none`}
                                data-ui={bubbleRole === "user" ? "bubble-user" : "bubble-bot"}
                                data-msg-id={msg.id}
                            >
                                <MessageBubble
                                    msg={msg}
                                    charName={senderChar?.name}
                                    userName={userIdentity?.name || "你"}
                                    groupSize={session.isGroup ? (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) : undefined}
                                    characterId={msg.senderCharacterId || session.contactId}
                                    defaultTranslationExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                />
                            </div>
                        </div>
                        {resultRole === "user" && (
                            <div className="chat-msg-avatar w-[40px] h-[40px] rounded-[20px] bg-[var(--c-page-body-bg)] shrink-0 flex items-center justify-center overflow-hidden">
                                {effectiveUserAvatar ? (
                                    <img src={effectiveUserAvatar} alt="Me" className="w-full h-full object-cover rounded-[20px]" />
                                ) : (
                                    <ChatFallbackAvatar />
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>
        );
    };

    const searchMode = submittedSearchQuery.trim().length > 0;
    const displayedSearchMessages = searchMode ? searchResults : searchHistoryMessages;

    return (
        <ChatInfoSky art={art} photo={photo}>
        <PageShell title="聊天資訊" onBack={onClose} className="absolute inset-0 z-[100]">
            <AfterPaint>
            <div className="page-menu chat-info-menu">
                {/* Basic Info & Search */}
                <div className="menu-group">
                    <button className="menu-item" onClick={() => setEditingAlias(true)}>
                        <ChatInfoIcon icon={MessageSquare} color={CONTENT_APP_ACCENTS.chat} />
                        <div className="menu-label-group"><span className="menu-label">{session.isGroup ? "群聊名稱" : "設定備註"}</span></div>
                        <div className="menu-right">
                            <span className="menu-desc mr-1">{session.isGroup ? (groupName || "未設定") : (alias || "無備註")}</span>
                            <ChevronRight size={16} />
                        </div>
                    </button>
                    {!session.isGroup && (
                        <div className="menu-item">
                            <ChatInfoIcon icon={MessageSquare} color={CONTENT_APP_ACCENTS.chat} />
                            <div className="menu-label-group">
                                <span className="menu-label">更換備註後希望TA做出反應</span>
                                <span className="menu-desc">預設關閉；開啟後寫入短期上下文並立即調角色 API</span>
                            </div>
                            <Toggle checked={notifyAliasChange} onChange={checked => {
                                setNotifyAliasChange(checked);
                                updateSession({ notifyCharacterOnAliasChange: checked });
                            }} />
                        </div>
                    )}
                    {!session.isGroup && (
                        <button className="menu-item" onClick={requestCharacterRemark} disabled={refreshingCharacterRemark}>
                            <ChatInfoIcon icon={UserPlus} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">TA 給你的備註</span>
                                <span className="menu-desc">由角色根據人設與最近聊天決定，不可手動修改</span>
                            </div>
                            <div className="menu-right gap-2">
                                <span className="menu-desc mr-1">{characterRemarkForUser || "未設定"}</span>
                                <RefreshCw size={15} className={refreshingCharacterRemark ? "animate-spin" : ""} />
                            </div>
                        </button>
                    )}
                    {!session.isGroup && (
                        <button className="menu-item" onClick={() => setShowAvatarDialog(true)}>
                            <ChatInfoIcon icon={Camera} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">設定頭像</span>
                                <span className="menu-desc">我的頭像與對方頭像</span>
                            </div>
                            <div className="menu-right gap-1.5">
                                <div className="h-7 w-7 overflow-hidden rounded-full bg-[var(--c-input)] ring-2 ring-[var(--c-card)]">
                                    {effectiveUserAvatar ? <img src={effectiveUserAvatar} className="h-full w-full object-cover" alt="我的頭像" /> : <ChatFallbackAvatar />}
                                </div>
                                <div className="-ml-3 h-7 w-7 overflow-hidden rounded-full bg-[var(--c-input)] ring-2 ring-[var(--c-card)]">
                                    {character?.avatar ? <img src={character.avatar} className="h-full w-full object-cover" alt="對方頭像" /> : <ChatFallbackAvatar />}
                                </div>
                                <ChevronRight size={16} />
                            </div>
                        </button>
                    )}
                    <button className="menu-item" onClick={openSearchPanel}>
                        <ChatInfoIcon icon={Search} color={BINDING_ACCENTS.api} />
                        <div className="menu-label-group"><span className="menu-label">查詢聊天記錄</span></div>
                        <div className="menu-right"><ChevronRight size={16} /></div>
                    </button>
                    {!session.isGroup && isAgentComputerConfigured() && (
                        <button className="menu-item" onClick={() => setShowComputer(true)}>
                            <ChatInfoIcon icon={Laptop} color={BINDING_ACCENTS.memory} />
                            <div className="menu-label-group">
                                <span className="menu-label">TA 的電腦</span>
                                <span className="menu-desc">看看 TA 在自己電腦上存了什麼</span>
                            </div>
                            <div className="menu-right"><ChevronRight size={16} /></div>
                        </button>
                    )}
                </div>

                <div className="menu-group">
                    <button className="menu-item" onClick={exportChatRecords} disabled={chatTransferBusy}>
                        <ChatInfoIcon icon={Download} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group">
                            <span className="menu-label">匯出聊天記錄</span>
                            <span className="menu-desc">匯出目前會話訊息及本地媒體</span>
                        </div>
                    </button>
                    <button className="menu-item" onClick={() => chatRecordImportRef.current?.click()} disabled={chatTransferBusy}>
                        <ChatInfoIcon icon={Upload} color={BINDING_ACCENTS.worldBook} />
                        <div className="menu-label-group">
                            <span className="menu-label">匯入聊天記錄</span>
                            <span className="menu-desc">合併到目前會話，自動跳過重複訊息</span>
                        </div>
                    </button>
                    {!session.isGroup && (
                        <button className="menu-item" onClick={() => setShowTextImport(true)} disabled={chatTransferBusy}>
                            <ChatInfoIcon icon={Upload} color={BINDING_ACCENTS.worldBook} />
                            <div className="menu-label-group">
                                <span className="menu-label">匯入其他平台的對話</span>
                                <span className="menu-desc">貼上或選 .txt，格式為「名字：內容」</span>
                            </div>
                        </button>
                    )}
                    <input
                        ref={chatRecordImportRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) void importChatRecords(file);
                        }}
                    />
                    {chatTransferStatus && (
                        <div className={`px-4 py-3 text-sm ${chatTransferStatus.success ? "text-emerald-700" : "text-red-600"}`}>
                            {chatTransferStatus.message}
                        </div>
                    )}
                </div>

                {/* Group member management */}
                {session.isGroup && (
                    <div className="menu-group">
                        <div className="menu-item" style={{ cursor: "default" }}>
                            <ChatInfoIcon icon={Users} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">群成員管理</span>
                                <span className="menu-desc">
                                    {session.isSpectator
                                        ? "圍觀群：你不在群內，身份只讀"
                                        : (getGroupRole(session, GROUP_SELF_KEY) === "member"
                                            ? "你是普通成員，沒有管理權限"
                                            : "點選成員執行管理操作")}
                                </span>
                            </div>
                        </div>
                        {memberEntries.map(entry => {
                            const badge = roleLabel(entry.key);
                            const actionable = memberActionsFor(entry.key).length > 0;
                            // 沒有可做的管理動作（例如自己、或權限不夠）就是純顯示的列，不做成按了沒反應的按鈕
                            const Row = actionable ? "button" : "div";
                            return (
                                <Row
                                    key={entry.key}
                                    className="menu-item"
                                    style={{ paddingLeft: 72, ...(actionable ? {} : { cursor: "default" }) }}
                                    {...(actionable ? { type: "button" as const, onClick: () => setMemberActionKey(entry.key) } : {})}
                                >
                                    <div className="w-[24px] h-[24px] rounded-full overflow-hidden bg-[var(--c-input)] shrink-0 flex items-center justify-center">
                                        {entry.avatar ? <img src={entry.avatar} className="w-full h-full object-cover" alt="" /> : <ChatFallbackAvatar />}
                                    </div>
                                    <div className="menu-label-group">
                                        <span className="menu-label">{entry.name}</span>
                                        {entry.muteMs > 0 && (
                                            <span className="menu-desc">禁言中 · 剩餘{formatMuteRemainingLabel(entry.muteMs)}</span>
                                        )}
                                    </div>
                                    <div className="menu-right">
                                        {badge && <span className="menu-desc mr-1">{badge}</span>}
                                        {actionable && <ChevronRight size={14} />}
                                    </div>
                                </Row>
                            );
                        })}
                        {canInvite && (
                            <button className="menu-item" onClick={() => setShowInvitePicker(true)}>
                                <ChatInfoIcon icon={UserPlus} color={BINDING_ACCENTS.voice} />
                                <div className="menu-label-group"><span className="menu-label">拉人進群</span></div>
                                <div className="menu-right"><ChevronRight size={16} /></div>
                            </button>
                        )}
                        {!session.isSpectator && (
                            <div className="menu-item">
                                <ChatInfoIcon icon={AlertCircle} color={BINDING_ACCENTS.memory} />
                                <div className="menu-label-group">
                                    <span className="menu-label">允許角色對我使用管理操作</span>
                                    <span className="menu-desc">開啟後群主/管理員角色可以禁言你（不能踢你）</span>
                                </div>
                                <div className="menu-right">
                                    <Toggle
                                        checked={allowAdminOnUser}
                                        onChange={c => { setAllowAdminOnUser(c); updateSession({ allowAdminActionsOnUser: c }); }}
                                    />
                                </div>
                            </div>
                        )}
                        {!session.isSpectator && ownerKey !== GROUP_SELF_KEY && (
                            <button className="menu-item" onClick={reclaimOwnership}>
                                <ChatInfoIcon icon={Users} color="var(--c-danger)" />
                                <div className="menu-label-group">
                                    <span className="menu-label menu-label-danger">收回群主身份</span>
                                    <span className="menu-desc">上帝操作：無視群規則直接拿回群主</span>
                                </div>
                            </button>
                        )}
                    </div>
                )}

                {/* 狀態列（狀態區）：原生開關 + 自定義契約/渲染。
                    群聊同樣支援：群回覆按 [角色名]: 切段後每段各自解析，
                    一份契約 + 一份渲染，群裡每個角色各出一條狀態列。 */}
                {(
                    <div className="menu-group">
                        <div className="menu-item">
                            <ChatInfoIcon icon={Code} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">原生狀態列</span>
                                <span className="menu-desc">{statusPresetSupported ? "狀態值與內心的預設輸出（關閉後整塊從提示詞移除）" : "目前預設未宣告狀態區宏，僅內建預設支援"}</span>
                            </div>
                            <div className="menu-right">
                                {statusUsesGlobal && <span className="menu-desc mr-2">跟隨全域</span>}
                                <Toggle
                                    checked={statusRegion.mode === "native"}
                                    disabled={!statusPresetSupported}
                                    onChange={c => {
                                        if (!statusPresetSupported) return;
                                        saveStatusRegion({
                                            ...statusRegion,
                                            mode: c ? "native" : (statusRegion.contract.trim() && statusRegion.renderHtml.trim() ? "custom" : "off"),
                                        });
                                    }}
                                />
                            </div>
                        </div>
                        {statusPresetSupported && statusRegion.mode !== "native" && (
                            <div className="menu-item cursor-pointer" onClick={openStatusRegionDialog}>
                                <ChatInfoIcon icon={Sparkles} color={BINDING_ACCENTS.preset} />
                                <div className="menu-label-group">
                                    <span className="menu-label">自訂狀態列</span>
                                    <span className="menu-desc">{isCustomStatusRegionActive(statusRegion)
                                        ? "已啟用——點此編輯契約與渲染"
                                        : statusRegion.contract.trim() && statusRegion.renderHtml.trim()
                                            ? "已停用——配置保留，撥開關重新啟用"
                                            : "未配置——點此填寫契約與渲染"}</span>
                                </div>
                                <div className="menu-right" onClick={e => e.stopPropagation()}>
                                    <Toggle
                                        checked={isCustomStatusRegionActive(statusRegion)}
                                        onChange={c => {
                                            if (!c) { saveStatusRegion({ ...statusRegion, mode: "off" }); return; }
                                            if (statusRegion.contract.trim() && statusRegion.renderHtml.trim()) {
                                                saveStatusRegion({ ...statusRegion, mode: "custom" });
                                            } else {
                                                openStatusRegionDialog(); // 還沒配置：先進彈窗填，儲存即啟用
                                            }
                                        }}
                                    />
                                </div>
                            </div>
                        )}
                        {statusPresetSupported && !session.isGroup && !statusUsesGlobal && (
                            <button className="menu-item" onClick={() => setShowConfirmStatusGlobal(true)}>
                                <ChatInfoIcon icon={Sparkles} color={BINDING_ACCENTS.preset} />
                                <div className="menu-label-group"><span className="menu-label">狀態列恢復全域</span><span className="menu-desc">刪除目前會話覆蓋設定</span></div>
                                <div className="menu-right"><ChevronRight size={16} /></div>
                            </button>
                        )}
                    </div>
                )}

                {/* Toggles */}
                <div className="menu-group">
                    <div className="menu-item">
                        <ChatInfoIcon icon={Pin} color={BINDING_ACCENTS.preset} />
                        <div className="menu-label-group"><span className="menu-label">置頂聊天</span></div>
                        <div className="menu-right">
                            <Toggle checked={isPinned} onChange={c => { setIsPinned(c); updateSession({ isPinned: c }); }} />
                        </div>
                    </div>
                    {/* 模擬拉黑：僅私聊提供 */}
                    {!session.isGroup && (
                        <div className="menu-item">
                            <ChatInfoIcon icon={Ban} color="#e5484d" />
                            <div className="menu-label-group">
                                <span className="menu-label">拉黑 TA</span>
                                <span className="menu-desc">拉黑後 TA 會知道被你拉黑並做出反應；TA 發的訊息會被你拒收（TA 的訊息旁顯示紅色感嘆號），你的訊息不受影響</span>
                            </div>
                            <div className="menu-right">
                                <Toggle checked={isBlacklisted} onChange={handleToggleBlacklist} />
                            </div>
                        </div>
                    )}
                    <div className="menu-item menu-item-stacked">
                        <ChatInfoIcon icon={ImageIcon} color={BINDING_ACCENTS.api} />
                        <div className="menu-label-group">
                            <span className="menu-label">傳入最近圖片數</span>
                            <span className="menu-desc">進入模型視覺上下文的最近圖片數量；目前{visionLimitUsesGlobal ? "跟隨全域" : "由本會話覆蓋全域"}</span>
                        </div>
                        <div className="menu-right gap-2">
                            <button
                                type="button"
                                className="ui-btn ui-btn-ghost h-11 w-11 p-0"
                                onClick={() => updateVisionImagePromptLimit(visionImagePromptLimit - 1)}
                                disabled={visionImagePromptLimit <= 0}
                            >
                                -
                            </button>
                            <input
                                type="number"
                                min={0}
                                max={MAX_VISION_IMAGE_PROMPT_LIMIT}
                                value={visionImagePromptLimit}
                                onChange={e => updateVisionImagePromptLimit(e.target.value)}
                                className="ui-input h-8 text-center"
                                style={{ width: 56, flex: "none" }}
                            />
                            <button
                                type="button"
                                className="ui-btn ui-btn-ghost h-11 w-11 p-0"
                                onClick={() => updateVisionImagePromptLimit(visionImagePromptLimit + 1)}
                                disabled={visionImagePromptLimit >= MAX_VISION_IMAGE_PROMPT_LIMIT}
                            >
                                +
                            </button>
                            {!visionLimitUsesGlobal && (
                                <button type="button" className="ui-btn ui-btn-ghost h-8 px-2" onClick={() => {
                                    const next = normalizeVisionImagePromptLimit(loadChatAppSettings().globalVisionImagePromptLimit);
                                    setVisionImagePromptLimit(next);
                                    setVisionLimitUsesGlobal(true);
                                    updateSession({ visionImagePromptLimitUsesGlobal: true });
                                }}>全域</button>
                            )}
                        </div>
                    </div>
                    <>
                        <div className="menu-item">
                            <ChatInfoIcon icon={MessageSquare} color={CONTENT_APP_ACCENTS.chat} />
                            <div className="menu-label-group">
                                <span className="menu-label">台灣繁中用語</span>
                                <span className="menu-desc">用台灣的字和說法，所有聊天共用</span>
                            </div>
                            <div className="menu-right">
                                <Toggle
                                    checked={taiwanPhrasing}
                                    onChange={c => {
                                        setTaiwanPhrasing(c);
                                        saveChatAppSettings({ ...loadChatAppSettings(), taiwanPhrasing: c });
                                    }}
                                />
                            </div>
                        </div>
                        {!session.isGroup && (
                            <div className="menu-item">
                                <ChatInfoIcon icon={MessageSquare} color={CONTENT_APP_ACCENTS.chat} />
                                <div className="menu-label-group">
                                    <span className="menu-label">他說的語言</span>
                                    <span className="menu-desc">選了就用該語言傳訊息；對方的中文他看得懂</span>
                                </div>
                                <div className="menu-right" style={{ flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
                                    <select
                                        className="ui-input h-8"
                                        aria-label="他說的語言"
                                        value={charLanguageOther || !charLanguageIsPreset ? "__other" : charLanguage}
                                        onChange={e => {
                                            const v = e.target.value;
                                            if (v === "__other") {
                                                setCharLanguageOther(true);
                                                return;
                                            }
                                            setCharLanguageOther(false);
                                            changeCharLanguage(v);
                                        }}
                                    >
                                        <option value="">跟著聊天</option>
                                        {CHAR_LANGUAGE_PRESETS.map(l => <option key={l} value={l}>{l}</option>)}
                                        <option value="__other">其他…</option>
                                    </select>
                                    {(charLanguageOther || !charLanguageIsPreset) && (
                                        <input
                                            className="ui-input h-8 w-32"
                                            aria-label="其他語言"
                                            placeholder="例如：Español"
                                            maxLength={40}
                                            value={charLanguage}
                                            onChange={e => changeCharLanguage(e.target.value)}
                                        />
                                    )}
                                </div>
                            </div>
                        )}
                        <div className="menu-item">
                            <ChatInfoIcon icon={MessageSquare} color={CONTENT_APP_ACCENTS.chat} />
                            <div className="menu-label-group">
                                <span className="menu-label">雙語翻譯</span>
                                <span className="menu-desc">{session.isGroup ? "外語發言自動附繁體中文譯文" : "外語回覆自動附繁體中文譯文"}</span>
                            </div>
                            <div className="menu-right">
                                <Toggle
                                    checked={bilingualTranslationEnabled}
                                    onChange={c => {
                                        setBilingualTranslationEnabled(c);
                                        updateSession({ bilingualTranslationEnabled: c });
                                    }}
                                />
                            </div>
                        </div>
                        {bilingualTranslationEnabled && (
                            <>
                                <div className="menu-item">
                                    <ChatInfoIcon icon={MessageSquare} color={BINDING_ACCENTS.voice} />
                                    <div className="menu-label-group">
                                        <span className="menu-label">摺疊中文譯文</span>
                                        <span className="menu-desc">關閉後預設直接展開中文</span>
                                    </div>
                                    <div className="menu-right">
                                        <Toggle
                                            checked={collapseBilingualTranslation}
                                            onChange={c => {
                                                setCollapseBilingualTranslation(c);
                                                updateSession({ collapseBilingualTranslation: c });
                                            }}
                                        />
                                    </div>
                                </div>
                                <button className="menu-item" onClick={openBilingualPromptEditor}>
                                    <ChatInfoIcon icon={MessageSquare} color={BINDING_ACCENTS.memory} />
                                    <div className="menu-label-group">
                                        <span className="menu-label">雙語提示詞</span>
                                    </div>
                                    <div className="menu-right">
                                        <span className="menu-desc mr-1">
                                            {bilingualTranslationPrompt === defaultBilingualPrompt && offlineBilingualTranslationPrompt === defaultOfflineBilingualPrompt ? "預設" : "已自訂"}
                                        </span>
                                        <ChevronRight size={16} />
                                    </div>
                                </button>
                            </>
                        )}
                        <div className="menu-item">
                            <ChatInfoIcon icon={Smile} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">丟棄無效表情包</span>
                                <span className="menu-desc">角色傳送不存在的表情包時自動丟棄該訊息</span>
                            </div>
                            <div className="menu-right">
                                <Toggle
                                    checked={discardInvalidStickers}
                                    onChange={c => {
                                        setDiscardInvalidStickers(c);
                                        updateSession({ discardInvalidStickers: c });
                                    }}
                                />
                            </div>
                        </div>
                        <div className="menu-item">
                            <ChatInfoIcon icon={Sparkles} color={BINDING_ACCENTS.api} />
                            <div className="menu-label-group">
                                <span className="menu-label">線上流式生成</span>
                                <span className="menu-desc">僅目前會話：線上 AI 回覆邊生成邊顯示；關閉則整段返回</span>
                            </div>
                            <div className="menu-right">
                                <Toggle
                                    checked={streamOnline}
                                    onChange={c => {
                                        setStreamOnline(c);
                                        updateSession({ streamOnline: c });
                                    }}
                                />
                            </div>
                        </div>
                        <div className="menu-item">
                            <ChatInfoIcon icon={Sparkles} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">線下流式生成</span>
                                <span className="menu-desc">僅目前會話：線下 AI 回覆邊生成邊顯示；關閉則整段返回</span>
                            </div>
                            <div className="menu-right">
                                <Toggle
                                    checked={streamOffline}
                                    onChange={c => {
                                        setStreamOffline(c);
                                        updateSession({ streamOffline: c });
                                    }}
                                />
                            </div>
                        </div>
                        <div className="menu-item">
                            <ChatInfoIcon icon={Sparkles} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">線下摘要自動補提</span>
                                <span className="menu-desc">僅目前會話：模型漏寫 &lt;summary&gt; 時再發一次請求讓它補；關閉則只調一次 API，漏了那輪就沒摘要</span>
                            </div>
                            <div className="menu-right">
                                <Toggle
                                    checked={offlineSummaryRetry}
                                    onChange={c => {
                                        setOfflineSummaryRetry(c);
                                        updateSession({ offlineSummaryRetry: c });
                                    }}
                                />
                            </div>
                        </div>
                        {showOfflineStyle && (
                            <div className="menu-item">
                                <ChatInfoIcon icon={Sparkles} color={BINDING_ACCENTS.preset} />
                                <div className="menu-label-group">
                                    <span className="menu-label">線下寫法</span>
                                    <span className="menu-desc">只是描寫的側重：內心多寫想法和感受；動作多寫動作、神情和場景，內心寫得少</span>
                                </div>
                                <div className="menu-right">
                                    <select
                                        className="ui-input h-8"
                                        aria-label="線下寫法"
                                        value={offlineStyle}
                                        onChange={e => {
                                            const v = normalizeOfflineStyle(e.target.value);
                                            setOfflineStyle(v);
                                            updateSession({ offlineStyle: v });
                                        }}
                                    >
                                        <option value="inner">{OFFLINE_STYLE_LABELS.inner}</option>
                                        <option value="action">{OFFLINE_STYLE_LABELS.action}</option>
                                    </select>
                                </div>
                            </div>
                        )}
                        {showOfflineStyle && <OfflineRulesUpdateItem contactId={session.contactId} isGroup={!!session.isGroup} />}
                        <button className="menu-item" onClick={() => setShowScreenEffects(true)}>
                            <ChatInfoIcon icon={Sparkles} color={BINDING_ACCENTS.preset} />
                            <div className="menu-label-group">
                                <span className="menu-label">全螢幕特效</span>
                                <span className="menu-desc">訊息包含觸發詞時播放表情雨或彩帶，全部聊天共用</span>
                            </div>
                            <div className="menu-right">
                                <ChevronRight size={16} />
                            </div>
                        </button>
                    </>
                </div>

                {/* 角色專屬提示音：私聊單獨設定，優先於全域聊天資訊 */}
                {!session.isGroup && (
                    <>
                        <div className="px-4 pt-3 pb-2 ts-12 font-medium text-[var(--c-text-title)] opacity-80">角色專屬提示音</div>
                        <SessionChatSoundsSection session={session} accent={BINDING_ACCENTS.voice} onUpdate={updateSession} />
                    </>
                )}

                {/* 寫給未來的信：請角色寫信，他自己挑寄達日 */}
                {!session.isGroup && (
                    <FutureLettersSection characterId={session.contactId} accent={BINDING_ACCENTS.memory} />
                )}
                {!session.isGroup && (
                    <FloatInviteSection characterId={session.contactId} accent={BINDING_ACCENTS.memory} />
                )}
                {!session.isGroup && (
                    <AutoScheduleSection characterId={session.contactId} accent={BINDING_ACCENTS.memory} />
                )}
                {!session.isGroup && (
                    <PeekPhoneSection characterId={session.contactId} accent={BINDING_ACCENTS.memory} />
                )}

                {/* Backgrounds & UI */}
                <div className="menu-group">
                    <label className="menu-item">
                        <ChatInfoIcon icon={ImageIcon} color={BINDING_ACCENTS.api} />
                        <div className="menu-label-group"><span className="menu-label">聊天背景</span></div>
                        <div className="menu-right">
                            {backgroundImage ? <><span className="menu-desc mr-1">本會話</span><button className="menu-desc mr-1 text-[var(--c-danger)]" onClick={e => { e.preventDefault(); setBackgroundImage(""); updateSession({ backgroundImage: "" }); }}>恢復全域</button></> : <span className="menu-desc mr-1">跟隨全域</span>}
                            <ChevronRight size={16} />
                        </div>
                        <input type="file" accept="image/*" onChange={e => handleImageUpload(e, setBackgroundImage, "backgroundImage")} className="hidden" />
                    </label>
                    {session.isGroup ? (
                        <>
                            <div className="menu-item" style={{ cursor: "default" }}>
                                <ChatInfoIcon icon={Video} color={BINDING_ACCENTS.voice} />
                                <div className="menu-label-group"><span className="menu-label">視訊通話背景</span></div>
                            </div>
                            {groupChars.map(c => c && (
                                <label key={c.id} className="menu-item" style={{ paddingLeft: 72 }}>
                                    <div className="w-[24px] h-[24px] rounded-full overflow-hidden bg-[var(--c-input)] shrink-0">
                                        {c.avatar ? <img src={c.avatar} className="w-full h-full object-cover" alt="" /> : <ChatFallbackAvatar />}
                                    </div>
                                    <div className="menu-label-group"><span className="menu-label">{c.name}</span></div>
                                    <div className="menu-right">
                                        {groupVideoBgs[c.id] && <><span className="menu-desc mr-1">已設定</span><button className="menu-desc mr-1 text-[var(--c-danger)]" onClick={e => { e.preventDefault(); const updated = { ...groupVideoBgs }; delete updated[c.id]; setGroupVideoBgs(updated); updateSession({ groupVideoBackgrounds: updated }); }}>清除</button></>}
                                        <ChevronRight size={14} />
                                    </div>
                                    <input type="file" accept="image/*" onChange={e => handleGroupVideoBgUpload(e, c.id)} className="hidden" />
                                </label>
                            ))}
                            <label className="menu-item" style={{ paddingLeft: 72 }}>
                                <div className="w-[24px] h-[24px] rounded-full overflow-hidden bg-[var(--c-input)] shrink-0 flex items-center justify-center">
                                    {effectiveUserAvatar ? (
                                        <img src={effectiveUserAvatar} className="w-full h-full object-cover" alt="" />
                                    ) : (
                                        <span className="ts-11">{(userIdentity?.name || "我")[0]}</span>
                                    )}
                                </div>
                                <div className="menu-label-group"><span className="menu-label">{userIdentity?.name || "我"}</span></div>
                                <div className="menu-right">
                                    {groupVideoBgs["self"] && <><span className="menu-desc mr-1">已設定</span><button className="menu-desc mr-1 text-[var(--c-danger)]" onClick={e => { e.preventDefault(); const updated = { ...groupVideoBgs }; delete updated["self"]; setGroupVideoBgs(updated); updateSession({ groupVideoBackgrounds: updated }); }}>清除</button></>}
                                    <ChevronRight size={14} />
                                </div>
                                <input type="file" accept="image/*" onChange={e => handleGroupVideoBgUpload(e, "self")} className="hidden" />
                            </label>
                        </>
                    ) : (
                        <label className="menu-item">
                            <ChatInfoIcon icon={Video} color={BINDING_ACCENTS.voice} />
                            <div className="menu-label-group"><span className="menu-label">視訊通話背景</span></div>
                            <div className="menu-right">
                                {videoBackground && <><span className="menu-desc mr-1">已設定</span><button className="menu-desc mr-1 text-[var(--c-danger)]" onClick={e => { e.preventDefault(); setVideoBackground(""); updateSession({ videoBackground: "" }); }}>清除</button></>}
                                <ChevronRight size={16} />
                            </div>
                            <input type="file" accept="image/*" onChange={e => handleImageUpload(e, setVideoBackground, "videoBackground")} className="hidden" />
                        </label>
                    )}
                    <label className="menu-item">
                        <ChatInfoIcon icon={Mic} color={BINDING_ACCENTS.voice} />
                        <div className="menu-label-group"><span className="menu-label">語音通話背景</span></div>
                        <div className="menu-right">
                            {voiceBackground && <><span className="menu-desc mr-1">已設定</span><button className="menu-desc mr-1 text-[var(--c-danger)]" onClick={e => { e.preventDefault(); setVoiceBackground(""); updateSession({ voiceBackground: "" }); }}>清除</button></>}
                            <ChevronRight size={16} />
                        </div>
                        <input type="file" accept="image/*" onChange={e => handleImageUpload(e, setVoiceBackground, "voiceBackground")} className="hidden" />
                    </label>
                </div>

                {/* Advanced */}
                <div className="menu-group">
                    <KeyboardAutoSendDebounceItem sessionId={session.id} />
                    <ChatRulesUpdateItem contactId={session.contactId} isGroup={!!session.isGroup} />
                    <MoodTrackItem contactId={session.contactId} isGroup={!!session.isGroup} />
                    <GroupTopicItem session={session} />
                    <button className="menu-item" onClick={() => setEditingCSS(true)}>
                        <ChatInfoIcon icon={Code} color={BINDING_ACCENTS.embedding} />
                        <div className="menu-label-group"><span className="menu-label">自訂 CSS 樣式</span><span className="menu-desc">{customCSS ? "本會話覆蓋全域" : "跟隨全域聊天室 CSS"}</span></div>
                        <div className="menu-right">
                            {customCSS && <span className="menu-desc mr-1">已設定</span>}
                            <ChevronRight size={16} />
                        </div>
                    </button>
                </div>

                {/* Destructive Actions */}
                <div className="menu-group">
                    {!session.isGroup && (
                    <button className="menu-item" onClick={() => setShowConfirmDelete(true)}>
                        <ChatInfoIcon icon={UserMinus} color="var(--c-danger)" />
                        <div className="menu-label-group"><span className="menu-label menu-label-danger">刪除好友</span></div>
                    </button>
                    )}
                    <button className="menu-item" onClick={() => setShowConfirmClearTools(true)}>
                        <ChatInfoIcon icon={Code} color="var(--c-danger)" />
                        <div className="menu-label-group">
                            <span className="menu-label menu-label-danger">清理原生tool呼叫歷史——防報錯</span>
                            <span className="menu-desc">切換到文本協議 API 前使用</span>
                        </div>
                    </button>
                    <button className="menu-item" onClick={() => setShowConfirmClear(true)}>
                        <ChatInfoIcon icon={Trash2} color="var(--c-danger)" />
                        <div className="menu-label-group">
                            <span className="menu-label menu-label-danger">清空線上聊天記錄</span>
                            <span className="menu-desc">不影響線下模式記錄</span>
                        </div>
                    </button>
                    <button
                        className="menu-item"
                        disabled={offlineHistoryBusy}
                        onClick={() => {
                            if (!offlineHistoryBusy) setShowConfirmClearOffline(true);
                        }}
                        style={offlineHistoryBusy ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
                    >
                        <ChatInfoIcon icon={Trash2} color="var(--c-danger)" />
                        <div className="menu-label-group">
                            <span className="menu-label menu-label-danger">清空線下聊天記錄</span>
                            <span className="menu-desc">
                                {offlineHistoryBusy ? "線下回覆產生中，完成後再清空" : "同步移除該會話的線下短期記憶事件"}
                            </span>
                        </div>
                    </button>
                    <button
                        className="menu-item"
                        disabled={offlineHistoryBusy}
                        onClick={() => {
                            if (!offlineHistoryBusy) setShowConfirmDeleteSession(true);
                        }}
                        style={offlineHistoryBusy ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
                    >
                        <ChatInfoIcon icon={Trash2} color="var(--c-danger)" />
                        <div className="menu-label-group">
                            <span className="menu-label menu-label-danger">刪除會話</span>
                            <span className="menu-desc">
                                {offlineHistoryBusy
                                    ? "線下回覆產生中，完成後再刪除"
                                    : session.isGroup
                                        ? "解散並移除該群聊，線上線下記錄一併刪除"
                                        : "移除該會話及線上線下記錄，好友保留"}
                            </span>
                        </div>
                    </button>
                </div>

            </div>

            {/* Modal: Group member actions */}
            {memberActionKey && (
                <div className="modal-overlay" onClick={() => setMemberActionKey(null)}>
                    <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                        <span className="modal-header-title">
                            {getGroupMemberDisplayName(memberActionKey, userName)}
                            {roleLabel(memberActionKey) ? `（${roleLabel(memberActionKey)}）` : ""}
                        </span>
                        <div className="flex flex-col gap-2 w-full">
                            {memberActionsFor(memberActionKey).map(item => (
                                <button
                                    key={item.action}
                                    className={`ui-btn flex-1 ${item.danger ? "ui-btn-danger" : "ui-btn-ghost"}`}
                                    onClick={() => {
                                        if (item.action === "mute") {
                                            setMutePickerKey(memberActionKey);
                                            setMemberActionKey(null);
                                        } else {
                                            performAdminAction(item.action, memberActionKey);
                                        }
                                    }}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                        <button className="ui-btn ui-btn-ghost w-full" onClick={() => setMemberActionKey(null)}>取消</button>
                    </div>
                </div>
            )}

            {/* Modal: Mute duration picker */}
            {mutePickerKey && (
                <div className="modal-overlay" onClick={() => setMutePickerKey(null)}>
                    <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                        <span className="modal-header-title">禁言 {getGroupMemberDisplayName(mutePickerKey, userName)}</span>
                        <div className="flex flex-col gap-2 w-full">
                            {MUTE_DURATION_OPTIONS.map(minutes => (
                                <button
                                    key={minutes}
                                    className="ui-btn ui-btn-ghost flex-1"
                                    onClick={() => performAdminAction("mute", mutePickerKey, minutes)}
                                >
                                    {formatMuteDurationLabel(minutes)}
                                </button>
                            ))}
                        </div>
                        <button className="ui-btn ui-btn-ghost w-full" onClick={() => setMutePickerKey(null)}>取消</button>
                    </div>
                </div>
            )}

            {/* Modal: Invite picker */}
            {showInvitePicker && (
                <div className="modal-overlay" onClick={() => setShowInvitePicker(false)}>
                    <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                        <span className="modal-header-title">拉人進群</span>
                        {inviteCandidates.length === 0 ? (
                            <span className="menu-desc">沒有可以拉進群的聯絡人</span>
                        ) : (
                            <div className="chat-contact-list">
                                {inviteCandidates.map(c => (
                                    <div
                                        key={c.id}
                                        className="chat-contact-item"
                                        onClick={() => performAdminAction("invite", c.id)}
                                    >
                                        <div className="chat-contact-avatar">
                                            {c.avatar ? <img src={c.avatar} alt="" /> : <ChatFallbackAvatar />}
                                        </div>
                                        <span className="chat-contact-name">{c.name}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <button className="ui-btn ui-btn-ghost w-full" onClick={() => setShowInvitePicker(false)}>取消</button>
                    </div>
                </div>
            )}

            {/* Modal: Alias / Group Name */}
            {editingAlias && (
                <div className="modal-overlay">
                    <div className="modal-dialog">
                        <div className="ts-17 font-semibold text-center text-[var(--c-text)]">{session.isGroup ? "修改群名" : "修改備註"}</div>
                        <Input
                            type="text"
                            value={session.isGroup ? groupName : alias}
                            onChange={e => session.isGroup ? setGroupName(e.target.value) : setAlias(e.target.value)}
                            placeholder={session.isGroup ? "輸入群名" : (character?.name || "輸入備註名")}
                        />
                        <div className="flex gap-3 w-full">
                            <button onClick={() => setEditingAlias(false)} className="ui-btn ui-btn-ghost flex-1">取消</button>
                            <button onClick={() => {
                                if (session.isGroup) {
                                    updateSession({ groupName });
                                } else {
                                    const previousAliasValue = session.alias?.trim() || "";
                                    const previousAlias = previousAliasValue || character?.name || "角色";
                                    const nextAlias = alias.trim();
                                    updateSession({ alias: nextAlias });
                                    if (nextAlias !== previousAliasValue && notifyAliasChange) {
                                        const userLabel = userIdentity?.name || "使用者";
                                        const nextLabel = nextAlias || character?.name || "角色";
                                        pushChatMessage({
                                            sessionId: session.id,
                                            role: "system",
                                            mediaType: "system_instruction",
                                            mediaData: { compactSystemInstruction: true, shortTermMemoryEvent: true },
                                            content: `${userLabel}修改了你的備註\n<hidden-system>私聊：時間：${new Date().toLocaleString("zh-CN", { hour12: false })}；${userLabel}把${character?.name || characterName}在私聊中的備註從“${previousAlias}”改成了“${nextLabel}”。</hidden-system>`,
                                        });
                                        window.setTimeout(() => {
                                            window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail: { sessionId: session.id } }));
                                        }, 0);
                                    }
                                }
                                setEditingAlias(false);
                            }} className="ui-btn ui-btn-success flex-1">儲存</button>
                        </div>
                    </div>
                </div>
            )}

            {showTextImport && (
                <ChatTextImportDialog
                    session={session}
                    characterName={characterName}
                    userName={userIdentity?.name || "使用者"}
                    onClose={() => setShowTextImport(false)}
                />
            )}

            {/* Modal: Bilingual Prompt */}
            {editingBilingualPrompt && (
                <div className="modal-overlay">
                    <div className="modal-dialog chat-bilingual-prompt-dialog">
                        <div className="ts-17 font-semibold text-center text-[var(--c-text)]">雙語提示詞</div>
                        <div className="chat-bilingual-prompt-stack">
                            <div className="chat-bilingual-prompt-section">
                                <div className="chat-bilingual-prompt-head">
                                    <div>
                                        <div className="chat-bilingual-prompt-title">線上聊天提示詞</div>
                                        <div className="chat-bilingual-prompt-desc">即時通訊、富媒體和聊天氣泡輸出使用。</div>
                                    </div>
                                    <button
                                        type="button"
                                        className="chat-bilingual-prompt-reset"
                                        onClick={() => setBilingualPromptDraft(defaultBilingualPrompt)}
                                    >
                                        預設
                                    </button>
                                </div>
                                <textarea
                                    className="ui-input chat-bilingual-prompt-textarea chat-bilingual-prompt-textarea--split"
                                    value={bilingualPromptDraft}
                                    onChange={e => setBilingualPromptDraft(e.target.value)}
                                />
                            </div>
                            <div className="chat-bilingual-prompt-section">
                                <div className="chat-bilingual-prompt-head">
                                    <div>
                                        <div className="chat-bilingual-prompt-title">線下模式提示詞</div>
                                        <div className="chat-bilingual-prompt-desc">只約束線下連續敘事中的角色對白。</div>
                                    </div>
                                    <button
                                        type="button"
                                        className="chat-bilingual-prompt-reset"
                                        onClick={() => setOfflineBilingualPromptDraft(defaultOfflineBilingualPrompt)}
                                    >
                                        預設
                                    </button>
                                </div>
                                <textarea
                                    className="ui-input chat-bilingual-prompt-textarea chat-bilingual-prompt-textarea--split"
                                    value={offlineBilingualPromptDraft}
                                    onChange={e => setOfflineBilingualPromptDraft(e.target.value)}
                                />
                            </div>
                        </div>
                        <div className="flex gap-3 w-full">
                            <button
                                onClick={() => {
                                    setBilingualPromptDraft(defaultBilingualPrompt);
                                    setOfflineBilingualPromptDraft(defaultOfflineBilingualPrompt);
                                }}
                                className="ui-btn ui-btn-outline flex-1"
                            >
                                全部預設
                            </button>
                            <button onClick={() => setEditingBilingualPrompt(false)} className="ui-btn ui-btn-ghost flex-1">
                                取消
                            </button>
                            <button onClick={saveBilingualPromptDraft} className="ui-btn ui-btn-success flex-1">
                                儲存
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal: Screen Effects */}
            {showScreenEffects && <ScreenEffectSettingsModal onClose={() => setShowScreenEffects(false)} />}

            {/* Modal: Confirm Clear History */}
            {showConfirmClear && (
                <ConfirmDialog
                    title="確定要清空線上聊天記錄嗎？"
                    message="只清空普通聊天記錄，不影響線下模式記錄。清空後無法恢復。是否繼續？"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="清空"
                    cancelLabel="取消"
                    onConfirm={handleClearHistory}
                    onCancel={() => setShowConfirmClear(false)}
                />
            )}

            {showConfirmStatusGlobal && (
                <ConfirmDialog
                    title="狀態列恢復全域？"
                    message="這個聊天自己的狀態列設定會刪除，改用全域設定，無法復原。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="恢復全域"
                    cancelLabel="取消"
                    onConfirm={() => {
                        clearStatusRegionConfig(session.id);
                        setStatusRegion(getStatusRegionConfig(session.id, true));
                        setStatusUsesGlobal(true);
                        setShowConfirmStatusGlobal(false);
                    }}
                    onCancel={() => setShowConfirmStatusGlobal(false)}
                />
            )}

            {/* Modal: Confirm Clear Offline History */}
            {showConfirmClearOffline && (
                <ConfirmDialog
                    title="確定要清空線下聊天記錄嗎？"
                    message="會同步移除該會話的線下短期記憶事件，不影響線上聊天與已儲存的長期記憶。清空後無法恢復。是否繼續？"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="清空"
                    cancelLabel="取消"
                    onConfirm={handleClearOfflineHistory}
                    onCancel={() => setShowConfirmClearOffline(false)}
                />
            )}

            {/* Modal: Confirm Clear Tool History */}
            {showConfirmClearTools && (
                <ConfirmDialog
                    title="清理工具呼叫歷史？"
                    message="將移除本會話中的工具呼叫記錄、工具結果記錄，並清除助手訊息裡的原生工具呼叫後設資料。普通聊天內容不會刪除。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="清理"
                    cancelLabel="取消"
                    onConfirm={handleClearToolHistory}
                    onCancel={() => setShowConfirmClearTools(false)}
                />
            )}

            {/* Modal: Confirm Delete Session */}
            {showConfirmDeleteSession && (
                <ConfirmDialog
                    title="確定要刪除該會話嗎？"
                    message={session.isGroup
                        ? "群聊將從列表移除，線上與線下聊天記錄一併刪除，無法恢復。是否繼續？"
                        : "會話將從列表移除，線上與線下聊天記錄一併刪除，好友不受影響，重新發起聊天會從空白開始。是否繼續？"}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={handleDeleteSession}
                    onCancel={() => setShowConfirmDeleteSession(false)}
                />
            )}

            {/* Modal: Confirm Delete Friend */}
            {showConfirmDelete && (
                <ConfirmDialog
                    title="確定要刪除該好友嗎？"
                    message="刪除後對方將從聯絡人列表消失，聊天和朋友圈將被隱藏。重新新增好友後可恢復。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        removeChatContact(session.contactId);
                        // Fire-and-forget: AI reacts to being deleted
                        triggerDeleteFriendReaction(session.contactId).catch(() => {});
                        setShowConfirmDelete(false);
                        onDeleteFriend?.();
                    }}
                    onCancel={() => setShowConfirmDelete(false)}
                />
            )}

            {/* Sub-page: Custom CSS */}
            {editingCSS && (
                <div className="chat-info-sub" style={{ position: "absolute", inset: 0, zIndex: 9999, background: "#ffffff" }}>
                <div style={{ position: "absolute", inset: 0, background: "var(--c-page-body-bg)" }}>
                    <PageShell title="自訂 CSS" onBack={() => setEditingCSS(false)}>
                        <div className="theme-section-page">
                            <p className="ts-13 text-[var(--c-text)] mb-3 leading-relaxed">
                                支援 :root 變數和選擇器，僅作用於本會話。
                            </p>
                            <textarea
                                className="ui-textarea font-mono ts-13 leading-relaxed flex-1"
                                style={{ minHeight: 280, resize: "none", scrollbarWidth: "none" }}
                                placeholder={`:root {\n  --c-bubble-self: #95ec69;\n}\n\n.chat-bubble-role-user {\n  border-radius: 6px;\n}\n\n.chat-html-inline-frame {\n  max-height: min(36vh, 340px);\n}`}
                                value={customCSS}
                                onChange={e => setCustomCSS(e.target.value)}
                                spellCheck={false}
                            />
                            <div className="flex gap-2 mt-3 items-center">
                                <CSSSchemeBar target="chat_session" overlayHost=".chat-info-sky, .chat-settings-layer" currentCSS={customCSS} onLoad={setCustomCSS} />
                                <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setCustomCSS(CHAT_SESSION_CSS_EXAMPLE)}>範例</button>
                                <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => setCustomCSS("")}>清除</button>
                                <button type="button" className="ui-btn ui-btn-soft-action flex-1" onClick={() => { updateSession({ customCSS }); window.dispatchEvent(new CustomEvent("chat-session-css-updated", { detail: { sessionId: session.id, css: customCSS } })); setEditingCSS(false); }}>套用</button>
                            </div>
                        </div>
                    </PageShell>
                </div>
                </div>
            )}

            {/* Sub-page: TA 的電腦 */}
            {showComputer && (
                <CharacterComputerPage
                    characterId={session.contactId}
                    characterName={characterName}
                    onClose={() => setShowComputer(false)}
                />
            )}

            {/* Sub-page: Search History */}
            {showSearch && (
                <div className="chat-info-sub" style={{ position: "absolute", inset: 0, zIndex: 9999, background: "#ffffff" }}>
                <div style={{ position: "absolute", inset: 0, background: "var(--c-page-body-bg)" }}>
                    <PageShell title="查詢聊天記錄" onBack={closeSearchPanel}>
                        <div className="px-4 pt-2 pb-3 flex items-center gap-2">
                            <input
                                autoFocus
                                type="text"
                                placeholder="搜尋聊天記錄..."
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === "Enter") {
                                        e.preventDefault();
                                        runSearch();
                                    }
                                }}
                                className="ui-input flex-1 min-w-0"
                            />
                            <button
                                type="button"
                                aria-label="搜尋聊天記錄"
                                title="搜尋"
                                onClick={runSearch}
                                disabled={isSearching}
                                className="h-10 w-10 shrink-0 grid place-items-center border-0 bg-transparent text-[var(--c-icon)] disabled:opacity-40"
                            >
                                <Search size={20} strokeWidth={2.1} />
                            </button>
                        </div>
                        <div className="flex flex-col gap-4 px-4 pb-4">
                            {!searchMode && searchHistoryMessages.length === 0 && (
                                <div className="ui-empty">
                                    <span className="menu-desc">暫無聊天記錄</span>
                                </div>
                            )}
                            {searchMode && isSearching && (
                                <div className="ui-empty">
                                    <span className="menu-desc">正在搜尋...</span>
                                </div>
                            )}
                            {searchMode && !isSearching && searchResults.length === 0 && (
                                <div className="ui-empty">
                                    <span className="menu-desc">無相關聊天記錄</span>
                                </div>
                            )}
                            {displayedSearchMessages.map(renderSearchMessage)}
                            {!searchMode && searchHasMore && (
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-ghost ui-btn-bordered-ghost w-full"
                                    onClick={loadMoreSearchHistory}
                                >
                                    檢視更多訊息
                                </button>
                            )}
                            {searchMode && !isSearching && searchResults.length >= SEARCH_RESULT_LIMIT && (
                                <div className="ui-empty py-2">
                                    <span className="menu-desc">僅顯示最近 {SEARCH_RESULT_LIMIT} 條結果</span>
                                </div>
                            )}
                        </div>
                    </PageShell>
                </div>
                </div>
            )}
            {showAvatarDialog && !session.isGroup && (
                <div className={`${art ? "modal-overlay modal-overlay-bottom" : "sm:items-center"} fixed inset-0 z-[10035] flex items-end justify-center bg-black/45`} role="dialog" aria-modal="true" aria-label="設定頭像" onClick={() => setShowAvatarDialog(false)}>
                    <div className="chat-info-sheet w-full max-w-md overflow-hidden rounded-t-[24px] bg-[var(--c-page-body-bg)] px-4 pb-[max(20px,var(--home-bar,0px))] pt-4 text-[var(--c-text)] shadow-2xl sm:rounded-[24px]" onClick={event => event.stopPropagation()}>
                        <div className="mb-4 flex items-center justify-between px-1">
                            <div>
                                <div className="ts-17 font-semibold text-[var(--c-text-title)]">設定頭像</div>
                                <div className="mt-1 ts-12 opacity-55">選擇要更換的頭像</div>
                            </div>
                            <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setShowAvatarDialog(false)}><X size={18} /></button>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <button type="button" className="rounded-2xl bg-[var(--c-card)] p-4 text-left shadow-sm" onClick={() => ownAvatarInputRef.current?.click()}>
                                <div className="mx-auto h-16 w-16 overflow-hidden rounded-full bg-[var(--c-input)]">
                                    {effectiveUserAvatar ? <img src={effectiveUserAvatar} className="h-full w-full object-cover" alt="我的頭像" /> : <ChatFallbackAvatar />}
                                </div>
                                <div className="mt-3 text-center ts-14 font-medium text-[var(--c-text-title)]">我的頭像</div>
                                <div className="mt-1 text-center ts-11 opacity-50">從相簿更換</div>
                            </button>
                            <button type="button" className="rounded-2xl bg-[var(--c-card)] p-4 text-left shadow-sm" onClick={() => characterAvatarInputRef.current?.click()}>
                                <div className="mx-auto h-16 w-16 overflow-hidden rounded-full bg-[var(--c-input)]">
                                    {character?.avatar ? <img src={character.avatar} className="h-full w-full object-cover" alt="對方頭像" /> : <ChatFallbackAvatar />}
                                </div>
                                <div className="mt-3 text-center ts-14 font-medium text-[var(--c-text-title)]">{character?.name || "對方"}的頭像</div>
                                <div className="mt-1 text-center ts-11 opacity-50">直接更換</div>
                            </button>
                        </div>

                        {session.userAvatarOverride && (
                            <button type="button" className="mt-3 w-full rounded-xl py-2 ts-12 text-[var(--c-danger)]" onClick={() => { updateSession({ userAvatarOverride: "" }); setAvatarRevision(value => value + 1); }}>我的頭像恢復全域設定</button>
                        )}
                        <div className="mt-2 flex items-center gap-2 rounded-xl bg-[var(--c-card)] px-3 py-2">
                            <div className="min-w-0 flex-1">
                                <div className="ts-12 font-medium text-[var(--c-text-title)]">我更換頭像後希望對方做出反應</div>
                                <div className="mt-0.5 ts-10 opacity-55">開啟後寫入短期記憶並立即通知對方</div>
                            </div>
                            <Toggle checked={notifyAvatarChange} onChange={checked => { setNotifyAvatarChange(checked); updateSession({ notifyCharacterOnUserAvatarChange: checked }); }} />
                        </div>
                        <p className="mt-2 px-1 ts-10 leading-4 opacity-50">聊天中傳送圖片並暗示對方換頭像時，角色仍會按人設自行決定。</p>
                        <input ref={ownAvatarInputRef} type="file" accept="image/*" className="hidden" onChange={event => void handleAvatarInput(event, "own")} />
                        <input ref={characterAvatarInputRef} type="file" accept="image/*" className="hidden" onChange={event => void handleAvatarInput(event, "character")} />
                    </div>
                </div>
            )}
            {showStatusRegionDialog && (
                <div className={`${art ? "modal-overlay modal-overlay-bottom" : "sm:items-center"} fixed inset-0 z-[10030] flex items-end justify-center bg-black/45`} role="dialog" aria-modal="true" aria-label="自訂狀態列">
                    <div className="chat-info-sheet flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-[var(--c-page-body-bg)] text-[var(--c-text)] shadow-2xl sm:rounded-2xl">
                        <div className="flex items-center justify-between px-5 pb-2 pt-4">
                            <div className="font-bold text-[var(--c-text-title)]">自訂狀態列</div>
                            <div className="flex items-center gap-1.5">
                                <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label="狀態列方案" onClick={() => { setStatusSchemes(getSchemes(STATUS_SCHEME_TARGET)); setStatusSchemeDeleteId(null); setShowStatusSchemes(v => !v); }}><FolderOpen size={16} /></button>
                                <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label="匯入狀態列" onClick={() => statusImportInputRef.current?.click()}><Upload size={16} /></button>
                                <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label="匯出狀態列" onClick={exportStatusRegion}><Download size={16} /></button>
                                <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={() => setShowStatusRegionDialog(false)}><X size={18} /></button>
                            </div>
                            <input ref={statusImportInputRef} type="file" accept="application/json,.json" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) importStatusRegion(f); e.target.value = ""; }} />
                        </div>
                        <div className="flex-1 overflow-y-auto px-4 pb-4">
                            {showStatusSchemes && (
                                <div className="mb-3 rounded-xl p-3" style={{ background: "color-mix(in srgb, var(--c-text) 6%, transparent)" }}>
                                    <div className="ts-12 font-semibold text-[var(--c-text-title)]">方案</div>
                                    {statusSchemes.length === 0 && <div className="mt-1 ts-11 opacity-45">還沒有儲存的方案</div>}
                                    {statusSchemes.map(scheme => (
                                        <div key={scheme.id} className="mt-1.5 flex items-center gap-2">
                                            <button type="button" className="flex-1 truncate text-left ts-12" onClick={() => { applyStatusScheme(scheme); setShowStatusSchemes(false); }}>{scheme.name}</button>
                                            {statusSchemeDeleteId === scheme.id ? (
                                                <button type="button" className="ts-11 text-[var(--c-danger)]" onClick={() => { deleteScheme(scheme.id); setStatusSchemes(getSchemes(STATUS_SCHEME_TARGET)); setStatusSchemeDeleteId(null); }}>確認刪除</button>
                                            ) : (
                                                <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label={`刪除方案 ${scheme.name}`} onClick={() => setStatusSchemeDeleteId(scheme.id)}><Trash2 size={13} /></button>
                                            )}
                                        </div>
                                    ))}
                                    <div className="mt-2 flex items-center gap-2">
                                        <input
                                            value={statusSchemeName}
                                            onChange={e => setStatusSchemeName(e.target.value)}
                                            placeholder="方案名稱"
                                            className="ui-input flex-1"
                                            style={{ padding: "6px 10px", fontSize: 12, border: "none", borderRadius: 10, background: "var(--c-input)" }}
                                        />
                                        <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label="儲存目前為方案" onClick={() => {
                                            const name = statusSchemeName.trim();
                                            if (!name || !draftContract.trim() || !draftRender.trim()) return;
                                            saveScheme(STATUS_SCHEME_TARGET, name, JSON.stringify({ contract: draftContract, renderHtml: draftRender, previewRaw: statusPreviewRaw }));
                                            setStatusSchemes(getSchemes(STATUS_SCHEME_TARGET));
                                            setStatusSchemeName("");
                                        }}><Save size={15} /></button>
                                    </div>
                                </div>
                            )}
                            <div className="flex items-baseline justify-between px-1">
                                <span className="ts-12 font-semibold text-[var(--c-text-title)]">輸出契約</span>
                                <span className="ts-10 opacity-40">整節寫進提示詞</span>
                            </div>
                            <textarea
                                value={draftContract}
                                onChange={e => setDraftContract(e.target.value)}
                                className="ui-input mt-1 w-full font-mono"
                                style={{ minHeight: 110, fontSize: 12, lineHeight: 1.6, border: "none", borderRadius: 12, background: "color-mix(in srgb, var(--c-text) 6%, transparent)" }}
                                spellCheck={false}
                            />
                            <div className="mt-3 flex items-baseline justify-between px-1">
                                <span className="ts-12 font-semibold text-[var(--c-text-title)]">輸出渲染</span>
                                <span className="ts-10 opacity-40">HTML · 沙盒執行</span>
                            </div>
                            <textarea
                                value={draftRender}
                                onChange={e => setDraftRender(e.target.value)}
                                className="ui-input mt-1 w-full font-mono"
                                style={{ minHeight: 180, fontSize: 12, lineHeight: 1.6, border: "none", borderRadius: 12, background: "color-mix(in srgb, var(--c-text) 6%, transparent)" }}
                                spellCheck={false}
                            />
                            <div className="mt-3 flex items-center justify-between px-1">
                                <div className="flex items-baseline gap-2">
                                    <span className="ts-12 font-semibold text-[var(--c-text-title)]">預覽</span>
                                    <span className="ts-10 opacity-40">範例資料可改</span>
                                </div>
                                <button type="button" className="modal-header-btn modal-header-btn-muted" aria-label="執行預覽" onClick={() => setPreviewHtml(draftRender)}><Play size={15} /></button>
                            </div>
                            <textarea
                                value={statusPreviewRaw}
                                onChange={e => setStatusPreviewRaw(e.target.value)}
                                className="ui-input mt-1 w-full font-mono"
                                style={{ minHeight: 56, fontSize: 11, lineHeight: 1.5, border: "none", borderRadius: 12, background: "color-mix(in srgb, var(--c-text) 6%, transparent)" }}
                                spellCheck={false}
                            />
                            {previewHtml.trim() && (
                                <div className="mt-2 rounded-xl p-2" style={{ background: "color-mix(in srgb, var(--c-text) 6%, transparent)" }}>
                                    <CustomStatusFrame key={previewHtml + statusPreviewRaw} html={previewHtml} raw={statusPreviewRaw} />
                                </div>
                            )}
                        </div>
                        <div className="flex gap-2 px-5 pb-4 pt-1">
                            <button
                                type="button"
                                className="ui-btn flex-1"
                                onClick={() => setShowStatusRegionDialog(false)}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className="ui-btn ui-btn-primary flex-1"
                                onClick={() => {
                                    const contract = draftContract.trim();
                                    const renderHtml = draftRender.trim();
                                    saveStatusRegion({ mode: contract && renderHtml ? "custom" : "off", contract, renderHtml, previewRaw: statusPreviewRaw });
                                    setShowStatusRegionDialog(false);
                                }}
                            >
                                儲存並啟用
                            </button>
                        </div>
                    </div>
                </div>
            )}
            </AfterPaint>
        </PageShell>
        </ChatInfoSky>
    );
}

