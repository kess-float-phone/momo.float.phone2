import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    clampCloudDailyCap,
    cloudGenerationLimits,
    DEFAULT_CLOUD_DAILY_CAP,
    loadCloudCapReachedToday,
    loadCloudDailyCap,
    localDayKey,
    localDayStartIso,
    recordCloudCapReached,
    saveCloudDailyCap,
} from "../../lib/push-cloud-cap";
import { saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import type { ApiConfig } from "../../lib/settings-types";
import { resolveSummaryFirstApiConfig } from "../../lib/summary-api-first";
import {
    ADAPTIVE_CONTEXT_SAFETY_CAP,
    DEFAULT_SHORT_TERM_TOKEN_BUDGET,
    limitLiveByHistoryCount,
    MAX_CONTEXT_MESSAGE_LIMIT,
    migrateContextRange,
    resolveContextHistoryLimit,
    resolveContextRangeMode,
} from "../../lib/context-range";
import { loadMemoryConfig } from "../../lib/memory-storage";
import { kvSet } from "../../lib/kv-db";
import { markPromptCacheBoundary, type LLMMessage } from "../../lib/llm-prompt-assembler";
import { buildProviderRequest, stripPromptCacheControl, toLlmRequestMessages } from "../../lib/llm-provider-adapter";
import {
    backgroundRetryDelayMs,
    BACKGROUND_RETRY_MAX_ATTEMPTS,
    isBackgroundRetryBlocked,
    recordBackgroundFailure,
    recordBackgroundSuccess,
} from "../../lib/background-retry";

// ── 1A 雲端代發每日上限 ─────────────────────────────

test("雲端上限：沒設定是 200，超出範圍夾回 10–2000", () => {
    assert.equal(loadCloudDailyCap(), DEFAULT_CLOUD_DAILY_CAP);
    assert.equal(clampCloudDailyCap(3), 10);
    assert.equal(clampCloudDailyCap(99999), 2000);
    assert.equal(clampCloudDailyCap("abc"), DEFAULT_CLOUD_DAILY_CAP);
    assert.equal(saveCloudDailyCap(50), 50);
    assert.equal(cloudGenerationLimits().dailyModelCalls, 50);
    saveCloudDailyCap(DEFAULT_CLOUD_DAILY_CAP);
});

test("雲端上限：一天照使用者當地日期切", () => {
    // 台北 +480：UTC 2026-03-01 17:00 已是當地 3/2 01:00
    const now = Date.UTC(2026, 2, 1, 17, 0);
    assert.equal(localDayKey(now, 480), "2026-03-02");
    assert.equal(localDayStartIso(now, 480), "2026-03-01T16:00:00.000Z");
    assert.equal(localDayStartIso(now, 0), "2026-03-01T00:00:00.000Z");
    assert.equal(localDayStartIso(now, -300), "2026-03-01T05:00:00.000Z");
});

test("雲端上限：到上限的記號只算今天", () => {
    const now = new Date();
    recordCloudCapReached(localDayKey(now.getTime(), -now.getTimezoneOffset()), 120);
    assert.equal(loadCloudCapReachedToday(now), 120);
    recordCloudCapReached("2000-01-01", 120);
    assert.equal(loadCloudCapReachedToday(now), null);
});

test("push-generate：照帳目列擋上限、失敗也記帳，舊的 50 次產出上限已拿掉", () => {
    const src = readFileSync(new URL("../../supabase/functions/push-generate/index.ts", import.meta.url), "utf8");
    assert.ok(!src.includes("DAILY_GENERATION_CAP"));
    // 上限超過 1000 也擋得住：問第 cap 筆存不存在，不靠 PostgREST 回傳的列數
    assert.ok(src.includes("&offset=${dailyCap - 1}&limit=1"));
    // 提示列建立時就標成已消費（舊版 App 不會卡著一列待處理）
    const noticeAt = src.indexOf("meta: { kind: MODEL_CALL_CAP_NOTICE_KIND");
    assert.ok(noticeAt > 0 && src.slice(noticeAt, noticeAt + 400).includes("consumed_at"));
    // 快捷動作第二輪帶上限；雲端重送前拿掉快取標記
    assert.ok(src.includes("...(payload.limits ? { limits: payload.limits } : {})"));
    assert.ok(src.includes("stripPromptCacheControl(payload.request?.body)"));
    const gateway = readFileSync(new URL("../../supabase/functions/ai-phone-push/index.ts", import.meta.url), "utf8");
    assert.ok(gateway.includes("meta->>kind=eq.push_generate_cap") && gateway.includes("cloudCap"));
    const shortcut = readFileSync(new URL("../../lib/shortcut-continuation-client.ts", import.meta.url), "utf8");
    assert.ok(shortcut.includes("limits: cloudGenerationLimits()") && shortcut.includes("stripPromptCacheControl(params.request.body)"));
    assert.ok(src.includes('MODEL_CALL_LEDGER_KIND = "push_generate_call"'));
    assert.ok(src.includes('MODEL_CALL_CAP_NOTICE_KIND = "push_generate_cap"'));
    assert.ok(src.includes("DEFAULT_DAILY_MODEL_CALL_CAP = 200"));
    // 上限檢查在呼叫模型之前
    const capAt = src.indexOf("MODEL_CALL_LEDGER_KIND}");
    const llmAt = src.indexOf("llm request started");
    assert.ok(capAt > 0 && llmAt > capAt);
    // 繁體標記也認
    assert.ok(src.includes("【發到微信】") || src.includes("發到微信"));
    const bailout = readFileSync(new URL("../../lib/push-bailout-client.ts", import.meta.url), "utf8");
    assert.equal(bailout.split("limits: cloudGenerationLimits()").length - 1, 3);
});

// ── 4A 作息／簡量人設先用記憶總結 API ─────────────────

const api = (id: string): ApiConfig => ({
    id, provider: "OpenAI", apiKey: "k", defaultModel: "m", enableImageRecognition: false, enableImageGeneration: false,
});

test("4A：明確選了記憶總結 API 就用它，沒選或已刪才用角色對話 API，都沒有回 null", () => {
    saveApiConfigs([api("chat"), api("summary"), api("global-only")]);
    saveBindingConfig({
        globalDefaults: {},
        characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "chat" }, appOverrides: {} }],
        memorySummaryApiConfigId: "summary",
    }, false);
    assert.equal(resolveSummaryFirstApiConfig("c1")?.id, "summary");

    saveBindingConfig({
        globalDefaults: {},
        characterBindings: [{ characterId: "c1", defaults: { apiConfigId: "chat" }, appOverrides: {} }],
        memorySummaryApiConfigId: "deleted",
    }, false);
    assert.equal(resolveSummaryFirstApiConfig("c1")?.id, "chat");

    saveBindingConfig({ globalDefaults: { apiConfigId: "global-only" }, characterBindings: [] }, false);
    assert.equal(resolveSummaryFirstApiConfig("c1")?.id, "global-only", "沒選總結 API 時照舊走對話繫結（含全域）");

    saveBindingConfig({ globalDefaults: {}, characterBindings: [] }, false);
    assert.equal(resolveSummaryFirstApiConfig("c1"), null);
});

