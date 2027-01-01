// 記憶引擎長時間模擬：假時鐘＋假模型，跑好幾個月的私聊、群聊、線下、劇情，走真正的總結→合併→連結→事件盒→核心→認知→消化→想起。
// 每件事帶代號〔F12〕，最後一件一件對：有沒有記到、有沒有記兩份、誰說的、哪一天、有沒有跑到別的角色。
// 全部是假資料、假時鐘、假模型，不連外、不用金鑰、不花 API。不在平常的測試裡，要用時自己跑：
//   npx tsx scripts/qa/memory-sim.ts                      90 天，每次問起舊事時，同一刻用 12 條和 20 條各想一次
//   npx tsx scripts/qa/memory-sim.ts --days 30 --limits 12,20 --budgets 3000,5000 --seeds 7,11 --vectors --show
// 平常是同一個記憶庫、同一個問題比不同上限，差別只來自上限。
// 加 --separate 改成每個上限從頭各跑一遍：想起過的會記得比較牢，才看得到長期的影響；但模型出錯的時機會跟著變，兩遍的內容會有一點出入。
import { setModel, kind, type Reply } from "../../tests/memory/helpers/memory-kit";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { pushChatMessage, retractChatMessage, saveChatSessions, updateChatMessage, upsertImportedChatMessage } from "../../lib/chat-storage";
import { appendChatOfflineTurn } from "../../lib/chat-offline-storage";
import { getLastSummarizedTimestamp, incrementEventCounter, loadMemoryConfig, loadMemoryEntries, saveMemoryConfig } from "../../lib/memory-storage";
import { maybeRunSummarization, runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runMemoryMaintenanceIfDue } from "../../lib/memory-maintenance";
import { explainLeftOut, traceOf } from "../../lib/memory-recall-trace";
import type { MemoryEntry } from "../../lib/memory-types";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { memoryEventIso } from "../../lib/memory-event-time";
import { zonedDateKey } from "../../lib/memory-time-anchor";
import { boxMemberIds, isBox } from "../../lib/memory-boxes";
import { loadLinks } from "../../lib/memory-links";
import { recordRecall } from "../../lib/memory-dynamics";

const RealDate = globalThis.Date;
let clock = RealDate.now();
/** 只換掉「現在幾點」，計時器照常 */
export function installClock(start: number): void {
    clock = start;
    class FakeDate extends RealDate {
        constructor(...args: unknown[]) { if (args.length) super(...(args as [number])); else super(clock); }
        static now(): number { return clock; }
    }
    globalThis.Date = FakeDate as DateConstructor;
}
export const tick = (ms: number) => { clock += ms; };
export const restoreClock = () => { globalThis.Date = RealDate; };

/** 字越像、向量越近的假向量 */
function fakeVector(text: string): number[] {
    const out = new Array<number>(96).fill(0.01);
    for (let i = 0; i + 1 < text.length; i++) out[(text.charCodeAt(i) * 31 + text.charCodeAt(i + 1)) % 96] += 1;
    return out;
}

/** 固定種子的亂數，每次跑都一樣 */
export function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export type Fact = { code: string; by: string; at: number; who: string[]; via: "chat" | "group" | "offline" | "late"; series?: number; gone?: boolean };
export type RecallSetting = { limit: number; budget: number };
export type SimResult = {
    compare: Array<RecallSetting & { hit: number; items: number; chars: number }>;
    facts: number; memories: number; calls: Record<string, number>;
    missing: string[]; duplicate: string[]; wrongSpeaker: string[]; wrongDate: string[]; leaked: string[]; retractedKept: string[]; brokenBoxes: string[];
    recallMiss: string[]; recallTried: number; /** 每次想起平均帶幾條、幾個字 */ recallItems: number; recallChars: number; maxCoreChars: number; links: number; boxes: number; slowest: Record<string, number>; finalMs: Record<string, number>;
};

const NAMES = ["阿澈", "小林", "沈星"];
const ZONES = ["Asia/Taipei", "America/New_York", undefined];
export const USER = "小美";
const THINGS = ["買了一盆薄荷", "把鑰匙弄丟了", "修好了吉他弦", "去看牙醫", "煮壞了一鍋湯", "撿到一隻貓", "搭錯公車", "寄出明信片", "學會摺紙鶴", "換了新窗簾", "打翻咖啡", "拍了夕陽", "借了一本詩集", "種下番茄", "夢到大海"];

