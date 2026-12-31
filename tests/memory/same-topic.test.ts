// 他一直講同一件事：每次字不一樣也算（她剛醒、想睡、吃飯、在忙、不舒服）；她的狀態會過期；「某人」不算稱呼。只提醒，不打 API
process.env.TZ = "Asia/Taipei";
import { calls, newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildOpenerHint, repeatedSayings } from "../../lib/chat-rhythm";
import { repeatedStates, staleStates } from "../../lib/rested-topics";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";

type Msg = { role: "user" | "assistant"; content: string; createdAt: string; mediaType?: string; mediaData?: { label?: string }; senderCharacterId?: string };
const DAY = new Date(Date.now() - 30 * 3600_000).toISOString().slice(0, 10);
const at = (time: string) => new Date(`${DAY}T${time.padStart(5, "0")}:00+08:00`);
/** 「5:31 她 …」「5:32 他 …」「5:33 他語音 …」 */
const chat = (text: string): Msg[] => text.trim().split("\n").map(line => {
  const [, time, who, said] = /^\s*(\d+:\d+) (她|他語音|他) (.+)$/.exec(line)!;
  return { role: who === "她" ? "user" : "assistant", createdAt: at(time).toISOString(), ...(who === "他語音" ? { content: "[語音]", mediaType: "audio", mediaData: { label: said } } : { content: said }) } as Msg;
});
const kinds = (history: Msg[], time: string) => ({ again: repeatedStates(history as never, { now: at(time).getTime() }).map(item => item.name), old: staleStates(history as never, at(time).getTime()).map(item => item.name) });
const send = async (history: Msg[], time: string) => {
  const { id, sid } = newChar(); void id;
  for (const line of history) pushChatMessage({ sessionId: sid, ...line } as never);
  const out = await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: ["chat", "text"], noLiveLocation: true, now: at(time).getTime() } as never);
  return out.llmMessages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
};

const MORNING = `
  5:31 她 我剛醒
  5:32 他語音 剛睡醒就想吵架啊
  5:38 她 哪有
  5:39 他 還在賴床吧
  5:46 她 你管我
  5:47 他 什麼時候才捨得下床
  5:52 她 外面好亮
  5:53 他 那就從床上爬起來看啊
  5:58 她 晚上要做什麼好
  5:59 他 再賴下去就晚上了
  6:03 她 欸我認真問的`;

test("5:31 到 6:03 每次字不同、都在催她起床：送出前點出來，也寫明她是多久以前說的", async () => {
  assert.deepEqual(kinds(chat(MORNING), "6:03"), { again: ["剛醒、賴床"], old: ["剛醒、賴床"] });
  const text = await send(chat(MORNING), "6:03");
  assert.match(text, /你最近幾輪一直講到剛醒、賴床/); assert.match(text, /對方說剛醒、賴床是 32 分鐘前的事[^\n]*禁止[^\n]*催[^\n]*笑/);
  assert.equal(text.split("一直講到剛醒、賴床").length, 2);
  assert.equal(calls.length, 0);
  // 說法重複和同一件事重複同時成立：只講一次
  const same = chat(MORNING.replace("還在賴床吧", "剛睡醒脾氣真大").replace("什麼時候才捨得下床", "剛睡醒都這樣嗎"));
  assert.doesNotMatch(await send(same, "6:03"), /最近幾輪一直說到「剛睡醒」/);
});

test("她又說到、問起時照常回；說好累時不擋關心", async () => {
  assert.deepEqual(kinds(chat(MORNING.replace("欸我認真問的", "我還躺著")), "6:03"), { again: [], old: [] });
  assert.deepEqual(kinds(chat(MORNING.replace("欸我認真問的", "你怎麼知道我在賴床")), "6:03").again, []);
  const tired = `
    5:31 她 我好累
    5:32 他 累了就靠過來
    5:34 她 工作好多
    5:35 他 想睡就先睡
    5:37 她 嗯
    5:38 他 早點休息
    5:40 她 我好累`;
  assert.deepEqual(kinds(chat(tired), "5:40"), { again: [], old: [] });
  assert.doesNotMatch(await send(chat(tired), "5:40"), /一直講到累/);
  assert.deepEqual(kinds(chat(tired.replace("5:40 她 我好累", "5:40 她 明天要穿什麼")), "5:40").again, ["累、想睡"]);
});

