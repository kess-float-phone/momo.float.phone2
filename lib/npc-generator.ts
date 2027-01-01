// lib/npc-generator.ts
// 「生成配角」：為指定角色 AI 生成一批同世界觀的配角（數量使用者可選），
// 每個產出完整角色卡（與主角同規格）+ 簡量人設 + 雙向關係標籤。
//
// 刻意不走預設系統組裝（simpleLLMCall + 程式碼手動組提示詞）：這是結構化的
// 工具任務，使用者聊天預設裡的角色扮演指令、文風要求、正則後處理都會汙染
// 標籤格式輸出。API 配置仍沿用角色的聊天繫結（只取 config，不取預設/正則）。

import { forSharedScene } from "./memory-private-scale";
import { withPlainTaiwan } from "./tone-rule";
import { simpleLLMCall } from "./api-helpers";
import { noticeLlmCut } from "./llm-cut";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { restedBlock } from "./rested-topics";
import { createCharacter, loadCharacters, saveCharacters } from "./character-storage";
import {
    addCharacterWorldRelation,
    getCharacterWorldGroupId,
    getVisibleMomentCommentsForCharacter,
    getVisibleMomentLikesForCharacter,
    isUnnamedWorld,
    loadCharacterWorldGroups,
    moveCharacterToWorld,
    uniqueCharacterRelations,
} from "./character-world-storage";
import { normalizeContactName } from "./contact-card";
import { CharacterGoneError, assertCharacterHere, isCharacterGone } from "./gone";
import { loadMomentsConfig, saveMomentsConfig, loadMomentPosts, loadMomentComments } from "./moments-storage";
import { setAutoPostEnabledPatch } from "./moments-autopost";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import type { Character } from "./character-types";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";
import { clipText } from "./clip-text";

export type GeneratedSupportingCharacter = {
    name: string;
    persona: string;
    personality: string;
    briefPersona: string;
    /** 新配角是目標角色的什麼人（如：同事） */
    relationLabel: string;
    /** 目標角色是新配角的什麼人（如：上司） */
    reverseRelationLabel: string;
};

export const NPC_GENERATE_MAX_COUNT = 5;

const NPC_TAGS = "名字|人設|性格|簡介|關係|反向關係|配角";

function extractTag(text: string, tag: string): string {
    const match = text.match(new RegExp(`\\[${tag}\\]\\s*([\\s\\S]*?)\\s*(?:\\[\\/|\\[(?:${NPC_TAGS})\\]|$)`));
    return match?.[1]?.trim() ?? "";
}

function parseOneBlock(block: string): GeneratedSupportingCharacter | null {
    const name = extractTag(block, "名字");
    const persona = extractTag(block, "人設");
    if (!name || !persona) return null;
    return {
        name,
        persona,
        personality: extractTag(block, "性格"),
        briefPersona: extractTag(block, "簡介"),
        relationLabel: extractTag(block, "關係"),
        reverseRelationLabel: extractTag(block, "反向關係"),
    };
}

/** 人設寫完了沒：有收尾，或後面已經接著別的欄位。欄位的先後不一定，只看人設後面 */
function isPersonaFinished(block: string): boolean {
    return new RegExp(`\\[人設\\][\\s\\S]*?\\[(?:\\/人設|${NPC_TAGS})\\]`).test(block);
}

/** 世界上下文：世界觀描述 + 同世界全部角色名（不受「未配置世界觀則為空」的門檻影響，
 *  保證 LLM 永遠知道已有哪些角色，防重名/定位撞車）+ 關係圖 + 一跳角色簡介。 */
function buildWorldContext(character: Character): string {
    const characters = loadCharacters();
    const nameById = new Map(characters.map(c => [c.id, c.name || "未命名"]));
    const briefById = new Map(characters.map(c => [c.id, c.briefPersona?.trim() || ""]));
    const group = loadCharacterWorldGroups().find(g => g.memberIds.includes(character.id));

    const lines: string[] = [];
    if (group) {
        if (!isUnnamedWorld(group)) lines.push(`世界觀：${group.name}`);
        if (group.description.trim()) lines.push(`世界觀描述：${group.description.trim()}`);
        const memberNames = group.memberIds
            .map(id => nameById.get(id))
            .filter((name): name is string => Boolean(name));
        if (memberNames.length > 0) lines.push(`同世界已有角色（新配角不得與他們重名或定位重複）：${memberNames.join("、")}`);
        for (const relation of uniqueCharacterRelations(group.relations)) {
            const fromName = nameById.get(relation.fromCharacterId);
            const toName = nameById.get(relation.toCharacterId);
            if (fromName && toName) lines.push(`${fromName}是${toName}的${relation.label}。`);
        }
        // 與目標角色拉過線的角色附上簡量人設，便於新配角與他們呼應
        const counterpartIds = new Set<string>();
        for (const relation of group.relations) {
            if (relation.fromCharacterId === character.id) counterpartIds.add(relation.toCharacterId);
            else if (relation.toCharacterId === character.id) counterpartIds.add(relation.fromCharacterId);
        }
        for (const id of counterpartIds) {
            const brief = briefById.get(id);
            if (brief) lines.push(`${nameById.get(id)}的簡介：${brief}`);
        }
    }
    return lines.join("\n");
}

