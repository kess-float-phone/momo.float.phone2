// 群聊複查（12/28）：誰知道什麼、話題整理、進出紀錄、管理。每條都含原本正常的照舊。假模型、假資料
import { newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { appendChatOfflineTurn, loadChatOfflineProjectionEntries, loadChatOfflineTurns } from "../../lib/chat-offline-storage";
import { createGroupSession, loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions, updateChatMessage } from "../../lib/chat-storage";
import * as admin from "../../lib/group-admin";
import { generateGroupChatCompletion, groupTopicLines, parseGroupChatResponse, runGroupTopicBoxes } from "../../lib/group-chat-engine";
import { noteMemberChange, presenceIn } from "../../lib/group-membership";
import * as topic from "../../lib/group-topic-boxes";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import { privateSummaries } from "../../lib/round-summary";
import { prepareGroupShortTermContext } from "../../lib/short-term-assembler";

/** 把整份請求記下來，照順序回 */
const sent: string[] = [];
async function capture(replies: string[], run: () => Promise<unknown>) {
  const old = globalThis.fetch;
  sent.length = 0;
  (globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body).messages.map((m: { content: unknown }) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n"));
    return new Response(JSON.stringify({ choices: [{ message: { content: replies[sent.length - 1] ?? replies.at(-1) }, finish_reason: "stop" }] }), { status: 200 });
  };
  try { return await run(); } finally { globalThis.fetch = old; }
}

const base = Date.parse("2026-03-01T10:00:00+08:00");
const at = (minute: number) => new Date(base + minute * 60_000).toISOString();
function group(names: string[]) {
  const { id } = newChar({ name: names[0] });
  const first = loadCharacters().find(item => item.id === id)!;
  const members = names.map((name, i) => ({ ...first, name, id: i ? `${id}-${i}` : id }));
  saveCharacters(members);
  const ids = members.map(item => item.id);
  return { g: createGroupSession("測試群", ids), ids };
}
const meet = (sessionId: string, list: string, secret = "測試密語") => appendChatOfflineTurn({
  sessionId, userContent: "開始", assistantContent: "散會", summary: "大家散會", summaryTag: "summary",
  rawText: `<content>散會</content><summary>大家散會</summary><summary_private 知道的人="${list}">${secret}</summary_private>`,
});
const who = (names: string[], list: string) => {
  const { g, ids } = group(names);
  meet(g.id, list);
  const before = JSON.stringify(loadChatOfflineTurns(g.id));
  const got = ids.map(id => loadChatOfflineProjectionEntries(id).some(entry => entry.content.includes("測試密語")));
  assert.ok(ids.every(id => loadChatOfflineProjectionEntries(id).some(entry => entry.content.includes("大家散會"))), "大家都知道的照樣有");
  assert.equal(JSON.stringify(loadChatOfflineTurns(g.id)), before, "存著的紀錄不改寫");
  return got.map(Number).join("");
};

test("只有部分人知道的事：認得出是誰才分送，名字裡有和、同名、拆法不只一種、有不認得的都不猜", () => {
  assert.equal(who(["甲", "乙", "丙"], "甲、乙"), "110");
  assert.equal(who(["甲", "乙", "丙"], "甲和乙"), "110");
  assert.equal(who(["甲", "乙", "丙"], "甲 與 乙"), "110");
  assert.equal(who(["甲", "乙", "丙"], "甲、店長"), "100", "群外的人寫在名單上，不影響甲");
  assert.equal(who(["宇和明", "宇", "明"], "宇和明"), "100");
  assert.equal(who(["宇和明", "宇", "明"], "宇、明"), "011");
  assert.equal(who(["宇和明", "宇", "明", "甲"], "甲和宇和明"), "0001", "甲確定，另外三位分不清");
  assert.equal(who(["宇", "明"], "宇和明和店長"), "00");
  assert.equal(who(["小夏", "小夏", "甲"], "小夏、甲"), "001");
  const quoted = privateSummaries("<summary_private 知道的人=\"D'Arcy\">密語</summary_private>", "summary", ["D", "D'Arcy"]);
  assert.deepEqual(quoted[0].to, ["D'Arcy"], "名字裡的撇號不會把名字切短");
  assert.match(privateSummaries("<summary_private 知道的人=甲>密語</summary_private>", "summary", ["甲"])[0].to.join(), /甲/);
});

test("世界書觸發文字：不含只有部分成員知道的事，換順序也一樣；知道的人自己讀得到，圍觀群也是", async () => {
  const { g, ids } = group(["甲", "乙", "丙"]);
  meet(g.id, "乙", "黑色雨傘");
  const read = (order: string[], includeMemberPrivate = true) => prepareGroupShortTermContext(order, [], { userName: "小晴", currentGroupSessionId: g.id, excludeGroupSessionId: g.id, includeMemberPrivate });
  const [one, two] = [read(ids), read([...ids].reverse())];
  assert.equal(one.wbActivationContext, two.wbActivationContext);
  for (const result of [one, two, read(ids, false)]) {
    assert.match(result.wbActivationContext + result.wbCrossAppContext, /大家散會/);
    assert.doesNotMatch(result.wbActivationContext + result.wbCrossAppContext + JSON.stringify(result.unifiedRecentItems), /黑色雨傘/);
    assert.match(result.memberPrivate[ids[1]].facts!.join(), /只有乙知道，其他人不知情）黑色雨傘/);
    assert.doesNotMatch(JSON.stringify([result.memberPrivate[ids[0]], result.memberPrivate[ids[2]]]), /黑色雨傘/);
  }
  for (const isSpectator of [false, true]) {
    pushChatMessage({ sessionId: g.id, role: "user", content: "早安", createdAt: new Date().toISOString() });
    await capture(["[乙]: 好"], () => generateGroupChatCompletion({ ...g, isSpectator }, loadChatMessages(g.id), undefined, { skipMemorySummarization: true }));
    const [prompt] = sent;
    const block = (name: string) => new RegExp(`<member name="${name}">[\\s\\S]*?</member>`).exec(prompt)?.[0] ?? "";
    assert.match(block("乙"), /黑色雨傘/, String(isSpectator));
    assert.doesNotMatch(block("甲") + block("丙"), /黑色雨傘/);
    assert.equal(prompt.split("黑色雨傘").length, 2, "整份只出現一次");
  }
  // 有人那時不在的線下和訊息也不觸發；大家都在的照舊
  const session = loadChatSessions().find(item => item.id === g.id)!;
  session.memberChanges = [{ id: ids[2], type: "join", at: new Date(Date.now() + 1000).toISOString() }];
  saveChatSessions(loadChatSessions().map(item => item.id === g.id ? session : item));
  assert.doesNotMatch(read(ids).wbActivationContext, /大家散會/);
});

test("話題整理途中有原文收回或改掉：不存、進度不動、不馬上再打；沒變的照常存", async () => {
  saveMemoryConfig({ ...loadMemoryConfig(), autoSummarizeEnabled: false });
  for (const change of ["retract", "edit", "none"] as const) {
    const { g } = group(["甲", "乙"]);
    const first = Array.from({ length: 140 }, (_, i) => pushChatMessage({ sessionId: g.id, role: "user", content: `第${i}句`, createdAt: at(i) }))[0];
    let times = 0;
    setModel(() => {
      times += 1;
      if (change === "retract") retractChatMessage(first.id);
      if (change === "edit") updateChatMessage(first.id, { content: "改過的字" });
      return '[{"title":"早","summary":"聊到第0句"}]';
    });
    const result = await runGroupTopicBoxes(g, "小晴");
    assert.equal(times, 1, `${change} ${result.error ?? ""}`);
    const state = topic.loadGroupTopics(g.id);
    if (change === "none") { assert.equal(state.boxes.length, 1); assert.ok(state.through); continue; }
    assert.deepEqual([result.changed, state.boxes.length, state.through], [true, 0, undefined]);
    assert.equal((await runGroupTopicBoxes(g, "小晴")).added, 0);
    assert.equal(times, 1, "還在冷卻，不再打");
  }
});

const lines = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, at: at(i), text: `第${i}句` }));
test("同一刻的訊息跨批：不漏也不重複；以前存的進度沒記是哪幾則，照舊當作整理過", async () => {
  const run = async (id: string, list: topic.TopicLine[], manual = false) => {
    let prompt = "";
    await topic.runGroupTopicBatch(id, "群", list, async text => { prompt = text; return { content: '[{"summary":"一段"}]' }; }, { manual });
    return [...prompt.matchAll(/第(\d+)句/g)].map(m => Number(m[1]));
  };
  const all = lines(400).map(line => ({ ...line, at: at(0) }));
  const start = await run("tie", lines(0).concat(all.slice(0, 190)));
  assert.equal(start.length, 150);
  const next = await run("tie", all.slice(0, 290));
  assert.deepEqual([next.length, next[0], next.at(-1)], [100, 150, 249], "全部同一刻也接得上");
  const list = lines(191); list[1].at = list[0].at;
  assert.equal((await run("old", list))[0], 1);
  assert.deepEqual(await run("old", list, true), [0]);
  assert.deepEqual(topic.pendingTopicLines(lines(43), at(1)).map(line => line.id), ["m2"]);
});

