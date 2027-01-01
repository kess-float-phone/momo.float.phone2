"use client";
import { groupSpeakBlock } from "@/lib/group-admin";
import { BackIcon } from "@/components/ui/back-icon";
import { storyPhoneGroup, type StoryPhonePick } from "@/lib/story-phone-group";
import { isReadingDiscussMessage } from "@/lib/chat-storage";
import { noticeView, withActorName, withDeliveryNote } from "@/lib/chat-line-notes";
import { ChatNoticeLine } from "@/components/chat/chat-notice-line";
import { directMessageBody, isPromptHiddenChatMessage } from "@/lib/short-term-assembler";
import { settleSessionMemory } from "@/lib/chat-memory-settle";
import { LLM_CUT_MESSAGES, llmResumeInstruction } from "@/lib/llm-cut";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AlertCircle } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { RewriteReason } from "@/components/ui/rewrite-reason";
import { failureToRetry, openReplyFailures, pushReplyFailure } from "@/lib/reply-failure";
import { formatFailureLine } from "@/lib/usage-log";
import { STORY_PHONE_TRANSCRIPT_PREFIX, isStoryFailureNotice, storyRetryPlan, withoutTrailingFailures } from "@/lib/story-failure";
import {
  BookOpenIcon,
  PaperAirplaneIcon,
  StopIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";

/** 書頁上的細線圖示：返回、更多、目錄、朗讀、傳送 */
function LineIcon({ name, size = 22 }: { name: "back" | "list" | "sound" | "send"; size?: number }) {
  const paths = {
    back: <path d="M15 4.5 7.5 12l7.5 7.5" />,
    list: <path d="M8.5 6h12M8.5 12h12M8.5 18h12M3.6 6h.9M3.6 12h.9M3.6 18h.9" />,
    sound: <path d="M2.6 9.2h3.6l5-4v13.6l-5-4H2.6zM14.8 9a4.4 4.4 0 0 1 0 6M17.8 6.4a8.2 8.2 0 0 1 0 11.2" />,
    send: <path d="M20.8 3.4 3 10.6l6.6 3.2 3.4 6.8zM20.8 3.4 9.6 13.8" />,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

function MoreIcon() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="4.5" cy="12" r="1.35" /><circle cx="12" cy="12" r="1.35" /><circle cx="19.5" cy="12" r="1.35" />
    </svg>
  );
}

function MiniPhoneIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.6" stroke="currentColor" strokeWidth="1.8" />
      <path d="M10 5h4M10.7 18.6h2.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { Avatar } from "@/components/ui/primitives";
import { usePageDraft } from "@/lib/use-page-draft";
import { StoryHtmlRenderer, type StoryVoiceSegment } from "@/components/ui/story-html-renderer";
import { senderNameNow } from "@/lib/group-sender-name";
import { userPronouns } from "@/lib/user-pronouns";
import { stripStoryAccents } from "@/lib/story-accent";
import { storyProseOf } from "@/lib/story-continuity";
import { readStoryVoiceSegments, storySpeechText } from "@/lib/story-voice-groups";
import { StorySettingsPage, type StorySettingsView, STORY_DEFAULT_STATUS_RENDER, STORY_DEFAULT_THEATER_RENDER } from "@/components/story/story-settings-page";
import { loadCharacters } from "@/lib/character-storage";
import { allHiddenIn, visibleCharacters } from "@/lib/character-view";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { maybeRunSummarization } from "@/lib/memory-summarizer";
import { incrementEventCounter } from "@/lib/memory-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import {
  generateStoryCompletion,
  getStoryRenderSignature,
  rebuildStorySessionRenderCache,
} from "@/lib/story-engine";
import {
  createOrGetStorySession,
  createStoryGroup,
  deleteStoryGroup,
  deleteStorySessions,
  getStorySessionOwnerKey,
  hydrateStoryStorage,
  isStoryHydrated,
  loadStoryGroups,
  storyJustLaunched,
  loadStoryHideSpoilers,
  saveStoryHideSpoilers,
  loadStoryMessages,
  loadStorySessions,
  loadStorySessionsForOwner,
  loadStorySchemeRepository,
  pushStoryMessage,
  resolveActiveQuickInputScheme,
  saveStorySchemeRepository,
  STORY_DEFAULT_QUICK_INPUT_OPTIONS,
  STORY_SCHEME_REPO_EVENT,
  deleteStoryMessage,
  deleteStoryMessagesFrom,
  loadStoryMessagesFrom,
  replaceStoryMessages,
  editStoryMessage,
  type StoryMessage,
  type StorySchemeRepository,
  type StorySession,
  updateStorySession,
  updateStoryGroup,
  type StoryCharacterSettings,
  type StoryGroup,
  type StoryOwnerType,
} from "@/lib/story-storage";
import { createOrGetSession, deleteChatMessagesByIds, hydrateChatStorage, loadChatMessages, loadChatSessions, markChatSessionRead, pushChatMessage, type ChatMessage } from "@/lib/chat-storage";
import { flattenCompletionResult, generateChatCompletion } from "@/lib/chat-engine";
import { generateGroupChatCompletion } from "@/lib/group-chat-engine";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { STORY_CSS_EXAMPLE } from "@/lib/css-examples";
import { applyEditOutputRegex } from "@/lib/llm-prompt-assembler";
import { MacroEngine } from "@/lib/macro-engine";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { downloadFile } from "@/lib/download-utils";
import {
  playAudioBlobViaMediaElement,
  resolveVoiceConfig,
  synthesizeSpeech,
  unlockAudioPlayback,
} from "@/lib/tts-service";
import { isCauseDeleted, GENERATION_OTHER_TAB_MESSAGE, GenerationBusyError, claimAcrossTabs, isAccidentalStop } from "@/lib/generation-runs";
import { StoryClothCover } from "./story-cloth-cover";
import { StoryScriptPages, type StorySheet } from "./story-script-pages";
import { StoryShelf } from "./story-shelf";
import { storyCastKey, storyCasts, storyChapterOf, storyChapters, storyPlainText, storyShelfBooks, type StoryCast, type StoryShelfBook } from "@/lib/story-shelf";
import { splitStoryAsides } from "@/lib/story-file";
import { storyScriptBook, storyScriptOpening, type StoryScriptState } from "@/lib/story-scripts";
import { beginGenerationJournal, takeRecoveredInput } from "@/lib/generation-journal";

type StoryAppProps = {
  onClose: () => void;
};

type StoryGenerationRun = {
  runId: string;
  controller: AbortController;
  startedAt: number;
  /** 接著哪一段寫的；那段被刪掉就不寫了。自動開場沒有 */
  asked?: string[];
};

/** 某一頁的劇情寫完（成功或失敗）：離開過再回來的畫面靠這個重新載入 */
const STORY_GENERATION_DONE_EVENT = "story-generation-done";

const activeStoryGenerationRuns = new Map<string, StoryGenerationRun>();
const storyVoiceCache = new Map<string, Blob>();
const STORY_VOICE_CACHE_LIMIT = 24;
const STORY_ACTIVE_CHARACTER_KEY = "story-last-active-character-id";
const STORY_ACTIVE_TARGET_KEY = "story-last-active-target-v1";
const STORY_ACTIVE_PAGE_MAP_KEY = "story-active-page-map-v1";
const DEFAULT_AUTO_READING_SPEED = 36;

registerKvMigration(STORY_ACTIVE_CHARACTER_KEY);
registerKvMigration(STORY_ACTIVE_TARGET_KEY);
registerKvMigration(STORY_ACTIVE_PAGE_MAP_KEY);

type StoryActiveTarget = { ownerType: StoryOwnerType; ownerId: string };

