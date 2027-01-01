// 通知跳了、聊天室沒有：刪掉的角色和聊天不留雲端排程、找不到聊天的訊息有去處、她說話後雲端那份是新的。全部假雲端、假模型
import { calls, newChar } from "./helpers/memory-kit";
import test, { afterEach, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Dexie from "dexie";
import ts from "typescript";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createOrGetSession, hydrateChatStorage, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { mergeDuplicateSessionGroup } from "../../lib/chat-session-merge";
import { removeChatSessionCompletely } from "../../lib/chat-session-remove";
import { DEFAULT_CLOUD_BACKUP_CONFIG, saveCloudBackupConfig } from "../../lib/cloud-backup/config";
import { cloudDeviceId, flushCloudUndo, noteCloudJob, sweepCloudJobs } from "../../lib/cloud-jobs";
import { cancelFollowUp } from "../../lib/follow-up-service";
import { IDLE_RECONNECT_RULES_KEY, loadIdleReconnectRules, upsertIdleReconnectRule } from "../../lib/idle-reconnect-storage";
import { kvSet } from "../../lib/kv-db";
import { loadMenstrualConfig, saveMenstrualConfig } from "../../lib/menstrual-storage";
import { setSaidWakeOn } from "../../lib/said-wake-store";
import { loadProactiveLog, proactiveLines } from "../../lib/proactive-log";
import { armIdleReconnectBailout, armTimedWakeBailout } from "../../lib/push-bailout-client";
import { consumeServerOutbox } from "../../lib/push-outbox-client";
import { TIMED_WAKE_SCHEDULES_KEY, makeTimedWakeId, saveTimedWakeSchedule } from "../../lib/timed-wake-storage";

// 測試環境沒有資料庫：讀到空表，寫入一律成功
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.toArray = async () => []; table.count = async () => 0;
for (const name of ["put", "bulkPut", "delete", "bulkDelete", "clear"]) table[name] = async () => undefined;
const rows: unknown = new Proxy({}, { get: (_, name) => name === "then" ? undefined : name === "toArray" || name === "primaryKeys" ? async () => [] : name === "delete" || name === "count" || name === "modify" ? async () => 0 : name === "first" || name === "last" || name === "get" ? async () => undefined : () => rows });
for (const name of ["where", "filter", "orderBy", "toCollection"]) table[name] = () => rows;
(Dexie.prototype as unknown as Record<string, unknown>).transaction = async (...args: unknown[]) => (args.at(-1) as () => unknown)();
before(() => hydrateChatStorage());

const URL_ = "https://abcd.supabase.co", MIN = 60_000, HOUR = 60 * MIN;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await wait(20); };
type Job = { created_at: string; body: string; merge: Record<string, unknown> };
type Entry = { id: string; session_id: string; trigger_key: string; raw_text: string; meta: Record<string, unknown>; created_at: string };
const jobs = new Map<string, Job>(), sent: string[] = [];
let outbox: Entry[] = [], offline = false, hold: Promise<void> | null = null;
const real = globalThis.fetch;
const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });

beforeEach(() => {
    jobs.clear(); sent.length = 0; outbox = []; offline = false; hold = null;
    (globalThis as { location?: unknown }).location ??= { origin: "http://local.test" };
    saveCloudBackupConfig({ ...DEFAULT_CLOUD_BACKUP_CONFIG, url: URL_, key: "test-key" });
    kvSet("personal_push_cloud_state_v1", JSON.stringify({ enabled: true, url: URL_, projectRef: "abcd", schemaVersion: 99 }));
    kvSet("push_account_subscribed_v1", JSON.stringify({ subscribed: true, checkedAt: Date.now() }));
    for (const key of [TIMED_WAKE_SCHEDULES_KEY, IDLE_RECONNECT_RULES_KEY, "float_proactive_log_v1"]) kvSet(key, "[]");
    kvSet("float_cloud_jobs_v1", "{}");
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!url.startsWith(URL_)) return real(input, init);
        if (offline) throw new TypeError("offline");
        if (url.includes("/rest/v1/push_jobs")) return ok([...jobs].map(([trigger_key, job]) => ({ trigger_key, created_at: job.created_at })));
        if (url.includes("/rest/v1/")) return ok([]);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (url.includes("action=jobs")) {
            sent.push(`${init!.method} ${body.triggerKey ?? `${body.triggerPrefix}*`}`);
            if (init!.method === "POST") { await hold; jobs.set(body.triggerKey, { created_at: new Date().toISOString(), body: JSON.stringify(body.payload.request.body), merge: body.payload.merge }); }
            if (init!.method === "DELETE") for (const key of [...jobs.keys()]) if (body.triggerKey ? key === body.triggerKey : key.startsWith(body.triggerPrefix) && key !== body.excludeKey) jobs.delete(key);
            return ok({ ok: true });
        }
        if (body.ids) outbox = outbox.filter(item => !body.ids.includes(item.id));
        return ok({ ok: true, entries: body.ids ? [] : outbox });
    }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = real; });

/** 一位角色，冷場、定時、經期關心都掛在雲端，冷場還有雲端自己續排的 */
async function armed() {
    const others = [loadCharacters(), loadChatSessions()] as const, x = newChar();
    saveCharacters([...others[0].filter(item => item.id !== x.id), ...loadCharacters().filter(item => item.id === x.id)]);
    saveChatSessions([...others[1].filter(item => item.id !== x.sid), ...loadChatSessions().filter(item => item.id === x.sid)]);
    pushChatMessage({ sessionId: x.sid, role: "user", content: "我先去睡了", createdAt: new Date(Date.now() - 2 * MIN).toISOString() } as never);
    const rule = { id: `idle_${x.id}`, characterId: x.id, sessionId: x.sid, intervalMinutes: 120, intent: "", consecutiveCount: 0, createdAt: Date.now() };
    const wake = { id: makeTimedWakeId(x.sid), sessionId: x.sid, characterId: x.id, fireAt: Date.now() + HOUR, createdAt: Date.now(), delayMinutes: 60, intent: "", source: "user" as const };
    upsertIdleReconnectRule(rule); saveTimedWakeSchedule(wake);
    assert.equal((await armIdleReconnectBailout(rule)).ok, true); assert.equal((await armTimedWakeBailout(wake)).ok, true);
    jobs.set(`idle:${rule.id}:0+`, { ...jobs.get(`idle:${rule.id}:0`)! });
    jobs.set(`periodcare:${x.id}:2026-12`, { ...jobs.get(`idle:${rule.id}:0`)! });
    return { ...x, rule, wake };
}
/** 一段一段對，不能只看有沒有包含：定時編號的亂碼尾巴偶爾會剛好有別人的 z5、s5 */
const his = (x: { id: string; sid: string; rule?: { id: string } }) => [...jobs.keys()].filter(key => key.split(/[:_+]/).some(part => part === x.id || part === x.sid));

test("認排程是誰的：編號尾巴的亂碼剛好有別人的編號，不算他的", () => {
    for (const key of ["timedwake:timed_wake_s4_1_abz5cd", "timedwake:timed_wake_s5_2_abcdef", "idle:idle_z5:0+", "idle:idle_z55:0", "periodcare:z5:2026-12"]) jobs.set(key, { created_at: "", body: "", merge: {} });
    assert.deepEqual(his({ id: "z5", sid: "s5" }), ["timedwake:timed_wake_s5_2_abcdef", "idle:idle_z5:0+", "periodcare:z5:2026-12"]);
});

test("刪角色：雲端沒有他的排程，續排的也沒有；別人的照舊", async () => {
    const other = await armed(), x = await armed();
    assert.ok(his(x).length >= 4);
    await cleanupDeletedCharacter({ id: x.id, name: "他" }, false);
    saveCharacters(loadCharacters().filter(item => item.id !== x.id));
    await until(() => his(x).length === 0);
    assert.deepEqual(his(x), []); assert.ok(his(other).length >= 4);
});