test("話題盒：格式不對照失敗算，一盒壞的不連累好的；切字不切半顆表情；未來的不說聊過；內心不進素材", () => {
  const parse = (value: unknown) => topic.parseTopicBoxes(JSON.stringify(value), lines(100), base, () => "id");
  assert.equal(parse([{ summary: {} }]), null);
  assert.deepEqual(parse([{ summary: [] }, { title: {}, summary: "約好爬山", tags: ["山", {}] }])!.map(box => [box.title, box.summary, box.tags]), [["約好爬山", "約好爬山", ["山"]]]);
  assert.ok(parse([{ summary: `${"字".repeat(299)}😀` }])![0].summary.length === 299);
  const box = (id: string, to: string) => ({ id, from: to, to, title: id, summary: "社團聚會", tags: [], count: 1, createdAt: to });
  assert.match(topic.memberTopicLines([{ groupName: "群", boxes: [box("今天", at(-60)), box("明天", at(1440))] }], "社團聚會", base), /^[^\n]*今天[^\n]*$/);
  const { g, ids } = group(["甲", "乙"]);
  const say = (role: "user" | "assistant", content: string) => ({ id: content, sessionId: g.id, role, content, senderCharacterId: role === "assistant" ? ids[0] : undefined, createdAt: at(0) });
  assert.deepEqual(groupTopicLines([say("assistant", "晚安[內心:密語]"), say("assistant", "[內心]只有想[/內心]"), say("user", "早")] as never, ids, "小晴").map(line => line.text), ["[甲]: 晚安", "[小晴]: 早"]);
});

