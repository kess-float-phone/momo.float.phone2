import { loadCharacters } from "./character-storage";
import { isAutoApiPaused } from "./auto-api-pause";
import { loadNoteWallTimerSettings } from "./notewall-local";
import { nextPaint } from "./next-paint";
import type { Character } from "./character-types";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { loadBindingConfig, loadApiConfigs, loadPresets, loadWorldBooks, loadRegexes, resolveBinding, resolveUserIdentity } from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { loadMemoryConfig } from "./memory-storage";
import { memoriesFor } from "./memory-access";
import { recallForPreview, type RecallMemories } from "./prompt-preview-recall";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { parseNoteWallActionContent, parseNoteWallReplyContent, type ParsedNoteWallAction, type ParsedNoteWallReply } from "./notewall-utils";
import type { NoteWallComment, NoteWallNote } from "./notewall-types";

type ResolvedNoteWallGeneration = {
  character: Character;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  messages: LLMMessage[];
  userName: string;
};

export type NoteWallReplyCandidate = {
  note: NoteWallNote;
  comments: NoteWallComment[];
};

function formatNoteWallTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || "未知時間";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function clipNoteWallText(value: string, maxLength: number): string {
  const normalized = value.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized;
}

type NoteWallContextOptions = {
  characterId?: string;
};

function formatNoteWallNoteAuthor(note: NoteWallNote, options: NoteWallContextOptions = {}): string {
  // Author matching uses authorId, so a pen name (custom authorName, not anonymous)
  // is still recognized as the character's own — otherwise it reads its own
  // pen-named note as a stranger's.
  const isOwn = !!options.characterId && note.authorId === options.characterId;
  if (note.isAnonymous) return isOwn ? "匿名（你自己匿名釋出）" : "匿名";
  return isOwn ? `${note.authorName}（你自己釋出）` : note.authorName;
}

function formatNoteWallCommentAuthor(comment: NoteWallComment, options: NoteWallContextOptions = {}): string {
  const isOwn = !!options.characterId && comment.authorId === options.characterId;
  if (comment.isAnonymous) return isOwn ? "匿名（你自己匿名回覆）" : "匿名";
  return isOwn ? `${comment.authorName}（你自己回覆）` : comment.authorName;
}

function formatNoteWallContext(notes: NoteWallNote[], options: NoteWallContextOptions = {}): string {
  const active = notes
    .filter(note => !note.deletedAt)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 30);
  if (active.length === 0) return "暫無便籤";

  return active.map((note, index) => [
    `#${index + 1}`,
    `noteId: ${note.id}`,
    `authorName: ${formatNoteWallNoteAuthor(note, options)}`,
    `createdAt: ${formatNoteWallTime(note.createdAt)}`,
    `title: ${clipNoteWallText(note.summary, 120)}`,
    `body: ${clipNoteWallText(note.body || note.summary, 360)}`,
  ].join("\n")).join("\n\n");
}

function formatNoteWallReplyContext(candidates: NoteWallReplyCandidate[], options: NoteWallContextOptions = {}): string {
  if (candidates.length === 0) return "暫無候選便籤";

  return candidates.map((candidate, index) => {
    const note = candidate.note;
    const visibleComments = candidate.comments
      .filter(comment => !comment.deletedAt)
      .slice(-8);
    const lines = [
      `#${index + 1}`,
      `noteId: ${note.id}`,
      `authorName: ${formatNoteWallNoteAuthor(note, options)}`,
      `createdAt: ${formatNoteWallTime(note.createdAt)}`,
      `title: ${clipNoteWallText(note.summary, 120)}`,
      `body: ${clipNoteWallText(note.body || note.summary, 420)}`,
    ];
    if (visibleComments.length > 0) {
      lines.push("comments:");
      for (const comment of visibleComments) {
        lines.push(`- ${formatNoteWallCommentAuthor(comment, options)} (${formatNoteWallTime(comment.createdAt)}): ${clipNoteWallText(comment.body, 160)}`);
      }
    }
    return lines.join("\n");
  }).join("\n\n");
}

/** 這次要回的便籤和留言裡，她自己寫的 */
const herNoteWords = (candidates: readonly NoteWallReplyCandidate[]): string[] => {
  const characterIds = new Set(loadCharacters().map(character => character.id));
  return candidates.flatMap(({ note, comments }) => [...(note.authorType === "user" ? [note.summary, note.body] : []), ...comments.filter(comment => !characterIds.has(comment.authorId) && !comment.deletedAt).slice(-8).map(comment => comment.body)].filter((text): text is string => Boolean(text)));
};

