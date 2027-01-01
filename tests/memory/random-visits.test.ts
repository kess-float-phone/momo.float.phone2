// 隨機找你：預設全關、時間分散、有的日子不來、避開該避的、重開和錯過不補一堆、每日上限、一次只送 1 次。全部用假模型
import { reword } from "../../lib/prompt-wording";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { canVisit, herTimeZone, markRandomVisitCame, randomVisitReady, setRandomVisit, syncRandomVisits, visitHint } from "../../lib/random-visits";
import { RANDOM_VISITS_KEY, isRandomVisitOn, markVisitArmed, markVisitUsed, visitDays, visitPrefs, visitUses } from "../../lib/random-visits-store";
import { RANDOM_VISIT_REASON, buildRandomVisitPrompt } from "../../lib/random-visits-prompt";
import { PROACTIVE_LIMITS, PROACTIVE_OPEN_RULE } from "../../lib/chat-alive";
import { TIMED_WAKE_SCHEDULES_KEY, loadTimedWakeSchedules, makeTimedWakeId, removeTimedWakeSchedule, saveTimedWakeSchedule } from "../../lib/timed-wake-storage";
import { IDLE_RECONNECT_RULES_KEY, upsertIdleReconnectRule } from "../../lib/idle-reconnect-storage";
import { noteSaidWake } from "../../lib/said-wake";
import { startFollowUpService, stopFollowUpService } from "../../lib/follow-up-service";
import { loadChatMessages, loadChatSessions, loadFollowUpSchedule, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { replaceCalendarWeekItems } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { characterRestingAt } from "../../lib/proactive-timing";
import { savePushQuietHours } from "../../lib/push-client";
import { listAutoApiFeatures } from "../../lib/auto-api";
import { syncPlanWakes } from "../../lib/plan-wakes";
import { setAutoApiPaused } from "../../lib/auto-api-pause";
import { scenesForTags } from "../../lib/worldbook-scenes";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { DEFAULT_CLOUD_BACKUP_CONFIG, saveCloudBackupConfig } from "../../lib/cloud-backup/config";
import { consumeServerOutbox } from "../../lib/push-outbox-client";
import { recoverInterruptedGenerations } from "../../lib/generation-recovery";
import { AFTERTALK_RULES } from "../../lib/group-aftertalk";
import { limitParts } from "../../lib/reply-limit";
import { loadImageGenerationSettings, saveImageGenerationSettings } from "../../lib/settings-storage";
import { hydrateKvDb, kvGet, kvSet } from "../../lib/kv-db";

(globalThis as { document?: unknown }).document ??= Object.assign(new EventTarget(), { hidden: false, visibilityState: "visible", querySelector: () => null });
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const dayText = (offset: number) => new Date(Date.UTC(2026, 2, 4 + offset)).toISOString().slice(0, 10);
/** 她那邊 2026-03-04 起第幾天的幾點；測試環境的時區就是她的時區 */
const at = (clock: string, offset = 0) => { const [y, m, d] = dayText(offset).split("-").map(Number), [h, min] = clock.split(":").map(Number); return new Date(y, m - 1, d, h, min).getTime(); };
const MORNING = at("08:00");
const wakes = (id: string) => loadTimedWakeSchedules().filter(item => item.source === "random" && item.characterId === id);
const pending = (id: string) => visitDays(id).flatMap(item => item.visits);
const say = (sid: string, role: "user" | "assistant", when: number, content = "嗯") => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(when).toISOString() } as never);
const plan = (id: string, items: Array<[string, string, string, string?]>, offset = 0) => replaceCalendarWeekItems("character", id, getWeekStartIso(new Date(at("12:00", offset))), items.map(([startTime, endTime, title, availability], i) => ({ id: `${id}${i}`, date: dayText(offset), startTime, endTime, title, location: "", detail: "", emoji: "", availability })) as never);
/** 亂數照順序給，給完用 0.5 */
function withRandom<T>(values: number[], run: () => T): T { const real = Math.random, list = [...values]; Math.random = () => list.shift() ?? 0.5; try { return run(); } finally { Math.random = real; } }
function room(over = {}, talked = MORNING - 10 * HOUR) {
    const others = [loadCharacters(), loadChatSessions()] as const, x = newChar(over);
    saveCharacters([...others[0], ...loadCharacters()]); saveChatSessions([...others[1], ...loadChatSessions()]); say(x.sid, "user", talked); say(x.sid, "assistant", talked + MIN); return x; }
