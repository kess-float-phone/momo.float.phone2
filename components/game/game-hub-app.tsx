"use client";

import type { CSSProperties } from "react";
import { BackIcon } from "@/components/ui/back-icon";
import { canvasToSmallDataUrl } from "@/lib/canvas-encode";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  Bookmark,
  ChevronDown,
    Clock,
  Copy,
  FileText,
  Folder,
  Gamepad2,
  Heart,
  LayoutGrid,
  Library,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Upload,
  Wand2,
  X,
} from "lucide-react";

import { GameCase } from "./game-case";
import { GameBrowse, GameCarousel, GameCategoryTabs, type HallEntry } from "./game-hall";
import { GAME_CREATOR_GUIDE_MD, GAME_EMPTY_PICKER_HTML } from "@/lib/game-creator-guide";
import {
  deleteGameComment,
  deleteGameTemplate,
  fetchGameComments,
  fetchGameHallTemplate,
  fetchGameHallTemplates,
  fetchInstalledGameHallTemplates,
  postGameComment,
  publishGameTemplate,
  setGameFavorite,
  toggleGameLike,
  updateGameTemplate,
  uploadGameHallAsset,
} from "@/lib/game-hall-client";
import { useAccount } from "@/lib/account-context";
import { OnlineRoomConnection, onlineCloudApi } from "@/lib/online-room-client";
import { getGameBuiltinTemplate } from "@/lib/game-builtins";
import { submitContentReport } from "@/lib/moderation-client";
import {
  assertChosenCharacters,
  assertGameAbility,
  gameAbilityLabel,
  gameFrameSandbox,
  isAloneAtTable,
  needsWorkshopPermission,
  WORKSHOP_DRAFT_ID_PREFIX,
  workshopGameAbilities,
  type GameAbility,
} from "@/lib/game-access";
import { buildGameRolePackage, callGameLLM, gameRelationsOf } from "@/lib/game-engine";
import { gameBridgeTimeoutMs, GAME_EVENT_LIMIT, GAME_EVENT_SUMMARY_MAX, GAME_LLM_LIMIT, gameEventLimiter, gameLlmLimiter, runWithCallLimit } from "@/lib/app-call-limiter";
import { downloadFile } from "@/lib/download-utils";
import {
  createDefaultGameDraft,
  deleteGameProjectionEvent,
  deleteInstalledGame,
  getGameCatalog,
  installGameTemplate,
  upsertLocalTestGame,
  loadGameDrafts,
  loadGameSave,
  loadGameState,
  grantGameAbilities,
  markGamePlayed,
  parseGameRoleSlots,
  recordGameProjectionEvent,
  saveGameCollectionFolders,
  saveGameHallProfile,
  saveGameDrafts,
  saveLikedGameIds,
  saveGameRoleAssignments,
  saveGameSave,
  saveGameState,
} from "@/lib/game-storage";
import { gameSlotId } from "@/lib/game-slot-id";
import { clipText } from "@/lib/clip-text";
import type {
  GameCollectionFolder,
  GameComment,
  GameHallDraft,
  GameInstalledItem,
  GameProjectionEntry,
  GameRoleAssignment,
  GameRolePackageMode,
  GameRoleSlot,
  GameState,
  GameTemplate,
  GameTemplateDraft,
} from "@/lib/game-types";
import { loadCharacters } from "@/lib/character-storage";
import { visibleCharacters } from "@/lib/character-view";
import { ErrorText } from "@/components/ui/error-text";
import { ALL_HIDDEN_MESSAGE } from "@/lib/provider-error-text";
import { useReturnScroll } from "@/lib/use-return-scroll";
import type { Character } from "@/lib/character-types";
import type { LLMMessage } from "@/lib/llm-prompt-assembler";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { incrementEventCounter } from "@/lib/memory-storage";
import { maybeRunSummarization } from "@/lib/memory-summarizer";
import { getPwaHostedSafeArea, PWA_DISPLAY_MODE_CHANGED_EVENT } from "@/lib/pwa-display-mode";
import { createGameCallDesk, GAME_PAUSE_JS, gameActionAllowedWhileAway, heldGamesToDrop, isAcknowledgedGameFailure, type GameCallDesk } from "@/lib/game-leave";
import { beginGenerationRun } from "@/lib/generation-runs";
import { IFRAME_ERROR_CAPTURE_SCRIPT } from "@/lib/qa-iframe-error-bridge";

type GameMainView = "hall" | "library" | "studio";
type GameStudioMode = "published" | "drafts";
type GameNotice = { id: number; tone: "success" | "error" | "info"; text: string };
type RuntimeStage = "permission" | "picker" | "game";
/** 開著的一局。離開時還在等模型的先藏著（held），她回來才繼續。 */
type RuntimeSession = {
  key: string;
  game: GameInstalledItem;
  stage: RuntimeStage;
  advancedAllowed: boolean;
  /** 工坊遊戲這局能用的事 */
  granted: GameAbility[];
  assignments: GameRoleAssignment[];
  titleBar: RuntimeTitleBarConfig;
  desk: GameCallDesk;
  held: boolean;
  /** 藏著的時候，最後一次寫完的時間 */
  settledAt: number;
  /** 回來時要先問的：權限（跟重新開啟一樣再問一次），或剛才那次失敗要不要重試 */
  returnStep: "permission" | "failed" | null;
  leftRoom: boolean;
  /** 這一局的遊玩次數記過了 */
  counted?: boolean;
  /** 不在時記下的事件，回來才檢查要不要整理記憶（整理會叫模型） */
  summarizeOnReturn: Map<string, string>;
};
type RuntimeTitleBarMaterial = "clear" | "solid" | "glass";
type RuntimeTitleBarConfig = {
  material: RuntimeTitleBarMaterial;
  background: string;
  color: string;
  borderColor: string;
  buttonBackground: string;
  buttonColor: string;
  buttonBorderColor: string;
  buttonRadius: string;
  buttonShadow: string;
  iconOpacity: number;
};
type GameLibraryCollection = {
  id: string;
  name: string;
  description: string;
  count: number;
  updatedAt?: string;
  games: GameInstalledItem[];
};
type GameCommentNode = GameComment & { replies: GameCommentNode[] };
type GameCommentDisplayItem = {
  comment: GameComment;
  replyTargetName?: string;
  visualDepth: 0 | 1;
};
type GameConfirmTask = { title: string; message: string; confirmLabel: string; run: () => void };
type CommentDeleteTarget = { template: GameTemplate; comment: GameComment };

const GAME_PREVIEW_LOCAL_ID_PREFIX = "preview_game_";
const GAME_HALL_COMMENTS_ENABLED = false;
const GAME_DECORATIVE_CODE = "✦";
const GAME_ALLOWED_TAGS = ["推薦", "休閒", "劇情", "解謎", "互動", "經營"];
const GAME_CATEGORY_FILTERS = ["推薦", "解謎", "劇情", "休閒", "互動", "經營"];
const GAME_COLLECTION_COLORS = [
  ["#a78bfa", "#fb7185"],
  ["#60a5fa", "#c084fc"],
  ["#f9a8d4", "#f97316"],
  ["#34d399", "#60a5fa"],
  ["#facc15", "#fb7185"],
];
const DEFAULT_GAME_COLLECTION_ID = "roles";
const DEFAULT_RUNTIME_TITLE_BAR: RuntimeTitleBarConfig = {
  material: "clear",
  background: "transparent",
  color: "rgba(36, 25, 47, 0.72)",
  borderColor: "transparent",
  buttonBackground: "rgba(255, 255, 255, 0.72)",
  buttonColor: "rgba(36, 25, 47, 0.72)",
  buttonBorderColor: "rgba(24, 17, 31, 0.08)",
  buttonRadius: "999px",
  buttonShadow: "0 8px 22px rgba(25, 18, 32, 0.12)",
  iconOpacity: 1,
};

const GAME_MAIN_TABS: Array<{ id: GameMainView; label: string; icon: typeof Gamepad2 }> = [
  { id: "hall", label: "遊戲大廳", icon: Gamepad2 },
  { id: "studio", label: "創作工坊", icon: Wand2 },
  { id: "library", label: "我的", icon: Library },
];

function isSafeRuntimeCssValue(value: unknown, maxLength = 140): value is string {
  if (typeof value !== "string") return false;
  const text = value.trim();
  if (!text || text.length > maxLength) return false;
  if (/[<>{};]/.test(text)) return false;
  if (/url\s*\(/i.test(text)) return false;
  return true;
}

function normalizeRuntimeRadius(value: unknown, fallback: string): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return `${Math.max(0, Math.min(999, Math.round(value)))}px`;
  }
  if (!isSafeRuntimeCssValue(value, 24)) return fallback;
  if (/^\d{1,3}(\.\d{1,2})?(px|%)$/.test(value.trim()) || value.trim() === "999px") return value.trim();
  return fallback;
}

function normalizeRuntimeOpacity(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function normalizeRuntimeTitleBarConfig(value: unknown): RuntimeTitleBarConfig {
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const material: RuntimeTitleBarMaterial =
    record.material === "glass" ? "glass" :
    record.material === "solid" ? "solid" :
    "clear";
  return {
    material,
    background: isSafeRuntimeCssValue(record.background) ? record.background.trim() : DEFAULT_RUNTIME_TITLE_BAR.background,
    color: isSafeRuntimeCssValue(record.color) ? record.color.trim() : DEFAULT_RUNTIME_TITLE_BAR.color,
    borderColor: isSafeRuntimeCssValue(record.borderColor) ? record.borderColor.trim() : DEFAULT_RUNTIME_TITLE_BAR.borderColor,
    buttonBackground: isSafeRuntimeCssValue(record.buttonBackground) ? record.buttonBackground.trim() : DEFAULT_RUNTIME_TITLE_BAR.buttonBackground,
    buttonColor: isSafeRuntimeCssValue(record.buttonColor) ? record.buttonColor.trim() : DEFAULT_RUNTIME_TITLE_BAR.buttonColor,
    buttonBorderColor: isSafeRuntimeCssValue(record.buttonBorderColor) ? record.buttonBorderColor.trim() : DEFAULT_RUNTIME_TITLE_BAR.buttonBorderColor,
    buttonRadius: normalizeRuntimeRadius(record.buttonRadius, DEFAULT_RUNTIME_TITLE_BAR.buttonRadius),
    buttonShadow: isSafeRuntimeCssValue(record.buttonShadow) ? record.buttonShadow.trim() : DEFAULT_RUNTIME_TITLE_BAR.buttonShadow,
    iconOpacity: normalizeRuntimeOpacity(record.iconOpacity, DEFAULT_RUNTIME_TITLE_BAR.iconOpacity),
  };
}

function formatGameDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatGameRelativeTime(value: string, now: number | null): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  if (now === null) return formatGameDate(value);
  // 差一兩分鐘多半是裝置時鐘沒對準，差更多才當成未來的時間照實寫
  if (date.getTime() - now > 5 * 60000) return date.toLocaleDateString("zh-TW", { month: "long", day: "numeric" });
  const diffMinutes = Math.max(1, Math.round((now - date.getTime()) / 60000));
  if (diffMinutes < 60) return `${diffMinutes}分鐘前`;
  if (diffMinutes < 1440) return `${Math.round(diffMinutes / 60)}小時前`;
  if (diffMinutes < 43200) return `${Math.round(diffMinutes / 1440)}天前`;
  const sameYear = new Date(now).getFullYear() === date.getFullYear();
  return date.toLocaleDateString("zh-CN", sameYear
    ? { month: "2-digit", day: "2-digit" }
    : { year: "numeric", month: "2-digit", day: "2-digit" });
}

function sanitizeHtml(value: string): string {
  return value.replace(/\u0000/g, "").trim();
}

function isInlineImage(value: string): boolean {
  return /^data:image\/(?:png|jpe?g|webp);base64,/i.test(value.trim());
}

function initials(name: string): string {
  const trimmed = name.trim();
  return trimmed ? Array.from(trimmed).slice(0, 2).join("").toUpperCase() : "玩家";
}

function displayGameAuthorName(value: string): string {
  const trimmed = value.trim().replace(/^@+/, "").trim();
  if (!trimmed || trimmed === "本機玩家" || trimmed === "匿名作者" || trimmed === "匿名玩家") {
    return "匿名";
  }
  return trimmed;
}

function buildGameCommentTree(comments: GameComment[]): GameCommentNode[] {
  const nodes = new Map<string, GameCommentNode>();
  for (const comment of comments) {
    nodes.set(comment.id, { ...comment, replies: [] });
  }

  const roots: GameCommentNode[] = [];
  for (const comment of comments) {
    const node = nodes.get(comment.id);
    if (!node) continue;
    const parent = comment.parentId ? nodes.get(comment.parentId) : null;
    if (parent) {
      parent.replies.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortTree = (items: GameCommentNode[]) => {
    items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    items.forEach(item => sortTree(item.replies));
  };
  sortTree(roots);
  return roots;
}

function flattenGameCommentTree(comments: GameComment[]): GameCommentDisplayItem[] {
  const commentById = new Map(comments.map(comment => [comment.id, comment]));
  const result: GameCommentDisplayItem[] = [];
  const collectDescendants = (node: GameCommentNode): GameCommentNode[] => {
    const descendants: GameCommentNode[] = [];
    const visit = (item: GameCommentNode) => {
      item.replies.forEach(reply => {
        descendants.push(reply);
        visit(reply);
      });
    };
    visit(node);
    return descendants.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  };

  buildGameCommentTree(comments).forEach(comment => {
    result.push({ comment, visualDepth: 0 });
    collectDescendants(comment).forEach(reply => {
      const parent = reply.parentId ? commentById.get(reply.parentId) : undefined;
      result.push({
        comment: reply,
        replyTargetName: parent?.authorName,
        visualDepth: 1,
      });
    });
  });
  return result;
}

function gameSearchText(template: GameTemplate): string {
  return [
    template.title,
    template.playNote,
    template.synopsis,
    displayGameAuthorName(template.authorName),
    template.tags.join(" "),
  ].join(" ").toLowerCase();
}

function gameDisplayDescription(template: GameTemplate): string {
  return template.playNote || template.synopsis;
}

function gameDisplayTags(template: GameTemplate): string[] {
  const allowed = parseAllowedGameTags(template.tags.join(" "));
  return allowed.length > 0 ? allowed : ["互動"];
}

function gameMatchesCategory(template: GameTemplate, category: string): boolean {
  if (category === "推薦") return true;
  return gameDisplayTags(template).includes(category);
}

function parseAllowedGameTags(value: string): string[] {
  const requested = new Set(value.split(/[,\s，、#]+/).map(tag => tag.trim()).filter(Boolean));
  return GAME_ALLOWED_TAGS.filter(tag => requested.has(tag));
}

function installedGameActivityTime(item: GameInstalledItem): string {
  return item.lastPlayedAt || item.installedAt;
}

function latestInstalledGameTime(items: GameInstalledItem[]): string | undefined {
  return items
    .map(installedGameActivityTime)
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a))[0];
}

async function compressImageFile(file: File, options: { width: number; height: number; quality: number; fit?: "cover" | "contain" }): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("請選擇圖片檔案。");
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = options.width;
  canvas.height = options.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("目前瀏覽器無法處理圖片。");
  if (options.fit === "contain") {
    const scale = Math.min(options.width / bitmap.width, options.height / bitmap.height);
    const dw = bitmap.width * scale;
    const dh = bitmap.height * scale;
    const dx = (options.width - dw) / 2;
    const dy = (options.height - dh) / 2;
    ctx.clearRect(0, 0, options.width, options.height);
    ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, dx, dy, dw, dh);
    bitmap.close();
    return canvasToSmallDataUrl(canvas, options.quality);
  }
  const sourceRatio = bitmap.width / bitmap.height;
  const targetRatio = options.width / options.height;
  let sx = 0;
  let sy = 0;
  let sw = bitmap.width;
  let sh = bitmap.height;
  if (sourceRatio > targetRatio) {
    sw = bitmap.height * targetRatio;
    sx = (bitmap.width - sw) / 2;
  } else {
    sh = bitmap.width / targetRatio;
    sy = (bitmap.height - sh) / 2;
  }
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, options.width, options.height);
  bitmap.close();
  return canvasToSmallDataUrl(canvas, options.quality);
}

async function blobFromDataUrl(dataUrl: string): Promise<Blob> {
  const response = await fetch(dataUrl);
  return await response.blob();
}

