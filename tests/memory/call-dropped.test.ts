// 通話斷掉，他都以為是她掛的：送給模型的那一份寫中性的結束，沒按掛斷鍵就離開的寫中途斷了；她說過訊號不好就照她說的；他不拿掛電話一直講
process.env.TZ = "Asia/Taipei";
import { calls, newChar } from "./helpers/memory-kit";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as marker from "../../lib/call-marker";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { callNoticeText } from "../../lib/call-notice";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { callEndLines } from "../../lib/call-drops";

type Msg = { role: "user" | "assistant"; content: string; mediaData?: object; senderCharacterId?: string };
const BASE = Date.now() - 60 * 60_000;
const START = "[我向阿澈發起了語音通話]", END = "[我結束通話了語音通話]";
const her = (content: string): Msg => ({ role: "user", content }), him = (content: string): Msg => ({ role: "assistant", content });
const end = (callDuration: string, callDropped?: true): Msg => ({ role: "user", content: END, mediaData: { callDuration, ...(callDropped ? { callDropped } : {}) } });
const dated = (list: Msg[]) => list.map((line, i) => ({ ...line, createdAt: new Date(BASE + i * 60_000).toISOString() }));
const now = (list: Msg[]) => BASE + list.length * 60_000;
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
async function send(list: Msg[]): Promise<string> {
  const { sid } = newChar();
  for (const line of dated(list)) pushChatMessage({ sessionId: sid, ...line } as never);
  return textOf((await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: ["chat", "text"], noLiveLocation: true, now: now(list) } as never)).llmMessages);
}
const lines = (list: Msg[]) => callEndLines(dated(list) as never, "小滿", { now: now(list) }).join("\n");

test("送出的內容：按掛斷、舊紀錄寫中性的結束和時長；沒按掛斷鍵的寫中途斷了；不寫誰結束的", async () => {
  const text = await send([her(START), him("喂"), end("00:13"), him("剛剛說到一半"), her(START), her("嗯"), end("02:05", true), her("欸")]);
  assert.match(text, /\[語音通話結束，時長 00:13\]/);
  assert.match(text, /\[語音通話：通話中途斷了，時長 02:05\]/);
  assert.doesNotMatch(text, /結束通話了/);
  assert.equal(calls.length, 0);
  // 存著的、畫面上的都不變
  const { sid } = newChar(); pushChatMessage({ sessionId: sid, ...end("00:13", true) } as never);
  assert.equal(loadChatMessages(sid)[0].content, END);
  assert.equal(callNoticeText(END, { character: "阿澈" }), "你結束了語音通話");
});