test("沒網路時刪的：記著，連上再撤；撤成了才算", async () => {
    const x = await armed(); offline = true;
    removeChatSessionCompletely(x.sid); await wait(50);
    assert.ok(his(x).length >= 4);
    assert.equal(await flushCloudUndo(), false); offline = false;
    assert.equal(await flushCloudUndo(), true); assert.deepEqual(his(x), []);
    sent.length = 0; await flushCloudUndo(); assert.deepEqual(sent, [], "撤好了不再送");
});

test("合併聊天：被併掉的那個聊天，雲端排程也撤掉", async () => {
    const x = await armed(), target = { ...loadChatSessions().find(item => item.id === x.sid)!, id: `${x.sid}b` };
    mergeDuplicateSessionGroup({ key: "k", signature: "s", isGroup: false, label: "", memberNames: [], sessions: [target, loadChatSessions().find(item => item.id === x.sid)!] });
    await until(() => his(x).length === 0); assert.deepEqual(his(x), []);
});

test("打開時對一次：這台掛的、聊天已經沒有的才撤；別台的、還在用的不動", async () => {
    const gone = await armed(), kept = await armed(), before = his(kept).length;
    jobs.set("idle:other_device:0", { created_at: new Date().toISOString(), body: "", merge: {} });
    jobs.set("timedwake:timed_wake_other_1", { created_at: new Date().toISOString(), body: "", merge: {} });
    // 刪的時候沒撤到（以前的版本）
    saveChatSessions(loadChatSessions().filter(item => item.id !== gone.sid));
    jobs.delete(`periodcare:${gone.id}:2026-12`);
    await sweepCloudJobs();
    assert.deepEqual(his(gone), []); assert.equal(his(kept).length, before);
    assert.ok(jobs.has("idle:other_device:0") && jobs.has("timedwake:timed_wake_other_1"));
    // 同一個編號，別台後來又掛過：不是這台的
    const shared = await armed(); saveChatSessions(loadChatSessions().filter(item => item.id !== shared.sid));
    jobs.get(`timedwake:${shared.wake.id}`)!.created_at = new Date(Date.now() + HOUR).toISOString();
    await sweepCloudJobs(); assert.ok(jobs.has(`timedwake:${shared.wake.id}`));
});

test("關掉的功能，雲端不留排程：經期關心、說了晚點就會來、隨機找你；她自己排的照舊", async () => {
    const x = await armed(), other = await armed(), config = { ...loadMenstrualConfig(), enabled: true, periodCareEnabled: true, periodCareCharacterIds: [x.id, other.id] };
    saveMenstrualConfig(config);
    saveMenstrualConfig({ ...config, periodCareCharacterIds: [other.id] });
    await until(() => !jobs.has(`periodcare:${x.id}:2026-12`));
    assert.ok(!jobs.has(`periodcare:${x.id}:2026-12`) && jobs.has(`periodcare:${other.id}:2026-12`) && jobs.has(`timedwake:${x.wake.id}`));
    // 關掉時沒撤到的，打開 Float 再對一次也會撤
    const said = { messageId: "m", quote: "晚點找妳", at: Date.now(), jitter: 0, when: { kind: "later" } };
    for (const [id, source] of [["said_1", "said"], ["random_1", "random"]] as const) {
        const wake = { ...x.wake, id, source, ...(source === "said" ? { said } : {}) } as never;
        saveTimedWakeSchedule(wake); await postOwn(id, x);
    }
    setSaidWakeOn(x.id, false);
    await sweepCloudJobs();
    assert.deepEqual([...jobs.keys()].filter(key => ["timedwake:said_1", "timedwake:random_1", `timedwake:${other.wake.id}`].includes(key)), [`timedwake:${other.wake.id}`]);
});
/** 這台掛過的一筆 */
async function postOwn(id: string, x: { sid: string }) {
    const at = Date.now(); jobs.set(`timedwake:${id}`, { created_at: new Date(at).toISOString(), body: "", merge: {} });
    noteCloudJob(`timedwake:${id}`, { sessionId: x.sid, due: at + HOUR } as never);
}