type GenerationOptions = {
    count: number;
    hint: string;
    /** 鎖定名字：為聊天名片裡 AI 提到的特定人物建檔時使用 */
    fixedName?: string;
    /** 推薦語境：名片訊息前後的對話摘錄，生成的人設必須與其自洽 */
    chatContext?: string;
};

/** 目標角色最近的朋友圈動態 + 評論區：出現過的路人名字（一次性 NPC）是最好的建檔素材 */
function buildMomentsContext(character: Character, maxPosts = 6, maxChars = 1600): string {
    try {
        const characters = loadCharacters();
        const nameById = new Map(characters.map(c => [c.id, c.name || "未命名"]));
        const posts = loadMomentPosts()
            .filter(post => post.authorType === "character" && post.authorId === character.id)
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
            .slice(0, maxPosts);
        if (posts.length === 0) return "";

        const lines: string[] = [];
        for (const post of posts) {
            const content = clipText((post.content || "").trim(), 120);
            if (content) lines.push(`動態：${content}`);
            const likeNames = getVisibleMomentLikesForCharacter(post, character.id, post.likes)
                .map(like => like.authorType === "user" ? "使用者" : like.authorType === "npc" ? like.authorName : nameById.get(like.authorId))
                .filter((name): name is string => Boolean(name));
            if (likeNames.length > 0) lines.push(`  按讚：${likeNames.join("、")}`);
            for (const comment of getVisibleMomentCommentsForCharacter(post, character.id, loadMomentComments(post.id)).slice(0, 6)) {
                const author = comment.authorType === "user"
                    ? "使用者"
                    : comment.authorType === "npc"
                        ? (comment.authorName || "路人")
                        : (nameById.get(comment.authorId) || "路人");
                const text = clipText((comment.content || "").trim(), 60);
                if (text) lines.push(`  ${author} 評論：${text}`);
            }
        }
        let context = lines.join("\n");
        if (context.length > maxChars) context = clipText(context, maxChars);
        return context;
    } catch {
        return "";
    }
}

function buildSystemPrompt(character: Character, worldContext: string, coreMemories: string, longTermMemories: string, options: GenerationOptions): string {
    const sections: string[] = [];
    sections.push(`你是角色檔案助手。以下是角色「${character.name}」的資料，請為TA生成配角（同一世界觀中的次要人物），用於豐富TA的人際圈。`);
    sections.push(`【角色設定】\n${character.persona || "（暫無）"}`);
    if (character.personality?.trim()) sections.push(`【性格】\n${character.personality.trim()}`);
    if (coreMemories) sections.push(`【核心記憶】\n${coreMemories}`);
    if (longTermMemories) sections.push(`【相關長期記憶】\n${longTermMemories}`);
    if (worldContext) sections.push(`【世界觀與人際】\n${worldContext}`);
    const momentsContext = buildMomentsContext(character);
    if (momentsContext) sections.push(`【「${character.name}」最近的朋友圈（含評論區出現過的人）】\n${momentsContext}`);
    if (options.chatContext?.trim()) {
        sections.push(`【推薦語境（「${character.name}」與使用者的最近對話摘錄）】\n${options.chatContext.trim()}`);
    }
    const rules = [
        "生成要求：",
        `- 配角要與「${character.name}」的世界觀、生活圈自然契合；不得與已有角色重名或定位重複`,
        "- 優先呼應角色的記憶與經歷：記憶或朋友圈裡出現過、但「同世界已有角色」名單裡沒有的人（某位同事、舊友、家人、常來評論的路人）是最好的配角素材——直接沿用其名字與已透露的資訊建檔",
        "- 所有內容用台灣繁體中文寫，用詞照台灣習慣",
        "- 人設完整但節制：TA 是配角，不是另一位主角，不要寫成天命之子",
    ];
    if (options.fixedName) {
        rules.push(`- 本次只生成一位配角，名字必須是「${options.fixedName}」，不得更改`);
        rules.push(`- 人設必須與上方對話摘錄中透露的關於「${options.fixedName}」的資訊完全自洽（身份、關係、提到過的事實都要吻合）`);
    } else {
        rules.push("- 一次生成多位時，彼此的身份定位、性格類型要錯開，不要同質化");
    }
    rules.push("- 若使用者訊息中有補充要求，優先滿足");
    sections.push(rules.join("\n"));
    sections.push([
        "每位配角用 [配角]…[/配角] 包裹，內部嚴格按以下標籤輸出，每個標籤都必填，標籤外不要輸出任何其他內容：",
        "[配角]",
        "[名字]配角姓名[/名字]",
        "[人設]完整角色卡：身份背景、外貌、性格、說話風格、習慣癖好，300~600字[/人設]",
        "[性格]一句話性格概括[/性格]",
        "[簡介]100~200字第三人稱簡量人設，供其他角色瞭解TA時注入使用，只寫別人可感知的資訊[/簡介]",
        `[關係]TA是${character.name}的什麼人，2~6字，如：同事、損友、親妹妹[/關係]`,
        `[反向關係]${character.name}是TA的什麼人，2~6字[/反向關係]`,
        "[/配角]",
    ].join("\n"));
    return sections.join("\n\n");
}

