// lib/group-chat-engine.ts
// Group chat engine: single API call for all characters.

import { isExamRunning } from "./memory-exam/active";
import { withPlainTaiwan } from "./tone-rule";
import { announceTools, toolCrashNotice, toolNotices } from "./tool-notice";
import { lastRealMessage, withMediaDeletedNote } from "./chat-line-notes";
import { compareTime } from "./time-order";
import { clipText } from "./clip-text";
import { buildGroupExtrasPrompt, extraSpeaker, groupExtrasOf, onlyExtraWords, withExtras } from "./group-extras";
import { summarizedMark } from "./short-term-assembler";
import { missingSummaryRequest, privateSummaries, privateSummaryLine } from "./round-summary";
import { foldDroppedTurns, keptWords } from "./story-continuity";
import { resolveContextRangeMode } from "./context-range";
import { storyTurnNotes } from "./story-continuity";
import { mergeTurnProse } from "./house-prose";
import { GROUP_CALL_LINES, GROUP_TURN_LINES } from "./private-talk";
import { tidyWording } from "./prompt-wording";
import { tidyChatMessages, tidyOfflineMessages } from "./prompt-once";
import { buildOfflineTurnReminder, noteOfflineFocus, offlineFocusTurn, OFFLINE_LENGTH_MARKER, hasOfflineWriting, resolveSessionOfflineStyle } from "./chat-offline-bridge";
import { ChatSession, ChatMessage, loadChatMessages, loadChatAppSettings, createResponseBatchId, createResponseRoundId, createToolExecutionId, existingChatMessageIds, loadChatSessions, getLatestCharacterStateValues, isSessionStreamingEnabled, resolveVisionImagePromptLimit } from "./chat-storage";
import { extractTextToolDirectiveText } from "./text-tool-protocol";
import type { ApiConfig, PresetConfig, RegexConfig } from "./settings-types";
import { loadCharacters } from "./character-storage";
import { withChatTone } from "./tone-rule";
import { buildGroupCharLanguageLine } from "./char-language";
import { buildScreenEffectPromptHint } from "./chat-screen-effects";
import { runChatPluginTransform } from "./chat-plugin-hooks";
import { buildChatPluginPromptFragments } from "./chat-plugin-storage";
import {
    sendLLMRequest,
    sendLLMStreamRequest,
    closeCutOffline,
    keepPartialOffline,
    keepPartialReply,
    sendLLMToolRequest,
    sendLLMToolStreamRequest,
    ChatEngineError,
    buildMusicLocalMacro,
    buildMusicCloudMacro,
    buildChatBilingualInstruction,
    buildOfflineBilingualInstruction,
    previewMessagesForApi,
    applyVisionImagePromptLimit,
    resolveCompressedImageDataUrl,
    prepareVisionHistory,
    buildNativeChatTools,
    formatNativeChatToolResult,
    formatNativeLoaderToolResult,
    isNativeSingleTool,
    nativeToolSourceKey,
    normalizeNativeExpandedToolSourceIds,
    persistNativeExpandedToolSourceIds,
    publishDebugPromptSnapshot,
    touchNativeExpandedToolSource,
    appendEmptyGenerateGuardMessage,
    applyCustomPromptProfileToPreset,
    stripOnlineThinkingTag,
    stripPresetTexts,
    type ChatCompletionCallbacks,
    type NativeChatToolBundle,
} from "./chat-engine";
import { videoFrameLimit } from "./video-clip";
import type { CustomAppPromptProfile } from "./custom-app-types";
import { isNeteaseConfigured } from "./music-service";
import { buildGroupMemberSchedule, SCENE_NOW, sceneCurrentSchedule } from "./group-schedule";
import { capGroupRecall } from "./group-memory-cap";
import { onlineBeforeGroup } from "./online-before";
import { describeScheduleNow } from "./schedule-now";
import { TOGETHER_CHAT_NOTE, TOGETHER_TITLE, withRecentTogether } from "./schedule-together";
import { settleCancelledPlans } from "./cancelled-plans";
import { lookupLine } from "./asked-lookup";
import { callEndLines } from "./call-drops";
import { neutralCallEnd } from "./call-marker";
import { callLines, dropCallFormats } from "./char-calls";
import { voiceOnlyWhenAsked } from "./voice-sometimes";
import { sharpLine, sharpStreak } from "./sharp-turns";
import { CORRECTION_TITLE, correctionLines, hitsIn } from "./her-corrections";
import { toGroupVisibleItem } from "./schedule-relations";
import { scheduleTimeZoneOf } from "./char-routine";
import {
    resolveBinding,
    loadBindingConfig,
    loadApiConfigs,
    loadPresets,
    loadWorldBooks,
    loadRegexes,
    resolveUserIdentity,
    resolveAuxiliaryApiConfig,
} from "./settings-storage";
import {
    assembleGroupPromptPayload,
    formatRichMediaForHistory,
    type LLMMessage,
    type GroupMemberData,
} from "./llm-prompt-assembler";
import {
    getStatusRegionConfig,
    resolveStatusRegionSection,
    resolveStatusRegionExampleLine,
    resolveStatusRegionComposition,
    resolveStatusRegionFullExample,
} from "./chat-status-region";
import { loadMemoryConfig, incrementEventCounter } from "./memory-storage";
import { isShortTermSourceAllowed } from "./memory-types";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { forSharedScene } from "./memory-private-scale";
import { recallForPreview } from "./prompt-preview-recall";
import { simpleLLMCall } from "./api-helpers";
import { checkTopicSummary } from "./memory-spot-check";
import { formatGroupTopics, isGroupTopicRunning, loadGroupTopics, missedTopics, pickTopicBoxes, runGroupTopicBatch, type TopicLine } from "./group-topic-boxes";
import { noteTalk, recordMemoryUsage } from "./memory-usage-log";
import { shareTopicsToMembers } from "./group-topic-share-runner";
import { formatFailureLine } from "./usage-log";
import { GROUP_MEMORY_USE_NOTE, formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { applyGroupRetractions } from "./retracted-messages";
import { maybeRunSummarization } from "./memory-summarizer";
import { prepareShortTermContext, prepareGroupShortTermContext } from "./short-term-assembler";
import { nextPaint } from "./next-paint";
import { buildPaceRule } from "./pace-mark";
import { foldOldToolResults } from "./old-tool-results";
import { buildToneRule } from "./voice-tone";
import { buildVoiceBookNote } from "./voice-books";
import { resolveVoiceConfig } from "./tts-service";
import { simulatesTyping } from "./typing-speed";
import { needsAnswer, openerHints, PACE_OWN_LIMITS, paceHints } from "./chat-rhythm";
import { GROUP_TURN_HEAD, pickGroupHints, type GroupHint } from "./group-talk";
import { buildReplyCountRule, replyCountOf } from "./reply-count";
import { slimBilingualRule, slimChatPrompt } from "./prompt-slim";
import { parseActionTags, dispatchActions } from "./action-parser";
import { getCustomStickerExample, loadCustomStickers } from "./custom-sticker-storage";
import { groupStickerRule, listStickerNames } from "./sticker-rule";
import { formatCustomAppChatDirectivesForPrompt } from "./custom-app-chat-directives";
import { findEnabledToolForSchema, getEnabledTools } from "./tool-storage";
import { formatToolsForPrompt, formatGroupToolsForPrompt, formatToolSchema } from "./tool-prompt";
import { parseToolCalls, parseToolFetches, executeToolCalls, formatToolResults, type ToolCall } from "./tool-executor";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { isHiddenBlockName } from "./hidden-blocks";
import { buildGroupRosterMacro, isGroupMuted } from "./group-admin";
import type { LlmCut } from "./llm-cut";
import { knownGroupNames, parseOfflineResponse, extractThinkingTag, type ParsedOfflineResponse } from "./chat-offline-storage";
import { buildProviderRequest, nativeToolProtocolForConfig, toLlmRequestMessages, type LlmRequestMessage, type LlmToolCall } from "./llm-provider-adapter";
import type { DebugPromptSnapshot } from "./debug-store";
import { throwIfAborted } from "./abort-utils";
import { buildCharacterTimeContext, buildGroupTimeContext, getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { buildLifePromptLine, otherTopics, otherTopicsLine } from "./char-life";
import { buildGroupNowBlock, buildMemberDriveLine, loadGroupNowMembers } from "./group-now";
import { buildCareLines, offlineNowLine } from "./chat-alive";
import { CALL_TURN_LINES, CHAT_TURN_LINES } from "./writing-habits";
import { todayLines } from "./date-anchors";
import { bothSides, GROUP_REST_SILENCE, isStateTalk, repeatedStateLines, repeatedStates, restedForAll, sameForAll, staleStateLines, staleStates, overusedTopics, peekRestedTopics, tiredWordLine, tiredWords, restedBlock, restedTopicLines, updateRestedTopics } from "./rested-topics";
import { quietFor } from "./rested-text";
import { coolingLines, coolingPlans, promisedPlans } from "./plan-cooldown";
import { buildGroupContinuationPrompt, isGroupContinuation } from "./group-continue";
import { loadRealWorldSettings } from "./real-world/types";
import { buildAiSelfGroupBlock, buildRealWorldGroupBlock, isAiSelfCharacter } from "./real-world/prompt";
import { buildRelationshipGroupBlock, meetsOffline } from "./real-world/relationship";
import { GROUP_SHARED_PAST_RULE, buildMemberFactsSection, buildMemberPrivateSection } from "./group-private-gap";
import { getPromptTimestampOptionsForTimeContext, resolvePromptTimeAware } from "./prompt-time";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";

function stripGroupFinancialActionsForMetadataRepair(text: string): string {
    return stripStateAndInnerForPrompt(text)
        .replace(/\[[^\]\n]+(?:領取|领取)了[^\]\n]+的(?:紅包|红包)\]/g, "")
        .replace(/\[[^\]\n]+退回了[^\]\n]+的(?:紅包|红包)\]/g, "")
        .replace(/\[[^\]\n]+(?:接受|領取|领取)了[^\]\n]+的(?:轉賬|轉帳|转账)\]/g, "")
        .replace(/\[[^\]\n]+(?:拒收|退回)了[^\]\n]+的(?:轉賬|轉帳|转账)\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/**
 * Annotate chat history messages with sender name prefixes for group context.
 * Transforms message content so each message is prefixed with "[SenderName]: ".
 */
export function annotateGroupHistory(
    messages: ChatMessage[],
    participantIds: string[],
    userName: string,
): ChatMessage[] {
    const chars = loadCharacters();
    const charMap = new Map(chars.map(c => [c.id, c.name]));
    if (messages.some(msg => extraSpeaker(msg))) for (const item of groupExtrasOf(loadChatSessions().find(s => s.id === messages[0].sessionId))) charMap.set(item.id, item.name);

    return messages.map(msg => {
        if (msg.role === "system") return msg;

        let senderName: string;
        if (msg.role === "user") {
            senderName = userName;
        } else {
            // assistant message — 以角色現在的名字為準：改過名的角色，舊訊息存的還是舊名字，
            // 模型照著舊名字發言會對不上成員而整段被丟掉；找不到角色（NPC 等）才用存的名字
            senderName = charMap.get(msg.senderCharacterId || "") || msg.senderName || "未知";
        }

        // For rich-media messages, resolve content from mediaType/mediaData
        // charName = the "other party": for user msgs use recipient or "群聊", for AI msgs use the character's own name
        let content = neutralCallEnd(msg, msg.content);
        if (msg.mediaType) {
            const charName = msg.role === "user"
                ? (msg.mediaData?.recipientName || "群聊")
                : senderName;
            content = withMediaDeletedNote(msg, formatRichMediaForHistory(msg, userName, charName, true));
        }

        return {
            ...msg,
            content: `[${senderName}]: ${content}`,
        };
    });
}

