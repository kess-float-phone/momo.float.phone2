// lib/mixology/engine.ts
// 獨家特調 · 對局執行時：開局、出杯（生成回覆）、重說、繼續。
//
// 特調不走聊天預設/正則管線——一杯特調自帶全部提示詞，正文協議由 App 自有解析器處理。
// API 走全域性預設介面配置（與角色繫結無關，特調對局是獨立世界）。

import { ChatEngineError, sendLLMRequest, sendLLMStreamRequest } from "../chat-engine";
import type { LLMMessage } from "../llm-prompt-assembler";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "../settings-storage";
import type { ApiConfig } from "../settings-types";
import type { MixHookSection } from "./mechanism-protocol";
import { assembleMixPrompt, MIX_DEFAULT_USER_NAME, MIX_ENCORE_CLOSE, MIX_ENCORE_OPEN, MIX_TICKET_CLOSE, MIX_TICKET_OPEN, mixNamedOpen, type MixAssembledPrompt } from "./assembler";
import { applyMixFilterRules, extractMixBlocks, type MixExtractedBlock } from "./prose";
import {
    getMixMaterial,
    getMixSession,
    resolveMixRecipeMaterials,
    saveMixSession,
} from "./storage";
import {
    createMixId,
    mixSlotEntries,
    mixSlotFirstId,
    mixTurnEncoreBlocks,
    mixTurnTicketBlocks,
    type MixCharacterCard,
    type MixEncoreMaterial,
    type MixFilterRule,
    type MixMaterial,
    type MixMechanismMaterial,
    type MixState,
    type MixMaterialKind,
    type MixRecipe,
    type MixSession,
    type MixTicketMaterial,
    type MixTurn,
    type MixTurnBlock,
} from "./types";
import {
    advanceMixState,
    buildMixConditionContext,
    initialMixState,
    pickActiveMixMaterials,
    rollbackMixState,
} from "./state";
import { mergeHookState, type MixHook, type MixHookPayload } from "./mechanism-protocol";
import { disposeMixSandboxes, runMixHook } from "./mechanism-runtime";
import { disposeMixTrusted, runMixTrustedHook } from "./trusted-runtime";
import { isStreamingUnsupportedError } from "../provider-error-text";

export const MIX_PROMPT_APP_ID = "mixology";
const MIX_PROMPT_TAGS = ["mixology"];

/** 對局用的 API：「各 App 的 API › 獨家特調」；沒設時用全域預設（與原本相同）。 */
export function resolveMixApiConfig(): ApiConfig | null {
    const binding = loadBindingConfig();
    const configs = loadApiConfigs();
    const id = resolveBinding(binding, undefined, MIX_PROMPT_APP_ID).apiConfigId;
    if (id) {
        const found = configs.find((c) => c.id === id);
        if (found) return found;
    }
    return configs[0] ?? null;
}

/** 從方案快照裝配提示詞（材料從酒櫃按 id 現取；角色卡被刪則報錯） */
function assembleFromSession(session: MixSession, sections?: MixHookSection[]): {
    prompt: MixAssembledPrompt;
    /** 本輪生效的小票/尾調（條件篩過、按槽位順序）——每件各自成塊 */
    tickets: MixTicketMaterial[];
    encores: MixEncoreMaterial[];
    active: Partial<Record<MixMaterialKind, MixMaterial[]>>;
} {
    const { entries } = resolveMixRecipeMaterials(session.recipe);
    const active = pickActiveMixMaterials(entries, buildMixConditionContext(session));
    const character = active.character?.[0];
    if (!character || character.kind !== "character") {
        throw new ChatEngineError("這杯特調的角色卡已不在酒櫃裡，無法繼續對局。");
    }
    const prompt = assembleMixPrompt({
        character: character as MixCharacterCard,
        materials: active,
        userName: session.userName,
        openingIndex: session.openingIndex,
        state: session.state,
        sections,
    });
    const tickets = (active.ticket ?? []).filter((m): m is MixTicketMaterial => m.kind === "ticket");
    const encores = (active.encore ?? []).filter((m): m is MixEncoreMaterial => m.kind === "encore");
    return { prompt, tickets, encores, active };
}

/**
 * 一塊殼內原文還原成帶標記的整塊。named = 這一輪不止一塊，開標籤要帶名字
 * （名字按塊的供稿材料 id 現取；材料被刪就退回不具名的殼）。
 */
function blockText(open: string, close: string, block: MixTurnBlock, named: boolean): string {
    const name = named && block.id ? getMixMaterial(block.id)?.name?.trim() : undefined;
    return `${name ? mixNamedOpen(open, name) : open}\n${block.raw}\n${close}`;
}

/**
 * 一條訊息的"原始輸出"。存了真原文（rawText，新資料）就直接給——機括標記行、
 * 被濾網洗掉的字只存在於這一份裡，拼裝還原不出來。
 * 老資料沒有 rawText，退回把剝掉的狀態列/小劇場塊拼回去的近似還原。
 */
export function mixTurnRawText(turn: MixTurn): string {
    if (turn.role !== "assistant") return turn.text;
    if (turn.rawText !== undefined) return turn.rawText;
    // 順序與輸出要求一致：狀態列在正文前、小劇場在正文後——歷史回放就是模型的"輸出習慣"示範
    const tickets = mixTurnTicketBlocks(turn);
    const encores = mixTurnEncoreBlocks(turn);
    return [
        ...tickets.map((b) => blockText(MIX_TICKET_OPEN, MIX_TICKET_CLOSE, b, tickets.length > 1)),
        turn.text,
        ...encores.map((b) => blockText(MIX_ENCORE_OPEN, MIX_ENCORE_CLOSE, b, encores.length > 1)),
    ].filter(Boolean).join("\n\n");
}

/** 歷史回傳裁決：這一塊的殼內原文要不要回傳給模型（按塊的供稿材料各自定） */
type MixFeedResolver = (kind: "ticket" | "encore", materialId: string | undefined) => "latest" | "all" | "none";

/**
 * 歷史回放：預設只有最近一條 assistant 輪補回狀態列/小劇場塊。
 * 模型需要的只有兩樣——最新狀態的接續（契約的變化規則只依賴上一輪的值）
 * 和一份格式示範（防掉格式），最後一塊兩者都夠；更舊的塊隨輪數線性膨脹，
 * 是純 token 負擔（按資訊量基準每輪各兩三百字，長局能省上萬字元）。
 * 材料自己可改檔（按塊裁決，多塊互不牽連）：all = 它的往期塊逐輪迴傳；
 * none = 連最近一輪都不回傳，一個字不佔。儲存不動：塊原文原樣留著，
 * 介面回放與編輯不受影響。
 */
function turnToHistoryContent(turn: MixTurn, isLast: boolean, feedOf?: MixFeedResolver): string {
    if (turn.role !== "assistant") return turn.text;
    const tickets = mixTurnTicketBlocks(turn);
    const encores = mixTurnEncoreBlocks(turn);
    const keep = (kind: "ticket" | "encore") => (b: MixTurnBlock) => {
        const feed = feedOf?.(kind, b.id) ?? "latest";
        return feed === "all" || (isLast && feed !== "none");
    };
    return [
        ...tickets.filter(keep("ticket")).map((b) => blockText(MIX_TICKET_OPEN, MIX_TICKET_CLOSE, b, tickets.length > 1)),
        turn.text,
        ...encores.filter(keep("encore")).map((b) => blockText(MIX_ENCORE_OPEN, MIX_ENCORE_CLOSE, b, encores.length > 1)),
    ].filter(Boolean).join("\n\n");
}

