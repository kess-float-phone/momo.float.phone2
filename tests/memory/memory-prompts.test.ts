// 她存的整理提示詞：跟歷代內建版逐份比，舊版和只差幾個字的自動換、留底、可還原；自己寫的不動
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { kvGet, kvSet } from "../../lib/kv-db";
import { PAST_PROMPTS } from "../../lib/memory-prompt-history";
import { BUILTIN, PROMPT_FIELD, clashing, matchPrompt, promptSay, restorePrompt } from "../../lib/memory-prompts";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { DEFAULT_MEMORY_CONFIG, type MemoryConfig } from "../../lib/memory-types";
import { examSetup, ownPrompts } from "../../lib/memory-exam/host";

const KEY = "ai_phone_memory_config_v1";
const open = (over: Partial<MemoryConfig>) => { kvSet(KEY, JSON.stringify({ ...DEFAULT_MEMORY_CONFIG, promptsRound: undefined, ...over })); return loadMemoryConfig(); };

test("每一版內建的都認得：長期、核心分開比，換成現在的，原本那份一字不差留著", () => {
    for (const past of PAST_PROMPTS) {
        const field = PROMPT_FIELD[past.kind], other = past.kind === "core" ? "summarizationPrompt" : "coreMemoryPrompt", config = open({ [field]: past.text, [other]: "我自己寫的：{{events}}" });
        assert.equal(matchPrompt(past.kind, past.text).kind, "past", past.from);
        assert.equal(config[field], BUILTIN[past.kind]); assert.equal(config[other], "我自己寫的：{{events}}");
        assert.equal(config.promptBackup?.[past.kind]?.text, past.text); assert.equal(config.promptBackup?.[past.kind]?.from, past.from);
    }
});

test("只差幾個字：換掉，寫明差在哪句；多寫一行、改一大段的是自己寫的，一字不動，列出打架的句子", () => {
    const past = PAST_PROMPTS.filter(item => item.kind === "summary").at(-1)!, near = past.text.replace("像在寫自己的日記", "像在寫日記");
    const config = open({ summarizationPrompt: near });
    assert.equal(config.summarizationPrompt, BUILTIN.summary); assert.equal(config.promptBackup!.summary!.diff.length, 1); assert.match(config.promptBackup!.summary!.diff[0], /像在寫日記/);
    for (const mine of [`${past.text}\n- 她說的晚安也要記`, past.text.replace(/- 不要寫空泛[^\n]*/, "- 寒暄也要寫，寫得越細越好，連語氣都要留下來給我看")]) {
        assert.equal(open({ summarizationPrompt: mine }).summarizationPrompt, mine); assert.equal(loadMemoryConfig().promptBackup, undefined);
        assert.ok(clashing("summary", mine).some(line => /correct/.test(line))); assert.match(promptSay(loadMemoryConfig(), "summary"), /你自己的（最像/);
    }
    assert.deepEqual(clashing("summary", BUILTIN.summary), []); assert.deepEqual(clashing("core", BUILTIN.core), []);
});

test("還原：換回原本那份；重開、再存設定都不會又被換掉，備份也還在", () => {
    const past = PAST_PROMPTS.find(item => item.kind === "core" && item.from > "2026-12-20")!;
    saveMemoryConfig(restorePrompt(open({ coreMemoryPrompt: past.text }), "core"));
    for (let i = 0; i < 2; i++) { const again = loadMemoryConfig(); assert.equal(again.coreMemoryPrompt, past.text); assert.equal(again.promptBackup?.core?.text, past.text); saveMemoryConfig({ ...again, summarizationEventInterval: 30 + i }); }
    // 以後內建的又換一輪也一樣
    saveMemoryConfig({ ...loadMemoryConfig(), promptsRound: 0 }); assert.equal(loadMemoryConfig().coreMemoryPrompt, past.text);
});

test("比過一次就不再比；沒有要換的設定其他欄位不動", () => {
    open({ longTermRecallLimit: 7 }); const raw = kvGet(KEY);
    assert.equal(loadMemoryConfig().longTermRecallLimit, 7); loadMemoryConfig(); assert.equal(kvGet(KEY), raw);
});

test("記憶測驗：平常用哪份、這次送哪份分開寫；自己寫的能考那份，也能改考內建的", () => {
    newChar(); const mine = "我自己寫的規則，輸出 JSON 陣列：{{events}}";
    saveMemoryConfig({ ...loadMemoryConfig(), summarizationPrompt: mine });
    const own = examSetup(), builtin = examSetup({ builtin: true });
    assert.ok("setup" in own && "setup" in builtin); assert.ok(ownPrompts());
    assert.equal(own.setup.prompts.summary.text, mine); assert.match(own.setup.prompts.summary.sent, /你自己的/); assert.equal(own.setup.prompts.core.sent, "內建的");
    assert.equal(builtin.setup.prompts.summary.text, undefined); assert.equal(builtin.setup.prompts.summary.sent, "內建的"); assert.match(builtin.setup.prompts.summary.usual, /你自己的/);
});