/** 行首【…】：裡常見的小標題，是上一位自己寫的，不是換人 */
const LINE_LABEL = /^(?:重點|注意|公告|通知|提醒|備註|附註|補充|結論|總結|標題|主題|時間|日期|地點|場景|旁白|今日|今天|明天|昨天|本週|第.{1,4})|(?:菜單|清單|名單|規則|行程|活動|步驟|公約|預告|問題|答案|選項|心情|進度|結果|計畫|推薦)$|\d/;
/** 看起來像人名：姓開頭的兩三個字、小名、稱呼、英文名 */
const NAME_LIKE = /^(?:[林陳李張王吳劉蔡楊許鄭謝郭洪曾廖賴周徐蘇葉莊呂何羅潘簡朱鍾彭詹胡施沈余趙盧梁顏柯孫魏翁戴范宋鄧杜傅侯曹薛丁卓馬董唐蔣姚歐姜江陸顧韓秦霍祁夏程黃][\u4e00-\u9fff]{1,2}|[小老][\u4e00-\u9fff]|阿[\u4e00-\u9fff]{1,2}|[\u4e00-\u9fff]{1,3}(?:先生|小姐|太太|老師|醫生|學長|學姐|學弟|學妹|哥|姐|叔|姨|伯|媽|爸|爺|奶奶|老闆|店員|經理|隊長|同學)|(?:路人|店員|老闆|服務生|司機|陌生人|旁人|眾人)[\u4e00-\u9fff]?|[A-Z][a-z]+(?: [A-Z][a-z]+)?)$/;
/** 開頭剛好是姓，其實是一般的詞 */
const COMMON_WORD = /^(?:周[末一二三四五六日天年邊圍期報記]|夏[天季日令威]|謝[謝禮]|許[可願]|曾經|洪水|簡[介單報訊易稱短]|葉[子菜]|何[時地處]|羅[盤列]|胡[椒蘿]|施[工作]|余額|張[貼數]|陳[列述年皮]|李子|林[地間]|王[牌道]|黃[金豆瓜昏酒色牛魚油]|江[邊湖]|韓[式國劇文系]|唐[詩裝人]|宋詞|程[式度序]|馬[上鈴路桶卡]|顏[色值文]|楊[桃梅]|陸[續地]|秦朝|顧[慮客]|孫子|莊園|杜絕|歐[式洲元姆]|蘇[打州格]|董事|小[吃菜費計組結記抄叮提知事時技撇祕秘訣物遊測問劇說技食寶典]|老[規樣地話闆]|阿[嬤公]?(?:菜|麵)|Tips?$|Note$|Menu$|Todo$|Today$|Tomorrow$|Dinner$|Lunch$|Breakfast$|Summary$|Update$|Rule$|Rules$|Step|Day|Plan$|Time$|Date$|Place$)/;
/** 真的有這個角色（不一定在這個群裡） */
const isKnownCharacter = (name: string): boolean => loadCharacters().some(item => item.name === name);
/** 沒見過的標頭分不出來時當成小標題留著：黏在上一位的話裡還看得到，丟掉就整行不見 */
function isOtherSpeaker(line: string, name: string): boolean {
    if (isKnownCharacter(name)) return true;
    if (LINE_LABEL.test(name)) return false;
    return /^\s*[［【]/.test(line) && NAME_LIKE.test(name) && !COMMON_WORD.test(name);
}

/**
 * Parse the LLM output in [角色名]: format into per-character results.
 * Falls back: if no known name prefix found, assigns entire output to the first member.
 */
export function parseGroupChatResponse(
    text: string,
    nameToId: Map<string, string>,
    userName?: string,
): { characterId: string; characterName: string; responseText: string }[] {
    const names = [...nameToId.keys()];
    // 模型替使用者寫的台詞：不管冒號全形半形、有沒有括號，都不算上一位角色說的
    const herNames = ["使用者", userName?.trim()].filter((name): name is string => Boolean(name) && !nameToId.has(name!));
    // 通用切分：任何 [名字]: 行都開啟新段落——包括被踢成員、冒用的使用者名稱或
    // 幻覺名字。未知名字的段落隨後被 nameToId 校驗整段丟棄，防止其內容以
    // 字面文本粘進上一個合法角色的氣泡（或經兜底邏輯錯掛到第一個成員頭上）。
    const pattern = /^\[([^\]\n]{1,32})\]:\s*/;
    // 全形冒號、全形括號的 [名字]： 只認群裡真有的名字，免得把一般文字當成換人
    const loosePattern = /^\s*[\[［【]\s*([^\]］】\n]{1,32}?)\s*[\]］】]\s*[:：]\s*/;

    const segments: { name: string; lines: string[] }[] = [];
    let currentName: string | null = null;

    // 寫到一半停在下一位的名字上（「[沈」）：那不是上一位說的話，拿掉
    const lines = text.trimEnd().split("\n");
    const tail = lines[lines.length - 1].match(/^\s*[\[［【]\s*([^\]］】\n]{0,32})[\]］】]?$/);
    if (tail && lines.length > 1 && names.some(name => name.startsWith(tail[1].trim()))) lines.pop();

    for (const line of lines) {
        let match = line.match(pattern);
        if (match && isHiddenBlockName(match[1])) match = null; // [內心]: 不是角色，整段丟掉會連台詞一起不見
        if (!match) {
            const loose = line.match(loosePattern);
            // 前面已經有人在說話時，全形標頭寫了別人（離群的、編出來的）：跟半形一樣算換人，不黏到上一位
            if (loose && (nameToId.has(loose[1]) || herNames.includes(loose[1])
                // 第一行還沒有人說過話：確定是別的角色才算，用猜的會丟掉整段回覆
                || (!isHiddenBlockName(loose[1]) && (currentName ? isOtherSpeaker(line, loose[1]) : isKnownCharacter(loose[1]))))) match = loose;
        }
        // 少了括號的「名字：」：行首剛好對到群裡唯一一位才算換人
        if (!match) {
            const bare = [...names, ...herNames].filter(name => line.startsWith(name) && /^\s*[:：]/.test(line.slice(name.length)));
            if (bare.length === 1) match = line.match(new RegExp(`^(${bare[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\s*[:：]\\s*`));
        }
        if (match) {
            const name = match[1].trim();
            const rest = line.slice(match[0].length);
            currentName = name;
            segments.push({ name, lines: [rest] });
        } else if (currentName && segments.length > 0) {
            segments[segments.length - 1].lines.push(line);
        }
    }

    if (segments.length === 0) {
        // Fallback: no [Name]: prefix found — assign to first member
        const firstName = names[0];
        if (!firstName || !text.trim()) return [];
        const charId = nameToId.get(firstName)!;
        return [{ characterId: charId, characterName: firstName, responseText: text.trim() }];
    }

    const rawResults: { characterId: string; characterName: string; responseText: string }[] = [];
    for (const seg of segments) {
        const content = seg.lines.join("\n").trim();
        if (!content) continue;
        const charId = nameToId.get(seg.name);
        if (!charId) continue;
        rawResults.push({ characterId: charId, characterName: seg.name, responseText: content });
    }

    // Preserve original segment order, but repair a common format slip:
    // [Name]: [state][inner] followed by another [Name]: actual message.
    // The first block may include a handled financial action like [A領取了B的紅包].
    // Without this, the metadata block becomes a separate silent heart row.
    const results: { characterId: string; characterName: string; responseText: string }[] = [];
    for (let i = 0; i < rawResults.length; i += 1) {
        const current = rawResults[i];
        const next = rawResults[i + 1];
        // 同一次回覆裡緊鄰、同一位說的一字不差：只留一則
        if (next && next.characterId === current.characterId && next.responseText === current.responseText) continue;
        if (
            next &&
            current.characterId === next.characterId &&
            stripGroupFinancialActionsForMetadataRepair(current.responseText) === ""
        ) {
            rawResults[i + 1] = {
                ...next,
                responseText: `${current.responseText}\n${next.responseText}`.trim(),
            };
            continue;
        }
        results.push(current);
    }

    return results;
}

function stripToolTags(text: string): string {
    return text
        .replace(/\[[^\]]*?(?:獲取指令|獲取工具)[:：][^\]]*\]/g, "")
        .replace(/\[[^\]]*?(?:執行動作|工具呼叫)[:：][^\]]*?[（(][\s\S]*?[)）]\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function resolveGroupToolActor(
    actor: string | undefined,
    nameToId: Map<string, string>,
): { actorName: string; characterId: string } | { actorName: string; error: string } {
    const actorName = actor?.trim() || "";
    if (!actorName) {
        return { actorName, error: "群聊動作必須標註執行角色，請使用當前群成員名。" };
    }
    const characterId = nameToId.get(actorName);
    if (!characterId) {
        return { actorName, error: `群聊成員「${actorName}」不存在，請從當前群成員中選擇。` };
    }
    return { actorName, characterId };
}

function attachGroupToolActor<T extends Awaited<ReturnType<typeof executeToolCalls>>[number]>(
    result: T,
    actor: { actorName: string; characterId: string },
): T {
    return {
        ...result,
        actorName: actor.actorName,
        actorCharacterId: actor.characterId,
    };
}

export function buildEditableGroupRoundText(
    results: { characterName: string; responseText: string }[],
): string {
    return results
        .map((result) => {
            const { cleanText } = parseActionTags(result.responseText);
            const cleaned = stripToolTags(cleanText).trim();
            return cleaned ? `[${result.characterName}]: ${cleaned}` : "";
        })
        .filter(Boolean)
        .join("\n\n");
}

function scheduleGroupMemorySummarization(
    participantIds: string[],
    chars: ReturnType<typeof loadCharacters>,
    history: ChatMessage[],
    replyCount: number,
): void {
    const lastMessage = lastRealMessage(history);
    const userEventCount = lastMessage?.role === "user" ? 1 : 0;
    const totalNewEvents = userEventCount + replyCount;
    if (totalNewEvents <= 0) return;

    const uniqueParticipantIds = [...new Set(participantIds)];
    for (const characterId of uniqueParticipantIds) {
        const character = chars.find(c => c.id === characterId);
        if (!character) continue;

        for (let i = 0; i < totalNewEvents; i++) {
            incrementEventCounter(characterId);
        }

        maybeRunSummarization(characterId, character.name)
            .catch(err => console.warn("[GroupChat] Memory counter/summarization failed:", err));
    }
}

/** 群聊訊息轉成話題盒整理用的行（「[名字]: 內容」）；系統、工具、撤回的不算。 */
export function groupTopicLines(messages: ChatMessage[], participantIds: string[], userName: string, after?: string): TopicLine[] {
    // 只處理水位之後的訊息（同一刻的也留，那一刻哪幾則整理過由話題盒自己記），不必每次把整段歷史都標上名字
    const usable = messages.filter(msg => (!after || compareTime(msg.createdAt, after) >= 0) && (msg.role === "user" || msg.role === "assistant") && !msg.isRetracted
        && msg.mediaType !== "tool_call" && msg.mediaType !== "tool_result" && msg.mediaType !== "tool_notice"
        && msg.mediaType !== "system_instruction")
        // 內心和狀態只有本人知道，不是大家聊過的
        .map(msg => msg.role === "assistant" && msg.content ? { ...msg, content: stripStateAndInnerForPrompt(msg.content) } : msg)
        .filter(msg => msg.content?.trim() || msg.mediaType);
    return annotateGroupHistory(usable, participantIds, userName)
        .map(msg => { const who = extraSpeaker(msg); return who ? { ...msg, content: msg.content.replace(/^\[[^\]]*\]/, `[${who}]`) } : msg; })
        .map(msg => ({ id: msg.id, at: msg.createdAt, text: clipText(msg.content.replace(/\s+/g, " ").trim(), 300) }))
        .filter(line => line.text);
}

