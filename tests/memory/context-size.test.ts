// 送出去的內容收短：收短之後，約定、過敏、她昨天說的、他自己發過的貼文、信裡提過的事都還找得到（docs/slim-talk/context-size.md）
import test from "node:test";
import assert from "node:assert/strict";
import { heavyChat, NOW, textOf } from "./helpers/heavy-chat";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { fitMoments, photoNote, SHORT_TERM_MOMENT_CHARS, SHORT_TERM_MOMENT_POSTS } from "../../lib/moments-short-term";
import { ATTACHED_CHAT_TAIL, fitAttachedChat } from "../../lib/attached-chat";
import { capGroupRecall, GROUP_MEMBER_RECALL_LIMIT } from "../../lib/group-memory-cap";
import { buildRealWorldGroupBlock } from "../../lib/real-world/prompt";
import { buildGroupMemberSchedule } from "../../lib/group-schedule";
import { buildCalendarScheduleMarker, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { buildWorldBookScan } from "../../lib/llm-prompt-assembler";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("群聊日程");

const has = (text: string, words: string[]) => { for (const word of words) assert.ok(text.includes(word), `找不到「${word}」`); };
const section = (text: string, name: string) => new RegExp(`<member name="${name}">\\n(?:(?!</member>)[\\s\\S])*?<calendarSchedule>\\n([\\s\\S]*?)</calendarSchedule>`).exec(text)?.[1] ?? "";
const itemsOf = (context: ReturnType<Awaited<ReturnType<typeof heavyChat>>["recent"]>) => context.unifiedRecentItems.flatMap(item => item.kind === "event" ? [item.text] : []);

test("群聊：約定、過敏、不要提的、他發過的貼文、信裡的事都還在", async () => {
    const h = await heavyChat();
    for (const kind of ["text", "offline"]) {
        const text = textOf(await h.groupPack(kind));
        has(text, ["對花生過敏", "元旦早上一起去看日出", "不想再提起前公司", "取名叫豆花", "豆花這名字是我取的", "修外婆留給她的懷錶"]);
    }
});

test("群聊日程：此刻、今天剩下的、明天的重點；約好的不管哪天都留，其他天的不帶", async () => {
    const h = await heavyChat();
    const whole = section(textOf(await h.groupPack("text")), "周遠"), own = whole.replace(/最近跟誰一起做過[^\n]*(?:\n- [^\n]*)+/, "");
    // 過去的只留跟別的角色一起做過的
    has(whole, ["- 2026-12-21 週一，跟林澄、許河、方野，在碼頭工作室：擦工具收尾"]);
    has(own, ["你此刻的日程：", "今天剩下的（2026-12-22 週二）：22:00-22:40", "明天的重點（2026-12-23 週三）：", "船東來驗收", "陪小滿看燈會", "和林澄一起試菜", "陪小滿去看牙醫"]);
    for (const gone of ["2026-12-21", "2026-12-24", "2026-12-27", "午餐吃麵"]) assert.ok(!own.includes(gone), `還帶著 ${gone}`);
    assert.ok(own.length < buildCalendarScheduleMarker("character", h.id, "2026-12-21").length / 3);
    // 她說取消了的，標記照留，不會變成照常要去
    const plan = { id: "gone", date: "2026-12-27", startTime: "09:00", endTime: "10:00", location: "碼頭", title: "和小滿釣魚", source: "manual", kind: "meetup", cancelled: { id: "x", at: "" } };
    upsertCalendarScheduleItem("character", h.id, "2026-12-21", plan as never);
    if (buildCalendarScheduleMarker("character", h.id, "2026-12-21").includes("取消")) assert.match(buildGroupMemberSchedule(h.id, new Date(NOW)), /和小滿釣魚[^；\n]*取消/);
    // 私聊線下跟群聊一樣短（2027-01-01）：過去那幾天不帶，約好的照留
    const offline = textOf(await h.offline(h.first));
    has(offline, ["今天剩下的（2026-12-22 週二）", "陪小滿看燈會", "陪小滿去看牙醫"]);
    assert.ok(!offline.includes("2026-12-21 週一："));
});

test("群聊現實世界：一字不差的合成一段、寫明是誰；差一個字就各寫各的", async () => {
    const h = await heavyChat();
    const block = buildRealWorldGroupBlock(h.ids.map((id, i) => ({ id, name: ["周遠", "林澄", "許河", "方野"][i] })), "小滿");
    assert.match(block, /^- 周遠、林澄、許河、方野：能不能見面 只能用特殊的方式見面：/m);
    assert.match(block, /只用在周遠、林澄、許河身上；跟其他規則寫的不同時，包含能不能見面、怎樣算見面，都照這段/);
    assert.equal(block.split("你們住在同一座靠海的小城").length - 1, 2);
    assert.match(block, /^- 方野：所在地 北岸.*只用在方野身上.*他剛搬來。$/m);
    for (const [name, place] of [["周遠", "東"], ["林澄", "西"], ["許河", "南"]]) assert.match(block, new RegExp(`^- ${name}：所在地 ${place}岸（和小滿不在同一個世界，禁止算兩地的距離`, "m"));
    // 只有一位時照舊寫在他自己那行
    assert.match(buildRealWorldGroupBlock([{ id: h.ids[0], name: "周遠" }], "小滿"), /^- 周遠：.*能不能見面.*只用在周遠身上/m);
});

test("朋友圈：最近 8 則、2,500 字內；正文和她的留言都在，照片剩一小句，別人的留言先拿掉", async () => {
    const h = await heavyChat();
    const posts = itemsOf(h.recent("diary")).filter(text => text.startsWith("[朋友圈"));
    assert.equal(posts.length, SHORT_TERM_MOMENT_POSTS);
    assert.ok(posts.join("").length <= SHORT_TERM_MOMENT_CHARS);
    const boat = posts.find(text => text.includes("豆花"))!;
    has(boat, ["附了一張照片：一艘漆成淡黃色的小木船浮在碼頭邊", "豆花這名字是我取的欸"]);
    assert.ok(!boat.includes("底片顆粒"));
    // 整理記憶讀的還是原文
    has(loadNativeTimeline(h.id).find(entry => entry.id === "mo12")!.content, ["底片顆粒", "[照片:"]);
    assert.equal(photoNote(undefined), "");
    const line = (text: string, keep: boolean) => ({ before: "", text, after: "", keep });
    const crowded = fitMoments(Array.from({ length: 9 }, (_, i) => ({ id: i, content: "", momentShort: { head: { before: "", text: `第${i}則`, after: "" }, lines: [line("路人".repeat(200), false), line(`她在第${i}則說的`, true)] } })));
    assert.ok(crowded.reduce((sum, entry) => sum + entry.content.length, 0) <= SHORT_TERM_MOMENT_CHARS);
    assert.deepEqual(crowded.map(entry => entry.id), [1, 2, 3, 4, 5, 6, 7, 8]);
    for (const entry of crowded) has(entry.content, [`第${entry.id}則`, `她在第${entry.id}則說的`]);
});

test("附帶的線上私聊：整理過的只留最近 20 則，還沒整理的全帶；信整理過只留開頭", async () => {
    const h = await heavyChat();
    for (const app of ["diary", "moments"]) {
        const chats = itemsOf(h.recent(app)).filter(text => text.startsWith("[私聊"));
        has(chats.join("\n"), ["第 200 件", "我昨天把腳踏車鑰匙弄丟了", "一隻叫麻糬的貓", "外婆留給我的懷錶停了"]);
        assert.ok(!chats.join("\n").includes("第 198 件"), "整理過、又不在最近 20 則的不帶");
        const watch = chats.find(text => text.includes("懷錶"))!;
        assert.ok(watch.length < 200, "整理過的信只留開頭");
        assert.ok(chats.find(text => text.includes("麻糬"))!.includes("後來我一直在想要怎麼跟你說這件事。".repeat(8)), "還沒整理的信照帶全文");
        assert.ok(chats.join("\n").includes("禁止為了這封信在聊天裡另外回一次"));
    }
    for (const history of [h.first, h.going]) has(textOf(await h.offline(history)), ["我昨天把腳踏車鑰匙弄丟了", "一隻叫麻糬的貓", "對花生過敏"]);
    // 她選「自訂最近幾則」：照她的，不收
    const before = loadMemoryConfig();
    saveMemoryConfig({ ...before, skipSummarizedRaw: false, contextMessageLimit: 300 });
    has(itemsOf(h.recent("diary")).join("\n"), ["第 100 件", "第 198 件"]);
    saveMemoryConfig(before);
    // 全部整理過：線下也接得上最近 20 則
    const all = await heavyChat(260);
    const recent = itemsOf(all.recent("diary")).filter(text => text.startsWith("[私聊") && !text.includes("[私聊事件]"));
    assert.equal(recent.length, ATTACHED_CHAT_TAIL);
    has(textOf(await all.offline(all.going)), ["好想喝紅豆湯", "修外婆留給她的懷錶"]);
});

test("附帶的線上私聊：晚補進來、還沒整理的舊訊息照帶；同樣的禁止只留一份", () => {
    const entries = Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, content: `第${i}`, timestamp: "", ...(i === 2 || i === 4 ? { privateEvent: { head: `事件${i}`, text: `她在信裡寫：\n「${"很長的一句話。".repeat(30)}」\n禁止先提。` } } : {}) }));
    const kept = fitAttachedChat(entries, entry => entry.id !== "e1", 200);
    assert.deepEqual(kept.slice(0, 4).map(entry => entry.id), ["e1", "e2", "e4", "e20"]);
    assert.equal(kept.map(entry => entry.content).join("\n").split("禁止先提。").length - 1, 1);
});

