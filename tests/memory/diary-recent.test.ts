// 寫日記附帶的近況：以前的日記不重複放，群聊、朋友圈、查手機只帶最近三天；禁詞補兩組（2027-01-01）
import test from "node:test";
import assert from "node:assert/strict";
import { heavyChat, NOW } from "./helpers/heavy-chat";
import { letterFocusRule } from "../../lib/future-letters";
import { houseProse, saveProse, PROSE_DEFAULTS } from "../../lib/house-prose";
import { HOLIDAY_RULE, TONE_RULE, withoutToneLines } from "../../lib/tone-rule-text";
import { withPlainTaiwan } from "../../lib/tone-rule";
import { saveDiaryEntries } from "../../lib/diary-entry-storage";
import { upsertImportedChatMessage } from "../../lib/chat-storage";
import { setLastSummarizedTimestamp } from "../../lib/memory-storage";

test("日記的近況：沒有以前的日記，朋友圈和整理過的群聊只到三天前；別的 App 照舊", async () => {
    const h = await heavyChat();
    const at = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
    saveDiaryEntries([{ id: "dd", characterId: h.id, characterName: "周遠", title: "舊日記", dateLabel: "", mood: "", weather: "", tags: [], body: "那天修好了船舵", blocks: [], createdAt: at(1), updatedAt: at(1) }] as any);
    const say = (id: string, days: number, content: string) => upsertImportedChatMessage({ id, sessionId: h.group.id, role: "user", content, status: "sent", createdAt: at(days) } as any);
    for (const id of h.ids) setLastSummarizedTimestamp(id, at(10)); // 先倒回去，匯入的才不算晚補
    say("old", 6, "六天前的群聊話題"); say("new", 1, "昨天的群聊話題");
    const all = (app: string) => h.recent(app).unifiedRecentItems.flatMap(item => item.kind === "event" ? [item.text] : []).join("\n");
    for (const id of h.ids) setLastSummarizedTimestamp(id, at(2));
    const diary = all("diary"), other = all("xiaohongshu");
    assert.ok(!diary.includes("那天修好了船舵") && other.includes("那天修好了船舵"));
    assert.ok(diary.includes("昨天的群聊話題") && !diary.includes("六天前的群聊話題"));
    assert.ok(diary.includes("豆花"), "三天內的朋友圈還在");
    for (const id of h.ids) setLastSummarizedTimestamp(id, at(8));
    assert.ok(all("diary").includes("六天前的群聊話題"), "還沒整理進記憶的照帶");
});

test("禁詞：膽子、點火兩組在共用的禁用套話裡；這會兒、一會兒在台灣用語和整理記憶的規則裡", () => {
    for (const word of ["膽子肥了", "還敢……", "點火、惹火", "真的起火、滅火照寫"]) assert.ok(houseProse("base").includes(word), word);
    for (const word of ["這會兒、一會兒"]) { assert.ok(TONE_RULE.includes(word)); assert.ok(withPlainTaiwan("整理").includes("「這會兒」「一會兒」")); }
    for (const text of [letterFocusRule(), letterFocusRule(true)]) for (const word of ["1～2 件", "禁止照抄記憶裡的原句", "萬用套話收尾"]) assert.ok(text.includes(word));
    const noHoliday = TONE_RULE.replace(HOLIDAY_RULE, "");
    for (const old of [noHoliday, noHoliday.replace("這會兒、一會兒、", "")]) assert.equal(withoutToneLines(`前面\n- ${old}\n後面`), "前面\n後面");
});

test("過年只用在農曆年：角色說話和整理記憶都帶同一條，一次；她自己這樣說、世界觀年節不同照原本的", () => {
    for (const part of ["只用在農曆年", "1 月 1 日叫元旦或新年", "12 月 31 日叫跨年", "禁止說成過年", "使用者自己這樣說", "世界觀設定的年節不同時"]) assert.ok(HOLIDAY_RULE.includes(part), part);
    for (const text of [TONE_RULE, withPlainTaiwan("整理")]) assert.equal(text.split(HOLIDAY_RULE).length, 2);
});

test("改過內建文風的人也收得到新的兩組，只收一份", () => {
    const old = PROSE_DEFAULTS.common.split("\n").filter(line => !line.startsWith("- 膽子、還敢") && !line.startsWith("- 火的套話")).join("\n");
    saveProse("common", `${old}\n- 我自己加的一行`);
    const sent = houseProse("story");
    assert.equal(sent.split("- 火的套話").length, 2); assert.equal(sent.split("- 膽子、還敢").length, 2); assert.ok(sent.includes("我自己加的一行"));
    saveProse("common", null);
});