/** 群聊公共話題盒：整個群一次（不分成員），用記憶總結 API，背景跑、失敗不影響聊天。 */
export async function runGroupTopicBoxes(session: ChatSession, userName?: string, options?: { manual?: boolean }): Promise<{ added: number; error?: string; running?: boolean; changed?: boolean }> {
    if (isGroupTopicRunning(session.id)) return { added: 0, running: true };
    if (!options?.manual && isExamRunning()) return { added: 0 };
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) return { added: 0, error: "未配置記憶總結 API" };
    userName ??= resolveUserIdentity(undefined, "group_chat")?.name ?? "使用者";
    // 自動整理只往後；手動可能要回頭補更早的，才讀全部
    const after = options?.manual ? undefined : loadGroupTopics(session.id).through;
    const lines = groupTopicLines(loadChatMessages(session.id), session.participantIds || [], userName, after);
    const result = await runGroupTopicBatch(session.id, session.groupName || "群聊", lines,
        prompt => simpleLLMCall(apiConfig, [{ role: "user", content: withPlainTaiwan(prompt) }], { temperature: 0.3, label: `群聊話題·${session.groupName || "群聊"}` }),
        {
            ...options,
            check: (summary, batch) => checkTopicSummary(summary, session.id, batch.map(line => line.id), userName!),
            alive: ids => loadChatSessions().some(item => item.id === session.id) && existingChatMessageIds(ids).size === new Set(ids).size,
            // 請求途中有原文被收回或改掉：這份摘要不能用
            unchanged: batch => {
                const now = new Map(groupTopicLines(loadChatMessages(session.id), session.participantIds || [], userName, after).map(line => [line.id, line.text]));
                return batch.every(line => now.get(line.id) === line.text);
            },
        });
    // 新話題也收進每位成員自己的記憶（重複的不收）；記憶來源關掉群聊或關掉自動整理時不收；失敗不影響
    const memConfig = loadMemoryConfig();
    // 上次正在整理記憶、沒收到的成員，這次補給他
    const missed = missedTopics(session.id, session.participantIds || []).filter(box => !result.boxes?.some(item => item.id === box.id));
    if ((result.boxes?.length || missed.length) && memConfig.autoSummarizeEnabled && isShortTermSourceAllowed(memConfig.shortTermAllowedSources, "group_chat")) {
        try {
            // 成員以現在的群為準（整理期間可能有人退群）；群已經不在就不發給任何人，不退回舊名單
            const current = loadChatSessions().find(item => item.id === session.id);
            if (current) await shareTopicsToMembers({ id: session.id, name: current.groupName || session.groupName || "群聊" }, current.participantIds || [], result.boxes ?? [], missed);
        } catch (err) {
            console.warn("[GroupChat] Topic share skipped:", err);
        }
    }
    return result;
}

function safeRealWorldGroupBlock(members: Array<{ id: string; name: string }>, userName: string, offline: boolean): string {
    try {
        return buildRealWorldGroupBlock(members, userName, { offline });
    } catch {
        return "";
    }
}

/**
 * Shared prompt builder for group chat — used by both generate and preview.
 */
const extrasTalk = (tags: readonly string[], profile?: unknown): boolean => tags.includes("group_chat") && tags.includes("text") && !tags.includes("offline") && !profile;

export type GroupChatPromptBuildOptions = {
    /** 提示詞檢視：不連線、不記「想起過」、不改行程和不想提的事 */
    preview?: boolean;
    appTags?: string[];
    excludeOfflineSessionId?: string;
    disableTools?: boolean;
    /** 收到之後會一則一則出現的線上群聊才帶：請成員標每則快慢（pace-mark.ts）、照設定的則數（reply-count.ts） */
    paceMarks?: boolean;
    /** 重試時她寫了哪裡不對：只用這一次（rewrite-note.ts） */
    rewriteNote?: string;
    promptProfile?: CustomAppPromptProfile | null;
    /** 這次的回覆撥不出電話（劇情裡的懸浮小手機），別叫他們撥 */
    noCalls?: boolean;
    apiConfigId?: string;
    /** 自訂 App 多人生成：世界書照這個 App 的綁定找（跟單人同一套），不看群聊的 */
    worldBookAppId?: string;
    extraWorldBookIds?: string[];
    worldBookActivationContext?: string;
    activateAllWorldBooks?: boolean;
};