async function runGeneration(
    targetCharacterId: string,
    options: GenerationOptions,
): Promise<GeneratedSupportingCharacter[]> {
    const character = loadCharacters().find(c => c.id === targetCharacterId);
    if (!character) throw new Error("目標角色不存在。");
    const { hint } = options;
    const safeCount = Math.min(Math.max(1, Math.round(options.count) || 1), NPC_GENERATE_MAX_COUNT);

    // API 配置沿用角色的聊天繫結（只取 config；預設/正則一概不用）
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, targetCharacterId, "chat");
    if (!slot.apiConfigId) throw new Error(NO_API_MESSAGE);
    const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
    if (!apiConfig) throw new Error(BOUND_API_GONE_MESSAGE);

    // 記憶：核心記憶全量；長期記憶按「人際關係/生活圈 + 使用者要求」檢索。
    // 檢索失敗降級為不注入，不阻斷生成。
    let coreMemories = "";
    let longTermMemories = "";
    try {
        const memConfig = loadMemoryConfig();
        const retrievalContext = `${character.name}的人際關係、家人、朋友、同事與生活圈。${hint.trim()}`;
        const [coreResults, longTermResults] = await Promise.all([
            retrieveCoreMemoriesForPrompt(targetCharacterId, memConfig).then(forSharedScene), // 配角是另一個人，不寫進兩個人私下的事
            retrieveMemoriesForPrompt(targetCharacterId, retrievalContext, memConfig).then(forSharedScene),
        ]);
        coreMemories = formatCoreMemories(coreResults);
        longTermMemories = formatLongTermMemories(longTermResults);
    } catch (err) {
        console.warn("[NpcGenerator] memory retrieval failed:", err);
    }

    const systemPrompt = buildSystemPrompt(character, buildWorldContext(character), coreMemories, longTermMemories, options);
    const trimmedHint = hint.trim();
    const userPrompt = options.fixedName
        ? `請為對話中提到的「${options.fixedName}」生成完整檔案。${trimmedHint}`
        : `本次請生成 ${safeCount} 位配角。${trimmedHint}`;

    const userLabel = resolveUserIdentity(targetCharacterId, "chat")?.name?.trim() || "使用者";
    // 讀記憶的時候可能被刪了：不把他的設定和記憶送出去
    assertCharacterHere(targetCharacterId);
    const result = await simpleLLMCall(
        apiConfig,
        [
            { role: "system", content: [systemPrompt, restedBlock([character], userLabel, [hint])].filter(Boolean).join("\n\n") },
            { role: "user", content: withPlainTaiwan(userPrompt) },
        ],
        // 每位配角約 600~900 token；思考模型還會先燒隱藏思考 token，
        // 上限不足會 finishReason=length 且正文為空——按數量給足餘量
        { temperature: 0.85, max_tokens: Math.max(8192, safeCount * 2000) },
    );

    assertCharacterHere(targetCharacterId);
    if (result.error || !result.content) {
        throw new Error(result.error || "模型返回了空內容，請重試。");
    }
    const text = result.content.trim();

    // 多塊解析：[配角]…[/配角] 重複出現；相容無外層包裹的單個配角輸出
    // 漏寫收尾時到下一位為止：不會少一位，也不會把兩位併成一位
    const blocks = [...text.matchAll(/\[配角\]([\s\S]*?)(?=(\[\/?配角\]|$))/g)].map(m => ({ body: m[1], closed: m[2] !== "" }));
    const parsed = (blocks.length > 0 ? blocks : [{ body: text, closed: false }])
        // 寫到長度上限停了：人設還沒寫完的那位不要，免得建出半張角色卡
        .filter(block => !result.wasTruncated || block.closed || isPersonaFinished(block.body))
        .map(block => parseOneBlock(block.body))
        .filter((item): item is GeneratedSupportingCharacter => item !== null);

    if (parsed.length === 0) {
        if (result.wasTruncated) throw new Error("模型輸出被截斷（max_tokens 不足），請減少生成數量後重試。");
        throw new Error("模型輸出缺少必要欄位（名字/人設），請重試。");
    }
    noticeLlmCut(result.finishReason, "npc");
    // 鎖名模式：無論模型怎麼寫，名字以指定值為準
    if (options.fixedName) {
        return [{ ...parsed[0], name: options.fixedName }];
    }
    return parsed.slice(0, safeCount);
}

