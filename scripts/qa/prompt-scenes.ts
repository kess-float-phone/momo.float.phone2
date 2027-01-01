// 提示詞檢查的情境：LINE、微信（小手機開著／雲端代回）、自製 App，再加各種世界觀、私聊不外洩、收回、更正。
// 都走真的函式，假網路記下送出去的整份。排在其他入口後面跑，這裡改的假資料不會影響前面。
import { A, B, C, NOW, SID, iso } from "./prompt-health-setup";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import type { Entry } from "./prompt-health-entries";

type Any = any;
/** 只有林澄的私聊、只有許河的私聊、收回的、更正前後的：送出去的字裡找得到就知道漏到哪 */
export const MARKS = { B: "藍色鑰匙圈", C: "樓梯間的傘架", seen: "信箱底下的備鑰", unseen: "抽屜裡的車票", wrong: "南岸", right: "北岸" };

/** 外面的服務（LINE、微信的伺服器）回一則新訊息，處理完就停 */
async function once(url: RegExp, payload: unknown, run: (signal: AbortSignal) => Promise<unknown>) {
  const real = globalThis.fetch, stop = new AbortController();
  let asked = false;
  (globalThis as Any).fetch = async (input: Any, init: Any) => {
    const to = String(input?.url ?? input), body = String(init?.body ?? "");
    if (/llm\.test/.test(to)) return real(input, init);
    if (!url.test(to + body)) return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (!asked) { asked = true; return new Response(JSON.stringify(payload), { status: 200 }); }
    stop.abort(); return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const wait = globalThis.setTimeout; // 輪詢之間的等待不用真的等
  (globalThis as Any).setTimeout = (fn: Any, ms: number, ...rest: Any[]) => wait(fn, Math.min(ms ?? 0, 5), ...rest);
  try { await run(stop.signal); } finally { globalThis.fetch = real; globalThis.setTimeout = wait; }
}
const SAID = "好想喝紅豆湯";

export async function sceneEntries(base: Entry[]): Promise<Entry[]> {
  const chat = await import("../../lib/chat-storage"), rw = await import("../../lib/real-world/types"), line = await import("../../lib/line-bridge");
  const wx = await import("../../lib/weixin-bridge"), cloud = await import("../../lib/weixin-cloud-sync"), { kvSet } = await import("../../lib/kv-db");
  const host = await import("../../lib/custom-app-host-api"), mood = await import("../../lib/mood-tracker"), settings = await import("../../lib/settings-storage");
  const { loadCharacters } = await import("../../lib/character-storage"), { loadMemoryConfig } = await import("../../lib/memory-storage");
  const corePath: string = "../../tools/weixin-local-assistant/assistant-core.mjs", core = await import(corePath);
  const out: Entry[] = [];
  let ready = false;
  const add = (group: string, name: string, run: () => Promise<unknown>, more: Partial<Entry> = {}) => out.push({ group, name, run: async () => { if (!ready) { ready = true; mood.setMoodTrackEnabled(A, false); } return run(); }, ...more }); // 前面測過心情判斷，這裡關掉才不會混進來
  /** 這一次多出來的聊天收掉，後面的入口才跟沒跑過一樣 */
  const clean = (run: () => Promise<unknown>) => async () => {
    for (let i = 0; i < 999; i++) Math.random(); // 每個入口的亂數都從頭來，不錯開會跟前面的訊息同編號，收不掉
    const had = new Set(chat.loadChatMessages(SID).map(m => m.id));
    try { return await run(); } finally { chat.deleteChatMessagesByIds(SID, chat.loadChatMessages(SID).filter(m => !had.has(m.id)).map(m => m.id)); }
  };
  const bot = { id: "bot1", characterId: A, botToken: "假的", enabled: true, addedAt: iso(NOW) };
  kvSet("weixin_bots_v1", JSON.stringify([bot]));
  const app = { id: "scene_app", name: "小店", version: "1", permissions: ["ai.generate", "ai.chat", "chat.tools"], manifest: {}, files: {} } as Any;
  const viaLine = clean(() => once(/action=poll/, { ok: true, items: [{ id: "l1", kind: "message", userId: "u", targetId: "u", text: SAID, messageType: "text", timestampMs: NOW }] },
    signal => line.runLineLoop({ id: "l", characterId: A, channelAccessToken: "假的", enabled: true, nickname: "", addedAt: iso(NOW) } as Any, signal, () => undefined)));
  const viaWeixin = clean(() => once(/getupdates/, { msgs: [{ from_user_id: "u", context_token: "c", item_list: [{ type: 1, text_item: { text: SAID } }] }], get_updates_buf: "1" }, signal => wx.runBotLoop(bot as Any, signal, () => undefined)));
  const viaCloud = async () => {
    const character = loadCharacters().find(one => one.id === A)!, slot = settings.resolveBinding(settings.loadBindingConfig(), A, "chat"), session = chat.createOrGetSession(A);
    const parts = { character, session, apiConfig: settings.loadApiConfigs()[0], preset: settings.loadPresets().find(one => one.builtIn) ?? null, userIdentity: settings.resolveUserIdentity(A, "chat") };
    const promptContext = await cloud.buildWeixinCloudPromptContext({ ...parts, messages: chat.loadChatMessages(SID), worldBooks: settings.loadWorldBooks().filter(one => slot.worldBookIds?.includes(one.id)), regexes: [], memoryConfig: loadMemoryConfig(), chatAppSettings: chat.loadChatAppSettings(), now: new Date(NOW) } as Any);
    const snapshot = { ...parts, createdAt: iso(NOW), promptContext }, at = iso(NOW), her = { externalId: "w1", role: "user", direction: "inbound", content: SAID, receivedAt: at, createdAt: at };
    return { messages: core.buildRuntimePromptMessages(snapshot, [her], [her], new Map(), NOW) as LLMMessage[] };
  };
  const byApp = () => host.generateCustomAppText(app, { characterId: A, instruction: "招呼客人", input: { item: "紅豆湯" } });
  const byAppGroup = () => host.generateCustomAppGroupText(app, { characterIds: [A, B, C], instruction: "三個人一起看店" });
  add("LINE", "一對一回覆", viaLine); add("微信", "小手機開著時回覆", viaWeixin); add("微信", "雲端代回", viaCloud, { preview: true });
  add("自製 App", "單人生成", byApp); add("自製 App", "多人生成", byAppGroup);
  add("自製 App", "自己寫的對話", () => host.runCustomAppAiChat(app, { messages: [{ role: "user", content: "用一句話介紹紅豆湯" }] }), { tool: true });

  // 各種世界觀：同一批入口各跑一次
  const from = (group: string, name: string) => base.find(one => one.group === group && one.name === name)!;
  const again: Array<[string, Entry["run"], boolean]> = [["私聊", "打字"], ["私聊", "語音通話"], ["私聊", "線下"], ["私聊", "主動找你"], ["群聊", "打字"], ["群聊", "線下"], ["朋友圈", "發文"], ["日記", "寫日記"], ["劇情", "單人"], ["查手機", "聊天"]].map(([g, n]) => { const one = from(g, n); return [`${g}${n}`, one.run, Boolean(one.preview)]; });
  again.push(["LINE", viaLine, false], ["微信雲端", viaCloud, true], ["自製 App", byApp, false]);
  for (const { id, label } of rw.WORLD_VIEWS) for (const [name, run, preview] of again) add(`世界觀・${label}`, name, async () => {
    const was = rw.loadRealWorldSettings();
    rw.saveRealWorldSettings({ ...was, characters: Object.fromEntries([A, B, C].map(who => [who, { ...was.characters[who], worldView: id }])) } as Any);
    try { return await run(); } finally { rw.saveRealWorldSettings(was); }
  }, preview ? { preview: true } : {});

  // 別人的私聊：林澄、許河各自跟使用者說過的，周遠的任何一個入口都不能看到；群裡只能出現在那個人自己那一段
  let secret = false;
  const setSecrets = () => {
    if (secret) return; secret = true;
    for (const [who, mark] of [[B, MARKS.B], [C, MARKS.C]] as const) {
      const room = chat.createOrGetSession(who).id;
      for (const [i, text] of [`我把${mark}弄丟了，先不要跟別人說`, "好，我不說。"].entries()) chat.upsertImportedChatMessage({ id: `sec_${who}${i}`, sessionId: room, role: i ? "assistant" : "user", content: text, status: "sent", createdAt: iso(NOW - (50 - i) * 60_000) } as Any);
    }
  };
  for (const [name, run, preview] of again) add("別人的私聊", name, async () => { setSecrets(); return run(); }, { ...(preview ? { preview: true } : {}), ...(name.startsWith("群聊") ? { apart: [MARKS.B, MARKS.C] } : { never: [MARKS.B, MARKS.C] }) });

  // 收回、更正：說過又收回的不能再送出去；改口的要帶到新的說法
  let changed = false;
  const setChanged = () => {
    if (changed) return; changed = true;
    const put = (id: string, role: string, content: string, ago: number) => chat.upsertImportedChatMessage({ id, sessionId: SID, role, content, status: "sent", createdAt: iso(NOW - ago * 1000) } as Any);
    put("rt1", "user", `鑰匙我放在${MARKS.seen}`, 50); put("rt2", "assistant", "嗯。", 45); chat.retractChatMessage("rt1");
    put("cr1", "user", `我下個月要搬去${MARKS.wrong}`, 40); put("cr2", "assistant", "知道了。", 35);
    put("cr3", "user", `我說錯了，不是${MARKS.wrong}，是${MARKS.right}`, 30);
    put("rt3", "user", `我找到${MARKS.unseen}了`, 20); chat.retractChatMessage("rt3"); // 他還沒看到就收回
  };
  for (const [name, run, preview] of again) add("收回和更正", name, async () => { setChanged(); return run(); }, { ...(preview ? { preview: true } : {}), never: [MARKS.unseen, ...(name.startsWith("群聊") ? [] : [MARKS.B, MARKS.C])], must: [MARKS.right] });
  return out;
}