async function buildGroupChatPromptMessages(
    session: ChatSession,
    history: ChatMessage[],
    options?: GroupChatPromptBuildOptions,
): Promise<{ llmMessages: LLMMessage[]; config: ApiConfig; preset: PresetConfig | null; regexes: RegexConfig[]; nameToId: Map<string, string>; memberNames: string[]; enabledTools: import("./tool-storage").EnabledTool[]; userName: string; appTags: string[] }> {
    await nextPaint(); // 先讓「輸入中」畫出來
    const chars = loadCharacters();
    const charMap = new Map(chars.map(c => [c.id, c]));
    const participantIds = session.participantIds || [];

    const bindings = loadBindingConfig();
    const activeSlot = resolveBinding(bindings, undefined, "group_chat");

    const apiConfigs = loadApiConfigs();
    const boundConfigId = options?.apiConfigId || activeSlot.apiConfigId;
    if (!boundConfigId) throw new ChatEngineError(NO_API_MESSAGE);
    const config = apiConfigs.find(c => c.id === boundConfigId);
    if (!config) throw new ChatEngineError(BOUND_API_GONE_MESSAGE);

    const presets = loadPresets();
    let preset = activeSlot.presetId ? presets.find(p => p.id === activeSlot.presetId) || null : null;
    if (!preset) preset = presets.find(p => p.builtIn) ?? null;
    const promptProfile = options?.promptProfile ?? undefined;
    if (preset && promptProfile) {
        preset = applyCustomPromptProfileToPreset(preset, promptProfile);
    }

    const allRegexes = loadRegexes();
    const regexes = promptProfile?.enableRegexes === false
        ? []
        : (activeSlot.regexIds || []).map(id => allRegexes.find(r => r.id === id)).filter(Boolean) as typeof allRegexes;

    const userIdentity = resolveUserIdentity(undefined, "group_chat");
    const userName = userIdentity?.name ?? "使用者";
    const baseAppTags = options?.appTags ?? ["group_chat", "text"];
    // 圍觀群：追加 spectator tag 啟用圍觀語境條目（tags 子集過濾，老條目不受影響）。
    // 只在宿主群聊鏈路追加——自定義 APP 的純 appTags 生成（generateGroupRawCompletion）不摻宿主場景 tag。
    const activeAppTags = session.isSpectator && baseAppTags.includes("group_chat") && !baseAppTags.includes("spectator")
        ? [...baseAppTags, "spectator"]
        : baseAppTags;
    const isOfflineMode = activeAppTags.includes("offline");

    const memConfig = loadMemoryConfig();
    const allWorldBooks = loadWorldBooks();

    const now = new Date();
    const memberTimeContexts: Record<string, ReturnType<typeof buildCharacterTimeContext>> = {};
    /** 她最新這句在更正、取消：要一起守的規則 */
    const corrections = new Set<string>();
    const memberDataPromises = participantIds.map(async (charId): Promise<GroupMemberData | null> => {
        const character = charMap.get(charId);
        if (!character) return null;
        // 本體模式（現實世界設定）：他是 AI 本人，不帶自己的時區與日程。
        const aiSelf = isAiSelfCharacter(charId);
        const memberTimeContext = buildCharacterTimeContext(aiSelf ? undefined : character.timeZone, now);
        memberTimeContexts[charId] = memberTimeContext;
        // 目標與心情基調一行接在自己的行程後面（只在自己的成員區塊，別人看不到）
        const driveLine = [buildMemberDriveLine(charId, now.getTime()), buildLifePromptLine(charId, "group", now.getTime())].filter(Boolean).join("\n");
        if (!options?.preview) settleCancelledPlans(charId);
        const memberTimeZone = scheduleTimeZoneOf(charId);
        // 群聊一次帶好幾個人：每位只帶此刻、今天剩下的、明天的重點，約好的不管哪天都留
        const scheduleSummary = [aiSelf ? "" : withRecentTogether(charId, buildGroupMemberSchedule(charId, now, { scene: isOfflineMode }), now, { group: { userName } }), driveLine].filter(Boolean).join("\n\n");
        // 這句進全群共用的段落：跟使用者約的事只寫「有私人安排」，完整的在上面他自己的區塊
        const scheduled = aiSelf ? "" : describeScheduleNow(charId, now, memberTimeZone, item => toGroupVisibleItem(item, charId, userName), "state");
        const currentSchedule = isOfflineMode ? sceneCurrentSchedule(charId, now, scheduled, history.some(msg => msg.role === "assistant" && !msg.isRetracted)) : scheduled;
        const charSlot = resolveBinding(bindings, charId, "group_chat");
        const worldBookSlot = options?.worldBookAppId ? resolveBinding(bindings, charId, options.worldBookAppId) : charSlot;
        const worldBookIds = [...new Set([...(worldBookSlot.worldBookIds || []), ...(options?.extraWorldBookIds ?? [])])];
        const worldBooks = promptProfile?.enableWorldBooks === false
            ? []
            : worldBookIds.map(id => allWorldBooks.find(w => w.id === id)).filter(Boolean) as typeof allWorldBooks;
        const { wbActivationContext } = prepareShortTermContext(charId, "group_chat", {
            // 這裡只拿世界書觸發用的時間軸尾端：私聊不必整段格式化
            activationOnly: true,
            userName,
            excludeGroupSessionId: isOfflineMode ? undefined : session.id,
            excludeOfflineSessionId: options?.excludeOfflineSessionId,
            promptTimestampOptions: getPromptTimestampOptionsForTimeContext(memberTimeContext),
        });
        let coreMemories = "", longTermMemories = "";
        try {
            if (!options?.preview) noteTalk(session.id, charId, { history, speaker: charId });
            const [coreResults, results] = await Promise.all([
                retrieveCoreMemoriesForPrompt(charId, memConfig).then(forSharedScene),
                (options?.preview ? recallForPreview : retrieveMemoriesForPrompt)(charId, wbActivationContext, memConfig, {
                    // 圍觀群沒有她的話：照群裡最近說的內容各自去查
                    ...(session.isSpectator && history.length > 0 && !history.some(message => message.role === "user")
                        ? { events: history.slice(-10).map(message => String(message.content ?? "")) }
                        : { history, answeringNow: true }),
                    participantNames: [userName, ...participantIds.map(id => charMap.get(id)?.name)],
                }).then(forSharedScene),
            ]);
            coreMemories = formatCoreMemories(coreResults);
            // 每位帶最相關的幾條；過敏、約定、她說過不要提的一定留
            const sent = capGroupRecall(results, memConfig, [character.name, userName]);
            longTermMemories = formatLongTermMemories(sent, { talked: false });
            if (!session.isSpectator && !promptProfile) for (const line of correctionLines(history, charId, hitsIn(charId, [...results, ...coreResults]))) corrections.add(line);
            if (!options?.preview) recordMemoryUsage(session.id, charId, sent, coreResults, undefined, { history, speaker: charId });
        } catch { /* ignore */ }
        return {
            character,
            worldBooks,
            scheduleSummary,
            currentSchedule,
            coreMemories,
            longTermMemories,
            currentStateValues: getLatestCharacterStateValues(charId),
        };
    });

    const memberResults = await Promise.all(memberDataPromises);
    const members = memberResults.filter(Boolean) as GroupMemberData[];
    if (members.length === 0) throw new ChatEngineError("群組裡沒有可以回覆的成員。");

    const nameToId = new Map<string, string>();
    const memberNames: string[] = [];
    for (const m of members) { nameToId.set(m.character.name, m.character.id); memberNames.push(m.character.name); }
    const groupTimeContext = buildGroupTimeContext(
        members.map(m => ({ name: m.character.name, timeZone: m.character.timeZone })),
        now,
    );
    const groupPromptTimestampOptions = getPromptTimestampOptionsForTimeContext(groupTimeContext);

    const enabledTools = options?.disableTools ? [] : getEnabledTools("group_chat");
    const usesNativeActions = Boolean(nativeToolProtocolForConfig(config) && enabledTools.length > 0);
    const annotatedHistory = applyGroupRetractions(annotateGroupHistory(history, participantIds, userName),
        message => message.role === "user" ? userName : charMap.get(message.senderCharacterId || "")?.name || message.senderName || "");
    const {
        truncatedHistory: fittingHistory,
        unifiedRecentItems: fittingItems,
        memberPrivate,
    } = prepareGroupShortTermContext(participantIds, annotatedHistory, {
        userName,
        excludeGroupSessionId: isOfflineMode ? undefined : session.id,
        currentGroupSessionId: session.id,
        excludeOfflineSessionId: options?.excludeOfflineSessionId,
        includeNativeToolHistory: usesNativeActions,
        promptTimestampOptions: groupPromptTimestampOptions,
        // 旁觀群：使用者不在群裡，成員不帶自己和使用者的私聊區段
        includeMemberPrivate: !session.isSpectator,
    });
    // 群聊線下：超過短期範圍、整段送不到的那幾輪換成它們自己的摘要（跟私聊線下同一套）
    const offlineTag = preset?.story_summary_tag?.trim() || "summary";
    const summarizedAt = isOfflineMode ? summarizedMark(participantIds) : null;
    const covered = (msg: ChatMessage) => Boolean(summarizedAt && compareTime(msg.createdAt, summarizedAt) <= 0);
    let knownNames: string[] | undefined;
    const folded = isOfflineMode && resolveContextRangeMode(loadMemoryConfig()) !== "manual" ? foldDroppedTurns({
        history: annotatedHistory,
        kept: fittingHistory,
        items: fittingItems,
        budget: loadMemoryConfig().shortTermTokenBudget,
        summaryOf: msg => msg.role !== "assistant" || covered(msg) ? undefined
            : [parseOfflineResponse(msg.content, offlineTag).summary, ...privateSummaries(msg.content, offlineTag, knownNames ??= knownGroupNames(session)).filter(item => item.to.length).map(item => privateSummaryLine(item, item.text))].filter(Boolean).join(" "),
        quoteOf: msg => covered(msg) ? undefined : keptWords({ role: msg.role, content: msg.content.replace(/^\[[^\]]*\][:：]\s*/, "") }, userName),
        title: "【這次線下更早發生過的事（摘要，舊到新）】",
    }) : null;
    const truncatedAnnotatedHistory = folded?.kept ?? fittingHistory;
    const unifiedRecentItems = folded?.items ?? fittingItems;
    const promptHistory = applyVisionImagePromptLimit(
        foldOldToolResults(truncatedAnnotatedHistory),
        resolveVisionImagePromptLimit(session),
    );
    if (config.enableImageRecognition) {
        await prepareVisionHistory(promptHistory, { maxImages: videoFrameLimit(config) });
    }

    const stickerRows = members.map(m => {
        const names = listStickerNames(loadCustomStickers(m.character.id).map(sticker => sticker.name));
        return `${m.character.name}：${names || "無"}`;
    });
    const hasAnySticker = stickerRows.some(row => !row.endsWith("：無"));
    const allStickerNames = hasAnySticker
        ? `每個角色只能使用自己名下的表情包：\n${stickerRows.join("\n")}`
        : "無可用表情包，該功能不可用";
    const firstExample = members.map(m => getCustomStickerExample(m.character.id)).find(Boolean) || "";
    const [musicLocal, musicCloud] = await Promise.all([buildMusicLocalMacro(), buildMusicCloudMacro()]);
    const activeMemberSchedules = members
        .map(m => ({ name: m.character.name, schedule: m.currentSchedule?.trim() || "" }))
        .filter(item => item.schedule && item.schedule !== "無" && item.schedule !== SCENE_NOW);
    // 群聊的「此刻」：每位成員照作息現在在做什麼、距離群裡上一則隔多久（線上群聊、開時間感知才帶；
    // 自定義 App 的純 appTags 生成不帶）。放在最後，緊貼生成。
    let groupNowBlock = "";
    if (!isOfflineMode && activeAppTags.includes("group_chat") && resolvePromptTimeAware(loadChatAppSettings().timeAware)) {
        try {
            const userTz = normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
            groupNowBlock = buildGroupNowBlock({
                now,
                members: loadGroupNowMembers(
                    members.map(m => ({ id: m.character.id, name: m.character.name, timeZone: normalizeTimeZone(m.character.timeZone), aiSelf: isAiSelfCharacter(m.character.id) })),
                    userTz,
                    now,
                    userName,
                ),
                history,
            });
        } catch { /* 此刻段失敗不影響回覆 */ }
    }
    // 日曆這個時段沒排、但「此刻」說誰在睡或在忙時，「當前日程：無」會和它打架：改成指過去
    const seeNow = /：照(?:作息|日程)在睡覺/.test(groupNowBlock) || groupNowBlock.includes("：正在忙") || groupNowBlock.includes("：休息中（");
    const currentSchedule = activeMemberSchedules.length > 0
        ? activeMemberSchedules.map(item => `${item.name}：${item.schedule}`).join("\n") + (seeNow ? "\n（忙不忙、睡了沒看「此刻（群成員）」）" : "")
        : seeNow
            ? "日曆上這個時段沒有安排（各成員當下狀態看「此刻（群成員）」）"
            : isOfflineMode ? SCENE_NOW : "無";
    const musicOnlineHint = isNeteaseConfigured() ? "- 你可以推薦任何歌曲，系統會線上搜尋並播放。不侷限於使用者本地音樂庫。\n" : "\n";
    const pluginPrompt = await runChatPluginTransform("prompt.system", {
        sessionId: session.id,
        isGroup: true,
        hint: buildChatPluginPromptFragments(session.id),
    });
    const pluginPromptHint = pluginPrompt.hint?.trim() ? `\n\n### 擴充套件外掛\n${pluginPrompt.hint.trim()}\n` : "";
    const customAppRichMediaDirectives = formatCustomAppChatDirectivesForPrompt({ group: true }) + buildScreenEffectPromptHint() + pluginPromptHint;
    const toolsPrompt = usesNativeActions
        ? "需要動作時使用可用動作介面。"
        : formatToolsForPrompt(enabledTools);
    const groupToolsPrompt = usesNativeActions
        ? `需要動作時使用可用動作介面，並填寫執行成員 actorName。可選成員：${memberNames.join("、")}`
        : formatGroupToolsForPrompt(enabledTools);
    // 狀態區（自定義狀態列）：群聊與單聊同一套配置，按會話存；群聊變體的 native 原文
    // 與單聊不同，custom 擋還會補一條"每個發言角色各出一份"的群規則。
    const statusRegionCfg = getStatusRegionConfig(session.id, false);
    const languageClues = { speakers: members.map(m => m.character), user: userIdentity, books: members.flatMap(m => m.worldBooks), history };
    const chatBilingualInstruction = slimBilingualRule(buildChatBilingualInstruction(
        session.bilingualTranslationEnabled !== false,
        "group",
        session.bilingualTranslationPrompt,
    ), "group", languageClues);
    const offlineBilingualInstruction = slimBilingualRule(buildOfflineBilingualInstruction(
        session.bilingualTranslationEnabled !== false,
        "group",
        session.offlineBilingualTranslationPrompt,
    ), "groupOffline", languageClues);
    const groupRoster = buildGroupRosterMacro(
        session,
        members.map(m => ({ id: m.character.id, name: m.character.name })),
        userName,
    );

    // 每位成員自己和使用者的私聊（空窗期＋自己最近的私聊）只放進他自己的成員區塊；
    // 群聊是一次替所有成員生成，模型本身看得到每一段，靠標示與規則讓角色只用自己的
    // 旁觀群（使用者不在群裡）不帶。
    const privateTimeAware = loadChatAppSettings().timeAware !== false;
    const membersWithPrivate: GroupMemberData[] = session.isSpectator ? members.map(m => {
        const privateWithUser = buildMemberFactsSection(memberPrivate[m.character.id]?.facts);
        return privateWithUser ? { ...m, privateWithUser } : m;
    }) : members.map(m => ({
        ...m,
        privateWithUser: buildMemberPrivateSection({
            userName,
            lastAt: memberPrivate[m.character.id]?.lastAt ?? null,
            entries: memberPrivate[m.character.id]?.entries ?? [],
            missed: memberPrivate[m.character.id]?.missed,
            facts: memberPrivate[m.character.id]?.facts,
            nowMs: now.getTime(),
            timeAware: privateTimeAware,
        }),
    }));
    // 線上群聊（含通話）：禁止的事收在最新訊息旁邊那一份（private-talk），前面不再放【聊天怎麼說話】；線下、自訂 App 照舊
    const inCall = activeAppTags.some(tag => tag === "voice" || tag === "video");
    /** 線上群聊、圍觀群自己的（打字和通話），不是自訂 App 借用的 */
    const online = !isOfflineMode && !promptProfile && activeAppTags.includes("group_chat"), typed = online && !inCall;
    const llmMessages = assembleGroupPromptPayload({
        rulesNearLatest: online,
        members: membersWithPrivate,
        history: promptHistory,
        preset,
        regexes,
        appTags: activeAppTags,
        userIdentity,
        userName,
        groupName: session.groupName,
        memberNames: memberNames.join("、"),
        // 世界書關鍵字只看這次對話；線下剛開始還沒有往來時，先看這個群線上最近幾則
        worldBookEarlier: isOfflineMode ? onlineBeforeGroup(session.id, history, id => charMap.get(id)?.name, userName) : undefined,
        worldBookActivationContext: options?.worldBookActivationContext,
        activateAllWorldBooks: options?.activateAllWorldBooks,
        unifiedRecentItems,
        customStickerNames: allStickerNames,
        customStickerExample: firstExample,
        musicLocal,
        musicCloud,
        currentSchedule,
        musicOnlineHint,
        timeContext: groupTimeContext,
        memberTimeContexts,
        aiSelfNote: [
            buildGroupCharLanguageLine(members.map(m => ({ id: m.character.id, name: m.character.name }))),
            buildAiSelfGroupBlock(members.map(m => ({ id: m.character.id, name: m.character.name })), userName),
            // 每位成員一行所在地／天氣／世界觀（只讀快取，不逐一查天氣）
            safeRealWorldGroupBlock(members.map(m => ({ id: m.character.id, name: m.character.name })), userName, isOfflineMode),
            buildRelationshipGroupBlock(members.map(m => ({ id: m.character.id, name: m.character.name })), userName),
        ].filter(Boolean).join("\n\n"),
        promptTimestampOptions: groupPromptTimestampOptions,
        enableVision: config.enableImageRecognition,
        timeAware: loadChatAppSettings().timeAware,
        tools: toolsPrompt,
        groupTools: groupToolsPrompt,
        groupRoster,
        customAppRichMediaDirectives,
        chatBilingualInstruction,
        statusRegionSection: resolveStatusRegionSection(statusRegionCfg, "group"),
        statusRegionExampleLine: resolveStatusRegionExampleLine(statusRegionCfg),
        statusRegionComposition: resolveStatusRegionComposition(statusRegionCfg),
        statusRegionFullExample: resolveStatusRegionFullExample(statusRegionCfg),
        offlineBilingualInstruction,
        offlineSummaryTag: preset?.story_summary_tag?.trim() || "summary",
        offlineStyle: isOfflineMode ? resolveSessionOfflineStyle(session) : undefined,
        nativeToolHistory: usesNativeActions,
        groupTopics: [
            members.some(m => m.longTermMemories?.trim()) ? GROUP_MEMORY_USE_NOTE : "",
            members.some(m => m.scheduleSummary?.includes(TOGETHER_TITLE)) ? `每位成員只知道自己區塊裡的「${TOGETHER_TITLE}」。${TOGETHER_CHAT_NOTE}` : "",
            quietFor(participantIds)(formatGroupTopics(pickTopicBoxes(
                loadGroupTopics(session.id).boxes,
                history.slice(-8).filter(msg => !msg.isRetracted).map(msg => msg.content ?? "").join("\n"),
            ))),
        ].filter(Boolean).join("\n\n"),
    });
    if (activeAppTags.includes("group_chat")) llmMessages.push({ role: "system", content: GROUP_SHARED_PAST_RULE });
    // 群裡的路人：只有打字聊天時會出現；線下、通話、自訂 App 都不帶
    const extras = extrasTalk(activeAppTags, promptProfile) ? groupExtrasOf(session) : [];
    if (extras.length) llmMessages.push({ role: "system", content: buildGroupExtrasPrompt(extras, { members: memberNames, user: userName, spectator: session.isSpectator }) });
    // 她說過不要再提的事、哪個成員最近一直重複同一件事：私聊、群聊、線下都帶
    // 上一輪沒犯就不提醒，全群最多三條（group-talk）；她說過不要提的一定送
    const hints: GroupHint[] = [], others: Array<() => GroupHint[]> = [];
    if (!session.isSpectator && activeAppTags.includes("group_chat")) {
        try {
            const skip = [userName, ...members.flatMap(m => [m.character.name, m.character.persona ?? "", m.character.personality ?? ""])];
            // 她叫其中一個人別提的，全群都不提：別人順口拿來開玩笑一樣踩到
            const rested = sameForAll(members.flatMap(({ character }) => options?.preview ? peekRestedTopics(character.id, history) : updateRestedTopics([character.id], history)));
            const lines = members.flatMap(({ character, coreMemories, longTermMemories }) => {
                const known = `${coreMemories ?? ""}\n${longTermMemories ?? ""}`;
                const cooling = coolingPlans({
                    characterId: character.id,
                    plans: [...(known.match(/【近期要記得】[^\n]*/g) ?? []).flatMap(line => line.replace("【近期要記得】", "").split("；")).map(text => ({ text, loose: true })), ...promisedPlans(known)],
                    history, now: now.getTime(), skip, offline: isOfflineMode, speaker: character.id,
                    timeZone: normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone(),
                }).filter(plan => !rested.some(item => plan.words.some(word => word.includes(item.word) || item.word.includes(word))));
                const said = online ? bothSides(history, character.id).his.at(-1)?.join("\n") ?? "" : "";
                const states = isOfflineMode ? [] : repeatedStates(history, { speaker: character.id, now: now.getTime() });
                const overused = isOfflineMode ? [] : overusedTopics(history, skip, character.id).filter(word => !isStateTalk(word, states) && !cooling.some(plan => plan.words.some(item => item.includes(word) || word.includes(item))));
                const tired = isOfflineMode ? [] : tiredWords(history, [...skip, ...overused, ...rested.map(item => item.word)], character.id).filter(word => !isStateTalk(word, states) && !cooling.some(plan => plan.words.some(item => item.includes(word) || word.includes(item))));
                const suggest = () => otherTopicsLine(otherTopics(character.id, { now, remembers: Boolean(known.trim()), userName, held: text => overused.some(word => text.includes(word)) || rested.some(item => text.includes(item.word)) }), character.name);
                if (online) {
                    const who = character.name, add = (kind: GroupHint["kind"], lines: readonly string[]) => hints.push(...lines.filter(Boolean).map(text => ({ kind, text, who })));
                    const again = { states: states.filter(state => state.talk.test(said)), overused: overused.filter(word => said.includes(word)) };
                    add("callEnd", callEndLines(history, userName, { now: now.getTime(), speaker: character.id, who, connection: false }));
                    add("overused", restedTopicLines(rested, again.overused, userName, who).slice(rested.length));
                    add("states", repeatedStateLines(again.states, userName, who));
                    add("cooling", coolingLines(cooling, userName, who));
                    add("tired", tiredWordLine(tired.filter(word => said.includes(word)), who));
                    if ((again.states.length || again.overused.length) && !needsAnswer(history)) others.push(() => suggest().map(text => ({ kind: "others", text, who })));
                    return [];
                }
                return [...restedTopicLines(rested, overused, userName, character.name).slice(rested.length), ...repeatedStateLines(states, userName, character.name), ...(isOfflineMode ? [] : callEndLines(history, userName, { now: now.getTime(), speaker: character.id, who: character.name, connection: false })),
                    ...((states.length || overused.length) && !needsAnswer(history) ? suggest() : []), ...tiredWordLine(tired, character.name), ...coolingLines(cooling, userName, character.name)];
            });
            if (!isOfflineMode) {
                const ended = callEndLines(history, userName, { now: now.getTime(), speaker: " " }), stale = staleStateLines(staleStates(history, now.getTime()), userName);
                if (online) hints.push(...ended.map(text => ({ kind: "callEnd" as const, text })), ...stale.map(text => ({ kind: "stale" as const, text }))); else lines.push(...ended, ...stale);
            }
            if (rested.length) lines.unshift(...restedForAll(rested, userName, "群裡所有成員"), GROUP_REST_SILENCE);
            if (lines.length) llmMessages.push({ role: "system", content: `### 先不要提的事\n${lines.map(line => `- ${line}`).join("\n")}` });
        } catch { /* 讀不到不影響回覆 */ }
    } else {
        // 旁觀群、自訂 App 的多角色任務：只讀存著的
        const rested = restedBlock(members.map(({ character }) => character), userName);
        if (rested) llmMessages.push({ role: "system", content: rested });
    }
    // 她最新這句就是在更正、取消：全群一份（只寫規則，不寫誰記得什麼）
    if (corrections.size) llmMessages.push({ role: "system", content: `${CORRECTION_TITLE(userName)}\n${[...corrections].map(line => `- ${line}`).join("\n")}` });
    // 她這次是叫他們上網查：沒真的查就禁止說查完了
    const lookup = isOfflineMode || session.isSpectator || promptProfile || !activeAppTags.includes("group_chat") ? "" : lookupLine(history, enabledTools, "成員");
    if (lookup) llmMessages.push({ role: "system", content: lookup });
    // 打電話：誰撥得出來、怎麼撥、禁止用打字演。被禁言的撥不了
    if (!promptProfile && activeAppTags.includes("group_chat") && activeAppTags.includes("text")) {
        const callers = members.map(({ character }) => character).filter(({ id }) => !isGroupMuted(session, id));
        const calls = callLines({ people: callers, history, userName, place: session.isSpectator || options?.noCalls ? "none" : "ring", group: true });
        if (!calls.includes("[我向")) dropCallFormats(llmMessages);
        if (!session.isSpectator) voiceOnlyWhenAsked(llmMessages, members.map(({ character }) => character), true);
        llmMessages.push({ role: "system", content: calls });
    }
    // 越聊越衝的那個成員才提醒
    if (online) for (const { character } of members) if (sharpStreak(history, character.id)) hints.push({ kind: "sharp", text: sharpLine(character.name), who: character.name });
    if (typed) {
        // 每輪都一樣幾則、每則都是工整長句，或一直用同一個說法、同一句起頭：各看各的，有犯才點
        const count = replyCountOf(loadChatSessions().find(item => item.id === session.id) ?? session), fixedCount = count.limited && count.min === count.max;
        const names = [userName, ...members.map(({ character }) => character.name)];
        for (const { character } of members) {
            const who = character.name, speaker = character.id, states = repeatedStates(history, { speaker, now: now.getTime() });
            const sayings = openerHints(history, { speaker, who, user: userName, onlyIn: bothSides(history, speaker).his.at(-1)?.join("\n") ?? "", covered: word => isStateTalk(word, states), skip: [...names, character.persona ?? "", character.personality ?? "", ...peekRestedTopics(speaker, history).map(item => item.word)] });
            hints.push(...sayings.map(text => ({ kind: "saying" as const, text, who })), ...paceHints(history, { speaker, who, fixedCount }).map(text => ({ kind: "pace" as const, text, who })));
        }
    }
    if (online) {
        const picked = pickGroupHints(hints, () => others.flatMap(make => make()));
        if (picked.length) llmMessages.push({ role: "system", content: `### 這一輪先改掉\n${picked.map((hint, i) => `- ${hint.text}${hint.kind === "pace" && picked[i + 1]?.kind !== "pace" ? PACE_OWN_LIMITS : ""}`).join("\n")}` });
    }
    // 使用者作息與「關心要有理由」：私聊一直有，群聊以前沒有，成員只能照時鐘催睡（例如半夜一直叫她去睡）。
    // 有此刻段就併進去（跟私聊一樣緊貼生成），沒有就單獨一則。
    let careLines: string[] = [];
    if (!isOfflineMode && !session.isSpectator && activeAppTags.includes("group_chat")) {
        try {
            const user = loadRealWorldSettings().user;
            careLines = buildCareLines(userName, user.rhythm, history, message => members.find(m => m.character.id === message.senderCharacterId)?.character.name ?? message.senderName);
            if (resolvePromptTimeAware(loadChatAppSettings().timeAware)) careLines.unshift(...todayLines({ now, userTimeZone: normalizeTimeZone(user.timeZone) || getSystemTimeZone(), userName, onlyUser: true }));
        } catch { /* 讀不到就略過 */ }
    }
    if (options?.paceMarks && !isOfflineMode && !promptProfile && activeAppTags.includes("group_chat") && !activeAppTags.some(tag => tag === "voice" || tag === "video")) {
        if (simulatesTyping(session.id)) llmMessages.push({ role: "system", content: buildPaceRule("", true) });
        const toneRule = members.map(({ character }) => buildToneRule(resolveVoiceConfig(character.id), "說話那位")).find(Boolean);
        if (toneRule) llmMessages.push({ role: "system", content: toneRule });
        // 「只限語音」的世界書：只帶設好語音的成員的，註明只用在語音條
        const voiceNote = buildVoiceBookNote(members.filter(({ character }) => resolveVoiceConfig(character.id)?.enableTTS), { place: "group", history: promptHistory, userName, activation: options?.worldBookActivationContext, named: members.length > 1 });
        if (voiceNote) llmMessages.push({ role: "system", content: voiceNote });
        const countRule = buildReplyCountRule(session.id, true);
        if (countRule) llmMessages.push({ role: "system", content: countRule });
    }
    // 最常犯的毛病和前文糾偏：線上群聊每輪都帶（圍觀群也是），跟此刻、關心合成一段
    const stickerRule = inCall ? "" : groupStickerRule(members.map(({ character }) => ({ name: character.name, stickers: loadCustomStickers(character.id).map(sticker => sticker.name) })),
        row => llmMessages.some(message => typeof message.content === "string" && message.content.includes("自己名下的表情包") && message.content.includes(row)));
    const turnText = !isOfflineMode && activeAppTags.includes("group_chat") ? [GROUP_TURN_HEAD, ...(online ? (inCall ? GROUP_CALL_LINES : GROUP_TURN_LINES) : inCall ? CALL_TURN_LINES : CHAT_TURN_LINES), stickerRule].filter(Boolean).join("\n") : "";
    const careText = [careLines.map(l => `- ${l}`).join("\n"), turnText].filter(Boolean).join("\n");
    if (groupNowBlock) llmMessages.push({ role: "system", content: careText ? `${groupNowBlock}\n${careText}` : groupNowBlock });
    else if (careText) llmMessages.push({ role: "system", content: careLines.length ? `### 對${userName}的關心\n${careText}` : careText });
    if (promptProfile?.output === "plain_text") {
        llmMessages.push({
            role: "system",
            content: "本次自訂 App AI 任務只輸出純文字結果。每個角色的發言以 [角色名]: 開頭，除此之外不要輸出聊天富媒體指令、狀態面板、內心想法、XML 包裹或 Markdown 程式碼塊。",
        });
    } else if (promptProfile?.output === "json") {
        llmMessages.push({
            role: "system",
            content: "本次自訂 App AI 任務只輸出嚴格 JSON。不要輸出 Markdown 程式碼塊、解釋文字或聊天富媒體指令。",
        });
    }
    // 群聊線下：貼在最新訊息旁的寫法提醒。人稱、稱呼、只寫發生過的每輪都帶；
    // 小說筆法規則在時（出廠格式或按過「加進去」）再帶篇幅、對白、換詞與隨機切入點
    if (isOfflineMode) {
        const novel = llmMessages.some(m => typeof m.content === "string" && hasOfflineWriting(m.content)), style = resolveSessionOfflineStyle(session);
        // 接續：前文用過的描述不再寫、從上一段的狀態接；沒打字（圍觀群）時由成員自己往前推進
        const continuity = storyTurnNotes({
            turns: history,
            names: { char: "在場的成員", user: userName },
            others: memberNames,
            who: "在場的人",
            userAbsent: session.isSpectator === true,
            yieldTo: "上面的群聊線下格式另有要求時，以那邊為準。",
            noThoughts: style === "action",
        });
        // 群聊線下也沒有「此刻」：補現在幾點，她的安排到了沒才對得起來
        const clock = session.isSpectator || !resolvePromptTimeAware(loadChatAppSettings().timeAware) ? "" : offlineNowLine(now, normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone(), userName, true);
        if (clock) llmMessages.push({ role: "system", content: clock });
        if (continuity) llmMessages.push({ role: "system", content: continuity });
        llmMessages.push({ role: "system", content: mergeTurnProse(buildOfflineTurnReminder({ charName: "角色們", userName, userGender: userIdentity?.gender, novel, factoryLength: llmMessages.some(m => typeof m.content === "string" && m.content.includes(OFFLINE_LENGTH_MARKER)), group: true, met: members.filter(({ character }) => meetsOffline(character.id)).map(({ character }) => character.name).join("、") || undefined, userAbsent: session.isSpectator, focus: offlineFocusTurn(session.id), style })) });
    }
    // 沒打字就生成：線上群聊讓成員自己聊（不看「防止空生成亂說」開關）；線下與自訂 App 照舊
    if (!isOfflineMode && !promptProfile && activeAppTags.includes("group_chat")) {
        if (isGroupContinuation(history)) {
            llmMessages.push({
                role: "user",
                content: buildGroupContinuationPrompt({ history, now, userName, isSpectator: session.isSpectator, timeAware: resolvePromptTimeAware(loadChatAppSettings().timeAware) }),
            });
        }
    } else if (!isOfflineMode) {
        // 線下不接：那段要求「只回一句簡短的話」，跟線下約 1000 字的篇幅打架
        appendEmptyGenerateGuardMessage(llmMessages, config, history);
    }

    // 用詞和口氣放在整包最後面
    withChatTone(llmMessages);
    if (isOfflineMode) tidyOfflineMessages(llmMessages, { char: "角色們", user: userName }, { group: true, absent: session.isSpectator === true });
    if (options?.rewriteNote) llmMessages.push({ role: "system", content: options.rewriteNote });
    slimChatPrompt(llmMessages);
    if (!isOfflineMode && !promptProfile && activeAppTags.includes("text")) tidyChatMessages(llmMessages, { char: "角色們", user: userName }, { group: true, absent: session.isSpectator === true });
    tidyWording(llmMessages, { char: "角色們", user: userName });
    return { llmMessages, config, preset, regexes, nameToId, memberNames, enabledTools, userName, appTags: activeAppTags };
}

