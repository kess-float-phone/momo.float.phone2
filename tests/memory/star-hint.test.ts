// 新手提示：他還沒回時最後一則下面說一聲按星星；收過三次回覆就永遠不出現；不該出現的情況都不出現。線下的空白畫面說明
import "./helpers/env";
import "./helpers/fake-idb";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { kvGet, kvRemove } from "../../lib/kv-db";
import { rememberStarLearned, starHintLearned, waitsForStar } from "../../lib/star-hint";
import { buildRealWorldPromptBlock } from "../../lib/real-world/prompt";
import * as relationship from "../../lib/real-world/relationship";
import * as rw from "../../lib/real-world/types";
import { mountFile } from "./helpers/mount-file";

type Msg = chat.ChatMessage;
const KEY = "float_star_hint_done_v1";
let n = 0;
const say = (role: Msg["role"], over: Partial<Msg> = {}): Msg => ({ id: `m${++n}`, sessionId: "s", role, content: "嗯", status: "sent", createdAt: new Date(n * 1000).toISOString(), ...over }) as Msg;
const push = (sessionId: string, roles: string) => { for (const role of roles) chat.pushChatMessage({ sessionId, role: role === "我" ? "user" : role === "他" ? "assistant" : "system", content: "嗯" } as never); };
let s: string;
beforeEach(() => { kvRemove(KEY); for (const item of chat.loadChatSessions()) for (const m of chat.loadChatMessages(item.id)) chat.deleteChatMessage(m.id); s = chat.createOrGetSession("a").id; });

test("算幾次：傳了又等到回覆才算一次；連著傳、連著回、他先開口、旁白都不多算；三次就記住，之後刪光紀錄也不再出現", () => {
  push(s, "他他"); assert.equal(starHintLearned(), false, "他先開口的不算");
  push(s, "我我他他"); push(s, "我系他"); assert.equal(starHintLearned(), false);
  assert.equal(kvGet(KEY) ?? null, null, "還沒學會就不記");
  push(chat.createOrGetSession("b").id, "我他"); assert.equal(starHintLearned(), true, "不同聊天一起算"); rememberStarLearned();
  for (const item of chat.loadChatSessions()) for (const m of chat.loadChatMessages(item.id)) chat.deleteChatMessage(m.id);
  assert.equal(starHintLearned(), true);
});

test("已經聊很久的人：第一次問就是會了；要存的只有一個 1，會進備份", () => {
  push(s, "我他".repeat(40)); assert.equal(starHintLearned(), true); rememberStarLearned(); assert.equal(kvGet(KEY), "1");
  assert.equal(DATA_MODULES.filter(module => module.sources.some(source => source.type === "kv" && source.keys?.includes(KEY))).length, 1);
});

test("什麼時候出現：停在她傳的那一則才出現；他回了、收回了都不出現", () => {
  const mine = say("user");
  assert.equal(waitsForStar([]), null); assert.equal(waitsForStar([say("assistant")]), null);
  assert.equal(waitsForStar([say("assistant"), mine]), mine); assert.equal(waitsForStar([mine, say("system")]), mine, "骰子的旁白跳過");
  assert.equal(waitsForStar([mine, say("assistant")]), null); assert.equal(waitsForStar([say("user", { isRetracted: true })]), null);
  const rang = [say("user", { content: "[我向小安發起了語音通話]" }), say("user", { content: "[我取消了語音通話]" })];
  assert.equal(waitsForStar([say("assistant"), ...rang]), null, "打了又取消：沒傳訊息就不說"); assert.equal(waitsForStar([mine, ...rang, ...rang]), mine, "打之前傳的還在等");
});

