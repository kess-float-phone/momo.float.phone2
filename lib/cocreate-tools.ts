import { reindexCoCreateChapters } from "./cocreate-storage";
import type { LlmToolCall, LlmToolDefinition } from "./llm-provider-adapter";
import type {
  CoCreateCastMember,
  CoCreateChapter,
  CoCreatePendingMutation,
  CoCreatePendingMutationOperation,
  CoCreateRevision,
  CoCreateSession,
  CoCreateToolArtifact,
  CoCreateToolArtifactType,
} from "./cocreate-types";

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

export type CoCreateToolCall = {
  name: string;
  args: Record<string, unknown>;
  actor?: string;
};

export type CoCreateToolFlowSegment =
  | { type: "text"; content: string }
  | { type: "tools"; toolCalls: CoCreateToolCall[] };

export type CoCreateToolResult = {
  name: string;
  success: boolean;
  data?: string;
  error?: string;
  notice: string;
  artifact?: CoCreateToolArtifact;
  pendingMutation?: CoCreatePendingMutation;
};

const MAX_TOOL_RESULT_LENGTH = 12000;

export const COCREATE_TOOL_DEFINITIONS = [
  { name: "檢視", label: "檢視", category: "read",  description: "讀取章節、角色、關係檔案、筆記本；帶 keyword 時檢索。" },
  { name: "追加", label: "追加", category: "write", description: "在正文 / 筆記本 / 關係檔案末尾追加文本。" },
  { name: "編輯", label: "編輯", category: "write", description: "精準替換或整體覆寫；path 不存在時按 new 建立。" },
  { name: "刪除", label: "刪除", category: "write", description: "刪除整章 / 整個角色；或清空筆記本 / 關係檔案。" },
  { name: "切換", label: "切換", category: "write", description: "把指定章節設為當前編輯章節。" },
] as const;

export type CoCreateToolDefinition = (typeof COCREATE_TOOL_DEFINITIONS)[number];

const VERB_SET: Set<string> = new Set(COCREATE_TOOL_DEFINITIONS.map((tool) => tool.name));

function canonicalToolName(name: string): string {
  return name.trim();
}

function isCoCreateToolEnabled(name: string, disabledToolNames: string[] = []): boolean {
  const canonical = canonicalToolName(name);
  return !disabledToolNames.map((item) => canonicalToolName(item)).includes(canonical);
}

export function getEnabledCoCreateTools(disabledToolNames: string[] = []): CoCreateToolDefinition[] {
  return COCREATE_TOOL_DEFINITIONS.filter((tool) => isCoCreateToolEnabled(tool.name, disabledToolNames));
}

export const NATIVE_TOOL_TO_COCREATE_NAME: Record<string, string> = {
  view: "檢視",
  append: "追加",
  edit: "編輯",
  remove: "刪除",
  switch: "切換",
};

const COCREATE_NAME_TO_NATIVE_TOOL: Record<string, string> = Object.fromEntries(
  Object.entries(NATIVE_TOOL_TO_COCREATE_NAME).map(([native, cocreate]) => [cocreate, native]),
);

export function getCoCreateNativeToolDefinitions(
  disabledToolNames: string[] = [],
  options?: { variant?: "write" | "read" },
): LlmToolDefinition[] {
  const variant = options?.variant ?? "write";
  const allowedForVariant = variant === "read"
    ? new Set(["檢視"])
    : new Set(["檢視", "追加", "編輯", "刪除", "切換"]);

  return getEnabledCoCreateTools(disabledToolNames)
    .filter((tool) => allowedForVariant.has(tool.name))
    .map((tool) => {
      const name = COCREATE_NAME_TO_NATIVE_TOOL[tool.name];
      if (tool.name === "檢視") {
        return {
          name,
          description: "讀取章節、角色、人物關係或作品筆記；提供 keyword 時在目標範圍檢索。",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path"],
            properties: {
              path: { type: "string", description: "目標路徑，如 章節、章節/01、章節/01/正文、角色、角色/李斯特、人物關係、筆記本。" },
              keyword: { type: "string", description: "可選檢索關鍵詞。" },
              limit: { type: "number", description: "可選命中數量，1-20。" },
            },
          },
        };
      }
      if (tool.name === "追加") {
        return {
          name,
          description: "把新內容追加到章節正文、人物關係或作品筆記末尾。",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path", "content"],
            properties: {
              path: { type: "string", description: "目標路徑，如 章節/01/正文、人物關係、筆記本。" },
              content: { type: "string", description: "要追加的新內容。" },
            },
          },
        };
      }
      if (tool.name === "編輯") {
        return {
          name,
          description: "精準替換或整體覆寫章節、角色、人物關係或作品筆記。path 不存在時可建立新章節或新角色。",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path", "new"],
            properties: {
              path: { type: "string", description: "目標路徑，如 章節/01、章節/01/標題、章節/01/正文、角色/李斯特、人物關係、筆記本。" },
              old: { type: "string", description: "可選舊文本；提供時必須在目標中唯一命中，用於區域性替換。" },
              new: { type: "string", description: "新文本；未提供 old 時整體覆寫或建立。" },
            },
          },
        };
      }
      if (tool.name === "切換") {
        return {
          name,
          description: "把指定章節設為當前編輯章節。僅章節路徑有效。",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["path"],
            properties: {
              path: { type: "string", description: "目標章節路徑，如 章節/03。" },
            },
          },
        };
      }
      return {
        name,
        description: "刪除章節或角色；也可清空人物關係或作品筆記。",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["path"],
          properties: {
            path: { type: "string", description: "目標路徑，如 章節/01、角色/李斯特、人物關係、筆記本。" },
          },
        },
      };
    });
}