function loadStoryActivePageMap(): Record<string, string> {
  try {
    const parsed = JSON.parse(kvGet(STORY_ACTIVE_PAGE_MAP_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

function saveStoryActivePage(ownerKey: string, sessionId: string): void {
  kvSet(STORY_ACTIVE_PAGE_MAP_KEY, JSON.stringify({ ...loadStoryActivePageMap(), [ownerKey]: sessionId }));
}

function loadStoryActiveTarget(): StoryActiveTarget | null {
  try {
    const parsed = JSON.parse(kvGet(STORY_ACTIVE_TARGET_KEY) || "null") as StoryActiveTarget | null;
    if (!parsed || (parsed.ownerType !== "single" && parsed.ownerType !== "group") || !parsed.ownerId) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 成對符號的正中間；一個字、一個表情就放在它後面，不切進表情裡 */
function storyMiddleOf(option: string): number {
  const chars = typeof Intl !== "undefined" && "Segmenter" in Intl ? Array.from(new Intl.Segmenter("zh-Hant", { granularity: "grapheme" }).segment(option), (part) => part.segment) : Array.from(option);
  return chars.slice(0, Math.ceil(chars.length / 2)).join("").length;
}

function cacheStoryVoice(key: string, blob: Blob) {
  if (storyVoiceCache.has(key)) storyVoiceCache.delete(key);
  storyVoiceCache.set(key, blob);
  while (storyVoiceCache.size > STORY_VOICE_CACHE_LIMIT) {
    const oldest = storyVoiceCache.keys().next().value;
    if (!oldest) break;
    storyVoiceCache.delete(oldest);
  }
}

/** 等的時候這條分線可能已經刪掉：刪掉的不再寫東西進去 */
const storySessionExists = (sessionId: string): boolean => loadStorySessions().some((session) => session.id === sessionId);

function createStoryGenerationRun(sessionId: string, asked?: string[]): StoryGenerationRun {
  activeStoryGenerationRuns.get(sessionId)?.controller.abort();
  const run = {
    runId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    controller: new AbortController(),
    startedAt: Date.now(),
    asked,
  };
  activeStoryGenerationRuns.set(sessionId, run);
  return run;
}

function isStoryGenerationRunActive(sessionId: string, runId: string): boolean {
  const run = activeStoryGenerationRuns.get(sessionId);
  return Boolean(run && run.runId === runId && !run.controller.signal.aborted);
}

function finishStoryGenerationRun(sessionId: string, runId: string): boolean {
  const run = activeStoryGenerationRuns.get(sessionId);
  if (!run || run.runId !== runId) return false;
  activeStoryGenerationRuns.delete(sessionId);
  window.dispatchEvent(new CustomEvent(STORY_GENERATION_DONE_EVENT, { detail: { sessionId } }));
  return true;
}

/** 同時開兩個分頁時同一頁劇情只送一次 */
async function generateStoryOnce(sessionId: string, ...args: Parameters<typeof generateStoryCompletion>): ReturnType<typeof generateStoryCompletion> {
  const release = await claimAcrossTabs(`story:${sessionId}`, { ask: true });
  if (!release) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
  const journal = beginGenerationJournal("story", sessionId);
  try {
    return await generateStoryCompletion(...args);
  } finally {
    journal.end();
    release();
  }
}

function cancelStoryGenerationRun(sessionId: string): boolean {
  const run = activeStoryGenerationRuns.get(sessionId);
  if (!run) return false;
  run.controller.abort();
  activeStoryGenerationRuns.delete(sessionId);
  return true;
}

/** 他這次只在心裡想、沒說出口：想的留在內心欄，不當成傳出來的訊息 */
const onlyInner = (parsed: ReturnType<typeof parseAIResponse>): boolean => Boolean(parsed.innerMonologue || parsed.statusPanel);

function isAbortLikeError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error) return error.name === "AbortError" || /aborted|abort/i.test(error.message);
  return false;
}

function formatStoryTime(iso: string): string {
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const CSS_EXAMPLE = STORY_CSS_EXAMPLE;
const STORY_THEMES = [
  { id: "paper", color: "#f6f4f1", name: "紙白" },
  { id: "warm", color: "#f3eadc", name: "手帳" },
  { id: "night", color: "#4d2e2b", name: "夜讀" },
  { id: "ink", color: "#ffffff", name: "水墨" },
  { id: "rose", color: "#f6e3e8", name: "玫瑰" },
  { id: "sage", color: "#e6ebdd", name: "青苔" },
] as const;

function getStoryPreview(messages: StoryMessage[]): string {
  const last = messages[messages.length - 1];
  if (!last) return "從這裡開始新的劇情。";
  const source = last.renderedContent || last.rawContent || "";
  // Strip HTML tags and collapse whitespace for preview text
  const text = source.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.slice(0, 60) || "繼續上次的場景。";
}

function resizeStoryComposerTextarea(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  // scrollHeight 不含上下的透明邊框，補回來
  el.style.height = Math.min(el.scrollHeight + el.offsetHeight - el.clientHeight, 120) + "px";
}

type StoryComposerAppendRequest = {
  id: number;
  text: string;
};

const STORY_GENERATION_STATUS = ["整理場景", "續寫劇情", "打磨對白", "寫入故事"];
const STORY_BOOK_ART = "/art/story/book.webp";
const STORY_BOOK_ART_DARK = "/art/story/book-dark-read.webp";
/** 底圖是 1290×2795、置中鋪滿；書頁上緣在圖上的高度，正文從這裡往下排 */
const STORY_ART = { width: 1290, height: 2795, dayEdge: 246 };
/** 夜晚的書：左右、裝訂線、紙邊跟白天那張同一組數字，只有書頁上緣停在標題列正下方，標題列整條留在爐火上 */
const STORY_NIGHT = { height: 2953, edge: 404, gap: 6 };
/** 夜晚的設定、書架、目錄：舊的那張書放大到 118%，平常往上收 19.5%；書頁上緣在圖上的高度 */
const STORY_PAPER = { zoom: 1.18, shift: 0.195, edge: 340, gap: 8 };
/** 底圖是 center / cover：把倍率和書頁邊緣落在畫面的哪裡交給 CSS。書架、書頁、劇本頁共用 */
function placeStoryArt(shell: HTMLElement): void {
  const scale = Math.max(shell.clientWidth / STORY_ART.width, shell.clientHeight / STORY_ART.height);
  const top = (shell.clientHeight - STORY_ART.height * scale) / 2;
  shell.style.setProperty("--story-edge-day", `${Math.round(top + STORY_ART.dayEdge * scale)}px`);
  const header = shell.querySelector<HTMLElement>(":scope > .story-shell-inner > .story-header");
  const paperScale = (shell.clientWidth * STORY_PAPER.zoom) / STORY_ART.width;
  const title = header ?? shell.querySelector<HTMLElement>(".story-settings-header");
  const headerBottom = title ? title.offsetTop + title.offsetHeight : 0;
  // 比較矮的螢幕書會被收得太上面，書頁上緣穿過標題：最多只收到標題列正下方
  const paperTop = Math.max((shell.clientHeight - STORY_ART.height * paperScale) * STORY_PAPER.shift, headerBottom - STORY_PAPER.gap - STORY_PAPER.edge * paperScale);
  shell.style.setProperty("--story-paper-top", `${paperTop}px`);
  if (!header) return;
  const nightTop = headerBottom - STORY_NIGHT.gap;
  shell.style.setProperty("--story-night-top", `${nightTop}px`);
  shell.style.setProperty("--story-night-pos", `50% ${nightTop - STORY_NIGHT.edge * scale}px`);
  shell.style.setProperty("--story-night-size", `${STORY_ART.width * scale}px ${STORY_NIGHT.height * scale}px`);
}
/** 開書的翻頁只在這次打開 Float 的第一次播 */
let storyBookOpened = false;

/** 第幾章用中文數字，跟書上一樣 */
function chapterNumber(n: number): string {
  const digits = "零一二三四五六七八九";
  if (n < 10) return digits[n];
  if (n >= 100) return String(n);
  return `${n < 20 ? "" : digits[Math.floor(n / 10)]}十${n % 10 ? digits[n % 10] : ""}`;
}

/** 「夜讀」不管系統深淺都用夜晚的書；「紙白」跟著系統；其他配色是她自己挑的淺色紙，深色模式也不換 */
function StoryBookArt({ theme }: { theme: string }) {
  if (theme === "night") return <ArtBackdrop className="story-book-art" src={STORY_BOOK_ART_DARK} darkSrc={STORY_BOOK_ART_DARK} />;
  return <ArtBackdrop className="story-book-art" src={STORY_BOOK_ART} darkSrc={theme === "paper" ? STORY_BOOK_ART_DARK : undefined} />;
}

/** 使用者的自訂 CSS 自己畫了背景：照她的，不蓋上書頁 */
function customCssHasBackground(css?: string): boolean {
  const source = (css || "").replace(/\/\*[\s\S]*?\*\//g, "");
  return /--c-story-bg-|\.story-(?:app-shell|shell-inner|stage|stage-inner)\b[^{}]*\{[^}]*background/.test(source);
}

const STORY_INITIAL_LOAD = 10;
const STORY_LOAD_MORE_COUNT = 10;

/** 夾在書頁右上的封面：只有換過劇情頭像才放圖，不然燙角色名第一個字 */
function StoryCoverPlate({ image, name }: { image?: string; name: string }) {
  return <div className="story-meta-cover"><StoryClothCover image={image} name={name} /></div>;
}

function StoryGeneratingIndicator({
  characterName,
  avatar,
}: {
  characterName: string;
  avatar?: string;
}) {
  const [statusIndex, setStatusIndex] = useState(0);
  const status = STORY_GENERATION_STATUS[statusIndex % STORY_GENERATION_STATUS.length];

  useEffect(() => {
    const timer = window.setInterval(() => {
      setStatusIndex((index) => (index + 1) % STORY_GENERATION_STATUS.length);
    }, 1400);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <article className="story-row" data-role="assistant">
      <div className="story-msg-head">
        <div className="story-avatar-wrap">
          <Avatar src={avatar || undefined} name={characterName} size="md" />
        </div>
        <div className="story-msg-meta">
          <span className="story-msg-name">{characterName}</span>
          <span className="story-msg-time story-generating-head">{status}</span>
        </div>
      </div>
      <div className="story-bubble-wrap">
        <div className="story-bubble story-generating-bubble" aria-label="正在生成劇情">
          <span className="story-generating-copy">{status}</span>
          <span className="story-generating-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      </div>
    </article>
  );
}

const StoryComposer = memo(function StoryComposer({
  draftKey,
  isGenerating,
  appendRequest,
  onOpenCatalog,
  voiceEnabled,
  voicePlaying,
  voiceProgress,
  onSend,
  onContinue,
  autoReadingEnabled,
  autoReading,
  currentReadExpanded,
  canAutoRead,
  onToggleAutoReading,
  onCurrentReadControl,
  onStop,
  onPlayNext,
  quickInputEnabled,
  quickInputOptions,
  quickInputCursor,
}: {
  draftKey: string;
  isGenerating: boolean;
  appendRequest: StoryComposerAppendRequest | null;
  onOpenCatalog: () => void;
  voiceEnabled: boolean;
  voicePlaying: boolean;
  voiceProgress: { current: number; total: number };
  onSend: (text: string) => boolean;
  onContinue: () => void;
  autoReadingEnabled: boolean;
  autoReading: boolean;
  currentReadExpanded: boolean;
  canAutoRead: boolean;
  onToggleAutoReading: () => void;
  onCurrentReadControl: () => void;
  onStop: () => void;
  onPlayNext: () => void;
  quickInputEnabled: boolean;
  quickInputOptions: string[];
  quickInputCursor: "left" | "middle" | "right";
}) {
  // 開設定、目錄、選擇角色時輸入區會卸載：打到一半的字回來還在
  const [draft, setDraft] = usePageDraft<string>(`story:${draftKey}`, "");
  const [quickPanelOpen, setQuickPanelOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  // 從設定、目錄回來會重新掛載：回來前就處理過的插入請求不再插一次
  const lastAppendIdRef = useRef<number | null>(appendRequest?.id ?? null);
  // 記錄輸入框最近一次選區/游標：點快捷選項時按鈕會搶走焦點，
  // 這時 selectionStart 已經不可靠，用這個 ref 兜底
  const lastSelectionRef = useRef<{ start: number; end: number } | null>(null);

  const rememberSelection = (el: HTMLTextAreaElement) => {
    lastSelectionRef.current = { start: el.selectionStart, end: el.selectionEnd };
  };

  const insertQuickOption = (option: string) => {
    const sel = lastSelectionRef.current;
    const start = Math.min(sel ? sel.start : draft.length, draft.length);
    const end = Math.max(start, Math.min(sel ? sel.end : draft.length, draft.length));
    const nextDraft = draft.slice(0, start) + option + draft.slice(end);
    // 游標落點：左邊=插入內容之前；中間=成對符號正中（單字元視作末尾）；右邊=插入內容之後
    const caretOffset = quickInputCursor === "left"
      ? 0
      : quickInputCursor === "right"
        ? option.length
        : storyMiddleOf(option);
    const caret = start + caretOffset;
    setDraft(nextDraft);
    lastSelectionRef.current = { start: caret, end: caret };
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      resizeStoryComposerTextarea(textarea);
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(caret, caret);
    });
  };

  useEffect(() => {
    if (!appendRequest || appendRequest.id === lastAppendIdRef.current) return;
    lastAppendIdRef.current = appendRequest.id;
    setDraft(prev => prev + appendRequest.text);
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      resizeStoryComposerTextarea(textarea);
      textarea.focus();
    });
  }, [appendRequest]);

  // 正文在輸入區上緣淡出：輸入區長高（多行、快捷面板）時把高度交給 CSS
  useLayoutEffect(() => {
    const root = rootRef.current;
    const shell = root?.closest<HTMLElement>(".story-app-shell");
    if (!root || !shell) return;
    const sides = { width: 0, height: 0 };
    const sync = () => {
      shell.style.setProperty("--story-composer-h", `${root.offsetHeight}px`);
      placeStoryArt(shell);
      // 正文的左右只跟寬度走：打字時鍵盤把畫面變矮，字不能跟著重新換行
      if (sides.width !== shell.clientWidth) { sides.width = shell.clientWidth; sides.height = 0; }
      sides.height = Math.max(sides.height, shell.clientHeight);
      const sideUnit = Math.max(sides.width / STORY_ART.width, sides.height / STORY_ART.height);
      shell.style.setProperty("--story-side-unit", `${sideUnit}px`);
      shell.style.setProperty("--story-side-x", `${(sides.width - STORY_ART.width * sideUnit) / 2}px`);
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(root, { box: "border-box" });
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (textareaRef.current?.value) resizeStoryComposerTextarea(textareaRef.current);
  }, []);

  const submit = () => {
    if (isGenerating) {
      onStop();
      return;
    }
    const text = draft.trim();
    if (!text) return;
    // 沒收下（還在寫上一段）：字留在框裡
    if (onSend(text) === false) return;
    setDraft("");
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (textarea) resizeStoryComposerTextarea(textarea);
    });
  };

  return (
    <div ref={rootRef} className="story-composer" data-quick-input={quickInputEnabled ? "true" : undefined}>
      {quickInputEnabled && quickPanelOpen && quickInputOptions.length > 0 ? (
        <div className="story-quick-panel" role="toolbar" aria-label="快捷輸入面板">
          {quickInputOptions.map((option, index) => (
            <button
              key={`${index}-${option}`}
              type="button"
              className="story-quick-chip"
              onClick={() => insertQuickOption(option)}
            >
              {option}
            </button>
          ))}
        </div>
      ) : null}
      <div className="story-composer-tools">
      <div className="story-composer-tools-scroll">
      <button type="button" className="story-catalog-btn" onClick={onOpenCatalog}>
        <LineIcon name="list" size={19} /><span>目錄</span>
      </button>
      <button
        type="button"
        className="story-sequence-play"
        data-enabled={voiceEnabled ? "true" : undefined}
        data-playing={voicePlaying ? "true" : undefined}
        onClick={onPlayNext}
        disabled={voicePlaying}
        aria-label="播放下一句角色對白"
        title="播放下一句"
      >
        <LineIcon name="sound" size={22} /><span>朗讀</span>
        {voiceProgress.total > 0 ? (
          <small>{voiceProgress.current}/{voiceProgress.total}</small>
        ) : null}
      </button>
      {quickInputEnabled ? (
        <button
          type="button"
          className="story-quick-input-btn"
          data-open={quickPanelOpen ? "true" : undefined}
          onClick={() => setQuickPanelOpen((open) => !open)}
          aria-expanded={quickPanelOpen}
          aria-label={quickPanelOpen ? "收起快捷輸入面板" : "展開快捷輸入面板"}
        >
          輸入
        </button>
      ) : null}
      {autoReadingEnabled ? (
        <>
          <button
            type="button"
            className="story-auto-read-btn"
            data-reading={autoReading ? "true" : undefined}
            onClick={onToggleAutoReading}
            disabled={!autoReading && !canAutoRead}
            aria-label={autoReading ? "停止自動閱讀" : "從最新角色訊息開始自動閱讀"}
          >
            {autoReading ? "停止" : "自動"}
          </button>
          <button
            type="button"
            className="story-current-read-btn"
            data-expanded={currentReadExpanded ? "true" : undefined}
            onClick={onCurrentReadControl}
            disabled={!canAutoRead}
            aria-label={currentReadExpanded ? "從目前位置開始自動閱讀" : "展開目前位置閱讀按鈕"}
            title="從目前位置開始閱讀"
          >
            <BookOpenIcon width={14} height={14} aria-hidden="true" />
            {currentReadExpanded ? <span>從目前位置開始閱讀</span> : null}
          </button>
        </>
      ) : null}
      </div>
      <button
        type="button"
        className="story-continue-btn"
        onClick={onContinue}
        disabled={isGenerating}
      >
        續寫
      </button>
      </div>
      <div className="story-composer-field">
      <textarea
        ref={textareaRef}
        rows={1}
        value={draft}
        onFocus={(event) => { resizeStoryComposerTextarea(event.currentTarget); rememberSelection(event.currentTarget); }}
        onSelect={(event) => rememberSelection(event.currentTarget)}
        onKeyUp={(event) => rememberSelection(event.currentTarget)}
        onChange={(event) => {
          setDraft(event.target.value);
          rememberSelection(event.currentTarget);
          resizeStoryComposerTextarea(event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder="接下來，你想說什麼？"
      />
      <button
        className={`story-send-btn${isGenerating ? " is-generating" : ""}`}
        onClick={submit}
        aria-label={isGenerating ? "停止劇情生成" : "傳送劇情輸入"}
        title={isGenerating ? "停止劇情生成" : "傳送劇情輸入"}
        disabled={!isGenerating && !draft.trim()}
      >
        {isGenerating ? <StopIcon width={17} height={17} /> : <LineIcon name="send" size={21} />}
      </button>
      </div>
    </div>
  );
});

export function StoryApp({ onClose }: StoryAppProps) {
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadTry, setLoadTry] = useState(0);
  const openedAtRef = useRef(Date.now());
  const [bookOpening, setBookOpening] = useState(() => !storyBookOpened);
  /** 書架開著。書不拆掉，只是看不到：還在寫的照寫，打到一半的字、讀到哪都在 */
  const [shelfOpen, setShelfOpen] = useState(true);
  // 關掉動效時不會有 animationend，用計時收掉翻頁那一層
  useEffect(() => {
    if (!ready || !bookOpening || shelfOpen) return;
    storyBookOpened = true;
    const timer = window.setTimeout(() => setBookOpening(false), 1400);
    return () => window.clearTimeout(timer);
  }, [ready, bookOpening, shelfOpen]);
  const [, setStorageVersion] = useState(0);
  // 公用方案倉庫版本：倉庫內容變化（設定頁/小卷工具寫入）時重新整理方案相關 UI
  const [schemeRepoVersion, setSchemeRepoVersion] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<StorySettingsView>("all");
  const [moreOpen, setMoreOpen] = useState(false);
  const [floatingPhoneOpen, setFloatingPhoneOpen] = useState(false);
  const [floatingGroupPick, setFloatingGroupPick] = useState<StoryPhonePick | null>(null);
  /** 小手機裡沒送出的字：跟著對象走，換人、換群不會帶過去 */
  const [floatingDrafts, setFloatingDrafts] = useState<Record<string, string>>({});
  const floatingSendingRef = useRef(false);
  const floatingPhoneOpenRef = useRef(false);
  floatingPhoneOpenRef.current = floatingPhoneOpen;
  const [floatingChatGenerating, setFloatingChatGenerating] = useState(false);
  const [floatingChatVersion, setFloatingChatVersion] = useState(0);
  const [activeCharacterId, setActiveCharacterId] = useState<string>("");
  const [activeGroupId, setActiveGroupId] = useState<string>("");
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [messages, setMessages] = useState<StoryMessage[]>([]);
  const [visibleMessageCount, setVisibleMessageCount] = useState(STORY_INITIAL_LOAD);
  const [composerAppendRequest, setComposerAppendRequest] = useState<StoryComposerAppendRequest | null>(null);
  const [customCssDraft, setCustomCssDraft] = useState("");
  const [foldTagsDraft, setFoldTagsDraft] = useState("");
  const [contextExcludedTagsDraft, setContextExcludedTagsDraft] = useState("");
  // 生成狀態按會話記錄：避免在 A 會話生成時切到 B 會話也顯示"正在生成"
  const [generatingSessionIds, setGeneratingSessionIds] = useState<ReadonlySet<string>>(() => new Set(activeStoryGenerationRuns.keys())); // 離開再回來，還在寫的照樣顯示
  // 抽屜滑動手勢用 ref 而不是 state：手指按住時 touchmove 每幀都在觸發，
  // 逐幀 setState 會讓整個劇情頁以事件頻率重渲染（iOS 上拉到頂/底按住不動時
  // 表現為持續的重排/閃爍）
  const dragStartXRef = useRef<number | null>(null);
  const dragDeltaXRef = useRef(0);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [contextMenuPoint, setContextMenuPoint] = useState<{ x: number; y: number } | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [continueFromId, setContinueFromId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ kind: "one" | "from" | "retry"; id: string; count: number; /** 只重寫最後一段 */ last?: boolean } | null>(null);
  /** 重試時寫的「哪裡不對」：照那段記著，沒重寫成時還在；只放記憶體，不存 */
  const rewriteDraftsRef = useRef(new Map<string, string>());
  const [rewriteReason, setRewriteReason] = useState("");
  const [editingContent, setEditingContent] = useState("");
  const [cssModalOpen, setCssModalOpen] = useState(false);
  const [cssFromSettings, setCssFromSettings] = useState(false);
  // 選劇本、故事檔案、結局
  const [sheet, setSheet] = useState<StorySheet | null>(null);
  const [hideSpoilers, setHideSpoilers] = useState(loadStoryHideSpoilers);
  const [playingVoiceSegmentId, setPlayingVoiceSegmentId] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [voiceSequenceProgress, setVoiceSequenceProgress] = useState({ current: 0, total: 0 });
  const [autoReading, setAutoReading] = useState(false);
  const [currentReadExpanded, setCurrentReadExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const shellInnerRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const activeSessionIdRef = useRef("");
  const cacheRefreshKeyRef = useRef<string | null>(null);
  const composerAppendIdRef = useRef(0);
  const loadMoreRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  // ── 設定頁往返的滾動位置恢復 ──
  // 設定頁會整體解除安裝 story-stage（提前 return 渲染設定頁），返回後是全新 DOM，
  // scrollTop 歸零表現為"一進設定再回來就跳回頂部"。這裡在 onScroll 裡持續記錄
  // 位置，返回時寫回；設定期間切換角色或訊息數量變化則放棄恢復、貼到底部。
  const stageScrollMemoRef = useRef(0);
  const settingsOpenSnapshotRef = useRef<{ sessionId: string; messageCount: number } | null>(null);
  const messagesLengthRef = useRef(0);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const voicePlaybackRef = useRef<{ abort: () => void } | null>(null);
  const voiceRequestIdRef = useRef(0);
  const voiceNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSequenceIndexRef = useRef(0);
  const miniPhoneScrollRef = useRef<HTMLDivElement | null>(null);
  const autoStartedSessionIdsRef = useRef(new Set<string>());

  const characters = useMemo(() => loadCharacters(), []);
  const pickable = useVisibleCharacters("story", characters);
  const userIdentity = useMemo(
    () => resolveUserIdentity(activeCharacterId, "story") ?? resolveUserIdentity(activeCharacterId) ?? resolveUserIdentity(),
    [activeCharacterId]
  );
  const currentCharacter = useMemo(
    () => characters.find((character) => character.id === activeCharacterId) || null,
    [characters, activeCharacterId]
  );
  const sessions = loadStorySessions();
  const storyGroups: StoryGroup[] = loadStoryGroups();
  const activeGroup = storyGroups.find((group) => group.id === activeGroupId) || null;
  const activeOwnerType: StoryOwnerType = activeGroup ? "group" : "single";
  const activeOwnerId = activeGroup?.id || activeCharacterId;
  const ownerSessions = activeOwnerId ? loadStorySessionsForOwner(activeOwnerType, activeOwnerId) : [];
  const ownerMainSession = ownerSessions.find((session) => (session.branchId || "main") === "main") || ownerSessions[0] || null;
  const currentSession = useMemo(
    () => sessions.find((session) => session.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );
  const storyDisplayName = activeGroup?.name || currentCharacter?.name || "劇情";
  const storyAvatar = ownerMainSession?.storyAvatar || currentCharacter?.avatar || "";
  const uiPrefs = currentSession?.uiPrefs || {};
  const customFontSource = uiPrefs.customFontDataUrl || uiPrefs.customFontUrl || "";
  const storyShellStyle = customFontSource
    ? ({ "--story-font": '"StoryCustomFont", "Songti TC", "Noto Serif TC", "Noto Serif SC", "Songti SC", serif' } as CSSProperties)
    : undefined;
  const customFontFace = customFontSource
    ? `@font-face{font-family:"StoryCustomFont";src:url(${JSON.stringify(customFontSource)});font-display:swap;}`
    : "";
  const storySettings: StoryCharacterSettings = currentSession?.settings || {};
  // 方案定義統一來自公用倉庫（所有角色共享），角色設定裡只有“啟用哪一個”
  const schemeRepo: StorySchemeRepository = useMemo(
    () => loadStorySchemeRepository(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schemeRepoVersion, ready],
  );
  const activeStatusScheme = schemeRepo.statusSchemes.find((item) => item.id === storySettings.activeStatusSchemeId)
    ?? storySettings.statusSchemes?.find((item) => item.id === storySettings.activeStatusSchemeId);
  const activeTheaterScheme = schemeRepo.theaterSchemes.find((item) => item.id === storySettings.activeTheaterSchemeId)
    ?? storySettings.theaterSchemes?.find((item) => item.id === storySettings.activeTheaterSchemeId);
  const activeStatusRenderHtml = activeStatusScheme?.renderHtml
    ?? (["status-default", "status-html"].includes(activeStatusScheme?.id || "") ? STORY_DEFAULT_STATUS_RENDER : "");
  const activeTheaterRenderHtml = activeTheaterScheme?.renderHtml
    ?? (["theater-default", "theater-furry"].includes(activeTheaterScheme?.id || "") ? STORY_DEFAULT_THEATER_RENDER : "");
  const floatingGroupChatCandidates = useMemo(() => activeGroup
    ? loadChatSessions().filter((item) => item.isGroup)
    : [], [activeGroup, floatingChatVersion]);
  const floatingChatSession = useMemo(() => {
    if (!activeCharacterId) return null;
    if (activeGroup) return storyPhoneGroup(activeGroup, floatingGroupChatCandidates, floatingGroupPick);
    return loadChatSessions().find((item) => item.contactId === activeCharacterId && !item.isGroup) || null;
  }, [activeCharacterId, activeGroup, floatingChatVersion, floatingGroupChatCandidates, floatingGroupPick]);
  const floatingShownIdRef = useRef<string | undefined>(undefined);
  floatingShownIdRef.current = floatingChatSession?.id;
  const floatingDraftKey = activeGroup ? `g:${floatingChatSession?.id ?? ""}` : `c:${activeCharacterId}`;
  const floatingChatDraft = floatingDrafts[floatingDraftKey] ?? "";
  const setFloatingChatDraft = (text: string, key = floatingDraftKey) => setFloatingDrafts((all) => ({ ...all, [key]: text }));
  const floatingPhoneHint = floatingGroupChatCandidates.length ? "先在上面選一個群聊" : "若沒有群聊建議先建一個群聊";
  const readFloatingChat = () => floatingChatSession
    ? loadChatMessages(floatingChatSession.id).filter((item) => (item.role === "user" || item.role === "assistant") && !item.isRetracted && !isPromptHiddenChatMessage(item) && !isReadingDiscussMessage(item) && Boolean(item.content?.trim() || item.mediaType || item.mediaData?.label)).slice(-30)
    : [];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const floatingChatMessages = useMemo(readFloatingChat, [floatingChatSession, floatingChatVersion]);
  /** 小手機裡最後那句沒回成：原因，和她問的是哪一句 */
  const floatingFailure = useMemo(() => {
    const all = floatingChatSession ? loadChatMessages(floatingChatSession.id) : [];
    const failed = failureToRetry(all);
    const asked = failed && [...all.slice(0, all.indexOf(failed))].reverse().find((item) => item.role !== "system");
    return failed && asked?.role === "user" && asked.origin === "story_floating_phone" ? { asked: asked.content, view: noticeView(failed) } : null;
  }, [floatingChatSession, floatingChatVersion]);
  /** 送出那一刻才讀：剛在聊天室收回、改過的不會帶到舊的 */
  const readFloatingChatContext = () => readFloatingChat().map((message) => {
    // 群聊照每一則是誰說的標名；語音帶文字稿
    const sender = message.senderCharacterId ? loadCharacters().find((item) => item.id === message.senderCharacterId)?.name || message.senderName : undefined;
    const name = message.role === "user" ? (userIdentity?.name || "使用者") : (sender || (floatingChatSession?.isGroup ? "群裡的人" : currentCharacter?.name) || "角色");
    const text = withDeliveryNote(message, withActorName(directMessageBody(message), name)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return `${new Date(message.createdAt).toLocaleString()} ${name}：${text}`;
  }).join("\n");
  const isGenerating = Boolean(activeSessionId) && generatingSessionIds.has(activeSessionId);
  const latestAssistantMessageId = useMemo(
    () => [...messages].reverse().find((message) => message.role === "assistant")?.id || "",
    [messages],
  );

  const markGenerating = useCallback((sessionId: string, on: boolean) => {
    setGeneratingSessionIds((prev) => {
      if (on === prev.has(sessionId)) return prev;
      const next = new Set(prev);
      if (on) next.add(sessionId); else next.delete(sessionId);
      return next;
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      voiceRequestIdRef.current += 1;
      voicePlaybackRef.current?.abort();
      if (voiceNoticeTimerRef.current) clearTimeout(voiceNoticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onDone = (event: Event) => {
      const sessionId = (event as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (!sessionId || activeStoryGenerationRuns.has(sessionId)) return;
      markGenerating(sessionId, false);
      if (activeSessionIdRef.current === sessionId) setMessages(loadStoryMessages(sessionId));
      setStorageVersion((value) => value + 1);
    };
    window.addEventListener(STORY_GENERATION_DONE_EVENT, onDone);
    return () => window.removeEventListener(STORY_GENERATION_DONE_EVENT, onDone);
  }, [markGenerating]);

  useEffect(() => {
    if (!ready || !activeSessionId || !takeRecoveredInput(`story-note:${activeSessionId}`)) return;
    showVoiceNotice("上一段還沒收到，App 就被關掉或重新整理了；按「續寫」可以再要一次（會再算一次）");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, activeSessionId]);

  useEffect(() => {
    voiceSequenceIndexRef.current = 0;
    setVoiceSequenceProgress({ current: 0, total: 0 });
    voiceRequestIdRef.current += 1;
    voicePlaybackRef.current?.abort();
    voicePlaybackRef.current = null;
    setPlayingVoiceSegmentId(null);
  }, [activeSessionId, latestAssistantMessageId]);

  useLayoutEffect(() => {
    if (!floatingPhoneOpen) return;
    const node = miniPhoneScrollRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [floatingChatGenerating, floatingChatVersion, floatingPhoneOpen]);

  function activateStorySession(session: StorySession) {
    setActiveSessionId(session.id);
    activeSessionIdRef.current = session.id;
    setVisibleMessageCount(STORY_INITIAL_LOAD);
    setMessages(loadStoryMessages(session.id));
    setCustomCssDraft(session.customCSS || "");
    setFoldTagsDraft(session.foldTags ?? "think,thinking,story_status,story_theater");
    setContextExcludedTagsDraft(session.contextExcludedTags ?? "think,thinking,story_theater");
    const ownerKey = getStorySessionOwnerKey(session);
    saveStoryActivePage(ownerKey, session.id);
    kvSet(STORY_ACTIVE_TARGET_KEY, JSON.stringify({ ownerType: session.ownerType || "single", ownerId: session.ownerId || session.characterId }));
    kvSet(STORY_ACTIVE_CHARACTER_KEY, session.characterId);
    setStorageVersion((value) => value + 1);
  }

  function resolveOwnerSession(ownerType: StoryOwnerType, ownerId: string, primaryCharacterId: string, participantIds?: string[]): StorySession {
    const main = createOrGetStorySession(primaryCharacterId, { ownerType, ownerId, participantIds, branchId: "main" });
    const rememberedId = loadStoryActivePageMap()[`${ownerType}:${ownerId}`];
    return loadStorySessionsForOwner(ownerType, ownerId).find((session) => session.id === rememberedId) || main;
  }

  useEffect(() => {
    void hydrateStoryStorage().then(() => {
      // 沒讀出來就停在這裡，不開新主線（會把原本那條擠掉）
      if (!isStoryHydrated()) { setLoadFailed(true); return; }
      // 平常先到書架，打開哪一本才載入哪一本；從聊天指名過來的直接進那一本
      if (!storyJustLaunched()) { setReady(true); return; }
      const availableCharacters = loadCharacters();
      const groups = loadStoryGroups();
      const rememberedTarget = loadStoryActiveTarget();
      const rememberedCharacterId = kvGet(STORY_ACTIVE_CHARACTER_KEY) || "";
      const recentCharacterId = loadStorySessions()[0]?.characterId || "";
      const lastChar = availableCharacters.some((item) => item.id === rememberedCharacterId)
        ? rememberedCharacterId
        : availableCharacters.some((item) => item.id === recentCharacterId)
          ? recentCharacterId
          : "";
      // 指名的就算在劇情裡隱藏了也照開
      const initialChar = lastChar || visibleCharacters("story", availableCharacters)[0]?.id || "";
      const rememberedGroup = rememberedTarget?.ownerType === "group"
        ? groups.find((group) => group.id === rememberedTarget.ownerId)
        : null;
      const groupPrimary = rememberedGroup?.characterIds.find((id) => availableCharacters.some((character) => character.id === id));
      if (rememberedGroup && groupPrimary) {
        setActiveGroupId(rememberedGroup.id);
        setActiveCharacterId(groupPrimary);
        activateStorySession(resolveOwnerSession("group", rememberedGroup.id, groupPrimary, rememberedGroup.characterIds));
      } else if (initialChar) {
        setActiveGroupId("");
        setActiveCharacterId(initialChar);
        activateStorySession(resolveOwnerSession("single", initialChar, initialChar, [initialChar]));
      }
      setShelfOpen(!initialChar && !groupPrimary);
      setReady(true);
    });
  }, [loadTry]);

  useEffect(() => {
    setAutoReading(false);
    setCurrentReadExpanded(false);
  }, [activeSessionId]);

  // Listen for live CSS updates from 小卷
  useEffect(() => {
    const onCSSUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId === activeSessionId) {
        setCustomCssDraft(detail.css || "");
      }
    };
    window.addEventListener("story-session-css-updated", onCSSUpdate);
    return () => window.removeEventListener("story-session-css-updated", onCSSUpdate);
  }, [activeSessionId]);

  // Listen for story tail scheme updates from 小卷 (劇情方案套件)
  useEffect(() => {
    const onSettingsUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId && detail.sessionId === activeSessionIdRef.current) {
        setStorageVersion((value) => value + 1);
      }
    };
    window.addEventListener("story-session-settings-updated", onSettingsUpdate);
    return () => window.removeEventListener("story-session-settings-updated", onSettingsUpdate);
  }, []);

  // 公用方案倉庫變化（設定頁儲存/小卷工具寫入/遷移）時重新整理方案相關 UI
  useEffect(() => {
    const onRepoUpdate = () => {
      setSchemeRepoVersion((value) => value + 1);
      setStorageVersion((value) => value + 1);
    };
    window.addEventListener(STORY_SCHEME_REPO_EVENT, onRepoUpdate);
    return () => window.removeEventListener(STORY_SCHEME_REPO_EVENT, onRepoUpdate);
  }, []);

  const autoBottomLockRef = useRef(true);
  // 生成中她自己滑過：生成完不再搶捲動
  const userScrolledDuringGenRef = useRef(false);
  const foldToggleSuppressUntilRef = useRef(0);
  // 段落編輯期間：貼底鎖必須關掉，否則編輯框自適應高度每次變化都會被
  // ResizeObserver 拽到底部（表現為"一打字就滾到底"）
  const editingMessageIdRef = useRef<string | null>(null);
  useEffect(() => {
    editingMessageIdRef.current = editingMessageId;
    if (editingMessageId) autoBottomLockRef.current = false;
  }, [editingMessageId]);
  // 編輯草稿放 ref、textarea 非受控：逐鍵 setState 會讓 React 回寫 value，
  // 中文輸入法下 iOS 會游標錯位；逐鍵改 style.height 又會觸發 iOS 自動滾動。
  // 高度自適應改由純 CSS 映象（.story-grow-wrap::after）完成，打字零 JS 干預。
  const editingDraftRef = useRef("");
  const scrollStoryToBottom = useCallback(() => {
    if (editingMessageIdRef.current) return; // 段落編輯期間任何路徑都不允許自動貼底
    const node = scrollRef.current;
    if (!node) return;
    // 已經貼底（或 iOS 橡皮筋回彈超出底部）時不再強寫 scrollTop：
    // 否則 ResizeObserver → 貼底 → scroll 事件 → 再貼底會形成每幀迴圈，
    // 並和 iOS 的回彈動畫互相打架
    if (node.scrollHeight - node.scrollTop - node.clientHeight < 1) return;
    const prevBehavior = node.style.scrollBehavior;
    node.style.scrollBehavior = "auto";
    node.scrollTop = node.scrollHeight;
    requestAnimationFrame(() => {
      node.scrollTop = node.scrollHeight;
      requestAnimationFrame(() => {
        node.style.scrollBehavior = prevBehavior;
      });
    });
  }, []);

  // Keep the reader at the latest story entry on entry/session switch/message append.
  const prevMsgCountRef = useRef(0);
  const prevScrollSessionRef = useRef("");
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const sessionChanged = prevScrollSessionRef.current !== activeSessionId;
    const appended = messages.length > prevMsgCountRef.current;
    const shouldStickToBottom = sessionChanged || appended || prevMsgCountRef.current === 0;
    prevScrollSessionRef.current = activeSessionId;
    prevMsgCountRef.current = messages.length;
    if (!shouldStickToBottom) return;

    // 新生成的段落（含「接著寫」、重試）：捲到這段開頭、段首對齊上方，不追到段尾
    const last = messages[messages.length - 1];
    if (!sessionChanged && appended && last?.role === "assistant") {
      autoBottomLockRef.current = false;
      if (userScrolledDuringGenRef.current || editingMessageIdRef.current) return;
      const alignToTop = () => {
        if (userScrolledDuringGenRef.current) return;
        const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(last.id) : last.id.replace(/["\\]/g, "\\$&");
        const el = node.querySelector<HTMLElement>(`[data-story-message-id="${escaped}"]`);
        if (!el) return;
        // 頂部標題列浮在閱讀區上面：段首要落在標題列下方
        const stageTop = node.getBoundingClientRect().top;
        const header = node.parentElement?.querySelector<HTMLElement>(".story-header");
        const inset = header ? Math.max(0, header.getBoundingClientRect().bottom - stageTop) : 0;
        const target = node.scrollTop + el.getBoundingClientRect().top - stageTop - inset - 16;
        const prevBehavior = node.style.scrollBehavior;
        node.style.scrollBehavior = "auto";
        node.scrollTop = Math.max(0, Math.min(node.scrollHeight - node.clientHeight, Math.round(target)));
        requestAnimationFrame(() => { node.style.scrollBehavior = prevBehavior; });
      };
      alignToTop();
      // 圖片、摺疊區塊晚一點才撐開高度：再對一次
      const retry = setTimeout(alignToTop, 120);
      return () => clearTimeout(retry);
    }

    autoBottomLockRef.current = true;
    scrollStoryToBottom();
    const timers = [80, 300, 800, 1600].map((delay) => (
      setTimeout(() => {
        if (autoBottomLockRef.current) scrollStoryToBottom();
      }, delay)
    ));
    return () => timers.forEach(clearTimeout);
  }, [messages.length, activeSessionId, scrollStoryToBottom]);

  useEffect(() => {
    const node = scrollRef.current;
    const inner = node?.querySelector(".story-stage-inner");
    if (!node || !inner || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (performance.now() < foldToggleSuppressUntilRef.current) return;
      if (editingMessageIdRef.current) return; // 編輯中不自動貼底
      if (!autoBottomLockRef.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(scrollStoryToBottom);
    });
    observer.observe(inner);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [activeSessionId, scrollStoryToBottom, settingsOpen]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const handleToggle = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLDetailsElement)) return;
      if (!node.contains(target)) return;
      if (!target.matches(".story-fold-block, .story-summary-fold")) return;
      foldToggleSuppressUntilRef.current = performance.now() + 500;
      autoBottomLockRef.current = false;
    };
    node.addEventListener("toggle", handleToggle, true);
    return () => node.removeEventListener("toggle", handleToggle, true);
  }, [activeSessionId, settingsOpen]);

  const currentPreview = useMemo(() => getStoryPreview(messages), [messages]);
  const visibleMessages = useMemo(() => {
    return messages.slice(-visibleMessageCount);
  }, [messages, visibleMessageCount]);
  const hasMoreMessages = visibleMessages.length < messages.length;

  const startAutoReading = useCallback((from: "latest" | "current") => {
    const node = scrollRef.current;
    if (!node || messages.length === 0) return;
    autoBottomLockRef.current = false;

    if (from === "latest" && latestAssistantMessageId) {
      const escapedId = typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(latestAssistantMessageId)
        : latestAssistantMessageId.replace(/["\\]/g, "\\$&");
      const latest = node.querySelector<HTMLElement>(`[data-story-message-id="${escapedId}"]`);
      if (latest) {
        const nodeRect = node.getBoundingClientRect();
        const latestRect = latest.getBoundingClientRect();
        const target = node.scrollTop + latestRect.top - nodeRect.top - node.clientHeight / 2;
        node.scrollTop = Math.max(0, Math.min(node.scrollHeight - node.clientHeight, Math.round(target)));
      }
    }

    setCurrentReadExpanded(false);
    requestAnimationFrame(() => setAutoReading(true));
  }, [latestAssistantMessageId, messages.length]);

  useEffect(() => {
    if (!autoReading) return;
    const node = scrollRef.current;
    if (!node) {
      setAutoReading(false);
      return;
    }

    const speed = Math.max(12, Math.min(120, uiPrefs.autoReadingSpeed ?? DEFAULT_AUTO_READING_SPEED));
    const previousScrollBehavior = node.style.getPropertyValue("scroll-behavior");
    const previousScrollBehaviorPriority = node.style.getPropertyPriority("scroll-behavior");
    // iOS PWA 會讓 CSS smooth scrolling 和逐幀 scrollTop 互相搶位置。
    node.style.setProperty("scroll-behavior", "auto", "important");
    let frame = 0;
    let previousTime = performance.now();
    // Safari 會把不足 1px 的 scrollTop 寫入取整；單獨累計目標位置後再寫整數，
    // 慢速（預設每幀約 0.6px）也能穩定前進。
    let desiredScrollTop = node.scrollTop;
    const tick = (time: number) => {
      const maxScrollTop = Math.max(0, node.scrollHeight - node.clientHeight);
      if (desiredScrollTop >= maxScrollTop - 1) {
        node.scrollTop = maxScrollTop;
        setAutoReading(false);
        return;
      }
      const elapsed = Math.min(64, time - previousTime);
      previousTime = time;
      desiredScrollTop = Math.min(maxScrollTop, desiredScrollTop + (speed * elapsed) / 1000);
      node.scrollTop = Math.floor(desiredScrollTop);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      if (previousScrollBehavior) {
        node.style.setProperty("scroll-behavior", previousScrollBehavior, previousScrollBehaviorPriority);
      } else {
        node.style.removeProperty("scroll-behavior");
      }
    };
  }, [autoReading, uiPrefs.autoReadingSpeed]);

  useEffect(() => {
    if (!uiPrefs.autoReadingEnabled && autoReading) setAutoReading(false);
  }, [autoReading, uiPrefs.autoReadingEnabled]);

  const loadMoreMessages = useCallback(() => {
    if (!hasMoreMessages) return;
    const node = scrollRef.current;
    if (node) {
      loadMoreRestoreRef.current = {
        scrollHeight: node.scrollHeight,
        scrollTop: node.scrollTop,
      };
    }
    setVisibleMessageCount((count) => Math.min(count + STORY_LOAD_MORE_COUNT, messages.length));
  }, [hasMoreMessages, messages.length]);

  useLayoutEffect(() => {
    const restore = loadMoreRestoreRef.current;
    const node = scrollRef.current;
    if (!restore || !node) return;
    node.scrollTop = restore.scrollTop + (node.scrollHeight - restore.scrollHeight);
    loadMoreRestoreRef.current = null;
  }, [visibleMessages.length]);

  useEffect(() => {
    messagesLengthRef.current = messages.length;
  }, [messages.length]);

  // 從劇情設定頁返回：把滾動位置恢復到進設定之前停留的地方
  useLayoutEffect(() => {
    if (settingsOpen) {
      settingsOpenSnapshotRef.current = {
        sessionId: activeSessionIdRef.current,
        messageCount: messagesLengthRef.current,
      };
      return;
    }
    const snapshot = settingsOpenSnapshotRef.current;
    settingsOpenSnapshotRef.current = null;
    const node = scrollRef.current;
    if (!node || !snapshot) return;
    const contentChanged = snapshot.sessionId !== activeSessionIdRef.current
      || snapshot.messageCount !== messagesLengthRef.current;
    if (contentChanged) {
      // 設定期間切換了角色或有新訊息：貼到底部看最新內容（貼底 effect 在設定
      // 開啟期間已按舊依賴跑過空轉，返回時不會再觸發，需要在這裡補一次）
      autoBottomLockRef.current = true;
      scrollStoryToBottom();
      const stickTimers = [80, 300, 800].map((delay) => window.setTimeout(() => {
        if (autoBottomLockRef.current) scrollStoryToBottom();
      }, delay));
      return () => stickTimers.forEach((id) => window.clearTimeout(id));
    }
    const target = stageScrollMemoRef.current;
    if (target <= 0) return;
    autoBottomLockRef.current = false; // 恢復期間不要被貼底邏輯拽走
    // .story-stage 的 CSS scroll-behavior:smooth 會把 scrollTop 賦值變成
    // 平滑滾動動畫（表現為"返回後看著頁面從頂部一路滑下來"，很暈）。
    // 恢復期間用內聯樣式強制瞬時定位，全部校正結束後再交還給 CSS。
    node.style.scrollBehavior = "auto";
    let done = false;
    let cancelled = false;
    const timers: number[] = [];
    const restoreBehavior = () => {
      if (done) return;
      done = true;
      if (node.style.scrollBehavior === "auto") node.style.scrollBehavior = "";
    };
    const apply = () => {
      if (cancelled) return;
      const max = Math.max(0, node.scrollHeight - node.clientHeight);
      node.scrollTop = Math.min(target, max);
    };
    apply();
    // iOS 上剛掛載的容器同幀寫 scrollTop 偶發不生效；rAF 回撥仍在首幀
    // 繪製前執行，補寫一次確保使用者看到的第一幀就是目標位置
    requestAnimationFrame(apply);
    // 狀態列/小劇場 iframe 高度非同步確定，內容高度隨後會變，補幾次校正；
    // 校正期間保持瞬時定位，最後一次校正結束後才還原平滑滾動
    [80, 300, 800].forEach((delay, index) => timers.push(window.setTimeout(() => {
      if (cancelled) return;
      apply();
      if (index === 2) restoreBehavior();
    }, delay)));
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
      restoreBehavior();
    };
    // 使用者一動手（觸控/滾輪）就停止校正，避免和手動滾動打架
    node.addEventListener("pointerdown", cancel, { capture: true, once: true });
    node.addEventListener("wheel", cancel, { capture: true, once: true, passive: true });
    return () => {
      cancel();
      node.removeEventListener("pointerdown", cancel, { capture: true });
      node.removeEventListener("wheel", cancel, { capture: true });
    };
  }, [settingsOpen, scrollStoryToBottom]);

  const handleOptionSelect = useCallback((text: string) => {
    composerAppendIdRef.current += 1;
    setComposerAppendRequest({ id: composerAppendIdRef.current, text });
  }, []);

  // 點選單外面就關。打開選單的那次長按，放開手也會補一個點擊：要等下一次按下去才算
  useEffect(() => {
    if (!activeMessageId) return;
    let pressedAgain = false;
    const onPress = () => { pressedAgain = true; };
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (pressedAgain && !target.closest(".story-ctx-menu")) {
        setActiveMessageId(null);
      }
    };
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("click", handler, true);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("click", handler, true);
    };
  }, [activeMessageId]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    if (!ready || !activeCharacterId || !currentSession || isGenerating) return;

    const activeAssistantMessages = messages.filter((message) => message.role === "assistant");
    if (activeAssistantMessages.length === 0) return;

    // 配置解析可能拋錯（如繫結的 API 配置已被刪除）；這裡在渲染 effect 裡，
    // 丟擲去會讓整個劇情頁白屏，所以失敗時跳過快取重新整理，錯誤留到傳送時提示
    let signature: { regexSignature: string; parserVersion: number };
    try {
      signature = getStoryRenderSignature(activeCharacterId);
    } catch {
      return;
    }
    const { regexSignature, parserVersion } = signature;
    const hasStaleMessage = activeAssistantMessages.some((message) => (
      !message.renderedContent
      || message.regexSignature !== regexSignature
      || message.parserVersion !== parserVersion
    ));
    if (!hasStaleMessage) return;

    const refreshKey = `${activeCharacterId}:${currentSession.id}`;
    if (cacheRefreshKeyRef.current === refreshKey) return;
    cacheRefreshKeyRef.current = refreshKey;

    let cancelled = false;
    let timeoutId: number | null = null;
    let idleId: number | null = null;

    const runRefresh = () => {
      if (cancelled) return;
      let rebuilt: StoryMessage[];
      try {
        rebuilt = rebuildStorySessionRenderCache(activeCharacterId, currentSession.id, { sessionFoldTags: currentSession.foldTags });
      } catch {
        if (cacheRefreshKeyRef.current === refreshKey) cacheRefreshKeyRef.current = null;
        return;
      }
      if (cancelled) return;
      if (activeSessionIdRef.current === currentSession.id) {
        setMessages(rebuilt);
      }
      setStorageVersion((value) => value + 1);
      if (cacheRefreshKeyRef.current === refreshKey) {
        cacheRefreshKeyRef.current = null;
      }
    };

    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(runRefresh, { timeout: 700 });
    } else {
      timeoutId = globalThis.setTimeout(runRefresh, 80) as unknown as number;
    }

    return () => {
      cancelled = true;
      if (timeoutId != null) {
        globalThis.clearTimeout(timeoutId);
      }
      if (idleId != null && typeof window !== "undefined" && typeof window.cancelIdleCallback === "function") {
        window.cancelIdleCallback(idleId);
      }
      if (cacheRefreshKeyRef.current === refreshKey) {
        cacheRefreshKeyRef.current = null;
      }
    };
    // 依賴用 id/foldTags 原始值而不是 session 物件：會話快取歸一化會更換物件
    // 引用，按物件依賴會讓本 effect 在無關渲染中反覆重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, activeCharacterId, currentSession?.id, currentSession?.foldTags, messages, isGenerating]);

  function applySessionUpdates(updates: Partial<StorySession>) {
    if (!currentSession) return;
    const next = updateStorySession(currentSession.id, updates);
    if (!next) return;
    syncSessionDrafts(next, updates);
    setStorageVersion((value) => value + 1);
  }

  /** 有改到的那一格才換掉畫面上打到一半的字 */
  function syncSessionDrafts(next: StorySession, updates: Partial<StorySession>) {
    if ("customCSS" in updates) setCustomCssDraft(next.customCSS || "");
    if ("foldTags" in updates) setFoldTagsDraft(next.foldTags ?? "think,thinking,story_status,story_theater");
    if ("contextExcludedTags" in updates) setContextExcludedTagsDraft(next.contextExcludedTags ?? "think,thinking,story_theater");
  }

  /** 打開某一本的某一章 */
  function openStoryBook(cast: StoryCast, session: StorySession) {
    setSettingsOpen(false);
    setSheet(null);
    // 同一章：書還在底下，原本讀到哪就在哪
    if (session.id !== activeSessionId) {
      setActiveGroupId(cast.ownerType === "group" ? cast.ownerId : "");
      setActiveCharacterId(cast.characterId);
      activateStorySession(session);
    }
    setShelfOpen(false);
  }

  /** 回書架：朗讀、自動捲動停下來，正在寫的不停 */
  function openShelf() {
    setMoreOpen(false);
    setSettingsOpen(false);
    setSheet(null);
    setActiveMessageId(null);
    setFloatingPhoneOpen(false);
    setAutoReading(false);
    voiceRequestIdRef.current += 1;
    voicePlaybackRef.current?.abort();
    voicePlaybackRef.current = null;
    setPlayingVoiceSegmentId(null);
    setStorageVersion((value) => value + 1);
    setShelfOpen(true);
  }

  /** 新的一章掛在這一本底下；主線還沒有就先開一條空的，目錄才有第一章 */
  function openCastMain(cast: StoryCast): StorySession {
    const baseSession = cast.ownerType === "group"
      ? loadStorySessionsForOwner("single", cast.characterId).find((session) => (session.branchId || "main") === "main")
      : undefined;
    return createOrGetStorySession(cast.characterId, { ownerType: cast.ownerType, ownerId: cast.ownerId, participantIds: cast.characterIds, branchId: "main", baseSession });
  }

  function handleStoryGroupCreate(characterIds: string[], name: string): StoryCast | null {
    const validIds = Array.from(new Set(characterIds.filter((id) => characters.some((character) => character.id === id))));
    if (validIds.length < 2) return null;
    const group = createStoryGroup(validIds, name);
    setStorageVersion((value) => value + 1);
    return { ownerType: "group", ownerId: group.id, characterId: validIds[0], characterIds: validIds, name: group.name };
  }

  function handleStoryGroupDelete(groupId: string) {
    const deletingActive = activeGroupId === groupId;
    deleteStoryGroup(groupId);
    if (deletingActive) {
      // 這一本沒了：合上，回書架
      setActiveSessionId("");
      activeSessionIdRef.current = "";
      setActiveGroupId("");
      setActiveCharacterId("");
      setMessages([]);
      openShelf();
    } else {
      setStorageVersion((value) => value + 1);
    }
  }

  function handleStorySessionSelect(sessionId: string) {
    const session = loadStorySessions().find((item) => item.id === sessionId);
    if (!session) return;
    activateStorySession(session);
  }

  function handleStoryBranchCreate(input: { name: string; inheritRecentMemory: boolean; independentStory: boolean }) {
    if (!activeOwnerId || !activeCharacterId) return;
    const mainSession = loadStorySessionsForOwner(activeOwnerType, activeOwnerId).find((session) => (session.branchId || "main") === "main") || currentSession || undefined;
    const session = createOrGetStorySession(activeCharacterId, {
      ownerType: activeOwnerType,
      ownerId: activeOwnerId,
      participantIds: activeGroup?.characterIds || [activeCharacterId],
      branchId: `branch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      branchName: input.name,
      inheritRecentMemory: input.inheritRecentMemory,
      independentStory: input.independentStory,
      baseSession: mainSession,
    });
    activateStorySession(session);
  }

  function handleStoryBranchDelete(sessionIds: string[]) {
    const deletingActive = sessionIds.includes(activeSessionId);
    deleteStorySessions(sessionIds);
    if (deletingActive) {
      const main = loadStorySessionsForOwner(activeOwnerType, activeOwnerId).find((session) => (session.branchId || "main") === "main");
      if (main) activateStorySession(main);
    } else {
      setStorageVersion((value) => value + 1);
    }
  }

  function handleStorySessionUpdate(sessionId: string, updates: Partial<StorySession>) {
    const next = updateStorySession(sessionId, updates);
    if (!next) return;
    if (next.id === activeSessionId) syncSessionDrafts(next, updates);
    setStorageVersion((value) => value + 1);
  }

  function storyChapterTitle(session: StorySession, branchIndex: number): string {
    if ((session.branchId || "main") === "main") return "主線";
    return `分線${branchIndex}「${session.branchName || `分線劇情 ${branchIndex}`}」`;
  }

  function buildStoryTxt(session: StorySession, chapterTitle: string, includeBookTitle = true): string {
    const rows = loadStoryMessages(session.id)
      .map((message) => {
        const content = storyPlainText(message.renderedContent || message.rawContent);
        if (!content) return "";
        const speaker = message.role === "assistant" ? storyDisplayName : message.role === "user" ? (userIdentity?.name || "我") : "旁白";
        const him = message.hisSide ? `\n\n他那邊\n${message.hisSide}` : "";
        const end = message.ending ? `\n\n結局：${message.ending.title}\n${message.ending.text}` : "";
        return `${speaker}\n${content}${him}${end}`;
      })
      .filter(Boolean);
    return [includeBookTitle ? `《${storyDisplayName}》` : "", chapterTitle, "", ...rows].filter((item, index) => index !== 0 || Boolean(item)).join("\n\n");
  }

  function safeStoryFilename(value: string): string {
    return value.replace(/[\\/:*?"<>|]/g, "-").slice(0, 60) || "劇情";
  }

  function handleExportStorySession(sessionId: string) {
    const session = loadStorySessions().find((item) => item.id === sessionId);
    if (!session) return;
    const ownerSessions = loadStorySessionsForOwner(session.ownerType || "single", session.ownerId || session.characterId);
    const branchIndex = Math.max(1, ownerSessions.filter((item) => (item.branchId || "main") !== "main").findIndex((item) => item.id === session.id) + 1);
    const chapterTitle = storyChapterTitle(session, branchIndex);
    const blob = new Blob([buildStoryTxt(session, chapterTitle)], { type: "text/plain;charset=utf-8" });
    void downloadFile(blob, `${safeStoryFilename(storyDisplayName)}-${safeStoryFilename(chapterTitle)}.txt`)
      .catch((error) => alert(error instanceof Error ? error.message : "匯出失敗"));
  }

  function handleExportAllStories() {
    const sessions = storyChapters(loadStorySessionsForOwner(activeOwnerType, activeOwnerId));
    let branchIndex = 0;
    const chapters = sessions.map((session) => {
      if ((session.branchId || "main") !== "main") branchIndex += 1;
      return { session, title: storyChapterTitle(session, Math.max(1, branchIndex)) };
    });
    const directory = ["目錄", ...chapters.map((chapter) => chapter.title)].join("\n");
    const sections = chapters.map((chapter) => buildStoryTxt(chapter.session, chapter.title, false));
    const text = [`《${storyDisplayName}》`, directory, ...sections].join("\n\n\n====================\n\n\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    void downloadFile(blob, `${safeStoryFilename(storyDisplayName)}-全部劇情.txt`)
      .catch((error) => alert(error instanceof Error ? error.message : "匯出失敗"));
  }

  function changeHideSpoilers(hide: boolean) {
    saveStoryHideSpoilers(hide);
    setHideSpoilers(hide);
  }

  /** 這一段寫到結局：還在看這條劇情就打開結局頁 */
  function openEndingIfAny(sessionId: string, message: StoryMessage) {
    if (message.ending && activeSessionIdRef.current === sessionId) setSheet({ kind: "ending", messageId: message.id });
  }

  function handleScriptStart(script: StoryScriptState, cast: StoryCast) {
    const main = openCastMain(cast);
    const now = new Date().toISOString();
    const title = script.bookId === "custom" ? "我的劇本" : storyScriptBook(script.bookId)?.title ?? "劇本";
    // 同一本再玩一次：書名後面加次數，目錄才分得出來
    const taken = new Set(loadStorySessionsForOwner(cast.ownerType, cast.ownerId).map((item) => item.branchName));
    let branchName = title;
    for (let n = 2; taken.has(branchName); n += 1) branchName = `${title}・${n}`;
    const session = createOrGetStorySession(cast.characterId, {
      ownerType: cast.ownerType,
      ownerId: cast.ownerId,
      participantIds: cast.characterIds,
      branchId: `script_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      branchName,
      inheritRecentMemory: false,
      // 劇本裡的過去是另外寫的：不帶、也不寫進角色記憶
      independentStory: true,
      script,
      baseSession: main,
    });
    openStoryBook(cast, updateStorySession(session.id, { autoStartPrompt: storyScriptOpening(script, cast.name), autoStartRequestedAt: now }) || session);
  }

  /** 自己開一個：opening＝讓他先寫開場（會算一次），不然就是空白的一頁 */
  function handleBlankStart(cast: StoryCast, { independent, opening }: { independent: boolean; opening: boolean }) {
    const main = openCastMain(cast);
    // 還沒跟他寫過：直接用主線，不多開一章空的
    if (!independent && !opening && !main.lastMessageId && loadStorySessionsForOwner(cast.ownerType, cast.ownerId).length === 1) {
      openStoryBook(cast, main);
      return;
    }
    const now = new Date();
    const branchName = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const session = createOrGetStorySession(cast.characterId, {
      ownerType: cast.ownerType,
      ownerId: cast.ownerId,
      participantIds: cast.characterIds,
      branchId: `quick_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      branchName,
      inheritRecentMemory: !independent,
      independentStory: independent,
      baseSession: main,
    });
    if (!opening) { openStoryBook(cast, session); return; }
    const prompt = independent
      ? `這是一個獨立的新劇情，不繼承主線上下文。請由${cast.name}自然開啟一個全新的見面場景。`
      : `當前劇情已經結束，請結合最近上下文，由${cast.name}自然開啟一段新的見面劇情。`;
    openStoryBook(cast, updateStorySession(session.id, { autoStartPrompt: prompt, autoStartRequestedAt: now.toISOString() }) || session);
  }

  const showVoiceNotice = useCallback((message: string) => {
    setVoiceNotice(message);
    if (voiceNoticeTimerRef.current) clearTimeout(voiceNoticeTimerRef.current);
    voiceNoticeTimerRef.current = setTimeout(() => setVoiceNotice(null), 2600);
  }, []);

  const playStoryVoice = useCallback(async (segment: StoryVoiceSegment): Promise<boolean> => {
    const pieces = segment.pieces.map(storySpeechText).filter(Boolean);
    if (!activeCharacterId || !pieces.length) return false;

    if (!uiPrefs.voiceEnabled) {
      showVoiceNotice("請先在劇情語音中開啟語音");
      return false;
    }

    if (playingVoiceSegmentId === segment.id) {
      voiceRequestIdRef.current += 1;
      voicePlaybackRef.current?.abort();
      voicePlaybackRef.current = null;
      setPlayingVoiceSegmentId(null);
      return false;
    }

    const voiceConfig = resolveVoiceConfig(activeCharacterId, "story");
    if (!voiceConfig || !voiceConfig.enableTTS) {
      showVoiceNotice("先到「API 套用規則」選一組語音 API");
      return false;
    }

    unlockAudioPlayback();
    voiceRequestIdRef.current += 1;
    const requestId = voiceRequestIdRef.current;
    voicePlaybackRef.current?.abort();
    voicePlaybackRef.current = null;
    setPlayingVoiceSegmentId(segment.id);

    try {
      // 換了模型、音色、音高，或旁白寫明的語氣不同：不能拿剛才那份聲音來放
      const cacheKey = `${[voiceConfig.id, voiceConfig.speechSpeed ?? 1, voiceConfig.model, voiceConfig.defaultVoice, voiceConfig.speechPitch ?? 0, voiceConfig.languageBoost, segment.emotion].join(":")}:${pieces.join("\n")}`;
      let blob = storyVoiceCache.get(cacheKey) || null;
      if (!blob) {
        blob = await synthesizeSpeech(pieces, voiceConfig, { emotion: segment.emotion });
        if (blob) cacheStoryVoice(cacheKey, blob);
      }
      if (requestId !== voiceRequestIdRef.current) return false;
      if (!blob) throw new Error("語音服務沒有返回音訊");

      let blocked = false;
      const playback = playAudioBlobViaMediaElement(blob, () => { blocked = true; });
      voicePlaybackRef.current = playback;
      await playback.promise;
      // 沒真的播出來：說一聲，這句不算播過
      if (blocked) throw new Error("瀏覽器擋下了播放，請再按一次播放語音。");
      return requestId === voiceRequestIdRef.current;
    } catch (error) {
      if (requestId === voiceRequestIdRef.current) {
        showVoiceNotice(error instanceof Error ? error.message : "語音播放失敗，請檢查語音設定");
      }
      return false;
    } finally {
      if (requestId === voiceRequestIdRef.current) {
        voicePlaybackRef.current = null;
        setPlayingVoiceSegmentId(null);
      }
    }
  }, [activeCharacterId, playingVoiceSegmentId, showVoiceNotice, uiPrefs.voiceEnabled]);

  const handleStoryVoicePlay = useCallback((segment: StoryVoiceSegment) => {
    void playStoryVoice(segment);
  }, [playStoryVoice]);

  const collectStoryVoiceSegments = useCallback((): StoryVoiceSegment[] => {
    const stage = scrollRef.current;
    if (!stage) return [];
    const assistantRows = Array.from(stage.querySelectorAll<HTMLElement>('.story-row[data-role="assistant"]'));
    const latestRowWithDialogue = assistantRows.reverse().find((row) => row.querySelector("[data-story-voice-segment]"));
    return latestRowWithDialogue ? readStoryVoiceSegments(latestRowWithDialogue) : [];
  }, []);

  const handlePlayNextStoryVoice = useCallback(async () => {
    if (!uiPrefs.voiceEnabled) {
      showVoiceNotice("請先在劇情語音中開啟語音");
      return;
    }
    if (playingVoiceSegmentId) return;
    const segments = collectStoryVoiceSegments();
    if (segments.length === 0) {
      showVoiceNotice("目前頁面還沒有可播放的角色對白");
      return;
    }

    let index = voiceSequenceIndexRef.current;
    if (index >= segments.length) {
      const restart = window.confirm("已經播放完，是否從頭開始？");
      if (!restart) return;
      index = 0;
      voiceSequenceIndexRef.current = 0;
    }
    setVoiceSequenceProgress({ current: index + 1, total: segments.length });
    const completed = await playStoryVoice(segments[index]);
    if (!completed) return;

    const nextIndex = index + 1;
    if (nextIndex < segments.length) {
      voiceSequenceIndexRef.current = nextIndex;
      return;
    }

    voiceSequenceIndexRef.current = segments.length;
  }, [collectStoryVoiceSegments, playStoryVoice, playingVoiceSegmentId, showVoiceNotice, uiPrefs.voiceEnabled]);

  /** 結尾的失敗訊息收掉：那一次已經換成新的了 */
  function dropTrailingFailures(sessionId: string) {
    const rows = loadStoryMessages(sessionId), kept = withoutTrailingFailures(rows);
    if (kept !== rows) replaceStoryMessages(sessionId, kept);
  }

  /** 收到她這一句的回覆：記成兩則新的動靜，該整理就整理 */
  function countStoryRound(characterId: string) {
    const memoryCharacterIds = currentSession?.participantIds?.length ? currentSession.participantIds : [characterId];
    const storyCharacters = memoryCharacterIds
      .map((id) => characters.find((character) => character.id === id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
    if (!storyCharacters.length || currentSession?.independentStory) return;
    void (async () => {
      try {
        for (const storyCharacter of storyCharacters) {
          incrementEventCounter(storyCharacter.id);
          incrementEventCounter(storyCharacter.id);
          await maybeRunSummarization(storyCharacter.id, storyCharacter.name);
        }
      } catch (err) {
        console.warn("[StoryApp] Memory counter/summarization failed:", err);
      }
    })();
  }

  async function handleSend(userTextInput: string) {
    const userText = userTextInput.trim();
    if (!activeSessionId || !userText || isGenerating || activeStoryGenerationRuns.has(activeSessionId)) return;
    const sessionId = activeSessionId;
    const characterId = activeCharacterId;

    dropTrailingFailures(sessionId);
    const asked = pushStoryMessage({
      sessionId,
      role: "user",
      rawContent: userText,
      renderedContent: userText,
    });
    setMessages(loadStoryMessages(sessionId));
    setStorageVersion((value) => value + 1);
    userScrolledDuringGenRef.current = false;
    markGenerating(sessionId, true);
    const generationRun = createStoryGenerationRun(sessionId, [asked.id]);
    const generationRunId = generationRun.runId;
    // 離開劇情照樣收完存好（這次已經扣了），只有按停止才算不要
    const isCurrentGeneration = () => isStoryGenerationRunActive(sessionId, generationRunId);

    try {
      const historyForGeneration = loadStoryMessages(sessionId);
      const result = await generateStoryOnce(sessionId, characterId, historyForGeneration, {
        sessionFoldTags: currentSession?.foldTags,
        sessionContextExcludedTags: currentSession?.contextExcludedTags,
        settings: currentSession?.settings,
        script: currentSession?.script,
        fileEdits: currentSession?.fileEdits,
        world: currentSession?.worldOn ? { edits: currentSession.worldEdits } : undefined,
        floatingChatContext: readFloatingChatContext(),
        participantIds: currentSession?.participantIds || [characterId],
        storyMemory: {
          independent: currentSession?.independentStory,
          inheritRecentMemory: currentSession?.inheritRecentMemory ?? true,
          startedAt: currentSession?.createdAt,
        },
        signal: generationRun.controller.signal,
      });
      if (!isCurrentGeneration() || !storySessionExists(sessionId)) return;
      const assistantMessage = pushStoryMessage({
        sessionId,
        role: "assistant",
        rawContent: result.rawText,
        renderedContent: result.renderedText,
        storySummary: result.storySummary,
        regexSignature: result.regexSignature,
        parserVersion: result.parserVersion,
        ...(result.cut ? { cut: result.cut } : {}),
        ...(result.fileOps ? { fileOps: result.fileOps } : {}),
        ...(result.hisSide ? { hisSide: result.hisSide } : {}),
        ...(result.ending ? { ending: result.ending } : {}),
        ...(result.worldOps ? { worldOps: result.worldOps } : {}),
      });
      if (activeSessionIdRef.current === sessionId) {
        setMessages(loadStoryMessages(sessionId)); // 按會話從儲存重讀，杜絕跨會話串訊息
      }
      openEndingIfAny(sessionId, assistantMessage);
      setStorageVersion((value) => value + 1);

      countStoryRound(characterId);
    } catch (error) {
      if (!isCurrentGeneration() || isAbortLikeError(error) || !storySessionExists(sessionId)) return;
      if (error instanceof GenerationBusyError) { showVoiceNotice(error.message); return; }
      const errText = error instanceof Error ? error.message : "劇情生成失敗，請稍後再試。";
      const systemMessage = pushStoryMessage({
        sessionId,
        role: "system",
        rawContent: errText,
        renderedContent: errText,
      });
      if (activeSessionIdRef.current === sessionId) {
        setMessages(loadStoryMessages(sessionId));
      }
      setStorageVersion((value) => value + 1);
    } finally {
      if (finishStoryGenerationRun(sessionId, generationRunId)) {
        markGenerating(sessionId, false);
      }
    }
  }

  // 私聊邀請/快捷新分線進入後，由角色直接開場；提示只參與本次生成，不渲染成使用者氣泡。
  useEffect(() => {
    const session = currentSession;
    const prompt = session?.autoStartPrompt?.trim();
    if (!ready || !session || !prompt || !activeCharacterId || isGenerating) return;
    if (autoStartedSessionIdsRef.current.has(session.id)) return;
    autoStartedSessionIdsRef.current.add(session.id);
    runAutoStart(session, prompt);
  }, [activeCharacterId, activeSessionId, currentSession?.autoStartPrompt, ready]);

  function runAutoStart(session: StorySession, prompt: string) {
    if (!activeCharacterId || activeStoryGenerationRuns.has(session.id)) return;
    // 先收走，重開不會自己再送一次；沒寫成時她按「重新生成」或「續寫」才照這份再開
    updateStorySession(session.id, { autoStartPrompt: undefined, autoStartRequestedAt: undefined, autoStartRetry: prompt });
    setStorageVersion((value) => value + 1);
    const sessionId = session.id;
    const characterId = activeCharacterId;
    const virtualMessage: StoryMessage = {
      id: `story_auto_${Date.now()}`,
      sessionId,
      role: "user",
      rawContent: prompt,
      renderedContent: prompt,
      createdAt: session.autoStartRequestedAt || new Date().toISOString(),
    };
    userScrolledDuringGenRef.current = false;
    markGenerating(sessionId, true);
    const generationRun = createStoryGenerationRun(sessionId);
    const generationRunId = generationRun.runId;
    // 離開劇情照樣收完存好（這次已經扣了），只有按停止才算不要
    const isCurrentGeneration = () => isStoryGenerationRunActive(sessionId, generationRunId);

    // 寫成了、或又失敗了才換掉上一次的失敗訊息；中途按停止就留著，還按得到重新生成
    const clearOldFailures = () => dropTrailingFailures(sessionId);

    void generateStoryOnce(sessionId, characterId, [...loadStoryMessages(sessionId), virtualMessage], {
      sessionFoldTags: session.foldTags,
      sessionContextExcludedTags: session.contextExcludedTags,
      settings: session.settings,
      script: session.script,
      fileEdits: session.fileEdits,
      world: session.worldOn ? { edits: session.worldEdits } : undefined,
      floatingChatContext: readFloatingChatContext(),
      participantIds: session.participantIds || [characterId],
      storyMemory: {
        independent: session.independentStory,
        inheritRecentMemory: session.inheritRecentMemory ?? true,
        startedAt: session.createdAt,
      },
      signal: generationRun.controller.signal,
    }).then((result) => {
      if (!isCurrentGeneration() || !storySessionExists(sessionId)) return;
      clearOldFailures();
      const assistantMessage = pushStoryMessage({
        sessionId,
        role: "assistant",
        rawContent: result.rawText,
        renderedContent: result.renderedText,
        storySummary: result.storySummary,
        regexSignature: result.regexSignature,
        parserVersion: result.parserVersion,
        ...(result.cut ? { cut: result.cut } : {}),
        ...(result.fileOps ? { fileOps: result.fileOps } : {}),
        ...(result.hisSide ? { hisSide: result.hisSide } : {}),
        ...(result.ending ? { ending: result.ending } : {}),
        ...(result.worldOps ? { worldOps: result.worldOps } : {}),
      });
      updateStorySession(sessionId, { autoStartRetry: undefined, updatedAt: assistantMessage.createdAt });
      if (activeSessionIdRef.current === sessionId) setMessages(loadStoryMessages(sessionId));
      openEndingIfAny(sessionId, assistantMessage);
      setStorageVersion((value) => value + 1);

      if (!session.independentStory) {
        for (const id of session.participantIds?.length ? session.participantIds : [characterId]) {
          const item = characters.find((candidate) => candidate.id === id);
          if (!item) continue;
          incrementEventCounter(item.id);
          void maybeRunSummarization(item.id, item.name).catch(() => undefined);
        }
      }
    }).catch((error) => {
      if (!isCurrentGeneration() || isAbortLikeError(error) || !storySessionExists(sessionId)) return;
      if (error instanceof GenerationBusyError) { showVoiceNotice(error.message); return; }
      const text = error instanceof Error ? error.message : "劇情自動開場失敗，按「重新生成」再試一次。";
      clearOldFailures();
      pushStoryMessage({ sessionId, role: "system", rawContent: text, renderedContent: text, retry: { auto: true } });
      if (activeSessionIdRef.current === sessionId) setMessages(loadStoryMessages(sessionId));
      setStorageVersion((value) => value + 1);
    }).finally(() => {
      if (finishStoryGenerationRun(sessionId, generationRunId)) markGenerating(sessionId, false);
    });
  }

  /** again：上次沒回成，照她那一句再要一次回覆，不再送一次那句 */
  async function handleFloatingChatSend(again = false) {
    const text = again ? floatingFailure?.asked ?? "" : floatingChatDraft.trim();
    if (!text || !activeCharacterId || floatingChatGenerating || floatingSendingRef.current) return;
    floatingSendingRef.current = true;
    const draftKey = floatingDraftKey;
    let written = false;
    const storySessionId = activeSessionId;
    const characterId = activeCharacterId;
    const characterName = currentCharacter?.name || "角色";
    const userName = userIdentity?.name || "使用者";
    if (!again) setFloatingChatDraft("");
    setFloatingChatGenerating(true);
    try {
      await hydrateChatStorage();
      const chatSession = activeGroup ? floatingChatSession : createOrGetSession(characterId);
      if (!chatSession) throw new Error("若沒有群聊建議先建一個群聊");
      // 圍觀群、被禁言：跟聊天室一樣不能說話，寫好的字留著
      const blocked = groupSpeakBlock(chatSession).replace("，只能點生成", ""); // 小手機裡沒有生成鈕
      if (blocked) throw new Error(blocked);
      const asked = again
        ? loadChatMessages(chatSession.id).filter((item) => item.role === "user" && item.content === text).at(-1)
        : pushChatMessage({ sessionId: chatSession.id, role: "user", content: text, origin: "story_floating_phone" });
      written = true;
      const failedBefore = openReplyFailures(chatSession.id);
      setFloatingChatVersion((value) => value + 1);

      const history = loadChatMessages(chatSession.id);
      const replyLines: string[] = [];
      /** 等的時候她把那句刪掉了：這次的回覆不寫進去 */
      const askedGone = () => isCauseDeleted(asked && [asked.id], loadChatMessages(chatSession.id));
      /** 每一句是聊天室的哪一則：之後收回、刪掉、改過，送劇情時才拿得掉 */
      const replySources: { id: string; content: string; text: string }[] = [];
      const addReplyLine = (saved: ChatMessage, line: string) => { replyLines.push(line); replySources.push({ id: saved.id, content: saved.content ?? "", text: line }); };
      if (activeGroup) {
        const results = await generateGroupChatCompletion(chatSession, history, undefined, { appTags: ["group_chat", "text"], noCalls: true });
        if (askedGone()) return;
        if (!results.length) throw new Error("群聊沒有返回可顯示的聊天內容");
        results.forEach((result) => {
          const parsed = parseAIResponse(result.responseText, []);
          const parts = parsed.parts.length ? parsed.parts.filter((part) => part.mediaType !== "voice_call" && part.mediaType !== "video_call") : [{ content: onlyInner(parsed) ? "" : result.responseText }];
          parts.forEach((part, index) => {
            const saved = pushChatMessage({
              sessionId: chatSession.id, role: "assistant", content: part.content,
              mediaType: part.mediaType, mediaData: part.mediaData,
              senderCharacterId: result.characterId, senderName: result.characterName,
              origin: "story_floating_phone",
              statusPanel: index === 0 ? (parsed.statusPanel || undefined) : undefined,
              innerMonologue: index === 0 ? (parsed.innerMonologue || undefined) : undefined,
              stateValues: index === 0 && parsed.stateValues.length ? parsed.stateValues : undefined,
              freshStateValues: index === 0 && parsed.freshStateValues.length ? parsed.freshStateValues : undefined,
            });
            const visible = part.content.trim() || part.mediaData?.label || (part.mediaType ? `[${part.mediaType}]` : "");
            if (visible) addReplyLine(saved, `${result.characterName}：${visible}`);
          });
        });
      } else {
        const completion = await generateChatCompletion(chatSession, history, { appTags: ["chat", "text"], appId: "chat", noCalls: true });
        if (askedGone()) return;
        const rawReply = flattenCompletionResult(completion).trim();
        if (!rawReply) throw new Error("角色沒有返回可顯示的聊天內容");
        const previousState = [...history].reverse().find((item) => item.stateValues?.length)?.stateValues || [];
        const parsed = parseAIResponse(rawReply, previousState);
        const parts = parsed.parts.length ? parsed.parts.filter((part) => part.mediaType !== "voice_call" && part.mediaType !== "video_call") : [{ content: onlyInner(parsed) ? "" : rawReply }];
        parts.forEach((part, index) => {
          const saved = pushChatMessage({
            sessionId: chatSession.id, role: "assistant", content: part.content,
            mediaType: part.mediaType, mediaData: part.mediaData,
            senderCharacterId: characterId, senderName: characterName, origin: "story_floating_phone",
            statusPanel: index === 0 ? (parsed.statusPanel || undefined) : undefined,
            innerMonologue: index === 0 ? (parsed.innerMonologue || undefined) : undefined,
            stateValues: index === 0 && parsed.stateValues.length ? parsed.stateValues : undefined,
            freshStateValues: index === 0 && parsed.freshStateValues.length ? parsed.freshStateValues : undefined,
          });
          const visible = part.content.trim() || part.mediaData?.label || (part.mediaType ? `[${part.mediaType}]` : "");
          if (visible) addReplyLine(saved, `${characterName}：${visible}`);
        });
        settleSessionMemory(chatSession.id);
      }
      deleteChatMessagesByIds(chatSession.id, failedBefore);

      const stamp = new Date().toLocaleString([], { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
      const transcriptWith = (speaker: string) => [
        `${STORY_PHONE_TRANSCRIPT_PREFIX} · ${stamp}】`,
        `${speaker}：${text}`,
        ...replyLines,
      ].join("\n");
      // 給模型看的照舊寫「使用者」；畫面上沒設身份名稱時跟小手機一樣寫「我」
      const transcript = transcriptWith(userName);
      // 等的時候這條分線刪掉了：私聊照存，劇情這邊不再補一筆
      if (storySessionId && storySessionExists(storySessionId)) {
        pushStoryMessage({ sessionId: storySessionId, role: "system", rawContent: transcript, renderedContent: transcriptWith(userIdentity?.name || "我"),
          ...(asked ? { phone: { sessionId: chatSession.id, lines: [{ id: asked.id, content: asked.content ?? "", text: `${userName}：${text}` }, ...replySources] } } : {}) });
        if (activeSessionIdRef.current === storySessionId) setMessages(loadStoryMessages(storySessionId));
      }
      // 這輪聊天就在懸浮小手機裡完成，使用者已經看過，不在劇情 APP 外保留未讀紅點；先關掉的、已經切到別的聊天的還沒看到，紅點留著
      if (floatingPhoneOpenRef.current && mountedRef.current && (floatingShownIdRef.current ?? chatSession.id) === chatSession.id) markChatSessionRead(chatSession.id);
      setFloatingChatVersion((value) => value + 1);
    } catch (error) {
      const message = error instanceof Error ? error.message : "懸浮聊天傳送失敗";
      // 還沒寫進聊天就失敗：字放回去
      if (!written && !again) setFloatingDrafts((all) => all[draftKey] ? all : { ...all, [draftKey]: text });
      const chatSession = floatingChatSession || loadChatSessions().find((item) => item.contactId === characterId && !item.isGroup);
      // 沒回成：聊天裡留一行（前一次的換掉），小手機裡那句下面說原因、按得到重新生成
      if (chatSession) pushReplyFailure(chatSession.id, `⚠️ ${written ? formatFailureLine(error) : `傳送失敗：${message}`}`, undefined, error);
      setFloatingChatVersion((value) => value + 1);
      if (!written || !floatingPhoneOpenRef.current) showVoiceNotice(message);
    } finally {
      floatingSendingRef.current = false;
      setFloatingChatGenerating(false);
    }
  }

  /** 目錄是設定頁裡的其中一頁：從書頁直接打開，選完就回到書頁 */
  function openSettings(view: StorySettingsView) {
    setMoreOpen(false);
    setSettingsView(view);
    setSettingsOpen(true);
  }

  function handleStopGeneration() {
    if (!activeSessionId) return;
    // 連點傳送的第二下會落在剛變成「停止」的同一顆按鈕上，不能算停止
    if (isAccidentalStop(activeStoryGenerationRuns.get(activeSessionId)?.startedAt)) return;
    const cancelled = cancelStoryGenerationRun(activeSessionId);
    if (!cancelled && !isGenerating) return;
    markGenerating(activeSessionId, false);
  }

  function handleTouchStart(clientX: number) {
    dragStartXRef.current = clientX;
    dragDeltaXRef.current = 0;
  }

  function handleTouchMove(clientX: number) {
    if (dragStartXRef.current == null) return;
    dragDeltaXRef.current = clientX - dragStartXRef.current;
  }

  function handleTouchEnd() {
    const dragStartX = dragStartXRef.current;
    const dragDeltaX = dragDeltaXRef.current;
    if (dragStartX == null) return;
    // 從右邊緣向左滑進入完整劇情設定頁
    const screenW = typeof window !== "undefined" ? window.innerWidth : 400;
    if (dragStartX > screenW - 32 && dragDeltaX < -54) {
      openSettings("all");
    }
    dragStartXRef.current = null;
    dragDeltaXRef.current = 0;
  }

  // ── Long-press & context menu handlers ──
  function getClampedContextMenuPoint(clientX: number, clientY: number) {
    if (typeof window === "undefined") return { x: clientX, y: clientY };
    const menuHalfWidth = 140;
    const menuHeight = 132;
    return {
      x: Math.min(Math.max(clientX, menuHalfWidth), window.innerWidth - menuHalfWidth),
      y: Math.min(Math.max(clientY + 12, 16), window.innerHeight - menuHeight),
    };
  }

  function handleMsgPointerDown(e: React.PointerEvent, msgId: string) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button,a,input,textarea,select,summary,iframe,[data-action],[data-story-interactive]")) return;
    // Don't preventDefault — it blocks clicks on <details>, <summary>, <input> etc. inside messages
    startPosRef.current = { x: e.clientX, y: e.clientY };
    longPressTriggeredRef.current = false;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      const point = startPosRef.current ?? { x: e.clientX, y: e.clientY };
      setContextMenuPoint(getClampedContextMenuPoint(point.x, point.y));
      setActiveMessageId(msgId);
      longPressTimerRef.current = null;
    }, 500);
  }
  function handleMsgPointerMove(e: React.PointerEvent) {
    if (!startPosRef.current) return;
    if (Math.abs(e.clientX - startPosRef.current.x) > 10 || Math.abs(e.clientY - startPosRef.current.y) > 10) {
      if (longPressTimerRef.current) { clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null; }
    }
  }
  function handleMsgPointerUp(e: React.PointerEvent) {
    startPosRef.current = null;
    if (longPressTimerRef.current) { clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null; }
    if (longPressTriggeredRef.current) { e.stopPropagation(); e.preventDefault(); longPressTriggeredRef.current = false; }
  }
  function handleMsgPointerCancel() {
    startPosRef.current = null; longPressTriggeredRef.current = false;
    if (longPressTimerRef.current) { clearTimeout(longPressTimerRef.current); longPressTimerRef.current = null; }
  }

  /** 他正接著寫的那段被刪掉：還沒寫完的取消，寫好的都留著 */
  function stopIfCauseDeleted() {
    const sessionId = activeSessionId;
    if (!isCauseDeleted(activeStoryGenerationRuns.get(sessionId)?.asked, loadStoryMessages(sessionId))) return;
    cancelStoryGenerationRun(sessionId);
    markGenerating(sessionId, false);
    showVoiceNotice("那段刪掉了，還沒寫完的已經取消");
  }
  function handleStoryDelete(msgId: string) {
    deleteStoryMessage(msgId);
    stopIfCauseDeleted();
    setMessages(prev => prev.filter(m => m.id !== msgId));
    setActiveMessageId(null);
    setStorageVersion(v => v + 1);
  }
  function handleStoryDeleteFrom(msgId: string) {
    deleteStoryMessagesFrom(activeSessionId, msgId);
    stopIfCauseDeleted();
    setMessages(prev => { const idx = prev.findIndex(m => m.id === msgId); return idx >= 0 ? prev.slice(0, idx) : prev; });
    setActiveMessageId(null);
    setStorageVersion(v => v + 1);
  }
  /** 會刪掉段落的先問；重試最後一段不動到別段，直接重寫 */
  function askStoryDelete(kind: "one" | "from" | "retry", msgId: string, /** 選了「說哪裡不對」：只重寫最後一段也開視窗 */ why = false) {
    setActiveMessageId(null);
    const from = loadStoryMessagesFrom(activeSessionId, msgId);
    const target = from[0];
    if (!target) return;
    // 後面只剩失敗訊息時，重試不會刪到內容，不用問
    const loses = from.some(m => m.id !== msgId && !isStoryFailureNotice(m));
    if (kind === "retry" && !loses && !why) { void handleStoryRetry(msgId); return; }
    setRewriteReason(kind === "retry" ? rewriteDraftsRef.current.get(msgId) ?? "" : "");
    // 重試自己寫的那段會留著它，只刪後面的
    const count = kind === "one" ? 1 : from.length - (kind === "retry" && target.role === "user" ? 1 : 0);
    setPendingDelete({ kind, id: msgId, count, ...(kind === "retry" && !loses ? { last: true } : {}) });
  }
  function confirmStoryDelete() {
    if (!pendingDelete) return;
    const { kind, id } = pendingDelete, reason = rewriteReason.trim();
    setPendingDelete(null);
    setRewriteReason("");
    if (kind === "retry") { if (reason) rewriteDraftsRef.current.set(id, reason); else rewriteDraftsRef.current.delete(id); }
    if (kind === "one") handleStoryDelete(id);
    else if (kind === "from") handleStoryDeleteFrom(id);
    else void handleStoryRetry(id, false, false, reason);
  }
  function handleStoryEditStart(msg: StoryMessage) {
    setEditingMessageId(msg.id);
    setEditingContent(msg.rawContent); // 僅作為非受控 textarea 的初始值
    editingDraftRef.current = msg.rawContent;
    setActiveMessageId(null);
  }
  function handleStoryEditSave() {
    const draft = editingDraftRef.current;
    if (!editingMessageId) return;
    if (!draft.trim()) { showVoiceNotice("內容不能是空的；不要這一段的話，長按它選刪除"); return; }
    let newRawContent = draft.trim();
    // Apply runOnEdit regex rules (placement=2, isEdit=true) to the edited content.
    try {
      const { regexes } = getStoryRenderSignature(activeCharacterId);
      if (regexes.length > 0) {
        const macroEngine = new MacroEngine(currentCharacter?.name ?? "", userIdentity?.name ?? "使用者");
        newRawContent = applyEditOutputRegex(newRawContent, regexes, { macroEngine, activeTags: ["story"] });
      }
    } catch {
      // If regex resolution fails, proceed with unmodified content
    }
    editStoryMessage(editingMessageId, newRawContent);
    setMessages(prev => prev.map(m => m.id === editingMessageId
      ? { ...m, rawContent: newRawContent, renderedContent: undefined, regexSignature: undefined, parserVersion: undefined }
      : m
    ));
    setEditingMessageId(null);
    setEditingContent("");
    setStorageVersion(v => v + 1);
  }
  function handleStoryCopy(text: string) {
    const fallbackCopy = () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
      document.body.appendChild(ta); ta.focus(); ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
    };
    if (navigator.clipboard?.writeText) { navigator.clipboard.writeText(text).catch(fallbackCopy); }
    else { fallbackCopy(); }
    setActiveMessageId(null);
  }
  /** 從這段接著寫：保留這段（含已編輯的內容），截掉後面的段落後續寫；後面有段落時先確認 */
  function handleStoryContinueFrom(msgId: string) {
    setActiveMessageId(null);
    const idx = messages.findIndex(m => m.id === msgId);
    if (idx === -1 || isGenerating) return;
    // 後面只剩失敗訊息時不會刪到內容，不用問
    if (messages.slice(idx + 1).some(m => !isStoryFailureNotice(m))) setContinueFromId(msgId);
    else void handleStoryRetry(msgId, true);
  }
  /** 失敗訊息下面的「重新生成」：使用者自己按才送，照那次原本的做法，不會多存一句 */
  function handleStoryFailureRetry() {
    const plan = storyRetryPlan(messages, currentSession?.autoStartRetry);
    if (!plan || isGenerating || !currentSession) return;
    if ("auto" in plan) { if (currentSession.autoStartRetry) runAutoStart(currentSession, currentSession.autoStartRetry); return; }
    const { msgId, keepSelf, resumeCut } = plan;
    if (keepSelf && resumeCut) void handleStoryRetry(msgId, true, true);
    else if (keepSelf) handleStoryContinueFrom(msgId);
    else if (rewriteDraftsRef.current.has(msgId)) void handleStoryRetry(msgId, false, false, rewriteDraftsRef.current.get(msgId));
    else if (messages.find(m => m.id === msgId)?.role === "user") void handleStoryRetry(msgId);
    else askStoryDelete("retry", msgId);
  }
  async function handleStoryRetry(msgId: string, keepSelf = false, resumeCut = false, reason = "") {
    const msgIndex = messages.findIndex(m => m.id === msgId);
    if (msgIndex === -1) return;
    if (activeStoryGenerationRuns.has(activeSessionId)) return;
    const retryMessage = messages[msgIndex];
    // 小手機聊完接回來的那段也是內容，可以從它接著寫
    if (retryMessage.role === "system" && (isStoryFailureNotice(retryMessage) || !keepSelf)) return;
    const sessionId = activeSessionId;
    const characterId = activeCharacterId;
    const contextMessages = retryMessage.role === "user" || keepSelf
      ? messages.slice(0, msgIndex + 1)
      : messages.slice(0, msgIndex);
    const firstDiscardedMessage = messages[contextMessages.length];
    const discarded = firstDiscardedMessage
      ? loadStoryMessagesFrom(sessionId, firstDiscardedMessage.id).filter((message) => !isStoryFailureNotice(message))
      : [];
    const discardedIds = new Set(firstDiscardedMessage ? loadStoryMessagesFrom(sessionId, firstDiscardedMessage.id).map((message) => message.id) : []);
    const keptIds = new Set(loadStoryMessages(sessionId).filter((message) => !discardedIds.has(message.id)).map((message) => message.id));
    const rejected = discarded.find((message) => message.role === "assistant");
    const rejectedText = rejected ? storyProseOf(rejected.rawContent) : "";
    let savedRetry = false;
    // 沒重寫成（失敗或按了停止）：原本那幾段放回來，不會兩頭空
    const restoreDiscarded = () => {
      if (savedRetry || discarded.length === 0 || !storySessionExists(sessionId)) return;
      const rest = loadStoryMessages(sessionId);
      // 這段時間又寫了新的，就不把舊的塞回去
      if (rest.some((message) => !keptIds.has(message.id))) return;
      replaceStoryMessages(sessionId, [...rest, ...discarded]);
      if (activeSessionIdRef.current === sessionId) setMessages(loadStoryMessages(sessionId));
    };
    if (firstDiscardedMessage) {
      deleteStoryMessagesFrom(activeSessionId, firstDiscardedMessage.id);
    }
    setMessages(contextMessages);
    setActiveMessageId(null);
    setStorageVersion(v => v + 1);
    // 重試會截掉一條長訊息，內容變矮時瀏覽器把滾動位置鉗回新底部，
    // 看起來像"頁面跳到上面"；這裡主動貼底，讓視線落在生成指示器上
    autoBottomLockRef.current = true;
    requestAnimationFrame(() => scrollStoryToBottom());
    userScrolledDuringGenRef.current = false;
    markGenerating(sessionId, true);
    const generationRun = createStoryGenerationRun(sessionId, contextMessages.slice(-1).map((message) => message.id));
    const generationRunId = generationRun.runId;
    // 離開劇情照樣收完存好（這次已經扣了），只有按停止才算不要
    const isCurrentGeneration = () => isStoryGenerationRunActive(sessionId, generationRunId);
    try {
      // 接在助手段落後續寫時補一條不入庫的「繼續」，避免請求以助手訊息結尾
      const generationHistory = keepSelf && retryMessage.role !== "user"
        ? [...contextMessages, (() => {
          // 斷在半路的那段：改成「從斷點接下去」，不是另起一段
          const trigger = resumeCut ? llmResumeInstruction(retryMessage.renderedContent || retryMessage.rawContent) : "繼續";
          return { id: "story-continue-trigger", sessionId, role: "user" as const, rawContent: trigger, renderedContent: trigger, createdAt: new Date().toISOString() };
        })()]
        : contextMessages;
      const result = await generateStoryOnce(sessionId, characterId, generationHistory, {
        sessionFoldTags: currentSession?.foldTags,
        sessionContextExcludedTags: currentSession?.contextExcludedTags,
        settings: currentSession?.settings,
        script: currentSession?.script,
        fileEdits: currentSession?.fileEdits,
        world: currentSession?.worldOn ? { edits: currentSession.worldEdits } : undefined,
        floatingChatContext: readFloatingChatContext(),
        participantIds: currentSession?.participantIds || [characterId],
        storyMemory: {
          independent: currentSession?.independentStory,
          inheritRecentMemory: currentSession?.inheritRecentMemory ?? true,
          startedAt: currentSession?.createdAt,
        },
        ...(reason ? { rewrite: { reason, rejected: rejectedText } } : {}),
        signal: generationRun.controller.signal,
      });
      if (!isCurrentGeneration() || !storySessionExists(sessionId)) return;
      savedRetry = true;
      rewriteDraftsRef.current.delete(msgId);
      const assistantMessage = pushStoryMessage({
        sessionId, role: "assistant",
        rawContent: result.rawText, renderedContent: result.renderedText,
        storySummary: result.storySummary, regexSignature: result.regexSignature, parserVersion: result.parserVersion,
        ...(result.cut ? { cut: result.cut } : {}),
        ...(result.fileOps ? { fileOps: result.fileOps } : {}),
        ...(result.hisSide ? { hisSide: result.hisSide } : {}),
        ...(result.ending ? { ending: result.ending } : {}),
        ...(result.worldOps ? { worldOps: result.worldOps } : {}),
      });
      if (activeSessionIdRef.current === sessionId) setMessages(loadStoryMessages(sessionId));
      openEndingIfAny(sessionId, assistantMessage);
      setStorageVersion(v => v + 1);
      // 上次沒回成、這次才第一次回到她那句：跟一次就成功的一樣算。重寫已經有的回覆不重算
      if (retryMessage.role === "user" && discarded.length === 0) countStoryRound(characterId);
    } catch (error) {
      if (!isCurrentGeneration() || isAbortLikeError(error) || !storySessionExists(sessionId)) return;
      if (error instanceof GenerationBusyError) { showVoiceNotice(error.message); return; }
      const errText = error instanceof Error ? error.message : "重試失敗，請稍後再試。";
      restoreDiscarded();
      pushStoryMessage({ sessionId, role: "system", rawContent: errText, renderedContent: errText, retry: { msgId, keepSelf, resumeCut } });
      if (activeSessionIdRef.current === sessionId) setMessages(loadStoryMessages(sessionId));
      setStorageVersion(v => v + 1);
    } finally {
      restoreDiscarded();
      if (finishStoryGenerationRun(sessionId, generationRunId)) {
        markGenerating(sessionId, false);
      }
    }
  }

  // 快捷輸入面板：選項與游標位置來自公用倉庫中當前角色選中的方案；選項全空時回落預設符號
  const activeQuickInputScheme = resolveActiveQuickInputScheme(uiPrefs, schemeRepo);
  const quickInputOptionsRaw = activeQuickInputScheme.options.filter((item) => item.trim());
  const quickInputOptions = quickInputOptionsRaw.length > 0 ? quickInputOptionsRaw : STORY_DEFAULT_QUICK_INPUT_OPTIONS;
  const quickInputCursor = activeQuickInputScheme.cursor ?? "middle";

  const bareHeader = (
    <div className="story-header">
      <div className="story-header-safe-area" />
      <div className="story-header-content">
        <div className="story-header-left">
          <button className="story-top-btn" onClick={onClose} aria-label="關閉劇情模式"><BackIcon /></button>
        </div>
        <div className="story-header-center">劇情</div>
        <div className="story-header-right" />
      </div>
    </div>
  );

  if (!ready) {
    return (
      <div className="story-app-shell" data-story-theme="paper" data-art="on" aria-busy={!loadFailed} ref={(shell) => { if (shell) placeStoryArt(shell); }}>
        <StoryBookArt theme="paper" />
        <div className="story-shell-inner">
          {bareHeader}
          {loadFailed ? (
            <p className="story-settings-empty" role="alert">
              劇情沒讀出來，寫過的都還在。
              <button type="button" className="story-inline-edit-btn" onClick={() => { setLoadFailed(false); setLoadTry((n) => n + 1); }}>再試一次</button>
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  const casts = storyCasts(pickable, characters, storyGroups.filter((group) => !allHiddenIn("story", group.characterIds)));
  const target = loadStoryActiveTarget();
  const shelf = shelfOpen || !currentCharacter || !currentSession ? (
    <StoryShelf
      books={storyShelfBooks(casts, (cast) => loadStorySessionsForOwner(cast.ownerType, cast.ownerId), loadStoryActivePageMap())}
      lastKey={target ? storyCastKey(target) : ""}
      casts={casts}
      characters={characters}
      pickable={pickable}
      generating={generatingSessionIds}
      formatTime={formatStoryTime}
      chapterName={chapterNumber}
      placeArt={placeStoryArt}
      onClose={onClose}
      onOpen={(book: StoryShelfBook) => openStoryBook(book.cast, book.current)}
      onStartScript={handleScriptStart}
      onStartBlank={handleBlankStart}
      onCreateGroup={handleStoryGroupCreate}
    />
  ) : null;
  if (!currentCharacter || !currentSession) return shelf;

  // 打開劇情之後才寫好的那一段輕輕浮上來；翻舊的不動
  const isFreshMessage = (createdAt: string) => {
    const at = Date.parse(createdAt);
    return at > openedAtRef.current && Date.now() - at < 3000;
  };

  const sessionScope = `.story-session-${currentSession.id}`;
  const showBookArt = !uiPrefs.wallpaper && !customCssHasBackground(currentSession.customCSS);
  const sectionIndex = storyChapterOf(ownerSessions, currentSession.id);
  const isMainBranch = (currentSession.branchId || "main") === "main";
  const branchTitle = currentSession.branchName || (isMainBranch ? "主線劇情" : "分線劇情");
  // 失敗訊息不是故事內容，不算進則數
  const writtenCount = messages.filter((message) => !isStoryFailureNotice(message)).length;
  const lastRow = messages.at(-1);
  const storyStatus = isGenerating ? "撰寫中…" : lastRow && isStoryFailureNotice(lastRow) ? "還沒寫成" : lastRow?.cut ? "尚未寫完" : messages.length ? "可續寫" : "尚未開始";

  if (settingsOpen) {
    return (
      <div className={`story-app-shell story-session-${currentSession.id}`} data-story-theme={uiPrefs.theme || "paper"} data-art="page" style={storyShellStyle}>
        {customFontFace ? <style>{customFontFace}</style> : null}
        <StorySettingsPage
          view={settingsView}
          characters={characters}
          activeCharacterId={activeCharacterId}
          activeGroupId={activeGroupId}
          groups={storyGroups.filter((group) => group.id === activeGroupId || !allHiddenIn("story", group.characterIds))}
          ownerSessions={ownerSessions}
          activeSessionId={activeSessionId}
          userName={userIdentity?.name || "使用者"}
          userGender={userIdentity?.gender}
          uiPrefs={uiPrefs}
          hideSpoilers={hideSpoilers}
          onHideSpoilersChange={changeHideSpoilers}
          settings={storySettings}
          schemeRepo={schemeRepo}
          foldTags={foldTagsDraft}
          contextExcludedTags={contextExcludedTagsDraft}
          onClose={() => setSettingsOpen(false)}
          onShelf={openShelf}
          onGroupRename={(groupId, name) => {
            updateStoryGroup(groupId, { name });
            setStorageVersion((value) => value + 1);
          }}
          onGroupDelete={handleStoryGroupDelete}
          onSessionSelect={handleStorySessionSelect}
          onBranchCreate={handleStoryBranchCreate}
          onBranchDelete={handleStoryBranchDelete}
          onSessionUpdate={handleStorySessionUpdate}
          onExportSession={handleExportStorySession}
          onExportAll={handleExportAllStories}
          onUiPrefsChange={(next) => applySessionUpdates({ uiPrefs: next })}
          onSettingsChange={(next) => applySessionUpdates({ settings: next })}
          onSchemeRepoChange={saveStorySchemeRepository}
          onTagsChange={(foldTags, contextExcludedTags) => {
            setFoldTagsDraft(foldTags);
            setContextExcludedTagsDraft(contextExcludedTags);
            applySessionUpdates({ foldTags: foldTags.trim() || undefined, contextExcludedTags: contextExcludedTags.trim() || undefined });
          }}
          onOpenCss={() => {
            setSettingsOpen(false);
            setCssFromSettings(true);
            setCssModalOpen(true);
          }}
          onRebuildCache={() => {
            try {
              const rebuilt = rebuildStorySessionRenderCache(activeCharacterId, currentSession.id, { sessionFoldTags: currentSession.foldTags });
              setMessages(rebuilt);
              setStorageVersion((value) => value + 1);
              alert(`重新整理完成，${rebuilt.length} 則訊息已更新`);
            } catch (error) {
              alert(error instanceof Error ? error.message : "重新整理失敗，檢查一下 API 綁定");
            }
          }}
        />
      </div>
    );
  }

  return <>
    <div
      data-shelved={shelfOpen ? "" : undefined}
      className={`story-app-shell story-session-${currentSession.id}`}
      data-story-theme={uiPrefs.theme || "paper"}
      data-art={showBookArt ? "on" : "off"}
      style={storyShellStyle}
      onTouchStart={(event) => handleTouchStart(event.touches[0]?.clientX || 0)}
      onTouchMove={(event) => handleTouchMove(event.touches[0]?.clientX || 0)}
      onTouchEnd={handleTouchEnd}
      onMouseDown={(event) => handleTouchStart(event.clientX)}
      onMouseMove={(event) => {
        if (dragStartXRef.current != null) handleTouchMove(event.clientX);
      }}
      onMouseUp={handleTouchEnd}
      onMouseLeave={handleTouchEnd}
    >
      {/* Styles moved to styles/story.css */}
      {customFontFace ? <style>{customFontFace}</style> : null}
      {showBookArt ? <StoryBookArt theme={uiPrefs.theme || "paper"} /> : null}
      {uiPrefs.wallpaper ? <div className="story-wallpaper-layer" style={{ backgroundImage: `url(${uiPrefs.wallpaper})` }} /> : null}
      {currentSession.customCSS ? (
        <SessionCustomCSS css={currentSession.customCSS} scope={sessionScope} />
      ) : null}

      <div className="story-shell-inner" ref={shellInnerRef}>

        {/* ====== 固定頂部標題欄 ====== */}
        <div className="story-header">
          <div className="story-header-safe-area" />
          <div className="story-header-content">
            <div className="story-header-left">
              <button className="story-top-btn" onClick={openShelf} aria-label="返回書架"><BackIcon /></button>
            </div>
            <div className="story-header-center">
              <span className="story-header-name">劇情</span>
              {/* 捲過章節標題後，換成書眉：頭像、名字、這一章 */}
              <div className="story-header-person">
                <Avatar src={storyAvatar || undefined} name={storyDisplayName} size="sm" />
                <div className="story-running-title"><span>{storyDisplayName}</span><small>{branchTitle}</small></div>
              </div>
            </div>
            <div className="story-header-right">
              <button className="story-top-btn story-aa-btn" onClick={() => { setCssFromSettings(false); setCssModalOpen(true); }} aria-label="頁面樣式">Aa</button>
              <button className="story-top-btn" onClick={() => setMoreOpen((open) => !open)} aria-label="更多" aria-haspopup="menu" aria-expanded={moreOpen}><MoreIcon /></button>
            </div>
          </div>
        </div>

        <div
          className="story-stage"
          ref={scrollRef}
          onWheel={() => { if (isGenerating) userScrolledDuringGenRef.current = true; }}
          onTouchMove={() => { if (isGenerating) userScrolledDuringGenRef.current = true; }}
          onScroll={(event) => {
            const node = event.currentTarget;
            stageScrollMemoRef.current = node.scrollTop; // 持續記錄，供設定頁返回時恢復
            node.closest(".story-app-shell")?.toggleAttribute("data-running", node.scrollTop > 110);
            if (performance.now() < foldToggleSuppressUntilRef.current) return;
            const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
            autoBottomLockRef.current = distanceFromBottom <= 12;
          }}
        >
          <div className="story-stage-inner">
            
            {/* ====== 章節標題 ====== */}
            <div className="story-meta">
              <div className="story-meta-layout">
                <div className="story-meta-body">
                  <div className="story-meta-chapter">{[sectionIndex ? `第${chapterNumber(sectionIndex)}章` : "", isMainBranch ? branchTitle : ""].filter(Boolean).join(" · ")}</div>
                  <div className="story-meta-title">{isMainBranch ? storyDisplayName : branchTitle}</div>
                  <div className="story-meta-tags">{userIdentity?.name || "我"} × {storyDisplayName}</div>
                  <div className="story-reading-stats">{writtenCount || !messages.length ? <span>{writtenCount} 則訊息</span> : null}<strong>{storyStatus}</strong></div>
                </div>
                <StoryCoverPlate image={ownerMainSession?.storyAvatar} name={storyDisplayName} />
              </div>
            </div>

            {messages.length === 0 ? (
              <div className="story-empty">
                                <div>
                  <div className="story-empty-title">故事從這裡開始</div>
                  <div className="story-empty-desc">從底部輸入一段引導，劇情會繼續展開。</div>
                </div>
              </div>
            ) : (
              <>
                {hasMoreMessages ? (
                  <button
                    type="button"
                    className="story-load-more-btn"
                    onClick={loadMoreMessages}
                  >
                    <span>檢視更多訊息</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <polyline points="18 15 12 9 6 15" />
                    </svg>
                  </button>
                ) : null}
                {visibleMessages.map((message) => {
                  const speakerName = message.role === "user"
                    ? (userIdentity?.name?.trim() || "我")
                    : message.role === "assistant"
                      ? storyDisplayName
                      : "系統";
                  const avatarUrl = message.role === "user"
                    ? (userIdentity?.avatarUrl || undefined)
                    : message.role === "assistant"
                      ? (currentCharacter.avatar || undefined)
                      : undefined;
                  // 她用括號寫的是場外補充：置中小字，不算她說的話；整則都是時不放名字
                  const parts = message.role === "user" ? splitStoryAsides(message.rawContent) : [];
                  const hasAside = parts.some((part) => part.aside);
                  const onlyAside = hasAside && parts.every((part) => part.aside) && editingMessageId !== message.id;
                  return (
                    <article
                      key={message.id}
                      className="story-row"
                      data-aside={onlyAside ? "" : undefined}
                      data-role={message.role}
                      data-story-message-id={message.id}
                      data-fresh={isFreshMessage(message.createdAt) ? "" : undefined}
                      onPointerDown={(e) => handleMsgPointerDown(e, message.id)}
                      onPointerMove={handleMsgPointerMove}
                      onPointerUp={handleMsgPointerUp}
                      onPointerCancel={handleMsgPointerCancel}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setContextMenuPoint(getClampedContextMenuPoint(e.clientX, e.clientY));
                        setActiveMessageId(message.id);
                      }}
                    >
                      {message.role !== "system" && !onlyAside ? (
                        <div className="story-msg-head">
                          <div className="story-avatar-wrap">
                            <Avatar src={avatarUrl} name={speakerName} size="md" />
                          </div>
                          <div className="story-msg-meta">
                            <span className="story-msg-name">{speakerName}</span>
                            <span className="story-msg-time">{formatStoryTime(message.createdAt)}</span>
                          </div>
                        </div>
                      ) : null}
                      <div className="story-bubble-wrap" style={{ position: "relative" }}>
                        <div className="story-bubble">
                          {editingMessageId === message.id ? (
                            <div className="story-inline-edit">
                              <div className="story-grow-wrap" data-value={editingContent}>
                                <textarea
                                  autoFocus
                                  defaultValue={editingContent}
                                  onInput={(e) => {
                                    const el = e.currentTarget;
                                    editingDraftRef.current = el.value;
                                    const wrap = el.parentElement;
                                    if (wrap) wrap.dataset.value = el.value;
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); handleStoryEditSave(); }
                                    if (e.key === "Escape") { setEditingMessageId(null); setEditingContent(""); }
                                  }}
                                />
                              </div>
                              <div className="story-inline-edit-actions">
                                <button onClick={() => { setEditingMessageId(null); setEditingContent(""); }} className="story-inline-edit-btn">取消</button>
                                <button onClick={handleStoryEditSave} className="story-inline-edit-btn story-inline-edit-btn-save">儲存</button>
                              </div>
                            </div>
                          ) : hasAside ? parts.map((part, index) => part.aside
                            ? <div key={index} className="story-aside">{part.text}</div>
                            : <StoryHtmlRenderer key={index} content={part.text} messageId={message.id} serifIframeFallback />
                          ) : (
                            <StoryHtmlRenderer
                              content={message.renderedContent || message.rawContent}
                              messageId={message.id}
                              onOptionSelect={handleOptionSelect}
                              onVoicePlay={message.role === "assistant" ? handleStoryVoicePlay : undefined}
                              voiceCharacter={currentCharacter?.name}
                              voiceUser={userIdentity?.name?.trim() || undefined}
                              voiceUserPronoun={userPronouns(userIdentity?.gender).third}
                              playingVoiceSegmentId={playingVoiceSegmentId}
                              statusRenderHtml={activeStatusRenderHtml}
                              theaterRenderHtml={activeTheaterRenderHtml}
                              serifIframeFallback
                            />
                          )}
                        </div>
                        {activeMessageId === message.id && (() => {
                          const menu = (
                            <div
                              className="story-ctx-menu"
                              style={contextMenuPoint ? { left: contextMenuPoint.x, top: contextMenuPoint.y } : undefined}
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              <div className="story-ctx-time">{speakerName} · {formatStoryTime(message.createdAt)}</div>
                              <div style={{ display: "flex" }}>
                                <button onClick={() => handleStoryCopy(stripStoryAccents(message.rawContent))} className="story-ctx-btn">複製</button>
                                <button onClick={() => handleStoryEditStart(message)} className="story-ctx-btn">編輯</button>
                                {(message.role === "assistant" || message.role === "user") && (
                                  <button onClick={() => askStoryDelete("retry", message.id)} className="story-ctx-btn story-ctx-btn-danger">重試</button>
                                )}
                                {message.role === "assistant" && (
                                  <button onClick={() => askStoryDelete("retry", message.id, true)} className="story-ctx-btn story-ctx-btn-danger">說哪裡不對</button>
                                )}
                              </div>
                              <div style={{ display: "flex" }}>
                                {(message.role === "assistant" || message.role === "user") && (
                                  <button onClick={() => handleStoryContinueFrom(message.id)} className="story-ctx-btn">從這段接著寫</button>
                                )}
                                <button onClick={() => askStoryDelete("one", message.id)} className="story-ctx-btn story-ctx-btn-danger">刪除</button>
                                <button onClick={() => askStoryDelete("from", message.id)} className="story-ctx-btn story-ctx-btn-danger">刪除以下</button>
                              </div>
                              <div className="story-ctx-triangle" />
                            </div>
                          );
                          return shellInnerRef.current ? createPortal(menu, shellInnerRef.current) : menu;
                        })()}
                      </div>
                      {message.hisSide ? (
                        <section className="story-him">
                          <h3>他那邊</h3>
                          {message.hisSide.split(/\n+/).map((line, index) => <p key={index}>{line}</p>)}
                        </section>
                      ) : null}
                      {message.ending ? (
                        <button type="button" className="story-end-line" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSheet({ kind: "ending", messageId: message.id })}>
                          <small>結局</small><span>{message.ending.title}</span>
                        </button>
                      ) : null}
                      {message.role === "assistant" && message.cut && !isGenerating && message.id === visibleMessages[visibleMessages.length - 1]?.id ? (
                        <div className="story-cut" role="status" onPointerDown={(e) => e.stopPropagation()}>
                          <span>{LLM_CUT_MESSAGES[message.cut]}，這段還沒寫完。</span>
                          <button type="button" className="story-cut-btn" onClick={() => { void handleStoryRetry(message.id, true, true); }}>接著寫</button>
                        </div>
                      ) : null}
                      {!isGenerating && message.id === messages[messages.length - 1]?.id && isStoryFailureNotice(message)
                        && storyRetryPlan(messages, currentSession.autoStartRetry) ? (
                        <div className="story-cut" data-kind="retry" onPointerDown={(e) => e.stopPropagation()}>
                          <button type="button" className="story-cut-btn" onClick={handleStoryFailureRetry}>重新生成</button>
                        </div>
                      ) : null}
                    </article>
                  );
                })}
              </>
            )}
            {isGenerating ? (
              <StoryGeneratingIndicator
                characterName={storyDisplayName}
                avatar={currentCharacter.avatar || undefined}
              />
            ) : (<>
              <div className="story-meta-desc">「有些故事，在開始之前就已經寫好了結局。」</div>
              {writtenCount ? <div className="story-folio" aria-label={`共 ${writtenCount} 則訊息`}>— {writtenCount} —</div> : null}
            </>)}
          </div>
        </div>
      </div>

      {bookOpening && showBookArt ? (
        <div className="story-open" aria-hidden="true">
          <div className="story-open-leaf" onAnimationEnd={() => setBookOpening(false)}>
            <StoryCoverPlate image={ownerMainSession?.storyAvatar} name={storyDisplayName} />
            <strong>{isMainBranch ? storyDisplayName : branchTitle}</strong>
          </div>
        </div>
      ) : null}

      {moreOpen ? (
        <div className="story-more-backdrop" onClick={() => setMoreOpen(false)}>
          <div className="story-more-menu" role="menu" onClick={(event) => event.stopPropagation()}>
            <p><strong>{userIdentity?.name || "我"}、{storyDisplayName}</strong><span>{writtenCount || !messages.length ? `${writtenCount} 則訊息 · ` : ""}{storyStatus}</span></p>
            <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); setSheet({ kind: "file" }); }}>故事檔案</button>
            <button type="button" role="menuitem" onClick={() => openSettings("all")}>劇情設定</button>
          </div>
        </div>
      ) : null}

      {voiceNotice ? (
        <div className="story-voice-notice" role="status">{voiceNotice}</div>
      ) : null}

      <StoryComposer
        key={activeSessionId}
        draftKey={activeSessionId}
        isGenerating={isGenerating}
        appendRequest={composerAppendRequest}
        voiceEnabled={Boolean(uiPrefs.voiceEnabled)}
        voicePlaying={Boolean(playingVoiceSegmentId)}
        voiceProgress={voiceSequenceProgress}
        onSend={(text) => {
          if (!activeSessionId || isGenerating || activeStoryGenerationRuns.has(activeSessionId)) return false;
          void handleSend(text);
          return true;
        }}
        onContinue={() => {
          // 接在最後一段後面寫，不在故事裡留下一則「繼續」（跟「從這段接著寫」同一條路）
          const last = [...messages].reverse().find((message) => !isStoryFailureNotice(message));
          if (!last && currentSession?.autoStartRetry && !isGenerating) runAutoStart(currentSession, currentSession.autoStartRetry);
          else if (last && last.role !== "user" && !isGenerating) void handleStoryRetry(last.id, true);
          else void handleSend("繼續");
        }}
        autoReadingEnabled={Boolean(uiPrefs.autoReadingEnabled)}
        autoReading={autoReading}
        currentReadExpanded={currentReadExpanded}
        canAutoRead={writtenCount > 0}
        onToggleAutoReading={() => {
          if (autoReading) setAutoReading(false);
          else startAutoReading("latest");
        }}
        onCurrentReadControl={() => {
          if (!currentReadExpanded) setCurrentReadExpanded(true);
          else startAutoReading("current");
        }}
        onOpenCatalog={() => openSettings("catalog")}
        onStop={handleStopGeneration}
        onPlayNext={() => { void handlePlayNextStoryVoice(); }}
        quickInputEnabled={Boolean(uiPrefs.quickInputEnabled)}
        quickInputOptions={quickInputOptions}
        quickInputCursor={quickInputCursor}
      />

      {storySettings.floatingPhoneEnabled ? (
        <button className="story-floating-phone-ball" type="button" onClick={() => { setFloatingChatVersion((value) => value + 1); setFloatingPhoneOpen(true); }} aria-label="開啟懸浮小手機"><MiniPhoneIcon size={18} /></button>
      ) : null}
      {floatingPhoneOpen ? (
        <div className="story-mini-phone-overlay" onClick={() => setFloatingPhoneOpen(false)}>
          <section className="story-mini-phone" onClick={(event) => event.stopPropagation()}>
            <header><button type="button" onClick={() => setFloatingPhoneOpen(false)}><XMarkIcon width={15} /></button><div><Avatar src={storyAvatar || undefined} name={storyDisplayName} size="sm" /><strong>{activeGroup ? (floatingChatSession?.groupName || "選擇群聊") : currentCharacter.name}</strong></div><span /></header>
            {activeGroup ? (
              floatingGroupChatCandidates.length ? (
                <label className="story-mini-phone-group-select"><span>懸浮小手機群聊</span><select value={floatingChatSession?.id || ""} onChange={(event) => setFloatingGroupPick({ storyGroupId: activeGroup.id, sessionId: event.target.value })}>{floatingChatSession ? null : <option value="" disabled>選一個群聊</option>}{floatingGroupChatCandidates.map((item) => <option key={item.id} value={item.id}>{item.groupName || "未命名群聊"}</option>)}</select></label>
              ) : <p className="story-mini-phone-group-empty">若沒有群聊建議先建一個群聊</p>
            ) : null}
            <div className="story-mini-phone-messages" ref={miniPhoneScrollRef}>
              {floatingChatMessages.length ? floatingChatMessages.map((message) => (
                <div key={message.id} data-role={message.role}>
                  <small>{message.role === "user" ? (userIdentity?.name || "我") : (senderNameNow(message) || currentCharacter.name)} · {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
                  <p>{message.content || message.mediaData?.label || (message.mediaType ? `[${message.mediaType}]` : "")}</p>
                </div>
              )) : <p className="story-mini-phone-empty">{activeGroup && !floatingChatSession ? floatingPhoneHint : "還沒有線上聊天記錄"}</p>}
              {floatingFailure && !floatingChatGenerating ? <div data-role="system"><p><ChatNoticeLine view={floatingFailure.view} onRedo={() => void handleFloatingChatSend(true)} /></p></div> : null}
              {floatingChatGenerating ? <div className="story-mini-phone-typing"><i /><i /><i /></div> : null}
            </div>
            <div className="story-mini-phone-composer">
              <textarea
                rows={1}
                value={floatingChatDraft}
                onChange={(event) => setFloatingChatDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void handleFloatingChatSend();
                  }
                }}
                placeholder={activeGroup && !floatingGroupChatCandidates.length ? floatingPhoneHint : "發訊息…"}
                disabled={floatingChatGenerating || Boolean(activeGroup && !floatingChatSession)}
              />
              <button type="button" onClick={() => { void handleFloatingChatSend(); }} disabled={!floatingChatDraft.trim() || floatingChatGenerating || Boolean(activeGroup && !floatingChatSession)} aria-label="傳送訊息">
                {floatingChatGenerating ? <span>···</span> : <PaperAirplaneIcon width={14} />}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      <StoryScriptPages
        sheet={sheet}
        onSheet={setSheet}
        placeArt={placeStoryArt}
        session={currentSession}
        messages={messages}
        theme={uiPrefs.theme || "paper"}
        showArt={showBookArt}
        wallpaper={uiPrefs.wallpaper}
        style={storyShellStyle}
        hideSpoilers={hideSpoilers}
        onEdits={(fileEdits) => applySessionUpdates({ fileEdits })}
        onWorld={applySessionUpdates}
        onShelve={() => applySessionUpdates({ shelvedAt: currentSession.shelvedAt ? undefined : new Date().toISOString() })}
        onContinue={() => {
          const last = [...messages].reverse().find((message) => message.role !== "system");
          if (last && !isGenerating) void handleStoryRetry(last.id, true);
        }}
      />

      {pendingDelete && (
        <ConfirmDialog
          dialogClassName={pendingDelete.kind === "retry" ? "rewrite-dialog" : undefined}
          title={{ one: "刪除這段？", from: "刪除這段和之後的內容？", retry: "重寫這裡？" }[pendingDelete.kind]}
          message={{
            one: "這段會被刪除，無法復原。",
            from: `共 ${pendingDelete.count} 段會被刪除，無法復原。`,
            retry: pendingDelete.last ? "沒寫成就放回原本的。" : `從這裡開始的 ${pendingDelete.count} 段會被刪除再重寫，寫成後無法復原。`,
          }[pendingDelete.kind]}
          icon={pendingDelete.last ? undefined : AlertCircle}
          variant={pendingDelete.last ? "default" : "danger"}
          confirmLabel={pendingDelete.last ? "重寫" : pendingDelete.kind === "retry" ? "刪除並重寫" : "刪除"}
          onConfirm={confirmStoryDelete}
          onCancel={() => { setPendingDelete(null); setRewriteReason(""); }}
        >
          {pendingDelete.kind === "retry" && <RewriteReason value={rewriteReason} onChange={setRewriteReason} persona={currentCharacter?.persona} />}
        </ConfirmDialog>
      )}

      {continueFromId && (
        <ConfirmDialog
          title="從這段接著寫？"
          message="這段之後的所有段落會被刪除，無法復原。"
          icon={AlertCircle}
          variant="danger"
          confirmLabel="刪除並續寫"
          onConfirm={() => { const id = continueFromId; setContinueFromId(null); void handleStoryRetry(id, true); }}
          onCancel={() => setContinueFromId(null)}
        />
      )}

      {/* CSS Style Modal */}
      {cssModalOpen && (
        <div className="story-settings-page story-css-page">
          <header className="story-settings-header">
            <button type="button" onClick={() => { setCssModalOpen(false); if (cssFromSettings) openSettings("advanced"); }} aria-label={cssFromSettings ? "返回進階" : "返回劇情"}><BackIcon /></button>
            <strong>頁面樣式</strong>
            <span />
          </header>
          <div className="story-css-main">
            <div className="story-theme-row" role="group" aria-label="書頁配色">
              {STORY_THEMES.map(t => (
                <button
                  key={t.id}
                  type="button"
                  aria-label={`切換到${t.name}主題`}
                  aria-pressed={(uiPrefs.theme || "paper") === t.id}
                  onClick={() => applySessionUpdates({ uiPrefs: { ...uiPrefs, theme: t.id } })}
                >
                  <i style={{ background: t.color }} />
                  <span>{t.name}</span>
                </button>
              ))}
            </div>
            <textarea
              className="story-css-box"
              value={customCssDraft}
              onChange={(event) => setCustomCssDraft(event.target.value)}
              placeholder={`/* 這裡寫劇情模式的 session CSS */\n.story-bubble { border-radius: 30px; }\n.story-composer { backdrop-filter: blur(24px); }`}
            />
            <div className="story-css-actions">
              <CSSSchemeBar target="story" currentCSS={customCssDraft} onLoad={setCustomCssDraft} btnStyle={{
                border: "1px solid var(--story-rule)",
                borderRadius: 999,
                boxShadow: "none",
                background: "transparent",
                color: "var(--story-ink)",
              }} modalVars={{
                panel: "var(--c-story-drawer-top, #fbfaf8)",
                border: "var(--c-story-drawer-border, rgba(0,0,0,0.06))",
                text: "var(--c-story-text, #2c2d31)",
                textDim: "var(--c-story-sub, #6d6f73)",
                input: "var(--c-story-css-box-bg, rgba(248,250,252,0.6))",
                inputBorder: "var(--c-story-panel-border, rgba(0,0,0,0.06))",
                accent: "var(--c-story-send-bg-active, #0f172a)",
              }} />
              <button type="button" onClick={() => setCustomCssDraft(CSS_EXAMPLE)}>載入示例</button>
              <button type="button" onClick={() => setCustomCssDraft("")}>清除</button>
              <button type="button" className="story-settings-primary" onClick={() => { applySessionUpdates({ customCSS: customCssDraft }); setCssModalOpen(false); }}>套用</button>
            </div>
          </div>
        </div>
      )}
    </div>
    {shelf}
  </>;
}