/**
 * 回傳輪數上限：只保留最近 limit 輪（一輪 = 一條 assistant 回覆，連同它前面的
 * 玩家發言）。預設不裁——玩家在對局設定裡調了才生效；只裁發給模型的訊息，
 * 儲存與介面回放永遠完整。
 */
/**
 * 對局進行了幾輪：玩家發一句、模型回一句算一輪，按玩家發言數算。
 * 開場白不算輪；玩家剛發完還沒等到回覆的那一輪也算在內。列表頁與刪除確認用它計數。
 */
export function mixRoundCount(turns: MixTurn[]): number {
    return turns.reduce((n, t) => (t.role === "user" ? n + 1 : n), 0);
}

export function limitMixTurns(turns: MixTurn[], limit: number | undefined): MixTurn[] {
    if (!limit || limit <= 0) return turns;
    let count = 0;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
        if (turns[i].role !== "assistant") continue;
        count += 1;
        if (count > limit) return turns.slice(i + 1);
    }
    return turns;
}

function buildMixMessages(
    session: MixSession,
    assembled: MixAssembledPrompt,
    extraUserNudge?: string,
    feedOf?: MixFeedResolver,
    lastReplyOverride?: string,
): LLMMessage[] {
    const messages: LLMMessage[] = [
        { role: "system", content: assembled.system, _debugMeta: { marker: "mixology_system" } },
    ];
    const turns = limitMixTurns(session.turns, session.historyLimit);
    let lastAssistantIdx = -1;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
        if (turns[i].role === "assistant") { lastAssistantIdx = i; break; }
    }
    for (const [i, turn] of turns.entries()) {
        const isLast = i === lastAssistantIdx;
        messages.push({
            role: turn.role,
            // 機括落杯前改寫過最近一條 assistant：發給模型的整條換成它給的（只改請求，不落庫）
            content: isLast && typeof lastReplyOverride === "string"
                ? lastReplyOverride
                : turnToHistoryContent(turn, isLast, feedOf),
            _debugMeta: { marker: "mixology_history", _fromHistory: true },
        });
    }
    if (assembled.postHistory) {
        messages.push({
            role: "system",
            content: assembled.postHistory,
            _debugMeta: { marker: "mixology_strength" },
        });
    }
    if (extraUserNudge) {
        messages.push({
            role: "user",
            content: extraUserNudge,
            _debugMeta: { marker: "mixology_nudge" },
        });
    }
    return messages;
}

/** 開局：按方案快照建對局，開場白作為首條 assistant 訊息 */
export function startMixSession(
    recipe: MixRecipe,
    options?: { openingIndex?: number; userName?: string },
): MixSession {
    const characterId = mixSlotFirstId(recipe.slots, "character");
    const card = characterId ? getMixMaterial(characterId) : null;
    if (!card || card.kind !== "character") {
        throw new ChatEngineError("特調裡沒有角色卡，裝不滿這一杯。");
    }
    // 使用者的名字：顯式傳入 > 面具材料裡填的（裝配器同規則，這裡快照進對局供介面用）
    const personaId = mixSlotFirstId(recipe.slots, "persona");
    const personaMat = personaId ? getMixMaterial(personaId) : null;
    const personaUserName = personaMat?.kind === "persona" ? personaMat.userName?.trim() : undefined;
    const openingIndex = options?.openingIndex ?? 0;
    // 記住的值的開局初值：全部小票裡宣告過初始值的項（同名先宣告的優先）
    const ticketMats = mixSlotEntries(recipe.slots, "ticket")
        .map((entry) => getMixMaterial(entry.materialId))
        .filter((m): m is MixTicketMaterial => m?.kind === "ticket");
    const session: MixSession = {
        id: createMixId("mixsess"),
        recipe: { ...recipe, slots: { ...recipe.slots } },
        charName: card.charName?.trim() || card.name,
        userName: options?.userName?.trim() || personaUserName || undefined,
        openingIndex,
        turns: [],
        state: initialMixState(ticketMats),
        createdAt: Date.now(),
        updatedAt: Date.now(),
    };
    const assembled = assembleFromSession(session).prompt;
    if (assembled.opening) {
        session.turns.push({
            id: createMixId("mixturn"),
            role: "assistant",
            text: assembled.opening,
            // 開局這一刻機括儲存是空的，照實拍一份：一路回溯到開局就該退回這個空
            //（開局鉤子隨後跑完會覆蓋成它的結果，見 runMixSessionStart）
            mechanismStore: {},
            createdAt: Date.now(),
        });
    }
    saveMixSession(session);
    return session;
}

/**
 * 開局鉤子：建局之後單獨跑一次，讓機括初始化自己的儲存與記住的值。
 * 刻意不塞進 startMixSession——那是同步函式，介面靠它立刻拿到對局跳轉；
 * 鉤子是非同步的，讓它在後臺補一筆，跑完再落庫。跑失敗也不影響開局。
 */
export async function runMixSessionStart(sessionId: string): Promise<void> {
    const session = getMixSession(sessionId);
    if (!session) return;
    const result = await runMechanismHooks(session, "sessionStart", {});
    const latest = getMixSession(sessionId);
    if (!latest) return;
    const nextState = mergeHookState(latest.state ?? {}, result.state);
    const changed = JSON.stringify(nextState) !== JSON.stringify(latest.state ?? {})
        || JSON.stringify(result.store) !== JSON.stringify(latest.mechanismStore ?? {});
    if (!changed) return;
    // 開場白那一輪也蓋一份快照：一路回溯到開局時，取到的就是開局鉤子跑完的樣子
    const turns = latest.turns.map((t, i) => (
        i === 0 && t.role === "assistant" ? { ...t, mechanismStore: result.store } : t
    ));
    saveMixSession({ ...latest, turns, state: nextState, mechanismStore: result.store });
}

/**
 * 收攤鉤子：退出對局時跑一次，順手把這一局的沙盒全收掉。
 * 收攤的返回值只認儲存與記住的值——這時候改正文已經沒有意義了。
 */
export async function runMixSessionEnd(sessionId: string): Promise<void> {
    const session = getMixSession(sessionId);
    if (session) {
        try {
            const result = await runMechanismHooks(session, "sessionEnd", {});
            const latest = getMixSession(sessionId);
            if (latest) {
                saveMixSession({
                    ...latest,
                    state: mergeHookState(latest.state ?? {}, result.state),
                    mechanismStore: result.store,
                });
            }
        } catch {
            // 收攤失敗無所謂，沙盒該收還是要收
        }
    }
    disposeMixSandboxes(sessionId);
    disposeMixTrusted(sessionId);
}

export type MixReplyResult = {
    session: MixSession;
    turn: MixTurn;
    /** 收到一半斷線：這一輪只有前面那段 */
    partial?: boolean;
};