export function coCreateNativeToolCallToTextCall(call: LlmToolCall): CoCreateToolCall {
  return {
    name: NATIVE_TOOL_TO_COCREATE_NAME[call.name] || call.name,
    args: call.args,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Generic helpers
// ─────────────────────────────────────────────────────────────────────────────

function nowIso(): string {
  return new Date().toISOString();
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function cleanText(value: unknown, maxLength: number): string {
  const text = String(value ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function cleanInline(value: unknown, maxLength: number): string {
  return cleanText(value, maxLength).replace(/\s+/g, " ").trim();
}

function numericArg(args: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const value = Number(args[key]);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function stringArg(args: Record<string, unknown>, keys: string[], maxLength: number): string {
  for (const key of keys) {
    const value = cleanText(args[key], maxLength);
    if (value) return value;
  }
  return "";
}

function optionalStringArg(args: Record<string, unknown>, keys: string[], maxLength: number): string | undefined {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(args, key)) {
      return cleanText(args[key], maxLength);
    }
  }
  return undefined;
}

function countTextWords(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function findUnique(source: string, needle: string): { ok: true; index: number } | { ok: false; count: number } {
  if (!needle) return { ok: false, count: 0 };
  let count = 0;
  let index = -1;
  let cursor = 0;
  while (true) {
    const found = source.indexOf(needle, cursor);
    if (found < 0) break;
    count += 1;
    index = found;
    cursor = found + Math.max(needle.length, 1);
    if (count > 1) break;
  }
  return count === 1 ? { ok: true, index } : { ok: false, count };
}

function makePreview(text: string, maxLength = 360): string {
  return cleanText(text, maxLength).replace(/\n{3,}/g, "\n\n");
}

function normalizeChapterNum(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const digits = raw.replace(/[^\d]/g, "");
  return digits ? digits.padStart(2, "0") : raw;
}

function normalizeCastColor(value: string, fallback = "#d4c5a0"): string {
  const color = value.trim();
  return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : fallback;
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

// ─────────────────────────────────────────────────────────────────────────────
// Path resolver
// ─────────────────────────────────────────────────────────────────────────────

type ResolvedPath =
  | { kind: "chapter-index" }
  | { kind: "chapter"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "chapter-body"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "chapter-title"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "chapter-title-en"; chapter: CoCreateChapter | null; raw: string; num: string }
  | { kind: "cast-index" }
  | { kind: "cast"; member: CoCreateCastMember | null; raw: string; name: string }
  | { kind: "relationship" }
  | { kind: "notebook" }
  | { kind: "invalid"; raw: string; reason: string };

const CHAPTER_ROOT = new Set(["章節", "chapters", "chapter"]);
const CAST_ROOT = new Set(["角色", "cast"]);
const RELATIONSHIP_ROOT = new Set(["人物關係", "關係", "人物關係檔案", "relationship", "relationships", "dossier"]);
const NOTEBOOK_ROOT = new Set(["筆記本", "notebook", "writerNotebook", "筆記"]);
const BODY_SEG = new Set(["正文", "body", "content"]);
const TITLE_SEG = new Set(["標題", "title"]);
const TITLE_EN_SEG = new Set(["英文標題", "titleEn", "englishTitle", "標題英文"]);

function splitPath(raw: string): string[] {
  return String(raw || "")
    .replace(/^\/+|\/+$/g, "")
    .split(/[\/]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function findChapterByNum(session: CoCreateSession, num: string): CoCreateChapter | null {
  const normalized = normalizeChapterNum(num);
  return session.chapters.find((chapter) => normalizeChapterNum(chapter.num) === normalized) || null;
}

function findCastByName(session: CoCreateSession, name: string): CoCreateCastMember | null {
  const lower = name.trim().toLocaleLowerCase();
  return session.cast.find((member) => (
    member.name === name
    || member.nameEn.toLocaleLowerCase() === lower
  )) || null;
}

function resolvePath(session: CoCreateSession, raw: string): ResolvedPath {
  const segments = splitPath(raw);
  if (segments.length === 0) return { kind: "invalid", raw, reason: "path 不能為空。" };
  const head = segments[0];

  if (RELATIONSHIP_ROOT.has(head)) return segments.length === 1 ? { kind: "relationship" } : { kind: "invalid", raw, reason: "人物關係是單文件，不能有子路徑。" };
  if (NOTEBOOK_ROOT.has(head)) return segments.length === 1 ? { kind: "notebook" } : { kind: "invalid", raw, reason: "筆記本是單文件，不能有子路徑。" };

  if (CHAPTER_ROOT.has(head)) {
    if (segments.length === 1) return { kind: "chapter-index" };
    const numRaw = segments[1];
    const num = normalizeChapterNum(numRaw);
    const chapter = findChapterByNum(session, numRaw);
    if (segments.length === 2) return { kind: "chapter", chapter, raw, num };
    const sub = segments[2];
    if (BODY_SEG.has(sub)) return { kind: "chapter-body", chapter, raw, num };
    if (TITLE_SEG.has(sub)) return { kind: "chapter-title", chapter, raw, num };
    if (TITLE_EN_SEG.has(sub)) return { kind: "chapter-title-en", chapter, raw, num };
    return { kind: "invalid", raw, reason: `章節子路徑只支援 正文 / 標題 / 英文標題，得到「${sub}」。` };
  }

  if (CAST_ROOT.has(head)) {
    if (segments.length === 1) return { kind: "cast-index" };
    const name = segments.slice(1).join("/");
    const member = findCastByName(session, name);
    return { kind: "cast", member, raw, name };
  }

  return { kind: "invalid", raw, reason: `未知的根目錄「${head}」。可用根目錄：章節 / 角色 / 人物關係 / 筆記本。` };
}

function describePath(resolved: ResolvedPath): string {
  switch (resolved.kind) {
    case "chapter-index": return "章節目錄";
    case "chapter": return `第 ${resolved.num} 章`;
    case "chapter-body": return `第 ${resolved.num} 章正文`;
    case "chapter-title": return `第 ${resolved.num} 章標題`;
    case "chapter-title-en": return `第 ${resolved.num} 章英文標題`;
    case "cast-index": return "角色目錄";
    case "cast": return `角色「${resolved.name}」`;
    case "relationship": return "人物關係檔案";
    case "notebook": return "作品筆記本";
    case "invalid": return resolved.raw || "(空 path)";
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cast doc serialize/parse (markdown-ish)
// ─────────────────────────────────────────────────────────────────────────────

function formatCastDoc(member: CoCreateCastMember, options?: { revealSecret?: boolean }): string {
  const reveal = options?.revealSecret ?? !member.secretHidden;
  const lines = [
    `檔案ID：${member.id}`,
    `姓名：${member.name}`,
    `英文代號：${member.nameEn}`,
    `身份：${member.role}`,
    `位置/背景：${member.major}`,
    `人物標籤：${member.label}`,
    `顏色：${member.color}`,
    "公開設定：",
    member.desc || "(暫無)",
  ];
  if (member.secret) {
    lines.push("");
    if (reveal) {
      lines.push("暗線設定：", member.secret);
      lines.push("暗線隱藏：否");
    } else {
      lines.push("暗線設定：(隱藏，不展示)");
      lines.push("暗線隱藏：是");
    }
  }
  return lines.join("\n");
}

function formatCastListItem(member: CoCreateCastMember, index: number): string {
  const visible = member.secret && !member.secretHidden ? `\n已揭示暗線：${member.secret}` : "";
  const hidden = member.secret && member.secretHidden ? "\n暗線：存在但當前隱藏。" : "";
  return [
    `${index + 1}. ${member.name} / ${member.nameEn}`,
    `檔案ID：${member.id}`,
    `身份：${member.role}`,
    `位置/背景：${member.major}`,
    `人物標籤：${member.label}`,
    `公開設定：${member.desc}${visible}${hidden}`,
  ].join("\n");
}

function parseCastDoc(text: string, existing?: CoCreateCastMember): CoCreateCastMember {
  const get = (label: RegExp): string => {
    const match = label.exec(text);
    return match ? match[1].trim() : "";
  };
  const block = (label: RegExp): string => {
    const match = label.exec(text);
    if (!match) return "";
    const start = match.index + match[0].length;
    const rest = text.slice(start);
    const nextLabel = /\n(?:檔案ID|姓名|英文代號|身份|位置\/背景|人物標籤|顏色|公開設定|暗線設定|暗線隱藏)\s*[:：]/.exec(rest);
    return (nextLabel ? rest.slice(0, nextLabel.index) : rest).trim();
  };

  const inlineName = get(/(?:^|\n)姓名\s*[:：]\s*([^\n]+)/);
  const fallbackName = existing?.name ?? "";
  const name = inlineName || fallbackName;
  const nameEn = get(/(?:^|\n)英文代號\s*[:：]\s*([^\n]+)/) || existing?.nameEn || createAutoCastCode(name, existing);
  const role = get(/(?:^|\n)身份\s*[:：]\s*([^\n]+)/) || existing?.role || "未設定身份";
  const major = get(/(?:^|\n)位置\/背景\s*[:：]\s*([^\n]+)/) || existing?.major || "—";
  const label = get(/(?:^|\n)人物標籤\s*[:：]\s*([^\n]+)/) || existing?.label || "未命名標籤";
  const color = normalizeCastColor(get(/(?:^|\n)顏色\s*[:：]\s*([^\n]+)/), existing?.color ?? "#d4c5a0");
  const desc = block(/(?:^|\n)公開設定\s*[:：]/) || existing?.desc || "暫無公開設定。";
  const secretRaw = block(/(?:^|\n)暗線設定\s*[:：]/);
  const secret = secretRaw && !/^\(?隱藏/.test(secretRaw) ? secretRaw : existing?.secret ?? null;
  const hiddenRaw = get(/(?:^|\n)暗線隱藏\s*[:：]\s*([^\n]+)/).toLocaleLowerCase();
  const secretHidden = secret
    ? (hiddenRaw ? ["是", "true", "1", "yes", "隱藏"].includes(hiddenRaw) : existing?.secretHidden ?? true)
    : false;

  return {
    id: existing?.id || createId("cocreate_cast"),
    name: name.trim(),
    nameEn: nameEn.trim().toUpperCase().slice(0, 32) || createAutoCastCode(name, existing),
    role: role.trim(),
    color,
    major: major.trim(),
    label: label.trim(),
    desc: desc.trim(),
    secret: secret ? String(secret).trim() : null,
    secretHidden,
    tags: existing?.tags || [],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Chapter doc serialize/read
// ─────────────────────────────────────────────────────────────────────────────

function getChapterBody(chapter: CoCreateChapter): string {
  return chapter.content?.trim() || "";
}

function formatChapterIndexLine(chapter: CoCreateChapter): string {
  const summary = chapter.summary ? ` 摘要：${chapter.summary}` : "";
  const state = chapter.archivedAt ? "archived" : "draft";
  return `${chapter.num}. ${chapter.title} / ${chapter.titleEn} [${state}] ${chapter.words}字${summary}`;
}

function formatChapterDoc(chapter: CoCreateChapter): string {
  const body = getChapterBody(chapter);
  return [
    `標題：${chapter.title}`,
    `英文標題：${chapter.titleEn}`,
    `狀態：${chapter.archivedAt ? "archived" : "draft"}`,
    `字數：${chapter.words}`,
    chapter.summary ? `摘要：${chapter.summary}` : "摘要：(暫無)",
    "",
    "---",
    "",
    body || "(本章還沒有正文)",
  ].join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Revision / pending mutation factories
// ─────────────────────────────────────────────────────────────────────────────

function makeArtifact(
  toolName: string,
  resultType: CoCreateToolArtifactType,
  summary: string,
  rawResult: string | undefined,
  createdTurn: number,
  expiresAfterTurns: number,
  chapterId?: string,
): CoCreateToolArtifact {
  return {
    id: createId("cocreate_tool"),
    toolName,
    resultType,
    chapterId,
    summary: cleanText(summary, 500),
    rawResult: rawResult ? cleanText(rawResult, MAX_TOOL_RESULT_LENGTH) : undefined,
    createdTurn,
    expiresAfterTurns,
    createdAt: nowIso(),
  };
}

function createChapterRevision(
  before: CoCreateChapter,
  toolName: string,
  summary: string,
  patch?: Partial<Pick<CoCreateRevision, "afterTitle" | "afterTitleEn" | "afterContent">>,
): CoCreateRevision {
  return {
    id: createId("cocreate_revision"),
    chapterId: before.id,
    toolName,
    beforeTitle: before.title,
    beforeTitleEn: before.titleEn,
    afterTitle: patch?.afterTitle,
    afterTitleEn: patch?.afterTitleEn,
    beforeContent: before.content,
    afterContent: patch?.afterContent,
    summary,
    createdAt: nowIso(),
  };
}

function updateChapterInSession(
  session: CoCreateSession,
  chapterId: string,
  updater: (chapter: CoCreateChapter) => CoCreateChapter,
  revision?: CoCreateRevision,
): CoCreateSession {
  return {
    ...session,
    chapters: session.chapters.map((chapter) => (chapter.id === chapterId ? updater(chapter) : chapter)),
    revisions: revision ? [...session.revisions, revision].slice(-80) : session.revisions,
  };
}

function makePendingMutation(
  toolName: string,
  summary: string,
  operation: CoCreatePendingMutationOperation,
  options?: {
    chapter?: CoCreateChapter | null;
    beforePreview?: string;
    afterPreview?: string;
  },
): CoCreatePendingMutation {
  return {
    id: createId("cocreate_pending"),
    toolName,
    chapterId: options?.chapter?.id,
    chapterNum: options?.chapter?.num,
    chapterTitle: options?.chapter?.title,
    summary,
    beforePreview: options?.beforePreview,
    afterPreview: options?.afterPreview,
    operation,
    createdAt: nowIso(),
  };
}

function queuePendingMutation(session: CoCreateSession, mutation: CoCreatePendingMutation): CoCreateSession {
  return {
    ...session,
    pendingMutations: [...session.pendingMutations, mutation].slice(-12),
  };
}

function pushArtifact(session: CoCreateSession, artifact: CoCreateToolArtifact): CoCreateSession {
  return {
    ...session,
    toolArtifacts: [...session.toolArtifacts, artifact].slice(-20),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Verb handlers
// ─────────────────────────────────────────────────────────────────────────────

type HandlerCtx = {
  session: CoCreateSession;
  createdTurn: number;
  autoAccept: boolean;
};

type HandlerOutput = { session: CoCreateSession; result: CoCreateToolResult };

function fail(name: string, message: string): CoCreateToolResult {
  return { name, success: false, error: message, notice: `${name}失敗：${message}` };
}

function handle檢視(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "目標", "位置"], 200);
  if (!path) return { session: ctx.session, result: fail("檢視", "缺少 path。") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("檢視", resolved.reason) };

  const keyword = optionalStringArg(args, ["keyword", "query", "關鍵詞"], 80);
  if (keyword) return runSearch(ctx, resolved, keyword, args);

  switch (resolved.kind) {
    case "chapter-index": return readChapterIndex(ctx, resolved);
    case "chapter":       return readChapter(ctx, resolved);
    case "chapter-body":  return readChapterBody(ctx, resolved);
    case "chapter-title": return readChapterTitle(ctx, resolved, "zh");
    case "chapter-title-en": return readChapterTitle(ctx, resolved, "en");
    case "cast-index":    return readCastIndex(ctx);
    case "cast":          return readCast(ctx, resolved);
    case "relationship":  return readRelationship(ctx);
    case "notebook":      return readNotebook(ctx);
  }
}

function readChapterIndex(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter-index" }>): HandlerOutput {
  void resolved;
  const data = ctx.session.chapters.length === 0
    ? "當前還沒有章節。"
    : ctx.session.chapters.map(formatChapterIndexLine).join("\n");
  const summary = `查看了章節目錄，共 ${ctx.session.chapters.length} 章。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "index", summary, data, ctx.createdTurn, 2)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function readChapter(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter" }>): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("檢視", `第 ${resolved.num} 章不存在。`) };
  const data = formatChapterDoc(resolved.chapter);
  const summary = `查看了第 ${resolved.chapter.num} 章《${resolved.chapter.title}》，約 ${countTextWords(getChapterBody(resolved.chapter))} 字。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "fulltext", summary, data, ctx.createdTurn, 1, resolved.chapter.id)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function readChapterBody(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter-body" }>): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("檢視", `第 ${resolved.num} 章不存在。`) };
  const data = getChapterBody(resolved.chapter) || "(本章還沒有正文)";
  const summary = `查看了第 ${resolved.chapter.num} 章正文。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "fulltext", summary, data, ctx.createdTurn, 1, resolved.chapter.id)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function readChapterTitle(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "chapter-title" | "chapter-title-en" }>, lang: "zh" | "en"): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("檢視", `第 ${resolved.num} 章不存在。`) };
  const data = lang === "zh" ? resolved.chapter.title : resolved.chapter.titleEn;
  const summary = `查看了第 ${resolved.chapter.num} 章${lang === "zh" ? "標題" : "英文標題"}。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "fulltext", summary, data, ctx.createdTurn, 1, resolved.chapter.id)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function readCastIndex(ctx: HandlerCtx): HandlerOutput {
  if (ctx.session.cast.length === 0) {
    return {
      session: pushArtifact(ctx.session, makeArtifact("檢視", "cast", "檢視角色目錄，目前為空。", "當前沒有角色檔案。", ctx.createdTurn, 3)),
      result: { name: "檢視", success: true, data: "當前沒有角色檔案。", notice: "查看了角色目錄，目前為空。" },
    };
  }
  const data = ctx.session.cast.map(formatCastListItem).join("\n\n");
  const summary = `查看了全部角色檔案，共 ${ctx.session.cast.length} 個。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "cast", summary, data, ctx.createdTurn, 3)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function readCast(ctx: HandlerCtx, resolved: Extract<ResolvedPath, { kind: "cast" }>): HandlerOutput {
  if (!resolved.member) return { session: ctx.session, result: fail("檢視", `角色「${resolved.name}」不存在。`) };
  const data = formatCastDoc(resolved.member);
  const summary = `查看了角色檔案「${resolved.member.name}」。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "cast", summary, data, ctx.createdTurn, 3)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function readRelationship(ctx: HandlerCtx): HandlerOutput {
  const data = ctx.session.relationshipDossier?.trim() || "當前還沒有人物關係檔案。";
  const summary = ctx.session.relationshipDossier?.trim() ? "查看了人物關係檔案。" : "檢視人物關係檔案，目前為空。";
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "dossier", summary, data, ctx.createdTurn, 3)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function readNotebook(ctx: HandlerCtx): HandlerOutput {
  const data = ctx.session.writerNotebook?.trim() || "當前作品筆記本為空。";
  const summary = ctx.session.writerNotebook?.trim() ? "查看了作品筆記本。" : "檢視作品筆記本，目前為空。";
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "notebook", summary, data, ctx.createdTurn, 3)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

function makeSnippet(source: string, index: number, keyword: string): string {
  const start = Math.max(0, index - 80);
  const end = Math.min(source.length, index + keyword.length + 120);
  return source.slice(start, end).replace(/\s+/g, " ").trim();
}

function runSearch(ctx: HandlerCtx, resolved: ResolvedPath, keyword: string, args: Record<string, unknown>): HandlerOutput {
  const limit = numericArg(args, "limit", 8, 1, 20);
  const lowerKeyword = keyword.toLocaleLowerCase();
  const hits: string[] = [];

  const pushHits = (label: string, source: string) => {
    let cursor = 0;
    const lowerSource = source.toLocaleLowerCase();
    while (hits.length < limit) {
      const index = lowerSource.indexOf(lowerKeyword, cursor);
      if (index < 0) break;
      hits.push(`${label}：${makeSnippet(source, index, keyword)}`);
      cursor = index + Math.max(keyword.length, 1);
    }
  };

  if (resolved.kind === "chapter-index" || resolved.kind === "chapter" || resolved.kind === "chapter-body") {
    const chapters = resolved.kind === "chapter-index"
      ? ctx.session.chapters
      : resolved.chapter ? [resolved.chapter] : [];
    for (const chapter of chapters) {
      if (hits.length >= limit) break;
      const parts = resolved.kind === "chapter-body"
        ? [getChapterBody(chapter)]
        : [chapter.title, chapter.titleEn, chapter.summary || "", getChapterBody(chapter)];
      pushHits(`第 ${chapter.num} 章《${chapter.title}》`, parts.filter(Boolean).join("\n\n"));
    }
  } else if (resolved.kind === "notebook") {
    pushHits("筆記本", ctx.session.writerNotebook?.trim() || "");
  } else if (resolved.kind === "relationship") {
    pushHits("人物關係", ctx.session.relationshipDossier?.trim() || "");
  } else if (resolved.kind === "cast-index" || resolved.kind === "cast") {
    const members = resolved.kind === "cast-index" ? ctx.session.cast : resolved.member ? [resolved.member] : [];
    for (const member of members) {
      if (hits.length >= limit) break;
      pushHits(`角色「${member.name}」`, formatCastDoc(member, { revealSecret: false }));
    }
  } else {
    return { session: ctx.session, result: fail("檢視", `路徑「${describePath(resolved)}」不支援檢索。`) };
  }

  const data = hits.length > 0 ? hits.join("\n\n") : `沒有檢索到關鍵詞「${keyword}」。`;
  const summary = `在「${describePath(resolved)}」檢索「${keyword}」，命中 ${hits.length} 條。`;
  return {
    session: pushArtifact(ctx.session, makeArtifact("檢視", "search", summary, data, ctx.createdTurn, 3)),
    result: { name: "檢視", success: true, data, notice: summary },
  };
}

// ── 追加 ─────────────────────────────────────────────────────────────────────

function handle追加(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "目標", "位置"], 200);
  if (!path) return { session: ctx.session, result: fail("追加", "缺少 path。") };
  const content = stringArg(args, ["content", "text", "正文", "內容"], 12000);
  if (!content) return { session: ctx.session, result: fail("追加", "缺少 content。") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("追加", resolved.reason) };

  if (resolved.kind === "chapter-body") {
    if (!resolved.chapter) return { session: ctx.session, result: fail("追加", `第 ${resolved.num} 章不存在。`) };
    const current = getChapterBody(resolved.chapter);
    const next = current ? `${current}\n\n${content}` : content;
    return applyChapterContentChange(ctx, resolved.chapter, next, `追加：第 ${resolved.chapter.num} 章新增約 ${countTextWords(content)} 字正文。`, content);
  }
  if (resolved.kind === "notebook") {
    const current = ctx.session.writerNotebook?.trim() || "";
    const next = current ? `${current}\n\n${content}` : content;
    return applyNotebookChange(ctx, next, `追加：作品筆記本新增約 ${countTextWords(content)} 字。`, content);
  }
  if (resolved.kind === "relationship") {
    const current = ctx.session.relationshipDossier?.trim() || "";
    const next = current ? `${current}\n\n${content}` : content;
    return applyDossierChange(ctx, next, `追加：人物關係檔案新增約 ${countTextWords(content)} 字。`, content);
  }
  return { session: ctx.session, result: fail("追加", `「${describePath(resolved)}」不支援追加；只能追加到 章節/<編號>/正文、筆記本 或 人物關係。`) };
}

// ── 編輯 ─────────────────────────────────────────────────────────────────────

function handle編輯(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "目標", "位置"], 200);
  if (!path) return { session: ctx.session, result: fail("編輯", "缺少 path。") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("編輯", resolved.reason) };

  const newValue = stringArg(args, ["new", "newText", "content", "value", "新文", "新內容"], 30000);
  const oldValue = optionalStringArg(args, ["old", "oldText", "findText", "原文"], 6000);
  const explicitTitle = cleanInline(args["title"] ?? args["標題"], 80) || undefined;

  switch (resolved.kind) {
    case "chapter-index":
    case "cast-index":
      return { session: ctx.session, result: fail("編輯", `「${describePath(resolved)}」是目錄，不能直接編輯。`) };
    case "chapter":
      return editChapterDoc(ctx, resolved, oldValue, newValue, explicitTitle);
    case "chapter-body":
      return editChapterBody(ctx, resolved, oldValue, newValue);
    case "chapter-title":
      return editChapterTitle(ctx, resolved, "zh", oldValue, newValue);
    case "chapter-title-en":
      return editChapterTitle(ctx, resolved, "en", oldValue, newValue);
    case "cast":
      return editCast(ctx, resolved, oldValue, newValue);
    case "relationship":
      return editRelationship(ctx, oldValue, newValue);
    case "notebook":
      return editNotebook(ctx, oldValue, newValue);
  }
}

function surgicalReplace(source: string, oldText: string, newText: string): { ok: true; next: string } | { ok: false; reason: string } {
  const found = findUnique(source, oldText);
  if (!found.ok) return { ok: false, reason: `old 在目標中命中 ${found.count} 次，必須唯一命中。` };
  const next = `${source.slice(0, found.index)}${newText}${source.slice(found.index + oldText.length)}`;
  return { ok: true, next };
}

// Models creating a chapter often imitate the doc format that 檢視 returns
// (標題：…/狀態：…/字數：…/--- separator/body), so metadata lines used to land
// inside the chapter body. Split that header off: 標題/英文標題/摘要 are applied
// to their real fields, derived lines (狀態/字數) are dropped.
function parseChapterDocInput(raw: string): { title?: string; titleEn?: string; summary?: string; body: string } {
  const lines = raw.trim().split("\n");
  const meta: Record<string, string> = {};
  const metaRe = /^(標題|英文標題|狀態|字數|摘要)\s*[:：]\s*(.*)$/;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i += 1; continue; }
    const match = metaRe.exec(line);
    if (!match) break;
    meta[match[1]] = match[2].trim();
    i += 1;
  }
  if (Object.keys(meta).length === 0) return { body: raw.trim() };
  while (i < lines.length && (lines[i].trim() === "" || /^-{3,}$/.test(lines[i].trim()))) i += 1;
  const summary = meta["摘要"] && !/^[(（]暫無[)）]$/.test(meta["摘要"]) ? meta["摘要"] : undefined;
  return {
    title: meta["標題"] || undefined,
    titleEn: meta["英文標題"] || undefined,
    summary,
    body: lines.slice(i).join("\n").trim(),
  };
}

function editChapterDoc(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "chapter" }>,
  oldValue: string | undefined,
  newValue: string,
  explicitTitle?: string,
): HandlerOutput {
  if (!resolved.chapter) {
    if (!newValue) return { session: ctx.session, result: fail("編輯", "建立新章節時 new 不能為空。") };
    const num = resolved.num || normalizeChapterNum(String(ctx.session.chapters.length + 1));
    if (findChapterByNum(ctx.session, num)) return { session: ctx.session, result: fail("編輯", `第 ${num} 章已存在。`) };
    const doc = parseChapterDocInput(newValue);
    const content = doc.body;
    if (!content) return { session: ctx.session, result: fail("編輯", "建立新章節時正文不能為空（標題請用 title 引數或 章節/<編號>/標題）。") };
    const chapter: CoCreateChapter = {
      id: createId("chapter"),
      num,
      title: explicitTitle || doc.title || "未命名章節",
      titleEn: doc.titleEn || `CHAPTER ${num}`,
      ...(doc.summary ? { summary: doc.summary } : {}),
      words: countTextWords(content),
      content,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const summary = `新建第 ${num} 章，約 ${chapter.words} 字。`;
    return commitMutation(ctx, "編輯", summary,
      { type: "create_chapter", chapter },
      {
        immediateApply: (session) => ({ ...session, chapters: [...session.chapters, chapter], activeChapterId: session.activeChapterId || chapter.id }),
        previewBefore: "(新章節)",
        previewAfter: makePreview(formatChapterDoc(chapter), 600),
        artifactType: "mutation",
      });
  }

  return { session: ctx.session, result: fail("編輯", "編輯整章請改用 章節/<編號>/正文 或 章節/<編號>/標題；檢視整章請用 檢視。") };
}

function editChapterBody(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "chapter-body" }>,
  oldValue: string | undefined,
  newValue: string,
): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("編輯", `第 ${resolved.num} 章不存在。`) };
  const current = getChapterBody(resolved.chapter);
  let nextContent: string;
  let summary: string;
  let previewBefore = "";
  let previewAfter = "";

  if (oldValue == null || oldValue === "") {
    nextContent = newValue.trim();
    summary = `覆寫：第 ${resolved.chapter.num} 章正文，約 ${countTextWords(nextContent)} 字。`;
    previewBefore = makePreview(current || "(空)");
    previewAfter = makePreview(nextContent);
  } else {
    if (!current) return { session: ctx.session, result: fail("編輯", `第 ${resolved.num} 章還沒有正文，無法精準替換。`) };
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("編輯", replaced.reason) };
    nextContent = replaced.next.trim();
    summary = newValue === ""
      ? `刪除：第 ${resolved.chapter.num} 章一處文本，約 ${countTextWords(oldValue)} 字。`
      : `編輯：第 ${resolved.chapter.num} 章一處文本。`;
    previewBefore = makePreview(oldValue);
    previewAfter = newValue ? makePreview(newValue) : "(刪除)";
  }
  return applyChapterContentChange(ctx, resolved.chapter, nextContent, summary, previewAfter, previewBefore);
}

function applyChapterContentChange(
  ctx: HandlerCtx,
  chapter: CoCreateChapter,
  nextContent: string,
  summary: string,
  preview?: string,
  before?: string,
): HandlerOutput {
  return commitMutation(ctx, ctxToolName(ctx, summary), summary,
    { type: "set_chapter", chapterId: chapter.id, nextContent },
    {
      chapter,
      immediateApply: (session) => {
        const revision = createChapterRevision(chapter, ctxToolName(ctx, summary), summary, { afterContent: nextContent });
        return updateChapterInSession(session, chapter.id, (item) => ({
          ...item,
          content: nextContent,
          words: countTextWords(nextContent),
          updatedAt: nowIso(),
        }), revision);
      },
      previewBefore: before ?? makePreview(getChapterBody(chapter), 600),
      previewAfter: preview ?? makePreview(nextContent, 600),
      artifactType: "mutation",
    });
}

function ctxToolName(ctx: HandlerCtx, summary: string): string {
  void ctx;
  if (summary.startsWith("追加")) return "追加";
  if (summary.startsWith("刪除")) return "刪除";
  return "編輯";
}

function editChapterTitle(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "chapter-title" | "chapter-title-en" }>,
  lang: "zh" | "en",
  oldValue: string | undefined,
  newValue: string,
): HandlerOutput {
  if (!resolved.chapter) return { session: ctx.session, result: fail("編輯", `第 ${resolved.num} 章不存在。`) };
  const current = lang === "zh" ? resolved.chapter.title : resolved.chapter.titleEn;
  let nextValue: string;
  if (oldValue == null || oldValue === "") {
    nextValue = newValue.trim();
  } else {
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("編輯", replaced.reason) };
    nextValue = replaced.next.trim();
  }
  if (!nextValue) return { session: ctx.session, result: fail("編輯", "標題不能為空。") };
  const summary = `編輯：第 ${resolved.chapter.num} 章${lang === "zh" ? "標題" : "英文標題"} 改為「${nextValue}」。`;
  const operation: CoCreatePendingMutationOperation = lang === "zh"
    ? { type: "set_chapter", chapterId: resolved.chapter.id, nextTitle: nextValue }
    : { type: "set_chapter", chapterId: resolved.chapter.id, nextTitleEn: nextValue };
  const chapter = resolved.chapter;
  return commitMutation(ctx, "編輯", summary, operation, {
    chapter,
    immediateApply: (session) => {
      const revision = createChapterRevision(chapter, "編輯", summary, lang === "zh" ? { afterTitle: nextValue } : { afterTitleEn: nextValue });
      return updateChapterInSession(session, chapter.id, (item) => ({
        ...item,
        title: lang === "zh" ? nextValue : item.title,
        titleEn: lang === "en" ? nextValue : item.titleEn,
        updatedAt: nowIso(),
      }), revision);
    },
    previewBefore: current,
    previewAfter: nextValue,
    artifactType: "mutation",
  });
}

function editCast(
  ctx: HandlerCtx,
  resolved: Extract<ResolvedPath, { kind: "cast" }>,
  oldValue: string | undefined,
  newValue: string,
): HandlerOutput {
  // Existing member → update
  if (resolved.member) {
    let nextDoc: string;
    if (oldValue == null || oldValue === "") {
      nextDoc = newValue;
    } else {
      const currentDoc = formatCastDoc(resolved.member, { revealSecret: true });
      const replaced = surgicalReplace(currentDoc, oldValue, newValue);
      if (!replaced.ok) return { session: ctx.session, result: fail("編輯", replaced.reason) };
      nextDoc = replaced.next;
    }
    const nextMember = parseCastDoc(nextDoc, resolved.member);
    if (!nextMember.name) return { session: ctx.session, result: fail("編輯", "更新后角色姓名為空。") };
    if (nextMember.name !== resolved.member.name && ctx.session.cast.some((item) => item.id !== resolved.member!.id && item.name === nextMember.name)) {
      return { session: ctx.session, result: fail("編輯", `已存在同名角色「${nextMember.name}」。`) };
    }
    const summary = `編輯：角色「${resolved.member.name}」檔案。`;
    return commitMutation(ctx, "編輯", summary,
      { type: "set_cast", memberId: resolved.member.id, nextMember },
      {
        immediateApply: (session) => ({
          ...session,
          cast: session.cast.map((item) => (item.id === resolved.member!.id ? nextMember : item)),
        }),
        previewBefore: makePreview(formatCastDoc(resolved.member, { revealSecret: true }), 600),
        previewAfter: makePreview(formatCastDoc(nextMember, { revealSecret: true }), 600),
        artifactType: "mutation",
      });
  }

  // Member doesn't exist → create
  if (!newValue.trim()) return { session: ctx.session, result: fail("編輯", "新建角色檔案時 new 不能為空。") };
  const seed: CoCreateCastMember = {
    id: createId("cocreate_cast"),
    name: resolved.name,
    nameEn: createAutoCastCode(resolved.name),
    role: "未設定身份",
    color: "#d4c5a0",
    major: "—",
    label: "未命名標籤",
    desc: "暫無公開設定。",
    secret: null,
    secretHidden: false,
    tags: [],
  };
  const member = parseCastDoc(newValue, seed);
  if (!member.name) return { session: ctx.session, result: fail("編輯", "角色姓名為空。") };
  if (ctx.session.cast.some((item) => item.name === member.name)) {
    return { session: ctx.session, result: fail("編輯", `已存在同名角色「${member.name}」。`) };
  }
  const summary = `新建：角色檔案「${member.name}」。`;
  return commitMutation(ctx, "編輯", summary,
    { type: "create_cast", member },
    {
      immediateApply: (session) => ({ ...session, cast: [...session.cast, member] }),
      previewBefore: "(新角色)",
      previewAfter: makePreview(formatCastDoc(member, { revealSecret: true }), 600),
      artifactType: "mutation",
    });
}

function editRelationship(ctx: HandlerCtx, oldValue: string | undefined, newValue: string): HandlerOutput {
  const current = ctx.session.relationshipDossier?.trim() || "";
  let next: string;
  if (oldValue == null || oldValue === "") {
    next = newValue.trim();
  } else {
    if (!current) return { session: ctx.session, result: fail("編輯", "人物關係檔案為空。") };
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("編輯", replaced.reason) };
    next = replaced.next.trim();
  }
  const summary = `編輯：人物關係檔案，約 ${countTextWords(next)} 字。`;
  return applyDossierChange(ctx, next, summary, next, current);
}

function editNotebook(ctx: HandlerCtx, oldValue: string | undefined, newValue: string): HandlerOutput {
  const current = ctx.session.writerNotebook?.trim() || "";
  let next: string;
  if (oldValue == null || oldValue === "") {
    next = newValue.trim();
  } else {
    if (!current) return { session: ctx.session, result: fail("編輯", "作品筆記本為空。") };
    const replaced = surgicalReplace(current, oldValue, newValue);
    if (!replaced.ok) return { session: ctx.session, result: fail("編輯", replaced.reason) };
    next = replaced.next.trim();
  }
  const summary = `編輯：作品筆記本，約 ${countTextWords(next)} 字。`;
  return applyNotebookChange(ctx, next, summary, next, current);
}

function applyDossierChange(
  ctx: HandlerCtx,
  next: string,
  summary: string,
  preview?: string,
  before?: string,
): HandlerOutput {
  return commitMutation(ctx, ctxToolName(ctx, summary), summary,
    { type: "set_dossier", content: next },
    {
      immediateApply: (session) => ({ ...session, relationshipDossier: next }),
      previewBefore: before ?? makePreview(ctx.session.relationshipDossier || "(空)"),
      previewAfter: makePreview(preview ?? next),
      artifactType: "dossier",
    });
}

function applyNotebookChange(
  ctx: HandlerCtx,
  next: string,
  summary: string,
  preview?: string,
  before?: string,
): HandlerOutput {
  return commitMutation(ctx, ctxToolName(ctx, summary), summary,
    { type: "set_notebook", content: next },
    {
      immediateApply: (session) => ({ ...session, writerNotebook: next }),
      previewBefore: before ?? makePreview(ctx.session.writerNotebook || "(空)"),
      previewAfter: makePreview(preview ?? next),
      artifactType: "notebook",
    });
}

// ── 刪除 ─────────────────────────────────────────────────────────────────────

function handle刪除(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "目標", "位置"], 200);
  if (!path) return { session: ctx.session, result: fail("刪除", "缺少 path。") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("刪除", resolved.reason) };

  switch (resolved.kind) {
    case "chapter-index":
    case "cast-index":
      return { session: ctx.session, result: fail("刪除", `不能刪除「${describePath(resolved)}」整個目錄。`) };
    case "chapter": {
      if (!resolved.chapter) return { session: ctx.session, result: fail("刪除", `第 ${resolved.num} 章不存在。`) };
      const chapter = resolved.chapter;
      const summary = `刪除：第 ${chapter.num} 章《${chapter.title}》。`;
      return commitMutation(ctx, "刪除", summary,
        { type: "delete_chapter", chapterId: chapter.id },
        {
          chapter,
          immediateApply: (session) => {
            const remaining = reindexCoCreateChapters(session.chapters.filter((item) => item.id !== chapter.id));
            return {
              ...session,
              chapters: remaining,
              revisions: session.revisions.filter((rev) => rev.chapterId !== chapter.id),
              toolArtifacts: session.toolArtifacts.filter((artifact) => artifact.chapterId !== chapter.id),
              activeChapterId: session.activeChapterId === chapter.id
                ? remaining[0]?.id || ""
                : session.activeChapterId,
            };
          },
          previewBefore: makePreview(formatChapterDoc(chapter), 600),
          previewAfter: "(刪除)",
          artifactType: "mutation",
        });
    }
    case "chapter-body":
      if (!resolved.chapter) return { session: ctx.session, result: fail("刪除", `第 ${resolved.num} 章不存在。`) };
      return applyChapterContentChange(ctx, resolved.chapter, "", `清空：第 ${resolved.chapter.num} 章正文。`, "(已清空)");
    case "chapter-title":
    case "chapter-title-en":
      return { session: ctx.session, result: fail("刪除", "標題不能為空，請使用「編輯」改寫標題。") };
    case "cast": {
      if (!resolved.member) return { session: ctx.session, result: fail("刪除", `角色「${resolved.name}」不存在。`) };
      const member = resolved.member;
      const summary = `刪除：角色檔案「${member.name}」。`;
      return commitMutation(ctx, "刪除", summary,
        { type: "delete_cast", memberId: member.id },
        {
          immediateApply: (session) => ({ ...session, cast: session.cast.filter((item) => item.id !== member.id) }),
          previewBefore: makePreview(formatCastDoc(member, { revealSecret: true }), 600),
          previewAfter: "(刪除)",
          artifactType: "mutation",
        });
    }
    case "relationship":
      return applyDossierChange(ctx, "", "清空：人物關係檔案。", "(已清空)");
    case "notebook":
      return applyNotebookChange(ctx, "", "清空：作品筆記本。", "(已清空)");
  }
}

