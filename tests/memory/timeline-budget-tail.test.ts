// 劇情、日記、查手機等 App 讀私聊短期素材：私聊條目照短期預算從最新往回產生到「更早的一定會被截掉」就停，
// 不再把整段私聊逐則格式化。各種設定（預算大小、整理水位、整理過的也送、目前對話新舊、私聊來源關掉）下，
// prepareShortTermContext 的每個回傳欄位都要和全部產生時一模一樣。
import "./helpers/env";
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import * as cs from "../../lib/chat-storage";
import { loadNativeTimeline, prepareShortTermContext, setDirectChatBudgetWalkForTest } from "../../lib/short-term-assembler";
import { loadMemoryConfig, saveMemoryConfig, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import type { ChatMessage } from "../../lib/chat-storage";
import { lastVisibleChatMessages } from "../../lib/checkphone-engine";
import "./helpers/fake-idb";
import { MIN, XIA, installFakeNetwork, setupHer, type Captured } from "./helpers/her-setup";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const N = 3000;
let privId = "";
let groupId = "";
const baseConfig = () => ({ ...loadMemoryConfig() });
let original: ReturnType<typeof loadMemoryConfig>;

before(async () => {
    const sink: Captured[] = [];
    installFakeNetwork(sink);
    const env = await setupHer(NOW);
    privId = env.priv.id;
    groupId = env.group.id;
    original = baseConfig();
    const warn = console.warn;
    console.warn = () => {};
    // 私聊 3000 則，長短不一，夾著系統備註、空白、撤回、工具通知、貼圖
    for (let k = 0; k < N; k++) {
        const at = new Date(NOW - (N - k) * 2 * MIN).toISOString();
        const kind = k % 13;
        if (kind === 0) cs.pushChatMessage({ sessionId: privId, role: "system", content: `系統備註 ${k}`, createdAt: at } as never);
        else if (kind === 1) cs.pushChatMessage({ sessionId: privId, role: "assistant", content: "  ", createdAt: at } as never);
        else if (kind === 2) cs.pushChatMessage({ sessionId: privId, role: "user", content: `撤回 ${k}`, isRetracted: true, createdAt: at } as never);
        else if (kind === 3) cs.pushChatMessage({ sessionId: privId, role: "system", content: "工具", mediaType: "tool_notice", createdAt: at } as never);
        else if (kind === 4) cs.pushChatMessage({ sessionId: privId, role: "user", content: "", mediaType: "sticker", mediaData: { label: "抱抱" }, createdAt: at } as never);
        else cs.pushChatMessage({ sessionId: privId, role: k % 2 ? "assistant" : "user", content: `第 ${k} 句`.padEnd(8 + (k * 7) % 90, "嗯"), createdAt: at } as never);
    }
    for (let k = 0; k < 40; k++) {
        cs.pushChatMessage({ sessionId: groupId, role: k % 2 ? "assistant" : "user", senderName: "沈星回", content: `群聊 ${k}`, createdAt: new Date(NOW - (40 - k) * 37 * MIN + 30_000).toISOString() } as never);
    }
    console.warn = warn;
});

after(() => {
    setDirectChatBudgetWalkForTest(true);
    saveMemoryConfig(original);
});

function storyHistory(endAt: number, count: number): ChatMessage[] {
    return Array.from({ length: count }, (_, i) => ({
        id: `story_${endAt}_${i}`, sessionId: "story", role: i % 2 ? "assistant" : "user",
        content: `劇情第 ${i} 段`.padEnd(30, "，"), createdAt: new Date(endAt - (count - i) * 3 * MIN).toISOString(),
    } as unknown as ChatMessage));
}

function compare(label: string, appId: string, history: ChatMessage[] = []) {
    setDirectChatBudgetWalkForTest(false);
    const full = prepareShortTermContext(XIA, appId, { history });
    setDirectChatBudgetWalkForTest(true);
    const fast = prepareShortTermContext(XIA, appId, { history });
    assert.deepEqual(fast, full, `${label}／${appId}`);
    return full;
}

const APPS = ["story", "diary", "checkphone", "xiaohongshu", "threads", "calendar", "group_chat"];

test("各 App、各種預算與整理設定下，短期上下文和全部產生時完全相同", () => {
    const variants: Array<[string, Partial<ReturnType<typeof loadMemoryConfig>>, string | null]> = [
        ["預設", {}, null],
        ["小預算", { shortTermTokenBudget: 600 }, null],
        ["極小預算", { shortTermTokenBudget: 1 }, null],
        ["大預算", { shortTermTokenBudget: 100000 }, null],
        ["自訂範圍 50 則", { skipSummarizedRaw: false, contextMessageLimit: 50, shortTermTokenBudget: 2000 }, null],
        ["整理水位在中段", { shortTermTokenBudget: 1500 }, new Date(NOW - 400 * MIN).toISOString()],
        ["整理水位在最新之後", { shortTermTokenBudget: 1500, summarizedRawTail: 5 }, new Date(NOW + MIN).toISOString()],
        ["整理保留 200 則", { shortTermTokenBudget: 800, summarizedRawTail: 200 }, new Date(NOW - 100 * MIN).toISOString()],
        ["預算 0（不截）", { shortTermTokenBudget: 0 }, null],
        ["大預算＋整理水位", { shortTermTokenBudget: 100000 }, new Date(NOW - 400 * MIN).toISOString()],
        ["不截＋整理水位", { shortTermTokenBudget: 0 }, new Date(NOW - 60 * MIN).toISOString()],
        ["不截＋整理保留 200 則", { shortTermTokenBudget: 0, summarizedRawTail: 200 }, new Date(NOW - 100 * MIN).toISOString()],
        ["整理過的也送＋水位", { skipSummarizedRaw: false, contextMessageLimit: 5000, shortTermTokenBudget: 3000 }, new Date(NOW - 60 * MIN).toISOString()],
    ];
    for (const [label, patch, mark] of variants) {
        saveMemoryConfig({ ...original, ...patch });
        setLastSummarizedTimestamp(XIA, mark ?? "");
        for (const appId of APPS) compare(label, appId);
        // 目前對話（劇情）比私聊新、比私聊舊、穿插在私聊中間
        compare(label, "story", storyHistory(NOW + 30 * MIN, 20));
        compare(label, "story", storyHistory(NOW - 3000 * MIN, 20));
        compare(label, "story", storyHistory(NOW - 200 * MIN, 120));
    }
    saveMemoryConfig(original);
    setLastSummarizedTimestamp(XIA, "");
});

test("私聊來源關掉：一筆私聊都不產生，結果相同", () => {
    saveMemoryConfig({ ...original, shortTermAllowedSources: { ...(original.shortTermAllowedSources ?? {}), chat: false } });
    for (const appId of APPS) compare("私聊關掉", appId);
    saveMemoryConfig(original);
});

test("照預算往回產生確實只做尾端", () => {
    const full = loadNativeTimeline(XIA, { appId: "story" });
    const fast = loadNativeTimeline(XIA, { appId: "story", directChatBudget: { minEntries: 30, tokens: 2000, countAfter: null } });
    const ids = new Set(cs.loadChatMessages(privId).map(m => m.id));
    const direct = (list: typeof full) => list.filter(e => ids.has(e.id));
    assert.ok(direct(full).length > 2000);
    assert.ok(direct(fast).length < 200, `只產生 ${direct(fast).length} 筆`);
    assert.deepEqual(direct(fast), direct(full).slice(-direct(fast).length));
});

test("同一時間的一串訊息（含同時間的群聊）：不會在同時間的中間停下", () => {
    const warn = console.warn;
    console.warn = () => {};
    // 尾端 80 則私聊，每 8 則共用同一個時間，群聊也有同時間的訊息
    for (let k = 0; k < 80; k++) {
        const at = new Date(NOW + (1 + Math.floor(k / 8)) * MIN).toISOString();
        cs.pushChatMessage({ sessionId: privId, role: k % 2 ? "assistant" : "user", content: `同時 ${k}`.padEnd(20 + k, "啊"), createdAt: at } as never);
        if (k % 8 === 3) cs.pushChatMessage({ sessionId: groupId, role: "user", senderName: "沈星回", content: `同時群聊 ${k}`, createdAt: at } as never);
    }
    console.warn = warn;
    for (const [budget, mark, tail] of [[300, null, 30], [700, null, 12], [100000, new Date(NOW + 4 * MIN).toISOString(), 12], [0, new Date(NOW + 6 * MIN).toISOString(), 12]] as const) {
        saveMemoryConfig({ ...original, shortTermTokenBudget: budget, summarizedRawTail: tail });
        setLastSummarizedTimestamp(XIA, mark ?? "");
        for (const appId of APPS) compare(`同時間 ${budget}`, appId);
        compare(`同時間 ${budget}`, "story", storyHistory(NOW + 5 * MIN, 10));
    }
    saveMemoryConfig(original);
    setLastSummarizedTimestamp(XIA, "");
});

test("查手機的真實會話：最後 N 則看得到的訊息＝整段篩完再取尾端", () => {
    const msgs = cs.loadChatMessages(privId);
    const all = lastVisibleChatMessages(msgs, Infinity);
    assert.ok(all.length > 1000 && all.length < msgs.length, "有篩掉系統備註、空白、工具通知");
    for (const n of [1, 10, 37]) assert.deepEqual(lastVisibleChatMessages(msgs, n), all.slice(-n), `最後 ${n} 則`);
    assert.deepEqual(lastVisibleChatMessages([], 10), []);
});

test("目前對話時間格式不一或私聊沒排好時照舊全部產生", () => {
    const odd = storyHistory(NOW, 5);
    (odd[2] as { createdAt: string }).createdAt = "2026-12-20 11:00:00";
    compare("目前對話時間格式不一", "story", odd);
    const warn = console.warn;
    console.warn = () => {};
    cs.pushChatMessage({ sessionId: privId, role: "user", content: "時間倒退的一則", createdAt: new Date(NOW - 99999 * MIN).toISOString() } as never);
    console.warn = warn;
    compare("私聊沒排好", "diary");
    compare("私聊沒排好", "story", storyHistory(NOW - 500 * MIN, 30));
});