function nativeGroupToolCallToTextCall(call: LlmToolCall, bundle: NativeChatToolBundle): ToolCall {
    const actorName = typeof call.args.actorName === "string" ? call.args.actorName.trim() : "";
    const rawArgs = call.args.args;
    const args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? rawArgs as Record<string, unknown>
        : {};
    return {
        name: bundle.nameMap.get(call.name) || call.name,
        args,
        actor: actorName,
    };
}

function getNativeGroupActorName(call: LlmToolCall): string {
    return typeof call.args.actorName === "string" ? call.args.actorName.trim() : "";
}

async function appendNativeMediaContext(
    requestMessages: LlmRequestMessage[],
    results: Awaited<ReturnType<typeof executeToolCalls>>,
    enableVision: boolean | undefined,
    signal?: AbortSignal,
): Promise<void> {
    throwIfAborted(signal);
    if (!enableVision) return;
    for (const result of results) {
        for (const att of result.mediaAttachments || []) {
            throwIfAborted(signal);
            if (att.type !== "image" || !att.url) continue;
            const dataUrl = await resolveCompressedImageDataUrl(att.url);
            throwIfAborted(signal);
            if (!dataUrl) continue;
            if (!dataUrl.startsWith("data:image/")) continue;
            requestMessages.push({
                role: "user",
                content: [
                    { type: "text", text: "系統記錄：這是你剛才生成的圖片。" },
                    { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
                ],
            });
        }
    }
}

async function runNativeGroupToolLoop(params: {
    session: ChatSession;
    llmMessages: LLMMessage[];
    config: ApiConfig;
    preset: PresetConfig | null;
    regexes: RegexConfig[];
    nameToId: Map<string, string>;
    memberNames: string[];
    enabledTools: ReturnType<typeof getEnabledTools>;
    userName: string;
    appTags: string[];
    signal?: AbortSignal;
    callbacks?: ChatCompletionCallbacks;
}): Promise<string> {
    const { session, llmMessages, config, preset, regexes, nameToId, memberNames, enabledTools, appTags, signal, callbacks } = params;
    const MAX_TOOL_ROUNDS = 5;
    const onlineThinkingEnabled = preset?.online_thinking_enabled === true;
    const onlineThinkingTag = preset?.online_thinking_tag?.trim() || "thinking";
    const persistedSession = loadChatSessions().find(item => item.id === session.id);
    let expandedSourceIds = normalizeNativeExpandedToolSourceIds(
        persistedSession?.nativeExpandedToolSourceIds || session.nativeExpandedToolSourceIds,
        enabledTools,
    );
    const nativeToolBuildOptions = {
        actorNames: memberNames,
        characterName: `群聊:${session.groupName || "群聊"}`,
        userName: params.userName,
    };
    let nativeBundle = buildNativeChatTools(enabledTools, expandedSourceIds, nativeToolBuildOptions);
    const requestMessages: LlmRequestMessage[] = toLlmRequestMessages(llmMessages);
    const meta = { characterName: `群聊:${session.groupName || "群聊"}`, userName: params.userName };
    const expandableSourceKeys = new Set(enabledTools.filter(tool => !isNativeSingleTool(tool)).map(nativeToolSourceKey));
    let finalRawOutput = "";

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        let result: Awaited<ReturnType<typeof sendLLMToolRequest>>;
        try {
            if (isSessionStreamingEnabled(session, true)) {
                let streamReasoning = "";
                result = await sendLLMToolStreamRequest(config, preset, requestMessages, nativeBundle.definitions, regexes, meta, {
                    appId: "group_chat",
                    appTags,
                    debugSessionId: session.id,
                    signal,
                    keepPartial: true,
                }, {
                    onDelta: (text) => callbacks?.onStreamDelta?.(text),
                    // 流式下 onReasoningDelta 是單段增量：累積後再喂 onReasoning（保持整段請求語義）
                    // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                    onReasoningDelta: onlineThinkingEnabled ? undefined : (text) => { streamReasoning += text; callbacks?.onReasoning?.(streamReasoning); },
                });
            } else {
                result = await sendLLMToolRequest(config, preset, requestMessages, nativeBundle.definitions, regexes, meta, {
                    appId: "group_chat",
                    appTags,
                    debugSessionId: session.id,
                    signal,
                });
            }
        } catch (err) {
            if (finalRawOutput) {
                throwIfAborted(signal);
                callbacks?.onToolNotice?.(`⚠️ ${formatFailureLine(err)}`, err);
                break;
            }
            throw err;
        }
        throwIfAborted(signal);

        // 線上思維鏈標籤解析：開啟時每輪從正文提取 <tag> 思維鏈（覆蓋原生），並剝離標籤後再做後續解析
        let displayContent = result.interrupted ? keepPartialReply(result.content, onlineThinkingTag) : result.content;
        if (onlineThinkingEnabled) {
            const tagThinking = extractThinkingTag(displayContent, onlineThinkingTag);
            if (tagThinking) callbacks?.onReasoning?.(tagThinking);
            displayContent = stripOnlineThinkingTag(displayContent, onlineThinkingTag);
        }
        // 剔除預設配置的文本片段（<思考結束> 等殘留標籤）
        displayContent = stripPresetTexts(displayContent, preset);
        const assistantForToolContext = stripStateAndInnerForPrompt(displayContent);
        if (result.toolCalls.length === 0) {
            throwIfAborted(signal);
            // 無工具呼叫的最終輪：把解析到的思維鏈交給回撥（隨後由 processGroupParts 掛到本輪首條氣泡）
            // 標籤解析開啟時已用標籤思維鏈覆蓋，此處不再重複喂原生
            if (result.reasoning && !onlineThinkingEnabled) callbacks?.onReasoning?.(result.reasoning);
            if (result.interrupted) callbacks?.onInterrupted?.();
            finalRawOutput = displayContent;
            break;
        }

        throwIfAborted(signal);
        await callbacks?.onNativeToolAssistantTurn?.({
            content: displayContent,
            rawContent: displayContent,
            reasoning: onlineThinkingEnabled ? (extractThinkingTag(result.content, onlineThinkingTag) || undefined) : result.reasoning,
            openRouterReasoningDetails: onlineThinkingEnabled ? undefined : result.openRouterReasoningDetails,
            toolCalls: result.toolCalls,
        });

        const loaderCalls = result.toolCalls
            .map(call => ({ call, loader: nativeBundle.loaderMap.get(call.name) }))
            .filter((item): item is { call: LlmToolCall; loader: { sourceKey: string; label: string } } => Boolean(item.loader));
        const realNativeCalls = result.toolCalls.filter(call => !nativeBundle.loaderMap.has(call.name));
        const textCalls = realNativeCalls.map(call => nativeGroupToolCallToTextCall(call, nativeBundle));
        const actorNames = [...new Set([
            ...loaderCalls.map(item => getNativeGroupActorName(item.call)),
            ...textCalls.map(call => call.actor),
        ].map(name => name?.trim()).filter(Boolean))].join("、") || "未標註角色";
        const displayedActionNames = [
            ...loaderCalls.map(item => `展開「${item.loader.label}」動作說明`),
            ...realNativeCalls.map(call => nativeBundle.displayNameMap.get(call.name) || nativeBundle.nameMap.get(call.name) || call.name),
        ];
        announceTools(callbacks, displayedActionNames, names => `${actorNames}正在${names.join("、")}...`);

        let realResults: Awaited<ReturnType<typeof executeToolCalls>> = [];
        try {
            realResults = await Promise.all(textCalls.map(async (call) => {
                throwIfAborted(signal);
                const actor = resolveGroupToolActor(call.actor, nameToId);
                if ("error" in actor) {
                    return { name: call.name, success: false, error: actor.error, actorName: actor.actorName };
                }
                const [toolResult] = await executeToolCalls([call], {
                    appId: "group_chat",
                    sessionId: session.id,
                    characterId: actor.characterId,
                    sourceEngine: "group_chat",
                    signal,
                });
                throwIfAborted(signal);
                return attachGroupToolActor(toolResult!, actor);
            }));
        } catch (err) {
            throwIfAborted(signal);
            callbacks?.onToolNotice?.(toolCrashNotice(err), err);
            break;
        }

        const outcomes: Array<{
            nativeCall: LlmToolCall;
            result: Awaited<ReturnType<typeof executeToolCalls>>[number];
            formattedContent: string;
        }> = [];
        let realResultIndex = 0;
        let expandedChanged = false;

        for (const nativeCall of result.toolCalls) {
            const loader = nativeBundle.loaderMap.get(nativeCall.name);
            if (loader) {
                expandedSourceIds = touchNativeExpandedToolSource(expandedSourceIds, loader.sourceKey);
                expandedChanged = true;
                const content = formatNativeLoaderToolResult(loader.label);
                outcomes.push({
                    nativeCall,
                    result: {
                        name: loader.label,
                        success: true,
                        data: content,
                        userNotice: content,
                        continueConversation: true,
                    },
                    formattedContent: content,
                });
                continue;
            }

            const realResult = realResults[realResultIndex] || {
                name: nativeBundle.nameMap.get(nativeCall.name) || nativeCall.name,
                success: false,
                error: "動作結果缺失。",
                userNotice: `✗ ${nativeBundle.nameMap.get(nativeCall.name) || nativeCall.name}: 動作結果缺失。`,
            };
            realResultIndex += 1;
            const sourceKey = nativeBundle.realToolSourceMap.get(nativeCall.name);
            if (sourceKey && expandableSourceKeys.has(sourceKey)) {
                expandedSourceIds = touchNativeExpandedToolSource(expandedSourceIds, sourceKey);
                expandedChanged = true;
            }
            outcomes.push({
                nativeCall,
                result: realResult,
                formattedContent: formatNativeChatToolResult(realResult),
            });
        }

        if (expandedChanged) {
            expandedSourceIds = normalizeNativeExpandedToolSourceIds(expandedSourceIds, enabledTools);
            persistNativeExpandedToolSourceIds(session.id, expandedSourceIds);
            nativeBundle = buildNativeChatTools(enabledTools, expandedSourceIds, nativeToolBuildOptions);
        }

        const notices = toolNotices(outcomes.map(item => item.result));
        throwIfAborted(signal);
        if (notices) callbacks?.onToolNotice?.(notices);

        throwIfAborted(signal);
        requestMessages.push({
            role: "assistant",
            content: assistantForToolContext,
            reasoning: onlineThinkingEnabled ? (extractThinkingTag(result.content, onlineThinkingTag) || undefined) : result.reasoning,
            openRouterReasoningDetails: onlineThinkingEnabled ? undefined : result.openRouterReasoningDetails,
            toolCalls: result.toolCalls,
        });
        const toolExecutionId = createToolExecutionId();
        for (const outcome of outcomes) {
            throwIfAborted(signal);
            callbacks?.onNativeToolResult?.({
                toolCallId: outcome.nativeCall.id,
                name: outcome.nativeCall.name,
                content: outcome.formattedContent,
                toolExecutionId,
            });
            requestMessages.push({
                role: "tool",
                name: outcome.nativeCall.name,
                toolCallId: outcome.nativeCall.id,
                content: outcome.formattedContent,
            });
        }

        const resultsForHistory = realResults.filter(result => result.persistToHistory !== false);
        const toolResultContent = resultsForHistory.length > 0 ? formatToolResults(resultsForHistory) : "";
        throwIfAborted(signal);
        if (realResults.length > 0) {
            callbacks?.onToolExecution?.(realResults, toolResultContent || undefined, { toolExecutionId });
        }

        await appendNativeMediaContext(requestMessages, realResults, config.enableImageRecognition, signal);

        if (outcomes.filter(item => item.result.continueConversation !== false).length === 0) {
            break;
        }
    }

    return finalRawOutput;
}