test("4A：作息、簡量人設都改走 resolveSummaryFirstApiConfig，不經 resolveAuxiliaryApiConfig", () => {
    for (const file of ["../../lib/brief-persona.ts", "../../lib/char-routine.ts"]) {
        const src = readFileSync(new URL(file, import.meta.url), "utf8");
        assert.ok(src.includes("resolveSummaryFirstApiConfig("), file);
        assert.ok(!src.includes("resolveAuxiliaryApiConfig("), file);
    }
});

// ── 6 短期上下文範圍 ─────────────────────────────

test("上下文模式：預設自動調整（整理過的不送＋安全上限），關掉跳過就是自訂則數", () => {
    assert.equal(resolveContextRangeMode({}), "adaptive");
    assert.equal(resolveContextHistoryLimit({}), ADAPTIVE_CONTEXT_SAFETY_CAP);
    assert.equal(resolveContextRangeMode({ skipSummarizedRaw: false }), "manual");
    assert.equal(resolveContextHistoryLimit({ skipSummarizedRaw: false }), 500);
    assert.equal(resolveContextHistoryLimit({ skipSummarizedRaw: false, contextMessageLimit: 3 }), 10);
    assert.equal(resolveContextHistoryLimit({ skipSummarizedRaw: false, contextMessageLimit: 9000 }), 5000);
    assert.equal(resolveContextHistoryLimit({ skipSummarizedRaw: true, contextMessageLimit: 20 }), ADAPTIVE_CONTEXT_SAFETY_CAP);
});

test("上下文則數：只留最近 N 則對話，更早的跨 App 動態一起不送", () => {
    const pool = [
        { kind: "history", id: 0 }, { kind: "event", id: 1 }, { kind: "history", id: 2 },
        { kind: "event", id: 3 }, { kind: "history", id: 4 }, { kind: "history", id: 5 },
    ];
    const live = [0, 1, 2, 3, 4, 5];
    assert.deepEqual(limitLiveByHistoryCount(pool, live, 2), [4, 5]);
    assert.deepEqual(limitLiveByHistoryCount(pool, live, 3), [2, 3, 4, 5]);
    assert.deepEqual(limitLiveByHistoryCount(pool, live, 10), live);
    // 自動模式下被整理跳過的索引本來就不在 live 裡，數的是剩下的
    assert.deepEqual(limitLiveByHistoryCount(pool, [3, 4, 5], 2), [4, 5]);
});