const entry = (id: string, x: { id: string; sid: string }, at: number, meta: Record<string, unknown> = {}): Entry => ({ id, session_id: x.sid, trigger_key: `timedwake:${id}`, raw_text: id, created_at: new Date(at).toISOString(), meta: { sessionId: x.sid, characterId: x.id, device: cloudDeviceId(), appTags: ["chat", "text", "user_timed_wake"], armAt: new Date(at - 1000).toISOString(), ...meta } });
const pull = () => consumeServerOutbox({ force: true, rearmIdle: false });
const lines = (sid: string) => loadChatMessages(sid).filter(item => item.role !== "system").map(item => item.content);

test("聊天刪掉重開：還在收件匣的放進現在的聊天，照原本的時間排；雲端不再留著", async () => {
    const x = await armed(); removeChatSessionCompletely(x.sid);
    const now = createOrGetSession(x.id), at = Date.now() - 10 * MIN; assert.notEqual(now.id, x.sid);
    for (const [role, content, ago] of [["user", "早", 20], ["assistant", "早呀", 19], ["user", "我醒了", 2], ["assistant", "睡得好嗎", 1]] as const) pushChatMessage({ sessionId: now.id, role, content, createdAt: new Date(Date.now() - ago * MIN).toISOString() } as never);
    outbox = [entry("該起床了", x, at)];
    await pull();
    assert.deepEqual(lines(now.id), ["早", "早呀", "該起床了", "我醒了", "睡得好嗎"]); assert.equal(outbox.length, 0);
    assert.deepEqual(loadProactiveLog().map(item => [item.kind, item.sessionId, item.placed]), [["user_timed_wake", now.id, true]]);
});

test("角色刪掉：收掉，不放進別人的聊天；另一台裝置的、他還沒重開聊天的先留著", async () => {
    const x = await armed(), other = await armed(), noRoom = await armed(), before = lines(other.sid);
    removeChatSessionCompletely(x.sid); saveCharacters(loadCharacters().filter(item => item.id !== x.id)); removeChatSessionCompletely(noRoom.sid);
    outbox = [entry("刪掉的", x, Date.now() - MIN), entry("別台的", { id: "far", sid: "far" }, Date.now() - MIN, { device: "another" }), entry("等他", noRoom, Date.now() - MIN)];
    await pull();
    assert.deepEqual(outbox.map(item => item.id), ["別台的", "等他"]); assert.deepEqual(lines(other.sid), before);
    assert.match(loadProactiveLog().find(item => item.id === "刪掉的")!.note!, /已經刪掉/);
    const room = createOrGetSession(noRoom.id); await pull();
    assert.deepEqual(lines(room.id), ["等他"]);
    assert.ok(!proactiveLines().some(line => /等他|刪掉的|別台的/.test(line.what)), "不記內容");
});

test("通知跳過之後她先說了話、他也回了：那一則照樣看得到；手機自己送過同一則才不重複", async () => {
    const x = await armed(), at = Date.now() - 5 * MIN;
    for (const [role, content, ago] of [["user", "我睡醒了", 4], ["assistant", "早安", 3]] as const) pushChatMessage({ sessionId: x.sid, role, content, createdAt: new Date(Date.now() - ago * MIN).toISOString() } as never);
    outbox = [entry("在睡嗎", x, at)]; await pull();
    // 「我先去睡了」是 2 分鐘前說的
    assert.deepEqual(lines(x.sid), ["在睡嗎", "我睡醒了", "早安", "我先去睡了"]);
    const y = await armed(); pushChatMessage({ sessionId: y.sid, role: "assistant", content: "手機送的", createdAt: new Date(Date.now() - MIN).toISOString() } as never);
    outbox = [entry("雲端送的", y, Date.now() - 90_000)]; await pull();
    assert.ok(!lines(y.sid).includes("雲端送的")); assert.match(loadProactiveLog().find(item => item.id === "雲端送的")!.note!, /已經送過/);
});