/** 抽到一定有來的那種 */
function due(change = {}, now = MORNING) {
    const x = room({}, now - 10 * HOUR);
    for (let i = 0; i < 200; i += 1) { setRandomVisit(x.id, { on: true, ...change }, now); if (visitDays(x.id).find(item => item.day === dayText(0))?.visits.length) return x; }
    throw new Error("沒抽到");
}

beforeEach(async () => {
    await hydrateKvDb(); mock.timers.reset(); window.localStorage.removeItem("float_random_visits_used_v1");
    for (const key of [TIMED_WAKE_SCHEDULES_KEY, IDLE_RECONNECT_RULES_KEY]) kvSet(key, "[]");
    kvSet(RANDOM_VISITS_KEY, "{}"); savePushQuietHours(""); setAutoApiPaused(false);
});

test("預設全關：不排、不寫；開一個只有那一個；關掉就收走", () => {
    const { id } = room(), { on, from, to, cap } = visitPrefs(id);
    assert.deepEqual([on, from, to, cap], [false, "10:00", "23:00", 1]);
    syncRandomVisits(MORNING); assert.deepEqual([wakes(id).length, kvGet(RANDOM_VISITS_KEY)], [0, "{}"]);
    setRandomVisit(id, { on: true }, MORNING); assert.equal(wakes(id).length, 1);
    setRandomVisit(id, { on: false }, MORNING); assert.deepEqual([wakes(id).length, pending(id).length, isRandomVisitOn(id)], [0, 0, false]);
    kvSet(RANDOM_VISITS_KEY, "{壞"); assert.equal(isRandomVisitOn(id), false);
    kvSet(RANDOM_VISITS_KEY, JSON.stringify({ people: { [id]: { on: true, from: "9", to: "10:00", cap: 9 } } })); assert.deepEqual([visitPrefs(id).from, visitPrefs(id).to, visitPrefs(id).cap], ["10:00", "23:00", 1]);
});

test("時間分散、有的日子不來、次數不固定、都在時段裡、不超過上限", () => {
    const { id } = room(), hours = new Map<number, number>(), counts = [0, 0, 0, 0]; setRandomVisit(id, { on: true, cap: 3 }, MORNING);
    let last = 0, near = 0;
    for (let day = 0; day < 300; day += 1) {
        const now = at("08:00", day); syncRandomVisits(now);
        const today = visitDays(id).find(item => item.day === zoneDay(now))!; counts[today.visits.length] += 1;
        today.visits.forEach((visit, i) => {
            markVisitUsed({ id: visit.id, characterId: id, day: today.day, at: visit.at });
            assert.ok(visit.at >= at("10:00", day) && visit.at < at("23:00", day)); if (i) assert.ok(visit.at - today.visits[i - 1].at >= 2 * HOUR);
            const hour = new Date(visit.at).getHours(); hours.set(hour, (hours.get(hour) ?? 0) + 1);
        });
        if (today.visits[0]) { if (last && Math.abs(today.visits[0].at - last - DAY) < 45 * MIN) near += 1; last = today.visits[0].at; }
    }
    assert.ok(counts[0] > 60 && counts[0] < 160, `不來的日子 ${counts}`); assert.ok(counts[1] > 20 && counts[2] > 20 && counts[3] > 20, String(counts));
    assert.equal(hours.size, 13, "每個鐘點都有"); assert.ok(Math.max(...hours.values()) < [...hours.values()].reduce((a, b) => a + b) * 0.2); assert.equal(near, 0, "不會跟前一天差不多時間");
});
const zoneDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