test("遷移：預算還是舊預設 100000 才換 24000，自訂的原樣保留；關掉跳過的人給最大則數", () => {
    assert.deepEqual(migrateContextRange({ shortTermTokenBudget: 100000 }), { contextRangeMigrated: true, shortTermTokenBudget: DEFAULT_SHORT_TERM_TOKEN_BUDGET });
    assert.deepEqual(migrateContextRange({ shortTermTokenBudget: 60000 }), { contextRangeMigrated: true });
    assert.deepEqual(migrateContextRange({ skipSummarizedRaw: false, shortTermTokenBudget: 80000 }), { contextRangeMigrated: true, contextMessageLimit: MAX_CONTEXT_MESSAGE_LIMIT });
    // 選了「整理過的也全部送」的人：預算不動（還是舊預設也不縮），沒存過的寫回舊預設
    assert.deepEqual(migrateContextRange({ skipSummarizedRaw: false, contextMessageLimit: 120, shortTermTokenBudget: 100000 }), { contextRangeMigrated: true });
    assert.deepEqual(migrateContextRange({ skipSummarizedRaw: false }), { contextRangeMigrated: true, shortTermTokenBudget: 100000, contextMessageLimit: MAX_CONTEXT_MESSAGE_LIMIT });
    assert.equal(migrateContextRange({ contextRangeMigrated: true, shortTermTokenBudget: 100000 }), null);
});

test("遷移：讀設定時套用一次，自訂預算與則數不被改", () => {
    kvSet("ai_phone_memory_config_v1", JSON.stringify({ configVersion: 2, shortTermTokenBudget: 37000, skipSummarizedRaw: false, contextMessageLimit: 80 }));
    let cfg = loadMemoryConfig();
    assert.equal(cfg.shortTermTokenBudget, 37000);
    assert.equal(cfg.contextMessageLimit, 80);
    assert.equal(cfg.skipSummarizedRaw, false);
    assert.equal(cfg.contextRangeMigrated, true);

    kvSet("ai_phone_memory_config_v1", JSON.stringify({ configVersion: 2, shortTermTokenBudget: 100000 }));
    cfg = loadMemoryConfig();
    assert.equal(cfg.shortTermTokenBudget, 24000);
    // 遷移過之後使用者再改回 100000 也不會再被換掉
    kvSet("ai_phone_memory_config_v1", JSON.stringify({ ...cfg, shortTermTokenBudget: 100000 }));
    assert.equal(loadMemoryConfig().shortTermTokenBudget, 100000);
});

// ── 6e Anthropic 原生快取斷點 ─────────────────────────

function samplePayload(mixedTail = false): LLMMessage[] {
    return [
        { role: "system", content: "人設與世界書" },
        { role: "user", content: "舊訊息", _debugMeta: { _fromHistory: true } },
        { role: "assistant", content: "舊回覆", _debugMeta: { _fromHistory: true } },
        { role: "user", content: "最新訊息", _debugMeta: { _fromHistory: true, ...(mixedTail ? { _mixedTail: true } : {}) } },
        { role: "system", content: "此刻：週三晚上" },
    ];
}

test("快取斷點：標在最後一則聊天紀錄；混進非紀錄內容就不標", () => {
    const msgs = samplePayload();
    markPromptCacheBoundary(msgs);
    assert.deepEqual(msgs.map(m => m._debugMeta?._cacheBoundary === true), [false, false, false, true, false]);
    const mixed = samplePayload(true);
    markPromptCacheBoundary(mixed);
    assert.ok(mixed.every(m => !m._debugMeta?._cacheBoundary));
});

test("快取斷點：Anthropic 原生在 system 尾與最後一則紀錄設 cache_control；OpenAI 相容不變", () => {
    const msgs = samplePayload();
    markPromptCacheBoundary(msgs);
    const anthropic = buildProviderRequest({ ...api("a"), provider: "Anthropic", defaultModel: "claude-sonnet-4-6" }, null, toLlmRequestMessages(msgs));
    assert.equal(anthropic.providerKind, "anthropic");
    const system = anthropic.body.system as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(system));
    assert.deepEqual(system[system.length - 1].cache_control, { type: "ephemeral" });
    const bodyMessages = anthropic.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> | string }>;
    const marked = bodyMessages.filter(m => Array.isArray(m.content) && m.content.some(part => part.cache_control));
    assert.equal(marked.length, 1);
    assert.ok(JSON.stringify(marked[0].content).includes("最新訊息"));
    assert.ok(!JSON.stringify(bodyMessages[bodyMessages.length - 1]).includes("cache_control") || bodyMessages[bodyMessages.length - 1] === marked[0]);

    const openai = buildProviderRequest(api("o"), null, toLlmRequestMessages(msgs));
    assert.ok(!JSON.stringify(openai.body).includes("cache_control"));
    assert.ok(!JSON.stringify(openai.body).includes("cacheBreakpoint"));

    // 沒有斷點（例如尾巴混了內容）時 system 維持字串
    const plain = buildProviderRequest({ ...api("a"), provider: "Anthropic", defaultModel: "claude-sonnet-4-6" }, null, toLlmRequestMessages(samplePayload(true)));
    assert.equal(typeof plain.body.system, "string");
});

