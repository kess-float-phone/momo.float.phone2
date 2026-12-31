// 他最近幾輪一直用同一個說法：不限開頭、語音條也算，點出來請他別再用（本機算，不打 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildOpenerHint, repeatedSayings } from "../../lib/chat-rhythm";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadChatMessages, loadChatSessions, pushChatMessage } from "../../lib/chat-storage";

type Msg = { role: string; content: string; mediaType?: string; mediaData?: { label?: string }; senderCharacterId?: string; isRetracted?: boolean };
const voice = (label: string): Msg => ({ role: "assistant", content: "[語音]", mediaType: "audio", mediaData: { label } });
/** 一輪：她一句，他幾則 */
const turn = (hers: string, ...his: (string | Msg)[]): Msg[] => [{ role: "user", content: hers }, ...his.map(item => typeof item === "string" ? { role: "assistant", content: item } : item)];
const now = (hers: string): Msg => ({ role: "user", content: hers });
const said = (history: Msg[], options = {}) => repeatedSayings(history as never, options);
const WAKE = ["剛睡醒就這麼凶", "妳剛睡醒嘴巴倒是很利", "剛睡醒腦袋還沒開機吧", "行，剛睡醒的人最大"];
const wake = (...lines: (string | Msg)[]) => [...turn("我剛睡醒", lines[0]), ...turn("哪有凶", lines[1]), ...turn("哼", lines[2]), ...turn("你才沒開機", lines[3])];

test("四句「剛睡醒…」抓得到：開頭不一樣、在句子中間、語音條、引用都算", () => {
    assert.deepEqual(said([...wake(...WAKE), now("幹嘛這樣")]), ["剛睡醒"]);
    assert.deepEqual(said([...wake(voice(WAKE[0]), WAKE[1], { role: "assistant", content: WAKE[2], mediaType: "quote" }, voice(WAKE[3])), now("幹嘛這樣")]), ["剛睡醒"]);
    const hint = buildOpenerHint([...wake(...WAKE), now("幹嘛這樣")] as never);
    assert.match(hint, /「剛睡醒」/); assert.match(hint, /換個字講同一件事也不行/); assert.match(hint, /當作彼此都知道/);
    assert.equal(hint.match(/「/g)!.length, 1);
    // 三輪才算；太久以前的不算
    assert.deepEqual(said([...wake(...WAKE).slice(0, 4), now("幹嘛")]), []);
    assert.deepEqual(said([...wake(...WAKE), ...turn("喔", "嗯。"), ...turn("好", "知道。"), ...turn("走吧", "等等。"), now("嗯")]), []);
});

test("她這一輪自己說到的、正在聊的事不擋", () => {
    assert.deepEqual(said([...wake(...WAKE), now("我剛睡醒嘛")]), []);
    assert.deepEqual(said([...turn("週末去烤肉好不好", "去烤肉可以，肉我來買"), ...turn("要買什麼", "去烤肉要帶炭"), ...turn("還有呢", "去烤肉的話飲料妳挑"), now("好啊")]), []);
    assert.deepEqual(said([...turn("烤肉要帶什麼", "烤肉架我有"), ...turn("還有呢", "烤肉架先洗過"), ...turn("嗯嗯", "烤肉架放車上"), now("好啊")]), []);
    assert.deepEqual(said([...turn("今天上班好無聊", "妳們主管又怎麼了"), ...turn("一直改稿", "妳們主管真的閒"), ...turn("對啊", "叫妳們主管自己改"), now("笑死")]), []);
    assert.equal(buildOpenerHint([...turn("貓咪不吃飯", "貓咪不吃多久了"), ...turn("兩天", "貓咪不吃要看醫生"), ...turn("好", "貓咪不吃別拖"), now("我帶牠去")] as never), "", "開頭那條也不擋正在聊的事");
    // 她同一件事問了幾輪
    assert.deepEqual(said([...turn("你幾點下班", "今天六點下班"), ...turn("到底幾點下班", "說了六點下班"), ...turn("真的嗎", "真的六點下班"), now("喔")]), []);
    assert.deepEqual(said([...turn("鑰匙放哪", "鑰匙在抽屜裡"), ...turn("找不到鑰匙", "就在抽屜裡啊"), ...turn("沒有", "真的在抽屜裡"), now("抽屜哪一層")]), []);
});

