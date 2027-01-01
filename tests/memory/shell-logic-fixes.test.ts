// 雲端收件匣（輪次、跳過找不到對話的、補拉、重開、兩個分頁）和照片入鏡判斷
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { resolvePhotoCast } from "../../lib/image-photo-cast";

function load(path: string, imports: Record<string, unknown>, globals: Record<string, unknown>) {
    const js = ts.transpileModule(readFileSync(path, "utf8"), { fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const out: Record<string, unknown> = {};
    Function("exports", "require", ...Object.keys(globals), js)(out, (id: string) => imports[id] ?? {}, ...Object.values(globals));
    return out;
}

type Row = { id: string; session_id: string; trigger_key: string; raw_text: string; meta: Record<string, unknown>; created_at: string };
type Message = { id?: string; role: string; content: string; createdAt: string; followUpIndex?: number; responseBatchId?: string };

const row = (id: string, session = "A", meta: Record<string, unknown> = {}, key = `timedwake:${id}`, at = "2024-03-02T00:00:00Z"): Row =>
    ({ id, session_id: session, trigger_key: key, raw_text: id, meta, created_at: at });
const lost = (count: number) => Array.from({ length: count }, (_, index) => row(`lost${index}`, "gone"));

function world(rows: Row[], options: { messages?: Message[]; noAck?: boolean; noRest?: boolean; pause?: Promise<void>; locks?: unknown; acked?: string[]; setTimeout?: unknown } = {}) {
    const messages = options.messages ?? [];
    const parsed: string[] = [];
    const acked = options.acked ?? [];
    const reads: string[] = [];
    const pending = () => rows.filter(item => !acked.includes(item.id));
    const api = load("lib/push-outbox-client.ts", {
        "./durable-table": { waitForWrites: async () => 0 },
        "./personal-push-cloud": {
            isPersonalPushCloudActive: () => true,
            readPersonalPushTable: async (path: string) => {
                if (options.noRest) return null;
                const offset = Number(new URLSearchParams(path.split("?")[1]).get("offset"));
                reads.push(`offset ${offset}`);
                return pending().slice(offset, offset + 20);
            },
            personalPushFetch: async (_: string, init?: { body: string }) => {
                if (init) {
                    if (options.noAck) return { ok: false };
                    acked.push(...JSON.parse(init.body).ids);
                    return { ok: true };
                }
                reads.push("first");
                const entries = pending().slice(0, 20);
                if (options.pause && reads.length === 1) await options.pause;
                return Response.json({ ok: true, entries });
            },
        },
        "./proactive-log": { noteProactive() {}, proactiveKind: () => "reply" }, "./character-storage": { loadCharacters: () => [] },
        "./push-client": { hasAccountPushSubscription: async () => true },
        "./reality-bridge/storage": { loadScreenChatSettings: () => ({}) },
        "./chat-storage": { loadChatSessions: () => [{ id: "A" }], loadChatMessages: () => messages.slice() },
        "./llm-provider-adapter": { stripHallucinatedTimestamps: (text: string) => text },
        "./follow-up-service": {
            parseAndSaveResponse: async (text: string, _s: string, _c: number, followUpIndex: number | undefined, _m: unknown, extra: { responseBatchId?: string }) => {
                parsed.push(text);
                messages.push({ role: "assistant", content: text, createdAt: new Date().toISOString(), followUpIndex, responseBatchId: extra.responseBatchId });
                return { hasVisible: false, newCount: 1 };
            },
        },
        "./reality-bridge/engine": { applyServerBridgeEntry: async () => ({ sessionId: "A" }) },
        "./chat-memory-settle": { settleSessionMemory() {} },
        "./timed-wake-storage": { removeTimedWakeSchedule() {}, loadTimedWakeSchedules: () => [] }, "./said-wake-store": { markSaidWakeDone() {} }, "./timed-wake-failed": { noteTimedWakeDelivered() {} },
    }, {
        window: {},
        console: { warn() {} },
        setTimeout: options.setTimeout ?? setTimeout,
        navigator: { locks: options.locks },
    }) as { consumeServerOutbox: (o: { force: boolean }) => Promise<void> };
    return { parsed, acked, reads, messages, consume: () => api.consumeServerOutbox({ force: true }) };
}

const at = (day: number, minute = 0) => `2024-03-0${day}T01:0${minute}:00Z`;
const history: Message[] = [
    { id: "u1", role: "user", content: "早", createdAt: at(1) },
    { id: "a1", role: "assistant", content: "舊追問", createdAt: at(1, 1), followUpIndex: 1 },
    { id: "u2", role: "user", content: "下一件事", createdAt: at(2) },
    { id: "a2", role: "assistant", content: "好的", createdAt: at(2, 1) },
];
const followUp = (id: string, round?: string) => row(id, "A", { followUpIndex: 1, ...(round ? { roundUserMessageId: round } : {}) }, "followup:A:1", at(3));

test("追問：上一輪的第 1 次不能吃掉這一輪的第 1 次；舊資料沒記輪次也一樣", async () => {
    for (const round of ["u2", undefined]) {
        const t = world([followUp("新追問", round)], { messages: history.slice() });
        await t.consume();
        assert.deepEqual([t.parsed, t.acked], [["新追問"], ["新追問"]]);
    }
});

test("追問：同一輪已經寫過、或同一趟重送，只算一次", async () => {
    const written = world([followUp("重送", "u1")], { messages: history.slice() });
    await written.consume();
    assert.deepEqual([written.parsed, written.acked], [[], ["重送"]]);
    const twice = world([followUp("一", "u2"), followUp("二", "u2")], { messages: history.slice() });
    await twice.consume();
    assert.deepEqual([twice.parsed, twice.acked], [["一"], ["一", "二"]]);
});

test("前面卡著找不到對話的：往後讀、照順序收，卡住的不標成已收到", async () => {
    const t = world([...lost(45), row("甲"), row("乙")]);
    await t.consume();
    assert.deepEqual(t.parsed, ["甲", "乙"]);
    assert.deepEqual(t.acked, ["甲", "乙"]);
    assert.deepEqual(t.reads, ["first", "offset 20", "offset 40"]);
});

test("一頁裡混著找不到對話的：收掉的和跳過的不會算錯位置", async () => {
    const good = Array.from({ length: 25 }, (_, index) => row(`好${index}`));
    const t = world([...lost(10), ...good]);
    await t.consume();
    assert.deepEqual(t.parsed, good.map(item => item.id));
});

test("請求次數有上限；資料庫讀不到就停，不空轉", async () => {
    const many = world(lost(400));
    await many.consume();
    assert.equal(many.reads.length, 10);
    assert.deepEqual(many.acked, []);
    const blocked = world([...lost(20), row("後面")], { noRest: true });
    await blocked.consume();
    assert.equal(blocked.reads.length, 2);
    assert.deepEqual(blocked.acked, []);
});

test("拉取途中又有通知：結束後補拉一次", async () => {
    let finish!: () => void;
    const rows: Row[] = [];
    const t = world(rows, { pause: new Promise<void>(resolve => { finish = resolve; }) });
    const first = t.consume();
    await new Promise(resolve => setImmediate(resolve));
    rows.push(row("到了"));
    const second = t.consume();
    const third = t.consume();
    finish();
    await Promise.all([first, second, third]);
    assert.deepEqual(t.parsed, ["到了"]);
    assert.equal(t.reads.length, 2);
});

test("寫進聊天但沒跟雲端說到就關掉：重開後不重寫", async () => {
    const rows = [row("醒來")];
    const messages: Message[] = [];
    await world(rows, { messages, noAck: true }).consume();
    const reopened = world(rows, { messages });
    await reopened.consume();
    assert.deepEqual([reopened.parsed, reopened.acked], [[], ["醒來"]]);
    assert.equal(messages.length, 1);
});

test("兩個分頁同時收：輪流收，同一則只寫一次", async () => {
    let turn = Promise.resolve();
    const locks = { request: (_: string, __: unknown, run: () => Promise<void>) => turn = turn.then(run) };
    const rows = [row("你好")], acked: string[] = [];
    const a = world(rows, { locks, acked });
    const b = world(rows, { locks, acked });
    await Promise.all([a.consume(), b.consume()]);
    assert.deepEqual([...a.parsed, ...b.parsed], ["你好"]);
});

test("另一個分頁被凍住不放手：等一下就照樣收，訊息不會卡著", async () => {
    const locks = {
        request: (_: string, { signal }: { signal: AbortSignal }) =>
            new Promise((_done, fail) => signal.addEventListener("abort", () => fail(new Error("abort")))),
    };
    const t = world([row("你好")], { locks, setTimeout: (run: () => void) => setTimeout(run, 1) });
    await t.consume();
    assert.deepEqual(t.parsed, ["你好"]);
});

const people = [{ id: "a", name: "周遠" }, { id: "b", name: "林澄" }];
const cast = (description: string) => {
    const result = resolvePhotoCast({ description, people, senderId: "a", userId: "u" });
    return result.kind === "unnamed" ? "unnamed" : result.subjects.join(",") || "none";
};

test("否定、共同否定、只有某人、自拍棒", () => {
    for (const [description, expected] of [
        ["我沒有自拍，只有風景", "none"],
        ["林澄沒有自拍，畫面裡沒有人", "none"],
        ["你站在窗前，只有你一個人", "u"],
        ["林澄拿著自拍棒，沒有自拍", "b"],
        ["我拍到林澄，不是合照", "b"],
        ["周遠和林澄都沒入鏡，鏡頭裡只有花", "none"],
        ["周遠沒有入鏡，林澄也沒有入鏡", "none"],
        ["鏡頭裡只有你，周遠不入鏡", "u"],
        ["我正在看林澄的自拍照，只有我入鏡", "a"],
        ["畫面裡只有林澄一個人，安靜地看書", "b"],
    ]) assert.equal(cast(description), expected, description);
});

test("一般的自拍、合照、同框、單人照判斷不變", () => {
    for (const [description, expected] of [
        ["自拍，手臂距離", "a"],
        ["忍不住自拍一張", "a"],
        ["要不自拍一張", "a"],
        ["林澄自拍", "b"],
        ["周遠和林澄合照", "a,b"],
        ["和林澄的合影，海邊", "a,b"],
        ["周遠和林澄同框，並肩", "a,b"],
        ["林澄坐在窗邊看書", "b"],
        ["鏡頭裡只有林澄的背影", "b"],
        ["只有周遠陪著林澄散步", "a,b"],
    ]) assert.equal(cast(description), expected, description);
});

test("現實橋由雲端代回的那則：沒回報到就關掉，重開再拉只有一則", async () => {
    const rows = [row("回你了", "A", { kind: "bridge", reply: { sessionId: "A" } })], messages: Message[] = [];
    await world(rows, { messages, noAck: true }).consume();
    await world(rows, { messages }).consume();
    assert.deepEqual(messages.map(m => m.content), ["回你了"]);
});