test("群通話：時長寫在字裡的也一樣；拒接、取消、她打字提到的不動", async () => {
  const { id } = newChar(), gid = `g-${id}`;
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: gid, isGroup: true, groupName: "小群", participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  const list: Msg[] = [her("[我結束通話了群視訊通話](時長 00:21)"), { ...her("[我結束通話了群語音通話](時長 01:02)"), mediaData: { callDropped: true } }, her("[我拒絕了群語音通話]"), her("他說結束通話了語音通話就沒聲音")];
  for (const line of dated(list)) pushChatMessage({ sessionId: gid, ...line } as never);
  const text = textOf((await previewGroupPromptRequestSnapshot(loadChatSessions().find(item => item.id === gid)!, loadChatMessages(gid))).messages);
  assert.match(text, /\[群視訊通話結束，時長 00:21\]/); assert.match(text, /\[群語音通話：通話中途斷了，時長 01:02\]/);
  assert.match(text, /拒絕了群語音通話/); assert.match(text, /他說結束通話了語音通話就沒聲音/);
  assert.doesNotMatch(text, /\(時長/);
});

test("她說過訊號不好：這一通和接下來幾通都照她說的，禁止說成故意掛", async () => {
  const list = [her(START), him("喂"), end("00:13"), her("訊號不好啦"), him("好，慢慢來"), her(START), him("聽得到嗎"), end("00:20", true)];
  assert.match(lines(list), /小滿說過「訊號不好啦」/); assert.match(lines(list), /禁止說成小滿故意掛/);
  assert.match(await send(list), /禁止說成對方故意掛、說完就掛/);
  // 在通話裡說的、斷了好幾通之後都算
  assert.match(lines([her(START), her("我聽不到你"), end("00:13"), her(START), end("00:03"), her(START), end("00:05")]), /我聽不到你/);
  for (const said of ["剛剛斷線了", "不是我掛的", "網路好爛", "欸突然斷掉", "我沒聽到你說什麼", "收訊超差"]) assert.match(lines([her(START), end("00:13"), her(said)]), /禁止說成/, said);
});

test("她自己說要掛、說再見的照舊；沒說過訊號不好的也不多寫；沒有通話就沒有這幾句", () => {
  for (const bye of ["我先掛囉", "掰掰", "晚點再打給你，再見", "我要去睡了，晚安"]) assert.equal(lines([her(START), end("00:13"), her("訊號不好"), him("嗯"), her(START), him("好"), her(bye), end("03:00")]), "", bye);
  assert.equal(lines([her(START), him("喂"), end("00:13"), her("在幹嘛")]), "");
  assert.equal(lines([her("訊號不好"), him("那晚點聊")]), "");
  for (const said of ["訊號很好啊", "我們班的電話線斷了三年", "你的外套掛在門口"]) assert.equal(lines([her(START), end("00:13"), her(said)]), "", said);
  // 三小時前說的不算
  const old = dated([her(START), her("訊號不好"), end("00:13")]);
  assert.deepEqual(callEndLines(old as never, "小滿", { now: BASE + 5 * 3_600_000 }), []);
});

test("他在通話結束後已經拿掛電話來說過：下一次不再講，也不數第幾次；她自己問起就照常", async () => {
  const again = [her(START), him("喂"), end("00:13"), him("講完就掛，真有你的"), her(START), him("喂"), end("00:08")];
  assert.match(lines(again), /你在通話結束後已經說過[^\n]*禁止[^\n]*第幾次/);
  assert.match(await send(again), /你在通話結束後已經說過/);
  // 他用語音條講的也算；講別的事不算
  assert.match(lines([her(START), end("00:13"), { ...him("[語音]"), mediaType: "audio", mediaData: { label: "又秒掛" } } as Msg, her(START), end("00:08")]), /已經說過/);
  assert.equal(lines([her(START), end("00:13"), him("外套幫你掛好了"), her(START), end("00:08")]), "");
  assert.doesNotMatch(lines([...again, her("我掛你電話你生氣喔")]), /已經說過/);
  // 群聊只算那個人說的
  const group = [her(START), end("00:13"), { ...him("又掛我電話"), senderCharacterId: "a" }, her(START), end("00:08")];
  assert.match(callEndLines(dated(group) as never, "小滿", { now: now(group), speaker: "a", who: "阿澈" }).join(), /阿澈在通話結束後已經說過/);
  assert.deepEqual(callEndLines(dated(group) as never, "小滿", { now: now(group), speaker: "b", who: "小安" }), []);
});

function callScreen(kind: "voice" | "video" | "group", how: "hangup" | "leave") {
  const wrote: Array<{ content: string; mediaData?: { callDropped?: boolean; callDuration?: string } }> = [];
  const name = { voice: "VoiceCallScreen", video: "VideoCallScreen", group: "GroupCallScreen" }[kind];
  const view = mountFile(`components/chat/${kind}-call-screen.tsx`, name, {
    "@/lib/call-marker": marker,
    "@/lib/chat-storage": { loadChatMessages: () => [], pushChatMessage: (m: never) => { wrote.push(m); return { ...(m as object), id: "m" }; }, resolveChatUserAvatar: () => null },
    "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小滿" }) },
    "@/lib/char-calls": { answerCall: () => "" },
    "./voice-input-platform": { isIOSDevice: () => false, isAndroidBrowser: () => false },
    "./use-hold-to-talk": { useHoldToTalk: () => ({ recState: "idle", pressHandlers: {} }) },
    "@/lib/stt-cloud": { isCallRecordingSupported: () => false },
  }, { window: {}, navigator: {}, document: { addEventListener() {}, removeEventListener() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} });
  const props = { session: { id: "s", contactId: "c" }, character: { id: "a", name: "阿澈" }, characters: [{ id: "a", name: "阿澈" }], type: "voice", initiator: "character", initiatorName: "阿澈", onEnd() {} };
  const press = (part: string) => { const button = view.render(props).find(n => String(n.props.className).includes(part)); assert.ok(button, part); button.props.onClick(); };
  press("ui-call-btn-success"); view.render(props);
  if (how === "hangup") press("ui-call-btn-danger");
  view.leave();
  return wrote.filter(m => m.content.includes("結束通話了"));
}
test("三個通話畫面：按掛斷不記；沒按就離開的另外記一個欄位，字照舊；一通只寫一次", () => {
  for (const kind of ["voice", "video", "group"] as const) {
    const [hung, left] = [callScreen(kind, "hangup"), callScreen(kind, "leave")];
    assert.equal(hung.length, 1, kind); assert.equal(left.length, 1, kind);
    assert.equal(hung[0].mediaData?.callDropped, undefined, kind); assert.equal(left[0].mediaData?.callDropped, true, kind);
    assert.equal(left[0].content, hung[0].content, kind);
  }
});