test("狀態過期：20 分鐘剛好前後、中間離開過、不舒服", () => {
  const awake = (last: string) => chat(`
    5:31 她 我剛醒
    5:32 他 早
    5:41 她 今天好冷
    5:42 他 多穿點
    ${last} 她 晚上做什麼`);
  assert.deepEqual(kinds(awake("5:51"), "5:51").old, []); assert.deepEqual(kinds(awake("5:52"), "5:52").old, ["剛醒、賴床"]);
  // 她說在忙就不見了，一小時後回來：不是一直在聊，不替她猜
  assert.deepEqual(kinds(chat("5:31 她 我在忙\n5:32 他 好\n6:40 她 欸"), "6:40").old, []);
  // 不舒服不會聊二十分鐘就好
  assert.deepEqual(kinds(chat("5:31 她 我頭好痛\n5:32 他 吃藥沒\n5:45 她 吃了\n5:46 他 好\n5:58 她 晚上看什麼"), "5:58").old, []);
  assert.deepEqual(kinds(chat("5:31 她 你剛醒喔\n5:32 他 嗯\n5:45 她 哈哈\n5:46 他 笑什麼\n5:58 她 晚上看什麼"), "5:58").old, [], "說的是他");
});

test("該有的關心不擋：約吃飯、隔一段時間再問、在忙只提一次；一直問不舒服才算", () => {
  assert.deepEqual(kinds(chat(`
    12:01 她 我好餓
    12:02 他 想吃什麼
    12:03 她 吃火鍋好不好
    12:04 他 那家火鍋晚餐才開
    12:05 她 那先吃點東西
    12:06 他 吃飯前我去接你
    12:07 她 幾點`), "12:07").again, []);
  assert.deepEqual(kinds(chat("9:00 她 我發燒了\n9:01 他 吃藥了沒\n9:02 她 嗯\n9:03 他 睡一下\n12:30 她 早上好無聊\n12:31 他 還有發燒嗎\n12:32 她 你在幹嘛"), "12:32").again, []);
  assert.deepEqual(kinds(chat("9:00 她 我在忙\n9:01 他 忙完再說\n9:03 她 好\n9:04 他 今天風很大\n9:06 她 真的\n9:07 他 陽台的花倒了\n9:08 她 蛤"), "9:08").again, []);
  assert.deepEqual(kinds(chat("9:00 她 我發燒了\n9:01 他 吃藥了沒\n9:03 她 吃了\n9:04 他 還發燒嗎\n9:06 她 退了\n9:07 他 頭還痛不痛\n9:09 她 這部電影好看嗎"), "9:09").again, ["不舒服"]);
});

const DINNER = `
  5:55 她 你在幹嘛
  5:56 他 牛排剛上桌
  6:01 她 跨年吃這麼好
  6:02 他 這塊牛排煎得剛好，晚餐總要吃好一點
  6:08 她 我在想等等要看哪台
  6:09 他 妳繼續躺著看，我先把牛排切完
  6:12 她 我這邊都是十二點才開始熱鬧
  6:13 他 總不能等到十二點才吃飯，牛排都冷了
  6:16 她 可是哪有人這麼早就在過節，你只是在吃飯而已`;

test("他一直講牛排和吃飯：點出來，先接她說的重點；不是叫他不准聊", async () => {
  const history = chat(DINNER), text = await send(history, "6:16");
  assert.match(text, /「牛排」/); assert.match(text, /你最近幾輪一直講到吃飯[^\n]*先接對方剛說的重點/);
  assert.match(text, /有新的變化/);
  assert.deepEqual(kinds(chat(`${DINNER}\n6:17 他 好\n6:18 她 你在吃什麼`), "6:18").again, [], "她問起就照常");
});

