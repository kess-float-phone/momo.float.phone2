// lib/memory-entity-recall.ts
// 點名必到：使用者這次明確提到的人名、地名、物品（「你還記得小澄嗎」「那個叫阿哲的」「《某本書》」，
// 或剛好是某條記憶的少見標籤），對得上的記憶直接保留名額，不靠分數跟別的記憶搶。
// - 只看使用者最後連續說的那幾則（最後一則是角色說的就不點名）；不呼叫模型、不算向量
// - 角色、使用者、群成員自己的名字不算；常見字詞（時間、日常用語、稱呼）不算
// - 名額有上限（最多 6 條、不超過總條數一半）；同一個名字對上太多條記憶（標籤或內文）就不保證，免得洗版
// - 只靠「句首 X 呢／又／之前」認出的中文名字，只認標籤與盒名，不看內文
// - 收進名額的順序照這次的排序分數（見 memory-scoring 的 guaranteedCap）
// - 收進整合過的事件盒的記憶，改由那一盒代表
// 純函式，不碰儲存。

import type { MemoryEntry } from "./memory-types";
import { boxMemberIds, boxTitle, isBox, isIntegrated } from "./memory-boxes";

export type EntitySignalSource = "remember" | "named" | "quoted" | "leading" | "tag";
export type EntitySignal = { value: string; key: string; source: EntitySignalSource };
/** 只靠標籤認出的名字最多幾個 */
export const MAX_TAG_SIGNALS = 2;
export type EntityMatchSource = "box_title" | "box_tag" | "tag" | "content";
export type EntityCandidate = { entry: MemoryEntry; source: EntityMatchSource; strength: number };

/** 一次最多認幾個名字 */
export const MAX_ENTITY_SIGNALS = 4;
/** 點名必到最多幾條 */
export const MAX_ENTITY_GUARANTEED = 6;

/** 各種對上的方式有多可靠（越高越先保留） */
export const ENTITY_MATCH_STRENGTH: Record<EntityMatchSource, number> = {
    box_title: 0.98,
    box_tag: 0.93,
    tag: 0.92,
    content: 0.86,
};