/**
 * Single API call group chat generation.
 * All characters' data is assembled into one prompt, AI responds as all characters.
 */
export async function generateGroupChatCompletion(
    session: ChatSession,
    history: ChatMessage[],
    callbacks?: ChatCompletionCallbacks,
    options?: GroupChatPromptBuildOptions & { signal?: AbortSignal; skipMemorySummarization?: boolean },
): Promise<{ characterId: string; characterName: string; responseText: string }[]> {
    const { llmMessages, config, preset, regexes, nameToId, memberNames, enabledTools, userName, appTags } = await buildGroupChatPromptMessages(session, history, {
        appTags: options?.appTags,
        disableTools: options?.disableTools,
        paceMarks: options?.paceMarks,
        rewriteNote: options?.rewriteNote,
        promptProfile: options?.promptProfile,
        noCalls: options?.noCalls,
        apiConfigId: options?.apiConfigId,
    });
    const chars = loadCharacters();
    const participantIds = session.participantIds || [];

    // 路人只認得他說的話；動作一律只有成員能做
    const speakers = extrasTalk(appTags, options?.promptProfile) ? withExtras(nameToId, session) : nameToId;

    const MAX_TOOL_ROUNDS = 5;
    const meta = { characterName: `群聊:${session.groupName || "群聊"}` };
    let finalRawOutput = "";
    // 線上思維鏈標籤解析：預設開啟時從正文提取 <tag> 思維鏈（覆蓋原生），並剝離標籤後再做後續解析
    const onlineThinkingEnabled = preset?.online_thinking_enabled === true;
    const onlineThinkingTag = preset?.online_thinking_tag?.trim() || "thinking";

    if (nativeToolProtocolForConfig(config) && enabledTools.length > 0) {
        finalRawOutput = await runNativeGroupToolLoop({
            session,
            llmMessages,
            config,
            preset,
            regexes,
            nameToId,
            memberNames,
            enabledTools,
            userName,
            appTags,
            signal: options?.signal,
            callbacks,
        });
    } else {

    const findInsertIdx = () => {
        for (let i = llmMessages.length - 1; i >= 0; i--) {
            if (llmMessages[i]._debugMeta?._fromHistory) return i + 1;
        }
        return llmMessages.length;
    };

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        let filteredOutput: string;
        let interrupted = false;
        try {
            if (isSessionStreamingEnabled(session, true)) {
                let streamReasoning = "";
                const streamResult = await sendLLMStreamRequest(config, preset, llmMessages, regexes, meta, {
                    appId: "group_chat",
                    appTags,
                    debugSessionId: session.id,
                    signal: options?.signal,
                    keepPartial: true,
                }, {
                    onDelta: (text) => callbacks?.onStreamDelta?.(text),
                    // 流式下 onReasoningDelta 是單段增量：累積後再喂 onReasoning（保持整段請求語義）
                    // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                    onReasoningDelta: onlineThinkingEnabled ? undefined : (text) => { streamReasoning += text; callbacks?.onReasoning?.(streamReasoning); },
                });
                interrupted = streamResult.interrupted === true;
                filteredOutput = interrupted ? keepPartialReply(streamResult.content, onlineThinkingTag) : streamResult.content;
            } else {
                filteredOutput = await sendLLMRequest(config, preset, llmMessages, regexes, meta, {
                    appId: "group_chat",
                    appTags,
                    debugSessionId: session.id,
                    signal: options?.signal,
                    // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                    onReasoning: onlineThinkingEnabled ? undefined : callbacks?.onReasoning,
                });
            }
        } catch (err) {
            if (finalRawOutput) {
                throwIfAborted(options?.signal);
                callbacks?.onToolNotice?.(`⚠️ ${formatFailureLine(err)}`, err);
                break;
            }
            throw err;
        }
        throwIfAborted(options?.signal);

        // 線上思維鏈標籤解析：開啟時每輪從正文提取 <tag> 思維鏈（覆蓋原生），並剝離標籤後再做後續解析
        if (onlineThinkingEnabled) {
            const tagThinking = extractThinkingTag(filteredOutput, onlineThinkingTag);
            if (tagThinking) callbacks?.onReasoning?.(tagThinking);
            filteredOutput = stripOnlineThinkingTag(filteredOutput, onlineThinkingTag);
        }
        // 剔除預設配置的文本片段（<思考結束> 等殘留標籤），不進入訊息/提示詞
        filteredOutput = stripPresetTexts(filteredOutput, preset);

        // 斷線只收到一部分：動作做完還要再送一次，這裡一律不做，只留文字
        // 工具關掉時（通話）也不做；內心裡寫的只是想過，不算
        const assistantForToolContext = stripStateAndInnerForPrompt(filteredOutput);
        const skipTools = interrupted || options?.disableTools === true;
        const toolFetches = skipTools ? [] : parseToolFetches(assistantForToolContext);
        const { toolCalls } = skipTools ? { toolCalls: [] } : parseToolCalls(assistantForToolContext);

        if (toolFetches.length === 0 && toolCalls.length === 0) {
            throwIfAborted(options?.signal);
            if (interrupted) callbacks?.onInterrupted?.();
            finalRawOutput = filteredOutput;
            break;
        }

        // Push text to UI immediately before tool execution (parse per-character for proper avatar/name)
        if (callbacks?.onTextPart) {
            throwIfAborted(options?.signal);
            const intermediateResults = onlyExtraWords(parseGroupChatResponse(filteredOutput, speakers, userName));
            const responseRoundId = createResponseRoundId();
            const editableResponseText = buildEditableGroupRoundText(intermediateResults);
            for (const r of intermediateResults) {
                throwIfAborted(options?.signal);
                if (r.responseText.trim()) {
                    const responseBatchId = createResponseBatchId();
                    await callbacks.onTextPart(r.responseText, {
                        characterId: r.characterId,
                        characterName: r.characterName,
                        responseRoundId,
                        editableResponseText,
                    }, {
                        responseBatchId,
                        rawResponseText: r.responseText,
                    });
                    const directiveText = extractTextToolDirectiveText(r.responseText);
                    if (directiveText) {
                        callbacks.onToolAssistantTurn?.(directiveText, {
                            responseBatchId,
                            responseRoundId,
                            senderCharacterId: r.characterId,
                            senderName: r.characterName,
                        });
                    }
                }
            }
        }

        // Handle [獲取指令:xxx]
        if (toolFetches.length > 0) {
            for (const fetch of toolFetches) {
                throwIfAborted(options?.signal);
                const actor = resolveGroupToolActor(fetch.actor, nameToId);
                const actorName = actor.actorName || "未標註角色";
                announceTools(callbacks, [fetch.name], ([name]) => `${actorName}正在獲取「${name}」指令...`);

                let schemaContent: string;
                if ("error" in actor) {
                    schemaContent = `以下是你獲取指令的返回結果：\n${actor.error}`;
                } else {
                    const tool = findEnabledToolForSchema(fetch.name, "group_chat", {
                        characterName: actorName,
                        userName,
                    });
                    schemaContent = tool
                        ? formatToolSchema(tool, {
                            characterName: actorName,
                            userName,
                        })
                        : `以下是你獲取指令的返回結果：\n動作類別「${fetch.name}」未找到。`;
                }

                throwIfAborted(options?.signal);
                callbacks?.onToolResult?.(schemaContent);
                const idx = findInsertIdx();
                llmMessages.splice(idx, 0,
                    { role: "assistant", content: assistantForToolContext, _debugMeta: { _fromHistory: true } },
                    { role: "user", content: schemaContent, _debugMeta: { _fromHistory: true } },
                );
            }
            continue;
        }

        // Handle [執行動作:xxx({...})]
        if (toolCalls.length > 0) {
            const actorNames = [...new Set(toolCalls.map(t => t.actor?.trim()).filter(Boolean))].join("、") || "未標註角色";
            announceTools(callbacks, toolCalls.map(t => t.name), names => `${actorNames}正在${names.join("、")}...`);

            let results: Awaited<ReturnType<typeof executeToolCalls>>;
            try {
                results = await Promise.all(toolCalls.map(async (call) => {
                    throwIfAborted(options?.signal);
                    const actor = resolveGroupToolActor(call.actor, nameToId);
                    if ("error" in actor) {
                        return { name: call.name, success: false, error: actor.error, actorName: actor.actorName };
                    }
                    const [result] = await executeToolCalls([call], {
                        appId: "group_chat",
                        sessionId: session.id,
                        characterId: actor.characterId,
                        sourceEngine: "group_chat",
                        signal: options?.signal,
                    });
                    throwIfAborted(options?.signal);
                    return attachGroupToolActor(result!, actor);
                }));
                throwIfAborted(options?.signal);
                const notices = toolNotices(results);
                if (notices) callbacks?.onToolNotice?.(notices);
            } catch (err) {
                throwIfAborted(options?.signal);
                callbacks?.onToolNotice?.(toolCrashNotice(err), err);
                break;
            }

            const resultsForHistory = results.filter(r => r.persistToHistory !== false);
            const resultsForContinuation = results.filter(r => r.continueConversation !== false);
            const toolResultContent = resultsForHistory.length > 0 ? formatToolResults(resultsForHistory) : "";
            throwIfAborted(options?.signal);
            const toolExecutionId = createToolExecutionId();
            callbacks?.onToolExecution?.(results, toolResultContent || undefined, { toolExecutionId });

            if (toolResultContent && resultsForContinuation.length > 0) {
                throwIfAborted(options?.signal);
                callbacks?.onToolResult?.(toolResultContent, { toolExecutionId });
                const idx = findInsertIdx();
                llmMessages.splice(idx, 0,
                    { role: "assistant", content: assistantForToolContext, _debugMeta: { _fromHistory: true } },
                    { role: "user", content: toolResultContent, _debugMeta: { _fromHistory: true } },
                );
            }

            if (resultsForContinuation.length === 0) {
                break;
            }

            if (round === MAX_TOOL_ROUNDS - 1) {
                try {
                    if (isSessionStreamingEnabled(session, true)) {
                        let streamReasoning = "";
                        const streamFinal = await sendLLMStreamRequest(config, preset, llmMessages, regexes, meta, {
                            appId: "group_chat",
                            appTags,
                            debugSessionId: session.id,
                            signal: options?.signal,
                            keepPartial: true,
                        }, {
                            onDelta: (text) => callbacks?.onStreamDelta?.(text),
                            // 流式下 onReasoningDelta 是單段增量：累積後再喂 onReasoning（保持整段請求語義）
                            // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                            onReasoningDelta: onlineThinkingEnabled ? undefined : (text) => { streamReasoning += text; callbacks?.onReasoning?.(streamReasoning); },
                        });
                        if (streamFinal.interrupted) callbacks?.onInterrupted?.();
                        finalRawOutput = streamFinal.interrupted ? keepPartialReply(streamFinal.content, onlineThinkingTag) : streamFinal.content;
                    } else {
                        finalRawOutput = await sendLLMRequest(config, preset, llmMessages, regexes, meta, {
                            appId: "group_chat",
                            appTags,
                            debugSessionId: session.id,
                            signal: options?.signal,
                            // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                            onReasoning: onlineThinkingEnabled ? undefined : callbacks?.onReasoning,
                        });
                    }
                    throwIfAborted(options?.signal);
                    // 線上思維鏈標籤解析：開啟時從正文提取 <tag> 思維鏈並剝離標籤
                    if (onlineThinkingEnabled) {
                        const tagThinking = extractThinkingTag(finalRawOutput, onlineThinkingTag);
                        if (tagThinking) callbacks?.onReasoning?.(tagThinking);
                        finalRawOutput = stripOnlineThinkingTag(finalRawOutput, onlineThinkingTag);
                    }
                    // 剔除預設配置的文本片段（<思考結束> 等殘留標籤）
                    finalRawOutput = stripPresetTexts(finalRawOutput, preset);
                } catch {
                    throwIfAborted(options?.signal);
                    /* use last output */
                }
            }
        }
    }
    }

    // Parse final output into per-character results
    throwIfAborted(options?.signal);
    const parsed = onlyExtraWords(parseGroupChatResponse(finalRawOutput, speakers, userName));

    const finalResults: typeof parsed = [];
    for (const r of parsed) {
        const { cleanText } = parseActionTags(r.responseText);
        const { actions } = parseActionTags(stripStateAndInnerForPrompt(r.responseText));
        if (actions.length > 0) {
            throwIfAborted(options?.signal);
            dispatchActions(actions, {
                characterId: r.characterId,
                sessionId: session.id,
                sourceEngine: "group_chat",
                signal: options?.signal,
            }).catch(err => console.warn("[GroupChat] Action dispatch failed:", err));
        }
        if (cleanText.trim()) {
            finalResults.push({ ...r, responseText: cleanText });
        }
    }

    if (!options?.skipMemorySummarization) {
        scheduleGroupMemorySummarization(participantIds, chars, history, finalResults.length);
        if (loadMemoryConfig().autoSummarizeEnabled) {
            runGroupTopicBoxes(session, userName)
                .catch(err => console.warn("[GroupChat] Topic boxes skipped:", err));
        }
    }

    return finalResults;
}

