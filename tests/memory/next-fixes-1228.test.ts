// 第五輪 107、110、113、114：市集 App 的定時工作中斷／中途暫停，雲端撤單失敗，連按暫停恢復。假模型、假雲端
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { DEFAULT_CLOUD_BACKUP_CONFIG, saveCloudBackupConfig } from "../../lib/cloud-backup/config";
import { CHAT_REQUEST_REPLY_EVENT } from "../../lib/chat-storage";
import { cancelCustomAppTask, CUSTOM_APP_HOST_STATE_UPDATED_EVENT, loadCustomAppNotifications, loadCustomAppTasks, runDueCustomAppTasks, scheduleCustomAppTask } from "../../lib/custom-app-host-api";
import { saveInstalledCustomApps } from "../../lib/custom-app-storage";
import { kvGet, kvSet } from "../../lib/kv-db";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const TASKS = "ai_phone_custom_app_tasks_v1";
afterEach(async () => { setAutoApiPaused(false); await wait(20); });

let made = 0;
function shop() {
  const { id: characterId } = newChar();
  setModel(() => "好");
  const id = `app${++made}`;
  const app = { id, name: "小市集", version: "1.0.0", entryHtml: "<p>hi</p>", permissions: ["notifications.write", "chat.requestReply"], manifest: { id, name: "小市集", version: "1.0.0" }, assets: {}, installedAt: "", updatedAt: "" } as never;
  assert.equal(saveInstalledCustomApps([app], false).length, 1);
  let replies = 0;
  const onReply = () => { replies += 1; };
  window.addEventListener(CHAT_REQUEST_REPLY_EVENT, onReply);
  const plan = (over: Record<string, unknown> = {}) => scheduleCustomAppTask(app, { id: "t", runAt: new Date(Date.now() - 1000).toISOString(), action: [{ type: "notification", payload: { title: "先通知" } }, { type: "chat.reply", payload: { characterId, text: "說說看" } }], ...over });
  return { app, characterId, plan, replies: () => replies, stop: () => window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, onReply), task: () => loadCustomAppTasks(`app${made}`)[0], notices: () => loadCustomAppNotifications(`app${made}`).length };
}

test("107 做到一半被關掉：重開後從下一步接著做，通知不再送一次", async () => {
  const s = shop(); s.plan();
  // 還原點：通知做完、還沒開始要求回覆（更新前沒有逐步記錄，就用送出通知那一刻的）
  let saved = "", between = "";
  const look = () => { const at = s.task().progress; if (at?.next === 1 && !at.started) between ||= kvGet(TASKS)!; };
  window.addEventListener(CUSTOM_APP_HOST_STATE_UPDATED_EVENT, look);
  await runDueCustomAppTasks(() => { saved ||= kvGet(TASKS)!; });
  window.removeEventListener(CUSTOM_APP_HOST_STATE_UPDATED_EVENT, look);
  assert.deepEqual([s.task().status, s.notices(), s.replies()], ["done", 1, 1], "平常一次做完");
  kvSet(TASKS, between || saved);
  assert.equal(s.task().status, "running");
  assert.equal(await runDueCustomAppTasks(), 1);
  assert.deepEqual([s.task().status, s.notices(), s.replies()], ["done", 1, 2]);
  assert.equal(await runDueCustomAppTasks(), 0, "做完就不再跑");
  s.stop();
});

test("107 斷在要求回覆那一步：不知道送出去沒有，不重送，講清楚停在哪", async () => {
  const s = shop(); s.plan();
  let saved = "";
  const grab = () => { saved ||= kvGet(TASKS)!; };
  window.addEventListener(CHAT_REQUEST_REPLY_EVENT, grab);
  await runDueCustomAppTasks();
  window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, grab);
  kvSet(TASKS, saved);
  const said: string[] = [];
  await runDueCustomAppTasks(text => said.push(text)); await runDueCustomAppTasks(text => said.push(text));
  assert.deepEqual([s.task().status, s.replies(), s.notices()], ["failed", 1, 2], "多的那則是講停在哪");
  assert.match(s.task().lastError ?? "", /第 2 步/);
  assert.equal(said.length, 1);
  // 更新前就卡住的舊資料沒有進度可看：一樣不猜
  kvSet(TASKS, JSON.stringify([{ ...s.task(), status: "running", progress: undefined, lastError: undefined }]));
  await runDueCustomAppTasks();
  assert.deepEqual([s.task().status, s.replies()], ["failed", 1]);
  s.stop();
});