test("聊天室把每一種不該出現的情況都算進去", () => {
  const room = readFileSync("components/chat/chat-room.tsx", "utf8"), at = room.indexOf("const noStarNeeded ="), quiet = room.slice(at, room.indexOf(";", at));
  for (const need of ["isMultiSelectMode", "isGenerating", "revealState", "failedLine", "replyHold", "isBlacklisted", '"sleep"', '"dnd"', '"busy"', "isKeyboardAutoSendEnabled", "isSpectator", "isGroupMuted"]) assert.ok(quiet.includes(need), need);
  assert.match(room, /\{!offlineMode && <StarHint /);
});

test("那行字：他開始回只藏起來、位置留著；他回了才整行拿掉；學會了記一筆，什麼都不放", () => {
  let learned = false, saved = 0;
  const hint = mountFile("components/chat/star-hint.tsx", "StarHint", { "@/lib/star-hint": { waitsForStar, starHintLearned: () => learned, rememberStarLearned: () => { saved++; } } });
  const mine = say("user"), draw = (messages: Msg[], quiet = false, unsaved = false) => hint.render({ messages, quiet, unsaved: () => unsaved }).filter(node => node.type === "div").map(node => [node.props.children.props.className, node.props.children.props.children, node.props["data-quiet"] === "" ? "藏" : "露"].join("｜"));
  const TEXT = "傳完按右下的星星，才會有回覆";
  assert.deepEqual(draw([mine]), [`chat-sys-msg｜${TEXT}｜露`]); assert.deepEqual(draw([mine], true), [`chat-sys-msg｜${TEXT}｜藏`]); assert.deepEqual(draw([mine], false, true), [`chat-sys-msg｜${TEXT}｜藏`]);
  assert.deepEqual(draw([mine, say("assistant")]), []); assert.equal(saved, 0);
  learned = true; assert.deepEqual(draw([mine, say("assistant"), say("user")]), []); assert.equal(saved, 1);
});

test("線下的空白畫面：說可以寫什麼、那兩顆是什麼；圍觀不叫她寫；本體沒有換寫法", () => {
  const words = (node: any): string => Array.isArray(node) ? node.map(words).join("") : node == null || typeof node === "boolean" ? "" : typeof node === "object" ? words(node.props?.children) : String(node);
  const intro = mountFile("components/chat/chat-room.tsx", "OfflineIntro", { "@/lib/chat-offline-bridge": { OFFLINE_STYLE_LABELS: { inner: "內心", action: "動作" } }, "@/lib/real-world/relationship": relationship, "@/lib/real-world/types": rw });
  const lines = (props: object) => (intro.render(props as never) as any[]).filter(node => node.type === "p").map(words);
  assert.deepEqual(lines({ group: false, spectator: false, style: "inner" }), ["寫你在做什麼、說了什麼，他會接著寫", "「內心」多寫他的心思，按一下換成多寫動作", "按回到傳訊息"]);
  assert.deepEqual(lines({ group: true, spectator: false, style: "action" }), ["寫你在做什麼、說了什麼，他們會接著寫", "「動作」多寫他們的動作，按一下換成多寫心思", "按回到傳訊息"]);
  assert.equal(lines({ group: true, spectator: true, style: "inner" }).length, 2); assert.equal(lines({ group: false, spectator: false, style: null }).length, 2);
});

test("還沒選能不能見面那一行：只有平行、架空沒選、又沒寫補充的私聊才有，跟真的會送出「一起想像」的一樣；選好就消失", () => {
  const words = (node: any): string => Array.isArray(node) ? node.map(words).join("") : typeof node === "object" && node ? words(node.props?.children) : typeof node === "string" ? node : "";
  const intro = mountFile("components/chat/chat-room.tsx", "OfflineIntro", { "@/lib/chat-offline-bridge": { OFFLINE_STYLE_LABELS: { inner: "內心" } }, "@/lib/real-world/relationship": relationship, "@/lib/real-world/types": rw });
  const shown = (group = false) => (intro.render({ characterId: "a", group, spectator: false, style: "inner" } as never) as any[]).filter(node => node.type === "p").map(words).at(-1) === "還沒選能不能見面，他會寫成想像";
  const set = (over: Partial<rw.RealWorldCharacter>) => { const s = rw.loadRealWorldSettings(); rw.saveRealWorldSettings({ ...s, characters: { a: { ...rw.defaultRealWorldCharacter(), ...over } } }); };
  for (const { id: worldView } of rw.WORLD_VIEWS) for (const meetMode of ["", "yes", "sometimes", "no", "special"] as rw.MeetMode[]) for (const worldNote of ["", "抽到卡才算見面"]) {
    set({ worldView, meetMode, worldNote });
    const want = (worldView === "parallel" || worldView === "aware_fiction") && !meetMode && !worldNote, name = `${worldView} ${meetMode || "沒選"} ${worldNote}`;
    assert.equal(shown(), want, name); assert.equal(shown(true), false, `群聊 ${name}`);
    if (!worldNote && !meetMode && worldView !== "ai_self") assert.equal(/視為兩人一起想像的場景/.test(buildRealWorldPromptBlock({ characterId: "a", characterName: "周遠", userName: "小晴" })), want, `規則 ${name}`);
  }
  rw.saveRealWorldSettings(rw.defaultRealWorldSettings()); assert.equal(shown(), false, "沒設過現實世界");
  assert.match(readFileSync("components/chat/chat-room.tsx", "utf8"), /addEventListener\(REAL_WORLD_UPDATED_EVENT, changed\)/);
});