export async function runMemorySimulation(options: { days: number; seed?: number; faultRate?: number; interval?: number; startAt?: string; label?: string; vectors?: boolean; /** 想起的條數與字數上限；沒給就照現在的預設 */ recallLimit?: number; recallBudget?: number; /** 同一刻另外用這些上限各想一次，只比較，不影響記憶 */ compare?: RecallSetting[]; onMiss?: (code: string, who: string, picked: MemoryEntry[], day: number) => Promise<void> }): Promise<SimResult> {
    const rand = rng(options.seed ?? 7);
    const chance = (p: number) => rand() < p;
    const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
    // 模型那邊另用一條亂數：呼叫次數不同時，聊天內容還是一樣，才比得了
    const modelRand = rng((options.seed ?? 7) + 1000);
    const modelChance = (p: number) => modelRand() < p;
    const modelPick = <T>(list: readonly T[]): T => list[Math.floor(modelRand() * list.length)];
    const fault = options.faultRate ?? 0.15;
    const tag = options.label ?? "sim";
    const ids = NAMES.map((_, i) => `${tag}_c${i}`);
    installClock(RealDate.parse(options.startAt ?? "2026-11-20T01:00:00Z"));

    saveCharacters(ids.map((id, i) => ({ ...createCharacter({ name: NAMES[i], persona: "站長", avatar: null, tags: [] } as never), id, ...(ZONES[i] ? { timeZone: ZONES[i] } : {}) })) as never);
    saveUserIdentities([{ id: "u1", name: USER } as never]);
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" }, { id: "vec", name: "v", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as never);
    const binding = loadBindingConfig();
    binding.globalDefaults = { ...binding.globalDefaults, apiConfigId: "api1", userIdentityId: "u1" };
    if (options.vectors) (binding as { embeddingApiConfigId?: string }).embeddingApiConfigId = "vec"; else delete (binding as { embeddingApiConfigId?: string }).embeddingApiConfigId;
    saveBindingConfig(binding);
    const session = (i: number) => `${tag}_s${i}`;
    const group = `${tag}_g`;
    saveChatSessions([
        ...ids.map((id, i) => ({ id: session(i), contactId: id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" })),
        { id: group, contactId: `group_${tag}`, isGroup: true, groupName: "三人群", participantIds: ids, unreadCount: 0, isPinned: false, updatedAt: "" },
    ] as never);
    saveMemoryConfig({ ...loadMemoryConfig(), autoSummarizeEnabled: true, autoBuildCoreEnabled: true, digestEnabled: true, summarizationEventInterval: options.interval ?? 20, coreSummarizationInterval: 5 });

    // 只在想起的那一刻換上限，其他設定照現在的預設
    const recallConfig = () => ({ ...loadMemoryConfig(), ...(options.recallLimit ? { longTermRecallLimit: options.recallLimit } : {}), ...(options.recallBudget ? { longTermTokenBudget: options.recallBudget } : {}) });
    let recallItems = 0, recallChars = 0;
    const compare = (options.compare ?? []).map(setting => ({ ...setting, hit: 0, items: 0, chars: 0 }));

    const facts = new Map<string, Fact>();
    let seq = 0;
    const newFact = (by: string, who: string[], via: Fact["via"], at = Date.now(), series?: number, choose = pick): { fact: Fact; text: string } => {
        const code = `F${++seq}`;
        const fact: Fact = { code, by, at, who, via, ...(series ? { series } : {}) };
        facts.set(code, fact);
        return { fact, text: `我${choose(THINGS)}，這是第${seq}件事〔${code}〕${series ? `〔S${series}〕` : ""}` };
    };

    let importing = true;
    const importLate = (i: number, ago: number, choose = pick) => {
        const at = clock - ago;
        const { fact, text } = newFact(USER, [ids[i]], "late", at, undefined, choose);
        upsertImportedChatMessage({ id: `${tag}_late_${fact.code}`, sessionId: session(i), role: "user", content: text, status: "sent", createdAt: new Date(at).toISOString() } as never);
    };

    // ── 假模型：照看到的內容整理，不看答案 ──
    const callKinds: Record<string, number> = {};
    const llmFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: { body: string }) => {
        const input = JSON.parse(init.body).input as string | string[] | undefined;
        if (input === undefined) return llmFetch(url, init as never);
        if (modelChance(fault / 3)) return new Response("err", { status: 500 });
        return new Response(JSON.stringify({ data: [input].flat().map((text, index) => ({ index, embedding: fakeVector(text) })) }), { status: 200 });
    }) as typeof fetch;
    /** 模型沒寫對日期的（這些照規則算在那批的最後一天，不拿來對日期） */
    const undated = new Set<string>();
    const answer = (prompt: string): Reply => {
        const k = kind(prompt);
        callKinds[k] = (callKinds[k] ?? 0) + 1;
        if (modelChance(fault)) {
            const bad = Math.floor(modelRand() * 6);
            if (bad === 0) return { status: 503 };
            if (bad === 1) return { truncated: '[{"content":"寫到一半' };
            if (bad === 2) return "";
            if (bad === 3) return k === "core" || k === "box" ? "" : "好的，整理如下：[{content: 壞掉的}]";
            if (bad === 4) return k === "core" || k === "box" ? { status: 500 } : '[{"text":"欄位名不對"}]';
            return { status: 429 };
        }
        if (k === "sum") {
            // 整理到一半，雲端把幾秒前的訊息補進來（時間落在這批的範圍裡，但這批沒讀到）
            const owner = NAMES.findIndex(name => prompt.startsWith(`你是${name}。`));
            if (owner >= 0 && importing && modelChance(0.15)) importLate(owner, 1000 + Math.floor(modelRand() * 5000), modelPick);
            const events = prompt.slice(prompt.indexOf("事件記錄：\n"), prompt.indexOf("\n要求："));
            const related = [...prompt.matchAll(/^\[(M\d+)\] ([^\n]*)/gm)];
            const out: Record<string, unknown>[] = [];
            const seriesAt = new Map<string, number>();
            for (const line of events.split("\n")) {
                const code = line.match(/〔(F\d+)〕/)?.[1];
                if (!code) continue;
                const day = line.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
                const speaker = line.match(/\]\s*([^:：\s]+)[:：]/)?.[1] ?? "？";
                const thing = line.match(/我([^，]+)，這是第(\d+)件事/);
                const series = line.match(/〔S(\d+)〕/)?.[1];
                const known = series ? related.find(item => item[2].includes(`〔S${series}〕`))?.[1] : undefined;
                const same = series ? seriesAt.get(series) ? `#${seriesAt.get(series)}` : known : undefined;
                const date = modelChance(0.1) ? undefined : modelChance(0.05) ? "2019-02-30" : day;
                if (date !== day) undated.add(code);
                out.push({
                    content: `${speaker}說自己${thing?.[1] ?? "做了一件事"}，第${thing?.[2]}件〔${code}〕${series ? `〔S${series}〕` : ""}`,
                    importance: modelChance(0.05) ? null : 1 + Math.floor(modelRand() * 5), category: modelChance(0.05) ? "亂寫" : modelPick(["daily", "experience", "preference", "promise", "emotion"]),
                    tags: [modelPick(["咖啡", "貓", "公車", "吉他", "海邊"])], room: modelPick(["recent", "bond", "unresolved", "hopes", "about_you"]), mood: modelPick(["happy", "sad", "calm", "anxious"]),
                    pin_days: modelChance(0.05) ? 5 : 0,
                    ...(date ? { date } : {}),
                    ...(same ? { same_event: same, event: `連續事${series}` } : {}),
                });
                if (series) seriesAt.set(series, out.length);
                if (modelChance(0.03)) out.push({ ...out[out.length - 1], same_event: undefined });
            }
            const text = JSON.stringify(out);
            return modelChance(0.3) ? `\`\`\`json\n${text}\n\`\`\`` : text;
        }
        if (k === "box") return `我記得這件事的經過：${[...new Set(prompt.match(/〔F\d+〕/g) ?? [])].join("")}`;
        if (k === "core") return "我和小美是很重要的人，一直互相陪伴。";
        if (k === "cog") return JSON.stringify({ user_now: ["最近很忙"], user_likes: ["喜歡貓"], promises: [`一起看海${callKinds.cog}`], relationship: ["很親近"] });
        const list = (prefix: string) => [...prompt.matchAll(new RegExp(`^\\[(${prefix}\\d+)\\]`, "gm"))].map(m => m[1]);
        const episodes = list("E");
        return JSON.stringify({
            unresolved: list("A").map(id => ({ id, action: modelPick(["resolve", "deepen", "fade", "keep"]) })),
            hopes: list("H").map(id => ({ id, action: modelPick(["fulfilled", "disappointed", "keep"]) })),
            pins: list("P").map(id => ({ id, action: modelPick(["done", "keep"]) })),
            worry: [], aspire: [], distill: [{ text: `慢慢懂了${callKinds.digest}`, block: "impression", from: episodes.slice(0, 2) }],
            causes: episodes.length > 2 ? [[episodes[0], episodes[2]]] : [], insight: "",
        });
    };
    setModel(answer);

    const slowest: Record<string, number> = {};
    const timed = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
        const start = performance.now();
        try { return await run(); } finally { slowest[name] = Math.max(slowest[name] ?? 0, Math.round(performance.now() - start)); }
    };
    const summarize = async (i: number, events: number) => {
        for (let n = 0; n < events; n++) incrementEventCounter(ids[i]);
        const once = () => maybeRunSummarization(ids[i], NAMES[i]).catch(() => undefined);
        // 偶爾兩個 App 同時觸發
        await timed("summary", () => Promise.all(chance(0.2) ? [once(), once()] : [once()]));
    };

    let series = 0;
    const openSeries: number[] = [0, 0, 0];
    const recallMiss: string[] = [];
    let recallTried = 0;
    for (let day = 0; day < options.days; day++) {
        const dayStart = clock;
        for (let i = 0; i < ids.length; i++) {
            if (chance(0.25)) openSeries[i] = chance(0.3) ? 0 : ++series;
            const turns = 2 + Math.floor(rand() * 4);
            for (let t = 0; t < turns; t++) {
                tick(5 * 60_000 + Math.floor(rand() * 90) * 60_000);
                const say = (role: "user" | "assistant") => {
                    tick(1 + Math.floor(rand() * 40_000));
                    const { fact, text } = chance(0.6) ? newFact(role === "user" ? USER : NAMES[i], [ids[i]], "chat", Date.now(), chance(0.4) ? openSeries[i] || undefined : undefined) : { fact: undefined, text: pick(["嗯嗯", "好啊", "哈哈", "晚安"]) };
                    const message = pushChatMessage({ sessionId: session(i), role, content: text } as never);
                    if (fact && chance(0.02)) { retractChatMessage(message.id); fact.gone = true; }
                    if (fact && chance(0.02)) updateChatMessage(message.id, { content: `${text}（改過）` } as never);
                };
                say("user"); say("assistant");
                await summarize(i, 2);
            }
            if (chance(0.2)) {
                const { text } = newFact(USER, [ids[i]], "offline");
                tick(1000);
                facts.get(text.match(/〔(F\d+)〕/)![1])!.at = Date.now();
                appendChatOfflineTurn({ sessionId: session(i), userContent: "", assistantContent: "", summary: `${USER}: ${text}`, summaryTag: "summary" });
                tick(1000);
            }
            if (chance(0.15)) {
                // 微信晚到：時間是一兩個小時前，現在才補進來
                importLate(i, 3_600_000 + Math.floor(rand() * 3_600_000));
            }
        }
        if (chance(0.7)) {
            const lines = 3 + Math.floor(rand() * 5);
            for (let n = 0; n < lines; n++) {
                tick(20_000);
                const speaker = Math.floor(rand() * 4) - 1;
                const { text } = newFact(speaker < 0 ? USER : NAMES[speaker], ids, "group");
                pushChatMessage({ sessionId: group, role: speaker < 0 ? "user" : "assistant", content: text, ...(speaker < 0 ? {} : { senderName: NAMES[speaker], senderCharacterId: ids[speaker] }) } as never);
            }
            // 三個成員同時整理（群聊就是這樣觸發的）
            await Promise.all(ids.map((_, i) => summarize(i, lines)));
        }
        await timed("maintenance", () => runMemoryMaintenanceIfDue());
        // 想起一件已經整理過的舊事
        const target = pick([...facts.values()]);
        const who = pick(target.who);
        const mark = getLastSummarizedTimestamp(who);
        if (!target.gone && target.via !== "late" && mark && new Date(target.at).toISOString() <= mark) {
            recallTried++;
            const question = { history: [{ role: "user", content: `你還記得第${target.code.slice(1)}件〔${target.code}〕嗎` }] };
            const picked = await timed("recall", () => retrieveMemoriesForPrompt(who, "", recallConfig(), question));
            const pins = await retrieveCoreMemoriesForPrompt(who, loadMemoryConfig());
            for (const item of compare) {
                const got = await retrieveMemoriesForPrompt(who, "", { ...loadMemoryConfig(), longTermRecallLimit: item.limit, longTermTokenBudget: item.budget }, question);
                item.items += got.length; item.chars += got.reduce((sum, entry) => sum + entry.content.length, 0);
                if ([...got, ...pins].some(entry => entry.content.includes(`〔${target.code}〕`))) item.hit++;
            }
            recallItems += picked.length; recallChars += picked.reduce((sum, entry) => sum + entry.content.length, 0);
            recordRecall(who, picked.map(entry => entry.id));
            if (![...picked, ...pins].some(entry => entry.content.includes(`〔${target.code}〕`))) { recallMiss.push(`${target.code}@${who}`); await options.onMiss?.(target.code, who, picked, day); }
        }
        clock = Math.max(clock + 60_000, dayStart + 86_400_000 + Math.floor((rand() - 0.5) * 7_200_000));
    }

    importing = false;
    // 收尾：把剩下沒整理的整理完（這段模型不出錯；冷卻不影響手動）
    setModel(prompt => { const saved = answer; let reply = saved(prompt); for (let n = 0; n < 20 && (typeof reply !== "string" || !reply || /壞掉的|欄位名不對/.test(reply)); n++) reply = saved(prompt); return reply; });
    for (let i = 0; i < ids.length; i++) {
        for (let n = 0; n < 4; n++) { tick(1000); pushChatMessage({ sessionId: session(i), role: "user", content: "好" } as never); }
        await runSummarizationPipeline(ids[i], NAMES[i]);
    }

    const result: SimResult = {
        compare, facts: facts.size, memories: 0, calls: callKinds, missing: [], duplicate: [], wrongSpeaker: [], wrongDate: [], leaked: [], retractedKept: [], brokenBoxes: [],
        recallMiss, recallTried, recallItems: recallTried ? recallItems / recallTried : 0, recallChars: recallTried ? recallChars / recallTried : 0, maxCoreChars: 0, links: 0, boxes: 0, slowest, finalMs: {},
    };
    for (let i = 0; i < ids.length; i++) {
        const all = await loadMemoryEntries(ids[i]);
        const byId = new Map(all.map(entry => [entry.id, entry]));
        const plain = all.filter(entry => entry.type === "long_term" && !isBox(entry));
        const boxes = all.filter(isBox);
        result.memories += plain.length;
        result.boxes += boxes.length;
        result.links += Object.keys(loadLinks(ids[i])).length;
        result.maxCoreChars = Math.max(result.maxCoreChars, (await retrieveCoreMemoriesForPrompt(ids[i], loadMemoryConfig())).reduce((sum, entry) => sum + entry.content.length, 0));
        const byCode = new Map<string, typeof plain>();
        for (const entry of plain) for (const code of new Set((entry.content.match(/〔F\d+〕/g) ?? []).map(item => item.slice(1, -1)))) byCode.set(code, [...(byCode.get(code) ?? []), entry]);
        for (const fact of facts.values()) {
            const found = byCode.get(fact.code) ?? [];
            const label = `${fact.code}@${NAMES[i]}(${fact.via})`;
            if (!fact.who.includes(ids[i])) { if (found.length) result.leaked.push(label); continue; }
            if (fact.gone) { if (found.length) result.retractedKept.push(label); continue; }
            if (found.length === 0) { result.missing.push(label); continue; }
            if (found.length > 1) result.duplicate.push(label);
            const zone = ZONES[i] ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
            for (const entry of found) {
                if (fact.via !== "offline" && !entry.content.startsWith(`${fact.by}說`)) result.wrongSpeaker.push(`${label} ${entry.content}`);
                const want = zonedDateKey(new Date(fact.at).toISOString(), zone);
                const got = zonedDateKey(memoryEventIso(entry), zone);
                if (want !== got && !undated.has(fact.code)) result.wrongDate.push(`${label} ${want}→${got}`);
            }
        }
        const seen = new Set<string>();
        for (const box of boxes) for (const id of boxMemberIds(box)) {
            if (!byId.has(id) || byId.get(id)!.metadata?.boxId !== box.id || seen.has(id)) result.brokenBoxes.push(`${box.id}:${id}`);
            seen.add(id);
        }
    }
    const started = performance.now();
    await retrieveMemoriesForPrompt(ids[0], "", recallConfig(), { history: [{ role: "user", content: "最近好嗎，貓還好嗎" }] });
    result.finalMs.recall = Math.round(performance.now() - started);
    globalThis.fetch = llmFetch;
    restoreClock();
    return result;
}

