"use client";

import { firstChar } from "@/lib/first-char";
import { BackIcon } from "@/components/ui/back-icon";
import "@/styles/kai-tc.css";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
// CommonMark 的 flanking 規則會讓 **「加粗」** 這類緊貼全形標點的寫法解析失敗
// （** 後跟標點時要求前面是空格/標點，中文裡前面通常是漢字），中文訊息大量中招。
import remarkCjkFriendly from "remark-cjk-friendly";
import {
  Archive,
  BookOpen,
  Check,
  ChevronDown,
    ChevronRight,
  Copy,
  Download,
  Eye,
  FilePlus,
  Loader2,
  Lock,
  MessageSquareWarning,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Settings2,
  Square,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { RewriteReason } from "@/components/ui/rewrite-reason";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { resolveChatUserAvatar } from "@/lib/chat-storage";
import type { Character } from "@/lib/character-types";
import { usePageDraft } from "@/lib/use-page-draft";
import { steadyTap } from "@/lib/steady-tap";
import { loadCharacters } from "@/lib/character-storage";
import { isHiddenIn, visibleCharacters } from "@/lib/character-view";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { ErrorText } from "@/components/ui/error-text";
import { RegenerateButton } from "@/components/ui/regenerate-button";
import { ALL_HIDDEN_MESSAGE } from "@/lib/provider-error-text";
import {
  createCoCreateMessage,
  createDefaultCoCreateSettings,
  createCoCreateSession,
  createDefaultCoCreateSession,
  getStoredCoCreateSession,
  createNextCoCreateChapter,
  deleteCoCreateSession,
  ensureActiveCoCreateChapter,
  getActiveCoCreateChapter,
  loadCoCreateLibrary,
  redirectedCoCreateChapter,
  saveCoCreateLibrary,
  saveCoCreateSession,
  setActiveCoCreateSession,
} from "@/lib/cocreate-storage";
import { CoCreateCutError, generateCoCreateChapterAutoArchive, generateCoCreateReply, generateCoCreateSessionMemory } from "@/lib/cocreate-engine";
import {
  deleteCoCreateProjectionEntriesBySession,
  unlinkCoCreateLongTermMemoriesBySession,
  recordCoCreateProjectionEvent,
} from "@/lib/cocreate-memory";
import {
  COCREATE_APP_ID,
  type CoCreateBackendLog,
  type CoCreateChapter,
  type CoCreateCastMember,
  type CoCreateLibrary,
  type CoCreateMessage,
  type CoCreateMode,
  type CoCreatePendingMutation,
  type CoCreateSession,
  type CoCreateSettings,
} from "@/lib/cocreate-types";
import {
  COCREATE_TOOL_DEFINITIONS,
  applyCoCreatePendingMutation,
  discardCoCreatePendingMutation,
  rollbackCoCreateRevision,
} from "@/lib/cocreate-tools";
import { capCoCreateRevisions, deleteCoCreateChapter, deletedCoCreateChapters, listedCoCreateRevisions, shownCoCreateMessages } from "@/lib/cocreate-chapters";
import { mergeCoCreateInBackground, settleCoCreateMessages } from "@/lib/cocreate-keep";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { incrementEventCounter } from "@/lib/memory-storage";
import { isCharacterGone } from "@/lib/gone";
import { maybeRunSummarization } from "@/lib/memory-summarizer";

type CoCreateAppProps = {
  onClose: () => void;
  onNotice?: (message: string) => void;
};

type ViewMode = "library" | "write" | "characters" | "chapters" | "chapterReader";
type ChapterReaderEditTarget = "title" | "titleEn" | "content" | "summary";
type ChapterReaderExitTarget = "chapters" | "library" | "reader"; // reader＝只離開編輯，留在這一章

type CastFormState = {
  name: string;
  role: string;
  color: string;
  major: string;
  label: string;
  desc: string;
  secret: string;
  secretHidden: boolean;
};

const CAST_COLOR_SWATCHES = ["#d4c5a0", "#94b89d", "#c87a7a", "#8fa6c9", "#b69ac7", "#888888"];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "共創生成失敗。";
}

function modeLabel(mode: CoCreateMode): string {
  return mode === "write" ? "WRITE" : "TALK";
}

/** 畫面上的章節字數：正文歸檔或編輯過就用存好的數字；還在寫的章節數稿紙上的內容，不會一直是 0。只影響顯示 */
function shownChapterWords(session: CoCreateSession, chapter: CoCreateChapter): number {
  if (chapter.words || chapter.content?.trim()) return chapter.words;
  return session.messages.reduce((sum, message) => (
    !message.promptHidden
    && message.mode === "write"
    && (message.role === "user" || message.role === "assistant")
    && !isCoCreateSystemStep(message)
    && (message.chapterId || session.activeChapterId) === chapter.id
      ? sum + countTextWords(message.content)
      : sum
  ), 0);
}

function countTextWords(text: string): number {
  return [...text.replace(/\s+/g, "")].length;
}