async function resolveNoteWallGeneration(
  characterId: string,
  appTags: string[],
  noteWallContext = "",
  hers: readonly string[] = [],
  /** 提示詞檢視用不連線的那份 */ recall?: RecallMemories,
): Promise<ResolvedNoteWallGeneration> {
  await nextPaint(); // 先讓「生成中」畫出來
  const character = loadCharacters().find(entry => entry.id === characterId);
  if (!character) throw new ChatEngineError("找不到要生成便籤的角色。");

  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, character.id, "diary");
  if (!slot.apiConfigId) {
    throw new ChatEngineError(`未給「日記」綁定 ${character.name} 的 API 設定。`);
  }

  const apiConfig = loadApiConfigs().find(entry => entry.id === slot.apiConfigId);
  if (!apiConfig) throw new ChatEngineError(`找不到 ${character.name} 的 API 設定。`);

  const presets = loadPresets();
  let preset = slot.presetId ? presets.find(entry => entry.id === slot.presetId) ?? null : null;
  if (!preset) preset = presets.find(entry => entry.builtIn) ?? null;

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (slot.worldBookIds || [])
    .map(id => allWorldBooks.find(entry => entry.id === id))
    .filter(Boolean) as WorldBookConfig[];

  const allRegexes = loadRegexes();
  const regexes = (slot.regexIds || [])
    .map(id => allRegexes.find(entry => entry.id === id))
    .filter(Boolean) as RegexConfig[];

  const userIdentity = resolveUserIdentity(character.id, "diary");
  const userName = userIdentity?.name ?? "使用者";
  const memConfig = loadMemoryConfig();
  const prepared = prepareShortTermContext(character.id, "diary", { history: [] });

  // 貼在牆上別人看得到：私下親密的不帶
  const [memories, coreMemories] = await Promise.all([
    memoriesFor(true, recall).recall(character.id, prepared.wbActivationContext, memConfig, { events: prepared.recallEvents }).catch(() => []),
    memoriesFor(true).core(character.id, memConfig).catch(() => []),
  ]);

  const messages = assemblePromptPayload({
    character,
    history: [],
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "diary",
    appTags,
    longTermMemories: formatLongTermMemories(memories),
    coreMemories: formatCoreMemories(coreMemories),
    worldBookActivationContext: prepared.wbActivationContext,
    recentBlocks: prepared.recentBlocks,
    unifiedRecentItems: prepared.unifiedRecentItems,
    noteWallContext,
    hers,
  });
  return { character, apiConfig, preset, regexes, messages, userName };
}

/** 定時那一趟中途被暫停或關掉：還沒送的不送，送了的回來也不貼。她自己按的不看這個 */
export const noteWallTimerStopped = (trigger: "manual" | "timer"): boolean =>
  trigger === "timer" && (isAutoApiPaused() || !loadNoteWallTimerSettings().enabled);

export async function generateNoteWallCharacterNote(
  characterId: string,
  notes: NoteWallNote[],
  trigger: "manual" | "timer" = "manual",
): Promise<ParsedNoteWallAction | null> {
  const resolved = await resolveNoteWallGeneration(
    characterId,
    ["diary", "notewall"],
    formatNoteWallContext(notes, { characterId }),
  );

  if (noteWallTimerStopped(trigger)) return null;
  const raw = await sendLLMRequest(
    resolved.apiConfig,
    resolved.preset,
    resolved.messages,
    resolved.regexes,
    { characterName: `便籤牆:${resolved.character.name}`, userName: resolved.userName },
    { appId: "diary", appTags: ["diary", "notewall"] },
  );

  return noteWallTimerStopped(trigger) ? null : parseNoteWallActionContent(raw);
}

export async function generateNoteWallCharacterReplies(
  characterId: string,
  candidates: NoteWallReplyCandidate[],
  trigger: "manual" | "timer" = "manual",
): Promise<ParsedNoteWallReply[]> {
  if (candidates.length === 0) return [];
  const resolved = await resolveNoteWallGeneration(
    characterId,
    ["diary", "notewall_reply"],
    formatNoteWallReplyContext(candidates, { characterId }),
    herNoteWords(candidates),
  );

  if (noteWallTimerStopped(trigger)) return [];
  const raw = await sendLLMRequest(
    resolved.apiConfig,
    resolved.preset,
    resolved.messages,
    resolved.regexes,
    { characterName: `便籤牆:${resolved.character.name}`, userName: resolved.userName },
    { appId: "diary", appTags: ["diary", "notewall_reply"] },
  );

  return noteWallTimerStopped(trigger) ? [] : parseNoteWallReplyContent(raw, candidates.map(candidate => candidate.note.id));
}

export async function previewNoteWallPromptPayload(
  characterId: string,
  mode: "note" | "reply",
  notes: NoteWallNote[],
  candidates: NoteWallReplyCandidate[] = [],
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const resolved = await resolveNoteWallGeneration(
    characterId,
    mode === "reply" ? ["diary", "notewall_reply"] : ["diary", "notewall"],
    mode === "reply" ? formatNoteWallReplyContext(candidates, { characterId }) : formatNoteWallContext(notes, { characterId }),
    mode === "reply" ? herNoteWords(candidates) : [],
    recallForPreview,
  );
  return {
    messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, resolved.messages),
    characterName: `便籤牆:${resolved.character.name}`,
    model: resolved.apiConfig.defaultModel,
    presetName: resolved.preset?.name ?? "內建預設",
  };
}