/**
 * 跑一輪機括鉤子。機括這一格是累加型——條件命中的幾件按順序依次跑，
 * 前一件改過的文本會交給後一件繼續加工（跟風味疊加是同一個心智）。
 * 單件出錯、超時、返回垃圾都只是這一件不生效，不影響別的機括，也不影響這一輪生成。
 */
async function runMechanismHooks(
    session: MixSession,
    hook: MixHook,
    input: { text?: string; raw?: string; ticketRaws?: string[]; encoreRaws?: string[]; edited?: boolean; lastReply?: string },
    roster?: MixMechanismMaterial[],
): Promise<{ text?: string; raw?: string; lastReply?: string; notes: string[]; sections: MixHookSection[]; state: MixState; store: Record<string, Record<string, string>>; roster: MixMechanismMaterial[]; wrote: string[] }> {
    // roster：這一輪的機括名單。生效條件一輪只判一次（落杯前那次），之後
    // 由呼叫方原封傳回來——否則小票一更新記住的值，條件在同一輪裡翻臉，
    // 落杯前注入的標記行就沒人回收，原樣漏進正文。
    let mechanisms = roster;
    if (!mechanisms) {
        const { entries } = resolveMixRecipeMaterials(session.recipe);
        const active = pickActiveMixMaterials(entries, buildMixConditionContext(session));
        mechanisms = (active.mechanism ?? []).filter((m): m is MixMechanismMaterial => m.kind === "mechanism");
    }
    const store = { ...(session.mechanismStore ?? {}) };
    // wrote：這一趟真正重新記了賬的機括。呼叫方據此判斷"誰沒記"，別讓它原來的賬被連累
    const out = { text: input.text, raw: input.raw, lastReply: input.lastReply, notes: [] as string[], sections: [] as MixHookSection[], state: {} as MixState, store, roster: mechanisms, wrote: [] as string[] };
    if (!mechanisms.length) return out;
    for (const material of mechanisms) {
        const script = material.script?.trim();
        if (!script) continue;
        const payload: MixHookPayload = {
            hook,
            turnCount: session.turns.length,
            // 狀態給的是當前值疊上前面幾件機括剛寫的——同一輪裡後一件看得見前一件
            state: { ...(session.state ?? {}), ...out.state },
            store: store[material.id] ?? {},
            charName: session.charName,
            userName: session.userName || MIX_DEFAULT_USER_NAME,
            text: out.text,
            // 模型原文（剝塊前）：前一件機括剪過的版本接著給下一件
            raw: out.raw,
            // 最近一條 assistant（落杯前）：前一件機括改過的版本接著給下一件
            lastReply: out.lastReply,
            // 單塊欄位留給老機括指令碼（多塊時給第一塊），全量走 ticketRaws/encoreRaws
            ticketRaw: input.ticketRaws?.[0],
            encoreRaw: input.encoreRaws?.[0],
            ticketRaws: input.ticketRaws,
            encoreRaws: input.encoreRaws,
            edited: input.edited || undefined,
        };
        // 信任模式的機括不進沙盒：鉤子在頁面裡登記過的函式上跑，資料契約一樣
        const result = material.trusted
            ? await runMixTrustedHook(session.id, material.id, hook, payload)
            : await runMixHook(session.id, material.id, script, hook, payload);
        if (typeof result.text === "string") out.text = result.text;
        if (typeof result.raw === "string") out.raw = result.raw;
        if (typeof result.lastReply === "string") out.lastReply = result.lastReply;
        if (result.note) out.notes.push(result.note);
        if (result.sections?.length) out.sections.push(...result.sections);
        if (result.state) out.state = mergeHookState(out.state, result.state);
        if (result.store) { store[material.id] = result.store; out.wrote.push(material.id); }
    }
    return out;
}

/**
 * 落杯前：給機括一次改寫玩家發言、追加臨時提示、改寫最近一條 assistant 訊息的機會。
 * 返回本輪機括名單，出杯後照單回收。lastReply 只在有機括真改了時才返回（沒改就按原樣拼歷史）。
 */
async function runBeforeSendHooks(session: MixSession, text?: string): Promise<{ session: MixSession; text?: string; note?: string; sections: MixHookSection[]; roster: MixMechanismMaterial[]; lastReply?: string }> {
    // 最近一條 assistant 將要發給模型的樣子：與 buildMixMessages 同一口徑（回傳裁決也一樣）
    const lastAssistant = [...session.turns].reverse().find((t) => t.role === "assistant");
    const feedOf = buildFeedResolver(session, sessionTickets(session).filter((t) => t.contract.trim()), sessionEncores(session).filter((e) => e.contract?.trim()));
    const lastReply = lastAssistant ? turnToHistoryContent(lastAssistant, true, feedOf) : undefined;
    const result = await runMechanismHooks(session, "beforeSend", { text, lastReply });
    const next: MixSession = {
        ...session,
        state: mergeHookState(session.state ?? {}, result.state),
        mechanismStore: result.store,
    };
    const rewritten = lastAssistant && typeof result.lastReply === "string" && result.lastReply !== lastReply ? result.lastReply : undefined;
    return { session: next, text: result.text, note: result.notes.join("\n") || undefined, sections: result.sections, roster: result.roster, lastReply: rewritten };
}

/**
 * 剝出來的塊對號入座：先按開標籤裡的名字精確對（多塊輸出的正道），
 * 沒名字/對不上名的按順序補進還空著的位置（單塊老格式、模型忘寫名字）。
 * 塊保持原文順序返回；實在多出來的塊不丟，只是沒有歸屬（渲染退回第一件的皮）。
 */
function matchMixBlocks(blocks: MixExtractedBlock[], mats: { id: string; name: string }[]): MixTurnBlock[] {
    const used = new Set<number>();
    const assigned: (string | undefined)[] = new Array(blocks.length).fill(undefined);
    blocks.forEach((block, i) => {
        const name = block.name?.trim();
        if (!name) return;
        const at = mats.findIndex((m, j) => !used.has(j) && m.name.trim() === name);
        if (at >= 0) { used.add(at); assigned[i] = mats[at].id; }
    });
    blocks.forEach((_, i) => {
        if (assigned[i]) return;
        const at = mats.findIndex((_, j) => !used.has(j));
        if (at >= 0) { used.add(at); assigned[i] = mats[at].id; }
    });
    return blocks.map((block, i) => (assigned[i] ? { id: assigned[i], raw: block.raw } : { raw: block.raw }));
}

/** 落庫前按槽位順序歸位（模型偶爾亂序）；沒歸屬的塊保持相對順序墊在後面 */
function orderMixBlocks(blocks: MixTurnBlock[], mats: { id: string }[]): MixTurnBlock[] {
    if (blocks.length < 2) return blocks;
    const ordered: MixTurnBlock[] = [];
    for (const mat of mats) {
        const found = blocks.find((b) => b.id === mat.id);
        if (found) ordered.push(found);
    }
    for (const block of blocks) {
        if (!ordered.includes(block)) ordered.push(block);
    }
    return ordered;
}

/**
 * 把一份"模型原文"過一遍剝離管線：剝塊 → 對號入座 → 按槽位歸位 → 濾網清洗正文。
 * 出杯與「編輯原始輸出」共用同一條管線——編輯儲存等於拿新原文當一次模型輸出重跑，
 * 剝離與渲染（渲染是塊原文 + 渲染皮現算的）自然全部重來。
 */