test("群聊成員的記憶：照相關度帶 8 條，過敏、約定、不要提的一定留；她調過的照她的", () => {
    const list = [...Array.from({ length: 18 }, (_, i) => ({ id: `m${i}`, content: `去市場第 ${i} 次`, category: "experience" })), { id: "a", content: "小滿對花生過敏", category: "fact" }, { id: "p", content: "元旦一起看日出", category: "promise" }, { id: "n", content: "小滿不想再提起前公司的事", category: "fact" }, { id: "eat", content: "小滿不能吃辣", category: "fact" }] as never[];
    const config = { longTermRecallLimit: 20, longTermTokenBudget: 5000 };
    assert.deepEqual(capGroupRecall(list, config, ["小滿"], NOW).map((entry: { id: string }) => entry.id), [...Array.from({ length: GROUP_MEMBER_RECALL_LIMIT }, (_, i) => `m${i}`), "a", "p", "n", "eat"]);
    assert.equal(capGroupRecall(list, { ...config, longTermRecallLimit: 15 }, ["小滿"], NOW), list);
    assert.equal(capGroupRecall(list, { ...config, longTermTokenBudget: 8000 }, ["小滿"], NOW), list);
});

test("世界書關鍵字：線下、群聊不掃朋友圈和舊私聊；線下第一輪看線上最近 6 則", async () => {
    const h = await heavyChat();
    const lamp = "【燈塔】", soup = "【紅豆湯】";
    for (const kind of ["text", "offline"]) assert.ok(!textOf(await h.groupPack(kind)).includes(lamp), "朋友圈寫到燈塔，不該觸發");
    const talk = [...h.groupTalk, { ...h.groupTalk[0], id: "gx", content: "想去看燈塔", createdAt: new Date(NOW - 30_000).toISOString() }];
    has(textOf(await h.groupPack("text", talk)), [lamp]);
    const first = textOf(await h.offline(h.first)), going = textOf(await h.offline(h.going));
    assert.ok(first.includes(soup), "剛剛線上在聊紅豆湯");
    assert.ok(!going.includes(soup) && !first.includes(lamp) && !going.includes(lamp));
    // 條目自己設的深度照舊：只數最近那幾則
    const scan = buildWorldBookScan({ worldBookEarlier: [{ content: "甲" }, { content: "乙" }] }, [{ content: "丙" }]);
    assert.equal(scan.context, "甲\n乙\n丙");
    assert.equal(scan.scoped!(2), "乙\n丙");
});