const HAN = "\\p{Script=Han}";
const NAME = `([a-z0-9][a-z0-9._@-]{1,40}|${HAN}{2,8}?)`;
// 「記得 X」只認問句（「記得吃藥！」是叮嚀，不是點名）
const QUESTION_END = "(?=(?:這個人|那個人|这个人|那个人|這件事|那件事|这件事|這個名字|这个名字)?(?:嗎|吗|麼|么|嘛|吧|呢|不|[?？]))";
const REMEMBER_RE = new RegExp(`(?:記得|记得|認得|认得|認識|认识|想得起來|想得起来|想得起)\\s*(?:那個|那个|這個|这个|一個|一个|叫)?\\s*${NAME}${QUESTION_END}`, "giu");
// 「叫 X」要是在說名字（名字叫、有個叫、朋友叫…），「叫外賣」「叫車」不算
const NAMED_RE = new RegExp(`(?:名字叫|名叫|叫做|一個叫|一个叫|有個叫|有个叫|那個叫|那个叫|個叫|个叫|朋友叫|同事叫|同學叫|同学叫)\\s*${NAME}(?=(?:的|這個|那個|这个|那个|人|朋友|同事|同學|同学|嗎|吗|呢|[，,。！？!?、\\s]|$))`, "giu");
const QUOTED_RE = /[「『“"【《]([^」』”"】》]{2,40})[」』”"】》]/gu;
const LOOKUP_CONTEXT_RE = /(?:記得|记得|認識|认识|想得起|叫|名字|那個人|那个人|這個人|这个人|之前|以前|上次)/u;
const LEADING_RE = new RegExp(`^([a-z][a-z0-9._-]{1,40}|${HAN}{2,6}?)(?=(?:之前|以前|後來|后来|最近|是不是|有沒有|有没有|怎麼|怎么|又|也|呢))`, "iu");

const REJECTED = new Set([
    "我們", "我们", "你們", "你们", "他們", "他们", "她們", "她们", "它們", "它们", "自己", "對方", "对方", "別人", "别人", "大家",
    "這個", "这个", "那個", "那个", "這些", "这些", "那些", "這裡", "这里", "那裡", "那里", "現在", "现在", "之前", "以前", "最近", "今天", "昨天",
    "朋友", "同事", "同學", "同学", "家人", "老師", "老师", "老闆", "老板", "客戶", "客户", "事情", "東西", "东西", "時候", "时候",
    // 時間
    "明天", "後天", "后天", "前天", "早上", "上午", "中午", "下午", "晚上", "傍晚", "半夜", "凌晨", "週末", "周末", "剛才", "刚才", "剛剛", "刚刚",
    "等等", "待會", "待会", "今年", "去年", "明年", "今晚", "昨晚", "每天", "平常", "上次", "下次", "這次", "这次",
    // 日常用語
    "工作", "上班", "下班", "上課", "上课", "下課", "下课", "真的", "假的", "吃藥", "吃药", "外賣", "外卖", "吃飯", "吃饭", "睡覺", "睡觉", "洗澡",
    "天氣", "天气", "下雨", "學校", "学校", "公司", "加班", "考試", "考试", "作業", "作业", "感覺", "感觉", "心情", "身體", "身体", "肚子", "好像", "其實", "其实",
    "還是", "还是", "然後", "然后", "所以", "因為", "因为", "可是", "但是", "不過", "不过", "怎麼", "怎么", "為什麼", "为什么",
    // 稱呼
    "老公", "老婆", "爸爸", "媽媽", "妈妈", "爸媽", "爸妈", "寶寶", "宝宝", "寶貝", "宝贝", "親愛的", "亲爱的", "哥哥", "姐姐", "弟弟", "妹妹",
    "爺爺", "爷爷", "奶奶", "外婆", "外公", "男友", "女友", "男朋友", "女朋友", "室友", "主管", "醫生", "医生",
]);

export function normalizeEntity(value: string): string {
    return value.normalize("NFKC").trim().toLowerCase()
        .replace(/^[\s「」『』“”‘’【】《》"']+|[\s「」『』“”‘’【】《》"']+$/gu, "")
        .replace(/\s+/gu, "");
}

function usable(key: string): boolean {
    if (!key || REJECTED.has(key)) return false;
    const length = Array.from(key).length;
    if (length < 2 || length > 64) return false;
    if (/^(?:我|你|他|她|它|這|这|那|有|沒|没|不)/u.test(key)) return false;
    if (/(?:我們|我们|你們|你们|他們|他们|之前|以前|這個|这个|那個|那个)/u.test(key)) return false;
    return /[\p{L}\p{N}]/u.test(key);
}

/** 標籤加上總結時記下的專有名稱（人名、寵物、地名…），點名時一起比。 */
function nameTags(entry: MemoryEntry): string[] {
    const entities = Array.isArray(entry.metadata?.entities) ? (entry.metadata.entities as unknown[]).filter((v): v is string => typeof v === "string") : [];
    return [...(entry.tags ?? []), ...entities];
}

/** 少見的標籤：太多記憶都有的（例如角色自己的名字）不算點名。 */
function rareTagKeys(entries: readonly MemoryEntry[]): Set<string> {
    const df = new Map<string, number>();
    for (const entry of entries) {
        for (const key of new Set(nameTags(entry).map(normalizeEntity))) {
            if (Array.from(key).length >= 2) df.set(key, (df.get(key) ?? 0) + 1);
        }
    }
    const maxDf = Math.max(3, Math.floor(entries.length * 0.08));
    return new Set([...df].filter(([, count]) => count <= maxDf).map(([key]) => key));
}

/**
 * 從使用者這次說的話找出明確提到的名字。
 * 句型（還記得 X 嗎、叫 X 的、X 之前……、在問「記得／叫／以前」時加引號或書名號的）之外，
 * 文字裡出現某條記憶的少見標籤也算。最多 4 個。
 */
export function extractEntitySignals(userText: string, entries: readonly MemoryEntry[] = [], participantNames: readonly string[] = []): EntitySignal[] {
    const text = userText.trim();
    if (!text) return [];
    const signals: EntitySignal[] = [];
    // 角色、使用者、群成員自己的名字遍布整個記憶庫，不算點名
    const seen = new Set<string>(participantNames.map(normalizeEntity).filter(Boolean));
    const add = (raw: string, source: EntitySignalSource) => {
        const key = normalizeEntity(raw);
        if (!usable(key) || seen.has(key)) return;
        seen.add(key);
        signals.push({ value: raw.trim(), key, source });
    };
    for (const match of text.matchAll(REMEMBER_RE)) add(match[1], "remember");
    for (const match of text.matchAll(NAMED_RE)) add(match[1], "named");
    if (LOOKUP_CONTEXT_RE.test(text)) for (const match of text.matchAll(QUOTED_RE)) add(match[1], "quoted");
    const leading = text.match(LEADING_RE);
    if (leading) add(leading[1], "leading");
    if (entries.length > 0) {
        const compact = normalizeEntity(text);
        // 長的標籤先認（「小澄的貓」比「小澄」具體）
        const tags = [...rareTagKeys(entries)].sort((a, b) => b.length - a.length);
        let tagSignals = 0;
        for (const tag of tags) {
            if (tagSignals >= MAX_TAG_SIGNALS) break;
            if (!compact.includes(tag)) continue;
            const before = signals.length;
            add(tag, "tag");
            if (signals.length > before) tagSignals++;
        }
    }
    return signals.slice(0, MAX_ENTITY_SIGNALS);
}

type Matcher = (normalized: { raw: string; compact: string }) => boolean;

/** 每個名字編一次比對方式：中文名字、網址帳號照整串比；英文短名要前後不是英數字（csy 不會對到 abcsyx）。 */
function matcherFor(key: string): Matcher {
    if (/\p{Script=Han}/u.test(key) || /[.@_-]/u.test(key)) return text => text.compact.includes(key);
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "iu");
    return text => re.test(text.raw);
}

function normalizedText(text: string): { raw: string; compact: string } {
    const raw = text.normalize("NFKC").toLowerCase();
    return { raw, compact: raw.replace(/\s+/gu, "") };
}

/**
 * 找出被點名的記憶，排好順序、截到上限。
 * pool：這次參與排序的記憶（整合過的盒代表整盒）；all：全部長期記憶（用來把盒裡的記憶對到盒）。
 * 同一個名字對上太多條記憶（超過全部的 8%、至少 3 條）：標籤和內文都不保證，只認盒名與盒的標籤，免得常見的名字洗版。
 * 只靠句首認出的中文名字（source = leading）不看內文。
 */
export function lookupEntityCandidates(
    signals: readonly EntitySignal[],
    pool: readonly MemoryEntry[],
    all: readonly MemoryEntry[],
    maxCandidates: number = MAX_ENTITY_GUARANTEED,
): EntityCandidate[] {
    if (signals.length === 0 || maxCandidates <= 0) return [];
    const poolIds = new Set(pool.map(entry => entry.id));
    // 被整合過的盒蓋住的記憶 → 那一盒
    const coveringBox = new Map<string, MemoryEntry>();
    for (const entry of pool) {
        if (isBox(entry) && isIntegrated(entry)) for (const id of boxMemberIds(entry)) if (!poolIds.has(id)) coveringBox.set(id, entry);
    }
    const best = new Map<string, EntityCandidate>();
    const record = (entry: MemoryEntry | undefined, source: EntityMatchSource) => {
        if (!entry) return;
        const strength = ENTITY_MATCH_STRENGTH[source];
        const prev = best.get(entry.id);
        if (!prev || strength > prev.strength) best.set(entry.id, { entry, source, strength });
    };
    const resolve = (entry: MemoryEntry) => poolIds.has(entry.id) ? entry : coveringBox.get(entry.id);
    const contentLimit = Math.max(3, Math.floor(all.length * 0.08));
    const matchers = signals.map(signal => matcherFor(signal.key));
    const contentHits: MemoryEntry[][] = signals.map(() => []);
    const tagHits: MemoryEntry[][] = signals.map(() => []);
    const contentAllowed = signals.map(signal => !(signal.source === "leading" && /\p{Script=Han}/u.test(signal.key)));
    // 每條記憶只正規化一次，再跟每個名字比
    for (const entry of all) {
        if (entry.type !== "long_term") continue;
        const tags = new Set(nameTags(entry).map(normalizeEntity));
        if (isBox(entry)) {
            if (!poolIds.has(entry.id)) continue;
            const title = normalizeEntity(boxTitle(entry));
            signals.forEach((signal, i) => {
                if (title && (title === signal.key || matchers[i](normalizedText(title)))) record(entry, "box_title");
                else if (tags.has(signal.key)) record(entry, "box_tag");
            });
            continue;
        }
        let text: { raw: string; compact: string } | null = null;
        signals.forEach((signal, i) => {
            if (tags.has(signal.key)) {
                tagHits[i].push(entry);
                return;
            }
            if (!contentAllowed[i]) return;
            text ??= normalizedText(entry.content);
            if (matchers[i](text)) contentHits[i].push(entry);
        });
    }
    // 同一個名字對上太多條：那一路不保證（盒名、盒的標籤照認）
    for (const hits of tagHits) {
        if (hits.length <= contentLimit) for (const entry of hits) record(resolve(entry), "tag");
    }
    for (const hits of contentHits) {
        if (hits.length <= contentLimit) for (const entry of hits) record(resolve(entry), "content");
    }
    return [...best.values()]
        .sort((a, b) => b.strength - a.strength
            || b.entry.importance - a.entry.importance
            || b.entry.createdAt.localeCompare(a.entry.createdAt))
        .slice(0, maxCandidates);
}

/** 這次可以保留的名額：最多 6 條，也不超過總條數的一半。 */
export function entityGuaranteeCap(limit: number): number {
    return Math.max(0, Math.min(MAX_ENTITY_GUARANTEED, Math.ceil(limit / 2)));
}

type HistoryLike = { role: string; content: string; mediaType?: string; isRetracted?: boolean };

/**
 * 使用者最後連續說的那幾則（文字）。最後一則不是使用者說的（例如角色剛回完、在補發），回傳空字串：
 * 上一輪點過的名不會在下一次又被保證一次。
 */
export function currentUserBurst(history: readonly HistoryLike[]): string {
    const texts = history.filter(msg => !msg.isRetracted && (!msg.mediaType || msg.mediaType === "quote")
        && Boolean(msg.content?.trim()) && !/^data:/.test(msg.content.trim()));
    const out: string[] = [];
    for (let i = texts.length - 1; i >= 0; i--) {
        if (texts[i].role !== "user") break;
        out.unshift(texts[i].content.trim());
    }
    return out.join("\n");
}