function stripMixReply(
    raw: string,
    ticketPool: { id: string; name: string }[],
    encorePool: { id: string; name: string }[],
    filterRules: MixFilterRule[] | undefined,
): { text: string; ticketBlocks: MixTurnBlock[]; encoreBlocks: MixTurnBlock[] } {
    const extracted = extractMixBlocks(raw);
    const ticketBlocks = orderMixBlocks(matchMixBlocks(extracted.tickets, ticketPool), ticketPool);
    const encoreBlocks = orderMixBlocks(matchMixBlocks(extracted.encores, encorePool), encorePool);
    const text = applyMixFilterRules(extracted.text, filterRules?.length ? filterRules : undefined, "context");
    return { text, ticketBlocks, encoreBlocks };
}

/**
 * 用這一輪的塊推進記住的值：每張小票只認自己那塊的原文。
 * 單張小票時沒歸屬的塊也算它的（老格式輸出沒有名字）。
 */
function advanceMixStateWithBlocks(
    prev: MixState | undefined,
    tickets: MixTicketMaterial[],
    blocks: MixTurnBlock[],
): MixState {
    let state: MixState = { ...(prev ?? {}) };
    for (const ticket of tickets) {
        // 只有一張小票時不挑歸屬：塊是誰供的稿都拿來抽值（老格式、退役皮的塊照樣認）
        const block = blocks.find((b) => b.id === ticket.id)
            ?? (tickets.length === 1 ? blocks[0] : undefined);
        state = advanceMixState(state, ticket, block?.raw);
    }
    return state;
}

/**
 * 歷史回傳裁決器：按塊的供稿材料查它的 historyFeed 設定。
 * 材料從方案槽位全量收（不只本輪生效的）——往期塊的供稿材料這一輪可能條件不滿足，
 * 它的設定照樣要認。沒歸屬的塊跟第一件生效材料走（老格式單塊的老行為）。
 */
function buildFeedResolver(session: MixSession, tickets: MixTicketMaterial[], encores: MixEncoreMaterial[]): MixFeedResolver {
    const byId = new Map<string, "latest" | "all" | "none">();
    for (const kind of ["ticket", "encore"] as const) {
        for (const entry of mixSlotEntries(session.recipe.slots, kind)) {
            const mat = getMixMaterial(entry.materialId);
            if (mat?.kind === kind && mat.historyFeed && mat.historyFeed !== "latest") byId.set(mat.id, mat.historyFeed);
        }
    }
    const fallback: Record<"ticket" | "encore", "latest" | "all" | "none"> = {
        ticket: tickets[0]?.historyFeed ?? "latest",
        encore: encores.find((e) => e.contract?.trim())?.historyFeed ?? "latest",
    };
    return (kind, materialId) => (materialId ? byId.get(materialId) ?? "latest" : fallback[kind]);
}

/**
 * 一次生成。給了 onDelta 就走流式：模型吐一段就回調一段，介面能邊寫邊看。
 * 流式隻影響"過程怎麼看"，落庫、拆塊、濾網、機括都還是拿到完整正文之後才做——
 * 半個狀態列塊、寫了一半的標記行都不該被當成結果。
 */
async function runMixGeneration(
    session: MixSession,
    nudge: string | undefined,
    signal?: AbortSignal,
    skipBeforeSend = false,
    onDelta?: (text: string) => void,
    roster?: MixMechanismMaterial[],
    sections?: MixHookSection[],
    lastReply?: string,
    /** 重說：寫成之前不動存檔，失敗、關掉時原本那條還在 */
    deferSave = false,
): Promise<MixReplyResult> {
    const apiConfig = resolveMixApiConfig();
    if (!apiConfig) {
        throw new ChatEngineError("還沒有配置 API 介面，請先到設定裡新增。");
    }
    // 落杯前：這裡覆蓋繼續/重說/編輯後重生成三條路徑（玩家發言那條在 generateMixReply 裡，
    // 因為改寫要發生在發言落庫之前）；這些路徑沒有新發言，機括只能追加臨時提示
    let working = session;
    let extraNote: string | undefined;
    // 機括掛進系統提示詞的段：與 note 一樣只活這一輪，不落庫
    let hookSections = sections;
    // 機括改寫過的最近一條 assistant：同樣只活這一輪，不落庫
    let hookLastReply = lastReply;
    // 本輪機括名單：落杯前判一次條件，出杯後照同一份名單跑回收——
    // 中途小票改了記住的值也不換人，注入過格式要求的機括必須自己收尾
    let turnRoster = roster;
    if (!skipBeforeSend) {
        const before = await runBeforeSendHooks(session);
        working = before.session;
        extraNote = before.note;
        hookSections = before.sections;
        hookLastReply = before.lastReply;
        turnRoster = before.roster;
        if (working !== session && !deferSave) saveMixSession(working);
    }
    const combinedNudge = [nudge, extraNote].filter(Boolean).join("\n\n") || undefined;
    const { prompt: assembled, tickets, encores, active } = assembleFromSession(working, hookSections);
    const messages = buildMixMessages(working, assembled, combinedNudge, buildFeedResolver(working, tickets, encores), hookLastReply);
    const meta = { characterName: working.charName, userName: working.userName || "你" };
    // skipTimestampStrip：特調是"所見即模型所寫"，不走聊天那套幻覺時間戳剝離——
    // 那個剝離器在流式時會扣住尾部 64 字等括號閉合，機括的末尾標記行會整行壓在裡面不出來
    const llmOptions = { appId: MIX_PROMPT_APP_ID, appTags: MIX_PROMPT_TAGS, skipOutputRegex: true, skipTimestampStrip: true, keepPartial: true, signal };
    let raw: string;
    let partial = false;
    if (onDelta) {
        let got = false;
        try {
            const streamed = await sendLLMStreamRequest(apiConfig, null, messages, [], meta, llmOptions, {
                onDelta: (chunk) => { got = true; onDelta(chunk); },
            });
            raw = streamed.content;
            partial = streamed.interrupted === true;
        } catch (error) {
            // 只有這條介面明說不收串流才退回一次性請求；斷線、逾時、額度這些再送一次會多扣一次，照常丟出去
            if (got || signal?.aborted || !isStreamingUnsupportedError(error)) throw error;
            raw = await sendLLMRequest(apiConfig, null, messages, [], meta, llmOptions);
        }
    } else {
        raw = await sendLLMRequest(apiConfig, null, messages, [], meta, llmOptions);
    }
    // 塊對號入座：有契約的小票/尾調才是塊的候選歸屬（純靜態小品不收塊）
    const contractTickets = tickets.filter((t) => t.contract.trim());
    const contractEncores = encores.filter((e) => e.contract?.trim());
    // 濾網「進上下文」模式：拆完塊後清洗正文再入庫，歷史發回模型的就是洗過的。
    // 這一格是累加型，條件命中的幾張濾網按順序串聯清洗。
    const filterRules = (active.filter ?? [])
        .flatMap((m) => (m.kind === "filter" ? m.rules : []));
    // 記賬前底稿：編輯這一輪原文後自動回滾重跑的基準——兩道出杯後鉤子都還沒記賬的那份
    const storeBeforeReply = working.mechanismStore ?? {};
    // 出杯後第一道（剝塊前）：機括拿到原文一個字不少，可以先把自己要模型寫的偽裝塊剪走，
    // 宿主隨後剝塊、存庫、畫卡看到的就是剪過的版本。存的真原文（rawText）仍是模型寫的那份，
    // 編輯/重畫時從它出發再跑一遍這道鉤子，結果一致。
    const rawHook = await runMechanismHooks(working, "rawReply", { raw }, turnRoster);
    working = { ...working, state: mergeHookState(working.state ?? {}, rawHook.state), mechanismStore: rawHook.store };
    const stripped = stripMixReply(typeof rawHook.raw === "string" ? rawHook.raw : raw, contractTickets, contractEncores, filterRules);
    let ticketBlocks = stripped.ticketBlocks;
    const encoreBlocks = stripped.encoreBlocks;
    const text = stripped.text;
    if (!text && !ticketBlocks.length) {
        throw new ChatEngineError("模型沒有給出內容，請再試一次。");
    }
    ticketBlocks = orderMixBlocks(ticketBlocks, contractTickets);
    // 記住的值：用這一輪各張小票自己的塊更新，抽不到的保留上一輪；順帶把結果快照在這一輪上，
    // 回溯/重說/編輯時直接取剩下最後一輪的快照還原。
    const stateFromTicket = advanceMixStateWithBlocks(working.state, contractTickets, ticketBlocks);
    // 出杯後：機括能改正文、能寫記住的值。放在小票抽值之後——機括是最後一道，
    // 它寫的值壓得過小票抽出來的
    const afterHook = await runMechanismHooks(
        { ...working, state: stateFromTicket },
        "afterReply",
        {
            text,
            ticketRaws: ticketBlocks.length ? ticketBlocks.map((b) => b.raw) : undefined,
            encoreRaws: encoreBlocks.length ? encoreBlocks.map((b) => b.raw) : undefined,
        },
        turnRoster,
    );
    const finalText = typeof afterHook.text === "string" ? afterHook.text : text;
    const nextState = mergeHookState(stateFromTicket, afterHook.state);
    const keptTickets = assembled.hasTicket ? ticketBlocks : [];
    const keptEncores = assembled.hasEncore ? encoreBlocks : [];
    const turn: MixTurn = {
        id: createMixId("mixturn"),
        role: "assistant",
        text: finalText,
        // 真原文存檔：機括改寫/摘標記行之前的那份，「編輯原始輸出」展示的就是它
        rawText: raw,
        // 單塊欄位冗餘存第一塊：老讀取路徑與跨版本資料都還認得
        ticketRaw: keptTickets[0]?.raw,
        encoreRaw: keptEncores[0]?.raw,
        ticketRaws: keptTickets.length ? keptTickets : undefined,
        encoreRaws: keptEncores.length ? keptEncores : undefined,
        state: nextState,
        // 這一輪結束時的機括儲存：回溯/重說/撤回回到這裡，不必讓機括自己復位
        mechanismStore: afterHook.store,
        createdAt: Date.now(),
    };
    // 等的時候這一局已經被刪掉：不要讓它跑回來
    if (!getMixSession(session.id)) throw new ChatEngineError("這一局已經刪掉了。");
    const updated: MixSession = {
        ...working,
        turns: trimMixStoreSnapshots([...working.turns, turn]),
        state: nextState,
        mechanismStore: afterHook.store,
        // 記賬前底稿：編輯這一輪原文後自動回滾重跑的基準
        mechanismStorePrev: storeBeforeReply,
        mechanismStorePrevTurn: turn.id,
    };
    saveMixSession(updated);
    return { session: updated, turn, ...(partial ? { partial } : {}) };
}