function mergeTemplate(games: GameTemplate[], template: GameTemplate): GameTemplate[] {
  return [template, ...games.filter(item => item.id !== template.id)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function isFullGameTemplate(template: GameTemplate): boolean {
  return Boolean(template.pickerHtml && template.gameHtml);
}

function createGameFrameSrcDoc(html: string, frameId: string): string {
  const body = html.trim();
  const base = /<html[\s>]/i.test(body)
    ? body
    : `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
</head>
<body>
${body}
</body>
</html>`;

  const safeAreaStyle = `<style id="ai-phone-game-safe-area">
:root {
  --ai-phone-game-safe-top: 88px;
  --ai-phone-game-safe-bottom: 24px;
  --ai-phone-game-safe-left: 16px;
  --ai-phone-game-safe-right: 16px;
  --ai-phone-game-back-size: 44px;
}
</style>`;
  const bridge = `${safeAreaStyle}<script>
(function(){
  var frameId = ${JSON.stringify(frameId)};
  var pending = {};
  var seq = 0;
  ${GAME_PAUSE_JS}
  function request(action, payload){
    var requestId = frameId + '_' + (++seq);
    parent.postMessage({ source:'ai-phone-game-frame', type:'request', id:frameId, requestId:requestId, action:action, payload:payload || {} }, '*');
    return new Promise(function(resolve, reject){
      var item = pending[requestId] = { resolve: resolve, reject: reject, timer: 0, arm: function(){
        clearTimeout(item.timer);
        item.timer = setTimeout(function(){
          if (!pending[requestId]) return;
          delete pending[requestId];
          reject(new Error('AiPhoneGame request timeout: ' + action));
        }, action === 'callLLM' || action === 'callGlobalLLM' ? ${gameBridgeTimeoutMs("callLLM")} : ${gameBridgeTimeoutMs("")});
      } };
      item.arm();
    });
  }
  var eventHandlers = {};
  window.addEventListener('message', function(event){
    var data = event.data || {};
    if (data.source !== 'ai-phone-game-host' || data.id !== frameId) return;
    if (data.type === 'pause') { setPaused(Boolean(data.paused)); return; }
    if (data.type === 'rearm') { if (pending[data.requestId]) pending[data.requestId].arm(); return; }
    if (data.type === 'layout.safe-area' && data.safeArea) {
      var safeArea = data.safeArea;
      var root = document.documentElement;
      root.style.setProperty('--ai-phone-game-safe-top', String(safeArea.top || '0px'));
      root.style.setProperty('--ai-phone-game-safe-right', String(safeArea.right || '0px'));
      root.style.setProperty('--ai-phone-game-safe-bottom', String(safeArea.bottom || '0px'));
      root.style.setProperty('--ai-phone-game-safe-left', String(safeArea.left || '0px'));
      root.style.setProperty('--ai-phone-game-bar-top', String(safeArea.barTop || '0px'));
      root.style.setProperty('--ai-phone-game-bar-height', String(safeArea.barHeight || '0px'));
      root.style.setProperty('--ai-phone-game-bar-clear-left', String(safeArea.barClearLeft || '0px'));
      root.style.setProperty('--ai-phone-game-bar-clear-right', String(safeArea.barClearRight || '0px'));
      window.dispatchEvent(new CustomEvent('aiphone:safe-area-change', { detail: safeArea }));
      return;
    }
    if (data.type === 'event' && data.event) {
      var handlers = (eventHandlers[data.event] || []).concat(eventHandlers['*'] || []);
      handlers.forEach(function(handler){
        Promise.resolve().then(function(){ return handler(data.payload, data.event); })
          .catch(function(err){ setTimeout(function(){ throw err; }, 0); });
      });
      return;
    }
    if (!data.requestId) return;
    var item = pending[data.requestId];
    if (!item) return;
    delete pending[data.requestId];
    clearTimeout(item.timer);
    if (data.ok) item.resolve(data.result);
    else item.reject(new Error(data.error || '遊戲這次沒有收到回應'));
  });
  var api = {
    on: function(eventName, handler){
      var key = String(eventName || '').trim();
      if (!key || typeof handler !== 'function') throw new Error('AiPhoneGame.on 需要事件名和回呼函式');
      (eventHandlers[key] = eventHandlers[key] || []).push(handler);
      return function(){
        eventHandlers[key] = (eventHandlers[key] || []).filter(function(item){ return item !== handler; });
      };
    },
    off: function(eventName, handler){
      var key = String(eventName || '').trim();
      eventHandlers[key] = (eventHandlers[key] || []).filter(function(item){ return item !== handler; });
    },
    room: {
      create: function(payload){ return request('room.create', payload || {}); },
      join: function(payload){ return request('room.join', payload || {}); },
      current: function(){ return request('room.current'); },
      send: function(payload){ return request('room.send', { payload: payload }); },
      setState: function(state){ return request('room.setState', { state: state }); },
      getState: function(){ return request('room.getState'); },
      players: function(){ return request('room.players'); },
      kick: function(userId){ return request('room.kick', { userId: userId }); },
      close: function(){ return request('room.close'); },
      leave: function(){ return request('room.leave'); },
      report: function(reason){ return request('room.report', { reason: reason }); }
    },
    cloud: {
      put: function(payload){ return request('cloud.put', payload || {}); },
      get: function(payload){ return request('cloud.get', typeof payload === 'string' ? { id: payload } : (payload || {})); },
      list: function(payload){ return request('cloud.list', payload || {}); },
      update: function(payload){ return request('cloud.update', payload || {}); },
      delete: function(payload){ return request('cloud.delete', typeof payload === 'string' ? { id: payload } : (payload || {})); },
      takeRandom: function(payload){ return request('cloud.takeRandom', payload || {}); },
      report: function(payload){ return request('cloud.report', payload || {}); }
    },
    listAvailableCharacters: function(){ return request('listAvailableCharacters'); },
    getRoleSlots: function(){ return request('getRoleSlots'); },
    submitRoleAssignments: function(assignments){ return request('submitRoleAssignments', assignments || {}); },
    cancelRoleSelection: function(){ return request('cancelRoleSelection'); },
    getRoleLightPackage: function(target, options){ return request('getRolePackage', { target: target, mode: 'light', recent: !!(options && options.recent), alone: !!(options && options.alone) }); },
    getRoleFullPackage: function(target, options){ return request('getRolePackage', { target: target, mode: 'full', alone: !!(options && options.alone) }); },
    getPlayerProfile: function(){ return request('getPlayerProfile'); },
    callLLM: function(payload){ return request('callLLM', payload || {}); },
    callGlobalLLM: function(payload){ return request('callGlobalLLM', payload || {}); },
    recordGameEvent: function(payload){ return request('recordGameEvent', payload || {}); },
    saveGame: function(data){ return request('saveGame', { data: data }); },
    loadGame: function(){ return request('loadGame'); },
    setTitleBar: function(options){ return request('setTitleBar', options || {}); },
    closeGame: function(){ return request('closeGame'); }
  };
  window.AiPhoneGame = Object.assign({}, window.AiPhoneGame || {}, api);
})();
</script>`;

  if (/<body[\s>]/i.test(base)) {
    return base.replace(/<body([^>]*)>/i, `<body$1>${IFRAME_ERROR_CAPTURE_SCRIPT}${bridge}`);
  }
  return `${IFRAME_ERROR_CAPTURE_SCRIPT}${bridge}${base}`;
}

function GameIframe({
  html,
  title,
  sandbox,
  paused,
  hidden,
  onBridgeRequest,
  registerEventSender,
}: {
  html: string;
  title: string;
  sandbox: string;
  /** 她不在：計時、動畫、聲音停住 */
  paused: boolean;
  /** 回來時先問權限，問完才露出來 */
  hidden: boolean;
  onBridgeRequest: (action: string, payload: unknown, rearm: () => void) => Promise<unknown> | unknown;
  registerEventSender?: (sender: ((event: string, payload: unknown) => void) | null) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [frameId] = useState(() => `game_frame_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const srcDoc = useMemo(() => createGameFrameSrcDoc(html, frameId), [frameId, html]);
  const syncHostedSafeArea = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame) return;
    // 實測懸浮返回鈕幾何：top 取其下沿（整體讓位），bar* 取整行位置和左側
    // 水平佔位（供想與返回鈕同排擺按鈕的遊戲貼行對齊）；找不到時退回估算值。
    // 下沿之後只留 4px，與按鈕自身的 top 偏移各佔一半，兩處都留 8px 會疊成一整條。
    let measured;
    const backBtn = document.querySelector(".game-runtime-floating-back");
    if (backBtn) {
      const backRect = backBtn.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      if (backRect.height > 0) {
        measured = {
          topPx: backRect.bottom - frameRect.top + 4,
          barTopPx: backRect.top - frameRect.top,
          barHeightPx: backRect.height,
          barClearLeftPx: backRect.right - frameRect.left + 8,
        };
      }
    }
    frame.contentWindow?.postMessage({
      source: "ai-phone-game-host",
      type: "layout.safe-area",
      id: frameId,
      safeArea: getPwaHostedSafeArea("game", false, measured),
    }, "*");
  }, [frameId]);

  useEffect(() => {
    window.addEventListener(PWA_DISPLAY_MODE_CHANGED_EVENT, syncHostedSafeArea);
    document.addEventListener("fullscreenchange", syncHostedSafeArea);
    window.addEventListener("pageshow", syncHostedSafeArea);
    return () => {
      window.removeEventListener(PWA_DISPLAY_MODE_CHANGED_EVENT, syncHostedSafeArea);
      document.removeEventListener("fullscreenchange", syncHostedSafeArea);
      window.removeEventListener("pageshow", syncHostedSafeArea);
    };
  }, [syncHostedSafeArea]);

  const wasPausedRef = useRef(false);
  useEffect(() => {
    if (wasPausedRef.current === paused) return;
    wasPausedRef.current = paused;
    iframeRef.current?.contentWindow?.postMessage({ source: "ai-phone-game-host", type: "pause", id: frameId, paused }, "*");
    if (!paused) syncHostedSafeArea();
  }, [frameId, paused, syncHostedSafeArea]);

  useEffect(() => {
    if (!registerEventSender) return;
    registerEventSender((event, payload) => {
      iframeRef.current?.contentWindow?.postMessage({
        source: "ai-phone-game-host",
        type: "event",
        id: frameId,
        event,
        payload,
      }, "*");
    });
    return () => registerEventSender(null);
  }, [frameId, registerEventSender]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const record = data as Record<string, unknown>;
      if (record.source !== "ai-phone-game-frame" || record.id !== frameId) return;
      if (record.type !== "request") return;
      const requestId = String(record.requestId || "");
      const action = String(record.action || "");
      if (!requestId || !action) return;
      const rearm = () => iframeRef.current?.contentWindow?.postMessage({ source: "ai-phone-game-host", type: "rearm", id: frameId, requestId }, "*");
      void Promise.resolve(onBridgeRequest(action, record.payload, rearm))
        .then(result => {
          iframeRef.current?.contentWindow?.postMessage({
            source: "ai-phone-game-host",
            type: "response",
            id: frameId,
            requestId,
            ok: true,
            result,
          }, "*");
        })
        .catch(err => {
          iframeRef.current?.contentWindow?.postMessage({
            source: "ai-phone-game-host",
            type: "response",
            id: frameId,
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }, "*");
        });
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [frameId, onBridgeRequest]);

  return (
    <iframe
      ref={iframeRef}
      title={title}
      className="game-hub-frame"
      sandbox={sandbox}
      allow="autoplay"
      onLoad={syncHostedSafeArea}
      style={hidden ? { display: "none" } : undefined}
      srcDoc={srcDoc}
    />
  );
}

function parseBridgeMessages(value: unknown): LLMMessage[] {
  if (!Array.isArray(value)) throw new Error("messages 必須是陣列。");
  // 超過上限時留開頭的系統提示和最新的訊息，最後一句才是目前要回應的
  let kept = value;
  if (value.length > 160) {
    let head = 0;
    while (head < 40 && (value[head] as Record<string, unknown> | null)?.role === "system") head += 1;
    kept = [...value.slice(0, head), ...value.slice(head - 160)];
  }
  return kept.map((item): LLMMessage => {
    if (!item || typeof item !== "object") throw new Error("messages 記憶體在無效條目。");
    const record = item as Record<string, unknown>;
    const role = record.role === "assistant" || record.role === "user" || record.role === "system"
      ? record.role
      : "user";
    if (typeof record.content !== "string") throw new Error("目前遊戲橋接只允許文本 messages。");
    return {
      role,
      content: clipText(record.content, 120000),
      _debugMeta: { marker: "gameBridgeMessage", depth: 0, order: 0 },
    };
  });
}

function assignmentMap(assignments: GameRoleAssignment[]): Map<string, string[]> {
  return new Map(assignments.map(item => [item.slotId, item.characterIds]));
}

function normalizeAssignmentPayload(payload: unknown, slots: GameRoleSlot[], characters: Character[], pickable: Character[] = characters): GameRoleAssignment[] {
  if (!payload || typeof payload !== "object") throw new Error("角色選擇結果無效。");
  const record = payload as Record<string, unknown>;
  const rawSlots = record.slots && typeof record.slots === "object" ? record.slots as Record<string, unknown> : record;
  const characterIds = new Set(characters.map(item => item.id));
  const pickableIds = new Set(pickable.map(item => item.id));
  const result: GameRoleAssignment[] = [];

  for (const slot of slots) {
    const raw = rawSlots[slot.id];
    const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
    const selected = Array.from(new Set(list.map(item => String(item)).filter(id => characterIds.has(id))));
    if (selected.some(id => !pickableIds.has(id))) throw new Error("有角色已經不能選了，請重新選角。");
    // 只看下限：以前安裝時會把沒寫必選的也存成 required，分不出是不是作者要的
    if (selected.length < slot.min) {
      throw new Error(`${slot.label} 至少需要選擇 ${slot.min} 個角色。`);
    }
    if (selected.length > slot.max) throw new Error(`${slot.label} 超過人數上限（最多 ${slot.max} 個角色）。`);
    result.push({ slotId: slot.id, characterIds: selected });
  }

  return result;
}

function createDraftId(): string {
  return `game_draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const MAX_ROLE_SLOTS = 12;

/** 槽位 JSON 有問題就回白話說明；沒問題回空字串 */
function roleSlotsProblem(text: string): string {
  if (!text.trim()) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed)) return "角色槽位 JSON 的格式不對，請改好再測試或發布。";
  if (parsed.length > MAX_ROLE_SLOTS) return `角色槽位最多 ${MAX_ROLE_SLOTS} 個，目前有 ${parsed.length} 個。`;
  if (parseGameRoleSlots(text).length !== parsed.length) return "有角色槽位缺少 id 或 label，請補齊再測試或發布。";
  const ids = parsed.map(item => gameSlotId((item as { id?: unknown }).id));
  if (new Set(ids).size !== ids.length) return "有兩個角色槽位的 id 相同（符號和空格會視為底線），請改成不同的 id。";
  return "";
}

/** 有沒有舊版槽位內容（含寫壞的 JSON），決定編輯頁要不要留著槽位欄位 */
function hasRoleSlotsText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed !== "" && trimmed !== "[]";
}

function isAnonymousWork(template: GameTemplate): boolean {
  return displayGameAuthorName(template.authorName) === "匿名" && !template.authorAvatar;
}

/** 記錄編號有長度上限；太長的改用前段加指紋，才不會截掉後面的差異 */
function boundedEventKey(key: string): string {
  if (key.length <= 160) return key;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return `${clipText(key, 140)}#${(hash >>> 0).toString(36)}`;
}

function createTemplateFromDraft(
  draft: GameTemplateDraft,
  state: GameState,
  existing?: GameTemplate | null,
  options: { anonymous?: boolean; authorId?: string; authorName?: string; authorAvatar?: string } = {},
): GameTemplate {
  const title = draft.title.trim();
  const gameHtml = sanitizeHtml(draft.gameHtml);
  const slotsProblem = roleSlotsProblem(draft.roleSlotsText);
  if (slotsProblem) throw new Error(slotsProblem);
  const roleSlots = parseGameRoleSlots(draft.roleSlotsText);
  const pickerHtml = roleSlots.length > 0 ? sanitizeHtml(draft.pickerHtml) : GAME_EMPTY_PICKER_HTML;
  if (!title) throw new Error("遊戲標題不能為空。");
  if (roleSlots.length > 0 && !pickerHtml) throw new Error("啟用角色槽位時，角色選擇 HTML 不能為空。");
  if (!gameHtml) throw new Error("遊戲 HTML 不能為空。");
  const tags = parseAllowedGameTags(draft.tagsText);
  if (tags.length === 0) throw new Error("請至少選擇一個遊戲標籤。");
  const now = new Date().toISOString();
  return {
    id: existing?.id || `game_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    title,
    codeName: GAME_DECORATIVE_CODE,
    subtitle: "",
    synopsis: "",
    playNote: draft.playNote.trim(),
    coverImage: draft.coverImage.trim(),
    tags,
    authorId: existing?.authorId || options.authorId || state.userId,
    authorName: options.anonymous ? "匿名" : displayGameAuthorName(options.authorName?.trim() || state.displayName.trim() || draft.authorName.trim()),
    authorAvatar: options.anonymous ? "" : (options.authorAvatar ?? state.avatarUrl).trim(),
    source: "community",
    version: existing ? existing.version + 1 : 1,
    roleSlots,
    pickerHtml,
    gameHtml,
    allowExternalControl: draft.allowExternalControl,
    purchaseCount: existing?.purchaseCount ?? 0,
    rating: existing?.rating ?? 0,
    likeCount: existing?.likeCount ?? 0,
    favoriteCount: existing?.favoriteCount ?? 0,
    commentCount: existing?.commentCount ?? 0,
    likedByMe: existing?.likedByMe ?? false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

function draftFromTemplate(template: GameTemplate): GameTemplateDraft {
  const tags = parseAllowedGameTags(template.tags.join(" "));
  return {
    title: template.title,
    codeName: GAME_DECORATIVE_CODE,
    subtitle: "",
    synopsis: "",
    playNote: gameDisplayDescription(template),
    coverImage: template.coverImage,
    tagsText: tags.length > 0 ? tags.join(" ") : "互動",
    authorName: template.authorName,
    roleSlotsText: JSON.stringify(template.roleSlots, null, 2),
    pickerHtml: template.pickerHtml,
    gameHtml: template.gameHtml,
    allowExternalControl: template.allowExternalControl,
  };
}

export function GameHubApp({ onClose, autoOpenLocalId, visible = true, onBusyChange }: {
  onClose: () => void;
  autoOpenLocalId?: string;
  visible?: boolean;
  /** 有沒有還在寫、或寫好了等她回來的局：離開 App 時上層先把整個畫面藏著，不拆掉 */
  onBusyChange?: (busy: boolean) => void;
}) {
  const { account } = useAccount();
  const [mainView, setMainView] = useState<GameMainView>("hall");
  const [studioMode, setStudioMode] = useState<GameStudioMode>("drafts");
  const [state, setState] = useState<GameState>(() => loadGameState());
  const [communityGames, setCommunityGames] = useState<GameTemplate[]>([]);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState<string | null>(null);
  const [communityErrorDialog, setCommunityErrorDialog] = useState<string | null>(null);
  const dismissedCommunityErrorRef = useRef<string | null>(null);
  // 雲端同步失敗改為一次性彈窗（同一條錯誤只彈一次），不再常駐橫幅——自部署無雲端時介面保持乾淨
  useEffect(() => {
    if (communityError && dismissedCommunityErrorRef.current !== communityError) {
      dismissedCommunityErrorRef.current = communityError;
      setCommunityErrorDialog(communityError);
    }
  }, [communityError]);
  const [notice, setNotice] = useState<GameNotice | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<GameTemplate | null>(null);
  const [creatorPageOpen, setCreatorPageOpen] = useState(false);
  const [draft, setDraft] = useState<GameTemplateDraft>(() => createDefaultGameDraft());
  const [drafts, setDrafts] = useState<GameHallDraft[]>(() => loadGameDrafts());
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  // 當前編輯的草稿來自資源集市時是集市路徑，否則 null。別人的作品只能本機試玩，不能釋出到大廳。
  const [editingImportedFrom, setEditingImportedFrom] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishAnonymously, setPublishAnonymously] = useState(false);
  const [sessions, setSessions] = useState<RuntimeSession[]>([]);
  const sessionsRef = useRef<RuntimeSession[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [advancedStudioOpen, setAdvancedStudioOpen] = useState(false);
  const [creatorGuideOpen, setCreatorGuideOpen] = useState(false);
  const [commentsByGame, setCommentsByGame] = useState<Record<string, GameComment[]>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentReplyTargets, setCommentReplyTargets] = useState<Record<string, GameComment>>({});
  const [commentDeleteTarget, setCommentDeleteTarget] = useState<CommentDeleteTarget | null>(null);
  const [commentMenu, setCommentMenu] = useState<{ template: GameTemplate; comment: GameComment; x: number; y: number } | null>(null);
  const commentPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commentPressTriggeredRef = useRef(false);
  const gameRoomRef = useRef<OnlineRoomConnection | null>(null);
  // 每次建房、進房或離房就加一；比這個舊的連線和事件一律作廢
  const roomTicketRef = useRef(0);
  const gameEventSenderRef = useRef<((event: string, payload: unknown) => void) | null>(null);
  const registerGameEventSender = useCallback((sender: ((event: string, payload: unknown) => void) | null) => {
    gameEventSenderRef.current = sender;
  }, []);
  const postGameEvent = useCallback((event: string, payload: unknown) => {
    gameEventSenderRef.current?.(event, payload);
  }, []);
  // 元件解除安裝兜底：退房（房主退房 = 關房），還沒送出去的模型呼叫取消
  useEffect(() => () => {
    sessionsRef.current.forEach(session => session.desk.close());
    roomTicketRef.current += 1;
    gameRoomRef.current?.leave();
    gameRoomRef.current = null;
  }, []);
  const commentPressPosRef = useRef<{ x: number; y: number } | null>(null);
  const [submittingCommentIds, setSubmittingCommentIds] = useState<Record<string, boolean>>({});
  const [deletingCommentIds, setDeletingCommentIds] = useState<Record<string, boolean>>({});
  const [commentsLoadingId, setCommentsLoadingId] = useState<string | null>(null);
  const [expandedCommentsGameId, setExpandedCommentsGameId] = useState<string | null>(null);
  const [hallSearch, setHallSearch] = useState("");
  const [hallCategory, setHallCategory] = useState("推薦");
  /** 大廳停在哪一款；從詳情回來還在同一款 */
  const [hallGameId, setHallGameId] = useState<string | null>(null);
  const [hallBrowse, setHallBrowse] = useState<"grid" | "search" | null>(null);
  const [activeCollectionId, setActiveCollectionId] = useState(DEFAULT_GAME_COLLECTION_ID);
  const [newCollectionOpen, setNewCollectionOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [collectionPickerTemplate, setCollectionPickerTemplate] = useState<GameTemplate | null>(null);
  const [collectionMenuId, setCollectionMenuId] = useState<string | null>(null);
  const [recordMenuId, setRecordMenuId] = useState<string | null>(null);
  const [deleteCollectionTarget, setDeleteCollectionTarget] = useState<GameLibraryCollection | null>(null);
  const [collectionDeleteBlockedOpen, setCollectionDeleteBlockedOpen] = useState(false);
  const [studioMenuId, setStudioMenuId] = useState<string | null>(null);
  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [confirmTask, setConfirmTask] = useState<GameConfirmTask | null>(null);
  const [coverDeleteConfirmOpen, setCoverDeleteConfirmOpen] = useState(false);
  const [profileDraftName, setProfileDraftName] = useState("");
  const [profileDraftAvatar, setProfileDraftAvatar] = useState("");
  const [relativeNow, setRelativeNow] = useState<number | null>(null);
  const htmlFileInputRef = useRef<HTMLInputElement | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);
  const avatarFileInputRef = useRef<HTMLInputElement | null>(null);
  const previewGameSaveRef = useRef<unknown>(null);
  const fullGameRequestsRef = useRef<Record<string, Promise<GameTemplate>>>({});
  const loadSeqRef = useRef(0);
  // 換了一份編輯內容就加一；慢回來的讀檔、發布結果只准動原本那一份
  const editorRef = useRef(0);
  const draftIdRef = useRef(editingDraftId);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const lastSavedRef = useRef<{ editor: number; id: string } | null>(null);
  const anonymousTouchedRef = useRef(false);
  const publishingRef = useRef(false);
  const [keepRoleSlots, setKeepRoleSlots] = useState(false);

  const builtinCatalog = useMemo(() => getGameCatalog(), []);
  const catalog = useMemo(() => [...communityGames, ...builtinCatalog], [builtinCatalog, communityGames]);
  const filteredCatalog = useMemo(() => {
    const query = hallSearch.trim().toLowerCase();
    return catalog.filter(template => {
      if (!gameMatchesCategory(template, hallCategory)) return false;
      return !query || gameSearchText(template).includes(query);
    });
  }, [catalog, hallCategory, hallSearch]);
  const recentPlayedGames = useMemo(
    () => state.installedGames
      .filter(item => item.playCount > 0)
      .sort((a, b) => installedGameActivityTime(b).localeCompare(installedGameActivityTime(a))),
    [state.installedGames],
  );
  const recentGameEvents = useMemo(
    () => [...(state.gameEvents ?? [])]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, 20),
    [state.gameEvents],
  );
  const libraryCollections = useMemo<GameLibraryCollection[]>(() => {
    const sortedInstalled = [...state.installedGames]
      .sort((a, b) => installedGameActivityTime(b).localeCompare(installedGameActivityTime(a)));
    const defaultCollectionHidden = state.hiddenDefaultCollectionIds.includes(DEFAULT_GAME_COLLECTION_ID);
    const customFolders = (state.collectionFolders ?? []).map((folder): GameLibraryCollection => {
      const ids = new Set(folder.gameIds);
      const games = sortedInstalled.filter(item => ids.has(item.remoteTemplateId));
      return {
        id: folder.id,
        name: folder.name,
        description: folder.description || "自訂收藏夾",
        count: games.length,
        updatedAt: folder.updatedAt,
        games,
      };
    });
    return [
      ...(defaultCollectionHidden ? [] : [{
        id: DEFAULT_GAME_COLLECTION_ID,
        name: "角色互動",
        description: "加入小櫃的遊戲會先顯示在這裡",
        count: sortedInstalled.length,
        updatedAt: latestInstalledGameTime(sortedInstalled),
        games: sortedInstalled,
      }]),
      ...customFolders,
    ];
  }, [state.collectionFolders, state.hiddenDefaultCollectionIds, state.installedGames]);
  const installedTemplateIds = useMemo(() => new Set(state.installedGames.map(item => item.remoteTemplateId)), [state.installedGames]);
  const publishedGames = useMemo(
    () => communityGames.filter(item => item.authorId === account.id || item.authorId === "local_user"),
    [account.id, communityGames],
  );
  const publishedFavoriteTotal = useMemo(
    () => publishedGames.reduce((total, item) => total + item.favoriteCount, 0),
    [publishedGames],
  );
  const editingTemplate = useMemo(
    () => editingTemplateId ? communityGames.find(item => item.id === editingTemplateId) ?? null : null,
    [communityGames, editingTemplateId],
  );
  // 正在編輯的草稿是否已關聯釋出條目：關聯時釋出按鈕顯示「更新發布」（釋出=同步更新原條目）
  const editingDraftLinked = useMemo(
    () => editingDraftId ? Boolean(drafts.find(item => item.id === editingDraftId)?.publishedTemplateId) : false,
    [drafts, editingDraftId],
  );

  useEffect(() => {
    const syncState = () => setState(loadGameState());
    window.addEventListener("ai-phone-game-updated", syncState);
    return () => window.removeEventListener("ai-phone-game-updated", syncState);
  }, []);

  useEffect(() => {
    void loadCommunityGames();
  }, []);

  useEffect(() => {
    setSelectedTemplate(current => {
      if (!current || current.source !== "community") return current;
      return communityGames.find(item => item.id === current.id) ?? current;
    });
  }, [communityGames]);

  useEffect(() => () => {
    if (commentPressTimerRef.current) clearTimeout(commentPressTimerRef.current);
  }, []);

  useEffect(() => {
    const updateRelativeNow = () => setRelativeNow(Date.now());
    updateRelativeNow();
    const timer = window.setInterval(updateRelativeNow, 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!collectionMenuId && !studioMenuId && !recordMenuId) return undefined;

    const closeFloatingMenus = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".game-collection-menu, .game-studio-card-menu, .game-play-record-menu")) return;
      setCollectionMenuId(null);
      setStudioMenuId(null);
      setRecordMenuId(null);
    };

    document.addEventListener("pointerdown", closeFloatingMenus);
    return () => document.removeEventListener("pointerdown", closeFloatingMenus);
  }, [collectionMenuId, studioMenuId, recordMenuId]);

  function showNotice(tone: GameNotice["tone"], text: string): void {
    setNotice({ id: Date.now(), tone, text });
  }

  function selectDraft(id: string | null): void {
    draftIdRef.current = id;
    setEditingDraftId(id);
  }

  /** 草稿箱寫入；滿了等寫不進去時說明原因，畫面維持原樣 */
  function commitDrafts(next: GameHallDraft[]): boolean {
    try {
      const saved = saveGameDrafts(next);
      draftsRef.current = saved;
      setDrafts(saved);
      return true;
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "草稿儲存失敗");
      return false;
    }
  }

  function leaveRoom(): void {
    roomTicketRef.current += 1;
    gameRoomRef.current?.leave();
    gameRoomRef.current = null;
  }

  function syncCloudInstalledTemplates(templates: GameTemplate[], removedMeanwhile?: Set<string>): { added: number; refreshed: number; full?: string } {
    if (templates.length === 0) return { added: 0, refreshed: 0 };
    const cloudTemplates = new Map(templates.map(template => [template.id, template]));
    const existingIds = new Set(loadGameState().installedGames.map(item => item.remoteTemplateId));
    let added = 0;
    let full: string | undefined;
    for (const template of templates) {
      if (existingIds.has(template.id) || removedMeanwhile?.has(template.id)) continue;
      const result = installGameTemplate(template);
      if (result.ok && result.installedGame) {
        existingIds.add(template.id);
        added += 1;
      } else if (!result.ok) {
        full = result.error;
      }
    }

    const latest = loadGameState();
    let refreshed = 0;
    const installedGames = latest.installedGames.map(item => {
      const cloudTemplate = cloudTemplates.get(item.remoteTemplateId);
      // 雲端回的是舊版就保留手上的
      if (!cloudTemplate || cloudTemplate.version < item.templateSnapshot.version) return item;
      if (
        item.templateSnapshot.version === cloudTemplate.version
        && item.templateSnapshot.updatedAt === cloudTemplate.updatedAt
        && item.templateSnapshot.likeCount === cloudTemplate.likeCount
        && item.templateSnapshot.favoriteCount === cloudTemplate.favoriteCount
        && item.templateSnapshot.commentCount === cloudTemplate.commentCount
      ) {
        return item;
      }
      refreshed += 1;
      return {
        ...item,
        templateSnapshot: cloudTemplate,
      };
    });

    if (added > 0 || refreshed > 0) {
      setState(saveGameState({
        ...latest,
        installedGames,
      }));
    }
    return { added, refreshed, full };
  }

  async function ensureFullGameTemplate(template: GameTemplate): Promise<GameTemplate> {
    if (template.source !== "community" || isFullGameTemplate(template)) return template;
    const current = communityGames.find(item => item.id === template.id);
    if (current && isFullGameTemplate(current)) return current;
    let request = fullGameRequestsRef.current[template.id];
    if (!request) {
      request = fetchGameHallTemplate(template.id).finally(() => {
        delete fullGameRequestsRef.current[template.id];
      });
      fullGameRequestsRef.current[template.id] = request;
    }
    const fullTemplate = await request;
    setCommunityGames(currentGames => mergeTemplate(currentGames, fullTemplate));
    setSelectedTemplate(currentSelected => currentSelected?.id === fullTemplate.id ? { ...currentSelected, ...fullTemplate } : currentSelected);
    setCollectionPickerTemplate(currentPicker => currentPicker?.id === fullTemplate.id ? { ...currentPicker, ...fullTemplate } : currentPicker);
    return fullTemplate;
  }

  function createCollectionFolder(): void {
    const name = newCollectionName.trim();
    if (!name) {
      showNotice("error", "先給收藏夾起個名字");
      return;
    }
    if (state.collectionFolders.some(folder => folder.name === name) || libraryCollections.some(item => item.name === name)) {
      showNotice("info", "已經有同名收藏夾了");
      return;
    }
    const now = new Date().toISOString();
    const colors = GAME_COLLECTION_COLORS[state.collectionFolders.length % GAME_COLLECTION_COLORS.length];
    const folder: GameCollectionFolder = {
      id: `collection_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      name,
      description: "自訂收藏夾",
      colorA: colors[0],
      colorB: colors[1],
      gameIds: [],
      createdAt: now,
      updatedAt: now,
    };
    try {
      setState(saveGameCollectionFolders([folder, ...state.collectionFolders]));
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "收藏夾建立失敗");
      return;
    }
    setActiveCollectionId(folder.id);
    setNewCollectionName("");
    setNewCollectionOpen(false);
    showNotice("success", "收藏夾已建立");
  }

  function requestDeleteCollectionFolder(collection: GameLibraryCollection): void {
    setCollectionMenuId(null);
    if (libraryCollections.length <= 1) {
      setDeleteCollectionTarget(null);
      setCollectionDeleteBlockedOpen(true);
      return;
    }
    setDeleteCollectionTarget(collection);
  }

  function confirmDeleteCollectionFolder(): void {
    const target = deleteCollectionTarget;
    if (!target) return;
    const folderId = target.id;
    const latest = loadGameState();
    const deletingDefaultCollection = folderId === DEFAULT_GAME_COLLECTION_ID;
    const existing = deletingDefaultCollection
      ? null
      : latest.collectionFolders.find(folder => folder.id === folderId);
    if (!existing) {
      if (!deletingDefaultCollection) {
        setCollectionMenuId(null);
        setDeleteCollectionTarget(null);
        showNotice("error", "沒有找到這個分類");
        return;
      }
    }
    const gameIdsToRemove = new Set(deletingDefaultCollection
      ? latest.installedGames.map(item => item.remoteTemplateId)
      : existing?.gameIds ?? []);
    const removedGames = latest.installedGames.filter(item => gameIdsToRemove.has(item.remoteTemplateId));
    // 確認視窗開著時別處可能有變動：最後一個櫃子不刪，多出來的遊戲要再看過
    const folderCount = latest.collectionFolders.length
      + (latest.hiddenDefaultCollectionIds.includes(DEFAULT_GAME_COLLECTION_ID) ? 0 : 1);
    if (folderCount <= 1) {
      setState(latest);
      setDeleteCollectionTarget(null);
      setCollectionDeleteBlockedOpen(true);
      return;
    }
    const confirmed = new Set(target.games.map(item => item.localId));
    if (removedGames.some(item => !confirmed.has(item.localId))) {
      setState(latest);
      setDeleteCollectionTarget({ ...target, games: removedGames, count: removedGames.length });
      showNotice("info", "裡面的遊戲有變動，請再確認一次");
      return;
    }
    const removedLocalIds = new Set(removedGames.map(item => item.localId));
    const nextState = saveGameState({
      ...latest,
      installedGames: latest.installedGames.filter(item => !gameIdsToRemove.has(item.remoteTemplateId)),
      hiddenDefaultCollectionIds: deletingDefaultCollection
        ? [...new Set([...(latest.hiddenDefaultCollectionIds ?? []), DEFAULT_GAME_COLLECTION_ID])]
        : latest.hiddenDefaultCollectionIds,
      collectionFolders: latest.collectionFolders
        .filter(folder => folder.id !== folderId)
        .map(folder => ({
          ...folder,
          gameIds: folder.gameIds.filter(id => !gameIdsToRemove.has(id)),
          updatedAt: folder.gameIds.some(id => gameIdsToRemove.has(id)) ? new Date().toISOString() : folder.updatedAt,
        })),
      saves: latest.saves.filter(item => !removedLocalIds.has(item.localGameId)),
      gameEvents: latest.gameEvents.filter(item => !removedLocalIds.has(item.localGameId)),
    });
    setState(nextState);
    if (activeCollectionId === folderId) setActiveCollectionId("");
    removedGames.forEach(item => {
      void syncFavoriteCount(item.templateSnapshot, false);
    });
    setCollectionMenuId(null);
    setDeleteCollectionTarget(null);
    showNotice("info", removedGames.length > 0 ? "分類和其中遊戲已刪除" : "分類已刪除");
  }

  async function loadCommunityGames(showResult = false): Promise<void> {
    const seq = ++loadSeqRef.current;
    const installedBefore = state.installedGames.map(item => item.remoteTemplateId);
    setCommunityLoading(true);
    setCommunityError(null);
    try {
      const games = await fetchGameHallTemplates(account.id);
      if (seq !== loadSeqRef.current) return;
      let restored: { added: number; refreshed: number; full?: string } = { added: 0, refreshed: 0 };
      try {
        const cloudInstalled = await fetchInstalledGameHallTemplates();
        if (seq !== loadSeqRef.current) return;
        // 等回應的這段時間她移除掉的，不要又裝回來
        const installedNow = new Set(loadGameState().installedGames.map(item => item.remoteTemplateId));
        restored = syncCloudInstalledTemplates(cloudInstalled, new Set(installedBefore.filter(id => !installedNow.has(id))));
      } catch (err) {
        console.warn("[GameHub] Cloud installed games restore failed:", err);
      }
      if (seq !== loadSeqRef.current) return;
      setCommunityGames(games.map(game => ({
        ...game,
        likedByMe: game.likedByMe || state.likedGameIds.includes(game.id),
        favoritedByMe: game.favoritedByMe || installedTemplateIds.has(game.id),
      })));
      if (restored.full) {
        showNotice("error", restored.full);
      } else if (restored.added > 0 && !showResult) {
        showNotice("success", `已恢復 ${restored.added} 個雲端小櫃遊戲`);
      } else if (showResult) {
        const suffix = restored.added > 0 ? `，恢復 ${restored.added} 個小櫃遊戲` : "";
        showNotice("success", games.length > 0 ? `同步 ${games.length} 個共享遊戲${suffix}` : "共享大廳暫時為空");
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const message = err instanceof Error ? err.message : "共享大廳暫時不可用";
      setCommunityError(message);
      if (showResult) showNotice("error", message);
    } finally {
      if (seq === loadSeqRef.current) setCommunityLoading(false);
    }
  }

  async function syncFavoriteCount(template: GameTemplate, favorited: boolean): Promise<void> {
    if (template.source !== "community") return;
    const previousCount = template.favoriteCount;
    const nextCount = Math.max(0, previousCount + (favorited ? 1 : -1));
    patchTemplateLocal(template.id, { favoriteCount: nextCount });
    try {
      const result = await setGameFavorite({ gameId: template.id, userId: account.id, favorited });
      patchTemplateLocal(template.id, { favoriteCount: result.favoriteCount });
    } catch (err) {
      patchTemplateLocal(template.id, { favoriteCount: previousCount });
      console.warn("[GameHub] Favorite state update failed:", err);
      showNotice("error", `收藏數沒有同步到大廳：${err instanceof Error ? err.message : "請稍後再試"}`);
    }
  }

  function installTemplate(template: GameTemplate, options: { countFavorite: boolean }): GameInstalledItem | null {
    const existing = state.installedGames.find(item => item.remoteTemplateId === template.id);
    if (existing) {
      return existing;
    }
    if (!isFullGameTemplate(template)) {
      showNotice("error", "遊戲包還沒有載入完成，請稍後再試");
      return null;
    }
    const result = installGameTemplate(template);
    setState(result.state);
    if (!result.ok || !result.installedGame) {
      showNotice(result.error === "已經安裝過這個遊戲。" ? "info" : "error", result.error || "安裝失敗");
      return result.installedGame ?? null;
    }
    if (options.countFavorite) void syncFavoriteCount(template, true);
    return result.installedGame;
  }

  function openCollectionPicker(template: GameTemplate): void {
    setCollectionPickerTemplate(template);
  }

  function closeCollectionPicker(): void {
    setCollectionPickerTemplate(null);
  }

  async function addTemplateToLibrary(template: GameTemplate, collectionId: string): Promise<void> {
    let fullTemplate = template;
    try {
      fullTemplate = await ensureFullGameTemplate(template);
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "遊戲詳情載入失敗");
      return;
    }
    const wasInstalled = state.installedGames.some(item => item.remoteTemplateId === template.id);
    const installed = installTemplate(fullTemplate, { countFavorite: !wasInstalled });
    if (!installed) return;

    const collection = libraryCollections.find(item => item.id === collectionId);
    if (!collection) {
      showNotice("error", "沒有找到這個分類");
      return;
    }

    if (collectionId !== DEFAULT_GAME_COLLECTION_ID) {
      const latest = loadGameState();
      const nextFolders = latest.collectionFolders.map(folder => {
        if (folder.id !== collectionId) return folder;
        if (folder.gameIds.includes(fullTemplate.id)) return folder;
        return {
          ...folder,
          gameIds: [fullTemplate.id, ...folder.gameIds],
          updatedAt: new Date().toISOString(),
        };
      });
      setState(saveGameCollectionFolders(nextFolders));
    }

    setActiveCollectionId(collectionId);
    closeCollectionPicker();
    showNotice("success", `已加入${collection.name}`);
  }

  function toggleTemplateLibrary(template: GameTemplate): void {
    const existing = state.installedGames.find(item => item.remoteTemplateId === template.id);
    if (!existing) {
      openCollectionPicker(template);
      return;
    }
    const recordCount = state.gameEvents.filter(item => item.localGameId === existing.localId).length;
    setConfirmTask({
      title: "從收藏櫃移除？",
      message: `「${template.title}」的遊戲存檔${recordCount > 0 ? `和 ${recordCount} 則遊玩記錄` : ""}會一起刪除，無法復原。`,
      confirmLabel: "移除",
      run: () => removeTemplateFromLibrary(template, existing.localId),
    });
  }

  function removeTemplateFromLibrary(template: GameTemplate, localId: string): void {
    sessionsRef.current.filter(session => session.game.localId === localId).forEach(session => dropSession(session.key));
    const result = deleteInstalledGame(localId);
    setState(result.state);
    if (!result.ok) {
      showNotice("error", result.error || "移除失敗");
      return;
    }
    void syncFavoriteCount(template, false);
    showNotice("info", "已從收藏櫃移除");
  }

  function deleteGameRecord(entry: GameProjectionEntry): void {
    const result = deleteGameProjectionEvent(entry.id, entry);
    setState(result.state);
    setRecordMenuId(null);
    if (!result.ok) {
      showNotice("error", result.error || "刪除失敗");
      return;
    }
    showNotice("info", "已刪除該條遊玩記錄");
  }

  async function handleTemplatePrimaryAction(template: GameTemplate): Promise<void> {
    const existing = state.installedGames.find(item => item.remoteTemplateId === template.id);
    if (existing) {
      openRuntime(existing);
      return;
    }
    try {
      openCollectionPicker(await ensureFullGameTemplate(template));
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "遊戲詳情載入失敗");
    }
  }

  function openRuntime(installed: GameInstalledItem): void {
    // 內建遊戲用這一版的內容跑，早就加入收藏櫃的人才拿得到修正；存檔裡的快照不改
    const builtin = getGameBuiltinTemplate(installed.remoteTemplateId);
    const item = builtin
      ? { ...installed, templateSnapshot: { ...installed.templateSnapshot, gameHtml: builtin.gameHtml } }
      : installed;
    // 上次離開時還在寫的那一局還留著：回到同一局，不重開、不重送
    const kept = sessionsRef.current.find(session => session.game.localId === item.localId);
    if (kept && kept.game.templateSnapshot.gameHtml === item.templateSnapshot.gameHtml && kept.game.templateSnapshot.pickerHtml === item.templateSnapshot.pickerHtml) {
      reopenSession(kept.key);
      setSelectedTemplate(null);
      return;
    }
    if (kept) dropSession(kept.key);
    const abilities = workshopGameAbilities(item.templateSnapshot);
    const askFirst = item.templateSnapshot.allowExternalControl
      || needsWorkshopPermission(item.templateSnapshot, item.grantedAbilities);
    const nextStage = askFirst
      ? "permission"
      : item.templateSnapshot.roleSlots.length > 0 ? "picker" : "game";
    const key = `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    updateSessions(list => [...list, {
      key,
      game: item,
      stage: nextStage,
      advancedAllowed: false,
      granted: askFirst ? [] : abilities,
      assignments: item.roleAssignments,
      titleBar: DEFAULT_RUNTIME_TITLE_BAR,
      desk: createGameCallDesk(() => handleDeskChange(key)),
      held: false,
      settledAt: 0,
      returnStep: null,
      leftRoom: false,
      summarizeOnReturn: new Map(),
    }]);
    activateSession(key);
    if (nextStage === "game") countPlay(key);
    setSelectedTemplate(null);
  }

  // 工坊預覽等場景：帶 autoOpenLocalId 開啟時，掛載後直接進入該遊戲執行時
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (!autoOpenLocalId || autoOpenedRef.current) return;
    const item = loadGameState().installedGames.find(installed => installed.localId === autoOpenLocalId);
    if (!item) return;
    autoOpenedRef.current = true;
    setMainView("studio");
    setStudioMode("drafts");
    openRuntime(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenLocalId]);

  function updateSessions(change: (list: RuntimeSession[]) => RuntimeSession[]): void {
    sessionsRef.current = change(sessionsRef.current);
    setSessions(sessionsRef.current);
    setWriting(sessionsRef.current.some(session => session.desk.isWriting()));
  }

  function patchSession(key: string, patch: Partial<RuntimeSession>): void {
    updateSessions(list => list.map(session => session.key === key ? { ...session, ...patch } : session));
  }

  function countPlay(key: string): void {
    const session = sessionsRef.current.find(item => item.key === key);
    if (!session || session.counted || isPreviewGame(session.game.localId)) return;
    patchSession(key, { counted: true });
    setState(markGamePlayed(session.game.localId));
  }

  function activateSession(key: string | null): void {
    activeKeyRef.current = key;
    setActiveKey(key);
  }

  function dropSession(key: string): void {
    sessionsRef.current.find(session => session.key === key)?.desk.close();
    if (activeKeyRef.current === key) {
      leaveRoom();
      activateSession(null);
    }
    updateSessions(list => list.filter(session => session.key !== key));
  }

  /** 送出去了、寫完了、失敗了：更新「還在寫」，藏著的記下寫完的時間 */
  function handleDeskChange(key: string): void {
    updateSessions(list => list.map(session => session.key === key && session.held && !session.desk.isWriting()
      ? { ...session, settledAt: Date.now() }
      : session));
  }

  /** 離開這一局。模型呼叫已經送出去的先藏著收完；沒有在等的照舊直接收掉。回傳有沒有留著。 */
  function leaveRuntime(): boolean {
    const session = sessionsRef.current.find(item => item.key === activeKeyRef.current);
    if (!session) return false;
    if (session.held) {
      // 回來了但還沒按繼續又離開：照樣留著
      activateSession(null);
      return true;
    }
    const hadRoom = Boolean(gameRoomRef.current && !gameRoomRef.current.isClosed);
    if (!session.desk.leave()) {
      dropSession(session.key);
      return false;
    }
    leaveRoom();
    activateSession(null);
    patchSession(session.key, { held: true, leftRoom: hadRoom, returnStep: null, settledAt: 0 });
    return true;
  }

  function closeRuntime(): void {
    const leaving = activeKeyRef.current;
    leaveRuntime();
    if (sessionsRef.current.some(session => session.key === leaving && session.desk.isWriting())) showNotice("info", "這次還在寫，寫好會留著，回來就看得到");
  }

  function reopenSession(key: string): void {
    activateSession(key);
    // 工坊遊戲允許過就記住了，回來直接接著玩
    if (sessionsRef.current.some(session => session.key === key && session.held && session.granted.length > 0)) continueHeldSession(key);
    else patchSession(key, { returnStep: "permission" });
  }

  /** 回來了：計時、動畫接著走，停著的呼叫這時才送 */
  function wakeSession(key: string): void {
    const session = sessionsRef.current.find(item => item.key === key);
    if (!session) return;
    session.summarizeOnReturn.forEach((name, characterId) => {
      maybeRunSummarization(characterId, name).catch(err => console.warn("[GameHub] Summarization check failed:", err));
    });
    patchSession(key, { held: false, returnStep: null, leftRoom: false, summarizeOnReturn: new Map() });
    session.desk.comeBack();
    if (session.leftRoom) postGameEvent("room.closed", { reason: "connection_lost" });
  }

  function continueHeldSession(key: string): void {
    const session = sessionsRef.current.find(item => item.key === key);
    if (!session) return;
    if (session.desk.failures().length > 0) patchSession(key, { returnStep: "failed" });
    else wakeSession(key);
  }

  function confirmAdvancedPermission(): void {
    const session = sessionsRef.current.find(item => item.key === activeKeyRef.current);
    if (!session) return;
    if (session.held) {
      continueHeldSession(session.key);
      return;
    }
    if (session.stage !== "permission") return;
    const nextStage = session.game.templateSnapshot.roleSlots.length > 0 ? "picker" : "game";
    const template = session.game.templateSnapshot;
    const granted = workshopGameAbilities(template);
    patchSession(session.key, { advancedAllowed: template.allowExternalControl, granted, stage: nextStage });
    if (granted.length > 0) setState(grantGameAbilities(session.game.localId, granted));
    if (nextStage === "game") countPlay(session.key);
  }

  function answerFailedCall(retry: boolean): void {
    const session = sessionsRef.current.find(item => item.key === activeKeyRef.current);
    if (!session) return;
    wakeSession(session.key);
    if (retry) session.desk.retryFailed();
    else session.desk.acceptFailed();
  }

  // 整個 App 離開跟按返回一樣算離開；回到 App 時直接回到那一局
  const reopenKeyRef = useRef<string | null>(null);
  const visibleRef = useRef(visible);
  useEffect(() => {
    if (visibleRef.current === visible) return;
    visibleRef.current = visible;
    if (!visible) {
      const key = activeKeyRef.current;
      reopenKeyRef.current = leaveRuntime() ? key : null;
      return;
    }
    const key = reopenKeyRef.current;
    reopenKeyRef.current = null;
    if (key && sessionsRef.current.some(session => session.key === key)) reopenSession(key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const anyHeld = sessions.some(session => session.held);
  const runtimeBusy = writing || anyHeld;
  useEffect(() => { onBusyChange?.(runtimeBusy); }, [onBusyChange, runtimeBusy]);
  // 這時不自動重新整理；逾時的、留太久的收掉
  useEffect(() => {
    if (!runtimeBusy) return undefined;
    const finish = beginGenerationRun("game:runtime");
    const timer = window.setInterval(() => {
      sessionsRef.current.forEach(session => session.desk.expire());
      heldGamesToDrop(
        sessionsRef.current
          .filter(session => session.held && session.key !== activeKeyRef.current)
          .map(session => ({ key: session.key, writing: session.desk.isWriting(), settledAt: session.settledAt })),
        Date.now(),
      ).forEach(dropSession);
    }, 15_000);
    return () => {
      finish();
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtimeBusy]);
  // 藏著的遊戲在別的地方被刪掉
  useEffect(() => {
    sessionsRef.current
      .filter(session => session.held && !isPreviewGame(session.game.localId) && !state.installedGames.some(item => item.localId === session.game.localId))
      .forEach(session => dropSession(session.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.installedGames]);

  function updateDraft<K extends keyof GameTemplateDraft>(key: K, value: GameTemplateDraft[K]): void {
    setDraft(current => ({ ...current, [key]: value }));
  }

  function toggleDraftTag(tag: string): void {
    if (!GAME_ALLOWED_TAGS.includes(tag)) return;
    setDraft(current => {
      const selected = new Set(parseAllowedGameTags(current.tagsText));
      if (selected.has(tag)) {
        selected.delete(tag);
      } else {
        selected.add(tag);
      }
      return {
        ...current,
        tagsText: GAME_ALLOWED_TAGS.filter(item => selected.has(item)).join(" "),
      };
    });
  }

  function resetDraft(): void {
    editorRef.current += 1;
    anonymousTouchedRef.current = false;
    selectDraft(null);
    setEditingImportedFrom(null);
    setEditingTemplateId(null);
    setAdvancedStudioOpen(false);
    setKeepRoleSlots(false);
    setPublishAnonymously(false);
    setDraft(createDefaultGameDraft());
  }

  function openCreatorPage(): void {
    resetDraft();
    setCreatorGuideOpen(false);
    setCreatorPageOpen(true);
    setMainView("studio");
  }

  // 打開編輯頁時的內容；離開時跟它不一樣，就是改了還沒存
  const creatorBaseRef = useRef<GameTemplateDraft | null>(null);
  useEffect(() => {
    creatorBaseRef.current = creatorPageOpen ? draft : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只記打開那一刻的內容
  }, [creatorPageOpen]);

  function leaveCreatorPage(): void {
    if (creatorBaseRef.current && JSON.stringify(creatorBaseRef.current) !== JSON.stringify(draft)) {
      setConfirmTask({
        title: "還沒存草稿，要離開嗎？",
        message: "這次改的內容會不見。想留著就先按「取消」，再按「存草稿」。",
        confirmLabel: "不存，離開",
        run: closeCreatorPage,
      });
      return;
    }
    closeCreatorPage();
  }

  function closeCreatorPage(): void {
    setCreatorPageOpen(false);
    setCreatorGuideOpen(false);
    resetDraft();
  }

  function saveDraft(): void {
    const now = new Date().toISOString();
    const id = draftIdRef.current || createDraftId();
    const title = draft.title.trim() || "未命名遊戲";
    const tags = parseAllowedGameTags(draft.tagsText);
    const normalizedDraft = { ...draft, title: draft.title.trim() ? draft.title : title, tagsText: (tags.length > 0 ? tags : ["互動"]).join(" ") };
    const existing = draftsRef.current.find(item => item.id === id);
    // 編輯已釋出遊戲時存草稿：寫入關聯，草稿標籤顯示「已釋出」，之後釋出即同步更新原條目
    const publishedTemplateId = editingTemplateId || existing?.publishedTemplateId;
    const saved = commitDrafts([
      {
        id,
        title,
        draft: normalizedDraft,
        publishedTemplateId,
        // 關聯草稿存了新內容但還沒提交更新：卡片在「已釋出」旁提示有未釋出改動
        hasUnpublishedChanges: publishedTemplateId ? true : undefined,
        // 來源標記跟著草稿走：改了內容再存也洗不掉，否則禁釋出形同虛設
        importedFrom: editingImportedFrom || existing?.importedFrom,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      },
      ...draftsRef.current.filter(item => item.id !== id),
    ]);
    if (!saved) return;
    setDraft(normalizedDraft);
    creatorBaseRef.current = normalizedDraft;
    lastSavedRef.current = { editor: editorRef.current, id };
    // 之後再存、試玩、發布都沿用同一份；從「修改已釋出」進來的也轉入草稿編輯
    selectDraft(id);
    setEditingTemplateId(null);
    showNotice("success", "草稿已儲存");
  }

  function editDraft(item: GameHallDraft): void {
    setStudioMenuId(null);
    editorRef.current += 1;
    anonymousTouchedRef.current = false;
    selectDraft(item.id);
    setEditingImportedFrom(item.importedFrom || null);
    setEditingTemplateId(null);
    setDraft(item.draft);
    setKeepRoleSlots(hasRoleSlotsText(item.draft.roleSlotsText));
    setAdvancedStudioOpen(hasRoleSlotsText(item.draft.roleSlotsText));
    const original = communityGames.find(game => game.id === item.publishedTemplateId);
    setPublishAnonymously(Boolean(original && isAnonymousWork(original)));
    setCreatorPageOpen(true);
    setMainView("studio");
  }

  function deleteDraft(id: string): void {
    setStudioMenuId(null);
    if (!commitDrafts(draftsRef.current.filter(item => item.id !== id))) return;
    if (draftIdRef.current === id) selectDraft(null);
    showNotice("info", "草稿已刪除");
  }

  // 匯出草稿為 JSON 檔案（blob 下載，不觸發頁面重新整理），可發給別人從草稿箱「從檔案匯入」
  // 已釋出遊戲直接匯出為草稿檔案（拉全量模板轉換，不經過建立表單）
  async function exportPublishedGameFile(template: GameTemplate): Promise<void> {
    try {
      const fullTemplate = await ensureFullGameTemplate(template);
      const payload = {
        type: "ai-phone-game-draft",
        version: 1,
        title: fullTemplate.title,
        draft: draftFromTemplate(fullTemplate),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      await downloadFile(blob, `${fullTemplate.title.trim() || "遊戲草稿"}.json`);
      showNotice("success", "已匯出為草稿檔案");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "匯出失敗");
    }
  }

  async function exportDraftFile(item: GameHallDraft): Promise<void> {
    try {
      // 帶上來源標記：集市來的作品匯出再匯入依然禁釋出，不能靠轉一手洗掉出處
      const payload = { type: "ai-phone-game-draft", version: 1, title: item.title, draft: item.draft, importedFrom: item.importedFrom };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      await downloadFile(blob, `${item.title.trim() || "遊戲草稿"}.json`);
      showNotice("success", "草稿已匯出為檔案");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "匯出失敗");
    }
  }

  // 匯入草稿 JSON：整張建立表單自動填好（與「上傳 HTML」共用一個入口，按副檔名分流）
  async function importDraftIntoForm(file: File): Promise<void> {
    const editor = editorRef.current;
    try {
      const payload = JSON.parse(await file.text()) as { type?: string; draft?: Record<string, unknown>; title?: string; importedFrom?: unknown };
      if (editor !== editorRef.current) return;
      if (payload?.type !== "ai-phone-game-draft" || !payload.draft || typeof payload.draft !== "object" || Array.isArray(payload.draft)) {
        throw new Error("不是有效的遊戲草稿檔案（需要從草稿箱「匯出檔案」生成）");
      }
      const importedFrom = typeof payload.importedFrom === "string" && payload.importedFrom.trim()
        ? payload.importedFrom.trim().slice(0, 400)
        : null;
      // 只吸收與預設草稿同名同類型的欄位，忽略其餘內容
      const base = createDefaultGameDraft();
      const incoming = payload.draft;
      const importedDraft = { ...base } as Record<string, unknown>;
      let accepted = 0;
      for (const key of Object.keys(base)) {
        const value = incoming[key];
        if (typeof value !== typeof (base as Record<string, unknown>)[key]) continue;
        importedDraft[key] = value;
        accepted += 1;
      }
      if (accepted === 0) throw new Error("這個草稿檔案裡沒有可匯入的內容");
      const nextDraft = importedDraft as GameTemplateDraft;
      editorRef.current += 1;
      selectDraft(null);
      setEditingImportedFrom(importedFrom);
      setEditingTemplateId(null);
      setDraft(nextDraft);
      setKeepRoleSlots(hasRoleSlotsText(nextDraft.roleSlotsText));
      setAdvancedStudioOpen(hasRoleSlotsText(nextDraft.roleSlotsText));
      const title = (typeof payload.title === "string" && payload.title.trim()) || nextDraft.title.trim() || "匯入的遊戲";
      showNotice("success", importedFrom
        ? `已匯入草稿「${title}」，這是集市來的作品，可本機試玩但不能發布到大廳`
        : `已匯入草稿「${title}」，檢查後可存草稿或發布`);
    } catch (err) {
      if (editor !== editorRef.current) return;
      showNotice("error", err instanceof Error ? err.message : "匯入失敗");
    }
  }

  async function editPublished(template: GameTemplate): Promise<void> {
    const editor = ++editorRef.current;
    let fullTemplate = template;
    try {
      fullTemplate = await ensureFullGameTemplate(template);
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "遊戲詳情載入失敗");
      return;
    }
    if (editor !== editorRef.current) return;
    setStudioMenuId(null);
    anonymousTouchedRef.current = false;
    setEditingTemplateId(fullTemplate.id);
    selectDraft(null);
    setEditingImportedFrom(null);
    setDraft(draftFromTemplate(fullTemplate));
    setKeepRoleSlots(fullTemplate.roleSlots.length > 0);
    setAdvancedStudioOpen(fullTemplate.roleSlots.length > 0);
    setPublishAnonymously(isAnonymousWork(fullTemplate));
    setCreatorPageOpen(true);
    setMainView("studio");
  }

  async function copyCreatorGuide(): Promise<void> {
    try {
      await navigator.clipboard.writeText(GAME_CREATOR_GUIDE_MD);
      showNotice("success", "製作說明已複製");
    } catch {
      showNotice("error", "複製失敗，請手動選擇文字複製");
    }
  }

  async function uploadGameHtmlFile(file: File | null): Promise<void> {
    if (!file) return;
    if (/\.json$/i.test(file.name) || file.type === "application/json") {
      await importDraftIntoForm(file);
      return;
    }
    const isHtmlFile = /\.(html?|xhtml)$/i.test(file.name) || file.type === "text/html";
    if (!isHtmlFile) {
      showNotice("error", "請選擇 HTML 或草稿 JSON 檔案");
      return;
    }
    const editor = editorRef.current;
    try {
      const text = await file.text();
      if (editor !== editorRef.current) return;
      const html = text.replace(/^\uFEFF/, "");
      if (!html.trim()) {
        showNotice("error", "HTML 檔案為空");
        return;
      }
      updateDraft("gameHtml", html);
      showNotice("success", `已匯入 ${file.name}`);
    } catch {
      if (editor !== editorRef.current) return;
      showNotice("error", "讀取 HTML 檔案失敗");
    }
  }

  async function uploadCoverFile(file: File | null): Promise<void> {
    if (!file) return;
    const editor = editorRef.current;
    try {
      const image = await compressImageFile(file, { width: 704, height: 640, quality: 0.84 });
      if (editor !== editorRef.current) return;
      updateDraft("coverImage", image);
      showNotice("success", "封面已載入");
    } catch (err) {
      if (editor !== editorRef.current) return;
      showNotice("error", err instanceof Error ? err.message : "封面讀取失敗");
    }
  }

  function confirmDeleteCoverImage(): void {
    updateDraft("coverImage", "");
    setCoverDeleteConfirmOpen(false);
    showNotice("success", "封面已刪除");
  }

  function openProfileEditor(): void {
    setProfileDraftName(state.displayName);
    setProfileDraftAvatar(state.avatarUrl);
    setProfileEditorOpen(true);
  }

  function closeProfileEditor(): void {
    setProfileEditorOpen(false);
  }

  async function uploadProfileEditorAvatar(file: File | null): Promise<void> {
    if (!file) return;
    try {
      const image = await compressImageFile(file, { width: 256, height: 256, quality: 0.84, fit: "contain" });
      setProfileDraftAvatar(image);
      showNotice("success", "頭像已載入");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "頭像讀取失敗");
    }
  }

  async function saveProfileEditor(): Promise<void> {
    if (profileSaving) return;
    setProfileSaving(true);
    const displayName = profileDraftName.trim() || "本機玩家";
    try {
      const avatarUrl = await uploadInlineAsset(profileDraftAvatar, "avatar", `${account.id}-avatar.webp`);
      const next = saveGameHallProfile({ displayName, avatarUrl });
      setState(next);
      setProfileDraftAvatar(avatarUrl);
      setDraft(current => ({ ...current, authorName: next.displayName }));
      setProfileEditorOpen(false);
      showNotice("success", "資料已儲存");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "頭像儲存失敗");
    } finally {
      setProfileSaving(false);
    }
  }

  async function uploadInlineAsset(value: string, kind: "cover" | "avatar", filename: string): Promise<string> {
    if (!isInlineImage(value)) return value;
    const blob = await blobFromDataUrl(value);
    const result = await uploadGameHallAsset({ file: blob, filename, kind });
    return result.url;
  }

  async function prepareTemplateForPublish(template: GameTemplate): Promise<GameTemplate> {
    const coverImage = await uploadInlineAsset(template.coverImage, "cover", `${template.id}-cover.webp`);
    const authorAvatar = await uploadInlineAsset(template.authorAvatar, "avatar", `${account.id}-avatar.webp`);
    if (authorAvatar && authorAvatar !== state.avatarUrl) {
      setState(saveGameHallProfile({ displayName: state.displayName, avatarUrl: authorAvatar }));
    }
    return { ...template, coverImage, authorAvatar };
  }

  async function resolveProfileAvatarForCloud(): Promise<string> {
    const latest = loadGameState();
    const avatarUrl = latest.avatarUrl || state.avatarUrl;
    if (!isInlineImage(avatarUrl)) return avatarUrl;
    const uploadedAvatarUrl = await uploadInlineAsset(avatarUrl, "avatar", `${account.id}-avatar.webp`);
    const next = saveGameHallProfile({
      displayName: latest.displayName || state.displayName,
      avatarUrl: uploadedAvatarUrl,
    });
    setState(next);
    return uploadedAvatarUrl;
  }

  function isPreviewGame(localId: string): boolean {
    return localId.startsWith(GAME_PREVIEW_LOCAL_ID_PREFIX);
  }

  function localTestDraft(): void {
    try {
      const now = new Date().toISOString();
      const template = {
        ...createTemplateFromDraft(draft, state, editingTemplate),
        source: "local" as const,
        updatedAt: now,
        ...(draftIdRef.current?.startsWith(WORKSHOP_DRAFT_ID_PREFIX) ? { workshopGame: true } : {}),
      };
      // 穩定 key：優先用草稿 id；若是未儲存的新草稿，先存草稿再測，保證重複測試冪等
      let draftId = draftIdRef.current;
      if (!draftId) {
        draftId = createDraftId();
        const title = draft.title.trim() || "未命名遊戲";
        const linked = editingTemplateId || undefined;
        if (!commitDrafts([{ id: draftId, title, draft, publishedTemplateId: linked, hasUnpublishedChanges: linked ? true : undefined, importedFrom: editingImportedFrom || undefined, createdAt: now, updatedAt: now }, ...draftsRef.current])) return;
        selectDraft(draftId);
        creatorBaseRef.current = draft;
      }
      const result = upsertLocalTestGame(draftId, template);
      if (!result.ok || !result.installedGame) {
        showNotice("error", result.error || "目前草稿無法測試");
        return;
      }
      setState(result.state);
      openRuntime(result.installedGame);
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "目前草稿無法測試");
    }
  }

  async function publishDraft(): Promise<void> {
    // 集市匯入的是別人的作品：本機隨便玩，但不能借道這裡發到共享大廳
    if (editingImportedFrom) {
      showNotice("error", "這是從資源集市匯入的作品，只能本機試玩，不能發布到共享大廳");
      return;
    }
    if (publishingRef.current) return;
    publishingRef.current = true;
    setPublishing(true);
    const editor = editorRef.current;
    const startDraftId = draftIdRef.current;
    const startStored = draftsRef.current.find(item => item.id === startDraftId);
    const sentDraft = draft;
    try {
      // 關聯釋出：修改已釋出模式用該模板；否則草稿帶關聯時解析出已釋出條目 → 同步更新同一條目
      let existingPublished = editingTemplate;
      const linkedId = existingPublished ? undefined : editingTemplateId || startStored?.publishedTemplateId;
      if (linkedId) {
        try {
          const known = publishedGames.find(item => item.id === linkedId);
          existingPublished = known ? await ensureFullGameTemplate(known) : await fetchGameHallTemplate(linkedId);
        } catch (err) {
          // 原作確定被刪掉了：解除關聯，讓她看過匿名開關再決定要不要發成新的
          if (err instanceof Error && err.message === "沒有找到遊戲。") {
            if (editor === editorRef.current) setEditingTemplateId(null);
            commitDrafts(draftsRef.current.map(item => item.publishedTemplateId === linkedId
              ? { ...item, publishedTemplateId: undefined, hasUnpublishedChanges: undefined }
              : item));
            throw new Error("原本發布的作品已經不在了，這次沒有送出。再按一次會發布成新的作品。");
          }
          // 讀不到就停：改送新增會多出一份，也認不出原作是不是匿名
          throw new Error(`讀不到原本發布的作品，這次沒有送出，請稍後再試一次。${err instanceof Error ? `（${err.message}）` : ""}`);
        }
      }
      const template = await prepareTemplateForPublish(createTemplateFromDraft(sentDraft, state, existingPublished, {
        // 原作是匿名的就維持匿名，除非她這次自己動過開關
        anonymous: publishAnonymously || Boolean(!anonymousTouchedRef.current && existingPublished && isAnonymousWork(existingPublished)),
        authorId: account.id,
        authorName: state.displayName,
        authorAvatar: state.avatarUrl,
      }));
      const published = existingPublished
        ? await updateGameTemplate(template)
        : await publishGameTemplate(template);
      setCommunityGames(current => mergeTemplate(current, published));
      const sameEditor = editor === editorRef.current;
      const draftId = startDraftId ?? (lastSavedRef.current?.editor === editor ? lastSavedRef.current.id : null);
      // 釋出後保留草稿並寫入關聯：草稿標籤變「已釋出」，下次釋出即同步更新，不產生新條目
      if (draftId) {
        const now = new Date().toISOString();
        commitDrafts(draftsRef.current.map(item => {
          if (item.id !== draftId) return item;
          // 送出後她又存過的內容留著，只補上關聯
          const resaved = item.draft !== startStored?.draft && JSON.stringify(item.draft) !== JSON.stringify(sentDraft);
          return resaved
            ? { ...item, publishedTemplateId: published.id, hasUnpublishedChanges: true }
            : { ...item, title: sentDraft.title.trim() || item.title, draft: sentDraft, publishedTemplateId: published.id, hasUnpublishedChanges: undefined, updatedAt: now };
        }));
      }
      const done = existingPublished ? "遊戲已同步修改" : "遊戲已發布到共享大廳";
      // 已經離開原本那一份：不動目前的畫面
      if (!sameEditor) {
        showNotice("success", done);
        return;
      }
      if (JSON.stringify(draftRef.current) !== JSON.stringify(sentDraft)) {
        if (!draftId) setEditingTemplateId(published.id);
        showNotice("info", `${done}；送出後改的內容還沒送出去`);
        return;
      }
      editorRef.current += 1;
      selectDraft(null);
      setEditingTemplateId(null);
      setStudioMode("published");
      setCreatorPageOpen(false);
      setCreatorGuideOpen(false);
      setMainView("studio");
      showNotice("success", done);
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "發布失敗");
    } finally {
      publishingRef.current = false;
      setPublishing(false);
    }
  }

  async function deletePublished(template: GameTemplate): Promise<void> {
    try {
      await deleteGameTemplate({ id: template.id, authorId: template.authorId });
      setCommunityGames(current => current.filter(item => item.id !== template.id));
      // 清掉指向該條目的草稿關聯：標籤回到「未釋出」，之後釋出會作為新條目
      if (draftsRef.current.some(item => item.publishedTemplateId === template.id)) {
        commitDrafts(draftsRef.current.map(item => item.publishedTemplateId === template.id
          ? { ...item, publishedTemplateId: undefined, hasUnpublishedChanges: undefined }
          : item));
      }
      showNotice("success", "已從共享大廳刪除");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "刪除失敗");
    }
  }

  function patchTemplateLocal(templateId: string, patch: Partial<GameTemplate>): void {
    setCommunityGames(current => current.map(item => item.id === templateId ? { ...item, ...patch } : item));
    setSelectedTemplate(current => current?.id === templateId ? { ...current, ...patch } : current);
  }

  async function toggleLike(template: GameTemplate): Promise<void> {
    if (template.source !== "community") {
      showNotice("info", "內建遊戲暫不支援按讚");
      return;
    }
    const wasLiked = Boolean(template.likedByMe || state.likedGameIds.includes(template.id));
    const nextLiked = !wasLiked;
    const nextCount = Math.max(0, template.likeCount + (nextLiked ? 1 : -1));
    // 別款的讚可能同時在送：每次都拿最新清單，只動這一款
    const markLiked = (liked: boolean) => {
      const others = loadGameState().likedGameIds.filter(id => id !== template.id);
      setState(saveLikedGameIds(liked ? [...others, template.id] : others));
    };
    markLiked(nextLiked);
    patchTemplateLocal(template.id, { likedByMe: nextLiked, likeCount: nextCount });
    try {
      const result = await toggleGameLike({ gameId: template.id, userId: account.id });
      patchTemplateLocal(template.id, { likedByMe: result.liked, likeCount: result.likeCount });
      markLiked(result.liked);
    } catch (err) {
      markLiked(wasLiked);
      patchTemplateLocal(template.id, { likedByMe: wasLiked, likeCount: template.likeCount });
      showNotice("error", err instanceof Error ? err.message : "按讚失敗");
    }
  }

  async function ensureCommentsLoaded(template: GameTemplate): Promise<void> {
    if (!GAME_HALL_COMMENTS_ENABLED) return;
    if (template.source !== "community" || commentsByGame[template.id]) return;
    setCommentsLoadingId(template.id);
    try {
      const comments = await fetchGameComments(template.id);
      setCommentsByGame(current => ({ ...current, [template.id]: comments }));
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "評論載入失敗");
    } finally {
      setCommentsLoadingId(null);
    }
  }

  function openTemplateDetails(template: GameTemplate): void {
    setSelectedTemplate(template);
    setExpandedCommentsGameId(GAME_HALL_COMMENTS_ENABLED && template.source === "community" ? template.id : null);
    if (GAME_HALL_COMMENTS_ENABLED && template.source === "community") void ensureCommentsLoaded(template);
    if (template.source === "community" && !isFullGameTemplate(template)) {
      void ensureFullGameTemplate(template).catch(err => {
        showNotice("error", err instanceof Error ? err.message : "遊戲詳情載入失敗");
      });
    }
  }

  function closeTemplateDetails(): void {
    const templateId = selectedTemplate?.id;
    setSelectedTemplate(null);
    setExpandedCommentsGameId(null);
    if (templateId) {
      setCommentReplyTargets(current => {
        if (!current[templateId]) return current;
        const next = { ...current };
        delete next[templateId];
        return next;
      });
    }
  }

  function toggleTemplateComments(template: GameTemplate): void {
    if (!GAME_HALL_COMMENTS_ENABLED) return;
    const nextOpen = expandedCommentsGameId !== template.id;
    setExpandedCommentsGameId(nextOpen ? template.id : null);
    if (nextOpen && template.source === "community") void ensureCommentsLoaded(template);
  }

  async function submitComment(template: GameTemplate): Promise<void> {
    if (!GAME_HALL_COMMENTS_ENABLED) return;
    const content = (commentDrafts[template.id] || "").trim();
    if (!content || submittingCommentIds[template.id]) return;
    const replyTarget = commentReplyTargets[template.id];
    setSubmittingCommentIds(current => ({ ...current, [template.id]: true }));
    try {
      const authorAvatar = await resolveProfileAvatarForCloud();
      const result = await postGameComment({
        gameId: template.id,
        parentId: replyTarget?.id,
        authorId: account.id,
        authorName: state.displayName || account.displayName || "匿名玩家",
        authorAvatar,
        content,
      });
      setCommentsByGame(current => ({
        ...current,
        [template.id]: [...(current[template.id] ?? []), result.comment],
      }));
      setCommentDrafts(current => ({ ...current, [template.id]: "" }));
      setCommentReplyTargets(current => {
        if (!current[template.id]) return current;
        const next = { ...current };
        delete next[template.id];
        return next;
      });
      setExpandedCommentsGameId(template.id);
      patchTemplateLocal(template.id, { commentCount: result.commentCount });
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "評論發布失敗");
    } finally {
      setSubmittingCommentIds(current => {
        const next = { ...current };
        delete next[template.id];
        return next;
      });
    }
  }

  function canDeleteGameComment(template: GameTemplate, comment: GameComment): boolean {
    return GAME_HALL_COMMENTS_ENABLED && template.source === "community" && (comment.authorId === account.id || template.authorId === account.id);
  }

  function requestDeleteGameComment(template: GameTemplate, comment: GameComment): void {
    if (!canDeleteGameComment(template, comment)) return;
    setCommentDeleteTarget({ template, comment });
  }

  function clearCommentPressTimer(): void {
    if (commentPressTimerRef.current) {
      clearTimeout(commentPressTimerRef.current);
      commentPressTimerRef.current = null;
    }
  }

  function handleCommentPointerDown(event: React.PointerEvent, template: GameTemplate, comment: GameComment): void {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    commentPressPosRef.current = { x: event.clientX, y: event.clientY };
    commentPressTriggeredRef.current = false;
    clearCommentPressTimer();
    commentPressTimerRef.current = setTimeout(() => {
      commentPressTriggeredRef.current = true;
      const point = commentPressPosRef.current ?? { x: event.clientX, y: event.clientY };
      const menuWidth = 168;
      const x = Math.min(Math.max(point.x, menuWidth / 2 + 12), window.innerWidth - menuWidth / 2 - 12);
      const y = Math.max(point.y - 16, 64);
      setCommentMenu({ template, comment, x, y });
      commentPressTimerRef.current = null;
    }, 480);
  }

  function handleCommentPointerMove(event: React.PointerEvent): void {
    const start = commentPressPosRef.current;
    if (!start) return;
    if (Math.abs(event.clientX - start.x) > 10 || Math.abs(event.clientY - start.y) > 10) {
      clearCommentPressTimer();
    }
  }

  function handleCommentPointerEnd(): void {
    commentPressPosRef.current = null;
    clearCommentPressTimer();
  }

  async function handleCopyGameComment(comment: GameComment): Promise<void> {
    setCommentMenu(null);
    try {
      await navigator.clipboard.writeText(comment.content);
      showNotice("success", "評論已複製");
    } catch {
      showNotice("error", "複製失敗");
    }
  }

  async function confirmDeleteGameComment(): Promise<void> {
    const target = commentDeleteTarget;
    if (!target || deletingCommentIds[target.comment.id]) return;
    setDeletingCommentIds(current => ({ ...current, [target.comment.id]: true }));
    try {
      const result = await deleteGameComment({ commentId: target.comment.id });
      const deletedIds = result.deletedIds.length > 0 ? result.deletedIds : [target.comment.id];
      const deletedSet = new Set(deletedIds);
      setCommentsByGame(current => ({
        ...current,
        [target.template.id]: (current[target.template.id] ?? []).filter(comment => !deletedSet.has(comment.id)),
      }));
      setCommentReplyTargets(current => {
        const replyTarget = current[target.template.id];
        if (!replyTarget || !deletedSet.has(replyTarget.id)) return current;
        const next = { ...current };
        delete next[target.template.id];
        return next;
      });
      patchTemplateLocal(target.template.id, { commentCount: result.commentCount });
      setCommentDeleteTarget(null);
      showNotice("success", deletedIds.length > 1 ? "評論和回覆已刪除" : "評論已刪除");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "評論刪除失敗");
    } finally {
      setDeletingCommentIds(current => {
        const next = { ...current };
        delete next[target.comment.id];
        return next;
      });
    }
  }

  /** 遊戲自己常用一句罐頭話頂上，看不出是模型沒回；這裡說一聲原因 */
  async function tellIfFailed<T>(call: Promise<T>): Promise<T> {
    try {
      return await call;
    } catch (err) {
      if (!isAcknowledgedGameFailure(err)) showNotice("error", `角色這次沒回應：${err instanceof Error ? err.message : "請稍後再試"}`);
      throw err;
    }
  }

  async function handleBridgeRequest(sessionKey: string, action: string, payload: unknown, rearm: () => void): Promise<unknown> {
    const findSession = () => sessionsRef.current.find(item => item.key === sessionKey);
    const { desk } = findSession() ?? {};
    // 她不在：只做存讀檔這類的，其他停到她回來（模型呼叫由 desk 自己停）
    if (desk?.isAway() && action !== "callLLM" && action !== "callGlobalLLM" && !gameActionAllowedWhileAway(action)) await desk.untilBack();
    const session = findSession();
    if (!session || !desk) throw new Error("遊戲未啟動。");
    const { game: runtimeGame, assignments: runtimeAssignments } = session;
    const template = runtimeGame.templateSnapshot;
    const characters = loadCharacters();
    const characterById = new Map(characters.map(character => [character.id, character]));
    const assignments = runtimeAssignments;
    const map = assignmentMap(assignments);
    const ensureAccess = (ability: GameAbility) => assertGameAbility(template, session, ability);
    const ensureChosen = (ids: string[]) => assertChosenCharacters(template, assignments.flatMap(item => item.characterIds), ids);

    if (action.startsWith("room.") || action.startsWith("cloud.")) {
      const namespace = `game:${template.id}`;

      if (action.startsWith("cloud.")) {
        const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
        const cloudAction = action.slice("cloud.".length);
        if (cloudAction === "report") {
          const reportId = String(record.id ?? "").trim();
          if (!reportId) throw new Error("cloud.report 缺少 id。");
          await submitContentReport({
            contentType: "online_doc",
            contentId: reportId,
            reason: String(record.reason ?? "").slice(0, 500),
          });
          return true;
        }
        if (!["put", "get", "list", "update", "delete", "takeRandom"].includes(cloudAction)) {
          throw new Error(`未知雲端動作：${action}`);
        }
        const response = await onlineCloudApi({
          action: cloudAction,
          namespace,
          collection: record.collection,
          id: record.id,
          data: record.data,
          sortKey: record.sortKey,
          limit: record.limit,
          mine: record.mine,
          orderBy: record.orderBy,
        });
        if (cloudAction === "list") return response.docs;
        if (cloudAction === "delete") return { deleted: response.deleted === true };
        return response.doc ?? null;
      }

      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      const publicRoomInfo = (connection: OnlineRoomConnection) => ({
        id: connection.info.id,
        code: connection.info.code,
        title: connection.info.title,
        maxPlayers: connection.info.maxPlayers,
        meta: connection.info.meta,
        hostUserId: connection.info.hostUserId,
        hostName: connection.info.hostName,
        isHost: connection.info.isHost,
        selfUserId: connection.selfUserId,
        selfName: connection.selfName,
        players: connection.players(),
      });
      const active = activeKeyRef.current === sessionKey;
      const current = active && gameRoomRef.current && !gameRoomRef.current.isClosed ? gameRoomRef.current : null;

      if (action === "room.create" || action === "room.join") {
        if (!active) throw new Error("已離開這一局，沒有加入房間。");
        leaveRoom();
        const ticket = roomTicketRef.current;
        const live = () => ticket === roomTicketRef.current;
        const events = {
          onMessage: (message: { from: { userId: string; name: string }; payload: unknown; sentAt: number }) => {
            if (live()) postGameEvent("room.message", { from: message.from, payload: message.payload, sentAt: message.sentAt });
          },
          onPlayers: (players: unknown[]) => { if (live()) postGameEvent("room.players", { players }); },
          onState: (roomState: Record<string, unknown>) => { if (live()) postGameEvent("room.state", { state: roomState }); },
          onClosed: (reason: string) => {
            if (!live()) return;
            gameRoomRef.current = null;
            postGameEvent("room.closed", { reason });
          },
        };
        const connection = action === "room.create"
          ? await OnlineRoomConnection.create({
            namespace,
            title: typeof record.title === "string" ? record.title : template.title.slice(0, 80),
            maxPlayers: Number(record.maxPlayers ?? 8) || 8,
            meta: record.meta && typeof record.meta === "object" && !Array.isArray(record.meta)
              ? record.meta as Record<string, unknown>
              : {},
          }, events)
          : await OnlineRoomConnection.join({ namespace, code: String(record.code ?? "") }, events);
        // 連上時她已經離開這一局（或又開了別的房）：馬上退掉
        if (!live()) {
          connection.leave();
          if (!findSession()) return null;
          throw new Error("已離開這一局，沒有加入房間。");
        }
        gameRoomRef.current = connection;
        return publicRoomInfo(connection);
      }

      if (action === "room.current") {
        return current ? { ...publicRoomInfo(current), state: current.state() } : null;
      }
      if (action === "room.leave") {
        if (active) leaveRoom();
        return { ok: true };
      }
      if (!current) throw new Error("目前沒有已加入的連線房間，請先 room.create 或 room.join。");
      if (action === "room.report") {
        await submitContentReport({
          contentType: "online_room",
          contentId: current.info.id,
          reason: String(record.reason ?? "").slice(0, 500),
        });
        return true;
      }
      if (action === "room.send") {
        await current.send(record.payload ?? null);
        return { ok: true };
      }
      if (action === "room.setState") {
        const roomState = record.state ?? record.data;
        if (!roomState || typeof roomState !== "object" || Array.isArray(roomState)) throw new Error("room.setState 需要物件 state。");
        await current.setState(roomState as Record<string, unknown>);
        return { ok: true };
      }
      if (action === "room.getState") return current.state();
      if (action === "room.players") return current.players();
      if (action === "room.kick") {
        try {
          await current.kick(String(record.userId ?? ""));
        } catch (err) {
          showNotice("error", err instanceof Error ? err.message : "移出玩家失敗");
          throw err;
        }
        return { ok: true };
      }
      if (action === "room.close") {
        try {
          await current.close();
        } catch (err) {
          showNotice("error", err instanceof Error ? err.message : "關閉房間失敗");
          throw err;
        }
        // close 已經收掉連線，再叫 leave 會多送一次關房
        roomTicketRef.current += 1;
        gameRoomRef.current = null;
        return { ok: true };
      }
      throw new Error(`未知連線動作：${action}`);
    }

    if (action === "listAvailableCharacters") {
      const pickable = visibleCharacters("game", characters);
      if (characters.length > 0 && pickable.length === 0) showNotice("error", ALL_HIDDEN_MESSAGE);
      return pickable.map(character => ({
        id: character.id,
        name: character.name,
        avatar: character.avatar || "",
        subtitle: character.personality?.split(/\n/)[0]?.slice(0, 42) || "",
        // 只給內建的真心話大冒險：主持人要照關係出題
        ...(template.id === "builtin_game_truth_or_dare" ? { relations: gameRelationsOf(character.id) } : {}),
      }));
    }

    if (action === "getRoleSlots") return template.roleSlots;

    if (action === "getPlayerProfile") {
      const identity = resolveUserIdentity(undefined, "game");
      return {
        name: identity?.name?.trim() || state.displayName || "玩家",
      };
    }

    if (action === "setTitleBar") {
      patchSession(sessionKey, { titleBar: normalizeRuntimeTitleBarConfig(payload) });
      return { ok: true };
    }

    if (action === "submitRoleAssignments") {
      const nextAssignments = normalizeAssignmentPayload(payload, template.roleSlots, characters, visibleCharacters("game", characters));
      patchSession(sessionKey, { assignments: nextAssignments, stage: "game" });
      if (!isPreviewGame(runtimeGame.localId)) {
        setState(saveGameRoleAssignments(runtimeGame.localId, nextAssignments));
        countPlay(sessionKey);
      }
      return { ok: true };
    }

    if (action === "cancelRoleSelection" || action === "closeGame") {
      // 遊戲自己說結束了：她不在時就直接收掉
      if (session.held) dropSession(sessionKey);
      else closeRuntime();
      return { ok: true };
    }

    if (action === "getRolePackage") {
      ensureAccess("role");
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      const target = String(record.target || "");
      const mode: GameRolePackageMode = record.mode === "full" ? "full" : "light";
      const slotCharacters = map.get(target);
      let fromSlot = false;
      let ids: string[] = [];
      if (slotCharacters && slotCharacters.length > 0) {
        fromSlot = true;
        ids = slotCharacters;
      } else if (characters.some(character => character.id === target)) {
        ids = [target];
      }
      if (ids.length === 0) throw new Error(`沒有找到角色槽位或角色：${target}`);
      ensureChosen(ids);
      const alone = isAloneAtTable({ said: record.alone === true, chosenIds: assignments.flatMap(item => item.characterIds), requestedIds: ids, online: Boolean(gameRoomRef.current) });
      const packages = await Promise.all(ids.map(characterId => buildGameRolePackage({
        characterId,
        slotId: fromSlot ? target : undefined,
        mode,
        recent: record.recent === true,
        alone,
      })));
      return packages.length === 1 ? packages[0] : packages;
    }

    if (action === "callLLM") {
      ensureAccess("model");
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      const messages = parseBridgeMessages(record.messages);
      const requestedCharacterId = typeof record.characterId === "string" ? record.characterId : "";
      const fallbackCharacterId = requestedCharacterId
        || assignments.flatMap(item => item.characterIds)[0]
        || undefined;
      // 每個遊戲同時與單位時間內的模型請求都有上限，避免遊戲程式寫成迴圈時一直扣費。
      return await tellIfFailed(desk.run(({ signal, markSent }) => runWithCallLimit(gameLlmLimiter, GAME_LLM_LIMIT, runtimeGame.localId, () => (
        callGameLLM({ messages, characterId: fallbackCharacterId, signal, onSend: markSent })
      )), rearm));
    }

    if (action === "callGlobalLLM") {
      ensureAccess("model");
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      const messages = parseBridgeMessages(record.messages);
      return await tellIfFailed(desk.run(({ signal, markSent }) => runWithCallLimit(gameLlmLimiter, GAME_LLM_LIMIT, runtimeGame.localId, () => (
        callGameLLM({ messages, signal, onSend: markSent })
      )), rearm));
    }

    if (action === "recordGameEvent") {
      ensureAccess("memory");
      if (isPreviewGame(runtimeGame.localId)) {
        return { ok: true, recorded: 0, preview: true };
      }
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      // 記憶摘要有長度上限；同一個 eventId 只記一次；每局有頻率上限，避免灌爆短期記憶。
      const summary = typeof record.summary === "string" ? clipText(record.summary.trim(), GAME_EVENT_SUMMARY_MAX) : "";
      if (!summary) throw new Error("recordGameEvent 需要 summary。");
      const eventId = typeof record.eventId === "string" ? record.eventId.trim() : "";
      const rawCharacterIds = Array.isArray(record.characterIds)
        ? record.characterIds
        : typeof record.characterId === "string"
          ? [record.characterId]
          : [];
      const characterIds = [...new Set(rawCharacterIds.map(id => String(id || "").trim()).filter(Boolean))];
      if (characterIds.length === 0) throw new Error("recordGameEvent 至少需要一個角色 ID。");
      const unknownIds = characterIds.filter(id => !characterById.has(id));
      if (unknownIds.length > 0) throw new Error(`recordGameEvent 找不到角色：${unknownIds.join(", ")}`);
      ensureChosen(characterIds);
      const playerIdentity = resolveUserIdentity(undefined, "game");
      const playerName = playerIdentity?.name?.trim() || state.displayName || "玩家";
      // 編號是各個遊戲自己取的，不同遊戲可能一樣：這個遊戲記過的才算重複
      const existingEventIds = new Set((loadGameState().gameEvents ?? []).filter(item => item.localGameId === runtimeGame.localId).map(item => `${item.characterId}\n${item.id}`));
      const fullKey = (characterId: string) => `${runtimeGame.localId}:${eventId}:${characterId}`;
      const eventKey = (characterId: string) => boundedEventKey(fullKey(characterId));
      // 以前存的：太長的直接截斷，更早的沒有遊戲編號
      const seen = (characterId: string) => [eventKey(characterId), `${eventId}:${characterId}`, ...(eventId.length <= 80 ? [fullKey(characterId).slice(0, 160)] : [])]
        .some(key => existingEventIds.has(`${characterId}\n${key}`));
      const fresh = characterIds.filter(characterId => !eventId || !seen(characterId));
      if (fresh.length === 0) return { ok: true, recorded: 0, duplicate: true };
      const eventSlot = gameEventLimiter.tryAcquire(sessionKey);
      if (!eventSlot.ok) throw new Error(`記憶寫得太頻繁：這一局每 ${Math.round(GAME_EVENT_LIMIT.windowMs / 60000)} 分鐘最多 ${GAME_EVENT_LIMIT.maxPerWindow} 次，請稍後再試。`);
      eventSlot.release();
      let nextState: GameState | null = null;
      let recorded = 0;
      for (const characterId of fresh) {
        const character = characterById.get(characterId);
        if (!character) continue;
        const result = recordGameProjectionEvent({
          localGameId: runtimeGame.localId,
          remoteTemplateId: runtimeGame.remoteTemplateId,
          templateTitle: String(record.title || template.title || "未命名遊戲"),
          characterId,
          characterName: character.name,
          playerName,
          summary,
          eventId: eventId ? eventKey(characterId) : undefined,
        });
        nextState = result.state;
        if (result.entry) {
          recorded += 1;
          try {
            incrementEventCounter(characterId);
            if (session.held) session.summarizeOnReturn.set(characterId, character.name);
            else maybeRunSummarization(characterId, character.name)
              .catch(err => console.warn("[GameHub] Summarization check failed:", err));
          } catch (err) {
            console.warn("[GameHub] Memory counter failed:", err);
          }
        }
      }
      if (nextState) setState(nextState);
      return { ok: true, recorded };
    }

    if (action === "saveGame") {
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      if (isPreviewGame(runtimeGame.localId)) {
        previewGameSaveRef.current = record.data ?? null;
        return { ok: true };
      }
      setState(saveGameSave(runtimeGame.localId, record.data ?? null));
      return { ok: true };
    }

    if (action === "loadGame") return isPreviewGame(runtimeGame.localId)
      ? previewGameSaveRef.current
      : loadGameSave(runtimeGame.localId);

    throw new Error(`未知遊戲橋接動作：${action}`);
  }

  function openInstalledGameDetails(item: GameInstalledItem): void {
    const latestTemplate = catalog.find(template => template.id === item.remoteTemplateId);
    openTemplateDetails(latestTemplate ?? item.templateSnapshot);
  }

  function renderCollectionGame(item: GameInstalledItem, compact = false) {
    const template = item.templateSnapshot;
    return (
      <button
        key={item.localId}
        type="button"
        className={compact ? "game-collection-mini" : "game-recent-card"}
        onClick={() => openInstalledGameDetails(item)}
      >
        <GameCase template={template} />
        <div>
          <strong>{template.title}</strong>
          <span>{compact ? `@${displayGameAuthorName(template.authorName)}` : `${item.playCount > 0 ? `玩過 ${item.playCount} 次` : "還沒啟動"}`}</span>
        </div>
      </button>
    );
  }

  function renderGameRecord(entry: GameProjectionEntry, index: number) {
    const item = state.installedGames.find(game => game.localId === entry.localGameId)
      ?? state.installedGames.find(game => game.remoteTemplateId === entry.remoteTemplateId);
    const template = item?.templateSnapshot;
    const title = template?.title || entry.templateTitle || "未命名遊戲";
    const menuOpen = recordMenuId === entry.id;
    return (
      <div key={entry.id} className={`game-play-record-card ${menuOpen ? "is-menu-open" : ""}`} style={{ animationDelay: `${index * 0.04}s` }}>
        <button
          type="button"
          className="game-play-record-main"
          onClick={() => {
            setRecordMenuId(null);
            if (item) {
              openInstalledGameDetails(item);
              return;
            }
            showNotice("info", "這個遊戲已不在櫃子裡");
          }}
        >
          {template ? <GameCase template={template} /> : <div className="game-play-record-cover"><FileText size={22} /></div>}
          <div className="game-play-record-copy">
            <strong>{title}</strong>
            <p>{entry.characterName} · {formatGameRelativeTime(entry.timestamp, relativeNow)}</p>
            <span>{entry.summary}</span>
          </div>
        </button>
        <div className="game-collection-menu game-play-record-menu">
          <button
            type="button"
            aria-label={`${title} 記錄操作`}
            onClick={() => {
              setCollectionMenuId(null);
              setStudioMenuId(null);
              setRecordMenuId(menuOpen ? null : entry.id);
            }}
          >
            <MoreHorizontal size={17} />
          </button>
          {menuOpen ? (
            <div className="game-collection-menu-pop">
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  setRecordMenuId(null);
                  setConfirmTask({
                    title: "刪除這則遊玩記錄？",
                    message: `「${title}」和${entry.characterName}的這則記錄會被刪除，無法復原。`,
                    confirmLabel: "刪除",
                    run: () => deleteGameRecord(entry),
                  });
                }}
              >
                刪除
              </button>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  function renderLibraryCollection(collection: GameLibraryCollection, index: number) {
    const open = activeCollectionId === collection.id;
    const menuOpen = collectionMenuId === collection.id;
    const updatedText = collection.updatedAt ? `更新 ${formatGameDate(collection.updatedAt)}` : "還沒有遊戲";
    return (
      <div key={collection.id} className={`game-collection-item ${menuOpen ? "is-menu-open" : ""}`} style={{ animationDelay: `${index * 0.04}s` }}>
        <div className={`game-collection-folder ${open ? "is-open" : ""}`}>
          <button
            type="button"
            className="game-collection-folder-main"
            onClick={() => {
              setCollectionMenuId(null);
              if (collection.games.length === 0) {
                showNotice("info", "該櫃子裡沒有遊戲噢~");
                return;
              }
              setActiveCollectionId(open ? "" : collection.id);
            }}
          >
            <div className="game-collection-thumb">
              <Folder size={24} fill="currentColor" fillOpacity={0.26} />
              <span>{collection.count}</span>
            </div>
            <div>
              <strong>{collection.name}</strong>
              <p>{collection.count} 個收藏 · {updatedText}</p>
            </div>
          </button>
          <div className="game-collection-menu">
            <button
              type="button"
              aria-label={`${collection.name} 操作`}
              onClick={() => setCollectionMenuId(menuOpen ? null : collection.id)}
            >
              <MoreHorizontal size={17} />
            </button>
            {menuOpen ? (
              <div className="game-collection-menu-pop">
                <button
                  type="button"
                  className="is-danger"
                  onClick={() => requestDeleteCollectionFolder(collection)}
                >
                  刪除
                </button>
              </div>
            ) : null}
          </div>
        </div>
        {open && collection.games.length > 0 ? (
          <div className="game-collection-preview">
            {collection.games.slice(0, 3).map(item => renderCollectionGame(item, true))}
          </div>
        ) : null}
      </div>
    );
  }

  function collectionHasTemplate(collection: GameLibraryCollection, templateId: string): boolean {
    if (collection.id === DEFAULT_GAME_COLLECTION_ID) return installedTemplateIds.has(templateId);
    return state.collectionFolders.some(folder => folder.id === collection.id && folder.gameIds.includes(templateId));
  }

  const hallEntries = useMemo<HallEntry[]>(() => {
    const installedById = new Map(state.installedGames.map(item => [item.remoteTemplateId, item]));
    return filteredCatalog.map(template => {
      const item = installedById.get(template.id);
      const played = item?.playCount ?? 0;
      return {
        template,
        installed: Boolean(item),
        author: displayGameAuthorName(template.authorName),
        meta: [
          ...gameDisplayTags(template),
          item ? (played > 0 ? `玩過 ${played} 次` : "還沒啟動")
            : template.source === "community" ? "社群" : template.source === "local" ? "本機" : "內建",
        ],
        primaryLabel: item ? (played > 0 ? "繼續遊戲" : "啟動遊戲") : "加入小櫃",
      };
    });
  }, [filteredCatalog, state.installedGames]);
  const hallEmptyText = hallSearch.trim()
    ? `找不到「${hallSearch.trim()}」，換個字試試`
    : catalog.length > 0 ? "這個分類還沒有遊戲" : "大廳還沒有遊戲";

  function chooseHallCategory(category: string): void {
    setHallCategory(category);
    setHallGameId(null);
  }

  function closeHallBrowse(): void {
    setHallBrowse(null);
    setHallSearch("");
  }

  function renderCollectionPickerModal(template: GameTemplate) {
    return (
      <div className="game-modal" role="presentation" onClick={closeCollectionPicker}>
        <section
          className="game-modal-card game-modal-card--collection-picker"
          role="dialog"
          aria-modal="true"
          aria-label="選擇收藏分類"
          onClick={event => event.stopPropagation()}
        >
          <div className="game-modal-head">
            <div>
              <span>COLLECTION</span>
              <strong>加入哪個分類？</strong>
            </div>
            <button type="button" aria-label="關閉" onClick={closeCollectionPicker}>
              <X size={18} />
            </button>
          </div>
          <div className="game-collection-picker-list" aria-label="收藏分類列表">
            {libraryCollections.map(collection => {
              const included = collectionHasTemplate(collection, template.id);
              return (
                <button
                  key={collection.id}
                  type="button"
                  disabled={included}
                  onClick={() => void addTemplateToLibrary(template, collection.id)}
                >
                  <span>
                    <Folder size={17} fill="currentColor" fillOpacity={0.24} />
                  </span>
                  <div>
                    <strong>{collection.name}</strong>
                    <p>{included ? "已在此分類" : `${collection.count} 個收藏`}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  function handleStudioCardKeyDown(event: React.KeyboardEvent<HTMLElement>, action: () => void): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    action();
  }

  function renderPublishedStudioCard(template: GameTemplate, index: number) {
    const menuId = `published:${template.id}`;
    const menuOpen = studioMenuId === menuId;
    return (
      <article
        key={template.id}
        className={`game-studio-list-card game-studio-list-card--published ${menuOpen ? "is-menu-open" : ""}`}
        role="button"
        tabIndex={0}
        style={{ animationDelay: `${index * 0.06}s` }}
        onClick={() => void editPublished(template)}
        onKeyDown={event => handleStudioCardKeyDown(event, () => { void editPublished(template); })}
      >
        <GameCase template={template} />
        <div className="game-studio-list-copy">
          <div>
            <strong>{template.title}</strong>
            <span>已發布</span>
          </div>
          <time>{formatGameDate(template.updatedAt)}</time>
        </div>
        <div className="game-studio-card-menu">
          <button
            type="button"
            aria-label="開啟操作選單"
            onClick={event => {
              event.stopPropagation();
              setStudioMenuId(current => current === menuId ? null : menuId);
            }}
          >
            <MoreHorizontal size={17} />
          </button>
          {menuOpen ? (
            <div className="game-studio-card-menu-pop" onClick={event => event.stopPropagation()}>
              <button type="button" onClick={() => { setStudioMenuId(null); void editPublished(template); }}>編輯</button>
              <button type="button" onClick={() => { setStudioMenuId(null); openTemplateDetails(template); }}>檢視詳情</button>
              <button type="button" onClick={() => { setStudioMenuId(null); void exportPublishedGameFile(template); }}>匯出檔案</button>
              <button type="button" className="is-danger" onClick={() => {
                setStudioMenuId(null);
                setConfirmTask({
                  title: "刪除已發布的遊戲？",
                  message: `「${template.title}」會從共享大廳刪除，無法復原。`,
                  confirmLabel: "刪除",
                  run: () => void deletePublished(template),
                });
              }}>刪除</button>
            </div>
          ) : null}
        </div>
      </article>
    );
  }

  function renderDraftStudioCard(item: GameHallDraft, index: number) {
    const menuId = `draft:${item.id}`;
    const menuOpen = studioMenuId === menuId;
    return (
      <article
        key={item.id}
        className={`game-studio-list-card game-studio-list-card--draft ${menuOpen ? "is-menu-open" : ""}`}
        role="button"
        tabIndex={0}
        style={{ animationDelay: `${index * 0.06}s` }}
        onClick={() => editDraft(item)}
        onKeyDown={event => handleStudioCardKeyDown(event, () => editDraft(item))}
      >
        <div className="game-studio-list-icon">
          {item.draft.coverImage ? <img src={item.draft.coverImage} alt="" /> : <Pencil size={18} />}
        </div>
        <div className="game-studio-list-copy">
          <div>
            <strong>{item.title}</strong>
            {item.importedFrom
              ? <span data-pub="no">集市作品·不可發布</span>
              : <span data-pub={item.publishedTemplateId ? "yes" : "no"}>{item.publishedTemplateId ? "已發布" : "未發布"}</span>}
            {item.publishedTemplateId && item.hasUnpublishedChanges ? <i className="game-dirty-hint">有未發布改動</i> : null}
          </div>
          <time>{formatGameDate(item.updatedAt)}</time>
        </div>
        <div className="game-studio-card-menu">
          <button
            type="button"
            aria-label="開啟操作選單"
            onClick={event => {
              event.stopPropagation();
              setStudioMenuId(current => current === menuId ? null : menuId);
            }}
          >
            <MoreHorizontal size={17} />
          </button>
          {menuOpen ? (
            <div className="game-studio-card-menu-pop" onClick={event => event.stopPropagation()}>
              <button type="button" onClick={() => { setStudioMenuId(null); editDraft(item); }}>編輯</button>
              <button type="button" onClick={() => { setStudioMenuId(null); void exportDraftFile(item); }}>匯出檔案</button>
              <button type="button" className="is-danger" onClick={() => {
                setStudioMenuId(null);
                setConfirmTask({
                  title: "刪除這份草稿？",
                  message: `草稿「${item.title}」會被刪除，無法復原。${item.publishedTemplateId ? "已發布的版本不受影響。" : ""}`,
                  confirmLabel: "刪除",
                  run: () => deleteDraft(item.id),
                });
              }}>刪除</button>
            </div>
          ) : null}
        </div>
      </article>
    );
  }

  function renderGameCommentItem(template: GameTemplate, item: GameCommentDisplayItem) {
    const { comment, replyTargetName, visualDepth } = item;
    const replyToComment = () => {
      setCommentReplyTargets(current => ({ ...current, [template.id]: comment }));
      setExpandedCommentsGameId(template.id);
    };
    return (
      <div key={comment.id} className="game-comment-thread" data-depth={visualDepth}>
        <div className="game-comment">
          <div className="game-comment-avatar">
            {comment.authorAvatar ? <img src={comment.authorAvatar} alt="" /> : <span>{initials(comment.authorName)}</span>}
          </div>
          <div
            className="game-comment-body"
            role="button"
            tabIndex={0}
            aria-label={`回覆 ${comment.authorName} 的評論`}
            onPointerDown={event => handleCommentPointerDown(event, template, comment)}
            onPointerMove={handleCommentPointerMove}
            onPointerUp={handleCommentPointerEnd}
            onPointerCancel={handleCommentPointerEnd}
            onClick={event => {
              if (commentPressTriggeredRef.current) {
                commentPressTriggeredRef.current = false;
                event.preventDefault();
                return;
              }
              replyToComment();
            }}
            onKeyDown={event => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              replyToComment();
            }}
          >
            <div className="game-comment-meta">
              <strong>{comment.authorName}</strong>
              {replyTargetName ? (
                <>
                  <span className="game-comment-reply-label">回覆</span>
                  <strong className="game-comment-reply-target">{replyTargetName}</strong>
                </>
              ) : null}
            </div>
            <p>{comment.content}</p>
            <div className="game-comment-actions">
              <time dateTime={comment.createdAt}>{formatGameRelativeTime(comment.createdAt, relativeNow)}</time>
              <button
                type="button"
                className="game-comment-reply-btn"
                aria-label={`回覆 ${comment.authorName}`}
                onClick={event => {
                  event.stopPropagation();
                  replyToComment();
                }}
              >
                回覆
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderTemplateDetailPage(template: GameTemplate) {
    const comments = commentsByGame[template.id] ?? [];
    const commentItems = flattenGameCommentTree(comments);
    const installed = installedTemplateIds.has(template.id);
    const canComment = GAME_HALL_COMMENTS_ENABLED && template.source === "community";
    const commentsExpanded = expandedCommentsGameId === template.id;
    const authorName = displayGameAuthorName(template.authorName);
    const displayTags = gameDisplayTags(template);
    return (
      <section className="gh-detail" aria-label="遊戲詳情">
        <div className="gh-detail-case"><GameCase template={template} fit="whole" eager /></div>
        <h2>{template.title}</h2>
        <p className="gh-detail-tags">{displayTags.map(tag => <span key={tag}>#{tag}</span>)}</p>
        <button type="button" className="gh-pill" onClick={() => void handleTemplatePrimaryAction(template)}>
          <span>{installed ? <Play size={11} fill="currentColor" strokeWidth={0} /> : null}{installed ? "啟動遊戲" : "加入小櫃"}</span>
        </button>
        {gameDisplayDescription(template) ? <p className="gh-detail-note">{gameDisplayDescription(template)}</p> : null}
        <div className="gh-detail-author">
          <span className="gh-avatar">{template.authorAvatar ? <img src={template.authorAvatar} alt="" /> : initials(authorName)}</span>
          <strong>{authorName}</strong>
          <time dateTime={template.updatedAt}>{formatGameRelativeTime(template.updatedAt, relativeNow)}</time>
        </div>
        {template.source === "community" ? (
          <button
            type="button"
            className="gh-detail-report"
            onClick={() => {
              setConfirmTask({
                title: "舉報這個遊戲？",
                message: `「${template.title}」會送給管理員檢查，送出後不能收回。`,
                confirmLabel: "送出舉報",
                run: () => {
                  void submitContentReport({
                    contentType: "game",
                    contentId: template.id,
                    preview: `${template.title} — ${gameDisplayDescription(template) || ""}`.slice(0, 200),
                    ownerId: template.authorId || "",
                    ownerName: template.authorName || "",
                  })
                    .then(() => showNotice("success", "已舉報，管理員會盡快處理"))
                    .catch(err => showNotice("error", err instanceof Error ? err.message : "舉報失敗"));
                },
              });
            }}
          >
            舉報該遊戲
          </button>
        ) : null}
          {GAME_HALL_COMMENTS_ENABLED ? (
            <div className={`game-comments game-comments--modal ${commentsExpanded ? "is-open" : ""}`}>
              <div className="game-modal-subhead">
                <strong>評論</strong>
                <button type="button" onClick={() => toggleTemplateComments(template)} disabled={!canComment}>
                  <span>{canComment ? `${template.commentCount} 條` : "內建遊戲暫不支援評論"}</span>
                  {canComment ? <ChevronDown size={14} /> : null}
                </button>
              </div>
              {commentsExpanded ? (
                <>
                  {canComment && commentsLoadingId === template.id ? <div className="game-comments-empty">評論載入中…</div> : null}
                  {canComment && commentsLoadingId !== template.id && comments.length === 0 ? <div className="game-comments-empty">還沒有評論。</div> : null}
                  {commentItems.map(item => renderGameCommentItem(template, item))}
                </>
              ) : null}
            </div>
          ) : null}
      </section>
    );
  }

  function renderTemplateDetailBottomBar(template: GameTemplate) {
    const liked = Boolean(template.likedByMe || state.likedGameIds.includes(template.id));
    const installed = installedTemplateIds.has(template.id);
    const canComment = GAME_HALL_COMMENTS_ENABLED && template.source === "community";
    const commentsExpanded = expandedCommentsGameId === template.id;
    const replyTarget = commentReplyTargets[template.id];
    const submittingComment = Boolean(submittingCommentIds[template.id]);
    return (
      <div className="gh-detail-bar">
        {GAME_HALL_COMMENTS_ENABLED ? (
          canComment ? (
            <div className="game-detail-bottom-input">
              {replyTarget ? (
                <button
                  type="button"
                  className="game-reply-target-pill"
                  aria-label="取消回覆"
                  onClick={() => setCommentReplyTargets(current => {
                    const next = { ...current };
                    delete next[template.id];
                    return next;
                  })}
                >
                  <span>回覆 @{replyTarget.authorName}</span>
                  <X size={12} strokeWidth={2.6} />
                </button>
              ) : null}
              <input
                value={commentDrafts[template.id] || ""}
                maxLength={300}
                placeholder={replyTarget ? `回覆 @${replyTarget.authorName}...` : "寫評論..."}
                onChange={event => setCommentDrafts(current => ({ ...current, [template.id]: event.target.value }))}
                onKeyDown={event => {
                  if (event.key === "Enter" && !submittingComment) void submitComment(template);
                }}
              />
              {(commentDrafts[template.id] || "").trim() ? (
                <button
                  type="button"
                  className={submittingComment ? "is-loading" : ""}
                  disabled={submittingComment}
                  aria-busy={submittingComment}
                  aria-label={submittingComment ? "評論傳送中" : "傳送評論"}
                  onClick={() => void submitComment(template)}
                >
                  {submittingComment ? <span className="game-comment-send-spinner" aria-hidden="true" /> : "傳送"}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="game-detail-bottom-input is-disabled" aria-disabled="true">內建遊戲暫不支援評論</div>
          )
        ) : null}
        <div className="gh-detail-actions" aria-label="互動資料">
          <button type="button" className={liked ? "is-active" : ""} onClick={() => void toggleLike(template)} aria-label="按讚">
            <Heart size={20} strokeWidth={1.2} fill={liked ? "currentColor" : "none"} />
            <span>{template.likeCount}</span>
          </button>
          <button type="button" className={installed ? "is-active" : ""} onClick={() => toggleTemplateLibrary(template)} aria-pressed={installed} aria-label="收藏">
            <Bookmark size={20} strokeWidth={1.2} fill={installed ? "currentColor" : "none"} />
            <span>{template.favoriteCount}</span>
          </button>
          {GAME_HALL_COMMENTS_ENABLED ? (
            <button type="button" className={commentsExpanded ? "is-active" : ""} onClick={() => toggleTemplateComments(template)} disabled={!canComment} aria-label="評論">
              <MessageCircle size={21} strokeWidth={1.8} />
              <span>{template.commentCount}</span>
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const headerTitle = selectedTemplate
    ? "遊戲詳情"
    : creatorPageOpen
    ? editingTemplate
      ? "遊戲 · 編輯遊戲"
      : editingDraftId
        ? "遊戲 · 編輯草稿"
        : "遊戲 · 開始一個故事"
    : mainView === "studio"
      ? "遊戲 · 創作工坊"
      : mainView === "library"
        ? "遊戲 · 我的"
        : "遊戲";
  const backButtonStyle = (titleBar: RuntimeTitleBarConfig): CSSProperties => ({
    background: titleBar.buttonBackground,
    color: titleBar.buttonColor,
    borderColor: titleBar.buttonBorderColor,
    borderRadius: titleBar.buttonRadius,
    boxShadow: titleBar.buttonShadow,
    opacity: titleBar.iconOpacity,
  });

  const hallShowing = !selectedTemplate && !creatorPageOpen && mainView === "hall" && !hallBrowse;
  const browseShowing = mainView === "hall" && Boolean(hallBrowse) && !selectedTemplate && !creatorPageOpen;
  const view = selectedTemplate ? "detail" : creatorPageOpen ? "creator" : browseShowing ? "browse" : mainView;

  const mainScroll = useReturnScroll<HTMLElement>(browseShowing || (mainView === "hall" && hallBrowse) ? "browse" : mainView, Boolean(selectedTemplate) || creatorPageOpen);

  return (
    <div className="game-hub-root" data-view={view}>
      <header className="game-hub-header">
        <button
          type="button"
          aria-label={selectedTemplate ? "返回上一頁" : creatorPageOpen ? "返回創作工坊" : browseShowing ? "返回遊戲大廳" : "返回桌面"}
          onClick={selectedTemplate ? closeTemplateDetails : creatorPageOpen ? leaveCreatorPage : browseShowing ? closeHallBrowse : onClose}
        >
          <BackIcon />
        </button>
        <div>
          <strong>{headerTitle}</strong>
        </div>
        {creatorPageOpen ? (
          <span className="game-header-spacer" aria-hidden="true" />
        ) : hallShowing ? (
          <span className="gh-header-tools">
            <button type="button" aria-label="搜尋遊戲" onClick={() => setHallBrowse("search")}><Search size={19} /></button>
            <button type="button" aria-label="全部遊戲" onClick={() => setHallBrowse("grid")}><LayoutGrid size={19} /></button>
          </span>
        ) : (
          <button
            type="button"
            className={communityLoading ? "is-spinning" : ""}
            aria-label={selectedTemplate ? "重新整理遊戲詳情" : "重新整理遊戲大廳"}
            onClick={() => void loadCommunityGames(true)}
            disabled={communityLoading}
          >
            <RefreshCw size={21} strokeWidth={2.3} />
          </button>
        )}
      </header>

      <main key={view} ref={mainScroll} className={`game-hub-scroll ${creatorPageOpen || selectedTemplate ? "game-hub-scroll--page" : ""} ${selectedTemplate ? "game-hub-scroll--detail" : ""}`}>
        {selectedTemplate ? renderTemplateDetailPage(selectedTemplate) : null}

        {hallShowing ? (
          <>
            <GameCategoryTabs categories={GAME_CATEGORY_FILTERS} value={hallCategory} onChange={chooseHallCategory} />
            <GameCarousel
              entries={hallEntries}
              currentId={hallGameId}
              emptyText={hallEmptyText}
              emptyAction={(
                <button type="button" className="gh-text-button" disabled={communityLoading} aria-label="重新整理遊戲大廳" onClick={() => void loadCommunityGames(true)}>
                  <RefreshCw size={14} className={communityLoading ? "is-spinning" : ""} />重新整理
                </button>
              )}
              onCurrentChange={setHallGameId}
              onOpen={openTemplateDetails}
              onPrimary={template => void handleTemplatePrimaryAction(template)}
              onToggleSaved={toggleTemplateLibrary}
            />
          </>
        ) : null}

        {browseShowing ? (
          <GameBrowse
            entries={hallEntries}
            summary={`${filteredCatalog.length} 款 · 已入櫃 ${filteredCatalog.filter(game => installedTemplateIds.has(game.id)).length}`}
            search={hallSearch}
            autoFocus={hallBrowse === "search"}
            emptyText={hallEmptyText}
            tabs={<GameCategoryTabs categories={GAME_CATEGORY_FILTERS} value={hallCategory} onChange={chooseHallCategory} />}
            onSearch={setHallSearch}
            onSubmit={() => void loadCommunityGames(true)}
            onOpen={openTemplateDetails}
          />
        ) : null}

        {!selectedTemplate && mainView === "library" ? (
          <section className="game-list">
            <div className="game-library-head">
              <h2>我的櫃子</h2>
              <button
                type="button"
                className="game-soft-pill-button"
                onClick={() => {
                  setNewCollectionName("");
                  setNewCollectionOpen(true);
                }}
              >
                <Plus size={13} />
                新建分類
              </button>
            </div>
            <div className="game-collection-list" aria-label="收藏夾列表">
              {libraryCollections.map(renderLibraryCollection)}
            </div>
            <div className="game-recent-played">
              <div className="game-recent-head">
                <h2><Clock size={14} />最近玩過</h2>
                <span>{recentPlayedGames.length} 個</span>
              </div>
              {recentPlayedGames.length === 0 ? (
                <div className="game-empty">還沒有啟動過收藏櫃裡的遊戲。</div>
              ) : (
                <div className="game-recent-row">
                  {recentPlayedGames.slice(0, 8).map(item => renderCollectionGame(item))}
                </div>
              )}
            </div>
            <div className="game-play-records">
              <div className="game-recent-head">
                <h2><FileText size={14} />最近記錄</h2>
                <span>{recentGameEvents.length} 條</span>
              </div>
              {recentGameEvents.length === 0 ? (
                <div className="game-empty">還沒有小遊戲回傳記錄</div>
              ) : (
                <div className="game-play-record-list" aria-label="最近遊戲記錄">
                  {recentGameEvents.map(renderGameRecord)}
                </div>
              )}
            </div>
          </section>
        ) : null}

        {!selectedTemplate && mainView === "studio" ? (
          <section className="game-studio">
            {!creatorPageOpen ? (
              <>
              <section className="game-workshop-profilebar" aria-label="創作工坊資料">
                <div className="game-workshop-profile-avatar">
                  {state.avatarUrl ? <img src={state.avatarUrl} alt="" /> : <span>{initials(state.displayName)}</span>}
                </div>
                <div className="game-workshop-profile-main">
                  <div className="game-workshop-profile-top">
                    <strong>{state.displayName}</strong>
                    <button type="button" className="game-soft-pill-button game-profile-edit-pill" onClick={openProfileEditor}>
                      <Pencil size={13} />
                      編輯資料
                    </button>
                  </div>
                  <div className="game-workshop-profile-stats" aria-label="創作資料">
                    <span>草稿 <b>{drafts.length}</b></span>
                    <i aria-hidden="true" />
                    <span>已發布 <b>{publishedGames.length}</b></span>
                    <i aria-hidden="true" />
                    <span>收藏 <b>{publishedFavoriteTotal}</b></span>
                  </div>
                </div>
              </section>

              <div className="game-studio-tabs" role="group" aria-label="遊戲發布管理" data-active-index={studioMode === "drafts" ? 0 : 1}>
                <button type="button" aria-pressed={studioMode === "drafts"} className={studioMode === "drafts" ? "is-active" : ""} onClick={() => setStudioMode("drafts")}>草稿箱</button>
                <button type="button" aria-pressed={studioMode === "published"} className={studioMode === "published" ? "is-active" : ""} onClick={() => setStudioMode("published")}>已發布</button>
              </div>

              {studioMode === "published" ? (
                publishedGames.length === 0 ? (
                  <div className="game-empty">還沒有發布過遊戲。</div>
                ) : (
                  <div className="game-published-list">
                    {publishedGames.map(renderPublishedStudioCard)}
                  </div>
                )
              ) : null}

              {studioMode === "drafts" ? (
                drafts.length === 0 ? (
                  <div className="game-empty">還沒有儲存過草稿。</div>
                ) : (
                  <div className="game-published-list">
                    {drafts.map(renderDraftStudioCard)}
                  </div>
                )
              ) : null}

              </>
            ) : null}

            {creatorPageOpen ? (
              <>
                {editingTemplate ? (
                  <div className="game-editing-banner">
                    <span>修改中</span>
                    <strong>{editingTemplate.title}</strong>
                    <button type="button" onClick={closeCreatorPage}>取消修改</button>
                  </div>
                ) : null}
                {editingDraftId && !editingTemplate ? (
                  <div className="game-drafting-title">
                    <span>草稿</span>
                    <strong>{draft.title.trim() || drafts.find(item => item.id === editingDraftId)?.title || "未命名草稿"}</strong>
                  </div>
                ) : null}
                <div className="game-studio-panel">
                  <h3>製作說明</h3>
                  <p className="game-studio-hint">檢視說明全文，把它和你的遊戲想法一起交給創作助手。生成一份完整 HTML 後，上傳或貼上到下方即可發布。</p>
                  <div className="game-studio-actions">
                    <button type="button" className="game-soft-wide-button" onClick={() => setCreatorGuideOpen(open => !open)}>
                      <FileText size={14} />
                      {creatorGuideOpen ? "收起製作說明" : "檢視製作說明"}
                    </button>
                  </div>
                  {creatorGuideOpen ? (
                    <div className="game-guide-box">
                      <textarea className="game-guide-text" value={GAME_CREATOR_GUIDE_MD} rows={16} readOnly spellCheck={false} />
                      <div className="game-studio-actions game-guide-actions">
                        <button type="button" className="game-soft-wide-button" onClick={() => void copyCreatorGuide()}><Copy size={14} /> 複製全文</button>
                      </div>
                    </div>
                  ) : null}
                </div>
                <div className="game-studio-panel">
                  <h3>遊戲檔案</h3>
                  <label>遊戲標題<input value={draft.title} onChange={event => updateDraft("title", event.target.value)} /></label>
                  <div className="game-meta-row">
                    <label className="game-play-note-field">食用須知<textarea value={draft.playNote} rows={6} placeholder="像發帖一樣寫給玩家看的說明、推薦玩法、注意事項。它會顯示在列表卡片和遊戲詳情裡。" onChange={event => updateDraft("playNote", event.target.value)} /></label>
                    <div className="game-cover-field">
                      <span>遊戲封面</span>
                      <div className={`game-cover-frame ${draft.coverImage ? "has-image" : ""}`}>
                        <div className="game-cover-preview-window">
                          {draft.coverImage ? (
                            <img src={draft.coverImage} alt="" />
                          ) : (
                            <button
                              type="button"
                              className="game-cover-upload"
                              onClick={() => coverFileInputRef.current?.click()}
                            >
                              <Upload size={14} />
                              上傳封面
                            </button>
                          )}
                        </div>
                        {draft.coverImage ? (
                          <button
                            type="button"
                            className="game-cover-remove"
                            aria-label="刪除遊戲封面"
                            onClick={() => setCoverDeleteConfirmOpen(true)}
                          >
                            <X size={15} strokeWidth={3} />
                          </button>
                        ) : null}
                      </div>
                      <input
                        ref={coverFileInputRef}
                        className="game-file-input"
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        aria-label="上傳遊戲封面"
                        onChange={event => {
                          const file = event.currentTarget.files?.[0] ?? null;
                          event.currentTarget.value = "";
                          void uploadCoverFile(file);
                        }}
                      />
                    </div>
                  </div>
                  <div className="game-tag-picker" role="group" aria-label="遊戲標籤">
                    <span>標籤</span>
                    <div>
                      {GAME_ALLOWED_TAGS.map(tag => {
                        const active = parseAllowedGameTags(draft.tagsText).includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            className={active ? "is-active" : ""}
                            aria-pressed={active}
                            onClick={() => toggleDraftTag(tag)}
                          >
                            #{tag}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <div className="game-studio-panel">
                  <h3>單檔案 HTML</h3>
                  <p className="game-studio-hint">可以直接上傳完整 HTML，也可以手動貼上。</p>
                  <input
                    ref={htmlFileInputRef}
                    className="game-file-input"
                    type="file"
                    accept=".html,.htm,.json,text/html,application/json"
                    aria-label="上傳 HTML 或草稿檔案"
                    onChange={event => {
                      const file = event.currentTarget.files?.[0] ?? null;
                      event.currentTarget.value = "";
                      void uploadGameHtmlFile(file);
                    }}
                  />
                  <div className="game-html-import">
                    <button type="button" className="game-soft-wide-button" onClick={() => htmlFileInputRef.current?.click()}><Upload size={14} /> 上傳 HTML / 草稿</button>
                  </div>
                  <textarea value={draft.gameHtml} rows={18} spellCheck={false} onChange={event => updateDraft("gameHtml", event.target.value)} />
                </div>
                <div className="game-studio-panel game-anonymous-section">
                  <h3>匿名發布</h3>
                  <label className="game-studio-check game-studio-switch game-anonymous-publish">
                    <input
                      type="checkbox"
                      checked={publishAnonymously}
                      onChange={event => {
                        anonymousTouchedRef.current = true;
                        setPublishAnonymously(event.target.checked);
                      }}
                    />
                    <span>
                      <strong>匿名發布</strong>
                      <em>勾選後，本次發布會顯示為匿名，不使用創作工坊設定的暱稱和頭像。</em>
                    </span>
                  </label>
                </div>
                <div className="game-studio-panel">
                  <h3>高階遊戲權限</h3>
                  <label className="game-studio-check game-studio-switch game-advanced-permission-switch">
                    <input type="checkbox" checked={draft.allowExternalControl} onChange={event => updateDraft("allowExternalControl", event.target.checked)} />
                    <span>
                      <strong>啟用高階遊戲權限</strong>
                      <em>如果 HTML 需要讀取角色包、呼叫模型或寫入遊戲記憶，請開啟。接收方每次啟動前都會看到風險確認。</em>
                    </span>
                  </label>
                </div>
                <div className="game-studio-panel game-publish-actions-panel">
                  <div className="game-studio-actions">
                    <button type="button" onClick={localTestDraft}><Play size={14} /> 本機測試</button>
                    <button type="button" onClick={saveDraft}><Archive size={14} /> 存草稿</button>
                    <button type="button" className="is-primary" disabled={publishing || Boolean(editingImportedFrom)}
                      title={editingImportedFrom ? "集市匯入的作品只能本機試玩" : undefined}
                      onClick={() => void publishDraft()}>
                      <Send size={14} />
                      {editingImportedFrom ? "集市作品·不可發布" : publishing ? "同步中" : editingTemplate ? "儲存修改" : editingDraftLinked ? "更新發布" : "發布共享"}
                    </button>
                  </div>
                  {editingImportedFrom && (
                    <p className="game-studio-hint">這是從資源集市匯入的作品，可以本機試玩、改著自己用，但不能發布到共享大廳。</p>
                  )}
                </div>
                {/* 角色槽位屬於舊的模板級選人通路（現行做法是遊戲 HTML 內自行選人），
                    入口不再對新草稿開放；僅在編輯已帶槽位的存量作品時顯示以保持相容。 */}
                {keepRoleSlots || parseGameRoleSlots(draft.roleSlotsText).length > 0 ? (
                  <details className="game-advanced-details" open={advancedStudioOpen} onToggle={event => setAdvancedStudioOpen(event.currentTarget.open)}>
                    <summary>進階設定：角色槽位與獨立選擇頁（舊版相容）</summary>
                    <div className="game-studio-panel">
                      <h3>角色槽位 JSON</h3>
                      <p className="game-studio-hint">該作品使用了舊版角色槽位機制，此處保留編輯能力。清空為 [] 後將改為遊戲內自行選人。</p>
                      <textarea value={draft.roleSlotsText} rows={10} spellCheck={false} onChange={event => {
                        setKeepRoleSlots(true);
                        updateDraft("roleSlotsText", event.target.value);
                      }} />
                      {roleSlotsProblem(draft.roleSlotsText) ? <p className="game-studio-hint" role="alert">{roleSlotsProblem(draft.roleSlotsText)}</p> : null}
                    </div>
                    <div className="game-studio-panel">
                      <h3>獨立角色選擇 HTML</h3>
                      <p className="game-studio-hint">只有上方角色槽位不為空時才會使用。</p>
                      <textarea value={draft.pickerHtml} rows={12} spellCheck={false} onChange={event => updateDraft("pickerHtml", event.target.value)} />
                    </div>
                  </details>
                ) : null}
              </>
            ) : null}
          </section>
        ) : null}
      </main>

      {!selectedTemplate && !creatorPageOpen && mainView === "studio" ? (
        <button type="button" className="game-studio-fab" aria-label="新建遊戲" onClick={openCreatorPage}>
          <Plus size={26} strokeWidth={2.6} />
        </button>
      ) : null}

      {!selectedTemplate && !creatorPageOpen && !browseShowing ? (
        <nav className="gh-nav" aria-label="遊戲導航">
          <div style={{ "--at": Math.max(0, GAME_MAIN_TABS.findIndex(tab => tab.id === mainView)) } as CSSProperties}>
            {GAME_MAIN_TABS.map(tab => {
              const active = mainView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMainView(tab.id)}
                >
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      ) : null}

      {selectedTemplate ? renderTemplateDetailBottomBar(selectedTemplate) : null}

      {notice ? (
        <div key={notice.id} className={`game-toast game-toast--${notice.tone}`} role="status">
          <ErrorText text={notice.text} comeBack />
        </div>
      ) : null}

      {collectionPickerTemplate ? renderCollectionPickerModal(collectionPickerTemplate) : null}

      {profileEditorOpen ? (
        <div className="game-modal" role="presentation" onClick={closeProfileEditor}>
          <section
            className="game-modal-card game-modal-card--profile-editor"
            role="dialog"
            aria-modal="true"
            aria-label="編輯資料"
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <span>個人資料</span>
              </div>
              <button type="button" aria-label="關閉" disabled={profileSaving} onClick={closeProfileEditor}>
                <X size={18} />
              </button>
            </div>
            <div className="game-profile-editor">
              <input
                ref={avatarFileInputRef}
                className="game-file-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label="上傳頭像"
                onChange={event => {
                  const file = event.currentTarget.files?.[0] ?? null;
                  event.currentTarget.value = "";
                  void uploadProfileEditorAvatar(file);
                }}
              />
              <button
                type="button"
                className={`game-profile-editor-avatar ${profileDraftAvatar ? "has-image" : ""}`}
                onClick={() => avatarFileInputRef.current?.click()}
              >
                {profileDraftAvatar ? <img src={profileDraftAvatar} alt="" /> : <span>{initials(profileDraftName || state.displayName)}</span>}
                <em>上傳頭像</em>
              </button>
              <label>
                <span>暱稱</span>
                <input
                  value={profileDraftName}
                  maxLength={40}
                  placeholder="輸入遊戲大廳暱稱"
                  onChange={event => setProfileDraftName(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) void saveProfileEditor();
                  }}
                />
              </label>
            </div>
            <div className="game-modal-actions">
              <button type="button" disabled={profileSaving} onClick={closeProfileEditor}>取消</button>
              <button type="button" className="is-primary" disabled={profileSaving} onClick={() => void saveProfileEditor()}>
                {profileSaving ? "儲存中" : "儲存"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {coverDeleteConfirmOpen ? (
        <div
          className="game-modal"
          role="presentation"
          onClick={() => setCoverDeleteConfirmOpen(false)}
        >
          <section
            className="game-modal-card game-modal-card--cover-delete"
            role="dialog"
            aria-modal="true"
            aria-label="刪除遊戲封面"
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <span>DELETE</span>
                <strong>是否刪除該圖片</strong>
              </div>
              <button type="button" aria-label="關閉" onClick={() => setCoverDeleteConfirmOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <p className="game-delete-copy">刪除後會恢復為預設封面展示。</p>
            <div className="game-modal-actions">
              <button type="button" onClick={() => setCoverDeleteConfirmOpen(false)}>取消</button>
              <button type="button" className="is-danger" onClick={confirmDeleteCoverImage}>確認刪除</button>
            </div>
          </section>
        </div>
      ) : null}

      {communityErrorDialog ? (
        <div className="game-modal" role="presentation" onClick={() => setCommunityErrorDialog(null)}>
          <section
            className="game-modal-card"
            role="alertdialog"
            aria-modal="true"
            aria-label="雲端同步失敗"
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <span>SYNC</span>
                <strong>雲端同步失敗</strong>
              </div>
              <button type="button" aria-label="關閉" onClick={() => setCommunityErrorDialog(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="game-delete-copy">{communityErrorDialog}</p>
            <p className="game-delete-copy">本機草稿、已裝內容和本機測試不受影響；自己架設還沒設定雲端市場時可以用「匯入檔案」使用本機內容。</p>
            <div className="game-modal-actions">
              <button type="button" onClick={() => setCommunityErrorDialog(null)}>知道了</button>
            </div>
          </section>
        </div>
      ) : null}

      {commentMenu ? (
        <div
          className="game-comment-menu-overlay"
          role="presentation"
          onPointerDown={() => setCommentMenu(null)}
        >
          <div
            className="game-comment-menu"
            role="menu"
            style={{ left: commentMenu.x, top: commentMenu.y }}
            onPointerDown={event => event.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              className="game-comment-menu-btn"
              onClick={() => void handleCopyGameComment(commentMenu.comment)}
            >
              複製
            </button>
            {canDeleteGameComment(commentMenu.template, commentMenu.comment) ? (
              <button
                type="button"
                role="menuitem"
                className="game-comment-menu-btn is-danger"
                onClick={() => {
                  const { template, comment } = commentMenu;
                  setCommentMenu(null);
                  requestDeleteGameComment(template, comment);
                }}
              >
                刪除
              </button>
            ) : null}
            <button
              type="button"
              role="menuitem"
              className="game-comment-menu-btn"
              onClick={() => {
                const { comment } = commentMenu;
                setCommentMenu(null);
                setConfirmTask({
                  title: "舉報這則評論？",
                  message: "這則評論會送給管理員檢查，送出後不能收回。",
                  confirmLabel: "送出舉報",
                  run: () => {
                    void submitContentReport({
                      contentType: "game_comment",
                      contentId: comment.id,
                      preview: comment.content.slice(0, 200),
                      ownerId: comment.authorId || "",
                      ownerName: comment.authorName || "",
                    })
                      .then(() => showNotice("success", "已舉報，管理員會盡快處理"))
                      .catch(err => showNotice("error", err instanceof Error ? err.message : "舉報失敗"));
                  },
                });
              }}
            >
              舉報
            </button>
          </div>
        </div>
      ) : null}

      {confirmTask ? (
        <div className="game-modal" role="presentation" onClick={() => setConfirmTask(null)}>
          <section
            className="game-modal-card game-modal-card--comment-delete"
            role="alertdialog"
            aria-modal="true"
            aria-label={confirmTask.title}
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <strong>{confirmTask.title}</strong>
              </div>
              <button type="button" aria-label="關閉" onClick={() => setConfirmTask(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="game-delete-copy">{confirmTask.message}</p>
            <div className="game-modal-actions">
              <button type="button" onClick={() => setConfirmTask(null)}>取消</button>
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  setConfirmTask(null);
                  confirmTask.run();
                }}
              >
                {confirmTask.confirmLabel}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {commentDeleteTarget ? (
        <div
          className="game-modal"
          role="presentation"
          onClick={() => setCommentDeleteTarget(null)}
        >
          <section
            className="game-modal-card game-modal-card--comment-delete"
            role="dialog"
            aria-modal="true"
            aria-label="刪除評論"
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <span>DELETE</span>
                <strong>刪除這則評論？</strong>
              </div>
              <button type="button" aria-label="關閉" onClick={() => setCommentDeleteTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="game-delete-copy">
              刪除後不會再顯示在這個遊戲下面。
              {(commentsByGame[commentDeleteTarget.template.id] ?? []).some(item => item.parentId === commentDeleteTarget.comment.id)
                ? " 這則評論下的回覆也會一起刪除。"
                : ""}
            </p>
            <div className="game-modal-actions">
              <button type="button" onClick={() => setCommentDeleteTarget(null)}>取消</button>
              <button
                type="button"
                className="is-danger"
                disabled={Boolean(deletingCommentIds[commentDeleteTarget.comment.id])}
                onClick={() => void confirmDeleteGameComment()}
              >
                {deletingCommentIds[commentDeleteTarget.comment.id] ? "刪除中" : "確認刪除"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {deleteCollectionTarget ? (
        <div
          className="game-modal"
          role="presentation"
          onClick={() => setDeleteCollectionTarget(null)}
        >
          <section
            className="game-modal-card game-modal-card--delete-collection"
            role="dialog"
            aria-modal="true"
            aria-label="刪除收藏夾分類"
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <span>DELETE</span>
                <strong>刪除收藏夾分類？</strong>
              </div>
              <button type="button" aria-label="關閉" onClick={() => setDeleteCollectionTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <p className="game-delete-copy">
              是否刪除「{deleteCollectionTarget.name}」收藏夾分類及裡面的遊戲？
              {deleteCollectionTarget.games.length > 0 ? ` 確定後會一併從收藏櫃中刪除 ${deleteCollectionTarget.games.length} 個遊戲。` : ""}
            </p>
            <div className="game-modal-actions">
              <button type="button" onClick={() => setDeleteCollectionTarget(null)}>取消</button>
              <button type="button" className="is-danger" onClick={confirmDeleteCollectionFolder}>確定刪除</button>
            </div>
          </section>
        </div>
      ) : null}

      {collectionDeleteBlockedOpen ? (
        <div
          className="game-modal"
          role="presentation"
          onClick={() => setCollectionDeleteBlockedOpen(false)}
        >
          <section
            className="game-modal-card game-modal-card--delete-collection"
            role="dialog"
            aria-modal="true"
            aria-label="不能刪除收藏夾分類"
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <span>NOTICE</span>
                <strong>不能刪除這個櫃子</strong>
              </div>
              <button type="button" aria-label="關閉" onClick={() => setCollectionDeleteBlockedOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <p className="game-delete-copy">這個櫃子不能刪除，因為只剩下一個櫃子了噢~</p>
            <div className="game-modal-actions">
              <button type="button" className="is-primary" onClick={() => setCollectionDeleteBlockedOpen(false)}>我知道了</button>
            </div>
          </section>
        </div>
      ) : null}

      {newCollectionOpen ? (
        <div
          className="game-modal"
          role="presentation"
          onClick={() => {
            setNewCollectionOpen(false);
            setNewCollectionName("");
          }}
        >
          <section
            className="game-modal-card game-modal-card--collection"
            role="dialog"
            aria-modal="true"
            aria-label="新建櫃子"
            onClick={event => event.stopPropagation()}
          >
            <div className="game-modal-head">
              <div>
                <span>新建櫃子</span>
              </div>
              <button
                type="button"
                aria-label="關閉"
                onClick={() => {
                  setNewCollectionOpen(false);
                  setNewCollectionName("");
                }}
              >
                <X size={18} />
              </button>
            </div>
            <div className="game-collection-create">
              <label>
                <span>櫃子名稱</span>
                <input
                  value={newCollectionName}
                  maxLength={40}
                  placeholder="比如：約會小遊戲"
                  onChange={event => setNewCollectionName(event.target.value)}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) createCollectionFolder();
                  }}
                />
              </label>
              <p>建立後會出現在櫃子列表裡，之後可以把喜歡的遊戲整理進去。</p>
            </div>
            <div className="game-modal-actions">
              <button
                type="button"
                onClick={() => {
                  setNewCollectionOpen(false);
                  setNewCollectionName("");
                }}
              >
                取消
              </button>
              <button type="button" className="is-primary" onClick={createCollectionFolder}>建立櫃子</button>
            </div>
          </section>
        </div>
      ) : null}

      {sessions.map(session => {
        const isActive = session.key === activeKey;
        const askingAgain = session.held && session.returnStep === "permission";
        const askPermission = session.stage === "permission" || askingAgain;
        const sandbox = gameFrameSandbox(session.game.templateSnapshot, session.advancedAllowed);
        const abilities = askPermission ? workshopGameAbilities(session.game.templateSnapshot) : [];
        return (
        <div key={session.key} className={isActive ? "game-runtime-layer" : undefined} style={isActive ? undefined : { display: "none" }}>
          <div className="motion-curtain" data-way="lids" aria-hidden="true" />
          <section className={`game-runtime-card game-runtime-card--${askPermission ? "permission" : session.stage}`}>
            {!isActive ? null : askPermission ? (
              <div className="game-runtime-permission-top">
                <button type="button" aria-label="返回" onClick={closeRuntime}>
                  <BackIcon />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="game-runtime-floating-back"
                aria-label="返回"
                onClick={closeRuntime}
                style={backButtonStyle(session.titleBar)}
              >
                <BackIcon />
              </button>
            )}

            {askPermission ? (
              <div className="game-permission">
                <ShieldAlert size={34} />
                {abilities.length > 0 ? (
                  <>
                    <h2>這個遊戲需要你的允許</h2>
                    <p>按下允許後，它可以：</p>
                    {abilities.map(ability => <p key={ability}>{gameAbilityLabel(session.game.templateSnapshot, ability)}</p>)}
                    <span>允許一次就會記住，多用到別的才再問。</span>
                  </>
                ) : (
                  <>
                    <h2>高階遊戲權限確認</h2>
                    <p>該遊戲使用高階遊戲權限，可能控制目前頁面顯示、播放音訊、存取這部裝置上的頁面資料、讀取你選擇角色的提示詞包，並把關鍵遊戲結果寫入角色記憶。請僅執行可信作者的遊戲。</p>
                    <span>本次授權只對目前開啟的遊戲生效；關閉後再次開啟仍會重新詢問。</span>
                  </>
                )}
                <div className="game-permission-actions">
                  <button type="button" onClick={closeRuntime}>取消</button>
                  <button type="button" className="is-primary" onClick={confirmAdvancedPermission}>允許並繼續</button>
                </div>
              </div>
            ) : null}

            {session.stage === "picker" ? (
              <GameIframe
                key={`${session.game.localId}-picker-${session.advancedAllowed ? "advanced" : "safe"}`}
                title={`${session.game.templateSnapshot.title} 角色選擇`}
                html={session.game.templateSnapshot.pickerHtml}
                sandbox={sandbox}
                paused={session.held}
                hidden={askingAgain}
                onBridgeRequest={(action, payload, rearm) => handleBridgeRequest(session.key, action, payload, rearm)}
              />
            ) : null}

            {session.stage === "game" ? (
              <GameIframe
                key={`${session.game.localId}-game-${session.advancedAllowed ? "advanced" : "safe"}`}
                title={`${session.game.templateSnapshot.title} 遊戲`}
                html={session.game.templateSnapshot.gameHtml}
                sandbox={sandbox}
                paused={session.held}
                hidden={askingAgain}
                onBridgeRequest={(action, payload, rearm) => handleBridgeRequest(session.key, action, payload, rearm)}
                registerEventSender={isActive ? registerGameEventSender : undefined}
              />
            ) : null}
            {isActive && session.held && session.returnStep === "failed" ? (
              <div className="game-modal" role="presentation">
                <section className="game-modal-card game-modal-card--comment-delete" role="alertdialog" aria-modal="true" aria-label="離開後那次沒有寫成">
                  <div className="game-modal-head">
                    <div>
                      <strong>離開後那次沒有寫成</strong>
                    </div>
                  </div>
                  <p className="game-delete-copy">{[...new Set(session.desk.failures())].join("\n")}</p>
                  <p className="game-delete-copy">重試會再叫一次模型；不重試就照遊戲自己的方式接下去。</p>
                  <div className="game-modal-actions">
                    <button type="button" onClick={() => answerFailedCall(false)}>不重試</button>
                    <button type="button" className="is-primary" onClick={() => answerFailedCall(true)}>重試</button>
                  </div>
                </section>
              </div>
            ) : null}
          </section>
        </div>
        );
      })}
    </div>
  );
}