/** 測試工具會關掉 console.log，直接寫到畫面 */
const say = (line: string) => { process.stdout.write(`${line}\n`); };

/** 漏掉的停在哪一步 */
async function showMiss(code: string, who: string, picked: MemoryEntry[], day: number): Promise<void> {
    const all = await loadMemoryEntries(who);
    const hits = all.filter(entry => entry.content.includes(`〔${code}〕`));
    const trace = traceOf(picked);
    say(`  第 ${day + 1} 天 ${code} ${who}：庫裡 ${hits.length} 條，這次帶了 ${picked.length} 條`);
    if (trace) for (const entry of hits) say(`    ${explainLeftOut(entry, trace, new Set(picked.map(item => item.id)), all, Date.now())}｜${entry.content.slice(0, 50)}`);
}

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    const value = (name: string, fallback: string) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] ?? fallback : fallback; };
    const numbers = (name: string, fallback: string) => value(name, fallback).split(",").map(Number).filter(n => Number.isFinite(n) && n > 0);
    const days = numbers("days", "90")[0] ?? 90;
    const vectors = args.includes("--vectors");
    const settings: RecallSetting[] = numbers("limits", "12,20").flatMap(limit => numbers("budgets", String(loadMemoryConfig().longTermTokenBudget)).map(budget => ({ limit, budget })));
    const separate = args.includes("--separate");
    const onMiss = args.includes("--show") ? showMiss : undefined;
    const line = (item: RecallSetting & { hit: number; items: number; chars: number }, tried: number) =>
        `  上限 ${item.limit} 條、${item.budget} token：問起舊事 ${tried} 次，想起 ${item.hit} 次（${tried ? Math.round(item.hit / tried * 100) : 0}%）；平均帶 ${(item.items / Math.max(1, tried)).toFixed(1)} 條、${Math.round(item.chars / Math.max(1, tried))} 字`;
    for (const seed of numbers("seeds", "7")) for (const only of separate ? settings : [undefined]) {
        const started = performance.now();
        const label = `s${seed}${vectors ? "v" : ""}${only ? `n${only.limit}b${only.budget}` : ""}`;
        const r = await runMemorySimulation({ days, seed, vectors, label, onMiss, ...(only ? { recallLimit: only.limit, recallBudget: only.budget } : { compare: settings }) });
        const rows = only ? [{ ...only, hit: r.recallTried - r.recallMiss.length, items: r.recallItems * r.recallTried, chars: r.recallChars * r.recallTried }] : r.compare;
        say([
            `種子 ${seed}｜${vectors ? "有" : "沒"}設向量｜${days} 天（${Math.round((performance.now() - started) / 1000)} 秒）`,
            ...rows.map(row => line(row, r.recallTried)),
            `  聊到 ${r.facts} 件事，記了 ${r.memories} 條、事件盒 ${r.boxes} 個；漏記 ${r.missing.length}、重複 ${r.duplicate.length}、說話的人錯 ${r.wrongSpeaker.length}、日期錯 ${r.wrongDate.length}、跑到別人那 ${r.leaked.length}、收回的還在 ${r.retractedKept.length}、壞盒 ${r.brokenBoxes.length}`,
        ].join("\n"));
    }
}

if (process.argv[1]?.endsWith("memory-sim.ts")) void main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