test("抽好就存著：再對幾次都不變，也不會重抽到有為止", () => {
    const { id } = room(); setRandomVisit(id, { on: true }, MORNING); const saved = JSON.stringify(visitDays(id)), wake = JSON.stringify(wakes(id));
    for (let i = 0; i < 50; i += 1) syncRandomVisits(MORNING + i * MIN);
    assert.deepEqual([JSON.stringify(visitDays(id)), JSON.stringify(wakes(id))], [saved, wake]); assert.equal(calls.length, 0, "抽和對都不呼叫模型");
    const none = room(); withRandom([0.1, 0.9, 0], () => setRandomVisit(none.id, { on: true }, MORNING));
    assert.equal(visitDays(none.id)[0].visits.length, 0, "今天不來"); syncRandomVisits(at("12:00")); assert.equal(visitDays(none.id)[0].visits.length, 0); assert.ok(wakes(none.id)[0].fireAt > at("00:00", 1), "先排好的是之後那次");
});

test("避開：安靜時段、睡覺、繁忙、忙碌的行程，照他的時區", () => {
    const { id } = room(); savePushQuietHours("20:00-09:00"); plan(id, [["10:00", "13:00", "手術", "dnd"], ["13:00", "16:00", "上班", "busy"], ["16:00", "18:00", "睡覺"]]);
    for (let i = 0; i < 40; i += 1) { setRandomVisit(id, { on: true, cap: 3 }, MORNING); for (const visit of visitDays(id)[0].visits) assert.ok(visit.at >= at("18:00") && visit.at < at("20:00"), new Date(visit.at).toString()); }
    savePushQuietHours("00:00-23:59"); setRandomVisit(id, { on: true, cap: 3 }, MORNING); assert.ok(pending(id).every(visit => new Date(visit.at).getHours() === 23 && new Date(visit.at).getMinutes() === 59));
    savePushQuietHours(""); saveCharacters(loadCharacters().map(item => item.id === id ? { ...item, timeZone: "America/New_York" } : item));
    // 他那邊 3/3 晚上在睡：照他的鐘算，不是她的
    plan(id, [["20:00", "23:59", "睡覺"]], -1); const his = Date.parse("2026-03-04T01:30:00Z"); assert.equal(characterRestingAt(id, his), true);
    for (let i = 0; i < 40; i += 1) { setRandomVisit(id, { on: true, cap: 3, from: "09:00", to: "14:00" }, at("00:10")); assert.ok(pending(id).every(visit => !characterRestingAt(id, visit.at))); }
});

test("行程後來才排：原本抽好的換到不忙的時候；整天都忙就不來", () => {
    const { id } = due(), first = visitDays(id)[0].visits[0].at, clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
    plan(id, [[clock(first - 30 * MIN), clock(Math.min(first + 30 * MIN, at("23:59"))), "開會", "dnd"]]); syncRandomVisits(MORNING);
    const [moved] = visitDays(id)[0].visits; assert.ok(!moved || (!characterRestingAt(id, moved.at) && moved.at !== first));
    plan(id, [["00:00", "23:59", "手術", "dnd"]]); syncRandomVisits(MORNING); assert.equal(visitDays(id)[0].visits.length, 0);
});

test("剛聊完兩小時內不來：換到之後；當天排不下就算了", () => {
    const { id, sid } = due(), [visit] = visitDays(id)[0].visits, talked = visit.at - 30 * MIN;
    say(sid, "user", talked); syncRandomVisits(talked + 1);
    const [moved] = visitDays(id)[0].visits; if (moved) { assert.ok(moved.at >= talked + 2 * HOUR); assert.equal(moved.id, visit.id); }
    say(sid, "assistant", at("21:30")); syncRandomVisits(at("21:31")); assert.equal(visitDays(id).find(item => item.day === dayText(0))!.visits.length, 0);
});