/** 為目標角色生成 count 位配角；hint 為使用者的補充要求（可空）。失敗拋錯（含使用者可讀資訊）。 */
export async function generateSupportingCharacters(
    targetCharacterId: string,
    hint: string,
    count: number,
): Promise<GeneratedSupportingCharacter[]> {
    return runGeneration(targetCharacterId, { count, hint });
}

/** 為聊天名片裡提到的特定人物生成檔案：名字鎖定，人設須與推薦語境自洽。 */
export async function generateNamedSupportingCharacter(
    recommenderCharacterId: string,
    fixedName: string,
    chatContext: string,
): Promise<GeneratedSupportingCharacter> {
    const [first] = await runGeneration(recommenderCharacterId, {
        count: 1,
        hint: "",
        fixedName,
        chatContext,
    });
    return first;
}

/** 每一位有沒有撞名：跟同世界已有的人（existing）、跟同一批的另一位（batch）。只供畫面提醒，不擋建立。 */
export function findNpcNameClashes(
    results: readonly Pick<GeneratedSupportingCharacter, "name">[],
    sameWorldCharacters: readonly Pick<Character, "name">[],
): ("existing" | "batch" | null)[] {
    const existing = new Set(sameWorldCharacters.map(c => normalizeContactName(c.name || "")));
    const names = results.map(r => normalizeContactName(r.name));
    return names.map((name, index) => {
        if (!name) return null;
        if (existing.has(name)) return "existing";
        return names.some((other, i) => i !== index && other === name) ? "batch" : null;
    });
}

/** 落庫：建角色卡 → 貼目標角色旁放置 → 入同世界 → 建雙向關係 → 預置發帖開關。
 *  角色 app「生成配角」與聊天名片「現場建檔」共用這一份邏輯。
 *  主角已經不在就丟 CharacterGoneError，什麼都不寫。
 *  直接寫儲存；呼叫方若持有 React 態需自行重新載入。 */
export function materializeSupportingCharacter(
    result: GeneratedSupportingCharacter,
    targetCharacterId: string,
    options: { allowAutoPost?: boolean; placementIndex?: number } = {},
): Character {
    const characters = loadCharacters();
    const target = characters.find(c => c.id === targetCharacterId);
    if (!target || isCharacterGone(targetCharacterId)) throw new CharacterGoneError();
    const now = new Date().toISOString();
    const index = options.placementIndex ?? 0;

    const newChar = createCharacter({
        name: result.name.trim(),
        persona: result.persona,
        personality: result.personality || undefined,
        briefPersona: result.briefPersona || undefined,
        briefPersonaUpdatedAt: result.briefPersona ? now : undefined,
        avatar: null,
        tags: ["配角"],
    });
    const baseX = target.canvasX ?? 120;
    const baseY = target.canvasY ?? 120;
    // 圍繞目標角色扇形展開，批次生成時按序號錯開不重疊
    newChar.canvasX = baseX + 150 + (index % 2) * 130 + Math.round(Math.random() * 40);
    newChar.canvasY = baseY + Math.floor(index / 2) * 150 - 50 + Math.round(Math.random() * 40);
    newChar.canvasRot = Math.round((Math.random() * 8 - 4) * 10) / 10;
    newChar.canvasZIndex = Math.max(0, ...characters.map(c => c.canvasZIndex ?? 0)) + 1 + index;
    newChar.polaroidStyle = target.polaroidStyle ?? 0;
    saveCharacters([...characters, newChar]);

    const groupId = getCharacterWorldGroupId(targetCharacterId);
    if (groupId) {
        moveCharacterToWorld(newChar.id, groupId);
        if (result.relationLabel) addCharacterWorldRelation(groupId, newChar.id, targetCharacterId, result.relationLabel);
        if (result.reverseRelationLabel) addCharacterWorldRelation(groupId, targetCharacterId, newChar.id, result.reverseRelationLabel);
    }

    // 自動發朋友圈預設關閉：沒勾就預置進停用名單；勾了就加進自動發帖名單（加好友後才會真的進入發帖排程）
    {
        const cfg = loadMomentsConfig();
        saveMomentsConfig({ ...cfg, ...setAutoPostEnabledPatch(cfg, newChar.id, options.allowAutoPost === true) });
    }
    return newChar;
}
