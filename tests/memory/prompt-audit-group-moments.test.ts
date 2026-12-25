// 提示詞盤點（群聊、朋友圈）：用同一套她的假資料跑真正的群聊與朋友圈組裝入口，
// 檢查成員的此刻、說話的人、朋友圈的發文時間與想起的記憶、回覆對到哪一則。結果摘要見 docs/prompt-audit.md。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { annotateGroupHistory, previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { buildGroupNowBlock, describeMemberNow, groupGapBeforeLatestUserTurn } from "../../lib/group-now";
import { previewMomentsCommentPrompt, previewMomentsPostPrompt, previewMomentsReplyPrompt, formatMomentAge, momentFocusEvents } from "../../lib/moments-engine";
import { addMomentComment, addMomentPost, loadMomentPosts, saveMomentPosts } from "../../lib/moments-storage";
import { describeMomentsRoutineNow } from "../../lib/moments-now";
import { extractScopedReplies, resolveScopedComment } from "../../lib/moments-reply-target";
import { saveCharRoutine, type CharRoutine } from "../../lib/char-routine";
import { loadOwnerCalendarPlans, saveCalendarWeekPlan } from "../../lib/calendar-storage";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import "./helpers/fake-idb";
import { HOUR, MIN, XIA, herHistory, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";

type Msgs = LLMMessage[];
const NOW = Date.now();
let env: Awaited<ReturnType<typeof setupHer>>;
const all = (msgs: Msgs) => msgs.map(textOf).join("\n");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
const TZ = "Asia/Taipei";
const taipeiHour = (ms: number) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(new Date(ms))) % 24;
const hh = (h: number) => `${String(((h % 24) + 24) % 24).padStart(2, "0")}:00`;

/** 讓夏以晝「現在」一定在忙：值勤從一小時前到兩小時後，睡覺排在六小時後 */
function busyNowRoutine(): CharRoutine {
    const h = taipeiHour(NOW);
    return { sleepStart: hh(h + 6), sleepEnd: hh(h + 8), busy: [{ label: "艦橋值勤", start: hh(h - 1), end: hh(h + 2), days: [] }], regularity: "normal" };
}

before(async () => {
    const sink: Captured[] = [];
    installFakeNetwork(sink);
    env = await setupHer(NOW);
    saveCharRoutine(XIA, busyNowRoutine());
    // 假資料今天 19:00–21:00 有「艦隊會議」，日程優先於作息：那兩小時跑測試會變成空閒
    for (const plan of loadOwnerCalendarPlans("character", XIA)) saveCalendarWeekPlan({ ...plan, items: [] });
});

function groupHistory() {
    return herHistory(env.group.id, NOW).slice(-40).map((m, i) => ({
        ...m, ...(m.role === "assistant" ? { senderCharacterId: i % 4 ? XIA : "c_0", senderName: i % 4 ? "夏以晝" : "沈星回" } : {}),
    }));
}

// ── 群聊 ──

test("群聊：最後一則是「此刻（群成員）」，有作息的成員寫狀態、隔了 6 小時寫間隔，沒設作息的不亂寫", async () => {
    const msgs = (await previewGroupPromptPayload(env.group as never, groupHistory() as never)).messages;
    const last = textOf(msgs[msgs.length - 1]);
    assert.ok(last.startsWith("### 此刻（群成員）"), last.slice(0, 40));
    assert.match(last, /夏以晝：正在忙（艦橋值勤，到約 \d\d:00）/);
    assert.ok(last.includes("距離群裡上一則訊息隔了約 6 小時"));
    assert.ok(!last.includes("沈星回：") && !last.includes("黎深："), "沒設作息的成員不寫");
    assert.equal(count(all(msgs), "### 此刻（群成員）"), 1);
    // 使用者作息與「關心要有理由」也要送到群聊（以前只有私聊有，群裡的人半夜照時鐘催睡）
    assert.ok(last.includes("關心要有理由"), "群聊此刻段要帶關心規則");
});

test("群聊：成員在忙、日曆這時段沒排時，不寫「當前正在進行的日程：無」跟此刻打架", async () => {
    const text = all((await previewGroupPromptPayload(env.group as never, groupHistory() as never)).messages);
    assert.ok(!text.includes("當前正在進行的日程：無"));
});