/** 玩家發言 → 生成回覆 */
export async function generateMixReply(
    sessionId: string,
    userText: string,
    signal?: AbortSignal,
    onUserTurn?: () => void,
    onDelta?: (text: string) => void,
): Promise<MixReplyResult> {
    const current = getMixSession(sessionId);
    if (!current) throw new ChatEngineError("對局不存在。");
    const trimmed = userText.trim();
    if (!trimmed) throw new ChatEngineError("先說點什麼吧。");
    // 落杯前鉤子放在發言落庫之前跑：機括改寫的是玩家這一句本身
    //（比如把「/擲骰」換成一段帶隨機數的指令），落庫的就是改寫後的版本
    const before = await runBeforeSendHooks(current, trimmed);
    const spoken = (before.text ?? trimmed).trim() || trimmed;
    const userTurn: MixTurn = {
        id: createMixId("mixturn"),
        role: "user",
        text: spoken,
        createdAt: Date.now(),
    };
    const withUser: MixSession = { ...before.session, turns: [...before.session.turns, userTurn] };
    saveMixSession(withUser);
    // 落杯前鉤子是 await 的，這句落庫比呼叫方那次「同步回讀」晚一拍，
    // 所以得主動喊一聲：使用者氣泡要在模型回來之前就上屏
    onUserTurn?.();
    // 這條路徑的落杯前已經跑過了，別在 runMixGeneration 裡重複觸發；
    // 名單原封帶過去，出杯後照單回收
    return runMixGeneration(withUser, before.note, signal, true, onDelta, before.roster, before.sections, before.lastReply);
}

/** 本局全部小票材料（記住的值的宣告來源），按槽位順序 */
function sessionTickets(session: MixSession): MixTicketMaterial[] {
    return mixSlotEntries(session.recipe.slots, "ticket")
        .map((entry) => getMixMaterial(entry.materialId))
        .filter((m): m is MixTicketMaterial => m?.kind === "ticket");
}

/** 本局全部尾調材料，按槽位順序 */
function sessionEncores(session: MixSession): MixEncoreMaterial[] {
    return mixSlotEntries(session.recipe.slots, "encore")
        .map((entry) => getMixMaterial(entry.materialId))
        .filter((m): m is MixEncoreMaterial => m?.kind === "encore");
}

/**
 * 機括儲存逐輪快照的保留輪數。
 * 儲存桶單件上限 100KB，逐輪全留會把對局存檔撐爆；只留最近這麼多輪，
 * 成本與對局長度無關（30 × 實際桶大小，通常幾十 KB 封頂）。
 */
export const MIX_STORE_SNAPSHOT_TURNS = 30;

/** 落庫前修剪：只保留最近 N 份機括儲存快照，更早的刪掉 */
function trimMixStoreSnapshots(turns: MixTurn[]): MixTurn[] {
    let kept = 0;
    let cutAt = -1;
    for (let i = turns.length - 1; i >= 0; i -= 1) {
        if (!turns[i].mechanismStore) continue;
        kept += 1;
        if (kept > MIX_STORE_SNAPSHOT_TURNS) { cutAt = i; break; }
    }
    if (cutAt < 0) return turns;
    return turns.map((t, i) => (i <= cutAt && t.mechanismStore ? { ...t, mechanismStore: undefined } : t));
}

/**
 * 取這一串輪次末尾的機括儲存快照。
 * 修剪永遠從最舊的刪起，所以"有快照的輪次"是連續的一段字尾——往回找不到快照，
 * 就是真的沒留（老對局，或回溯得比保留視窗還早），返回 null 讓呼叫方維持現狀。
 */