test("113 做到一半按了暫停：後面的先等，恢復後接著做；通知不重複；等的時候取消得掉", async () => {
  const s = shop(); s.plan();
  await runDueCustomAppTasks(() => setAutoApiPaused(true));
  assert.deepEqual([s.replies(), s.task().status], [0, "pending"]);
  await runDueCustomAppTasks(); assert.equal(s.replies(), 0);
  setAutoApiPaused(false);
  await runDueCustomAppTasks(); await runDueCustomAppTasks();
  assert.deepEqual([s.replies(), s.notices(), s.task().status], [1, 1, "done"]);
  s.plan(); await runDueCustomAppTasks(() => setAutoApiPaused(true));
  assert.equal(cancelCustomAppTask(s.task().appId, "t"), true);
  setAutoApiPaused(false); await runDueCustomAppTasks();
  assert.deepEqual([s.replies(), s.task().status], [1, "canceled"]);
  s.stop();
});

test("113 失敗後的補救步驟也看暫停；平常失敗照舊", async () => {
  const s = shop();
  const bad = { type: "chat.reply", payload: {} }, rescue = [{ type: "notification", payload: { title: "沒成功" } }, { type: "chat.reply", payload: { characterId: s.characterId, text: "補救" } }];
  s.plan({ action: bad, onFailure: rescue });
  await runDueCustomAppTasks();
  assert.deepEqual([s.task().status, s.replies(), s.notices()], ["failed", 1, 1]);
  const why = s.task().lastError; assert.ok(why);
  s.plan({ action: bad, onFailure: rescue });
  await runDueCustomAppTasks(() => setAutoApiPaused(true));
  assert.equal(s.replies(), 1);
  setAutoApiPaused(false); await runDueCustomAppTasks();
  assert.deepEqual([s.task().status, s.task().lastError, s.replies(), s.notices()], ["failed", why, 2, 2]);
  s.stop();
});

type Job = { method: string; key: string };
async function cloud(run: (jobs: Job[], net: { down: boolean }) => Promise<void>) {
  const { id, sid } = newChar(), url = "https://abcd.supabase.co", real = globalThis.fetch, jobs: Job[] = [], net = { down: false };
  (globalThis as { location?: unknown }).location ??= { origin: "http://local.test" };
  saveCloudBackupConfig({ ...DEFAULT_CLOUD_BACKUP_CONFIG, url, key: "test-key" });
  kvSet("personal_push_cloud_state_v1", JSON.stringify({ enabled: true, url, projectRef: "abcd", schemaVersion: 99 }));
  kvSet("push_account_subscribed_v1", JSON.stringify({ subscribed: true, checkedAt: Date.now() }));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).startsWith(url)) return real(input, init);
    if (/action=jobs/.test(String(input))) {
      const body = JSON.parse(String(init?.body)); jobs.push({ method: init!.method!, key: body.triggerKey ?? body.triggerPrefix });
      if (net.down) return new Response("{}", { status: 503 });
    }
    return new Response(JSON.stringify({ ok: true, entries: [] }), { status: 200 });
  }) as typeof fetch;
  try {
    const wakes = await import("../../lib/timed-wake-storage");
    wakes.saveTimedWakeSchedule({ id: "w1", sessionId: sid, characterId: id, fireAt: Date.now() + 3_600_000, createdAt: Date.now(), delayMinutes: 60, intent: "叫她起床", source: "user" });
    // 上一條收尾時恢復暫停，會留下一趟重掛；機器忙時它拖到這裡才跑，把這筆也掛一次。等它做完再開始算
    await settle(jobs); jobs.length = 0;
    await run(jobs, net);
  } finally { globalThis.fetch = real; }
}
const settle = async (jobs: Job[]) => { for (let quiet = 0, last = -1; quiet < 25; ) { await wait(30); if (jobs.length === last) quiet += 1; else { quiet = 0; last = jobs.length; } } };