test("群聊：改過名的角色，舊訊息顯示現在的名字（模型照舊名字發言會對不上成員、整段被丟掉）", () => {
    const at = new Date(NOW).toISOString();
    const out = annotateGroupHistory([
        { id: "a", sessionId: "g1", role: "assistant", content: "嗯，在。", senderCharacterId: XIA, senderName: "舊名字", createdAt: at },
        { id: "b", sessionId: "g1", role: "assistant", content: "路過", senderName: "路人", createdAt: at },
    ] as never, [XIA], "小美");
    assert.equal(out[0].content, "[夏以晝]: 嗯，在。");
    assert.equal(out[1].content, "[路人]: 路過", "找不到角色時才用存的名字");
});

test("群聊此刻：睡覺、被吵醒前剛說過話、忙、空閒各自怎麼寫（固定時間）", () => {
    const routine: CharRoutine = { sleepStart: "01:00", sleepEnd: "07:30", busy: [{ label: "艦橋值勤", start: "09:00", end: "18:00", days: [] }], regularity: "normal" };
    const member = { id: XIA, name: "夏以晝", timeZone: TZ, routine };
    const at = (hm: string) => new Date(`2026-12-23T${hm}:00+08:00`);
    assert.match(describeMemberNow(member, at("03:00")), /^照作息在睡覺，到約 07:30；睡著的人通常不會出聲/);
    assert.match(describeMemberNow(member, at("03:00"), at("02:40").getTime()), /剛還在群裡聊，還醒著/);
    assert.equal(describeMemberNow(member, at("10:00")), "正在忙（艦橋值勤，到約 18:00），只能抽空看手機");
    assert.equal(describeMemberNow(member, at("20:00")), "空閒");
    assert.equal(describeMemberNow({ ...member, aiSelf: true }, at("03:00")), "", "本體不套作息");
    assert.equal(describeMemberNow({ ...member, routine: null }, at("03:00")), "");
    // 沒人設作息、間隔不到一小時：整段不帶
    const iso = (hm: string) => at(hm).toISOString();
    const quick = [{ role: "assistant", createdAt: iso("19:50"), senderCharacterId: XIA }, { role: "user", createdAt: iso("20:00") }];
    assert.equal(buildGroupNowBlock({ now: at("20:00"), members: [{ ...member, routine: null }], history: quick as never }), "");
    assert.equal(groupGapBeforeLatestUserTurn(quick as never), 10 * MIN);
});

// ── 朋友圈 ──

test("朋友圈發文：此刻（作息狀態、自己的目標）在發文指令前，指令還是最後一則", async () => {
    const msgs = (await previewMomentsPostPrompt(XIA))!.messages;
    const last = msgs[msgs.length - 1];
    assert.equal(textOf(last), "請發一條朋友圈。");
    const now = textOf(msgs[msgs.length - 2]);
    assert.ok(now.startsWith("### 此刻"), now.slice(0, 30));
    assert.match(now, /你正在忙（艦橋值勤，到約 \d\d:00），抽空滑手機/);
    assert.ok(now.includes("【你自己的目標】") && now.includes("新兵訓練報告"));
    assert.ok(now.includes("你在的群聊：「艦隊群」"), "可選動作有「發群訊息」，要告訴他在哪些群（以前沒給群名，猜錯就靜靜失敗）");
});

test("朋友圈作息狀態：睡覺時寫成自己還在滑手機（不是被訊息吵醒）", () => {
    const routine: CharRoutine = { sleepStart: "01:00", sleepEnd: "07:30", busy: [], regularity: "normal" };
    assert.match(describeMomentsRoutineNow(routine, new Date("2026-12-23T03:00:00+08:00"), TZ), /本來在睡覺（平常睡到約 07:30）；這時還在滑手機/);
    assert.equal(describeMomentsRoutineNow(null, new Date(), TZ), "");
});