/**
 * 自定義 APP 的多角色"通用條目"補全：共用群聊的多人資料包組裝（<member> 人設塊、
 * 使用者身份、記憶等結構化內容），但內容條目只按呼叫方給的 appTags 命中——不強塞
 * "text"/"offline" 等宿主內建場景 tag，APP 拿不到內建 APP 的格式條目。
 * 輸出格式由 APP 自己的預設條目約定，返回原始文本，不經過群聊線上解析器
 * （parseGroupChatResponse）與動作標籤剝離，由 APP 自行解析。
 */
export async function generateGroupRawCompletion(
    session: ChatSession,
    history: ChatMessage[],
    options?: GroupChatPromptBuildOptions & { signal?: AbortSignal; appId?: string },
): Promise<{ text: string; model: string; presetName: string }> {
    const { llmMessages, config, preset, regexes } = await buildGroupChatPromptMessages(
        session,
        history,
        {
            appTags: options?.appTags ?? [],
            disableTools: true,
            promptProfile: options?.promptProfile,
            apiConfigId: options?.apiConfigId,
            worldBookAppId: options?.appId,
            extraWorldBookIds: options?.extraWorldBookIds,
            worldBookActivationContext: options?.worldBookActivationContext,
            activateAllWorldBooks: options?.activateAllWorldBooks,
        },
    );
    const rawOutput = await sendLLMRequest(config, preset, llmMessages, regexes, {
        characterName: `群聊:${session.groupName || "群聊"}`,
    }, {
        appId: options?.appId ?? "group_chat",
        appTags: options?.appTags ?? [],
        debugSessionId: session.id,
        signal: options?.signal,
    });
    return {
        text: rawOutput,
        model: config.defaultModel,
        presetName: preset?.name || "內建預設",
    };
}