test("進出紀錄：滿了也留每個人一筆；舊資料說不準時當不在，說過話的老成員照舊在", () => {
  let session: { participantIds: string[]; memberChanges?: ReturnType<typeof noteMemberChange> } = { participantIds: ["a", "b"], memberChanges: [{ id: "a", type: "join", at: at(1) }] };
  for (let i = 2; i < 260; i += 1) {
    const type = i % 2 ? "join" : "leave";
    session = { ...session, memberChanges: noteMemberChange(session, "b", type, at(i)) };
    session.participantIds = type === "join" ? ["a", "b"] : ["a"];
  }
  assert.equal(session.memberChanges!.length, 200);
  assert.equal(presenceIn(session, [], "a", "甲")(at(0)), false);
  const legacy = { participantIds: ["a", "b", "old"], memberChanges: session.memberChanges!.filter(change => change.id !== "a").concat(session.memberChanges!.slice(-1)) };
  const said = [{ senderCharacterId: "old", createdAt: at(-5), role: "assistant" }] as never;
  assert.equal(presenceIn(legacy, said, "a", "甲")(at(0)), false, "他的加入紀錄可能被丟掉了");
  assert.equal(presenceIn(legacy, said, "a", "甲")(at(300)), true);
  assert.equal(presenceIn(legacy, said, "old", "舊")(at(0)), true);
  assert.equal(presenceIn({ participantIds: ["a"], memberChanges: [] }, [], "a", "甲")(at(0)), true, "沒滿的照舊當一直都在");
});