function handle切換(ctx: HandlerCtx, args: Record<string, unknown>): HandlerOutput {
  const path = stringArg(args, ["path", "目標", "位置"], 200);
  if (!path) return { session: ctx.session, result: fail("切換", "缺少 path。") };
  const resolved = resolvePath(ctx.session, path);
  if (resolved.kind === "invalid") return { session: ctx.session, result: fail("切換", resolved.reason) };
  if (resolved.kind !== "chapter"
    && resolved.kind !== "chapter-body"
    && resolved.kind !== "chapter-title"
    && resolved.kind !== "chapter-title-en") {
    return { session: ctx.session, result: fail("切換", `只能切換章節路徑，不能切換到「${describePath(resolved)}」。`) };
  }
  if (!resolved.chapter) {
    return { session: ctx.session, result: fail("切換", `第 ${resolved.num} 章不存在。`) };
  }
  const chapter = resolved.chapter;
  if (ctx.session.activeChapterId === chapter.id) {
    return {
      session: ctx.session,
      result: {
        name: "切換",
        success: true,
        data: `已是當前章節：第 ${chapter.num} 章《${chapter.title}》。`,
        notice: `已是當前章節：第 ${chapter.num} 章。`,
      },
    };
  }
  const nextSession: CoCreateSession = { ...ctx.session, activeChapterId: chapter.id };
  return {
    session: nextSession,
    result: {
      name: "切換",
      success: true,
      data: `當前編輯章節已切換到第 ${chapter.num} 章《${chapter.title}》。`,
      notice: `切換到第 ${chapter.num} 章《${chapter.title}》。`,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// commit pipeline: autoAccept → 立即落地 + revision；否則 → pending 佇列
// ─────────────────────────────────────────────────────────────────────────────

function commitMutation(
  ctx: HandlerCtx,
  toolName: string,
  summary: string,
  operation: CoCreatePendingMutationOperation,
  options: {
    chapter?: CoCreateChapter | null;
    immediateApply: (session: CoCreateSession) => CoCreateSession;
    previewBefore?: string;
    previewAfter?: string;
    artifactType: CoCreateToolArtifactType;
  },
): HandlerOutput {
  if (ctx.autoAccept) {
    const applied = options.immediateApply(ctx.session);
    const artifact = makeArtifact(toolName, options.artifactType, summary, summary, ctx.createdTurn, 4, options.chapter?.id);
    return {
      session: pushArtifact(applied, artifact),
      result: { name: toolName, success: true, data: summary, notice: summary, artifact },
    };
  }

  const mutation = makePendingMutation(toolName, summary, operation, {
    chapter: options.chapter ?? null,
    beforePreview: options.previewBefore,
    afterPreview: options.previewAfter,
  });
  const queued = queuePendingMutation(ctx.session, mutation);
  const artifact = makeArtifact(toolName, options.artifactType, summary, summary, ctx.createdTurn, 4, options.chapter?.id);
  return {
    session: pushArtifact(queued, artifact),
    result: {
      name: toolName,
      success: true,
      data: `${summary} 使用者確認後才會應用。`,
      notice: summary,
      artifact,
      pendingMutation: mutation,
    },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Dispatcher
// ─────────────────────────────────────────────────────────────────────────────

export function executeCoCreateToolCalls(
  session: CoCreateSession,
  toolCalls: CoCreateToolCall[],
  createdTurn: number,
  disabledToolNames: string[] = [],
  options?: { autoAccept?: boolean },
): { session: CoCreateSession; results: CoCreateToolResult[]; resultContent: string; notices: string[] } {
  let working = session;
  const autoAccept = options?.autoAccept ?? session.settings?.autoAccept ?? true;
  const results: CoCreateToolResult[] = [];

  for (const call of toolCalls) {
    const verb = canonicalToolName(call.name);
    if (!VERB_SET.has(verb)) {
      results.push({ name: call.name, success: false, error: `未知動作「${call.name}」，只支援：檢視 / 追加 / 編輯 / 刪除 / 切換。`, notice: `動作執行失敗：${call.name} 不存在。` });
      continue;
    }
    if (!isCoCreateToolEnabled(verb, disabledToolNames)) {
      results.push({ name: verb, success: false, error: "該動作已在設定中關閉。", notice: `動作執行失敗：${verb} 已關閉。` });
      continue;
    }
    const ctx: HandlerCtx = { session: working, createdTurn, autoAccept };
    let output: HandlerOutput;
    switch (verb) {
      case "檢視": case "查看": output = handle檢視(ctx, call.args); break;
      case "追加": output = handle追加(ctx, call.args); break;
      case "編輯": case "编辑": output = handle編輯(ctx, call.args); break;
      case "刪除": case "删除": output = handle刪除(ctx, call.args); break;
      case "切換": case "切换": output = handle切換(ctx, call.args); break;
      default:
        output = { session: working, result: fail(verb, "未實現的動作。") };
    }
    working = output.session;
    results.push(output.result);
  }

  const resultContent = [
    "<cocreate_action_results>",
    ...results.map((result) => [
      `<action_result name="${result.name}" success="${result.success ? "true" : "false"}">`,
      result.success ? result.data || result.notice : result.error || result.notice,
      "</action_result>",
    ].join("\n")),
    "</cocreate_action_results>",
    "繼續。判斷下一步：",
    "- 如果還需要再調一個動作（來完成使用者原本的請求），只能再寫一句極簡過渡（≤30 字，如「我去看一下原文」），然後直接呼叫；也可以不寫過渡直接呼叫。",
    "- 如果不再需要動作，再寫完整的使用者回應（正文創作 / 討論反饋）。",
    "禁止：在中間輪（仍要呼叫動作時）寫長段解釋、複述剛才做過什麼、彙報已完成、列計劃。",
    "禁止：複述本次的 XML 標籤或動作結果原文。",
    autoAccept
      ? "禁止：再次輸出和這一輪完全相同的動作指令，除非還需要補查或確實是不同引數。"
      : "當前為「每個確認」模式：寫動作不會立即生效，需要在最終輪提醒使用者確認或取消。",
  ].join("\n");

  return {
    session: working,
    results,
    resultContent: cleanText(resultContent, MAX_TOOL_RESULT_LENGTH * 2),
    notices: results.map((result) => result.notice),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Pending mutation apply / discard
// ─────────────────────────────────────────────────────────────────────────────

function removePendingMutation(session: CoCreateSession, mutationId: string): CoCreateSession {
  return {
    ...session,
    pendingMutations: session.pendingMutations.filter((mutation) => mutation.id !== mutationId),
  };
}

export function discardCoCreatePendingMutation(session: CoCreateSession, mutationId: string): CoCreateSession {
  return removePendingMutation(session, mutationId);
}

export function applyCoCreatePendingMutation(
  session: CoCreateSession,
  mutationId: string,
): { session: CoCreateSession; success: boolean; notice: string; error?: string } {
  const mutation = session.pendingMutations.find((item) => item.id === mutationId);
  if (!mutation) return { session, success: false, notice: "待確認修改不存在。", error: "待確認修改不存在。" };

  const baseSession = removePendingMutation(session, mutationId);
  const op = mutation.operation;

  if (op.type === "create_chapter") {
    if (baseSession.chapters.some((item) => item.id === op.chapter.id || normalizeChapterNum(item.num) === normalizeChapterNum(op.chapter.num))) {
      return { session: baseSession, success: false, notice: `新建失敗：第 ${op.chapter.num} 章已存在。`, error: "目標章節已存在。" };
    }
    return {
      session: { ...baseSession, chapters: [...baseSession.chapters, op.chapter], activeChapterId: baseSession.activeChapterId || op.chapter.id },
      success: true,
      notice: `已新建第 ${op.chapter.num} 章。`,
    };
  }
  if (op.type === "delete_chapter") {
    const chapter = baseSession.chapters.find((item) => item.id === op.chapterId);
    if (!chapter) return { session: baseSession, success: false, notice: "刪除失敗：目標章節不存在。", error: "目標章節不存在。" };
    const remaining = reindexCoCreateChapters(baseSession.chapters.filter((item) => item.id !== chapter.id));
    return {
      session: {
        ...baseSession,
        chapters: remaining,
        revisions: baseSession.revisions.filter((rev) => rev.chapterId !== chapter.id),
        toolArtifacts: baseSession.toolArtifacts.filter((artifact) => artifact.chapterId !== chapter.id),
        activeChapterId: baseSession.activeChapterId === chapter.id
          ? remaining[0]?.id || ""
          : baseSession.activeChapterId,
      },
      success: true,
      notice: `已刪除第 ${chapter.num} 章。`,
    };
  }
  if (op.type === "set_chapter") {
    const chapter = baseSession.chapters.find((item) => item.id === op.chapterId);
    if (!chapter) return { session: baseSession, success: false, notice: "應用失敗：目標章節不存在。", error: "目標章節不存在。" };
    const nextTitle = op.nextTitle ?? chapter.title;
    const nextTitleEn = op.nextTitleEn ?? chapter.titleEn;
    const nextContent = op.nextContent ?? chapter.content;
    const revision = createChapterRevision(chapter, "編輯", mutation.summary, {
      afterTitle: op.nextTitle,
      afterTitleEn: op.nextTitleEn,
      afterContent: op.nextContent,
    });
    return {
      session: updateChapterInSession(baseSession, chapter.id, (item) => ({
        ...item,
        title: nextTitle,
        titleEn: nextTitleEn,
        content: nextContent,
        words: nextContent == null ? item.words : countTextWords(nextContent),
        updatedAt: nowIso(),
      }), revision),
      success: true,
      notice: mutation.summary,
    };
  }
  if (op.type === "create_cast") {
    if (baseSession.cast.some((item) => item.name === op.member.name)) {
      return { session: baseSession, success: false, notice: `新建失敗：已存在角色「${op.member.name}」。`, error: "同名角色已存在。" };
    }
    return {
      session: { ...baseSession, cast: [...baseSession.cast, op.member] },
      success: true,
      notice: `已新建角色檔案：${op.member.name}。`,
    };
  }
  if (op.type === "delete_cast") {
    const member = baseSession.cast.find((item) => item.id === op.memberId);
    if (!member) return { session: baseSession, success: false, notice: "刪除失敗：目標角色不存在。", error: "目標角色不存在。" };
    return {
      session: { ...baseSession, cast: baseSession.cast.filter((item) => item.id !== member.id) },
      success: true,
      notice: `已刪除角色檔案：${member.name}。`,
    };
  }
  if (op.type === "set_cast") {
    const member = baseSession.cast.find((item) => item.id === op.memberId);
    if (!member) return { session: baseSession, success: false, notice: "應用失敗：目標角色不存在。", error: "目標角色不存在。" };
    if (op.nextMember.name !== member.name && baseSession.cast.some((item) => item.id !== member.id && item.name === op.nextMember.name)) {
      return { session: baseSession, success: false, notice: `應用失敗：已存在同名角色「${op.nextMember.name}」。`, error: "同名角色已存在。" };
    }
    return {
      session: { ...baseSession, cast: baseSession.cast.map((item) => (item.id === member.id ? op.nextMember : item)) },
      success: true,
      notice: `已更新角色檔案：${op.nextMember.name}。`,
    };
  }
  if (op.type === "set_dossier") {
    return { session: { ...baseSession, relationshipDossier: op.content }, success: true, notice: "人物關係檔案已更新。" };
  }
  if (op.type === "set_notebook") {
    return { session: { ...baseSession, writerNotebook: op.content }, success: true, notice: "作品筆記本已更新。" };
  }

  return { session: baseSession, success: false, notice: "未知的待確認操作型別。", error: "未知的待確認操作型別。" };
}

// ─────────────────────────────────────────────────────────────────────────────
// Rollback (chapter only)
// ─────────────────────────────────────────────────────────────────────────────

export function rollbackCoCreateRevision(
  session: CoCreateSession,
  revisionId: string,
): { session: CoCreateSession; success: boolean; notice: string; error?: string } {
  const revision = session.revisions.find((item) => item.id === revisionId);
  if (!revision) return { session, success: false, notice: "修訂記錄不存在。", error: "修訂記錄不存在。" };
  const chapter = session.chapters.find((item) => item.id === revision.chapterId);
  if (!chapter) return { session, success: false, notice: "目標章節不存在，無法回滾。", error: "目標章節不存在。" };

  const nextSession = updateChapterInSession({
    ...session,
    revisions: session.revisions.filter((item) => item.id !== revisionId),
  }, chapter.id, (item) => ({
    ...item,
    title: revision.beforeTitle || item.title,
    titleEn: revision.beforeTitleEn || item.titleEn,
    content: revision.beforeContent ?? item.content,
    words: revision.beforeContent == null ? item.words : countTextWords(revision.beforeContent),
    updatedAt: nowIso(),
  }));
  return { session: nextSession, success: true, notice: `已回滾：${revision.summary}` };
}

// ─────────────────────────────────────────────────────────────────────────────
// Parser (JSON-only inline syntax)
// ─────────────────────────────────────────────────────────────────────────────

export function parseCoCreateToolCalls(text: string): { cleanText: string; toolCalls: CoCreateToolCall[] } {
  const flow = parseCoCreateToolFlow(text);
  return { cleanText: flow.cleanText, toolCalls: flow.toolCalls };
}

export function parseCoCreateToolFlow(text: string): {
  cleanText: string;
  toolCalls: CoCreateToolCall[];
  segments: CoCreateToolFlowSegment[];
} {
  const toolCalls: CoCreateToolCall[] = [];
  const segments: CoCreateToolFlowSegment[] = [];
  let cursor = 0;
  let lastIndex = 0;

  while (cursor < text.length) {
    const startToken = findActionToken(text, cursor);
    if (!startToken) break;

    const before = text.slice(lastIndex, startToken.start).replace(/\n{3,}/g, "\n\n").trim();
    if (before) segments.push({ type: "text", content: before });

    const block = text.slice(startToken.start, startToken.end);
    const call = parseInlineActionBlock(block);
    if (call) {
      toolCalls.push(call);
      segments.push({ type: "tools", toolCalls: [call] });
    } else {
      segments.push({ type: "text", content: block });
    }
    lastIndex = startToken.end;
    cursor = startToken.end;
  }
  const after = text.slice(lastIndex).replace(/\n{3,}/g, "\n\n").trim();
  if (after) segments.push({ type: "text", content: after });

  const cleanText = segments
    .filter((segment): segment is Extract<CoCreateToolFlowSegment, { type: "text" }> => segment.type === "text")
    .map((segment) => segment.content)
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { cleanText, toolCalls, segments };
}

function findActionToken(text: string, from: number): { start: number; end: number } | null {
  const pattern = /\[[^\[\]]{0,40}?(?:執行動作|工具呼叫)\s*[:：]/g;
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return null;
  const start = match.index;
  // Walk forward to find the matching `]` that closes this block, respecting JSON braces/strings.
  let inString = false;
  let escaped = false;
  let bracketDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") { inString = true; continue; }
    if (ch === "{") braceDepth += 1;
    else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === "(" || ch === "（") parenDepth += 1;
    else if (ch === ")" || ch === "）") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") {
      bracketDepth -= 1;
      if (bracketDepth === 0 && braceDepth === 0 && parenDepth === 0) {
        return { start, end: i + 1 };
      }
    }
  }
  return null;
}

function parseInlineActionBlock(block: string): CoCreateToolCall | null {
  if (!block.startsWith("[") || !block.endsWith("]")) return null;
  const inner = block.slice(1, -1).trim();
  const actionIdx = Math.max(inner.indexOf("執行動作"), inner.indexOf("工具呼叫"));
  if (actionIdx < 0) return null;
  const actor = inner.slice(0, actionIdx).trim().replace(/^["'“”]+|["'“”]+$/g, "") || undefined;
  const afterAction = inner.slice(actionIdx).replace(/^(?:執行動作|工具呼叫)\s*[:：]\s*/, "").trim();
  const parsed = splitNameAndPayload(afterAction);
  if (!parsed.name) return null;
  return {
    name: parsed.name,
    args: parseArgsJson(parsed.payload),
    actor,
  };
}

function splitNameAndPayload(text: string): { name: string; payload: string } {
  const stops = ["(", "（", "{"]
    .map((marker) => text.indexOf(marker))
    .filter((index) => index >= 0);
  const stopIndex = stops.length > 0 ? Math.min(...stops) : -1;
  if (stopIndex >= 0) {
    return { name: text.slice(0, stopIndex).trim().replace(/[:：]\s*$/, ""), payload: text.slice(stopIndex).trim() };
  }
  return { name: text.trim(), payload: "" };
}

function parseArgsJson(payload: string): Record<string, unknown> {
  // Try the payload AS-IS first. Novel content legitimately contains Chinese
  // curly quotes (dialogue) inside string values — that is valid JSON. The old
  // code globally replaced “” with " before parsing, which corrupted those
  // values into unescaped quotes, failed strict parsing, and fell into the
  // loose parser whose catch-path kept \n as literal text in the chapter.
  // Quote replacement is now only a fallback for the case the model actually
  // used curly quotes as JSON delimiters.
  const rawJson = extractJsonObject(payload);
  const replacedJson = extractJsonObject(payload.replace(/[“”]/g, "\"").replace(/[‘’]/g, "'"));
  const candidates: string[] = [];
  for (const candidate of [rawJson, replacedJson, replacedJson.replace(/'/g, "\"")]) {
    if (candidate && !candidates.includes(candidate)) candidates.push(candidate);
  }
  if (candidates.length === 0) return {};
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // try next
    }
  }
  const loose = parseLooseArgs(rawJson || replacedJson);
  if (Object.keys(loose).length > 0) return loose;
  return parseLooseArgs(replacedJson);
}

function extractJsonObject(value: string): string {
  const start = value.indexOf("{");
  if (start < 0) return "";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const char = value[index];
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (char === "\\") { escaped = true; continue; }
      if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") { inString = true; continue; }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return value.slice(start, index + 1);
    }
  }
  return value.slice(start);
}

function parseLooseArgs(value: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const pattern = /"([^"\\]+)"\s*:\s*"([\s\S]*?)"(?=\s*,\s*"[^"\\]+"\s*:|\s*}\s*$)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    try { result[match[1]] = JSON.parse(`"${match[2].replace(/\r?\n/g, "\\n")}"`); }
    catch {
      // Manual unescape so \n etc. never end up as literal text in chapters
      // (JSON.parse rejects values that contain unescaped inner quotes).
      result[match[1]] = match[2].replace(/\\(n|r|t|"|\\)/g, (_, ch: string) =>
        ch === "n" ? "\n" : ch === "r" ? "\r" : ch === "t" ? "\t" : ch);
    }
  }
  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Prompt formatter
// ─────────────────────────────────────────────────────────────────────────────

export function formatCoCreateToolsForPrompt(
  disabledToolNames: string[] = [],
  options?: { autoAccept?: boolean; variant?: "write" | "read" },
): string {
  const variant = options?.variant ?? "write";
  const enabledVerbs = new Set(getEnabledCoCreateTools(disabledToolNames).map((tool) => tool.name));
  // Read variant only ever exposes the 檢視 verb.
  const allowedForVariant = variant === "read"
    ? new Set(["檢視"])
    : new Set(["檢視", "追加", "編輯", "刪除", "切換"]);
  const activeVerbs = new Set([...enabledVerbs].filter((verb) => allowedForVariant.has(verb)));

  if (activeVerbs.size === 0) {
    return [
      "<cocreate_actions>",
      "共創動作當前已全部關閉。",
      "不要輸出動作指令；請只基於已有上下文自然回覆使用者。",
      "</cocreate_actions>",
    ].join("\n");
  }

  const lines: string[] = [];
  lines.push("<cocreate_actions>");
  lines.push("你和{{user}}共創一本小說。小說被組織成一個專案目錄：");
  lines.push("");
  lines.push("  章節                       目錄");
  lines.push("  章節/<編號>                整章只讀檢視（標題 + 狀態 + 字數 + 摘要 + 正文）");
  if (variant === "write") {
    lines.push("  章節/<編號>/正文           純正文文本");
    lines.push("  章節/<編號>/標題           中文標題");
    lines.push("  章節/<編號>/英文標題       英文標題");
  }
  lines.push("  角色                       目錄");
  lines.push("  角色/<姓名>                單個角色檔案");
  lines.push("  人物關係                   單文件");
  lines.push("  筆記本                     單文件");
  lines.push("");
  lines.push("動作語法統一為：[執行動作:動詞({JSON物件})]");
  lines.push("");
  lines.push("【輪次結構 — 重要】");
  lines.push("一次使用者請求可能需要多輪 LLM 呼叫。每一輪你的輸出 = 0~1 句意圖過渡 + 0~N 個動作。");
  lines.push("- 中間輪（你這一輪還要呼叫動作）：只允許極簡意圖過渡（≤30 字，例如「我去看一下原文」），或者不寫過渡直接呼叫。**禁止解釋、複述、彙報已完成、列計劃**——這些是把每一輪都當最終回覆的常見錯誤。");
  lines.push("- 最終輪（你不再呼叫任何動作）：才寫完整的使用者回應（正文創作 / 討論反饋 / 詢問細節）。");
  lines.push("- 動作結果由系統返回給你，不展示給使用者；拿到結果後判斷「繼續動作」還是「寫最終回應」，不要先彙報再下一步。");
  lines.push("");

  if (variant === "write") {
    const mode = options?.autoAccept === false ? "每個確認" : "自動接受";
    const modeNote = options?.autoAccept === false
      ? "當前為「每個確認」模式：所有寫動作（追加 / 編輯 / 刪除）不會立刻生效，會進入待確認佇列，需要提醒使用者在 UI 上確認或取消。"
      : "當前為「自動接受」模式：所有寫動作（追加 / 編輯 / 刪除）立即生效，可由使用者回滾（僅章節相關變更）。";
    lines.push(`當前確認模式：${mode}。`);
    lines.push(modeNote);
    lines.push("");
  }

  if (activeVerbs.has("檢視")) {
    lines.push("—— 檢視 ——");
    lines.push("- {\"path\":\"章節\"}                                      列出章節目錄");
    lines.push("- {\"path\":\"章節/03\"}                                   讀取第 03 章");
    lines.push("- {\"path\":\"角色\"} / {\"path\":\"角色/角色A\"}             列出角色 / 單個檔案");
    lines.push("- {\"path\":\"人物關係\"} / {\"path\":\"筆記本\"}            讀取單文件");
    lines.push("- {\"path\":\"章節\",\"keyword\":\"懷錶\",\"limit\":8}        在範圍內檢索關鍵詞");
    lines.push("");
  }
  if (activeVerbs.has("追加")) {
    lines.push("—— 追加 ——");
    lines.push("- {\"path\":\"章節/03/正文\",\"content\":\"新增段落...\"}");
    lines.push("- {\"path\":\"筆記本\",\"content\":\"## 伏筆\\n...\"}");
    lines.push("- {\"path\":\"人物關係\",\"content\":\"...\"}");
    lines.push("");
  }
  if (activeVerbs.has("編輯")) {
    lines.push("—— 編輯 ——");
    lines.push("- 精準替換：{\"path\":\"章節/03/正文\",\"old\":\"唯一原文\",\"new\":\"新文本\"}（old 在 path 中必須唯一命中）");
    lines.push("- 整體覆寫：{\"path\":\"章節/03/正文\",\"new\":\"新的完整正文\"}（不傳 old）");
    lines.push("- 改標題：  {\"path\":\"章節/03/標題\",\"new\":\"雨夜歸人\"}");
    lines.push("- 新建章節：{\"path\":\"章節/04\",\"title\":\"章節標題\",\"new\":\"第四章正文...\"}（path 不存在即建立；title 可選，new 裡只寫正文，不要寫 標題/狀態/字數 這類元資訊行）");
    lines.push("- 改/建角色：{\"path\":\"角色/角色A\",\"new\":\"身份：配角\\n位置/背景：某個具體地點\\n人物標籤：一個可識別的人物標籤\\n公開設定：某個可公開的背景資訊...\\n暗線設定：（寫暗線）\\n暗線隱藏：是\"}");
    lines.push("- 整理關係：{\"path\":\"人物關係\",\"new\":\"...\"}");
    lines.push("- 改筆記：  {\"path\":\"筆記本\",\"old\":\"原段\",\"new\":\"新段\"}");
    lines.push("");
  }
  if (activeVerbs.has("刪除")) {
    lines.push("—— 刪除（謹慎使用）——");
    lines.push("- {\"path\":\"章節/03\"}         刪除整章。破壞性強，請明確使用者同意後再執行。");
    lines.push("- {\"path\":\"角色/角色A\"}       刪除角色檔案。");
    lines.push("- {\"path\":\"章節/03/正文\"}     清空章節正文。");
    lines.push("- {\"path\":\"人物關係\"} / {\"path\":\"筆記本\"}   清空單文件。");
    lines.push("");
  }
  if (activeVerbs.has("切換")) {
    lines.push("—— 切換 ——");
    lines.push("- {\"path\":\"章節/03\"}         把第 03 章設為當前編輯章節。");
    lines.push("- 只接受章節路徑；切換不修改任何正文，立即生效。");
    lines.push("");
  }

  lines.push("通用規則：");
  if (variant === "write") {
    lines.push("- 不確定文本位置時，先用「檢視」拿到內容再編輯。");
    lines.push("- 編輯時 old 必須能在 path 中唯一命中；不唯一會失敗。");
    lines.push("- 新建/更新角色檔案：desc 只寫公開設定；未揭示的寫到 secret，secretHidden 設為 是。");
    lines.push("- 筆記本只在確實影響後續創作時維護，不要每輪都更新。");
  } else {
    lines.push("- 「檢視」用於補查討論中需要參考的章節/角色/關係/筆記本內容；只查需要的部分，避免每輪都查。");
    lines.push("- 關鍵詞檢索支援在「章節」「角色」「筆記本」「人物關係」內做模糊匹配。");
  }
  lines.push("- 動作標籤只用於系統執行，不要向用戶解釋標籤格式。");
  lines.push("</cocreate_actions>");
  return lines.join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Artifact lifecycle
// ─────────────────────────────────────────────────────────────────────────────

export function pruneCoCreateToolArtifacts(session: CoCreateSession, currentTurn: number): CoCreateSession {
  return {
    ...session,
    toolTurn: currentTurn,
    toolArtifacts: session.toolArtifacts
      .filter((artifact) => artifact.createdTurn + artifact.expiresAfterTurns >= currentTurn)
      .map((artifact) => artifact.createdTurn < currentTurn ? { ...artifact, rawResult: undefined } : artifact),
  };
}

export function finalizeCoCreateToolArtifacts(session: CoCreateSession): CoCreateSession {
  return {
    ...session,
    toolArtifacts: session.toolArtifacts.map((artifact) => ({ ...artifact, rawResult: undefined })),
  };
}