export type GroupOfflineChatCompletionResult = ParsedOfflineResponse & {
    /** 模型思維鏈（reasoning）內容，供線下記錄展示 */
    reasoning?: string;
    model: string;
    presetName: string;
    /** 收到一半斷線，正文只有前面那段 */
    interrupted?: boolean;
    /** 寫到長度上限或被過濾停住，正文沒寫完 */
    cut?: LlmCut;
};

export async function generateGroupOfflineChatCompletion(
    session: ChatSession,
    history: ChatMessage[],
    options?: { signal?: AbortSignal; onStreamDelta?: (delta: string) => void; rewriteNote?: string },
): Promise<GroupOfflineChatCompletionResult> {
    const { llmMessages, config, preset, regexes, userName } = await buildGroupChatPromptMessages(
        session,
        history,
        {
            appTags: ["group_chat", "offline"],
            excludeOfflineSessionId: session.id,
            disableTools: true,
            rewriteNote: options?.rewriteNote,
        },
    );
    noteOfflineFocus(session.id, llmMessages, "角色們", userName);
    const summaryTag = preset?.story_summary_tag?.trim() || "summary";
    const thinkingTag = preset?.thinking_tag?.trim() || "thinking";
    const offlineTagEnabled = preset?.offline_thinking_enabled === true;
    let reasoning = "";
    let finishReason: string | undefined;
    const meta = { characterName: `群聊:${session.groupName || "群聊"}` };
    const requestOptions = {
        appId: "group_chat",
        appTags: ["group_chat", "offline"],
        debugSessionId: session.id,
        signal: options?.signal,
        onReasoning: (t: string) => { reasoning = t; },
        onFinishReason: (reason: string | undefined) => { finishReason = reason; },
    };
    let rawOutput: string;
    let interrupted = false;
    if (isSessionStreamingEnabled(session, false) && options?.onStreamDelta) {
        const streamResult = await sendLLMStreamRequest(config, preset, llmMessages, regexes, meta, {
            appId: "group_chat",
            appTags: ["group_chat", "offline"],
            debugSessionId: session.id,
            signal: options?.signal,
            keepPartial: true,
            onFinishReason: requestOptions.onFinishReason,
        }, {
            onDelta: (text) => options.onStreamDelta?.(text),
            onReasoningDelta: (t) => { reasoning += t; },
        });
        interrupted = streamResult.interrupted === true;
        rawOutput = interrupted ? keepPartialOffline(streamResult.content, thinkingTag) : streamResult.content;
    } else {
        rawOutput = await sendLLMRequest(config, preset, llmMessages, regexes, meta, requestOptions);
    }
    // 剔除預設配置的文本片段（<思考結束> 等殘留標籤），不進入記錄/提示詞
    rawOutput = stripPresetTexts(rawOutput, preset);
    let cut: LlmCut | undefined;
    if (!interrupted) ({ text: rawOutput, cut } = closeCutOffline(rawOutput, finishReason, thinkingTag));
    let parsed = parseOfflineResponse(rawOutput, summaryTag);
    // 思維鏈：預設開啟「線下標籤解析」時從正文提取 <thinking> 標籤；關閉時走模型原生 reasoning（官方預設行為）
    if (offlineTagEnabled) {
        const tagThinking = extractThinkingTag(rawOutput, thinkingTag);
        if (tagThinking) reasoning = tagThinking;
        // 模型漏寫 <content> 時 parseOfflineResponse 兜底把全文當正文，thinking 塊會殘留其中：
        // 這裡統一剝掉，避免思考過程既進思維鏈又出現在正文（預設標籤 thinking 相容 thought）
        let cleanedContent = parsed.content;
        for (const tag of (thinkingTag === "thinking" ? ["thinking", "thought", "think"] : [thinkingTag])) {
            cleanedContent = stripOnlineThinkingTag(cleanedContent, tag);
        }
        parsed = { ...parsed, content: cleanedContent };
    }

    // 摘要缺失時自動補提：只帶最後一輪上下文（系統提示 + 最後一條使用者訊息 + 本次輸出），
    // 要求模型補一段摘要，避免「靜默結束」導致該輪線下記錄沒有摘要、進不了短期記憶事件流。
    // 不重發完整 llmMessages：長對話下 token/延遲成本高，且摘要本來就只針對本輪關鍵事件。
    // 會話裡關了「摘要自動補提」就不再多發這一次請求：漏了就漏了，只調一次 API
    // 斷線只收到一部分時也不補：正文本來就不完整，網路又剛出事
    const MAX_SUMMARY_RETRY = session.offlineSummaryRetry === false || interrupted ? 0 : 1;
    const lastUserMessage = [...llmMessages].reverse().find(m => m.role === "user");
    for (let attempt = 0; attempt < MAX_SUMMARY_RETRY; attempt += 1) {
        if (parsed.summary.trim()) break;
        if (!parsed.content.trim() && !rawOutput.trim()) break; // 連正文都沒有，補提沒有意義
        const retryMessages: LLMMessage[] = [
            ...(llmMessages[0]?.role === "system" ? [llmMessages[0]] : []),
            ...(lastUserMessage ? [lastUserMessage] : []),
            { role: "assistant", content: rawOutput },
            {
                role: "user",
                content: missingSummaryRequest(summaryTag, null, "使用者"),
            },
        ];
        throwIfAborted(options?.signal);
        // 補提請求不帶 onReasoning：避免用補提請求的思維鏈覆蓋主請求已累積的完整思維鏈
        let retryRaw: string;
        try {
            retryRaw = stripPresetTexts(await sendLLMRequest(config, preset, retryMessages, regexes, meta, { ...requestOptions, onReasoning: undefined, onFinishReason: () => {} }), preset);
        } catch (error) {
            // 補摘要失敗不能把已經收到的正文一起丟掉；也不再補第二次
            throwIfAborted(options?.signal);
            console.warn("[Offline] 補摘要失敗，正文照存:", error);
            break;
        }
        const retried = parseOfflineResponse(retryRaw, summaryTag);
        if (retried.summary.trim()) {
            parsed = { ...parsed, summary: retried.summary.trim() };
            break;
        }
    }

    // 線下也算一輪：以前只有線上會看要不要整理，整場在線下的聚餐就一直沒記進任何成員的記憶
    if (parsed.content.trim()) scheduleGroupMemorySummarization(session.participantIds || [], loadCharacters(), history, 1);

    return {
        ...parsed,
        // 標籤解析開啟時補 thinking/thinkingTag（供離線記錄展示）；關閉時保持 undefined，思維鏈走 reasoning（模型原生）
        ...(offlineTagEnabled ? {
            thinking: extractThinkingTag(rawOutput, thinkingTag) || undefined,
            thinkingTag,
        } : {}),
        model: config.defaultModel,
        presetName: preset?.name || "內建預設",
        reasoning: reasoning || undefined,
        ...(interrupted ? { interrupted } : {}),
        ...(cut ? { cut } : {}),
    };
}

/**
 * Preview-only: assembles the full group prompt payload without sending an API request.
 */
export async function previewGroupPromptPayload(
    session: ChatSession,
    history: ChatMessage[],
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
    // Use the SAME shared builder as generateGroupChatCompletion
    const { llmMessages, config, preset } = await buildGroupChatPromptMessages(session, history, { preview: true });

    const apiMessages = previewMessagesForApi(config, preset, llmMessages);

    return {
        messages: apiMessages,
        characterName: `群聊:${session.groupName || "群聊"}`,
        model: config.defaultModel,
        presetName: preset?.name ?? "(無預設)",
    };
}

export async function previewGroupPromptRequestSnapshot(
    session: ChatSession,
    history: ChatMessage[],
    options?: GroupChatPromptBuildOptions,
): Promise<DebugPromptSnapshot> {
    const { llmMessages, config, preset, memberNames, enabledTools, userName, appTags } = await buildGroupChatPromptMessages(session, history, { ...options, preview: true });
    const requestMessages = toLlmRequestMessages(llmMessages);
    const meta = { characterName: `群聊:${session.groupName || "群聊"}`, userName };

    if (nativeToolProtocolForConfig(config) && enabledTools.length > 0) {
        const persistedSession = loadChatSessions().find(item => item.id === session.id);
        const expandedSourceIds = normalizeNativeExpandedToolSourceIds(
            persistedSession?.nativeExpandedToolSourceIds || session.nativeExpandedToolSourceIds,
            enabledTools,
        );
        const nativeBundle = buildNativeChatTools(enabledTools, expandedSourceIds, {
            actorNames: memberNames,
            characterName: `群聊:${session.groupName || "群聊"}`,
            userName,
        });
        const request = buildProviderRequest(config, preset, requestMessages, { tools: nativeBundle.definitions });
        return publishDebugPromptSnapshot({
            request,
            config,
            preset,
            meta,
            options: {
                appId: "group_chat",
                appTags,
                debugSessionId: session.id,
            },
            requestKind: "native-tools",
            tools: nativeBundle.definitions,
        });
    }

    const request = buildProviderRequest(config, preset, requestMessages);
    return publishDebugPromptSnapshot({
        request,
        config,
        preset,
        meta,
        options: {
            appId: "group_chat",
            appTags,
            debugSessionId: session.id,
        },
        requestKind: "completion",
    });
}