function lastMixStoreSnapshot(turns: MixTurn[]): Record<string, Record<string, string>> | null {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
        const snapshot = turns[i].mechanismStore;
        if (snapshot) return { ...snapshot };
    }
    return null;
}

/**
 * 現存最早的一份機括儲存快照。
 * 回溯到保留視窗之外時用它——那一輪當時的樣子已經沒了，但退到現存最早的那份
 * （約 MIX_STORE_SNAPSHOT_TURNS 輪前）總好過讓機括停在被丟掉的未來上。
 */
function firstMixStoreSnapshot(turns: MixTurn[]): Record<string, Record<string, string>> | null {
    for (let i = 0; i < turns.length; i += 1) {
        const snapshot = turns[i].mechanismStore;
        if (snapshot) return { ...snapshot };
    }
    return null;
}

/**
 * 截斷歷史之後把記住的值與機括儲存一起退回去：各取剩下最後一輪的快照。
 * 不做這一步的話，回溯三輪重打，好感度還停在被丟掉的那個未來上，
 * 機括面板裡也還留著那三輪記下的東西。
 */
function withRolledBackState(session: MixSession, turns: MixTurn[]): MixSession {
    const initial = initialMixState(sessionTickets(session));
    // 記住的值全刪光退回開局初值。機括儲存：目標輪次之內有快照就精確退回；
    // 目標比保留視窗還早，就退到現存最早的那份（能退多遠退多遠）。
    // 一份快照都沒有（更新前的老對局）才維持現狀——沒記過的東西造不出來，
    // 而清空會把玩家在面板裡手寫的內容一起抹掉。
    const store = lastMixStoreSnapshot(turns) ?? firstMixStoreSnapshot(session.turns);
    return {
        ...session,
        turns,
        state: rollbackMixState(turns, initial),
        mechanismStore: store ?? session.mechanismStore,
    };
}

/** 重說：重新生成最後一條 assistant 回覆（開場白除外）；寫成了才換掉原本那條 */
export async function rerollMixReply(sessionId: string, signal?: AbortSignal, onDelta?: (text: string) => void): Promise<MixReplyResult> {
    const current = getMixSession(sessionId);
    if (!current) throw new ChatEngineError("對局不存在。");
    const last = current.turns[current.turns.length - 1];
    if (!last || last.role !== "assistant" || current.turns.length <= 1) {
        throw new ChatEngineError("現在沒有可以重說的回覆。");
    }
    const trimmedSession = withRolledBackState(current, current.turns.slice(0, -1));
    const beforeLast = trimmedSession.turns[trimmedSession.turns.length - 1];
    // 上一條也是 assistant（繼續產生的），補一個不落庫的推進指令避免連續 assistant 訊息
    const nudge = beforeLast?.role === "assistant"
        ? "（請接著上文繼續推進劇情，換一個寫法，不要重複。）"
        : undefined;
    return runMixGeneration(trimmedSession, nudge, signal, false, onDelta, undefined, undefined, undefined, true);
}

/** 繼續：不發言，讓角色接著寫（推進指令不落庫） */
export async function continueMix(sessionId: string, signal?: AbortSignal, onDelta?: (text: string) => void): Promise<MixReplyResult> {
    const current = getMixSession(sessionId);
    if (!current) throw new ChatEngineError("對局不存在。");
    return runMixGeneration(current, "（請接著上文繼續推進劇情，直接續寫，不要重複已寫過的內容。）", signal, false, onDelta);
}

/**
 * 還沒開口的對局：進來時用當前角色卡重取開場白。
 *
 * 開場白是建局那一刻寫進 turns[0] 的一條訊息，不是對材料的引用——所以作者改完卡
 * 回到對局，看到的還是舊的那句。這裡只在「這一局玩家一個字都還沒說」時重取：
 * 已經聊過的對局絕不動，那是真實歷史，改了介面就和發給模型的上下文對不上。
 *
 * 返回是否真的換了，呼叫方據此決定要不要提示一句。
 */
export function refreshMixOpening(sessionId: string): { session: MixSession; changed: boolean } | null {
    const current = getMixSession(sessionId);
    if (!current) return null;
    const onlyOpening = current.turns.length === 1 && current.turns[0].role === "assistant";
    if (!onlyOpening) return { session: current, changed: false };
    let fresh: string;
    try {
        fresh = assembleFromSession(current).prompt.opening;
    } catch {
        // 卡被刪了之類：留著原來那句，別把開場白弄沒
        return { session: current, changed: false };
    }
    if (!fresh.trim() || fresh === current.turns[0].text) return { session: current, changed: false };
    const updated: MixSession = {
        ...current,
        turns: [{ ...current.turns[0], text: fresh }],
        updatedAt: Date.now(),
    };
    saveMixSession(updated);
    return { session: updated, changed: true };
}

/** 回溯到某條訊息：保留它，刪除其後的全部內容 */
export function truncateMixAfterTurn(sessionId: string, turnId: string): MixSession {
    const current = getMixSession(sessionId);
    if (!current) throw new ChatEngineError("對局不存在。");
    const idx = current.turns.findIndex((t) => t.id === turnId);
    if (idx < 0) throw new ChatEngineError("訊息不存在。");
    const updated = withRolledBackState(current, current.turns.slice(0, idx + 1));
    saveMixSession(updated);
    return updated;
}

/**
 * 編輯某條訊息並刪除其後的全部內容。
 * assistant 輪編輯的是"原始輸出"（含 [狀態列]/[小劇場] 塊）——儲存時重新剝塊解析，
 * 模型輸出掉了格式也能手動修好重渲染；玩家發言仍是純文本。
 * 編輯的是玩家發言時，呼叫方應隨後用 regenerateMixTail 重新生成回覆。
 */
/**
 * 對本局歷史重跑「進上下文」濾網：把每一輪 AI 正文按當前配方里生效的規則再洗一遍。
 * 進上下文的濾網只在回覆入庫那一刻洗，中途新加或改了規則，舊輪次不會回頭洗——
 * 這裡補這一手。只動 text（存的和發回模型的都是它），不碰 rawText：原始輸出留著，
 * 之後再編輯看到的仍是模型的原話。規則的生效條件按"那一輪之前的歷史"重建現場判。
 * 返回洗動了幾輪，好讓介面說清楚發生了什麼。
 */
export function rerunMixFilters(sessionId: string): { changed: number; total: number; rules: number } {
    const session = getMixSession(sessionId);
    if (!session) throw new ChatEngineError("對局不存在。");
    const entries = resolveMixRecipeMaterials(session.recipe).entries;
    let changed = 0;
    let total = 0;
    let rules = 0;
    const turns = session.turns.map((turn, idx) => {
        if (turn.role !== "assistant" || !turn.text) return turn;
        total += 1;
        const before = session.turns.slice(0, idx);
        const active = pickActiveMixMaterials(entries, buildMixConditionContext(withRolledBackState(session, before)));
        const filterRules = (active.filter ?? []).flatMap((m) => (m.kind === "filter" ? m.rules : []));
        rules = Math.max(rules, filterRules.filter((r) => r.mode === "context" && r.find).length);
        const next = applyMixFilterRules(turn.text, filterRules.length ? filterRules : undefined, "context");
        if (next === turn.text) return turn;
        changed += 1;
        return { ...turn, text: next };
    });
    if (changed > 0) saveMixSession({ ...session, turns });
    return { changed, total, rules };
}