const SOMEONE = `
  5:31 她 我剛醒
  5:32 他語音 某人今天起得真早
  5:36 她 哼
  5:37 他 笑什麼
  5:41 她 沒有
  5:42 他 好吧
  5:46 她 我在看窗外
  5:47 他 有鳥嗎
  5:51 她 有
  5:52 他 拍給我
  5:56 她 飛走了
  5:57 他 可惜
  6:02 她 你好慢
  6:03 他 某人嘴巴很厲害嘛
  6:05 她 你才厲害
  6:06 他 我不敢
  6:07 她 最好是
  6:08 他 某個人就是不承認
  6:09 她 沒有啊`;

test("「某人」代稱她：隔很多輪、各說一次也點出來；真的在說別人不算，寶貝照舊不擋", async () => {
  const hint = (text: string) => buildOpenerHint(chat(text) as never);
  assert.match(hint(SOMEONE), /「某人」「某個人」/); assert.match(hint(SOMEONE), /直接說「你」，或照平常的稱呼/);
  assert.match(await send(chat(SOMEONE), "6:09"), /代稱/);
  assert.match(hint(SOMEONE.replaceAll("某人", "有人").replace("某個人", "有人").replace("有人今天起得真早", "有人剛醒就這麼兇").replace("嘴巴很厲害嘛", "嘴硬得很").replace("就是不承認", "又在裝沒事")), /「有人」/);
  assert.equal(hint(SOMEONE.replaceAll("某人今天起得真早", "公司有人離職").replace("某人嘴巴很厲害嘛", "有人在敲門").replace("某個人就是不承認", "樓下有人在吵架")), "");
  assert.equal(hint(SOMEONE.replaceAll("某人", "寶貝").replace("某個人", "寶貝")), "");
  assert.equal(hint(SOMEONE.replace("6:03 他 某人", "6:03 他 你")), "", "兩次不算");
});

test("她起的話題、她問的答案不算他在重複；「耍賴皮」「過來讓我抱」抓得到", () => {
  const said = (...rows: string[]) => repeatedSayings(chat(rows.map((row, i) => `5:${10 + i} ${row}`).join("\n")) as never);
  assert.deepEqual(said("她 外面下雨了", "他 在下雨就別出去", "她 可是要買東西", "他 在下雨路滑", "她 有傘", "他 在下雨鞋子會濕", "她 好吧"), []);
  assert.deepEqual(said("她 你幾點到", "他 七點半到", "她 所以幾點", "他 說了七點半到", "她 幾點啦", "他 就七點半到", "她 喔"), []);
  assert.deepEqual(said("她 不要", "他 又耍賴皮", "她 才沒有", "他 就會耍賴皮", "她 哼", "他 耍賴皮也沒用", "她 喔"), ["耍賴皮"]);
  assert.deepEqual(said("她 不要", "他 過來讓我抱", "她 才沒有", "他 快點過來讓我抱", "她 哼", "他 乖，過來讓我抱一下", "她 喔"), ["過來讓我抱"]);
});

test("群聊各看各的，她的狀態過期只寫一次", async () => {
  const a = newChar().id, sid = "g_same";
  saveChatSessions([...loadChatSessions(), { id: sid, contactId: `group:${sid}`, isGroup: true, groupName: "群", participantIds: [a], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  const shift = Date.now() - at("6:03").getTime();
  for (const line of chat(MORNING)) pushChatMessage({ sessionId: sid, ...line, createdAt: new Date(Date.parse(line.createdAt) + shift).toISOString(), ...(line.role === "assistant" ? { senderCharacterId: a } : {}) } as never);
  const text = JSON.stringify(await previewGroupPromptRequestSnapshot(loadChatSessions().find(s => s.id === sid) as never, loadChatMessages(sid) as never, { appTags: ["group_chat"] } as never));
  assert.match(text, /阿澈最近幾輪一直講到剛醒、賴床/); assert.equal(text.split("32 分鐘前的事").length, 2);
});