test("名字、稱呼、常用字不擋；帶在句子裡、放在開頭都一樣", () => {
    const names = { skip: ["林小滿", "阿澈"] };
    assert.deepEqual(said([...turn("嗨", "小滿妳看這個"), ...turn("嗯", "小滿妳看那朵雲"), ...turn("喔", "過來，小滿妳看"), now("好")], names), []);
    for (const call of ["小月亮", "小笨蛋", "大小姐", "我的公主", "寶貝"]) {
        const history = [...turn("嗨", `${call}，過來`), ...turn("嗯", `${call}，吃飯了沒`), ...turn("喔", `${call}，晚點去接妳`), now("好")];
        assert.deepEqual(said(history), [], call); assert.equal(buildOpenerHint(history as never), "", call);
    }
    assert.deepEqual(said([...turn("嗨", "睡吧小月亮"), ...turn("嗯", "乖，小月亮別鬧"), ...turn("喔", "明天見小月亮"), now("好")]), []);
    assert.deepEqual(said([...turn("a", "你忙的時候我在看書"), ...turn("b", "下雨的時候別出門"), ...turn("c", "吃飯的時候專心"), now("d")]), []);
    for (const plain of ["是不是", "有沒有", "為什麼", "怎麼了", "沒關係", "不知道", "我覺得", "一下子"]) assert.deepEqual(said([...turn("a", `${plain}冷`), ...turn("b", `妳${plain}餓`), ...turn("c", `欸${plain}`), now("d")]), [], plain);
    // 角色卡裡寫好的口頭禪是他本來的樣子
    const habit = [...turn("a", "真拿妳沒辦法"), ...turn("b", "唉，真拿妳沒辦法"), ...turn("c", "真拿妳沒辦法啊"), now("d")];
    assert.equal(said(habit).length, 1); assert.deepEqual(said(habit, { skip: ["口頭禪是「真拿妳沒辦法」"] }), []);
});

test("他在安慰她：一直說陪著也不擋", () => {
    const calm = (last: string) => [...turn("我好難過", "我陪著妳"), ...turn("一直想哭", "哭吧，我陪著妳"), ...turn("嗯…心好痛", "慢慢來，我陪著妳呢"), now(last)];
    assert.deepEqual(said(calm("謝謝你")), []); assert.deepEqual(said(calm("還是很難過")), []);
});

test("同一輪連傳好幾則都有，只算一輪；收回的不算；最多點兩個；開頭一樣的老規矩還在", () => {
    assert.deepEqual(said([...turn("嗨", ...WAKE), ...turn("嗯", "好"), ...turn("喔", "行"), now("好")]), []);
    assert.deepEqual(said([...wake(WAKE[0], WAKE[1], { role: "assistant", content: WAKE[2], isRetracted: true }, "好"), now("好")]), []);
    const three = (n: string) => `${n}嘴巴真甜，算妳厲害${n}，懶得理妳${n}`;
    const many = [...turn("a", three("哈")), ...turn("b", three("嘖")), ...turn("c", three("唉")), now("d")];
    assert.equal(said(many).length, 2);
    assert.match(buildOpenerHint([...turn("在嗎", "嗯，在。"), ...turn("吃了嗎", "嗯。吃了"), ...turn("忙嗎", "嗯…還好"), now("晚安")] as never), /「嗯」起頭/);
    assert.match(buildOpenerHint([...turn("在嗎", voice("嗯，在。")), ...turn("吃了嗎", "嗯。吃了"), ...turn("忙嗎", voice("嗯…還好")), now("晚安")] as never), /「嗯」起頭/);
});

test("線下長文只看開頭，不套說法這條；沒有她的話（主動訊息）也不會壞", () => {
    assert.equal(buildOpenerHint([...wake(...WAKE), now("嗯")] as never, { openerOnly: true }), "");
    assert.deepEqual(said(wake(...WAKE)), ["剛睡醒"]); assert.equal(buildOpenerHint([]), "");
});

test("群聊各看各的：三個人各說一次不算，一個人說三次只點他", () => {
    const by = (id: string, content: string): Msg => ({ role: "assistant", content, senderCharacterId: id });
    const spread = [...turn("嗨", by("a", WAKE[0])), ...turn("嗯", by("b", WAKE[1])), ...turn("喔", by("c", WAKE[2])), now("好")];
    for (const speaker of ["a", "b", "c"]) assert.deepEqual(said(spread, { speaker }), []);
    const one = [...turn("嗨", by("a", WAKE[0]), by("b", "早")), ...turn("嗯", by("b", "來了"), by("a", WAKE[1])), ...turn("喔", by("a", WAKE[2])), now("好")];
    assert.deepEqual(said(one, { speaker: "a" }), ["剛睡醒"]); assert.deepEqual(said(one, { speaker: "b" }), []);
    assert.match(buildOpenerHint(one as never, { speaker: "a", who: "阿澈" }), /^阿澈最近幾輪/);
});

test("真的送出的提示詞：只放一次、在最新訊息旁，不多打 API", async () => {
    const { id, sid } = newChar(); setModel(() => "好");
    for (const line of [...wake(...WAKE), now("幹嘛這樣")]) pushChatMessage({ sessionId: sid, ...line } as never);
    const session = loadChatSessions().find(item => item.id === sid)!;
    const built = await buildChatPromptMessages(session, loadChatMessages(sid), { appTags: ["chat", "text"] } as never);
    const texts = JSON.stringify(built);
    // 剛醒是她的狀態：走「同一件事」那句，說法這句就不再講一次
    assert.equal(texts.split("最近幾輪一直講到剛醒、賴床").length, 2); assert.doesNotMatch(texts, /一直說到「剛睡醒」/);
    assert.equal(calls.length, 0); void id;
});