function normalizeEditableText(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

function setEditableText(element: HTMLElement | null, text: string): void {
  if (!element) return;
  element.innerText = text;
}

function placeCaretAtEnd(element: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function focusEditableAtPoint(element: HTMLElement, point?: { x: number; y: number }): void {
  element.focus({ preventScroll: true });
  if (!point) {
    placeCaretAtEnd(element);
    return;
  }

  const docWithCaret = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const range = document.createRange();
  const position = docWithCaret.caretPositionFromPoint?.(point.x, point.y);
  if (position && element.contains(position.offsetNode)) {
    range.setStart(position.offsetNode, position.offset);
    range.collapse(true);
  } else {
    const pointRange = docWithCaret.caretRangeFromPoint?.(point.x, point.y);
    if (pointRange && element.contains(pointRange.commonAncestorContainer)) {
      range.setStart(pointRange.startContainer, pointRange.startOffset);
      range.collapse(true);
    } else {
      placeCaretAtEnd(element);
      return;
    }
  }

  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

const COCREATE_MARKDOWN_COMPONENTS = {
  a: ({ node, ...props }: any) => <a target="_blank" rel="noreferrer" {...props} />,
  table: ({ node, ...props }: any) => (
    <div className="cocreate-markdown-table">
      <table {...props} />
    </div>
  ),
} as any;

/** 打開作品時先畫最後幾段 */
const FIRST_ROWS = 24;

// 內容沒變就不重算：打字、選單開關時長稿不用整份重新解析
const CoCreateMarkdown = memo(function CoCreateMarkdown({ content, className }: { content: string; className?: string }) {
  const cleaned = content.replace(/\n{3,}/g, "\n\n").trim();
  if (!cleaned) return null;
  return (
    <div className={`cocreate-markdown ${className ?? ""}`.trim()}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkCjkFriendly]} components={COCREATE_MARKDOWN_COMPONENTS}>
        {cleaned}
      </ReactMarkdown>
    </div>
  );
});

function CoCreateDots() {
  return <span className="cocreate-dots" aria-hidden="true"><b /><b /><b /></span>;
}

function CoCreateSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="cocreate-sheet-backdrop" role="presentation" onClick={onClose}>
      <section className="cocreate-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <button type="button" className="cocreate-sheet-close" onClick={onClose}>關閉</button>
      </section>
    </div>
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "00:00";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function buildExportText(session: CoCreateSession): string {
  const manuscript = session.chapters
    .filter((chapter) => chapter.content?.trim())
    .map((chapter) => [`## ${chapter.num}. ${chapter.title}`, chapter.content].join("\n\n"))
    .join("\n\n");
  return [`# ${session.title}`, "", manuscript].join("\n");
}

function chapterStatusLabel(chapter: CoCreateChapter): string {
  if (chapter.archivedAt) return chapter.memoryEntries && chapter.memoryEntries.length > 1 ? `已歸檔 ×${chapter.memoryEntries.length}` : "已歸檔";
  return "撰寫中";
}

function formatShortDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--:--";
  return `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function hasExportableContent(session: CoCreateSession): boolean {
  return session.chapters.some((chapter) => chapter.content?.trim());
}

function safeExportFileName(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 80);
  return cleaned || "cocreate_story";
}

function formatBackendLogTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--:--";
  return [
    `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`,
    `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}`,
  ].join(" ");
}

function appendBackendLog(session: CoCreateSession, log: Omit<CoCreateBackendLog, "id" | "createdAt">): CoCreateSession {
  const nextLog: CoCreateBackendLog = {
    ...log,
    id: createClientId("cocreate_backend"),
    createdAt: new Date().toISOString(),
  };
  return {
    ...session,
    backendLogs: [...(session.backendLogs || []), nextLog].slice(-60),
    updatedAt: new Date().toISOString(),
  };
}

type ClearCoCreateToolHistoryResult = {
  session: CoCreateSession;
  deletedMessages: number;
  cleanedMessages: number;
};

function isCoCreateToolHistoryMessage(message: CoCreateMessage): boolean {
  return message.role === "tool"
    || message.kind === "tool"
    // 使用者或搭檔剛好叫 TOOL 的話不算
    || (message.authorName === "TOOL" && message.role !== "user" && message.role !== "assistant")
    || !!message.nativeToolResult;
}

function hasCoCreateNativeToolReplayMetadata(message: CoCreateMessage): boolean {
  return message.nativeToolCalls !== undefined
    || message.nativeToolReasoning !== undefined
    || message.nativeToolOpenRouterReasoningDetails !== undefined;
}

function hasVisibleCoCreatePayload(message: CoCreateMessage): boolean {
  return !!message.content.trim();
}

function clearCoCreateToolHistory(session: CoCreateSession): ClearCoCreateToolHistoryResult {
  let deletedMessages = 0;
  let cleanedMessages = 0;
  const messages: CoCreateMessage[] = [];

  for (const message of session.messages) {
    if (isCoCreateToolHistoryMessage(message)) {
      deletedMessages += 1;
      continue;
    }

    if (!hasCoCreateNativeToolReplayMetadata(message)) {
      messages.push(message);
      continue;
    }

    const cleaned: CoCreateMessage = { ...message };
    delete cleaned.nativeToolCalls;
    delete cleaned.nativeToolReasoning;
    delete cleaned.nativeToolOpenRouterReasoningDetails;

    if (message.role === "assistant" && !hasVisibleCoCreatePayload(cleaned)) {
      deletedMessages += 1;
      continue;
    }

    cleanedMessages += 1;
    messages.push(cleaned);
  }

  return {
    session: {
      ...session,
      messages,
      updatedAt: deletedMessages || cleanedMessages ? new Date().toISOString() : session.updatedAt,
    },
    deletedMessages,
    cleanedMessages,
  };
}

function backendLogKindLabel(kind: CoCreateBackendLog["kind"]): string {
  return kind === "archive" ? "結束章節" : "生成回覆";
}

function copyTextToClipboard(text: string, onNotice?: (message: string) => void): void {
  if (!text) return;
  navigator.clipboard?.writeText(text)
    .then(() => onNotice?.("已複製。"))
    .catch(() => onNotice?.("複製失敗，請長按文字手動複製。"));
}

function waitForLiveStep(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 80));
}

function waitForStreamPaint(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

function scrollPanelToBottom(panel: HTMLDivElement | null): void {
  if (!panel) return;
  window.requestAnimationFrame(() => {
    panel.scrollTop = panel.scrollHeight;
  });
}

function isCoCreateSystemStep(message: CoCreateSession["messages"][number]): boolean {
  return message.kind === "reasoning"
    || message.role === "system"
    // 舊版的步驟提示；自己打的字剛好這樣開頭不算
    || (message.role !== "user" && (message.content.startsWith("動作結果返回：") || message.content.startsWith("正在執行：")));
}

function fallbackInitial(name: string): string {
  return Array.from(name.trim())[0] || "共";
}

function pendingMutationTargetLabel(mutation: CoCreatePendingMutation): string {
  if (mutation.chapterNum || mutation.chapterTitle) {
    return `第 ${mutation.chapterNum || "--"} 章　${mutation.chapterTitle || "未命名章節"}`;
  }
  const op = mutation.operation;
  if (op.type === "create_cast") return `角色檔案　${op.member.name}`;
  if (op.type === "set_cast") return `角色檔案　${op.nextMember.name}`;
  if (op.type === "delete_cast") return "角色檔案";
  if (op.type === "set_dossier") return "人物關係檔案";
  if (op.type === "set_notebook") return "作品筆記本";
  if (op.type === "create_chapter") return `第 ${op.chapter.num} 章　${op.chapter.title}`;
  return "";
}

function createClientId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function createDefaultCastForm(): CastFormState {
  return {
    name: "",
    role: "",
    color: CAST_COLOR_SWATCHES[0],
    major: "",
    label: "",
    desc: "",
    secret: "",
    secretHidden: true,
  };
}

function castToForm(member: CoCreateCastMember): CastFormState {
  return {
    name: member.name,
    role: member.role,
    color: member.color,
    major: member.major,
    label: member.label,
    desc: member.desc,
    secret: member.secret || "",
    secretHidden: member.secretHidden ?? true,
  };
}

function createAutoCastCode(name: string, existing?: CoCreateCastMember): string {
  const trimmed = name.trim();
  if (existing?.name === trimmed && existing.nameEn.trim()) return existing.nameEn;
  const ascii = trimmed.match(/[A-Za-z0-9]+/g)?.join(" ").trim();
  if (ascii) return ascii.toUpperCase().slice(0, 32);
  let hash = 0;
  for (const char of trimmed || "CAST") {
    hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
  }
  return `CAST-${hash.toString(36).toUpperCase().padStart(4, "0").slice(0, 4)}`;
}

function buildCastMember(form: CastFormState, existing?: CoCreateCastMember): CoCreateCastMember {
  const name = form.name.trim();
  return {
    id: existing?.id || createClientId("cocreate_cast"),
    name,
    nameEn: createAutoCastCode(name, existing),
    role: form.role.trim() || "未設定身份",
    color: form.color || CAST_COLOR_SWATCHES[0],
    major: form.major.trim() || "—",
    label: form.label.trim() || "未命名標籤",
    desc: form.desc.trim() || "暫無公開設定。",
    secret: form.secret.trim() || null,
    secretHidden: form.secret.trim() ? form.secretHidden : false,
    tags: [],
  };
}

export function CoCreateApp({ onClose, onNotice }: CoCreateAppProps) {
  /** 全部的人、原本的排列：補舊紀錄缺的搭檔、查名字都用它，不能換成顯示的順序 */
  const [characters, setCharacters] = useState<Character[]>([]);
  const pickable = useVisibleCharacters("cocreate", characters);
  const allHidden = pickable.length === 0 && characters.length > 0;
  const [library, setLibrary] = useState<CoCreateLibrary>({ activeSessionId: "", sessions: [], settings: createDefaultCoCreateSettings() });
  const [session, setSession] = useState<CoCreateSession>(() => createDefaultCoCreateSession());
  const [view, setView] = useState<ViewMode>("library");
  const [mode, setMode] = useState<CoCreateMode>("write");
  // 每本作品各記各的，換一本不會帶過去
  const [input, setInput] = usePageDraft<string>(`cocreate:${session.id}`, "");
  const [writerNotebookDraft, setWriterNotebookDraft] = useState("");
  const [writerNotebookDirty, setWriterNotebookDirty] = useState(false);
  const [editingUserMessageId, setEditingUserMessageId] = useState<string | null>(null);
  /** 進入「改舊訊息」前打到一半的字 */
  const beforeEditRef = useRef("");
  /** 改字重送沒寫成、人已經在別本：回到那本時接回「改舊訊息」 */
  const pendingEditRef = useRef(new Map<string, string>());
  /** 同一瞬間按兩次只送一次（畫面狀態還沒更新時也擋得住） */
  const sendingRef = useRef(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isDeletingWork, setIsDeletingWork] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toolHistoryClearConfirmOpen, setToolHistoryClearConfirmOpen] = useState(false);
  const [backendLogOpen, setBackendLogOpen] = useState(false);
  const [newWorkOpen, setNewWorkOpen] = useState(false);
  const [newWorkTitle, setNewWorkTitle] = useState("");
  const [editingWorkId, setEditingWorkId] = useState<string | null>(null);
  const [editingWorkTitle, setEditingWorkTitle] = useState("");
  const [workDeleteTargetId, setWorkDeleteTargetId] = useState<string | null>(null);
  const [chapterDeleteTargetId, setChapterDeleteTargetId] = useState<string | null>(null);
  const [rollbackTargetId, setRollbackTargetId] = useState<string | null>(null);
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [editingChapterTitle, setEditingChapterTitle] = useState("");
  const [editingChapterTitleEn, setEditingChapterTitleEn] = useState("");
  const [editingChapterContent, setEditingChapterContent] = useState("");
  const [editingChapterSummary, setEditingChapterSummary] = useState("");
  const [chapterReaderEditing, setChapterReaderEditing] = useState(false);
  const [chapterExitConfirmOpen, setChapterExitConfirmOpen] = useState(false);
  const [chapterExitTarget, setChapterExitTarget] = useState<ChapterReaderExitTarget>("chapters");
  const [activeArchiveNoteChapterId, setActiveArchiveNoteChapterId] = useState<string | null>(null);
  const [dismissedArchiveNoteChapterId, setDismissedArchiveNoteChapterId] = useState<string | null>(null);
  const [castEditorOpen, setCastEditorOpen] = useState(false);
  const [editingCastId, setEditingCastId] = useState<string | null>(null);
  const [castDeleteTargetId, setCastDeleteTargetId] = useState<string | null>(null);
  const [castForm, setCastForm] = useState<CastFormState>(() => createDefaultCastForm());
  const [sheet, setSheet] = useState<"work" | "tools" | null>(null);
  const [workMenuId, setWorkMenuId] = useState<string | null>(null);
  const [messageMenuId, setMessageMenuId] = useState<string | null>(null);
  const [statusState, setStatusState] = useState<{ text: string; prominent?: boolean } | null>(null);
  const status = statusState?.text || null;
  const statusProminent = Boolean(statusState?.prominent);
  const setStatus = useCallback((text: string | null, opts?: { prominent?: boolean }) => {
    setStatusState(text ? { text, prominent: opts?.prominent } : null);
  }, []);
  const [error, setError] = useState<string | null>(null);
  /** 上一次沒寫成的那次：寫在稿紙最後，「重新生成」照同樣的方式再要一次 */
  const [failedReply, setFailedReply] = useState<{ sessionId: string; reason: string; from: { user: string } | { assistant: string } | { edit: string; content: string } | "edit" } | null>(null);
  /** 重試時寫的「哪裡不對」：照那段記著，沒重寫成時還在；只放記憶體，不存 */
  const rewriteDraftsRef = useRef(new Map<string, string>());
  const [rewriteReason, setRewriteReason] = useState("");
  const [rewriteTargetId, setRewriteTargetId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** 章節目錄捲到哪：看完一章退回來停在原處 */
  const chapterListRef = useRef<HTMLElement | null>(null);
  const chapterListTopRef = useRef(0);
  useLayoutEffect(() => {
    if (view !== "chapters" || !chapterListRef.current) return;
    chapterListRef.current.scrollTop = chapterListTopRef.current;
    chapterListTopRef.current = 0;
  }, [view]);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const freshRef = useRef<{ key: string; ready: boolean; ids: Map<string, boolean> }>({ key: "", ready: false, ids: new Map() });
  // 生成中她自己滑過：不再自動捲動
  const userScrolledDuringGenRef = useRef(false);
  const stickToBottomRef = useRef<boolean>(true);
  const previousActiveChapterIdRef = useRef<string>("");
  const autoArchivingChaptersRef = useRef<Set<string>>(new Set());
  const sessionRef = useRef(session);
  const generationAbortRef = useRef<AbortController | null>(null);
  /** 正在寫的那本：寫成之前，存檔裡的訊息照原本的，重寫中途關掉也都還在 */
  const writingSessionIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const resolvedPendingMutationIdsRef = useRef<Set<string>>(new Set());
  const readerSummaryRef = useRef<HTMLDivElement | null>(null);
  const readerTitleRef = useRef<HTMLHeadingElement | null>(null);
  const readerTitleEnRef = useRef<HTMLParagraphElement | null>(null);
  const readerBodyRef = useRef<HTMLElement | null>(null);
  const pendingReaderFocusRef = useRef<{ target: ChapterReaderEditTarget; point?: { x: number; y: number } } | null>(null);

  /** 打開哪一本：正在寫的，搭檔隱藏了就換下一本看得到的；都沒有就先放一本空白的 */
  const openSession = (from: CoCreateLibrary): CoCreateSession => {
    const seen = from.sessions.filter((item) => !isHiddenIn("cocreate", item.partnerCharacterId));
    return seen.find((item) => item.id === from.activeSessionId) || seen[0] || createDefaultCoCreateSession(visibleCharacters("cocreate", loadCharacters())[0]?.id || "");
  };

  useEffect(() => {
    const loadedCharacters = loadCharacters();
    const fallbackPartnerId = loadedCharacters[0]?.id || "";
    const loadedLibrary = loadCoCreateLibrary(fallbackPartnerId);
    const shouldPatchPartner = Boolean(fallbackPartnerId) && loadedLibrary.sessions.some((item) => !item.partnerCharacterId);
    const normalizedSessions = loadedLibrary.sessions.map((item) => (
      !item.partnerCharacterId && fallbackPartnerId ? { ...item, partnerCharacterId: fallbackPartnerId } : item
    ));
    const normalizedLibrary = shouldPatchPartner
      ? saveCoCreateLibrary({
        activeSessionId: loadedLibrary.activeSessionId,
        sessions: normalizedSessions,
        settings: loadedLibrary.settings,
      })
      : loadedLibrary;
    setCharacters(loadedCharacters);
    setLibrary(normalizedLibrary);
    setSession(openSession(normalizedLibrary));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!scrollRef.current || view !== "write") return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    stickToBottomRef.current = true;
  }, [session.activeChapterId, view]);

  useEffect(() => {
    if (!scrollRef.current || view !== "write") return;
    if (!stickToBottomRef.current || userScrolledDuringGenRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [session.messages.length, isGenerating, isArchiving, view]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      stickToBottomRef.current = distanceFromBottom < 32;
    };
    const markUserScroll = () => { userScrolledDuringGenRef.current = true; };
    el.addEventListener("scroll", handleScroll, { passive: true });
    el.addEventListener("wheel", markUserScroll, { passive: true });
    el.addEventListener("touchmove", markUserScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", handleScroll);
      el.removeEventListener("wheel", markUserScroll);
      el.removeEventListener("touchmove", markUserScroll);
    };
  }, [view]);

  useEffect(() => {
    freshRef.current.ready = true;
  }, [session.id, view]);

  // 輸入框跟著字長高，到上限才在裡面捲
  useEffect(() => {
    const box = composerRef.current;
    if (!box) return;
    box.style.height = "";
    if (box.scrollHeight > box.clientHeight + 2) box.style.height = `${Math.min(box.scrollHeight, 132)}px`;
  }, [input, view]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), statusProminent ? 2600 : 3200);
    return () => window.clearTimeout(timer);
  }, [status, statusProminent, setStatus]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  // 自動總結等生成真正結束、畫面拿到最新會話後才跑，避免漏掉剛寫完的這一輪。
  const pendingAutoSummaryRef = useRef(false);
  useEffect(() => {
    if (!pendingAutoSummaryRef.current || isGenerating || isArchiving) return;
    pendingAutoSummaryRef.current = false;
    maybeAutoSummarizeSessionMemory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, isGenerating, isArchiving]);

  useEffect(() => {
    resolvedPendingMutationIdsRef.current.clear();
  }, [session.id]);

  useEffect(() => {
    const previousId = previousActiveChapterIdRef.current;
    const currentId = session.activeChapterId;
    previousActiveChapterIdRef.current = currentId;
    if (!previousId || previousId === currentId) return;
    const previousChapter = session.chapters.find((chapter) => chapter.id === previousId);
    if (!previousChapter) return;
    if (!previousChapter.content?.trim()) return;
    if (previousChapter.archivedAt
      && previousChapter.updatedAt
      && previousChapter.updatedAt <= previousChapter.archivedAt) return;
    void runChapterAutoArchive(previousChapter.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.activeChapterId]);

  useEffect(() => {
    setWriterNotebookDraft(session.writerNotebook || "");
    setWriterNotebookDirty(false);
  }, [session.id, session.writerNotebook]);

  useEffect(() => {
    if (!chapterReaderEditing) return;
    setEditableText(readerTitleRef.current, editingChapterTitle);
    setEditableText(readerTitleEnRef.current, editingChapterTitleEn);
    setEditableText(readerBodyRef.current, editingChapterContent);
    setEditableText(readerSummaryRef.current, editingChapterSummary);

    window.requestAnimationFrame(() => {
      const pending = pendingReaderFocusRef.current;
      pendingReaderFocusRef.current = null;
      const target = pending?.target === "title"
        ? readerTitleRef.current
        : pending?.target === "titleEn"
          ? readerTitleEnRef.current
          : pending?.target === "summary"
            ? readerSummaryRef.current
            : readerBodyRef.current;
      if (target) focusEditableAtPoint(target, pending?.point);
    });
  }, [chapterReaderEditing, editingChapterId]);

  const partner = useMemo(
    () => characters.find((character) => character.id === session.partnerCharacterId) || null,
    [characters, session.partnerCharacterId],
  );

  const userName = useMemo(() => {
    if (!partner) return "使用者";
    return resolveUserIdentity(partner.id, COCREATE_APP_ID)?.name?.trim() || "使用者";
  }, [partner]);

  // 畫面上叫她的名字；沒設定身分時才寫「我」。上面的 userName 會進提示詞和存檔，不要改它的退路
  const userLabel = useMemo(
    () => resolveUserIdentity(partner?.id, COCREATE_APP_ID)?.name?.trim() || "我",
    [partner],
  );
  const authorLabel = (message: CoCreateMessage): string => {
    if (message.role !== "user") return message.authorName || partner?.name || "搭檔";
    const stored = message.authorName?.trim();
    return stored && stored !== "使用者" ? stored : userLabel;
  };

  const activeChapter = useMemo(
    () => getActiveCoCreateChapter(session),
    [session],
  );
  // 改舊的一句會寫回那一句原本的章節，不換章
  const redirected = useMemo(
    () => editingUserMessageId ? null : redirectedCoCreateChapter(session),
    [session, editingUserMessageId],
  );
  const activeChapterIndex = activeChapter
    ? session.chapters.findIndex((chapter) => chapter.id === activeChapter.id)
    : -1;
  const visibleMessages = useMemo(
    () => shownCoCreateMessages(session).filter((message) => !message.promptHidden),
    [session.messages, session.revisions, session.chapters],
  );
  // 緊接在回覆前面的過程／動作步驟併進那則回覆；其餘自己一段
  const messageRows = useMemo(() => {
    const rows: { message: CoCreateMessage; steps: CoCreateMessage[] }[] = [];
    let steps: CoCreateMessage[] = [];
    const flush = () => {
      for (const step of steps) rows.push({ message: step, steps: [] });
      steps = [];
    };
    for (const message of visibleMessages) {
      if (message.mode !== "chapter" && isCoCreateSystemStep(message)) {
        steps.push(message);
        continue;
      }
      if (message.role === "assistant" && message.mode !== "chapter") {
        rows.push({ message, steps });
        steps = [];
      } else {
        flush();
        rows.push({ message, steps: [] });
      }
    }
    flush();
    return rows;
  }, [visibleMessages]);
  // 幾百段的章節：先畫最後幾段讓人馬上看得到，前文接著補上；全文照樣都在
  const [earlierRowsFor, setEarlierRowsFor] = useState("");
  const rowsKey = `${session.id}:${session.activeChapterId ?? ""}`;
  const earlierReady = messageRows.length <= FIRST_ROWS || earlierRowsFor === rowsKey;
  const shownRows = earlierReady ? messageRows : messageRows.slice(-FIRST_ROWS);
  const earlierHeightRef = useRef(0);
  useEffect(() => {
    if (earlierReady || view !== "write") return;
    const timer = window.setTimeout(() => {
      const el = scrollRef.current;
      earlierHeightRef.current = el ? el.scrollHeight - el.scrollTop : 0;
      setEarlierRowsFor(rowsKey);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [earlierReady, rowsKey, view]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    // 前文補在上面，眼前看的那段不動
    if (el && earlierReady && earlierHeightRef.current) el.scrollTop = el.scrollHeight - earlierHeightRef.current;
    earlierHeightRef.current = 0;
  }, [earlierReady]);
  const firstAssistantMessageIds = useMemo(() => {
    const ids = new Set<string>();
    let waitingForAssistant = false;
    for (const message of visibleMessages) {
      if (message.role === "user") {
        waitingForAssistant = true;
        continue;
      }
      if (message.role === "assistant" && waitingForAssistant) {
        ids.add(message.id);
        waitingForAssistant = false;
      }
    }
    return ids;
  }, [visibleMessages]);
  const chapterWords = useMemo(
    () => session.chapters.reduce((sum, chapter) => sum + shownChapterWords(session, chapter), 0),
    [session],
  );
  const previousArchiveNote = !activeChapter?.archivedAt && activeChapterIndex > 0 && !activeChapter?.content?.trim()
    ? session.chapters[activeChapterIndex - 1]?.archiveNote || ""
    : "";
  const previousArchiveNoteChapterId = activeChapterIndex > 0 ? session.chapters[activeChapterIndex - 1]?.id || "" : "";
  const seenArchiveNoteChapterIds = session.seenArchiveNoteChapterIds || [];
  const hasSeenPreviousArchiveNote = previousArchiveNoteChapterId
    ? seenArchiveNoteChapterIds.includes(previousArchiveNoteChapterId)
    : false;
  const showArchiveNote = view === "write"
    && Boolean(previousArchiveNote)
    && Boolean(previousArchiveNoteChapterId)
    && previousArchiveNoteChapterId !== dismissedArchiveNoteChapterId
    && (!hasSeenPreviousArchiveNote || activeArchiveNoteChapterId === previousArchiveNoteChapterId);
  const hasWriteContent = Boolean(activeChapter?.content) || visibleMessages.length > 0 || showArchiveNote;
  const sessionMessagesSinceLastSummary = useMemo(() => {
    const since = session.lastMemorySummarizedAt;
    return shownCoCreateMessages(session).filter((message) => (
      message.role !== "system"
      && message.role !== "tool"
      && !message.promptHidden
      && (!since || message.createdAt > since)
    )).length;
  }, [session.messages, session.revisions, session.chapters, session.lastMemorySummarizedAt]);
  const canSummarizeMemory = sessionMessagesSinceLastSummary >= 2 && !isGenerating && !isArchiving;
  const sessionTitle = session.title.trim() || "未命名共創";
  const pendingMutations = [...session.pendingMutations].reverse();
  const recentRevisions = listedCoCreateRevisions(session);
  const editingCast = editingCastId ? session.cast.find((member) => member.id === editingCastId) || null : null;
  const castDeleteTarget = castDeleteTargetId ? session.cast.find((member) => member.id === castDeleteTargetId) || null : null;
  const editingWork = editingWorkId ? library.sessions.find((item) => item.id === editingWorkId) || null : null;
  const workDeleteTarget = workDeleteTargetId ? library.sessions.find((item) => item.id === workDeleteTargetId) || null : null;
  const rollbackTarget = rollbackTargetId ? session.revisions.find((revision) => revision.id === rollbackTargetId) || null : null;
  const rollbackChapter = rollbackTarget ? session.chapters.find((chapter) => chapter.id === rollbackTarget.chapterId) || null : null;
  const chapterDeleteTarget = chapterDeleteTargetId ? session.chapters.find((chapter) => chapter.id === chapterDeleteTargetId) || null : null;
  const editingChapter = editingChapterId ? session.chapters.find((chapter) => chapter.id === editingChapterId) || null : null;
  const sharedSettings = library.settings || session.settings;
  const disabledToolNames = sharedSettings.disabledToolNames || [];
  const disabledToolSet = useMemo(() => new Set(disabledToolNames), [disabledToolNames]);
  const enabledToolCount = COCREATE_TOOL_DEFINITIONS.filter((tool) => !disabledToolSet.has(tool.name)).length;
  const hiddenSecretCount = session.cast.filter((member) => member.secret && member.secretHidden).length;
  const revealedSecretCount = session.cast.filter((member) => member.secret && !member.secretHidden).length;
  const hasCurrentWorkToolHistory = useMemo(() => (
    session.messages.some((message) => isCoCreateToolHistoryMessage(message) || hasCoCreateNativeToolReplayMetadata(message))
  ), [session.messages]);

  function saveSession(next: CoCreateSession): CoCreateSession {
    const stored = writingSessionIdRef.current === next.id ? getStoredCoCreateSession(next.id) : null;
    return stored ? { ...saveCoCreateSession({ ...next, messages: stored.messages }), messages: next.messages } : saveCoCreateSession(next);
  }

  function persistSession(next: CoCreateSession): CoCreateSession {
    const saved = saveSession(next);
    sessionRef.current = saved;
    setSession(saved);
    setLibrary(loadCoCreateLibrary(saved.partnerCharacterId || characters[0]?.id || ""));
    return saved;
  }

  useEffect(() => {
    if (view !== "write" || !previousArchiveNote || !previousArchiveNoteChapterId) {
      setActiveArchiveNoteChapterId(null);
      return;
    }
    if (hasSeenPreviousArchiveNote) {
      setActiveArchiveNoteChapterId((current) => (current === previousArchiveNoteChapterId ? current : null));
      return;
    }
    setActiveArchiveNoteChapterId(previousArchiveNoteChapterId);
    persistSession({
      ...session,
      seenArchiveNoteChapterIds: Array.from(new Set([...seenArchiveNoteChapterIds, previousArchiveNoteChapterId])),
      updatedAt: new Date().toISOString(),
    });
  }, [
    hasSeenPreviousArchiveNote,
    previousArchiveNote,
    previousArchiveNoteChapterId,
    seenArchiveNoteChapterIds,
    session,
    view,
  ]);

  /** 存完換上畫面。正在寫的那本畫面上有還沒存的字，只換這次改的欄位 */
  function showStored(stored: CoCreateSession, patch: Partial<CoCreateSession>): void {
    const next = writingSessionIdRef.current === stored.id ? { ...sessionRef.current, ...patch } : stored;
    sessionRef.current = next;
    setSession(next);
  }

  function persistSharedSettings(nextSettings: CoCreateSettings): void {
    const nextLibrary = saveCoCreateLibrary({
      ...loadCoCreateLibrary(),
      settings: nextSettings,
    });
    const activeSession = nextLibrary.sessions.find((item) => item.id === session.id)
      || nextLibrary.sessions.find((item) => item.id === nextLibrary.activeSessionId && !isHiddenIn("cocreate", item.partnerCharacterId))
      || nextLibrary.sessions.find((item) => !isHiddenIn("cocreate", item.partnerCharacterId))
      || { ...session, settings: nextLibrary.settings };
    setLibrary(nextLibrary);
    showStored(activeSession, { settings: nextLibrary.settings });
  }

  function clearCurrentWorkToolHistory(): void {
    if (isGenerating || isArchiving) {
      setStatus("共創正在執行，完成後再清理。");
      return;
    }
    const result = clearCoCreateToolHistory(session);
    setToolHistoryClearConfirmOpen(false);

    if (result.deletedMessages === 0 && result.cleanedMessages === 0) {
      setStatus("目前作品沒有可清理的工具呼叫歷史。");
      return;
    }

    persistSession(result.session);
    setStatus(`已清理 ${result.deletedMessages} 條工具記錄，整理 ${result.cleanedMessages} 條訊息。`);
  }

  function saveWriterNotebook(): void {
    persistSession({
      ...session,
      writerNotebook: writerNotebookDraft.replace(/\r\n/g, "\n").trim(),
    });
    setWriterNotebookDirty(false);
    setStatus("創作筆記本已儲存。");
  }

  /** 改到一半的舊訊息不帶出這本作品：到別本送出會找不到原本那句 */
  function dropMessageEdit(): void {
    if (!editingUserMessageId) return;
    setEditingUserMessageId(null);
    setInput(beforeEditRef.current);
    beforeEditRef.current = "";
  }

  function openLibrary(): void {
    dropMessageEdit();
    setError(null);
    setStatus(null);
    setView("library");
  }

  function readChapterReaderDraft(): { title: string; titleEn: string; content: string; summary: string } {
    return {
      title: normalizeEditableText(readerTitleRef.current?.innerText || editingChapterTitle),
      titleEn: normalizeEditableText(readerTitleEnRef.current?.innerText || editingChapterTitleEn),
      // 正文可以整個刪光；其他欄位空著照舊用原本的
      content: normalizeEditableText(readerBodyRef.current?.innerText ?? editingChapterContent),
      summary: normalizeEditableText(readerSummaryRef.current?.innerText || editingChapterSummary),
    };
  }

  function hasUnsavedChapterReaderChanges(): boolean {
    if (!editingChapter || !chapterReaderEditing) return false;
    const draft = readChapterReaderDraft();
    return (draft.title || "未命名章節") !== editingChapter.title
      || (draft.titleEn || `CHAPTER ${editingChapter.num}`) !== editingChapter.titleEn
      || draft.content !== normalizeEditableText(editingChapter.content || "")
      || draft.summary !== normalizeEditableText(editingChapter.summary || "");
  }

  function leaveChapterReader(target: ChapterReaderExitTarget): void {
    if (target === "reader") {
      discardChapterReaderEdit();
      return;
    }
    setChapterExitConfirmOpen(false);
    setChapterReaderEditing(false);
    setEditingChapterId(null);
    if (target === "library") {
      openLibrary();
    } else {
      setView("chapters");
    }
  }

  function requestChapterReaderExit(target: ChapterReaderExitTarget): void {
    if (chapterReaderEditing && hasUnsavedChapterReaderChanges()) {
      setChapterExitTarget(target);
      setChapterExitConfirmOpen(true);
      return;
    }
    leaveChapterReader(target);
  }

  function handleBack(): void {
    if (view === "library") {
      onClose();
      return;
    }
    if (view === "chapterReader") {
      requestChapterReaderExit("chapters");
      return;
    }
    openLibrary();
  }

  function openNewWorkDialog(): void {
    if (allHidden) { setStatus(ALL_HIDDEN_MESSAGE); return; }
    setNewWorkTitle("");
    setNewWorkOpen(true);
    setError(null);
  }

  function openEditWorkDialog(work: CoCreateSession): void {
    setEditingWorkId(work.id);
    setEditingWorkTitle(work.title);
    setError(null);
  }

  function createWork(): void {
    const title = newWorkTitle.trim() || `未命名共創 ${String(library.sessions.length + 1).padStart(2, "0")}`;
    const created = createCoCreateSession(title, pickable.some((item) => item.id === session.partnerCharacterId) ? session.partnerCharacterId : pickable[0]?.id || "");
    setSession(created);
    setLibrary(loadCoCreateLibrary(created.partnerCharacterId));
    setNewWorkOpen(false);
    setNewWorkTitle("");
    setView("write");
    setStatus(`已建立作品：${created.title}`);
  }

  function enterWork(sessionId: string): void {
    const selected = setActiveCoCreateSession(sessionId, characters[0]?.id || "");
    if (!selected) {
      setError("沒有找到這本作品。");
      return;
    }
    const pendingEdit = pendingEditRef.current.get(sessionId);
    pendingEditRef.current.delete(sessionId);
    if (pendingEdit) setEditingUserMessageId(pendingEdit);
    setSession(selected);
    setLibrary(loadCoCreateLibrary(selected.partnerCharacterId || characters[0]?.id || ""));
    setError(null);
    setStatus(null);
    setView("write");
  }

  function saveWorkEdit(): void {
    if (!editingWork) return;
    // 照存著的那份改名，不拿畫面上較舊的清單整份蓋回去
    const stored = loadCoCreateLibrary();
    const updated = {
      ...(stored.sessions.find((item) => item.id === editingWork.id) ?? editingWork),
      title: editingWorkTitle.trim() || "未命名共創",
      updatedAt: new Date().toISOString(),
    };
    const nextLibrary = saveCoCreateLibrary({
      ...stored,
      sessions: stored.sessions.map((item) => (item.id === updated.id ? updated : item)),
    });
    setLibrary(nextLibrary);
    if (session.id === updated.id) showStored(updated, { title: updated.title });
    setEditingWorkId(null);
    setEditingWorkTitle("");
    setStatus(`已更新作品：${updated.title}`);
  }

  async function deleteWork(): Promise<void> {
    if (!workDeleteTarget || isDeletingWork) return;
    setIsDeletingWork(true);
    setError(null);
    try {
      const cleanupCharacterIds = Array.from(new Set([
        workDeleteTarget.partnerCharacterId,
        ...characters.map((character) => character.id),
      ].filter(Boolean)));
      let removedShortTerm = 0;
      // 長期記憶不刪，只解除跟這部作品的關聯（同一批可能也有聊天裡的事）
      for (const characterId of cleanupCharacterIds) {
        removedShortTerm += deleteCoCreateProjectionEntriesBySession(characterId, workDeleteTarget.id);
        await unlinkCoCreateLongTermMemoriesBySession(characterId, workDeleteTarget.id);
      }
      const nextLibrary = deleteCoCreateSession(workDeleteTarget.id, workDeleteTarget.partnerCharacterId || characters[0]?.id || "");
      const nextSession = openSession(nextLibrary);
      setLibrary(nextLibrary);
      setSession(nextSession);
      setWorkDeleteTargetId(null);
      setView("library");
      setStatus(`已刪除《${workDeleteTarget.title}》，清掉 ${removedShortTerm} 條共創動態；長期記憶保留。`);
    } catch (deleteError) {
      setError(errorMessage(deleteError));
    } finally {
      setIsDeletingWork(false);
    }
  }

  function choosePartner(characterId: string): void {
    setError(null);
    persistSession({ ...session, partnerCharacterId: characterId });
  }

  function revealSecret(memberId: string): void {
    persistSession({
      ...session,
      cast: session.cast.map((member) => (
        member.id === memberId ? { ...member, secretHidden: false } : member
      )),
    });
  }

  function openNewCastEditor(): void {
    setEditingCastId(null);
    setCastForm(createDefaultCastForm());
    setCastEditorOpen(true);
    setError(null);
  }

  function openEditCastEditor(member: CoCreateCastMember): void {
    setEditingCastId(member.id);
    setCastForm(castToForm(member));
    setCastEditorOpen(true);
    setError(null);
  }

  function updateCastFormField<K extends keyof CastFormState>(key: K, value: CastFormState[K]): void {
    setCastForm((current) => ({ ...current, [key]: value }));
  }

  function saveCastForm(): void {
    if (!castForm.name.trim()) {
      setError("請先填寫角色姓名。");
      return;
    }
    const existing = editingCastId ? session.cast.find((member) => member.id === editingCastId) : undefined;
    const nextMember = buildCastMember(castForm, existing);
    const nextCast = existing
      ? session.cast.map((member) => (member.id === existing.id ? nextMember : member))
      : [...session.cast, nextMember];
    persistSession({ ...session, cast: nextCast });
    setCastEditorOpen(false);
    setEditingCastId(null);
    setError(null);
    setStatus(existing ? `已更新角色檔案：${nextMember.name}` : `已新增角色檔案：${nextMember.name}`);
  }

  function deleteCastMember(): void {
    if (!castDeleteTarget) return;
    persistSession({
      ...session,
      cast: session.cast.filter((member) => member.id !== castDeleteTarget.id),
    });
    setCastDeleteTargetId(null);
    setStatus(`已刪除角色檔案：${castDeleteTarget.name}`);
  }

  function openChapterReader(chapter: CoCreateChapter): void {
    chapterListTopRef.current = chapterListRef.current?.scrollTop ?? 0;
    setEditingChapterId(chapter.id);
    setEditingChapterTitle(chapter.title);
    setEditingChapterTitleEn(chapter.titleEn);
    setEditingChapterContent(chapter.content || "");
    setEditingChapterSummary(chapter.summary || "");
    setChapterReaderEditing(false);
    setChapterExitConfirmOpen(false);
    setView("chapterReader");
    setError(null);
  }

  function openChapterEditor(chapter: CoCreateChapter): void {
    openChapterReader(chapter);
    pendingReaderFocusRef.current = { target: "content" };
    setChapterReaderEditing(true);
  }

  function startChapterReaderEdit(
    target: ChapterReaderEditTarget = "content",
    event?: ReactPointerEvent<HTMLElement>,
  ): void {
    if (!editingChapter) return;
    if (chapterReaderEditing) return;
    pendingReaderFocusRef.current = {
      target,
      point: event ? { x: event.clientX, y: event.clientY } : undefined,
    };
    setEditingChapterTitle(editingChapter.title);
    setEditingChapterTitleEn(editingChapter.titleEn);
    setEditingChapterContent(editingChapter.content || "");
    setEditingChapterSummary(editingChapter.summary || "");
    setChapterReaderEditing(true);
    setError(null);
  }

  function discardChapterReaderEdit(): void {
    if (editingChapter) {
      setEditingChapterTitle(editingChapter.title);
      setEditingChapterTitleEn(editingChapter.titleEn);
      setEditingChapterContent(editingChapter.content || "");
      setEditingChapterSummary(editingChapter.summary || "");
    }
    setChapterExitConfirmOpen(false);
    setChapterReaderEditing(false);
  }

  function saveChapterEdit(): void {
    if (!editingChapter) return;
    const draft = readChapterReaderDraft();
    const nextTitle = draft.title || "未命名章節";
    const nextTitleEn = draft.titleEn || `CHAPTER ${editingChapter.num}`;
    const nextContent = draft.content;
    const previousContent = normalizeEditableText(editingChapter.content || "");
    const nextSummary = draft.summary;
    const previousSummary = normalizeEditableText(editingChapter.summary || "");
    const titleChanged = nextTitle !== editingChapter.title || nextTitleEn !== editingChapter.titleEn;
    const contentChanged = nextContent !== previousContent;
    const summaryChanged = nextSummary !== previousSummary;
    if (!titleChanged && !contentChanged && !summaryChanged) {
      setChapterReaderEditing(false);
      return;
    }
    const now = new Date().toISOString();
    const changedParts: string[] = [];
    if (titleChanged) changedParts.push("標題");
    if (contentChanged) changedParts.push("正文");
    if (summaryChanged) changedParts.push("摘要");
    const revisionSummary = `手動編輯第 ${editingChapter.num} 章${changedParts.join("、")}。`;
    const nextChapter = {
      ...editingChapter,
      title: nextTitle,
      titleEn: nextTitleEn,
      content: nextContent || undefined,
      words: nextContent ? countTextWords(nextContent) : 0,
      summary: nextSummary || undefined,
      updatedAt: now,
    };
    persistSession({
      ...session,
      chapters: session.chapters.map((chapter) => (
        chapter.id === editingChapter.id ? nextChapter : chapter
      )),
      revisions: capCoCreateRevisions([
        ...session.revisions,
        {
          id: createClientId("cocreate_revision"),
          chapterId: editingChapter.id,
          toolName: "手動編輯章節",
          beforeTitle: editingChapter.title,
          beforeTitleEn: editingChapter.titleEn,
          afterTitle: nextTitle,
          afterTitleEn: nextTitleEn,
          beforeContent: contentChanged ? previousContent : undefined,
          afterContent: contentChanged ? nextContent : undefined,
          beforeSummary: summaryChanged ? previousSummary : undefined,
          afterSummary: summaryChanged ? nextSummary : undefined,
          summary: revisionSummary,
          createdAt: now,
        },
      ]),
      updatedAt: now,
    });
    setEditingChapterTitle(nextTitle);
    setEditingChapterTitleEn(nextTitleEn);
    setEditingChapterContent(nextContent);
    setChapterReaderEditing(false);
    setStatus(`已更新第 ${editingChapter.num} 章。`);
  }

  function updateRecentFullTextChapters(value: number): void {
    const recentFullTextChapters = Math.max(0, Math.min(10, Math.round(value)));
    persistSharedSettings({
      ...sharedSettings,
      recentFullTextChapters,
    });
  }

  function setStreamingEnabled(enabled: boolean): void {
    persistSharedSettings({
      ...sharedSettings,
      streamingEnabled: enabled,
    });
  }

  function setAutoAccept(enabled: boolean): void {
    persistSharedSettings({
      ...sharedSettings,
      autoAccept: enabled,
    });
  }

  function updateMemorySummaryInterval(value: number): void {
    const memorySummaryInterval = Math.max(5, Math.min(100, Math.round(value)));
    persistSharedSettings({
      ...sharedSettings,
      memorySummaryInterval,
    });
  }

  function setToolEnabled(toolName: string, enabled: boolean): void {
    const nextDisabled = new Set(sharedSettings.disabledToolNames || []);
    if (enabled) {
      nextDisabled.delete(toolName);
    } else {
      nextDisabled.add(toolName);
    }
    persistSharedSettings({
      ...sharedSettings,
      disabledToolNames: Array.from(nextDisabled),
    });
  }

  function setAllToolsEnabled(enabled: boolean): void {
    persistSharedSettings({
      ...sharedSettings,
      disabledToolNames: enabled ? [] : COCREATE_TOOL_DEFINITIONS.map((tool) => tool.name),
    });
  }

  function confirmPendingMutation(id: string): void {
    const snapshot = sessionRef.current;
    if (snapshot.pendingMutations.some((mutation) => mutation.id === id)) {
      resolvedPendingMutationIdsRef.current.add(id);
    }
    const result = applyCoCreatePendingMutation(snapshot, id);
    persistSession(result.session);
    if (result.success) {
      setError(null);
      setStatus(result.notice);
    } else {
      setError(result.error || result.notice);
    }
  }

  function rejectPendingMutation(id: string): void {
    const snapshot = sessionRef.current;
    if (snapshot.pendingMutations.some((mutation) => mutation.id === id)) {
      resolvedPendingMutationIdsRef.current.add(id);
    }
    persistSession(discardCoCreatePendingMutation(snapshot, id));
    setStatus("已取消這次待確認修改。");
  }

  function rollbackRevision(id: string): void {
    const result = rollbackCoCreateRevision(session, id);
    persistSession(result.session);
    if (result.success) {
      setError(null);
      setStatus(result.notice);
    } else {
      setError(result.error || result.notice);
    }
  }

  function deleteChapter(chapter: CoCreateChapter): void {
    if (!session.chapters.some((item) => item.id === chapter.id)) return;
    persistSession(deleteCoCreateChapter(session, chapter.id, { toolName: "手動刪除章節", summary: `刪除：第 ${chapter.num} 章《${chapter.title}》。` }));
    if (session.messages.some((message) => message.id === editingUserMessageId && getMessageChapterId(message) === chapter.id)) dropMessageEdit();
    setChapterDeleteTargetId(null);
    setStatus(`已刪除第 ${chapter.num} 章，章節序號已重排。`);
  }

  function createManualChapter(): void {
    const nextChapter = createNextCoCreateChapter(session.chapters);
    const saved = persistSession({
      ...session,
      activeChapterId: nextChapter.id,
      chapters: [...session.chapters, nextChapter],
    });
    const created = saved.chapters.find((chapter) => chapter.id === nextChapter.id) || nextChapter;
    setStatus(`已新增第 ${created.num} 章。`);
    openChapterReader(created);
  }

  function getMessageChapterId(message: CoCreateSession["messages"][number]): string {
    return message.chapterId || session.activeChapterId || "";
  }

  function beginEditUserMessage(message: CoCreateSession["messages"][number]): void {
    if (message.role !== "user" || isGenerating || isArchiving) return;
    if (!editingUserMessageId) beforeEditRef.current = input;
    setEditingUserMessageId(message.id);
    setMode(message.mode === "discuss" ? "discuss" : "write");
    setInput(message.content);
    setStatus("編輯後傳送，將丟棄該條以下回復並重新生成。");
  }

  async function runCoCreateGeneration(
    draft: CoCreateSession,
    generationMode: CoCreateMode,
    chapterId: string,
    logInput: string,
    /** 重寫、改字重送：這幾段等寫成才換掉。給了就代表 draft 還沒存進去 */
    replacing?: ReadonlySet<string>,
    /** 改字重送的那一句 */
    editedId?: string,
    /** 重試時她寫的「哪裡不對」 */
    reason?: string,
  ): Promise<{ written: boolean; failure: string | null }> {
    if (!partner) return { written: false, failure: "請先選擇一個共創搭檔角色。" };
    const logChapter = draft.chapters.find((chapter) => chapter.id === chapterId)
      || draft.chapters.find((chapter) => chapter.id === draft.activeChapterId)
      || null;

    const liveMessages: CoCreateSession["messages"] = [];
    let assistantEmitted = false;
    let streamedAssistantContent = "";
    let activeAssistantMessageId = "";
    let lastAssistantMessageId = "";
    let reasoningMessageId = "";
    let latestWorkingSession = draft;
    const original = session.messages;
    const applied: CoCreateSession[] = [];
    // 改字重送的那句，字有改才算換掉
    const replaced = original.filter((message) => replacing?.has(message.id) || (message.id === editedId && message.content !== logInput));
    const toolCardByCallId = new Map<string, string>();
    let lastStreamPaintAt = 0;
    let lastStreamPaintLength = 0;
    const autoScrollIfStuck = () => {
      if (stickToBottomRef.current && !userScrolledDuringGenRef.current) scrollPanelToBottom(scrollRef.current);
    };
    // 新的 AI 段落一出現：捲到它的開頭（對齊上方），之後串流不再往下追
    const alignNewAssistant = (id: string) => {
      stickToBottomRef.current = false;
      if (userScrolledDuringGenRef.current) return;
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        const panel = scrollRef.current;
        if (!panel || userScrolledDuringGenRef.current) return;
        const el = panel.querySelector<HTMLElement>(`[data-cc-msg="${id}"]`);
        if (!el) return;
        const target = panel.scrollTop + el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 16;
        panel.scrollTop = Math.max(0, Math.round(target));
        stickToBottomRef.current = false;
      }));
    };
    const updateSessionState = (updater: (current: CoCreateSession) => CoCreateSession) => {
      setSession((current) => {
        // 等的時候換到別本作品：不寫到那一本裡
        if (current.id !== draft.id) return current;
        const next = updater(current);
        sessionRef.current = next;
        return next;
      });
    };
    // 只套這次動作真的改到的；等的時候她改的搭檔、書名、筆記、章節照留
    const mergeWorking = (current: CoCreateSession, nextSession: CoCreateSession, earlier: CoCreateSession[]) => (
      current.id !== nextSession.id ? current : mergeCoCreateInBackground(current, draft, nextSession, earlier, resolvedPendingMutationIdsRef.current)
    );
    /** 收尾：跟現在存著的合起來再存。人還在看這本就換上新的；已經刪掉的不寫回來 */
    const finish = (working: CoCreateSession | null, live: CoCreateSession["messages"], log: Parameters<typeof appendBackendLog>[1], patch: Partial<CoCreateSession> = {}) => {
      writingSessionIdRef.current = null;
      const stored = getStoredCoCreateSession(draft.id);
      if (!stored) return;
      const here = mountedRef.current && sessionRef.current.id === draft.id;
      const base = !working ? stored : here ? mergeWorking(sessionRef.current, working, applied) : mergeCoCreateInBackground(stored, draft, working, applied);
      // 等的時候刪掉的章節，這次寫的不再掛回去；能復原的跟著那章收起來
      const restorable = new Set(deletedCoCreateChapters(base).map((revision) => revision.chapterId));
      const gone = new Set(draft.chapters.filter((chapter) => !base.chapters.some((item) => item.id === chapter.id) && !restorable.has(chapter.id)).map((chapter) => chapter.id));
      const messages = working
        ? settleCoCreateMessages(stored.messages, draft.messages, replacing ?? new Set(), live.filter((message) => !gone.has(message.chapterId ?? "")), { edited: new Set(editedId ? [editedId] : []), original })
        : stored.messages;
      const next = appendBackendLog({ ...base, messages, ...patch }, log);
      if (here) persistSession(next);
      else {
        saveCoCreateSession(next, { keepActive: true });
        if (mountedRef.current) setLibrary(loadCoCreateLibrary(sessionRef.current.partnerCharacterId || ""));
      }
    };
    const appendLiveMessage = (message: CoCreateSession["messages"][number]) => {
      liveMessages.push(message);
      updateSessionState((current) => ({
        ...current,
        messages: [...current.messages, message],
      }));
      autoScrollIfStuck();
    };
    const updateLiveMessage = (id: string, content: string) => {
      const index = liveMessages.findIndex((message) => message.id === id);
      if (index >= 0) {
        liveMessages[index] = { ...liveMessages[index], content };
      }
      updateSessionState((current) => ({
        ...current,
        messages: current.messages.map((message) => (
          message.id === id ? { ...message, content } : message
        )),
      }));
      autoScrollIfStuck();
    };
    const updateLiveMessagePatch = (id: string, patch: Partial<CoCreateSession["messages"][number]>) => {
      const index = liveMessages.findIndex((message) => message.id === id);
      if (index >= 0) {
        liveMessages[index] = { ...liveMessages[index], ...patch };
      }
      updateSessionState((current) => ({
        ...current,
        messages: current.messages.map((message) => (
          message.id === id ? { ...message, ...patch } : message
        )),
      }));
      autoScrollIfStuck();
    };

    const abortController = new AbortController();
    generationAbortRef.current = abortController;
    writingSessionIdRef.current = draft.id;
    let written = false, failure: string | null = null;
    try {
      const generationDraft = { ...draft, settings: sharedSettings };
      const result = await generateCoCreateReply(generationDraft, generationMode, {
        async onAssistantStep(stepContent) {
          const normalized = stepContent.trim();
          if (!normalized) return;
          assistantEmitted = true;
          activeAssistantMessageId = "";
          const message = createCoCreateMessage("assistant", generationMode, normalized, partner.name, chapterId);
          lastAssistantMessageId = message.id;
          appendLiveMessage(message);
          alignNewAssistant(message.id);
          await waitForLiveStep();
        },
        async onAssistantDelta(deltaContent) {
          if (!deltaContent) return;
          assistantEmitted = true;
          streamedAssistantContent += deltaContent;
          if (!activeAssistantMessageId) {
            const message = createCoCreateMessage("assistant", generationMode, deltaContent, partner.name, chapterId);
            activeAssistantMessageId = message.id;
            lastAssistantMessageId = message.id;
            appendLiveMessage(message);
            alignNewAssistant(message.id);
          } else {
            const current = liveMessages.find((message) => message.id === activeAssistantMessageId)?.content || "";
            const nextContent = `${current}${deltaContent}`;
            lastAssistantMessageId = activeAssistantMessageId;
            updateLiveMessage(activeAssistantMessageId, nextContent);
          }
          const now = Date.now();
          if (streamedAssistantContent.length - lastStreamPaintLength >= 24 || now - lastStreamPaintAt >= 80) {
            lastStreamPaintAt = now;
            lastStreamPaintLength = streamedAssistantContent.length;
            await waitForStreamPaint();
          }
        },
        async onReasoningDelta(deltaContent) {
          if (!deltaContent) return;
          if (!reasoningMessageId) {
            const message = createCoCreateMessage(
              "system",
              generationMode,
              deltaContent,
              "正在創作劇本...",
              chapterId,
              "reasoning",
            );
            reasoningMessageId = message.id;
            appendLiveMessage(message);
          } else {
            const current = liveMessages.find((message) => message.id === reasoningMessageId)?.content || "";
            updateLiveMessage(reasoningMessageId, `${current}${deltaContent}`);
          }
          await waitForStreamPaint();
        },
        async onWorkingSessionUpdate(nextSession) {
          latestWorkingSession = nextSession;
          const earlier = [...applied];
          if (sessionRef.current.id === draft.id) applied.push(nextSession);
          updateSessionState((current) => mergeWorking(current, nextSession, earlier));
          await waitForLiveStep();
        },
        async onToolCallStart({ id, name }) {
          activeAssistantMessageId = "";
          const content = `正在呼叫 ${name}…`;
          const message = createCoCreateMessage("system", generationMode, content, "TOOL", chapterId);
          toolCardByCallId.set(id, message.id);
          appendLiveMessage(message);
          await waitForLiveStep();
        },
        async onToolCallResult({ id, name, notice, content: resultContent }) {
          const visible = notice?.trim() || resultContent?.trim() || `${name} 已完成`;
          if (name === "切換" && /切換到第/.test(visible)) {
            setStatus(visible, { prominent: true });
          }
          const messageId = toolCardByCallId.get(id);
          if (messageId) {
            updateLiveMessage(messageId, visible);
            toolCardByCallId.delete(id);
          } else {
            appendLiveMessage(createCoCreateMessage("system", generationMode, visible, "TOOL", chapterId));
          }
          lastAssistantMessageId = "";
          await waitForLiveStep();
        },
        async onToolStart() {
          activeAssistantMessageId = "";
        },
        async onToolResult() {
          lastAssistantMessageId = "";
        },
        async onNativeToolAssistantTurn({ content, rawContent, reasoning, openRouterReasoningDetails, toolCalls }) {
          const targetId = activeAssistantMessageId || lastAssistantMessageId;
          if (targetId) {
            updateLiveMessagePatch(targetId, {
              rawResponseText: rawContent,
              nativeToolCalls: toolCalls,
              nativeToolReasoning: reasoning,
              nativeToolOpenRouterReasoningDetails: openRouterReasoningDetails,
            });
            return;
          }
          const message = createCoCreateMessage("assistant", generationMode, content.trim(), partner.name, chapterId);
          message.promptHidden = true;
          message.rawResponseText = rawContent;
          message.nativeToolCalls = toolCalls;
          message.nativeToolReasoning = reasoning;
          message.nativeToolOpenRouterReasoningDetails = openRouterReasoningDetails;
          liveMessages.push(message);
        },
        async onNativeToolResult({ toolCallId, name, content }) {
          const message = createCoCreateMessage("tool", generationMode, "", "TOOL", chapterId, "tool");
          message.promptHidden = true;
          message.nativeToolResult = { toolCallId, name, content };
          liveMessages.push(message);
        },
        async onStreamFallback(reason) {
          setStatus(`串流輸出不可用，已切換普通生成：${reason}`);
        },
      }, { signal: abortController.signal, replaced, reason });
      const workingSession = result.updatedSession || latestWorkingSession;
      if (reasoningMessageId) {
        updateLiveMessagePatch(reasoningMessageId, { authorName: "創作過程" });
      }
      const normalizedResult = result.content.trim();
      if (normalizedResult && !assistantEmitted) {
        liveMessages.push(createCoCreateMessage("assistant", generationMode, normalizedResult, partner.name, workingSession.activeChapterId || chapterId));
      }
      // 斷線的說明只接在回傳的文字後面，稿紙上要看得到
      const cutNote = assistantEmitted ? normalizedResult.match(/（連線中斷[^）]*）$/)?.[0] : undefined;
      const lastReply = cutNote ? [...liveMessages].reverse().find((message) => message.role === "assistant" && !message.promptHidden) : undefined;
      if (cutNote && lastReply && !lastReply.content.includes(cutNote)) updateLiveMessage(lastReply.id, `${lastReply.content}\n\n${cutNote}`);
      written = true;
      finish(workingSession, liveMessages, {
        kind: "reply",
        status: "success",
        title: `${modeLabel(generationMode)} 生成成功`,
        mode: generationMode,
        chapterNum: logChapter?.num,
        chapterTitle: logChapter?.title,
        model: result.model,
        presetName: result.presetName,
        input: logInput,
        output: result.content,
        rawOutputs: result.rawOutputs,
        toolNotices: result.toolNotices,
        toolDebugs: result.toolDebugs,
      }, { turnsSinceSummary: 0 });
      if (result.toolNotices?.length) {
        setStatus(result.toolNotices.join("；"));
      }
    } catch (generateError) {
      const isAbort = abortController.signal.aborted
        || (generateError instanceof DOMException && generateError.name === "AbortError");
      if (isAbort) {
        for (const messageId of toolCardByCallId.values()) {
          const card = liveMessages.find((message) => message.id === messageId);
          const name = card?.content?.match(/正在呼叫\s*([^\s…]+)/)?.[1];
          updateLiveMessage(messageId, name ? `已取消呼叫 ${name}` : "已取消呼叫");
        }
        toolCardByCallId.clear();
        finish(replacing ? null : latestWorkingSession, liveMessages, {
          kind: "reply",
          status: "success",
          title: `${modeLabel(generationMode)} 已停止`,
          mode: generationMode,
          chapterNum: logChapter?.num,
          chapterTitle: logChapter?.title,
          input: logInput,
          output: "（使用者已停止生成）",
        });
      } else {
        const message = errorMessage(generateError);
        finish(replacing ? null : latestWorkingSession, liveMessages, {
          kind: "reply",
          status: "error",
          title: `${modeLabel(generationMode)} 生成失敗`,
          mode: generationMode,
          chapterNum: logChapter?.num,
          chapterTitle: logChapter?.title,
          input: logInput,
          error: message,
        });
        failure = message;
      }
    } finally {
      if (generationAbortRef.current === abortController) {
        generationAbortRef.current = null;
      }
      writingSessionIdRef.current = null;
    }
    return { written, failure };
  }

  /** 從這一段開始、看得到的都要換掉；刪掉的章收起來的對話不動 */
  const shownFrom = (index: number): Set<string> => {
    const shown = new Set(shownCoCreateMessages(session));
    return new Set(session.messages.slice(index).filter((message) => shown.has(message)).map((message) => message.id));
  };

  /** 重寫前：畫面先收起要換掉的那幾段，存檔不動 */
  function showDraft(draft: CoCreateSession): CoCreateSession {
    sessionRef.current = draft;
    setSession(draft);
    return draft;
  }

  /** again：改字重送沒寫成、輸入框已經在打別的字時，「重新生成」重送那一句 */
  async function handleSend(again?: { edit: string; content: string }): Promise<void> {
    const content = again?.content ?? input.trim();
    if (!content || isGenerating || isArchiving || sendingRef.current) return;
    if (!partner) {
      setError("請先選擇一個共創搭檔角色。");
      return;
    }

    sendingRef.current = true;
    stickToBottomRef.current = true;
    if (!again) setInput("");
    setError(null);
    setStatus(null);
    setFailedReply(null);
    userScrolledDuringGenRef.current = false;
    setIsGenerating(true);

    const editingId = again?.edit ?? editingUserMessageId;
    setEditingUserMessageId(null);
    try {
      if (editingId) {
        const targetIndex = session.messages.findIndex((message) => message.id === editingId && message.role === "user");
        const targetMessage = targetIndex >= 0 ? session.messages[targetIndex] : null;
        if (!targetMessage) throw new Error("找不到要編輯的使用者訊息。");
        const chapterId = getMessageChapterId(targetMessage);
        const nextMessage = {
          ...targetMessage,
          mode: again ? (targetMessage.mode === "discuss" ? "discuss" as const : "write" as const) : mode,
          content,
          authorName: userName,
        };
        const dropping = shownFrom(targetIndex + 1);
        const nextMessages = session.messages.flatMap((message, index) => (
          index === targetIndex ? [nextMessage] : dropping.has(message.id) ? [] : [message]
        ));
        const draft = showDraft({
          ...session,
          activeChapterId: chapterId || session.activeChapterId,
          messages: nextMessages,
        });
        const { written, failure } = await runCoCreateGeneration(draft, nextMessage.mode as CoCreateMode, chapterId || draft.activeChapterId, content,
          dropping, editingId);
        // 沒寫成：原本的都還在，改好的字放回輸入框，再送一次就好。輸入框已經在打別的就不動它
        let typing = false;
        if (!written && !again) setInput((current) => { typing = Boolean(current) && current !== content; return current || content; });
        if (!written && !typing && !again) {
          if (sessionRef.current.id === draft.id) setEditingUserMessageId(editingId);
          else pendingEditRef.current.set(draft.id, editingId);
        }
        if (failure) { setFailedReply({ sessionId: draft.id, reason: failure, from: typing || again ? { edit: editingId, content } : "edit" }); return; }
      } else {
        const prepared = ensureActiveCoCreateChapter(session);
        const chapterId = prepared.activeChapterId;
        const userMessage = createCoCreateMessage("user", mode, content, userName, chapterId);
        const draft = persistSession({
          ...prepared,
          messages: [...prepared.messages, userMessage],
        });
        const { failure } = await runCoCreateGeneration(draft, mode, chapterId, content);
        if (failure) { setFailedReply({ sessionId: draft.id, reason: failure, from: { user: userMessage.id } }); return; }
      }
      pendingAutoSummaryRef.current = true;
    } finally {
      sendingRef.current = false;
      setIsGenerating(false);
    }
  }

  const autoMemoryFailedRef = useRef<{ sessionId: string; count: number } | null>(null);
  function maybeAutoSummarizeSessionMemory(): void {
    if (isArchiving) return;
    const snapshot = sessionRef.current;
    const interval = snapshot.settings?.memorySummaryInterval ?? sharedSettings.memorySummaryInterval ?? 20;
    if (!Number.isFinite(interval) || interval <= 0) return;
    const since = snapshot.lastMemorySummarizedAt;
    const newCount = shownCoCreateMessages(snapshot).filter((message) => (
      message.role !== "system"
      && message.role !== "tool"
      && !message.promptHidden
      && (!since || message.createdAt > since)
    )).length;
    if (newCount < interval) return;
    // 上次自動總結沒成功：再多聊一輪間隔才自動試，不要每回覆一次就多送一次（自己按不受限）
    const failedAt = autoMemoryFailedRef.current;
    if (failedAt?.sessionId === snapshot.id && newCount - failedAt.count < interval) return;
    void handleSummarizeSessionMemory().then(ok => {
      autoMemoryFailedRef.current = ok ? null : { sessionId: snapshot.id, count: newCount };
    });
  }

  async function retryFromAssistantMessage(message: CoCreateSession["messages"][number], reason = ""): Promise<void> {
    if (message.role !== "assistant") return;
    if (reason) rewriteDraftsRef.current.set(message.id, reason); else rewriteDraftsRef.current.delete(message.id);
    await regenerateFrom(session.messages.findIndex((item) => item.id === message.id), getMessageChapterId(message), { assistant: message.id }, reason);
  }

  /** 稿紙最後的「重新生成」：照那次原本的做法再要一次，不會多存一段 */
  function retryFailedReply(): void {
    const from = failedReply?.sessionId === session.id ? failedReply.from : waitingUserId ? { user: waitingUserId } : null;
    if (!from || isGenerating || isArchiving) return;
    if (from === "edit") { void handleSend(); return; }
    if ("edit" in from) { void handleSend(from); return; }
    if ("assistant" in from) {
      const target = session.messages.find((item) => item.id === from.assistant);
      if (target) void retryFromAssistantMessage(target, rewriteDraftsRef.current.get(target.id));
      return;
    }
    const at = session.messages.findIndex((item) => item.id === from.user);
    if (at >= 0) void regenerateFrom(at + 1, getMessageChapterId(session.messages[at]), from);
  }

  /** 從第幾段開始重寫：前面照留，寫成才換掉後面的 */
  async function regenerateFrom(targetIndex: number, chapterId: string, from: { user: string } | { assistant: string }, reason = ""): Promise<void> {
    if (targetIndex < 0 || isGenerating || isArchiving || sendingRef.current) return;
    if (!partner) {
      setError("請先選擇一個共創搭檔角色。");
      return;
    }
    const dropping = shownFrom(targetIndex);
    const previousUser = shownCoCreateMessages({ ...session, messages: session.messages.slice(0, targetIndex) })
      .reverse()
      .find((item) => item.role === "user");
    if (!previousUser) {
      setError("找不到可用於重試的使用者輸入。");
      return;
    }

    sendingRef.current = true;
    stickToBottomRef.current = true;
    setError(null);
    setStatus(null);
    setFailedReply(null);
    userScrolledDuringGenRef.current = false;
    setIsGenerating(true);
    try {
      const draft = showDraft({
        ...session,
        activeChapterId: chapterId || session.activeChapterId,
        messages: session.messages.filter((message) => !dropping.has(message.id)),
      });
      const generationMode = previousUser.mode === "discuss" ? "discuss" : "write";
      setMode(generationMode);
      const { written, failure } = await runCoCreateGeneration(draft, generationMode, chapterId || draft.activeChapterId, previousUser.content,
        dropping, undefined, reason);
      if (written && "assistant" in from) rewriteDraftsRef.current.delete(from.assistant);
      if (failure) setFailedReply({ sessionId: draft.id, reason: failure, from });
    } finally {
      sendingRef.current = false;
      setIsGenerating(false);
    }
  }

  const isShowing = (sessionId: string) => mountedRef.current && sessionRef.current.id === sessionId;
  /** 慢回來的結果要合在哪一份上：正在看就是畫面這份，不然是存著的；整本刪了是 null */
  function latestSession(sessionId: string): CoCreateSession | null {
    const stored = getStoredCoCreateSession(sessionId);
    return stored && isShowing(sessionId) ? sessionRef.current : stored;
  }
  function storeSession(next: CoCreateSession): CoCreateSession {
    if (isShowing(next.id)) return persistSession(next);
    const saved = saveCoCreateSession(next, { keepActive: true });
    if (mountedRef.current) setLibrary(loadCoCreateLibrary(sessionRef.current.partnerCharacterId || ""));
    return saved;
  }

  /** 摘要沒收完整的章節：內容沒再改就不自動重送 */
  const cutArchivesRef = useRef(new Map<string, string>());
  async function runChapterAutoArchive(chapterId: string): Promise<void> {
    if (autoArchivingChaptersRef.current.has(chapterId)) return;
    autoArchivingChaptersRef.current.add(chapterId);
    try {
      const snapshot = sessionRef.current;
      const target = snapshot.chapters.find((chapter) => chapter.id === chapterId);
      if (!target || !target.content?.trim()) return;
      if (cutArchivesRef.current.get(chapterId) === target.content) return;
      const result = await generateCoCreateChapterAutoArchive(snapshot, target);
      if (!result) return;
      // 寫回原本那本，照現在的內容合：人可能已經換到別本、改過這一章
      const current = latestSession(snapshot.id);
      const chapter = current?.chapters.find((item) => item.id === chapterId);
      if (!current || !chapter) return;
      const summaryEdited = chapter.summary !== target.summary;
      // 正文改過、摘要沒改：這份摘要是舊內容的，不套，下次離開這章再整理
      if (chapter.content !== target.content && !summaryEdited) return;
      const archivedAt = new Date().toISOString();
      storeSession({
        ...current,
        chapters: current.chapters.map((item) => (
          item.id === chapterId
            ? { ...item, summary: summaryEdited ? item.summary : result.summary, archiveNote: result.archiveNote, archivedAt }
            : item
        )),
      });
    } catch (error) {
      console.warn("[cocreate] chapter auto-archive failed", error);
      if (error instanceof CoCreateCutError) {
        const content = sessionRef.current.chapters.find((chapter) => chapter.id === chapterId)?.content;
        if (content) cutArchivesRef.current.set(chapterId, content);
        setError(error.message);
      }
    } finally {
      autoArchivingChaptersRef.current.delete(chapterId);
    }
  }

  /** 有沒有總結成功（沒有新對話可總結也算沒事） */
  async function handleSummarizeSessionMemory(): Promise<boolean> {
    if (!partner || isArchiving || isGenerating) return true;
    setArchiveConfirmOpen(false);
    setError(null);
    setStatus(null);
    setIsArchiving(true);

    try {
      // 用最新的會話（含剛生成的那一輪），不要用這次渲染當下的舊快照。
      const snapshot = sessionRef.current;
      const sinceTimestamp = snapshot.lastMemorySummarizedAt;
      const result = await generateCoCreateSessionMemory(snapshot, { sinceTimestamp });
      if (!result) {
        setStatus("最近沒有足夠的新對話可以總結。");
        return true;
      }
      // 記到快照裡最後一條訊息為止；總結期間若有新訊息，下次還會算進去。
      const lastIncluded = shownCoCreateMessages(snapshot).reduce((latest, message) => (
        message.createdAt > latest ? message.createdAt : latest
      ), "");
      const summarizedAt = new Date().toISOString();
      const summarizedThrough = lastIncluded || summarizedAt;
      const targetChapterId = snapshot.activeChapterId;
      const current = latestSession(snapshot.id);
      if (!current) return true;
      // 等的時候刪掉的章，只要對話有進這次總結就不存
      const removed = new Set(deletedCoCreateChapters(current).map((revision) => revision.chapterId));
      const included = (id: string) => id === targetChapterId || shownCoCreateMessages(snapshot).some((message) => message.chapterId === id && !message.chapterGuessed && message.createdAt > (sinceTimestamp || ""));
      if (snapshot.chapters.some((chapter) => (removed.has(chapter.id) || !current.chapters.some((item) => item.id === chapter.id)) && included(chapter.id))) {
        setStatus("這一章已經刪掉，這次的記憶沒有存。");
        return true;
      }
      const saved = storeSession({
        ...current,
        chapters: current.chapters.map((chapter) => (
          chapter.id === targetChapterId
            ? { ...chapter, memoryEntries: [...(chapter.memoryEntries || []), { text: result.memory, archivedAt: summarizedAt }] }
            : chapter
        )),
        rollingSummary: result.memory,
        turnsSinceSummary: 0,
        lastMemorySummarizedAt: summarizedThrough,
      });
      // 等的時候搭檔被刪了：記在作品裡就好，不替他留動態
      if (isCharacterGone(partner.id)) return true;
      const activeChapter = saved.chapters.find((chapter) => chapter.id === targetChapterId);
      recordCoCreateProjectionEvent({
        sessionId: saved.id,
        characterId: partner.id,
        title: saved.title,
        partnerName: partner.name,
        userName,
        memory: result.memory,
        discussOnly: result.discussOnly,
        chapterId: activeChapter?.id,
        chapterNum: activeChapter?.num,
        chapterTitle: activeChapter?.title,
        chapterVersion: activeChapter?.memoryEntries?.length || 1,
      });
      incrementEventCounter(partner.id);
      maybeRunSummarization(partner.id, partner.name).catch((summarizeError) => {
        console.warn("[cocreate] long-term memory summarization failed", summarizeError);
      });
      setStatus(`已把最近 ${result.messageCount} 條對話總結為一條記憶。`);
      onNotice?.("對話記憶已總結。");
      return true;
    } catch (summaryError) {
      const message = errorMessage(summaryError);
      setError(message);
      return false;
    } finally {
      setIsArchiving(false);
    }
  }

  function handleTextareaKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && !event.nativeEvent?.isComposing) {
      event.preventDefault();
      void handleSend();
    }
  }

  function exportManuscriptTxt(): void {
    if (!hasExportableContent(session)) {
      setStatus("還沒有正文可匯出。");
      return;
    }
    try {
      const blob = new Blob([buildExportText(session)], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${safeExportFileName(session.title)}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatus("TXT 已匯出。");
    } catch {
      setError("無法匯出 TXT。");
    }
  }

  const userAvatar = resolveChatUserAvatar(null, partner ? resolveUserIdentity(partner.id, COCREATE_APP_ID)?.avatarUrl : undefined);
  const shownWorks = library.sessions.filter((item) => !isHiddenIn("cocreate", item.partnerCharacterId));
  const libraryWords = shownWorks.reduce((sum, item) => sum + item.chapters.reduce((count, chapter) => count + shownChapterWords(item, chapter), 0), 0);
  const menuWork = workMenuId ? library.sessions.find((item) => item.id === workMenuId) || null : null;
  // 停在自己寫的那段、還沒有回應（沒寫成，或寫到一半關掉）：重開之後也按得到
  const lastTold = [...visibleMessages].reverse().find((message) => !isCoCreateSystemStep(message));
  const waitingUserId = lastTold?.role === "user" ? lastTold.id : null;
  const failedHere = failedReply?.sessionId === session.id ? failedReply : null;
  const rewriteTarget = rewriteTargetId ? visibleMessages.find((message) => message.id === rewriteTargetId) || null : null;
  const menuMessage = messageMenuId ? visibleMessages.find((message) => message.id === messageMenuId) || null : null;
  const isBusy = isGenerating || isArchiving;

  // 打開後才出現的段落淡入一次；原本就在的不動，捲回來、換分頁也不重播
  const freshKey = `${session.id}:${view}`;
  if (freshRef.current.key !== freshKey) freshRef.current = { key: freshKey, ready: false, ids: new Map() };
  const isFreshMessage = (id: string): boolean => {
    const { ids, ready } = freshRef.current;
    if (!ids.has(id)) ids.set(id, ready);
    return Boolean(ids.get(id));
  };

  function renderSystemStep(step: CoCreateMessage) {
    if (step.kind === "reasoning") {
      const isRunning = Boolean(step.authorName?.includes("正在")) && isGenerating;
      return (
        <details key={step.id} data-cc-msg={step.id} className="cocreate-step" data-running={isRunning ? "1" : undefined}>
          <summary>
            {isRunning ? <Loader2 size={13} /> : <ChevronDown size={13} />}
            <span>{step.authorName || "創作過程"}</span>
            {isRunning && <CoCreateDots />}
            <time>{formatDate(step.createdAt)}</time>
          </summary>
          <CoCreateMarkdown content={step.content} />
        </details>
      );
    }
    const isRunning = /^正在(呼叫|執行)/.test(step.content);
    return (
      <div key={step.id} data-cc-msg={step.id} className="cocreate-step cocreate-step-tool" data-running={isRunning ? "1" : undefined}>
        {isRunning ? <Loader2 size={13} aria-label="動作進行中" /> : <Check size={13} aria-label="動作完成" />}
        <CoCreateMarkdown content={step.content} />
        {isRunning && <CoCreateDots />}
        <time>{formatDate(step.createdAt)}</time>
      </div>
    );
  }

  return (
    <div className="cocreate-app" data-view={view}>
      <ArtBackdrop src="/art/cocreate/wall.webp" darkSrc="/art/cocreate/wall-dark.webp" tone="#dde6e1" />
      {status && (
        <div
          className={statusProminent ? "cocreate-toast cocreate-toast--prominent" : "cocreate-toast"}
          role="status"
          aria-live="polite"
        >
          {status}
        </div>
      )}
      <header className="page-header cocreate-header">
        <div className="page-header-safe-area" />
        <div className="page-header-content">
          <button
            type="button"
            className="page-back-btn"
            onClick={handleBack}
            aria-label={view === "library" ? "返回桌面" : view === "chapterReader" ? "返回章節列表" : "返回作品庫"}
          >
            <BackIcon />
          </button>
          <span className="page-title">{view === "chapterReader" ? (chapterReaderEditing ? "編輯章節" : "閱讀") : "共創"}</span>
          <span className="page-header-right">
            {view === "library" ? (
              <>
                <button type="button" onClick={openNewWorkDialog} aria-label="新增作品" title="新增作品">
                  <Plus size={22} strokeWidth={1.25} />
                </button>
                <button type="button" onClick={() => setSettingsOpen(true)} aria-label="共創設定" title="共創設定">
                  <MoreHorizontal size={23} strokeWidth={1.8} />
                </button>
              </>
            ) : view === "chapterReader" ? (
              editingChapter && chapterReaderEditing ? (
                <>
                  <button type="button" onClick={() => requestChapterReaderExit("reader")} aria-label="丟棄修改" title="丟棄修改">
                    <X size={21} strokeWidth={1.25} />
                  </button>
                  <button type="button" onClick={saveChapterEdit} aria-label="儲存修改" title="儲存修改">
                    <Check size={22} strokeWidth={1.4} />
                  </button>
                </>
              ) : editingChapter ? (
                <button type="button" onClick={() => startChapterReaderEdit("content")} aria-label="編輯章節" title="編輯章節">
                  <Pencil size={19} strokeWidth={1.25} />
                </button>
              ) : null
            ) : (
              <>
                {activeChapter && (
                  <button type="button" onClick={() => openChapterEditor(activeChapter)} aria-label={`編輯第 ${activeChapter.num} 章正文`} title="編輯這一章">
                    <Pencil size={19} strokeWidth={1.25} />
                  </button>
                )}
                <button type="button" onClick={() => setSheet("work")} aria-label="作品選單" title="作品選單">
                  <MoreHorizontal size={23} strokeWidth={1.8} />
                </button>
              </>
            )}
          </span>
        </div>
      </header>

      {view === "library" ? (
        <div className="cocreate-people">
          <p>
            <strong>作品庫</strong>
            <small>{shownWorks.length} 本作品，共 {libraryWords.toLocaleString()} 字</small>
          </p>
        </div>
      ) : view !== "chapterReader" && (
        <>
          <div className="cocreate-people">
            <span className="cocreate-faces" aria-hidden="true">
              <i className="cocreate-face">{userAvatar ? <img src={userAvatar} alt="" /> : fallbackInitial(userLabel)}</i>
              <i className="cocreate-face">{partner?.avatar ? <img src={partner.avatar} alt="" /> : fallbackInitial(partner?.name || "")}</i>
            </span>
            <p>
              <strong>{userLabel} 和 {partner?.name || "未選擇搭檔"}</strong>
            </p>
            <em data-busy={isBusy ? "1" : undefined}>
              <i aria-hidden="true" />
              {isGenerating ? "正在寫" : isArchiving ? "整理記憶" : "已儲存"}
            </em>
          </div>
          <nav className="cocreate-tabs" aria-label="共創頁面">
            <button type="button" data-active={view === "write" ? "1" : undefined} onClick={() => setView("write")}>正文</button>
            <button type="button" data-active={view === "characters" ? "1" : undefined} onClick={() => setView("characters")}>檔案</button>
            <button type="button" data-active={view === "chapters" ? "1" : undefined} onClick={() => setView("chapters")}>章節</button>
            <span className="cocreate-tabs-title" title={sessionTitle}>{sessionTitle}</span>
          </nav>
        </>
      )}

      {error && <div className="cocreate-error" role="alert">{error}</div>}

      <main className="cocreate-paper">
        <i className="cocreate-paper-art" aria-hidden="true" />
        {view === "library" && (
          <section className="cocreate-scroll cocreate-library-panel">
            {shownWorks.length === 0 ? (
              <div className="cocreate-blank">
                <strong>{allHidden ? "角色都隱藏了" : "還沒有作品"}</strong>
                <p><NoOneHere titled hidden={allHidden}>建立一本小說，就能和共創搭檔開始寫作。</NoOneHere></p>
                {allHidden ? null : <button type="button" className="cocreate-pill" onClick={openNewWorkDialog}>新增作品</button>}
              </div>
            ) : (
              <div className="cocreate-work-list motion-stack" aria-label="已有作品">
                {shownWorks.map((item) => {
                  const itemPartner = characters.find((character) => character.id === item.partnerCharacterId);
                  const current = getActiveCoCreateChapter(item);
                  const doneChapters = item.chapters.filter((chapter) => Boolean(chapter.archivedAt)).length;
                  const words = item.chapters.reduce((sum, chapter) => sum + shownChapterWords(item, chapter), 0);
                  const title = item.title || "未命名共創";
                  return (
                    <article key={item.id} className="cocreate-work-card" data-active={item.id === session.id ? "1" : undefined}>
                      <button type="button" className="cocreate-work-main" onClick={() => enterWork(item.id)}>
                        <span className="cocreate-face" aria-hidden="true">
                          {itemPartner?.avatar ? <img src={itemPartner.avatar} alt="" /> : fallbackInitial(itemPartner?.name || "")}
                        </span>
                        <span className="cocreate-work-text">
                          <strong>{title}</strong>
                          <span>{current ? <>{`第 ${current.num} 章　${current.title}　`}<span className="whitespace-nowrap">{current.archivedAt ? "已歸檔" : "撰寫中"}</span></> : "尚未選定章節"}</span>
                          <small>
                            {item.id === session.id && <b>目前作品</b>}
                            <span>和{itemPartner?.name || "未選擇的搭檔"}</span>
                            <span>{words.toLocaleString()} 字</span>
                            <span>完成 {doneChapters}/{item.chapters.length} 章</span>
                            <time>{formatShortDate(item.updatedAt || item.createdAt)}</time>
                          </small>
                          {item.chapters.length > 0 && (
                            <i className="cocreate-completion" aria-hidden="true">
                              <b style={{ transform: `scaleX(${doneChapters / item.chapters.length})` }} />
                            </i>
                          )}
                        </span>
                      </button>
                      <button type="button" className="cocreate-more" onClick={() => setWorkMenuId(item.id)} aria-label={`${title} 的選單`} title="改名或刪除">
                        <MoreHorizontal size={18} strokeWidth={1.25} />
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
            <p className="cocreate-note">每本小說有各自的章節、角色檔案、動作記錄和共創記憶。刪除作品時會清掉共創動態，長期記憶保留。</p>
          </section>
        )}

        {view === "write" && (
          <section ref={scrollRef} className="cocreate-scroll cocreate-write-panel">
            {activeChapter && (
              <button
                type="button"
                className="cocreate-chapter-head"
                onClick={() => openChapterReader(activeChapter)}
                aria-label={`檢視第 ${activeChapter.num} 章`}
                title="檢視章節全文"
              >
                <span>
                  <small>第 {activeChapter.num} 章<em>{shownChapterWords(session, activeChapter).toLocaleString()} 字</em></small>
                  <strong>{activeChapter.title}</strong>
                </span>
                <BookOpen size={23} strokeWidth={1.25} aria-hidden="true" />
              </button>
            )}

            <div className="cocreate-ruled">
              {activeChapter?.content && !visibleMessages.length && (
                <button type="button" className="cocreate-proof" onClick={() => openChapterReader(activeChapter)}>
                  <small>{activeChapter.archivedAt ? "已歸檔" : "撰寫中"}的稿件</small>
                  <span>{activeChapter.content.slice(0, 480)}</span>
                  <b>檢視全文 <ChevronRight size={14} aria-hidden="true" /></b>
                </button>
              )}

              {!hasWriteContent && (
                <div className="cocreate-blank">
                  <strong>還沒有正文</strong>
                  <p>在「檔案」選好共創搭檔，再從下面寫下第一句，或到「章節」先開一章。</p>
                </div>
              )}

              {showArchiveNote && (
                <aside className="cocreate-prev-note" aria-label="上一章結語">
                  <button
                    type="button"
                    onClick={() => setDismissedArchiveNoteChapterId(previousArchiveNoteChapterId)}
                    aria-label="關閉上一章結語"
                  >
                    <X size={15} />
                  </button>
                  <strong>上一章結語</strong>
                  <CoCreateMarkdown content={previousArchiveNote} />
                </aside>
              )}

              {shownRows.map(({ message, steps }) => {
                if (message.mode === "chapter") {
                  return (
                    <article key={message.id} data-cc-msg={message.id} className="cocreate-chapter-card">
                      <CoCreateMarkdown content={message.content} />
                    </article>
                  );
                }
                if (isCoCreateSystemStep(message)) {
                  return <div key={message.id} className="cocreate-block cocreate-block-ai"><div className="cocreate-block-body">{renderSystemStep(message)}</div></div>;
                }
                const isUser = message.role === "user";
                return (
                  <article
                    key={message.id}
                    data-cc-msg={message.id}
                    data-mode={message.mode}
                    data-fresh={isFreshMessage(message.id) ? "1" : undefined}
                    className={isUser ? "cocreate-block" : "cocreate-block cocreate-block-ai"}
                  >
                    <div className="cocreate-block-meta">
                      <strong>{authorLabel(message)}</strong>
                      {message.mode === "discuss" && <small>討論</small>}
                      <time>{formatDate(message.createdAt)}</time>
                      <button type="button" onClick={() => setMessageMenuId(message.id)} aria-label={`這段的選單，${formatDate(message.createdAt)}`} title="複製、編輯或重試">
                        <MoreHorizontal size={16} strokeWidth={1.25} />
                      </button>
                    </div>
                    <div className="cocreate-block-body">
                      {steps.map(renderSystemStep)}
                      <CoCreateMarkdown content={message.content} />
                    </div>
                  </article>
                );
              })}

              {isGenerating && !sharedSettings.streamingEnabled && (
                <div className="cocreate-thinking">
                  <Loader2 size={16} />
                  <span>{mode === "write" ? "正在創作正文" : "正在整理討論"}</span>
                  <CoCreateDots />
                </div>
              )}
              {!isBusy && (failedHere || waitingUserId) && (
                <div className="cocreate-thinking cocreate-unwritten" role={failedHere ? "alert" : undefined}>
                  <span>
                    {failedHere ? <>沒寫成：<ErrorText text={failedHere.reason} comeBack /></> : "這段還沒有回應。"}
                    <RegenerateButton onClick={retryFailedReply} />
                  </span>
                </div>
              )}
              {isArchiving && (
                <div className="cocreate-thinking">
                  <Loader2 size={16} />
                  <span>正在總結對話記憶</span>
                  <CoCreateDots />
                </div>
              )}
              {/* 停在最後一段下面的游標：點空白處就接著寫 */}
              <button type="button" className="cocreate-tail" onClick={() => composerRef.current?.focus()} aria-label="接著寫">
                {!isBusy && <i aria-hidden="true" />}
              </button>
            </div>
          </section>
        )}

        {view === "characters" && (
          <section className="cocreate-scroll cocreate-character-panel">
            <div className="cocreate-section-title">
              <strong>共創搭檔</strong>
            </div>
            <div className="cocreate-partner-grid">
              {pickable.map((character) => (
                <button
                  type="button"
                  key={character.id}
                  className="cocreate-partner-card"
                  data-active={character.id === session.partnerCharacterId ? "1" : undefined}
                  aria-pressed={character.id === session.partnerCharacterId}
                  onClick={() => choosePartner(character.id)}
                >
                  <span className="cocreate-face">{character.avatar ? <img src={character.avatar} alt="" /> : firstChar(character.name)}</span>
                  <strong>{character.name}</strong>
                  <small>{character.tags?.slice(0, 3).join("、") || "未標記"}</small>
                </button>
              ))}
            </div>
            {pickable.length === 0 && (
              <div className="cocreate-empty"><NoOneHere hidden={allHidden}>還沒有角色卡。請先在角色應用裡建立角色。</NoOneHere></div>
            )}
            <p className="cocreate-note">搭檔會用該角色在「共創」綁定的 API、預設、世界書、使用者人設和歷史記憶。</p>

            <div className="cocreate-section-title">
              <strong>小說角色</strong>
              <button type="button" className="cocreate-mini-action" onClick={openNewCastEditor}>
                <Plus size={14} />
                新增
              </button>
            </div>
            <div className="cocreate-cast-list">
              {session.cast.length === 0 && (
                <div className="cocreate-empty">這本小說還沒有登記角色。新增後，角色檔案會隨章節一起傳給共創搭檔。</div>
              )}
              {session.cast.map((member) => (
                <article key={member.id} className="cocreate-cast-card" style={{ "--cc-accent": member.color } as CSSProperties}>
                  <div className="cocreate-cast-head">
                    <strong>{member.name}</strong>
                    <span>{member.nameEn}</span>
                  </div>
                  <dl className="cocreate-cast-meta">
                    <div><dt>身份</dt><dd>{member.role}</dd></div>
                    <div><dt>標籤</dt><dd>{member.label}</dd></div>
                    <div><dt>背景</dt><dd>{member.major}</dd></div>
                  </dl>
                  <p>{member.desc}</p>
                  {member.secret && !member.secretHidden && (
                    <div className="cocreate-secret">
                      <Eye size={15} aria-label="暗線" />
                      <span>{member.secret}</span>
                    </div>
                  )}
                  <div className="cocreate-cast-actions">
                    {member.secret && member.secretHidden && (
                      <button type="button" onClick={() => revealSecret(member.id)}>
                        <Lock size={14} />
                        揭示暗線
                      </button>
                    )}
                    <button type="button" onClick={() => openEditCastEditor(member)}>
                      <Pencil size={14} />
                      編輯
                    </button>
                    <button type="button" onClick={() => setCastDeleteTargetId(member.id)}>
                      <Trash2 size={14} />
                      刪除
                    </button>
                  </div>
                </article>
              ))}
            </div>

            <div className="cocreate-section-title">
              <strong>人物關係</strong>
              <small>角色 {session.cast.length}　隱藏暗線 {hiddenSecretCount}/{hiddenSecretCount + revealedSecretCount}</small>
            </div>
            <p className="cocreate-dossier">{session.relationshipDossier?.trim() || "目前還沒有人物關係檔案。角色可以通過可執行動作整理並提交更新，確認後會儲存在這裡。"}</p>

            <div className="cocreate-section-title">
              <strong>創作筆記本</strong>
              <button
                type="button"
                className="cocreate-mini-action"
                onClick={saveWriterNotebook}
                disabled={!writerNotebookDirty}
              >
                <Check size={14} />
                儲存
              </button>
            </div>
            <p className="cocreate-note">AI 自己維護、每輪共創都會帶上；你也可以直接改。</p>
            <textarea
              className="cocreate-notebook"
              aria-label="創作筆記本"
              value={writerNotebookDraft}
              onChange={(event) => {
                setWriterNotebookDraft(event.target.value);
                setWriterNotebookDirty(true);
              }}
              placeholder="還沒有筆記。AI 會在需要穩定故事大綱、伏筆、人物連續性、核心設定和後續計劃時維護這裡。"
              rows={8}
            />
          </section>
        )}

        {view === "chapters" && (
          <section ref={chapterListRef} className="cocreate-scroll cocreate-index-panel">
            <div className="cocreate-section-title">
              <strong>章節目錄</strong>
              <button type="button" className="cocreate-mini-action" onClick={createManualChapter}>
                <Plus size={14} />
                新增章節
              </button>
            </div>
            <p className="cocreate-stats">
              <span>共 {chapterWords.toLocaleString()} 字</span>
              <span>完成 {session.chapters.filter((chapter) => Boolean(chapter.archivedAt)).length}/{session.chapters.length} 章</span>
              <span>{session.rollingSummary ? "已有共享記憶" : "還沒有共享記憶"}</span>
            </p>

            <div className="cocreate-chapter-list">
              {session.chapters.length === 0 && (
                <div className="cocreate-empty">還沒有章節。先建立一章，然後開始寫作。</div>
              )}
              {session.chapters.map((chapter) => (
                <article
                  key={chapter.id}
                  className="cocreate-chapter-row"
                  data-active={chapter.id === session.activeChapterId ? "1" : undefined}
                >
                  <button
                    type="button"
                    className="cocreate-chapter-main"
                    aria-current={chapter.id === session.activeChapterId ? "true" : undefined}
                    aria-label={`設為目前章節：第 ${chapter.num} 章 ${chapter.title}`}
                    onClick={() => persistSession({ ...session, activeChapterId: chapter.id })}
                  >
                    <span>{chapter.num}</span>
                    <span>
                      <strong>{chapter.title}</strong>
                      <small>
                        {chapter.id === session.activeChapterId && <b>目前章節</b>}
                        <span>{chapterStatusLabel(chapter)}</span>
                        <span>{shownChapterWords(session, chapter).toLocaleString()} 字</span>
                        {chapter.titleEn && <span>{chapter.titleEn}</span>}
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="cocreate-more"
                    onClick={() => openChapterReader(chapter)}
                    aria-label={`開啟第 ${chapter.num} 章`}
                    title="閱讀章節"
                  >
                    <BookOpen size={18} strokeWidth={1.25} />
                  </button>
                  <button
                    type="button"
                    className="cocreate-more"
                    onClick={() => setChapterDeleteTargetId(chapter.id)}
                    aria-label={`刪除第 ${chapter.num} 章`}
                    title="刪除章節"
                  >
                    <Trash2 size={17} strokeWidth={1.25} />
                  </button>
                </article>
              ))}
            </div>

            {recentRevisions.length > 0 && (
              <>
                <div className="cocreate-section-title">
                  <strong>最近修訂</strong>
                </div>
                <div className="cocreate-revision-list">
                  {recentRevisions.map((revision) => (
                    <article key={revision.id}>
                      <p>
                        <span>{revision.summary}</span>
                        <small>{formatShortDate(revision.createdAt)}</small>
                      </p>
                      <button type="button" className="cocreate-more" onClick={() => setRollbackTargetId(revision.id)} aria-label={revision.deletedChapter ? "復原這一章" : "回滾這次修訂"} title={revision.deletedChapter ? "復原這一章" : "回到這次修訂之前"}>
                        <RotateCcw size={17} strokeWidth={1.25} />
                      </button>
                    </article>
                  ))}
                </div>
              </>
            )}
            <button type="button" className="cocreate-pill cocreate-export-button" onClick={exportManuscriptTxt}>
              <Download size={15} />
              匯出完整故事（TXT）
            </button>
          </section>
        )}

        {view === "chapterReader" && editingChapter && (
          <section className="cocreate-scroll cocreate-reader-panel">
            <div
              className="cocreate-reader-masthead"
              data-editing={chapterReaderEditing ? "1" : undefined}
            >
              <small>第 {editingChapter.num} 章<em>{shownChapterWords(session, editingChapter).toLocaleString()} 字</em></small>
              <h1
                ref={readerTitleRef}
                contentEditable={chapterReaderEditing}
                suppressContentEditableWarning
                data-placeholder="未命名章節"
              >
                {chapterReaderEditing ? null : editingChapter.title}
              </h1>
              <p
                ref={readerTitleEnRef}
                contentEditable={chapterReaderEditing}
                suppressContentEditableWarning
                data-placeholder={`CHAPTER ${editingChapter.num}`}
              >
                {chapterReaderEditing ? null : editingChapter.titleEn}
              </p>
            </div>

            {(editingChapter.summary?.trim() || chapterReaderEditing) && (
              <aside
                key={chapterReaderEditing ? "summary-edit" : "summary-read"}
                ref={readerSummaryRef}
                className="cocreate-reader-summary"
                data-editing={chapterReaderEditing ? "1" : undefined}
                data-placeholder="章節摘要（自動歸檔會覆蓋）"
                contentEditable={chapterReaderEditing}
                suppressContentEditableWarning
                aria-multiline={chapterReaderEditing ? true : undefined}
                aria-label="章節摘要"
              >
                {chapterReaderEditing
                  ? null
                  : editingChapter.summary?.trim() ? (
                    <>
                      <span className="cocreate-summary-label">章節摘要</span>
                      <CoCreateMarkdown content={editingChapter.summary} />
                    </>
                  ) : null}
              </aside>
            )}

            <div className="cocreate-ruled">
              {/* 編輯時的文字節點不歸 React 管；離開編輯要換掉整個節點，不然會殘留一份 */}
              <article
                key={chapterReaderEditing ? "body-edit" : "body-read"}
                ref={readerBodyRef}
                className="cocreate-reader-body"
                data-editing={chapterReaderEditing ? "1" : undefined}
                data-placeholder="這一章還沒有正文。從這裡開始寫。"
                contentEditable={chapterReaderEditing}
                suppressContentEditableWarning
                aria-multiline={chapterReaderEditing ? true : undefined}
                aria-label={chapterReaderEditing ? `正在編輯第 ${editingChapter.num} 章正文` : `第 ${editingChapter.num} 章正文`}
              >
                {chapterReaderEditing
                  ? null
                  : editingChapter.content?.trim() ? (
                    <CoCreateMarkdown content={editingChapter.content} />
                  ) : shownChapterWords(session, editingChapter) > 0 ? (
                    <div className="cocreate-blank">
                      <strong>這一章的字還在稿紙上</strong>
                      <p>還沒收進章節，到「正文」就看得到。</p>
                      <button
                        type="button"
                        className="cocreate-pill"
                        onClick={() => {
                          if (editingChapter.id !== session.activeChapterId) persistSession({ ...session, activeChapterId: editingChapter.id });
                          setView("write");
                        }}
                      >
                        去看稿紙
                      </button>
                    </div>
                  ) : (
                    <div className="cocreate-blank">
                      <strong>這一章還沒有正文</strong>
                      <p>點右上角的筆開始寫。</p>
                    </div>
                  )}
              </article>
            </div>

            {editingChapter.archiveNote?.trim() && !chapterReaderEditing && (
              <aside className="cocreate-reader-summary cocreate-reader-note">
                <span className="cocreate-summary-label">結語</span>
                <CoCreateMarkdown content={editingChapter.archiveNote} />
              </aside>
            )}
          </section>
        )}
      </main>

      {view === "write" && (
        <footer className="cocreate-composer" {...steadyTap}>
          <div className="cocreate-mode-row">
            <div className="cocreate-mode-toggle" role="group" aria-label="共創模式">
              <button type="button" data-active={mode === "write" ? "1" : undefined} aria-pressed={mode === "write"} onClick={() => setMode("write")}>
                正文
              </button>
              <button type="button" data-active={mode === "discuss" ? "1" : undefined} aria-pressed={mode === "discuss"} onClick={() => setMode("discuss")}>
                討論
              </button>
            </div>
            {/* 只把話填進輸入框，不會自己呼叫模型；要她按傳送才算一次 */}
            {mode === "write" && partner && !isBusy && !input.trim() && (
              <button type="button" className="cocreate-pill" onClick={() => setInput("請你接著往下寫。")}>
                <span>請{partner.name}續寫</span>
              </button>
            )}
          </div>
          {redirected && (
            <p className="cocreate-note cocreate-send-note" role="status">
              這一章已歸檔，會{redirected.isNew ? "新開" : mode === "write" ? "寫進" : "接在"}第 {redirected.num} 章
            </p>
          )}
          <div className="cocreate-input-row">
            <button type="button" className="cocreate-plus" onClick={() => setSheet("tools")} aria-label="寫作工具" title="新增章節、總結記憶">
              <Plus size={22} strokeWidth={1.25} />
            </button>
            <textarea
              ref={composerRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleTextareaKeyDown}
              placeholder={mode === "write" ? "接著寫下去…" : `和${partner?.name || "搭檔"}聊聊…`}
              rows={1}
            />
            <button
              type="button"
              className={isGenerating ? "cocreate-send cocreate-stop-button" : "cocreate-send"}
              onClick={() => {
                if (isGenerating) {
                  generationAbortRef.current?.abort();
                } else {
                  void handleSend();
                }
              }}
              disabled={isGenerating ? !generationAbortRef.current : (!input.trim() || isArchiving)}
              aria-label={isGenerating ? "停止生成" : "傳送"}
              title={isGenerating ? "停止生成" : undefined}
            >
              {isGenerating ? <Square size={15} fill="currentColor" /> : (
                <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
                  <path d="M21.6 2.4 2.3 10.9l6.3 2.7zM21.6 2.4 9.5 14.4v6.2l3.3-4 4.6 2.2z" />
                </svg>
              )}
            </button>
          </div>
        </footer>
      )}

      {sheet === "work" && (
        <CoCreateSheet title={sessionTitle} onClose={() => setSheet(null)}>
          <button type="button" onClick={() => { setSheet(null); openEditWorkDialog(session); }}><Pencil size={18} />作品改名</button>
          <button type="button" onClick={() => { setSheet(null); exportManuscriptTxt(); }}><Download size={18} />匯出完整故事（TXT）</button>
          <button type="button" onClick={() => { setSheet(null); setBackendLogOpen(true); }}><Wrench size={18} />背景執行記錄</button>
          <button type="button" onClick={() => { setSheet(null); setSettingsOpen(true); }}><Settings2 size={18} />共創設定</button>
        </CoCreateSheet>
      )}
      {sheet === "tools" && (
        <CoCreateSheet title="寫作工具" onClose={() => setSheet(null)}>
          <button type="button" onClick={() => { setSheet(null); createManualChapter(); }}><FilePlus size={18} />新增章節</button>
          <button type="button" onClick={() => { setSheet(null); setArchiveConfirmOpen(true); }} disabled={!canSummarizeMemory}>
            <Archive size={18} />
            <span>總結對話記憶<small>自上次以來 {sessionMessagesSinceLastSummary} 條對話</small></span>
          </button>
        </CoCreateSheet>
      )}
      {menuWork && (
        <CoCreateSheet title={menuWork.title || "未命名共創"} onClose={() => setWorkMenuId(null)}>
          <button type="button" onClick={() => { setWorkMenuId(null); openEditWorkDialog(menuWork); }}><Pencil size={18} />改名</button>
          <button type="button" className="cocreate-sheet-danger" onClick={() => { setWorkMenuId(null); setWorkDeleteTargetId(menuWork.id); }}><Trash2 size={18} />刪除作品</button>
        </CoCreateSheet>
      )}
      {menuMessage && (
        <CoCreateSheet
          title={`${authorLabel(menuMessage)}　${formatShortDate(menuMessage.createdAt)}`}
          onClose={() => setMessageMenuId(null)}
        >
          <button type="button" onClick={() => { setMessageMenuId(null); copyTextToClipboard(menuMessage.content, onNotice); }}><Copy size={18} />複製原文</button>
          {menuMessage.role === "user" ? (
            <button type="button" disabled={isBusy} onClick={() => { setMessageMenuId(null); beginEditUserMessage(menuMessage); }}>
              <Pencil size={18} />
              <span>編輯並重回<small>傳送後，這段以下的回覆會重新生成</small></span>
            </button>
          ) : menuMessage.role === "assistant" && firstAssistantMessageIds.has(menuMessage.id) ? (
            <button type="button" disabled={isBusy} onClick={() => { setMessageMenuId(null); void retryFromAssistantMessage(menuMessage); }}>
              <RotateCcw size={18} />
              <span>重試以下<small>這段和以下內容會重新生成</small></span>
            </button>
          ) : null}
          {menuMessage.role === "assistant" && firstAssistantMessageIds.has(menuMessage.id) ? (
            <button type="button" disabled={isBusy} onClick={() => { setMessageMenuId(null); setRewriteReason(rewriteDraftsRef.current.get(menuMessage.id) ?? ""); setRewriteTargetId(menuMessage.id); }}>
              <MessageSquareWarning size={18} />
              <span>說哪裡不對<small>寫了原因再重試這段和以下內容</small></span>
            </button>
          ) : null}
        </CoCreateSheet>
      )}
      {rewriteTarget && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog rewrite-host" role="dialog" aria-modal="true" aria-labelledby="cocreate-rewrite-title">
            <h2 id="cocreate-rewrite-title">重寫這裡？</h2>
            <p>這段和以下內容會重新生成，沒寫成就放回原本的。</p>
            <RewriteReason value={rewriteReason} onChange={setRewriteReason} persona={partner?.persona} />
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setRewriteTargetId(null)}>取消</button>
              <button type="button" disabled={isBusy} onClick={() => { setRewriteTargetId(null); void retryFromAssistantMessage(rewriteTarget, rewriteReason.trim()); }}>重寫</button>
            </div>
          </section>
        </div>
      )}

      {view !== "library" && pendingMutations.length > 0 && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog cocreate-pending-panel" role="dialog" aria-modal="true" aria-labelledby="cocreate-pending-title">
            <div className="cocreate-pending-head">
              <strong id="cocreate-pending-title">{pendingMutations.length} 條待確認</strong>
            </div>
            <div className="cocreate-pending-list">
              {pendingMutations.map((mutation) => (
                <article key={mutation.id}>
                  <div className="cocreate-pending-item-head">
                    <span>{mutation.toolName}</span>
                    <time>{formatShortDate(mutation.createdAt)}</time>
                  </div>
                  {pendingMutationTargetLabel(mutation) && (
                    <div className="cocreate-pending-target">
                      {pendingMutationTargetLabel(mutation)}
                    </div>
                  )}
                  <p>{mutation.summary}</p>
                  {(mutation.beforePreview || mutation.afterPreview) && (
                    <div className="cocreate-pending-diff">
                      {mutation.beforePreview && (
                        <div className="cocreate-diff-before">
                          <span>修改前</span>
                          <p>{mutation.beforePreview}</p>
                        </div>
                      )}
                      {mutation.afterPreview && (
                        <div className="cocreate-diff-after">
                          <span>修改後</span>
                          <p>{mutation.afterPreview}</p>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="cocreate-pending-actions">
                    <button type="button" onClick={() => rejectPendingMutation(mutation.id)} disabled={isArchiving}>
                      <X size={14} />
                      取消
                    </button>
                    <button type="button" onClick={() => confirmPendingMutation(mutation.id)} disabled={isArchiving}>
                      <Check size={14} />
                      套用修改
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}

      {archiveConfirmOpen && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-archive-title">
            <h2 id="cocreate-archive-title">總結最近 {sessionMessagesSinceLastSummary} 條對話？</h2>
            <p>
              把自上次記憶總結以來累積的 {sessionMessagesSinceLastSummary} 條對話壓縮成一條記憶條目，注入短期記憶庫供後續創作參考。
            </p>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setArchiveConfirmOpen(false)}>取消</button>
              <button type="button" onClick={() => void handleSummarizeSessionMemory()} disabled={isArchiving || !canSummarizeMemory}>
                {isArchiving ? "總結中" : "確認總結"}
              </button>
            </div>
          </section>
        </div>
      )}

      {chapterExitConfirmOpen && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-reader-exit-title">
            <h2 id="cocreate-reader-exit-title">丟棄現有修改？</h2>
            <p>
              {chapterExitTarget === "reader"
                ? "這次還沒儲存的編輯內容會全部丟棄，無法復原；章節會維持上次儲存的樣子。"
                : "目前章節還有未儲存的編輯內容。離開頁面會丟棄這些修改，儲存後再退出可以保留本次編輯。"}
            </p>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setChapterExitConfirmOpen(false)}>繼續編輯</button>
              <button type="button" className="cocreate-danger-action" onClick={() => leaveChapterReader(chapterExitTarget)}>
                丟棄修改
              </button>
            </div>
          </section>
        </div>
      )}

      {toolHistoryClearConfirmOpen && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-tool-clear-title">
            <h2 id="cocreate-tool-clear-title">清理工具呼叫歷史？</h2>
            <p>將移除目前作品中的工具呼叫記錄、工具結果記錄，並清除助手訊息裡的原生工具呼叫後設資料。普通共創內容不會刪除。</p>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => { setToolHistoryClearConfirmOpen(false); setBackendLogOpen(true); }}>取消</button>
              <button type="button" className="cocreate-danger-action" onClick={clearCurrentWorkToolHistory}>
                清理
              </button>
            </div>
          </section>
        </div>
      )}

      {backendLogOpen && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog cocreate-backend-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-backend-title">
            <div className="cocreate-backend-head">
              <div>
                <h2 id="cocreate-backend-title">背景執行記錄</h2>
                <p>最近 {session.backendLogs?.length || 0} 條生成、歸檔、報錯和原始輸出。</p>
              </div>
              <button type="button" onClick={() => setBackendLogOpen(false)} aria-label="關閉背景執行記錄">
                <X size={15} />
              </button>
            </div>
            <button
              type="button"
              className="cocreate-backend-clear-tools"
              disabled={isGenerating || isArchiving || !hasCurrentWorkToolHistory}
              onClick={() => { setBackendLogOpen(false); setToolHistoryClearConfirmOpen(true); }}
            >
              <strong>清掉舊的工具使用記錄（出錯時再按）</strong>
              <small>只清理目前作品的工具呼叫、工具結果和原生回放後設資料；普通共創內容不會刪除。</small>
            </button>
            <div className="cocreate-backend-list">
              {(!session.backendLogs || session.backendLogs.length === 0) && (
                <div className="cocreate-backend-empty">還沒有背景執行記錄。觸發生成、歸檔或報錯後會顯示在這裡。</div>
              )}
              {[...(session.backendLogs || [])].reverse().map((log) => (
                <article key={log.id} className="cocreate-backend-item" data-status={log.status}>
                  <div className="cocreate-backend-item-head">
                    <div>
                      <span>{backendLogKindLabel(log.kind)} · {log.status === "success" ? "成功" : "失敗"}</span>
                      <strong>{log.title}</strong>
                    </div>
                    <time>{formatBackendLogTime(log.createdAt)}</time>
                  </div>
                  <div className="cocreate-backend-meta">
                    {log.chapterNum && <span>第 {log.chapterNum} 章</span>}
                    {log.mode && <span>{log.mode}</span>}
                    {log.model && <span>{log.model}</span>}
                    {log.presetName && <span>{log.presetName}</span>}
                  </div>
                  {log.error && (
                    <div className="cocreate-backend-copy-block">
                      <button type="button" onClick={() => copyTextToClipboard(log.error || "", onNotice)} aria-label="複製錯誤資訊">
                        <Copy size={12} />
                        <span>複製</span>
                      </button>
                      <pre className="cocreate-backend-error">{log.error}</pre>
                    </div>
                  )}
                  {log.toolNotices && log.toolNotices.length > 0 && (
                    <div className="cocreate-backend-notices">
                      {log.toolNotices.map((notice, index) => <span key={`${log.id}_notice_${index}`}>{notice}</span>)}
                    </div>
                  )}
                  {log.toolDebugs?.map((debug, index) => (
                    <details key={`${log.id}_debug_${index}`}>
                      <summary>
                        解析診斷 {log.toolDebugs && log.toolDebugs.length > 1 ? index + 1 : ""}
                        <button type="button" onClick={(event) => { event.preventDefault(); copyTextToClipboard(debug, onNotice); }}>
                          <Copy size={12} />
                          <span>複製</span>
                        </button>
                      </summary>
                      <pre>{debug}</pre>
                    </details>
                  ))}
                  {log.input && (
                    <details>
                      <summary>
                        使用者輸入
                        <button type="button" onClick={(event) => { event.preventDefault(); copyTextToClipboard(log.input || "", onNotice); }}>
                          <Copy size={12} />
                          <span>複製</span>
                        </button>
                      </summary>
                      <pre>{log.input}</pre>
                    </details>
                  )}
                  {log.rawOutput && (
                    <details>
                      <summary>
                        原始輸出
                        <button type="button" onClick={(event) => { event.preventDefault(); copyTextToClipboard(log.rawOutput || "", onNotice); }}>
                          <Copy size={12} />
                          <span>複製</span>
                        </button>
                      </summary>
                      <pre>{log.rawOutput}</pre>
                    </details>
                  )}
                  {log.rawOutputs?.map((raw, index) => (
                    <details key={`${log.id}_raw_${index}`}>
                      <summary>
                        原始輸出 {log.rawOutputs && log.rawOutputs.length > 1 ? index + 1 : ""}
                        <button type="button" onClick={(event) => { event.preventDefault(); copyTextToClipboard(raw, onNotice); }}>
                          <Copy size={12} />
                          <span>複製</span>
                        </button>
                      </summary>
                      <pre>{raw}</pre>
                    </details>
                  ))}
                </article>
              ))}
            </div>
          </section>
        </div>
      )}

      {newWorkOpen && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog cocreate-work-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-new-work-title">
            <h2 id="cocreate-new-work-title">新增作品</h2>
            <p>作品會擁有獨立的章節、角色檔案和共享記憶。之後可以在選單裡改名。</p>
            <label className="cocreate-text-field">
              <span>作品名</span>
              <input
                value={newWorkTitle}
                onChange={(event) => setNewWorkTitle(event.target.value)}
                placeholder="例如：雨夜檔案"
              />
            </label>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setNewWorkOpen(false)}>取消</button>
              <button type="button" onClick={createWork}>建立</button>
            </div>
          </section>
        </div>
      )}

      {editingWork && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog cocreate-work-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-edit-work-title">
            <h2 id="cocreate-edit-work-title">編輯作品資訊</h2>
            <label className="cocreate-text-field">
              <span>作品名</span>
              <input
                value={editingWorkTitle}
                onChange={(event) => setEditingWorkTitle(event.target.value)}
                placeholder="作品標題"
              />
            </label>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setEditingWorkId(null)}>取消</button>
              <button type="button" onClick={saveWorkEdit}>儲存</button>
            </div>
          </section>
        </div>
      )}

      {workDeleteTarget && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-work-delete-title">
            <h2 id="cocreate-work-delete-title">刪除這本作品？</h2>
            <p>《{workDeleteTarget.title}》的章節、角色檔案、動作記錄會被刪除；共創動態也會清掉；長期記憶保留，不會刪。</p>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setWorkDeleteTargetId(null)} disabled={isDeletingWork}>取消</button>
              <button type="button" className="cocreate-danger-action" onClick={() => void deleteWork()} disabled={isDeletingWork}>
                {isDeletingWork ? "刪除中" : "確認刪除"}
              </button>
            </div>
          </section>
        </div>
      )}

      {rollbackTarget && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-rollback-title">
            <h2 id="cocreate-rollback-title">{rollbackTarget.deletedChapter ? "復原這一章？" : "回到這次修訂之前？"}</h2>
            <p>
              {rollbackTarget.deletedChapter ? `《${rollbackTarget.deletedChapter.chapter.title}》的標題、正文和對話會回到原本的位置，章節序號會自動重排。` : <>{rollbackChapter ? `第 ${rollbackChapter.num} 章《${rollbackChapter.title}》` : "這一章"}會換回「{rollbackTarget.summary}」之前的內容。目前的內容和之後改過的部分會被蓋掉，這筆修訂記錄也會移除，無法復原。</>}
            </p>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setRollbackTargetId(null)}>取消</button>
              <button type="button" className={rollbackTarget.deletedChapter ? undefined : "cocreate-danger-action"} onClick={() => { setRollbackTargetId(null); rollbackRevision(rollbackTarget.id); }}>
                {rollbackTarget.deletedChapter ? "復原" : "確認回滾"}
              </button>
            </div>
          </section>
        </div>
      )}

      {chapterDeleteTarget && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-chapter-delete-title">
            <h2 id="cocreate-chapter-delete-title">刪除這一章？</h2>
            <p>第 {chapterDeleteTarget.num} 章《{chapterDeleteTarget.title}》會被刪除，這一章的對話也會收起來，不再送給搭檔；待確認修改和動作記錄會移除。刪除後章節序號會自動重排。想拿回來，到下面的「最近修訂」復原。</p>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setChapterDeleteTargetId(null)}>取消</button>
              <button type="button" className="cocreate-danger-action" onClick={() => deleteChapter(chapterDeleteTarget)}>
                確認刪除
              </button>
            </div>
          </section>
        </div>
      )}

      {settingsOpen && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog cocreate-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-settings-title">
            <div className="cocreate-settings-scroll">
              <h2 id="cocreate-settings-title">共創全域設定</h2>
              <p>這些設定對所有作品生效。目前章節會完整傳入；已結束章節中，最近 N 章傳全文，更早章節只傳標題和摘要。</p>
              <button
                type="button"
                className="cocreate-setting-toggle"
                data-active={sharedSettings.streamingEnabled ? "1" : undefined}
                aria-pressed={sharedSettings.streamingEnabled}
                onClick={() => setStreamingEnabled(!sharedSettings.streamingEnabled)}
              >
                <span>
                  <strong>串流輸出</strong>
                  <small>部分 API 支援；不支援時自動使用普通生成。</small>
                </span>
                <i className="cocreate-switch" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="cocreate-setting-toggle"
                data-active={sharedSettings.autoAccept ? "1" : undefined}
                aria-pressed={sharedSettings.autoAccept}
                onClick={() => setAutoAccept(!sharedSettings.autoAccept)}
              >
                <span>
                  <strong>自動接受 AI 修改</strong>
                  <small>開啟：AI 的追加 / 編輯 / 刪除立刻生效（章節變更可回滾）。關閉：每條修改進入待確認佇列。</small>
                </span>
                <i className="cocreate-switch" aria-hidden="true" />
              </button>
              <label className="cocreate-setting-field">
                <span>傳入最近{sharedSettings.recentFullTextChapters}章全文章節</span>
                <div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    value={sharedSettings.recentFullTextChapters}
                    onChange={(event) => updateRecentFullTextChapters(Number(event.target.value))}
                    aria-label="傳入最近全文章節數量"
                  />
                </div>
              </label>
              <label className="cocreate-setting-field">
                <span>對話記憶自動總結：每 {sharedSettings.memorySummaryInterval} 條對話</span>
                <div className="cocreate-setting-field-row">
                  <input
                    type="range"
                    min={5}
                    max={100}
                    step={1}
                    value={sharedSettings.memorySummaryInterval}
                    onChange={(event) => updateMemorySummaryInterval(Number(event.target.value))}
                    aria-label="自動總結間隔（條數）"
                  />
                  <button
                    type="button"
                    className="cocreate-setting-inline-button"
                    disabled={!canSummarizeMemory}
                    onClick={() => { setSettingsOpen(false); void handleSummarizeSessionMemory(); }}
                  >
                    立即總結
                  </button>
                </div>
                <small className="cocreate-setting-hint">
                  從上次總結後累計 {sessionMessagesSinceLastSummary} 條；達到間隔會自動觸發。
                </small>
              </label>
              <div className="cocreate-tool-settings">
                <div className="cocreate-tool-settings-head">
                  <div>
                    <strong>共創動作</strong>
                  </div>
                  <em>{enabledToolCount}/{COCREATE_TOOL_DEFINITIONS.length} 開啟</em>
                </div>
                <div className="cocreate-tool-bulk-actions">
                  <button type="button" onClick={() => setAllToolsEnabled(true)}>全部開啟</button>
                  <button type="button" onClick={() => setAllToolsEnabled(false)}>全部關閉</button>
                </div>
                <div className="cocreate-tool-toggle-list">
                  {COCREATE_TOOL_DEFINITIONS.map((tool) => {
                    const enabled = !disabledToolSet.has(tool.name);
                    return (
                      <button
                        type="button"
                        key={tool.name}
                        className="cocreate-tool-toggle"
                        data-active={enabled ? "1" : undefined}
                        aria-pressed={enabled}
                        onClick={() => setToolEnabled(tool.name, !enabled)}
                      >
                        <span>
                          <strong>{tool.label}</strong>
                          <small>{tool.category === "read" ? "讀取" : "修改"}</small>
                        </span>
                        <i className="cocreate-switch" aria-hidden="true" />
                        <p>{tool.description}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setSettingsOpen(false)}>關閉</button>
              <button type="button" onClick={() => setSettingsOpen(false)}>完成</button>
            </div>
          </section>
        </div>
      )}

      {castEditorOpen && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog cocreate-cast-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-cast-editor-title">
            <h2 id="cocreate-cast-editor-title">{editingCast ? "編輯角色檔案" : "新增角色檔案"}</h2>
            <div className="cocreate-cast-form">
              <label>
                <span>姓名</span>
                <input
                  value={castForm.name}
                  onChange={(event) => updateCastFormField("name", event.target.value)}
                  placeholder="例如：賀謹言"
                />
              </label>
              <label>
                <span>身份</span>
                <input
                  value={castForm.role}
                  onChange={(event) => updateCastFormField("role", event.target.value)}
                  placeholder="例如：次兄"
                />
              </label>
              <label>
                <span>顏色</span>
                <div className="cocreate-color-picker" role="group" aria-label="角色顏色">
                  {CAST_COLOR_SWATCHES.map((color) => (
                    <button
                      type="button"
                      key={color}
                      style={{ "--cc-swatch": color } as CSSProperties}
                      data-active={castForm.color === color ? "1" : undefined}
                      onClick={() => updateCastFormField("color", color)}
                      aria-label={`選擇顏色 ${color}`}
                    />
                  ))}
                </div>
              </label>
              <label>
                <span>位置 / 背景</span>
                <input
                  value={castForm.major}
                  onChange={(event) => updateCastFormField("major", event.target.value)}
                  placeholder="例如：A 中高二"
                />
              </label>
              <label>
                <span>人物標籤</span>
                <input
                  value={castForm.label}
                  onChange={(event) => updateCastFormField("label", event.target.value)}
                  placeholder="失控的玩偶"
                />
              </label>
              <label>
                <span>公開設定</span>
                <textarea
                  value={castForm.desc}
                  onChange={(event) => updateCastFormField("desc", event.target.value)}
                  placeholder="寫給 AI 可見的角色介紹"
                  rows={3}
                />
              </label>
              <label>
                <span>暗線設定</span>
                <textarea
                  value={castForm.secret}
                  onChange={(event) => updateCastFormField("secret", event.target.value)}
                  placeholder="預設對 AI 隱藏，揭示後才進入上下文"
                  rows={2}
                />
              </label>
              <label className="cocreate-checkbox-field">
                <input
                  type="checkbox"
                  checked={castForm.secretHidden}
                  onChange={(event) => updateCastFormField("secretHidden", event.target.checked)}
                />
                <span>暗線暫時隱藏，不傳給 AI</span>
              </label>
            </div>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setCastEditorOpen(false)}>取消</button>
              <button type="button" onClick={saveCastForm}>
                {editingCast ? "儲存修改" : "新增角色"}
              </button>
            </div>
          </section>
        </div>
      )}

      {castDeleteTarget && (
        <div className="cocreate-modal-backdrop" role="presentation">
          <section className="cocreate-archive-dialog" role="dialog" aria-modal="true" aria-labelledby="cocreate-cast-delete-title">
            <h2 id="cocreate-cast-delete-title">刪除角色檔案？</h2>
            <p>這會從目前這本小說中移除「{castDeleteTarget.name}」的小說角色檔案，但不會刪除你的角色卡。</p>
            <div className="cocreate-archive-actions">
              <button type="button" onClick={() => setCastDeleteTargetId(null)}>取消</button>
              <button type="button" className="cocreate-danger-action" onClick={deleteCastMember}>確認刪除</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