test("她說醒了：舊的馬上撤掉，連傳幾則只重掛一次，新的那份看得到這句，不呼叫模型", async () => {
    const x = await armed(), wakeKey = `timedwake:${x.wake.id}`, idleKey = `idle:${x.rule.id}:0`; calls.length = 0;
    await wait(50); sent.length = 0;
    for (const content of ["欸", "我睡醒了"]) { pushChatMessage({ sessionId: x.sid, role: "user", content } as never); cancelFollowUp(x.sid); }
    await until(() => !jobs.has(wakeKey)); assert.ok(!jobs.has(wakeKey) && !jobs.has(idleKey), "還沒重新準備之前，雲端沒有舊的那份");
    await until(() => jobs.has(wakeKey) && jobs.has(idleKey));
    for (const key of [wakeKey, idleKey]) { assert.match(jobs.get(key)!.body, /我睡醒了/); assert.equal(sent.filter(item => item === `POST ${key}`).length, 1); }
    assert.equal(calls.length, 0);
});

test("舊的那份正在上傳時她說話：舊的不會留在雲端", async () => {
    const x = await armed(), key = `timedwake:${x.wake.id}`; await wait(50); jobs.clear(); sent.length = 0;
    let open = () => {}; hold = new Promise(resolve => { open = resolve; });
    const old = armTimedWakeBailout(x.wake); await until(() => sent.includes(`POST ${key}`));
    pushChatMessage({ sessionId: x.sid, role: "user", content: "我睡醒了" } as never); cancelFollowUp(x.sid);
    hold = null; open(); await old; await until(() => sent.includes(`DELETE ${key}`)); await wait(20);
    assert.ok(!jobs.has(key));
    await until(() => jobs.has(key)); assert.match(jobs.get(key)!.body, /我睡醒了/);
    assert.ok(loadIdleReconnectRules().length);
});

test("雲端正在寫的時候被撤掉：寫好的不放收件匣、不跳通知；沒撤的照送", async () => {
    const source = ts.transpileModule(readFileSync("supabase/functions/push-generate/index.ts", "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pk:push-job-v1")), "AES-GCM", false, ["encrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
    const packed = Buffer.from(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ request: { url: "https://llm.test", headers: {}, body: {}, providerKind: "openai-compatible" }, merge: { sessionId: "s" } }))));
    const payload = { v: 1, iv: Buffer.from(iv).toString("base64"), tag: packed.subarray(-16).toString("base64"), ct: packed.subarray(0, -16).toString("base64") };
    for (const [status, letters] of [["cancelled", 0], ["running", 1]] as const) {
        let serve: (request: Request) => Promise<Response> = async () => new Response(), written = 0;
        const fake = async (input: string, init?: RequestInit) => {
            if (input === "https://llm.test") return ok({ choices: [{ message: { content: "該起床了" } }] });
            if (input.includes("push_server_config")) return ok([{ cron_secret: "t", payload_key: "pk" }]);
            if (input.includes("push_subscriptions")) return ok([{ endpoint: "shell:1", p256dh: "", auth: "" }]);
            if (input.includes("&select=status")) return ok([{ status }]);
            if (input.includes("push_jobs") && init?.method === "PATCH") return ok([{ id: "j", user_id: "owner", trigger_key: "timedwake:w", kind: "timed_task", payload }]);
            if (input.includes("push_outbox") && init?.method === "POST" && String(init.body).includes("該起床了")) written += 1;
            return ok([]);
        };
        Function("exports", "Deno", "fetch", "console", source)({}, { serve: (run: typeof serve) => { serve = run; }, env: { get: () => "https://cloud.test" } }, fake, { log() {}, warn() {}, error() {} });
        await serve(new Request("https://cloud.test", { method: "POST", body: JSON.stringify({ jobId: "j", token: "t" }) }));
        assert.equal(written, letters, status);
    }
});