test("跟冷場、定時、說了晚點就會來互相讓開；存的時候也不互相蓋掉", () => {
    const own = (x: { id: string; sid: string }, fireAt: number, source: "user" | "tool") => ({ id: makeTimedWakeId(x.sid), sessionId: x.sid, characterId: x.id, createdAt: MORNING, fireAt, delayMinutes: 1, intent: "x", source });
    for (const source of ["user", "tool"] as const) {
        const x = due(), [visit] = visitDays(x.id)[0].visits, mine = own(x, visit.at + 20 * MIN, source); saveTimedWakeSchedule(mine); assert.equal(wakes(x.id).length, 1, "不蓋掉隨機的");
        syncRandomVisits(MORNING); assert.ok(pending(x.id).every(item => Math.abs(item.at - mine.fireAt) >= 2 * HOUR), source); assert.ok(loadTimedWakeSchedules().some(item => item.id === mine.id && item.fireAt === mine.fireAt), "她設的不動");
        assert.equal(syncPlanWakes(MORNING).removed.length, 0);
    }
    const idle = due(), [visit] = visitDays(idle.id)[0].visits, hers = Date.parse(loadChatMessages(idle.sid).filter(item => item.role === "user").pop()!.createdAt);
    upsertIdleReconnectRule({ id: "r", characterId: idle.id, sessionId: idle.sid, intervalMinutes: Math.round((visit.at - hers) / MIN), intent: "", consecutiveCount: 0, createdAt: 1 });
    syncRandomVisits(MORNING); assert.ok(pending(idle.id).every(item => Math.abs(item.at - visit.at) >= 2 * HOUR - MIN), "冷場");
    const said = due(); pushChatMessage({ sessionId: said.sid, role: "assistant", content: "晚上八點再找你", createdAt: new Date(MORNING).toISOString(), responseBatchId: "b" } as never);
    const wake = noteSaidWake(said.sid, MORNING)!; assert.ok(wake, "隨機的不擋他說的"); syncRandomVisits(MORNING); assert.ok(pending(said.id).every(item => Math.abs(item.at - wake.fireAt) >= 2 * HOUR), "說了晚點");
});

test("App 關著：雲端掛好的當它送了，不補；沒掛上的，全部角色加起來只補一次", () => {
    const { id } = due({ cap: 3 }), [visit] = visitDays(id)[0].visits; markVisitArmed(id, visit.id, visit.at);
    syncRandomVisits(visit.at + 5 * MIN); assert.ok(!pending(id).some(item => item.id === visit.id)); assert.ok(visitUses().some(item => item.id === visit.id)); setRandomVisit(id, { on: false });
    const people = [due({ cap: 3 }), due({ cap: 3 }), due({ cap: 3 })], late = at("22:00"), missed = people.flatMap(x => visitDays(x.id)[0].visits.filter(item => item.at < late - 10 * MIN).map(item => item.id));
    for (let i = 0; i < 20; i += 1) syncRandomVisits(late);
    const kept = people.flatMap(x => pending(x.id)).filter(item => missed.includes(item.id)); assert.ok(kept.length <= 1, "錯過的最多只補一次"); assert.ok(kept.every(item => item.at > late), "也不會馬上送");
    syncRandomVisits(at("08:00", 5)); for (const x of people) assert.ok(pending(x.id).every(item => item.at > at("08:00", 5)), "隔了好幾天：之前的都不補");
});

test("補的那次：三位同時錯過，只留一位", () => {
    const people = [room(), room(), room()], visit = at("12:00");
    kvSet(RANDOM_VISITS_KEY, JSON.stringify({ people: Object.fromEntries(people.map(x => [x.id, { on: true }])), days: Object.fromEntries(people.map((x, i) => [x.id, [{ day: dayText(0), visits: [{ id: `v${i}`, at: visit }] }]])) }));
    syncRandomVisits(at("15:00")); const left = people.flatMap(x => visitDays(x.id).filter(item => item.day === dayText(0)).flatMap(item => item.visits));
    assert.equal(left.length, 1); assert.ok(left[0].at > at("15:02") && left[0].at < at("15:30"));
});

test("手機時間往後調再調回來：不多送，一天還是照上限", () => {
    const { id } = due(), done: string[] = [];
    const run = (now: number) => { syncRandomVisits(now); for (const wake of wakes(id)) if (wake.fireAt <= now && randomVisitReady(wake, now)) { removeTimedWakeSchedule(wake.id); markRandomVisitCame(wake, now); done.push(zoneDay(now)); } };
    for (const [offset, clock] of [[0, "12:00"], [3, "12:00"], [3, "22:50"], [0, "12:01"], [0, "22:50"], [9, "13:00"], [0, "22:55"]] as const) run(at(clock, offset));
    for (let round = 0; round < 5; round += 1) for (let m = 0; m < 24 * 60; m += 5) run(at("00:00") + m * MIN); // 同一天來回走五遍
    assert.ok(done.filter(day => day === dayText(0)).length <= 1, done.join());
});