test("群管理：同名不猜、沒有這個人不能邀；舊畫面操作不蓋掉別處剛改的，禁言也是", () => {
  const { g, ids } = group(["甲", "乙", "丙", "同名", "同名"]);
  saveChatSessions(loadChatSessions().map(item => item.id === g.id ? { ...item, participantIds: ids.slice(0, 2) } : item));
  const live = () => loadChatSessions().find(item => item.id === g.id)!;
  const name = (text: string, includeOutsiders = true) => admin.resolveGroupMemberKeyByName(live(), text, "小晴", { includeOutsiders });
  assert.deepEqual([name("甲"), name("丙"), name("丙", false), name("同名"), name("小晴")], [ids[0], ids[2], null, null, "self"]);
  assert.equal(admin.resolveGroupMemberKeyByName(live(), "甲", "甲"), null, "使用者和成員同名");
  assert.deepEqual([admin.canGroupAdminAct(live(), "self", "invite", ids[2]), admin.canGroupAdminAct(live(), "self", "invite", "gone")], [true, false]);
  const [one, two] = [structuredClone(live()), structuredClone(live())];
  admin.applyGroupAdminAction(one, "invite", "self", ids[2]);
  admin.applyGroupAdminAction(two, "mute", "self", ids[0], 10);
  admin.applyGroupAdminAction(two, "invite", "self", ids[2]);
  assert.deepEqual(live().participantIds, ids.slice(0, 3));
  assert.deepEqual(two.participantIds, ids.slice(0, 3), "畫面手上那份也跟著更新");
  assert.equal(live().memberChanges!.length, 1, "同一位不記兩次加入");
  assert.ok(admin.isGroupMuted(live(), ids[0]));
});

test("解析：全形標頭寫了別人不黏到上一位；行首的小標題、開頭沒有標頭的照舊留著", () => {
  const parse = (text: string) => parseGroupChatResponse(text, new Map([["甲", "a"], ["乙", "b"]]), "小晴").map(item => `${item.characterName}：${item.responseText}`);
  // 離群的：名字不像人名，但角色還在
  const saved = loadCharacters();
  saveCharacters([...saved, { ...saved[0], id: "left", name: "離群" }]);
  assert.deepEqual(parse("[甲]: 早\n【離群】：不同意\n[乙]: 安"), ["甲：早", "乙：安"]);
  saveCharacters(saved);
  for (const name of ["王小明", "沈星", "小美", "阿哲", "李醫生", "店員", "Leo"]) assert.deepEqual(parse(`[甲]: 早\n【${name}】：不同意\n[乙]: 安`), ["甲：早", "乙：安"], name);
  for (const label of ["晚餐", "溫馨提示", "今晚菜色", "購物車", "小提醒", "小故事", "歐姆蛋", "周末", "黃金比例", "簡單說", "小吃", "集合點", "天氣", "Tips"]) assert.deepEqual(parse(`[甲]: 早\n【${label}】：內容\n[乙]: 安`), [`甲：早\n【${label}】：內容`, "乙：安"], label);
  assert.deepEqual(parse("[甲]: 早\n【重點】：先吃飯"), ["甲：早\n【重點】：先吃飯"]);
  assert.deepEqual(parse("【早安】：大家好"), ["甲：【早安】：大家好"]);
  assert.deepEqual(parse(" \n "), []);
});

test("工具關掉（通話）和只在內心寫的動作不執行、不多打一次；說出口的照舊執行", async () => {
  const { g } = group(["甲", "乙"]);
  pushChatMessage({ sessionId: g.id, role: "user", content: "早安", createdAt: new Date().toISOString() });
  saveApiConfigs(loadApiConfigs().map(item => ({ ...item, enableNativeTools: false })));
  const act = "[甲執行動作:不存在的動作({})]";
  const run = async (reply: string, disableTools = false) => {
    const did: unknown[] = [];
    const out = await capture([reply, "[甲]: 完成"], () => generateGroupChatCompletion(g, loadChatMessages(g.id), { onToolExecution: results => { did.push(...results); } }, { skipMemorySummarization: true, disableTools, appTags: disableTools ? ["group_chat", "voice"] : undefined })) as { responseText: string }[];
    return [sent.length, did.length, out.length];
  };
  assert.deepEqual((await run(`[甲]: 好\n${act}`, true)).slice(0, 2), [1, 0]);
  assert.deepEqual((await run(`[甲]: 先不用\n[內心]${act}[/內心]`)).slice(0, 2), [1, 0]);
  assert.equal((await run(`[甲]: 好\n${act}`))[1], 1);
});