export function editMixTurn(sessionId: string, turnId: string, newText: string): MixSession {
    const current = getMixSession(sessionId);
    if (!current) throw new ChatEngineError("對局不存在。");
    const idx = current.turns.findIndex((t) => t.id === turnId);
    if (idx < 0) throw new ChatEngineError("訊息不存在。");
    const trimmed = newText.trim();
    if (!trimmed) throw new ChatEngineError("訊息不能為空。");
    const kept = current.turns.slice(0, idx);
    let edited: MixTurn;
    if (current.turns[idx].role === "assistant") {
        // 塊歸屬候選：這一輪原本的供稿材料在前（換過裝的舊輪編輯後皮不跑偏），
        // 再補當前槽位裡的材料（編輯時條件現場已不可考，名字對得上就認）
        const tickets = sessionTickets(current).filter((t) => t.contract.trim());
        const encores = sessionEncores(current).filter((e) => e.contract?.trim());
        const withPrior = (prior: { id?: string }[], mats: { id: string; name: string }[]) => {
            const pool: { id: string; name: string }[] = [];
            for (const block of prior) {
                if (!block.id || pool.some((p) => p.id === block.id)) continue;
                pool.push({ id: block.id, name: getMixMaterial(block.id)?.name ?? "" });
            }
            for (const mat of mats) {
                if (!pool.some((p) => p.id === mat.id)) pool.push(mat);
            }
            return pool;
        };
        // 編輯儲存 = 拿新原文當一次模型輸出重跑剝離管線（濾網也過，與出杯同一口徑）。
        // 濾網條件按"這一輪之前的歷史 + 回滾後的記住的值"重建的現場判——
        // 與真實出杯時判條件看到的現場同構（出杯時回覆也還不存在）。
        const rolled = withRolledBackState(current, kept);
        const activeNow = pickActiveMixMaterials(
            resolveMixRecipeMaterials(current.recipe).entries,
            buildMixConditionContext(rolled),
        );
        const filterRules = (activeNow.filter ?? []).flatMap((m) => (m.kind === "filter" ? m.rules : []));
        const stripped = stripMixReply(
            trimmed,
            withPrior(mixTurnTicketBlocks(current.turns[idx]), tickets),
            withPrior(mixTurnEncoreBlocks(current.turns[idx]), encores),
            filterRules,
        );
        edited = {
            ...current.turns[idx],
            text: stripped.text,
            // 編輯後的正文就是新的"原始輸出"：下次再編輯看到的還是這一份，
            // 機括標記行可往返改（本局帶鉤子機括時，呼叫方隨後會跑 runMixEditSync 收數摘行）
            rawText: trimmed,
            ticketRaw: stripped.ticketBlocks[0]?.raw,
            encoreRaw: stripped.encoreBlocks[0]?.raw,
            ticketRaws: stripped.ticketBlocks.length ? stripped.ticketBlocks : undefined,
            encoreRaws: stripped.encoreBlocks.length ? stripped.encoreBlocks : undefined,
            // 換裝戳作廢：編輯後的塊自帶歸屬，舊戳留著會把渲染指錯皮
            ticketId: undefined,
            encoreId: undefined,
            // 狀態列被手工改過，這一輪的快照要按新原文重算，否則數字和介面對不上
            state: advanceMixStateWithBlocks(rolled.state, tickets, stripped.ticketBlocks),
        };
    } else {
        edited = { ...current.turns[idx], text: trimmed };
    }
    // 後面的輪次：每一輪的原文都在，就照原樣留著——呼叫方隨後跑 runMixEditSync
    // 把這一輪連同後面每一輪按原文重畫一遍（"換掉這一筆，後面的筆重畫"）。
    // 重畫不了（後面有更新前的老輪次沒存原文，或這一輪之前沒留快照）才截掉：
    // 它們的記住的值與機括儲存都是從這一輪累積算出來的，重算不了就只能作廢。
    const later = canReplayMixFrom(current, idx) ? current.turns.slice(idx + 1) : [];
    const updated = withRolledBackState(current, [...kept, edited, ...later]);
    saveMixSession(updated);
    return updated;
}

/**
 * 面板裡手改了某件機括的儲存：寫進對局，同時記在當前這一輪上。
 * 記這一筆是為了重畫——編輯早先某一輪會把後面每一輪按原文重跑，走到這一輪時
 * 拿這份手改再蓋一次，玩家親手定的事實不會被重畫沖掉。
 */
export function recordMixPanelStore(
    session: MixSession,
    materialId: string,
    bucket: Record<string, string>,
): MixSession {
    const store = { ...(session.mechanismStore ?? {}), [materialId]: bucket };
    let at = -1;
    for (let i = session.turns.length - 1; i >= 0; i -= 1) {
        if (session.turns[i].role === "assistant") { at = i; break; }
    }
    if (at < 0) return { ...session, mechanismStore: store };
    const turns = [...session.turns];
    turns[at] = {
        ...turns[at],
        mechanismStore: store,
        mechanismStoreEdits: { ...(turns[at].mechanismStoreEdits ?? {}), [materialId]: bucket },
    };
    return { ...session, turns, mechanismStore: store };
}

/**
 * 編輯某一輪後，能不能把它和它之後的每一輪按原文重畫一遍。
 * 要兩個條件：這一輪之前留著快照（起跑點），後面每一輪都存著原文（筆怎麼畫的）。
 */
export function canReplayMixFrom(session: MixSession, idx: number): boolean {
    if (idx < 0 || idx >= session.turns.length) return false;
    if (session.turns[idx].role !== "assistant") return false;
    if (!lastMixStoreSnapshot(session.turns.slice(0, idx))) return false;
    // 這一輪自己的原文由 editMixTurn 現寫，不在這裡要求
    return session.turns.every((t, i) => i <= idx || t.role !== "assistant" || typeof t.rawText === "string");
}

/**
 * 編輯某一輪之後的機括補跑。
 *
 * 每一輪的原文都存著，所以能把這一輪連同它之後的每一輪按順序重跑一遍——
 * 相當於"把這一筆換掉，後面的筆照原樣重畫"，一條訊息都不用刪（→ "replayed"）。
 * 面板裡手改過的桶記在它發生的那一輪上（mechanismStoreEdits），重畫走到那一輪時
 * 照樣再蓋一次：手改始終壓過重畫的結果，不會被沖掉。
 *
 * 重畫不了（這一輪之前沒留快照，或後面有更新前的老輪次沒存原文）就退回老辦法，
 * 只重跑這一輪（→ "appended"；呼叫方那邊相應地把後文截掉）。
 *
 * 補跑名單是本局全部帶指令碼的機括，不判生效條件：生成時名單是落杯前判一次、出杯後
 * 照單回收，那份名單事後沒留下，現場也早變了（關鍵詞看的是不同的最近幾輪，
 * 「隨機 N%」重判必然翻臉）。重判等於換一份名單——漏掉的那件，它當初注入正文的
 * 標記行就再也沒人回收。標記行只有寫它的機括認得，所以寧可全員過一遍。
 */
