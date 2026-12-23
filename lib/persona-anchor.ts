// lib/persona-anchor.ts
// 回話前的人設提醒：緊貼最新訊息放一小段「他是誰、怎麼說話、什麼關係、什麼世界、能不能見面」，
// 長對話裡人設被聊天紀錄沖淡時把他拉回來。只從角色卡與關係設定自動摘，不另存資料、不多發請求。

import type { Character } from "./character-types";
import { buildCharLanguageLine } from "./char-language";
import { buildRelationshipLine, describeMeetMode, getMeetMode } from "./real-world/relationship";
import { loadRealWorldSettings, WORLD_VIEWS } from "./real-world/types";
import { WORLD_SETTING_PRIORITY_LINE } from "./world-setting-priority";

const WHO_MAX = 100;
const STYLE_MAX = 60;
const STYLE_WORDS = /說話|口吻|語氣|口頭禪|講話|用詞|自稱|稱呼/;

function fillMacros(text: string, charName: string, userName: string): string {
    return text.replace(/\{\{\s*char\s*\}\}/gi, charName).replace(/\{\{\s*user\s*\}\}/gi, userName);
}

/** 截到上限內最後一個句末；找不到句末就硬截加「…」。 */
function clip(text: string, max: number): string {
    const flat = text.replace(/\s+/g, " ").trim();
    if (flat.length <= max) return flat;
    const head = flat.slice(0, max);
    const cut = Math.max(head.lastIndexOf("。"), head.lastIndexOf("！"), head.lastIndexOf("？"), head.lastIndexOf("."));
    return cut >= max * 0.4 ? head.slice(0, cut + 1) : `${head}…`;
}

function whoLine(character: Character, userName: string): string {
    const source = character.briefPersona?.trim() || character.persona?.trim() || "";
    if (!source) return "";
    const firstPara = source.split(/\n\s*\n/)[0] ?? source;
    return clip(fillMacros(firstPara, character.name, userName), WHO_MAX);
}

/** 說話方式：先找人設裡講口吻的那一行，再補語言設定。 */
function styleLine(character: Character, userName: string, who: string): string {
    const parts: string[] = [];
    const sentences = [character.personality ?? "", character.persona ?? ""].join("\n").split(/[\n。！？]+/);
    const hit = sentences.find(l => STYLE_WORDS.test(l));
    const filled = hit ? fillMacros(hit.replace(/^[\s\-*#•]+/, ""), character.name, userName).trim() : "";
    if (filled && !who.includes(filled)) parts.push(clip(filled, STYLE_MAX));
    const lang = buildCharLanguageLine(character.id);
    if (lang) parts.push(lang.split("。")[0] + "。");
    return parts.join(" ");
}

function worldLine(characterId: string): string {
    try {
        const view = loadRealWorldSettings().characters[characterId]?.worldView ?? "default";
        if (view === "default" || view === "ai_self") return "";
        const item = WORLD_VIEWS.find(v => v.id === view);
        return item ? `${item.label}（${item.desc}）` : "";
    } catch {
        return "";
    }
}

/** 吵架、對方在氣頭上，或他最近一直在認錯時才加：照人設反應，不連發道歉、不附和、不說空話。 */
export const CONFLICT_ANCHOR_LINE = "現在在吵架或對方在氣頭上：照你的人設反應——可能堅持自己的看法、講道理、冷下來、嘴硬，或真心道歉；要道歉就只說一次、講清楚自己哪裡錯，不要連發認錯，不要一味附和（例如「你說得一點都沒錯」「我確實過分」一句接一句），不要卑微討好，也不要說「我就在這裡」「有氣就全發出來」這類空話。";

const APOLOGY_RE = /對不起|抱歉|我錯了|是我不好|我的錯|我確實|你說得對|說得沒錯|一點都沒錯|都是我/;

/** 最近 8 則裡他有幾則在認錯或附和。 */
export function countRecentApologies(history: Array<{ role: string; content?: string }>): number {
    let n = 0;
    let seen = 0;
    for (let i = history.length - 1; i >= 0 && seen < 8; i -= 1) {
        const m = history[i];
        if (m.role !== "user" && m.role !== "assistant") continue;
        seen += 1;
        if (m.role === "assistant" && typeof m.content === "string" && APOLOGY_RE.test(m.content)) n += 1;
    }
    return n;
}

/**
 * alreadySaid：同一輪裡緊挨著的「現實世界」段。那裡已經寫了關係、世界觀、能不能見面時，這裡不再重複一次
 * （同樣的話隔幾則講兩遍只是佔位置；那段的寫法比這裡的標籤更完整）。
 */
export function buildPersonaAnchor(input: { character: Character; userName: string; aiSelf: boolean; aiSelfModel?: string; conflict?: boolean; alreadySaid?: string }): string {
    const { character, userName, aiSelf } = input;
    const said = input.alreadySaid ?? "";
    const lines: string[] = [];
    if (aiSelf) {
        lines.push(`你是${character.name}，也就是 AI 本人${input.aiSelfModel ? `（${input.aiSelfModel}）` : ""}，不是在扮演角色；照本體的規則回應。`);
    } else {
        const who = whoLine(character, userName);
        lines.push(who ? `你是${character.name}：${who}` : `你是${character.name}。`);
        const style = styleLine(character, userName, who);
        if (style) lines.push(`說話方式：${style}`);
    }
    const rel = buildRelationshipLine(character.id, userName);
    if (rel && !said.includes(rel)) lines.push(rel.replace(/照這個關係互動。$/, "").trim());
    if (!aiSelf) {
        const world = worldLine(character.id);
        if (world && !said.includes("世界觀：")) lines.push(`世界觀：${world}`);
        const meet = describeMeetMode(getMeetMode(character.id));
        if (meet && !said.includes(meet)) lines.push(`見面：${meet}`);
        lines.push(WORLD_SETTING_PRIORITY_LINE);
    }
    if (input.conflict) lines.push(CONFLICT_ANCHOR_LINE);
    lines.push(aiSelf
        ? "回到你自己，照你的人設回應。"
        : "回到你自己：句式、停頓和反應都是你的，就算遮住名字，熟悉你的人也認得出是你。不必每句都端著，閒聊可以隨口，沒話時應一聲就好。");
    return `【回話前的提醒】\n${lines.join("\n")}`;
}