test("朋友圈留言：快照寫發文時間；正在看的那條朋友圈會拿去想起記憶，就算後來又發了很多別的", async () => {
    const { saveMemoryEntry } = await import("../../lib/memory-storage");
    const memAt = new Date(NOW - 400 * HOUR).toISOString();
    await saveMemoryEntry({
        id: "m_lily", characterId: XIA, sourceApp: "chat", type: "long_term", category: "daily", importance: 0.4,
        content: "小美的阿嬤住在花蓮，種了一大片金針花。", tags: ["金針花", "阿嬤"], createdAt: memAt, updatedAt: memAt, metadata: { timeSpan: memAt },
    } as never);
    const old = addMomentPost({ authorType: "user", authorId: "user", content: "回去看阿嬤的金針花田", visibility: [XIA] } as never)!;
    // 發文時間放到三天前，之後她又發了 8 條別的
    saveMomentPosts(loadMomentPosts().map(p => p.id === old.id ? { ...p, createdAt: new Date(NOW - 72 * HOUR).toISOString() } : p));
    for (let i = 0; i < 8; i++) addMomentPost({ authorType: "user", authorId: "user", content: `今天的便當第${i}號，普通好吃`, visibility: [XIA] } as never);
    const msgs = (await previewMomentsCommentPrompt(XIA, old.id))!.messages;
    const snapshot = textOf(msgs[msgs.length - 1]);
    assert.match(snapshot, /發布時間：約 3 天前（小美那邊 \d\d:\d\d）/);
    assert.ok(textOf(msgs[msgs.length - 2]).startsWith("### 此刻"));
    assert.ok(all(msgs).includes("金針花。"), "想起和那條朋友圈有關的記憶");
    // 最近 6 件事才拿去想起記憶；8 條便當之後，那條朋友圈只靠這裡補進去
    const focus = momentFocusEvents(loadMomentPosts().find(p => p.id === old.id)!, XIA);
    assert.deepEqual(focus, ["小美的朋友圈：回去看阿嬤的金針花田"]);
});

test("朋友圈回覆：想起記憶用的是那條朋友圈加上最近兩則新留言", () => {
    const post = { id: "p", authorType: "character", authorId: XIA, content: "值完班", visibility: [XIA], likes: [], createdAt: new Date(NOW).toISOString() };
    const cm = (id: string, content: string) => ({ id, postId: "p", authorType: "user", authorId: "user", content, createdAt: new Date(NOW).toISOString() });
    assert.deepEqual(momentFocusEvents(post as never, XIA, [cm("1", "一"), cm("2", "你又熬夜"), cm("3", "早點睡")] as never), ["夏以晝的朋友圈：值完班", "小美：你又熬夜", "小美：早點睡"]);
});

test("朋友圈回覆：快照寫發文時間，最後一則是快照", async () => {
    const post = addMomentPost({ authorType: "character", authorId: XIA, content: "值完班，星星很亮。", visibility: [XIA] } as never)!;
    addMomentComment({ postId: post.id, authorType: "user", authorId: "user", content: "你又熬夜了！" } as never);
    const msgs = (await previewMomentsReplyPrompt(XIA, post.id))!.messages;
    const snapshot = textOf(msgs[msgs.length - 1]);
    assert.ok(snapshot.includes("發布時間：剛剛") && snapshot.includes("本次新互動"));
});

test("發文時間：剛剛、分鐘、小時、天", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    assert.equal(formatMomentAge("2026-12-23T11:59:30Z", now), "剛剛");
    assert.equal(formatMomentAge("2026-12-23T11:30:00Z", now), "30 分鐘前");
    assert.equal(formatMomentAge("2026-12-23T06:00:00Z", now), "約 6 小時前");
    assert.equal(formatMomentAge("2026-12-20T12:00:00Z", now), "約 3 天前");
    assert.equal(formatMomentAge("壞掉", now), "");
});

test("朋友圈回覆對象：[回覆 \"片段\"] 只對這條朋友圈的評論，先找這次的新互動；編號 c2 也行；對不到的拿掉、不到別條去找", () => {
    const c = (id: string, content: string, min: number) => ({ id, content, createdAt: new Date(NOW - min * MIN).toISOString() });
    const comments = [c("a", "好啊", 30), c("b", "你又熬夜了！", 20), c("d", "好睏", 5)];
    const out = extractScopedReplies("[回覆 \"熬夜\"]沒有啦[/回覆]\n[回覆 「好」]嗯[/回覆]\n[回覆 c1]收到[/回覆]\n[回覆 \"不存在\"]誰[/回覆]\n[訊息]晚點聊[/訊息]", comments, ["a"]);
    assert.deepEqual(out.replies.map(r => [r.comment.id, r.content]), [["b", "沒有啦"], ["a", "嗯"], ["a", "收到"]]);
    assert.equal(out.dropped, 1);
    assert.equal(out.rest, "[訊息]晚點聊[/訊息]", "其他動作照常交給通用處理");
    assert.equal(resolveScopedComment("\"好\"", comments)?.id, "d", "沒有新互動時從最新的找");
    assert.equal(resolveScopedComment("[c2]", comments)?.id, "b");
    assert.equal(extractScopedReplies("[回覆 小美] 好", comments).replies.length, 0, "沒引號的暱稱寫法不在這裡處理");
});