export async function runMixEditSync(sessionId: string, turnId: string): Promise<"replayed" | "appended" | false> {
    const session = getMixSession(sessionId);
    if (!session) return false;
    const idx = session.turns.findIndex((t) => t.id === turnId);
    if (idx < 0 || session.turns[idx].role !== "assistant") return false;
    const roster = mixSlotEntries(session.recipe.slots, "mechanism")
        .map((entry) => getMixMaterial(entry.materialId))
        .filter((m): m is MixMechanismMaterial => m?.kind === "mechanism" && Boolean(m.script?.trim()));

    const replay = canReplayMixFrom(session, idx);
    const allTickets = sessionTickets(session);
    const tickets = allTickets.filter((t) => t.contract.trim());
    const encores = sessionEncores(session).filter((e) => e.contract?.trim());
    // 塊歸屬候選：那一輪原本的供稿材料在前，再補當前槽位裡的（同 editMixTurn）
    const poolOf = (prior: { id?: string }[], mats: { id: string; name: string }[]) => {
        const pool: { id: string; name: string }[] = [];
        for (const block of prior) {
            if (!block.id || pool.some((p) => p.id === block.id)) continue;
            pool.push({ id: block.id, name: getMixMaterial(block.id)?.name ?? "" });
        }
        for (const mat of mats) {
            if (!pool.some((p) => p.id === mat.id)) pool.push(mat);
        }
        return pool;
    };
    const before = session.turns.slice(0, idx);
    const filterRules = (pickActiveMixMaterials(
        resolveMixRecipeMaterials(session.recipe).entries,
        buildMixConditionContext(withRolledBackState(session, before)),
    ).filter ?? []).flatMap((m) => (m.kind === "filter" ? m.rules : []));

    // 起跑點：重畫從這一輪之前那份快照起；快照沒留就試記賬前底稿；都沒有就在當前儲存上補記
    let store = (replay ? lastMixStoreSnapshot(before) : null)
        ?? (session.mechanismStorePrevTurn === turnId ? session.mechanismStorePrev ?? null : null)
        ?? { ...(session.mechanismStore ?? {}) };
    let state = rollbackMixState(before, initialMixState(allTickets));
    const turns = [...session.turns];
    const last = replay ? turns.length - 1 : idx;

    for (let i = idx; i <= last; i += 1) {
        const turn = turns[i];
        if (turn.role !== "assistant") continue;
        // 每一輪都從真原文出發重來一遍：先跑剝塊前鉤子（機括剪走自己的偽裝塊），再剝塊。
        // 被編輯的這一輪 editMixTurn 儲存時已同步剝過一次（那一刻跑不了非同步鉤子），這裡照樣重來，
        // 沒留真原文的老輪次才退回用它已剝好的結果。
        const here = { ...session, turns: turns.slice(0, i), state, mechanismStore: store };
        const rawHook = turn.rawText !== undefined
            ? await runMechanismHooks(here, "rawReply", { raw: turn.rawText, edited: true }, roster)
            : null;
        if (rawHook) { state = mergeHookState(state, rawHook.state); store = rawHook.store; }
        const stripped = turn.rawText !== undefined
            ? stripMixReply(
                typeof rawHook?.raw === "string" ? rawHook.raw : turn.rawText,
                poolOf(mixTurnTicketBlocks(turn), tickets),
                poolOf(mixTurnEncoreBlocks(turn), encores),
                filterRules,
            )
            : i === idx
                ? { text: turn.text, ticketBlocks: mixTurnTicketBlocks(turn), encoreBlocks: mixTurnEncoreBlocks(turn) }
                : stripMixReply(turn.text, poolOf(mixTurnTicketBlocks(turn), tickets), poolOf(mixTurnEncoreBlocks(turn), encores), filterRules);
        const ticketRaws = stripped.ticketBlocks.map((b) => b.raw);
        const encoreRaws = stripped.encoreBlocks.map((b) => b.raw);
        const result = await runMechanismHooks(
            { ...here, state, mechanismStore: store },
            "afterReply",
            {
                text: stripped.text,
                ticketRaws: ticketRaws.length ? ticketRaws : undefined,
                encoreRaws: encoreRaws.length ? encoreRaws : undefined,
                edited: true,
            },
            roster,
        );
        // 這一趟沒重新記賬的機括保留它原來的賬，不跟著起跑點一起退回去——鉤子出錯、
        // 超時、或者自己決定這一輪不記，都不該讓面板上已有的內容憑空消失。
        const next = { ...result.store };
        const wrote = [...(rawHook?.wrote ?? []), ...result.wrote];
        for (const [id, bucket] of Object.entries(turn.mechanismStore ?? session.mechanismStore ?? {})) {
            if (!wrote.includes(id)) next[id] = bucket;
        }
        // 面板手改過的桶：走到它發生的那一輪就再蓋一次，手改永遠是權威
        Object.assign(next, turn.mechanismStoreEdits ?? {});
        state = mergeHookState(advanceMixStateWithBlocks(state, tickets, stripped.ticketBlocks), result.state);
        store = next;
        turns[i] = {
            ...turn,
            text: typeof result.text === "string" ? result.text : stripped.text,
            ticketRaw: stripped.ticketBlocks[0]?.raw,
            encoreRaw: stripped.encoreBlocks[0]?.raw,
            ticketRaws: stripped.ticketBlocks.length ? stripped.ticketBlocks : undefined,
            encoreRaws: stripped.encoreBlocks.length ? stripped.encoreBlocks : undefined,
            state,
            mechanismStore: store,
        };
    }

    // 鉤子是非同步的，落庫前重讀一遍：這期間玩家動過歷史（回溯、又編輯一條）就整趟作廢，
    // 別把算了一半的舊賬蓋上去
    const latest = getMixSession(sessionId);
    if (!latest || latest.turns.length !== turns.length) return false;
    if (latest.turns.some((t, i) => t.id !== turns[i].id)) return false;
    const tail = turns[turns.length - 1];
    saveMixSession({
        ...latest,
        turns: trimMixStoreSnapshots(turns),
        state: tail?.state ?? latest.state,
        mechanismStore: tail?.mechanismStore ?? latest.mechanismStore,
    });
    return replay ? "replayed" : "appended";
}

/** 對當前歷史直接生成回覆（編輯玩家發言後的重新生成） */
export async function regenerateMixTail(sessionId: string, signal?: AbortSignal, onDelta?: (text: string) => void): Promise<MixReplyResult> {
    const current = getMixSession(sessionId);
    if (!current) throw new ChatEngineError("對局不存在。");
    return runMixGeneration(current, undefined, signal, false, onDelta);
}

/** 撤回最後一輪：刪掉最後一條玩家發言及其後的全部回覆 */
export function undoMixLastRound(sessionId: string): MixSession {
    const current = getMixSession(sessionId);
    if (!current) throw new ChatEngineError("對局不存在。");
    let lastUserIdx = -1;
    for (let i = current.turns.length - 1; i >= 0; i -= 1) {
        if (current.turns[i].role === "user") { lastUserIdx = i; break; }
    }
    if (lastUserIdx < 0) throw new ChatEngineError("還沒有可以撤回的發言。");
    const updated = withRolledBackState(current, current.turns.slice(0, lastUserIdx));
    saveMixSession(updated);
    return updated;
}