test("雲端快照：拿掉 cache_control，system 併回字串；沒有標記就原樣回傳", () => {
    const msgs = samplePayload();
    markPromptCacheBoundary(msgs);
    const req = buildProviderRequest({ ...api("a"), provider: "Anthropic", defaultModel: "claude-sonnet-4-6" }, null, toLlmRequestMessages(msgs));
    const stripped = stripPromptCacheControl(req.body);
    assert.ok(!JSON.stringify(stripped).includes("cache_control"));
    assert.equal(typeof stripped.system, "string");
    assert.ok(JSON.stringify(req.body).includes("cache_control"), "不改原本的請求（互動聊天照樣用快取）");
    const plain = { model: "x", messages: [{ role: "user", content: "cache_control" }] };
    assert.equal(stripPromptCacheControl(plain), plain);
    for (const file of ["../../lib/push-bailout-client.ts", "../../lib/push-bridge-sync.ts"]) {
        const src = readFileSync(new URL(file, import.meta.url), "utf8");
        assert.ok(!/body: (req|request|params\.request|input\.request)\.body,/.test(src), file);
    }
});

// ── 冷場重連／經期關心的退避 ─────────────────────────

test("背景重試：1、2、4… 分鐘退避，最多 1 小時；只提示一次；試滿就停；成功清掉", () => {
    assert.equal(backgroundRetryDelayMs(1), 60_000);
    assert.equal(backgroundRetryDelayMs(3), 240_000);
    assert.equal(backgroundRetryDelayMs(20), 3_600_000);
    const key = "idle:r1:123";
    let now = new Date(2026, 5, 15, 1).getTime(); // 重試到試滿都還在同一天
    const first = recordBackgroundFailure(key, now);
    assert.equal(first.notify, true);
    assert.equal(isBackgroundRetryBlocked(key, now + 30_000), true);
    assert.equal(isBackgroundRetryBlocked(key, now + 60_000), false);
    let notices = 1;
    for (let i = 2; i <= BACKGROUND_RETRY_MAX_ATTEMPTS; i += 1) {
        now += backgroundRetryDelayMs(i - 1);
        const r = recordBackgroundFailure(key, now);
        if (r.notify) notices += 1;
        if (i === BACKGROUND_RETRY_MAX_ATTEMPTS) assert.equal(r.gaveUp, true);
    }
    assert.equal(notices, 1);
    assert.equal(isBackgroundRetryBlocked(key, now + 10 * 3_600_000), true);
    // 隔天次數歸零：等完上一輪間隔就再試
    const tomorrow = new Date(now); tomorrow.setDate(tomorrow.getDate() + 1); tomorrow.setHours(12, 0, 0, 0);
    assert.equal(isBackgroundRetryBlocked(key, tomorrow.getTime()), false);
    const again = recordBackgroundFailure(key, tomorrow.getTime());
    assert.equal(again.gaveUp, false);
    assert.equal(again.retryInMs, 60_000);
    assert.equal(again.notify, false, "同一件事不重複提示");
    recordBackgroundSuccess(key, now);
    assert.equal(isBackgroundRetryBlocked(key, now), false);
});

// ── 雲端解析器認繁體 ─────────────────────────────

test("微信助手：快捷動作簡繁都認", async () => {
    // 執行時 .mjs 沒有型別宣告，用變數路徑讓型別檢查不去找宣告檔
    const corePath: string = "../../tools/weixin-local-assistant/assistant-core.mjs";
    const core = await import(corePath) as {
        extractWeixinShortcutRequest: (text: string, actions: Array<{ name: string }>) => { requestedName?: string } | null;
    };
    assert.equal(core.extractWeixinShortcutRequest("好\n【快捷動作：開燈】", [{ name: "開燈" }])?.requestedName, "開燈");
    assert.equal(core.extractWeixinShortcutRequest("好\n【快捷动作：開燈】", [{ name: "開燈" }])?.requestedName, "開燈");
});