test("110 雲端沒撤成：看得出來，連線恢復就補撤，撤完就不再送", async () => {
  await cloud(async (jobs, net) => {
    const pause = await import("../../lib/auto-api-pause") as typeof import("../../lib/auto-api-pause") & { autoApiCloudPending?: () => boolean };
    net.down = true;
    setAutoApiPaused(true); await settle(jobs);
    assert.equal(jobs.filter(job => job.method === "DELETE").length, 4);
    net.down = false; jobs.length = 0;
    window.dispatchEvent(new Event("online")); await settle(jobs);
    assert.deepEqual(jobs.map(job => job.method), ["DELETE", "DELETE", "DELETE", "DELETE"], "一連上就補撤");
    assert.equal(pause.autoApiCloudPending?.(), false);
    jobs.length = 0; window.dispatchEvent(new Event("online")); await settle(jobs); assert.equal(jobs.length, 0);
    setAutoApiPaused(false); await settle(jobs);
    net.down = true; setAutoApiPaused(true); await settle(jobs);
    assert.equal(pause.autoApiCloudPending?.(), true, "還沒撤掉看得出來");
    setAutoApiPaused(false); assert.equal(pause.autoApiCloudPending?.(), false);
    net.down = false; await settle(jobs); jobs.length = 0;
    window.dispatchEvent(new Event("online")); await settle(jobs);
    assert.equal(jobs.filter(job => job.method === "DELETE").length, 0, "恢復後不會又去撤");
  });
});

test("114 同一瞬間連按暫停、恢復：只照最後的樣子掛一次", async () => {
  await cloud(async jobs => {
    setAutoApiPaused(true); setAutoApiPaused(false); await settle(jobs);
    assert.equal(jobs.filter(job => job.method === "POST" && job.key === "timedwake:w1").length, 1);
    jobs.length = 0;
    setAutoApiPaused(true); setAutoApiPaused(false); setAutoApiPaused(true); await settle(jobs);
    assert.deepEqual(jobs.map(job => job.method), ["DELETE", "DELETE", "DELETE", "DELETE"]);
    assert.equal(calls.length, 0);
  });
});

test("穿著那一條：每一種長文都送、只送一次，綁了文風世界書也送；聊天和通話沒有；改過的文風不動；原有的禁止一條沒少", async () => {
  const { houseProse, CLOTHES_RULE, PROSE_BOOK_ID, PROSE_DEFAULTS, saveProse } = await import("../../lib/house-prose");
  const count = (text: string) => text.split(CLOTHES_RULE).length - 1;
  for (const kind of ["base", "story", "dream", "first", "diary", "interview", "cocreate"] as const) {
    assert.equal(count(houseProse(kind)), 1, kind);
    assert.equal(count(houseProse(kind, [{ id: PROSE_BOOK_ID }])), 1, `${kind} 綁書`);
  }
  const { assemblePromptPayload } = await import("../../lib/llm-prompt-assembler"), { createBuiltinPreset } = await import("../../lib/builtin-preset");
  const sent = (appTags: string[]) => JSON.stringify(assemblePromptPayload({ character: { id: "c1", name: "阿澈", persona: "船長" }, history: [], preset: createBuiltinPreset(), worldBooks: [], regexes: [], userName: "小滿", appId: appTags[0], appTags } as never));
  for (const tags of [["chat", "offline"], ["story"], ["vn"], ["black_market_theater"], ["diary", "entries"], ["interview_magazine", "answer"], ["cocreate", "write"]]) assert.equal(count(sent(tags)), 1, tags.join("/"));
  for (const tags of [["chat", "text"], ["chat", "voice"], ["moments"]]) assert.equal(count(sent(tags)), 0, tags.join("/"));
  // 她改過的那一段照她寫的，不硬塞
  const mine = PROSE_DEFAULTS.common.replace(`【穿著】\n${CLOTHES_RULE}\n`, "").replace("禁止每段一樣濃", "我自己改的");
  saveProse("common", mine);
  assert.equal(count(houseProse("story")), 0); assert.match(houseProse("story"), /我自己改的/);
  saveProse("common", null); assert.equal(count(houseProse("story")), 1);
});