test("每日上限：來過就不再抽當天的，改設定、關了再開也一樣", () => {
    const { id } = due(), [wake] = wakes(id); removeTimedWakeSchedule(wake.id); markRandomVisitCame(wake, wake.fireAt);
    for (let i = 0; i < 30; i += 1) { setRandomVisit(id, { on: false }, MORNING); setRandomVisit(id, { on: true, from: i % 2 ? "09:00" : "10:00" }, MORNING); assert.equal(visitDays(id)[0].visits.length, 0); }
    // 雲端送過（清單上那筆被收掉）也算一次
    const cloud = due(), [sent] = wakes(cloud.id); removeTimedWakeSchedule(sent.id); syncRandomVisits(sent.fireAt + 1); assert.ok(visitUses().some(item => item.id === sent.id));
});

const PHOTO = (text: string) => `[照片:不使用參考圖:${text}]`;
/** 生圖那邊的假服務：每要一張就記一筆 */
const pictures: string[] = [];
const canDraw = (on: boolean) => { pictures.length = 0; saveImageGenerationSettings({ ...loadImageGenerationSettings(), enabled: on, provider: "openai", requestMode: "direct", openaiPresets: [{ id: "p", name: "圖", baseUrl: "http://img.test/v1", apiKey: "k", model: "m" }], activeOpenAiPresetId: "p" } as never); };
const drawn = (url: unknown, body: unknown) => { if (!String(url).includes("img.test")) return null; pictures.push(String(body)); return Response.json({ data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" }] }); };
const his = (sid: string) => loadChatMessages(sid).slice(2).filter(item => item.role === "assistant");
const isPhoto = (item: { mediaType?: string; mediaData?: { imageGenerationStatus?: string } }) => Boolean(item.mediaData?.imageGenerationStatus);
const MANY = `樓下的貓又來了\n\n${PHOTO("窗台上的貓")}\n\n[語音條:聽得到嗎]\n\n${PHOTO("貓走了")}\n\n[我向你發起了語音通話]`;

test("本機：照片留下、只留第一張、只生圖一次；語音和來電照舊不帶，也不接追問", async () => {
    canDraw(true);
    const now = Date.now(), { id, sid } = room({}, now - 10 * HOUR), hour = new Date(now + HOUR), rang: unknown[] = [];
    kvSet(RANDOM_VISITS_KEY, JSON.stringify({ people: { [id]: { on: true, from: "00:00", to: "23:59", cap: 1 } }, days: { [id]: [...(zoneDay(now) === zoneDay(+hour) ? [] : [{ day: zoneDay(now), visits: [] }]), { day: zoneDay(+hour), visits: [{ id: `timed_wake_${sid}_y`, at: +hour }] }] } }));
    syncRandomVisits(now); setModel(() => MANY);
    const real = globalThis.fetch; globalThis.fetch = (async (url: string, init: { body: string }) => drawn(url, init?.body) ?? real(url, init as never)) as never;
    const note = (e: Event) => rang.push(e); window.addEventListener("ai-call-trigger", note);
    startFollowUpService();
    try {
        mock.timers.enable({ apis: ["Date"], now: +hour + 1000 });
        for (let i = 0; i < 100 && !his(sid).some(item => item.mediaData?.imageGenerationStatus === "generated"); i += 1) await new Promise(done => setTimeout(done, 200));
    } finally { stopFollowUpService(); mock.timers.reset(); globalThis.fetch = real; window.removeEventListener("ai-call-trigger", note); }
    const photos = his(sid).filter(isPhoto);
    assert.equal(calls.length, 1); assert.equal(rang.length, 0);
    assert.deepEqual(photos.map(item => [item.mediaData?.label, item.mediaData?.imageGenerationStatus]), [["窗台上的貓", "generated"]]);
    assert.equal(pictures.length, 1); assert.ok(pictures[0].includes("窗台上的貓"));
    assert.ok(his(sid).every(item => item.mediaType !== "audio" && !item.rawResponseText?.includes("貓走了")));
    assert.equal(loadFollowUpSchedule(sid), null);
});

test("雲端拉回：一樣留一張、一樣生圖；不能生圖時留著那張和原因，可以重試；群聊後那種照舊不留", async () => {
    const real = globalThis.fetch, url = "https://abcd.supabase.co";
    (globalThis as { location?: unknown }).location ??= { origin: "http://local.test" };
    saveCloudBackupConfig({ ...DEFAULT_CLOUD_BACKUP_CONFIG, url, key: "test-key" });
    kvSet("personal_push_cloud_state_v1", JSON.stringify({ enabled: true, url, projectRef: "abcd", schemaVersion: 99 }));
    kvSet("push_account_subscribed_v1", JSON.stringify({ subscribed: true, checkedAt: Date.now() }));
    const pull = async (sid: string, rowId: string) => {
        let left = [{ id: rowId, session_id: sid, trigger_key: `timedwake:${rowId}`, raw_text: MANY, meta: { sessionId: sid, appTags: ["chat", "text", "random_visit"] }, created_at: new Date().toISOString() }];
        globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
            const picture = drawn(input, init?.body); if (picture) return picture;
            const ids = init?.body ? JSON.parse(String(init.body)).ids : null;
            if (ids) left = left.filter(item => !ids.includes(item.id));
            return Response.json({ ok: true, entries: ids ? [] : left });
        }) as typeof fetch;
        try { await consumeServerOutbox({ force: true, rearmIdle: false }); } finally { globalThis.fetch = real; }
        return his(sid).filter(isPhoto);
    };
    canDraw(true);
    const a = room({}, Date.now() - 10 * HOUR), [photo, ...more] = await pull(a.sid, "r1");
    assert.deepEqual([photo.mediaData?.label, photo.mediaData?.imageGenerationStatus, more.length, pictures.length], ["窗台上的貓", "generated", 0, 1]);
    assert.ok(his(a.sid).every(item => item.mediaType !== "audio")); assert.equal(loadFollowUpSchedule(a.sid), null);
    canDraw(false);
    const b = room({}, Date.now() - 10 * HOUR), [failed] = await pull(b.sid, "r2");
    assert.deepEqual([failed.mediaType, failed.mediaData?.imageGenerationStatus, pictures.length], ["image", "failed", 0]); assert.match(failed.mediaData?.imageGenerationError ?? "", /自動生圖還沒打開/);
    kvSet("personal_push_cloud_state_v1", ""); saveCloudBackupConfig({ ...DEFAULT_CLOUD_BACKUP_CONFIG });
    assert.deepEqual(limitParts([{ content: "嗯" }, { content: "", mediaType: "image" }] as never, "words").length, 1);
});

test("存到一半被關掉再接回來：照樣最多一張，不會冒出語音或來電", async () => {
    canDraw(false);
    const x = room({}, Date.now() - 10 * HOUR), at = Date.now() - 500, key = `chat:${x.sid}#`;
    for (const saved of [false, true]) {
        const id = saved ? "b10" : "b9"; // 第二輪：第一句已經存進去了
        if (saved) pushChatMessage({ sessionId: x.sid, role: "assistant", content: "樓下的貓又來了", responseBatchId: id, proactiveId: "p", createdAt: new Date(at).toISOString() });
        localStorage.setItem(`float_generation_journal_v1:${key}${id}`, JSON.stringify({ key: `${key}${id}`, kind: "chat", ownerId: x.sid, startedAt: at, receivedAt: at, background: true, text: MANY, batch: { id, proactiveId: "p", only: "photo" } }));
        await recoverInterruptedGenerations();
        assert.deepEqual(his(x.sid).filter(item => item.responseBatchId === id).map(item => item.mediaType === "image" ? item.mediaData?.label : item.content), ["樓下的貓又來了", "窗台上的貓"]);
    }
});

test("提示詞：能生圖時說可以傳、最多一張；不能時禁止傳也禁止說傳了；收不到的都講明", () => {
    const { id, sid } = room(), text = () => buildRandomVisitPrompt({ characterId: id, sessionId: sid });
    canDraw(true); assert.match(text(), /真的有東西想給對方看.*最多一張/); assert.doesNotMatch(text(), /禁止傳照片/);
    canDraw(false); assert.match(text(), /禁止傳照片，也禁止說自己傳了照片、拍給對方看了/); assert.doesNotMatch(text(), /最多一張/);
    for (const on of [true, false]) { canDraw(on); assert.match(text(), /禁止語音條、打電話/); assert.doesNotMatch(text(), /\[照片|例如/); }
    assert.match(AFTERTALK_RULES.join("\n"), /禁止傳照片、語音條、打電話.*也禁止說自己傳了/);
    // 通話中傳不了的也講明
    assert.match(reword("- **嚴禁**輸出紅包、轉賬、表情包、定位、富媒體動作（通話中用不了）"), /（通話中用不了）；照片、語音條也一樣，禁止說自己傳了/);
});

test("到點真的送：只有 1 個請求、不給工具、不接追問，也不重送", async () => {
    const now = Date.now(), { id, sid } = room({}, now - 10 * HOUR), hour = new Date(now + HOUR);
    kvSet(RANDOM_VISITS_KEY, JSON.stringify({ people: { [id]: { on: true, from: "00:00", to: "23:59", cap: 1 } }, days: { [id]: [...(zoneDay(now) === zoneDay(+hour) ? [] : [{ day: zoneDay(now), visits: [] }]), { day: zoneDay(+hour), visits: [{ id: `timed_wake_${sid}_x`, at: +hour }] }] } }));
    syncRandomVisits(now); assert.equal(wakes(id)[0].fireAt, +hour); setModel(() => "樓下的貓又來了\n\n我蹲著看了半天");
    const bodies: string[] = [], real = globalThis.fetch; globalThis.fetch = ((url: string, init: { body: string }) => { bodies.push(init.body); return real(url, init as never); }) as never;
    startFollowUpService();
    try {
        mock.timers.enable({ apis: ["Date"], now: +hour + 1000 });
        for (let i = 0; i < 60 && !loadChatMessages(sid).some(item => item.content === "樓下的貓又來了"); i += 1) await new Promise(done => setTimeout(done, 200));
        await new Promise(done => setTimeout(done, 3500));
    } finally { stopFollowUpService(); mock.timers.reset(); globalThis.fetch = real; }
    assert.equal(calls.length, 1); assert.ok(loadChatMessages(sid).find(item => item.content === "樓下的貓又來了")?.proactiveId); assert.equal(visitUses().length, 1);
    assert.equal(bodies.length, 1); assert.ok(bodies[0].includes("random_visit_instruction") && !bodies[0].includes("\"tools\""));
});

test("提示詞：由頭在自己這邊、沿用原有規則、沒有例句；她還沒被回的先回", () => {
    const { id, sid } = room(), text = () => buildRandomVisitPrompt({ characterId: id, sessionId: sid });
    assert.ok(text().includes(RANDOM_VISIT_REASON) && text().includes(reword(PROACTIVE_OPEN_RULE).replaceAll("{{user}}", "對方"))); assert.ok(text().includes(PROACTIVE_LIMITS.split("。")[1].replaceAll("{{user}}", "對方").slice(0, 8)));
    assert.doesNotMatch(text(), /\{\{|例如/); assert.doesNotMatch(RANDOM_VISIT_REASON, /禁止|不要/); assert.doesNotMatch(text(), /還沒回，先接著回/);
    say(sid, "user", MORNING); assert.match(text(), /還沒回，先接著回/); assert.deepEqual(scenesForTags(["chat", "text", "random_visit"])[0], "proactive"); assert.ok(canVisit(id));
});

test("設定頁那一列：關著、開著、今天可能會來；不算進冷場和定時；有備份", () => {
    const { id } = room(), row = (name = "random") => listAutoApiFeatures().find(item => item.id === name)!;
    assert.deepEqual([row().on, row().status, row().cost, row().note!(id)], [false, "關", "目前不會用", ""]); const before = row("reminder").status;
    row().setPerson!(id, 1); assert.equal(row().on, true); assert.match(row().cost, /來一次 1 次 API，一天最多 1 次；他傳照片時多 1 次生圖/); assert.equal(row("reminder").status, before);
    assert.equal(visitHint(id, MORNING), "今天可能會來"); assert.doesNotMatch(visitHint(id, MORNING), /\d/); assert.ok(herTimeZone());
    const alone = newChar(); setRandomVisit(alone.id, { on: true }); assert.ok(typeof visitHint(alone.id) === "string");
    assert.ok(JSON.stringify(DATA_MODULES.find(item => item.id === "chat")).includes(RANDOM_VISITS_KEY));
});
