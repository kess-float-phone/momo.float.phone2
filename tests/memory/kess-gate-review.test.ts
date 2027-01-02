// 簽章前核對 Codex 審查紀錄：照 Orca 1.4.329 真正的資料表，而且紀錄還留在 WAL、沒寫回主檔。
// 只測唯讀核對這一步，不啟動服務、不連網路。
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
// @ts-expect-error 主機服務是純 mjs
import { verifyCodexReview } from "../../scripts/ops/kess-gate/orca-review.mjs";

type Result = { ok: boolean; error?: string; meta?: Record<string, unknown> };

const SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", OTHER_SHA = "b".repeat(40), PR = 527;

// 從 Orca 1.4.329 的 sqlite_master 抄來，只拿掉註解和索引
const SCHEMA = `
CREATE TABLE worker_dispatches (
  dispatch_id TEXT PRIMARY KEY, runtime_epoch TEXT,
  state TEXT NOT NULL DEFAULT 'starting' CHECK(state IN ('starting', 'ready', 'start_unknown', 'failed', 'succeeded', 'stopping', 'stop_unknown', 'stopped', 'abandoned')),
  stage TEXT NOT NULL DEFAULT 'accepted', worktree_id TEXT, agent_terminal_handle TEXT,
  setup_state TEXT NOT NULL DEFAULT 'not_applicable', effects TEXT NOT NULL DEFAULT '[]', residual_resources TEXT NOT NULL DEFAULT '[]',
  start_options TEXT NOT NULL DEFAULT '{}', last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE dispatch_contexts (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL DEFAULT 'run_legacy_local', task_id TEXT NOT NULL, contract_version INTEGER NOT NULL DEFAULT 1,
  launch_token_hash TEXT, assignee_handle TEXT, assignee_pane_key TEXT, assignee_orca_session_id TEXT, capability_hash TEXT,
  process_incarnation TEXT, capability_revoked_at TEXT, retry_of_dispatch_id TEXT, creator_dispatch_id TEXT, creator_handle TEXT,
  creator_pane_key TEXT, creator_orca_session_id TEXT, creator_turn_source TEXT, creator_answer_delivery_id TEXT, origin_ref TEXT, host_scope TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'dispatched', 'completed', 'failed', 'circuit_broken')),
  failure_count INTEGER NOT NULL DEFAULT 0, last_failure TEXT, termination_reason TEXT, depth INTEGER NOT NULL DEFAULT 1,
  consumer_generation INTEGER NOT NULL DEFAULT 0, dispatched_at TEXT, completed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_heartbeat_at TEXT, progress_note TEXT, progress_updated_at TEXT, follow_up_of_dispatch_id TEXT, follow_up_mail_at TEXT,
  brief_fetched_at TEXT, brief_context TEXT, for_message_id TEXT, chat_lineage INTEGER, acts_for TEXT, starter_person TEXT, handoff_message_id TEXT);
CREATE TABLE messages (
  id TEXT NOT NULL, run_id TEXT NOT NULL DEFAULT 'run_legacy_local',
  delivery_contract TEXT NOT NULL DEFAULT 'current_delivery' CHECK(delivery_contract IN ('legacy_direct', 'current_delivery', 'audit_only')),
  from_handle TEXT NOT NULL, to_handle TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'status' CHECK(type IN ('status', 'dispatch', 'worker_done', 'merge_ready', 'escalation', 'handoff', 'decision_gate', 'question', 'heartbeat')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('normal', 'high', 'urgent')), thread_id TEXT, payload TEXT,
  read INTEGER NOT NULL DEFAULT 0, sequence INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  delivered_at TEXT, sender_pane_key TEXT, pointer_enter_pending INTEGER NOT NULL DEFAULT 0, pointer_pty_id TEXT, pointer_process_incarnation TEXT,
  answer_sender_snapshot TEXT, reply_to TEXT, whole_offer_operation_id TEXT, redirected_dispatch_id TEXT, taken_for_dispatch_id TEXT);`;

const report = (head = "通過", pr: number | string = PR, sha = SHA) => `覆核結論：${head}\n覆核目標：PR #${pr}\n覆核提交：${sha}\n\n已逐檔核對差異。`;
type Review = { id?: string; agent?: string; state?: string; status?: string; body?: string; outcome?: string; startOptions?: object; run?: string; assignee?: string | null };
type From = { run?: string; from?: string };

/** 開著寫入連線的 Orca 資料庫：資料表已寫回主檔，之後寫的都只在 WAL */
function orca(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orca-db-test-"));
  const source = path.join(root, "orca"), temp = path.join(root, "tmp"), dbPath = path.join(source, "orchestration.db");
  fs.mkdirSync(source); fs.mkdirSync(temp);
  const db = new DatabaseSync(dbPath);
  let open = true;
  const close = () => { if (open) db.close(); open = false; };
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; ${SCHEMA} PRAGMA wal_checkpoint(TRUNCATE);`);
  t.after(() => { close(); fs.rmSync(root, { recursive: true, force: true }); });
  t.mock.method(os, "tmpdir", () => temp);
  const made = t.mock.method(fs, "mkdtempSync");

  const done = (dispatchId: string, taskId: string, body: string, outcome = "succeeded", { run = "run_a", from = "worker_a" }: From = {}) => {
    const id = `msg_${crypto.randomUUID()}`;
    db.prepare("INSERT INTO messages (id, run_id, from_handle, to_handle, subject, body, type, payload) VALUES (?, ?, ?, 'coordinator', '審查完成', ?, 'worker_done', ?)")
      .run(id, run, from, body, JSON.stringify({ taskId, dispatchId, outcome, workerSettings: { configured: { model: "gpt-6.3-astra", effort: "high" } } }));
    return id;
  };
  const review = ({ id = "ctx_review", agent = "codex", state = "succeeded", status = "completed", body = report(), outcome, startOptions, run = "run_a", assignee = "worker_a" }: Review = {}) => {
    const launch = { agent, model: "gpt-6.3-astra", effort: "high" };
    db.prepare("INSERT INTO worker_dispatches (dispatch_id, state, stage, start_options) VALUES (?, ?, 'settled', ?)")
      .run(id, state, JSON.stringify(startOptions ?? { agent, launch: { requested: launch, effective: launch }, runtime: { source: "provider", model: "gpt-6.3-astra", effort: "high" } }));
    db.prepare("INSERT INTO dispatch_contexts (id, run_id, assignee_handle, task_id, status) VALUES (?, ?, ?, ?, ?)").run(id, run, assignee, `task_${id}`, status);
    return done(id, `task_${id}`, body, outcome);
  };
  const verify = (verdict = "pass", id = "ctx_review", orcaDbPath = dbPath): Result => {
    const before = made.mock.callCount(), result = verifyCodexReview({ orcaDbPath, requiredReviewAgent: "codex" }, id, PR, SHA, verdict);
    assert.equal(made.mock.callCount(), before + 1, "要在暫存快照上讀");
    assert.deepEqual(fs.readdirSync(temp), [], "暫存快照要清掉");
    return result;
  };
  /** 主檔是通過、WAL 裡後來改成要改；把 WAL 弄壞後拿這份複本去核對，讀到舊的通過就是漏 */
  const damageable = () => {
    review(); db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); done("ctx_review", "task_ctx_review", report("要改"));
    return (damage: (wal: string) => void) => {
      const copy = path.join(fs.mkdtempSync(path.join(root, "copy-")), "orchestration.db");
      fs.copyFileSync(dbPath, copy); fs.copyFileSync(`${dbPath}-wal`, `${copy}-wal`);
      damage(`${copy}-wal`);
      return copy;
    };
  };
  return { db, close, dbPath, root, source, review, done, verify, damageable };
}

const refused = (result: Result, why: RegExp) => { assert.equal(result.ok, false); assert.match(result.error ?? "", why); };
const contents = (dir: string) => fs.readdirSync(dir).sort().map(name => {
  const file = path.join(dir, name), { mtimeMs, mode, size } = fs.statSync(file);
  return { name, mtimeMs, mode, size, hash: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") };
});

test("通過：紀錄只在 WAL 也讀得到，帶回代理、模型、推理強度和報告編號", t => {
  const { dbPath, root, review, verify } = orca(t), reportId = review();
  const alone = path.join(root, "main-only.db");
  fs.copyFileSync(dbPath, alone);
  const main = new DatabaseSync(alone, { readOnly: true });
  assert.equal(main.prepare("SELECT count(*) AS n FROM messages").get()?.n, 0, "主檔裡不該有，這題才有考到 WAL");
  main.close();
  assert.deepEqual(verify(), { ok: true, meta: { dispatchId: "ctx_review", agent: "codex", model: "gpt-6.3-astra", effort: "high", state: "succeeded", stage: "settled", reportId } });
});

test("通過：Orca 關掉後沒有 WAL，直接讀主檔", t => {
  const { close, dbPath, review, verify } = orca(t);
  review(); close();
  assert.equal(fs.existsSync(`${dbPath}-wal`), false);
  assert.equal(verify().ok, true);
});

test("退回：要改的紀錄只能簽退回，不能拿來簽通過；通過的也不能簽退回", t => {
  const { review, verify } = orca(t);
  review({ body: report("要改") }); review({ id: "ctx_pass" });
  assert.equal(verify("request_changes").ok, true);
  refused(verify("pass"), /line 1 must be exactly/);
  refused(verify("request_changes", "ctx_pass"), /line 1 must be exactly/);
});

test("PR 不符或寫了兩個 PR，擋", t => {
  const { review, verify } = orca(t);
  review({ body: report("通過", 999) });
  review({ id: "ctx_two", body: `${report()}\n覆核目標：PR #999` });
  review({ id: "ctx_loose", body: `覆核結論：通過\n看過 PR #${PR} 和 PR #999，提交 ${SHA}` });
  refused(verify(), /line 2 must be exactly '覆核目標：PR #527'/);
  refused(verify("pass", "ctx_two"), /must not contain/);
  refused(verify("pass", "ctx_loose"), /line 2/);
});

test("提交不符或寫了兩個提交，擋", t => {
  const { review, verify } = orca(t);
  review({ body: report("通過", PR, OTHER_SHA) });
  review({ id: "ctx_two", body: `${report()}\n覆核提交：${OTHER_SHA}` });
  review({ id: "ctx_loose", body: `覆核結論：通過\n看過 PR #${PR}，提交 ${SHA} 和 ${OTHER_SHA}` });
  refused(verify(), new RegExp(`line 3 must be exactly '覆核提交：${SHA}'`));
  refused(verify("pass", "ctx_two"), /must not contain/);
  refused(verify("pass", "ctx_loose"), /line 2/);
});

test("前三個非空行要照順序一字不差：缺行、換順序、附條件、夾別的字都擋；空行和提交大寫可以", t => {
  const { review, verify } = orca(t), [head, target, commit] = report().split("\n");
  const bad = {
    loose: [head, `看過 PR #${PR}，提交 ${SHA}，沒有問題。`], missing_target: [head, commit], missing_commit: [head, target], missing_head: [target, commit], swapped: [head, commit, target], late: ["先說明一下", head, target, commit],
    condition: [`${head}，但條件是先補測試`, target, commit], condition_space: [`${head} （附條件）`, target, commit], short: ["結論：通過", target, commit],
    pr_extra: [head, `${target}（第二輪）`, commit], sha_extra: [head, target, `${commit} 之後`], sha_short: [head, target, commit.slice(0, -1)], empty: [],
  };
  for (const [id, lines] of Object.entries(bad)) { review({ id: `ctx_${id}`, body: lines.join("\n") }); refused(verify("pass", `ctx_${id}`), /must be exactly/); }
  review({ body: ["", head, "", target, `覆核提交：${SHA.toUpperCase()}`, "", "無需修改。"].join("\r\n") });
  assert.equal(verify().ok, true);
});

test("三行之後任何位置再出現標頭字樣，擋：原樣重複、加符號、括號、縮排、夾在句子裡都一樣", t => {
  const { review, verify } = orca(t), [head, target, commit] = report().split("\n");
  const lines = [head, target, commit, "覆核結論：要改", "❌ 覆核結論：要改", "（覆核結論：要改）", "　　覆核結論：要改", "**覆核結論**：要改", "覆\u200b核 結論：要改", "上一輪的「覆核結論：要改」都修好了", "另見覆核目標 PR #999", `- 覆核提交 ${OTHER_SHA}`];
  lines.forEach((line, i) => { review({ id: `ctx_${i}`, body: `${report()}\n${line}` }); refused(verify("pass", `ctx_${i}`), /must not contain/); });
  review({ id: "ctx_reject", body: `${report("要改")}\n覆核結論：通過` });
  refused(verify("request_changes", "ctx_reject"), /must not contain/);
});

test("簽通過時，後文任何位置寫結論是要改、不通過、退回，擋；簽退回不受影響", t => {
  const { review, verify } = orca(t);
  const lines = ["結論：不通過", "❌ 結論：要改", "（最終結論：退回）", "**最終結論**: 要改", "結論是不通過", "結論 REQUEST_CHANGES", "我的結論： FAIL", "結論：\n要改"];
  lines.forEach((line, i) => { review({ id: `ctx_${i}`, body: `${report()}\n${line}` }); refused(verify("pass", `ctx_${i}`), /conflicting/); });
  review({ id: "ctx_reject", body: `${report("要改")}\n結論：要改三處` });
  assert.equal(verify("request_changes", "ctx_reject").ok, true);
  review({ body: `${report()}\n上一輪退回的四項都修好了，沒有要改的地方，測試結論一致。` });
  assert.equal(verify().ok, true, "一般敘述照常通過");
});

test("兩個代理欄位都要是字串 codex：別的代理、矛盾、缺一個、拿陣列或物件冒充都擋", t => {
  const { review, verify } = orca(t), pair = (agent: unknown, effective: unknown) => ({ agent, launch: { effective: { agent: effective } } });
  review({ agent: "claude" });
  refused(verify(), /required 'codex'/);
  const bad = { mixed: pair("codex", "claude"), other: pair("claude", "codex"), no_effective: { agent: "codex" }, null_effective: pair("codex", null), no_agent: pair(undefined, "codex"), array: pair(["codex"], ["codex"]), array_effective: pair("codex", ["codex"]), object: pair("codex", { agent: "codex" }), blank: {} };
  for (const [id, startOptions] of Object.entries(bad)) { review({ id: `ctx_${id}`, startOptions }); refused(verify("pass", `ctx_${id}`), /required 'codex'/); }
});

test("報告要是同一個 run、由受派的那一個送出：別人送的同編號訊息不算", t => {
  const { db, review, done, verify } = orca(t), forged = { ctx_run: { run: "run_b" }, ctx_from: { from: "worker_b" } };
  for (const [id, from] of Object.entries(forged)) {
    review({ id, body: report("要改") });
    done(id, `task_${id}`, report(), "succeeded", from);
    refused(verify("pass", id), /line 1 must be exactly/);
    assert.equal(verify("request_changes", id).ok, true, "真的那一份還是認得");
  }
  db.exec("DELETE FROM messages WHERE run_id = 'run_a' AND from_handle = 'worker_a'");
  for (const id of Object.keys(forged)) refused(verify("pass", id), /worker_done/);
  review({ id: "ctx_nobody", assignee: null }); review({ id: "ctx_norun", run: "" });
  refused(verify("pass", "ctx_nobody"), /no run or assignee/);
  refused(verify("pass", "ctx_norun"), /no run or assignee/);
});

test("模型和推理強度寫實際跑的，沒有回報的寫 unknown，不拿要求的來充數", t => {
  const { review, verify } = orca(t), none = { agent: "codex", model: null, effort: null };
  review({ startOptions: { agent: "codex", launch: { requested: { ...none, effort: "high" }, effective: none }, runtime: { source: "provider", model: "gpt-6.3-astra" } } });
  const { meta } = verify();
  assert.deepEqual([meta?.model, meta?.effort], ["gpt-6.3-astra", "unknown"]);
});

test("派工沒有成功結束，擋", t => {
  const { review, verify } = orca(t);
  review({ state: "stopped" });
  review({ id: "ctx_open", status: "dispatched" });
  review({ id: "ctx_failed", outcome: "failed" });
  refused(verify(), /must be 'succeeded'/);
  refused(verify("pass", "ctx_open"), /must be 'succeeded'/);
  refused(verify("pass", "ctx_failed"), /worker_done/);
  refused(verify("pass", "ctx_missing"), /Unknown dispatchId/);
});

test("報告要同時對上派工和任務，同一個派工以最後一份為準", t => {
  const { db, review, done, verify } = orca(t);
  review(); db.exec("DELETE FROM messages");
  done("ctx_review", "task_other", report());
  db.exec("INSERT INTO messages (id, from_handle, to_handle, subject, type, payload) VALUES ('msg_broken', 'a', 'b', 'x', 'worker_done', '{壞掉')");
  refused(verify(), /worker_done/);
  done("ctx_review", "task_ctx_review", report());
  assert.equal(verify().ok, true);
  done("ctx_review", "task_ctx_review", report("要改"));
  refused(verify(), /line 1 must be exactly/);
});

test("WAL 存在卻讀不到，擋，不拿主檔的舊資料充數，也不把路徑說出去", t => {
  const { close, dbPath, source, review, verify } = orca(t);
  review(); close();
  assert.equal(verify().ok, true, "主檔本身是通過的");
  fs.mkdirSync(`${dbPath}-wal`); // 各系統都讀不到；用權限擋在 Windows 和 root 底下不成立
  const result = verify();
  refused(result, /not readable/);
  assert.equal(result.error?.includes(source), false);
});

test("複製到一半 Orca 換了一份 WAL：重新複製，讀到最新的", t => {
  const { db, dbPath, review, done, verify } = orca(t), copy = fs.copyFileSync;
  review();
  let swapped = false;
  t.mock.method(fs, "copyFileSync", (from: string, to: string) => {
    copy(from, to);
    if (swapped || from !== fs.realpathSync(dbPath)) return;
    swapped = true;
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    done("ctx_review", "task_ctx_review", report("要改"));
  });
  const result = verify("request_changes");
  assert.equal(swapped, true);
  assert.equal(result.ok, true, result.error);
});

test("WAL 複製完 Orca 又寫一筆：重新複製，讀到最新的；一直在變就擋", t => {
  const { dbPath, review, done, verify } = orca(t), copy = fs.copyFileSync;
  review();
  let writes = 0, limit = 1;
  t.mock.method(fs, "copyFileSync", (from: string, to: string) => {
    copy(from, to);
    if (from !== `${fs.realpathSync(dbPath)}-wal` || writes >= limit) return;
    writes++;
    done("ctx_review", "task_ctx_review", report("要改"));
  });
  refused(verify(), /line 1 must be exactly/);
  assert.equal(writes, 1);
  limit = Infinity;
  refused(verify("request_changes"), /kept changing/);
  assert.equal(writes, 6, "試五次就停");
});

test("複製到一半才出現 WAL：重新複製，讀到最新的", t => {
  const { close, dbPath, review, verify } = orca(t), copy = fs.copyFileSync;
  review(); close();
  let late: DatabaseSync | undefined;
  t.mock.method(fs, "copyFileSync", (from: string, to: string) => {
    copy(from, to);
    if (late) return;
    late = new DatabaseSync(dbPath);
    late.prepare("UPDATE messages SET body = ?").run(report("要改"));
  });
  try { refused(verify(), /line 1 must be exactly/); } finally { late?.close(); }
});

test("WAL 殘缺或表頭壞掉，擋：SQLite 會不吭聲只讀主檔的舊通過", t => {
  const patch = (at: number, bytes: number[]) => (wal: string) => { const data = fs.readFileSync(wal); data.set(bytes, at); fs.writeFileSync(wal, data); };
  const flip = (at: number) => (wal: string) => { const data = fs.readFileSync(wal), i = at < 0 ? data.length + at : at; data[i] ^= 1; fs.writeFileSync(wal, data); };
  const cases: [string, (wal: string) => void, RegExp][] = [
    ["只剩 16 位元組", wal => fs.truncateSync(wal, 16), /shorter than its header/],
    ["magic 不對", patch(0, [0, 0, 0, 0]), /magic/],
    ["頁大小不對", patch(8, [0, 0, 0x10, 1]), /page size/],
    ["表頭 checksum 不對", patch(24, [1, 2, 3, 4]), /checksum/],
    ["現行資料尾端被截斷", wal => fs.truncateSync(wal, fs.statSync(wal).size - 100), /incomplete frame/],
    ["末頁只翻 1 個位元", flip(-1), /frame checksum/],
    ["第一頁翻 1 個位元", flip(32 + 24 + 100), /frame checksum/],
    ["末幀的 salt 翻 1 個位元，裝成舊資料", flip(32 + 4120 + 8), /frame checksum/],
    ["剛好切在兩幀中間，交易沒提交", wal => fs.truncateSync(wal, 32 + 4120), /transaction commits/],
    ["只剩表頭", wal => fs.truncateSync(wal, 32), /no frame/],
    ["48 位元組，尾巴是別的 salt", wal => { fs.truncateSync(wal, 32); fs.appendFileSync(wal, Buffer.alloc(16, 7)); }, /no frame/],
    ["整幀都是別的 salt", wal => { fs.truncateSync(wal, 32); fs.appendFileSync(wal, Buffer.alloc(4120, 7)); }, /no frame/],
    ["不是 8388608，尾巴是別的 salt", wal => fs.appendFileSync(wal, Buffer.alloc(256, 7)), /incomplete frame/],
    ["舊幀後面又有現行幀", wal => { const data = fs.readFileSync(wal); fs.appendFileSync(wal, Buffer.concat([Buffer.alloc(4120, 7), data.subarray(32, 32 + 4120)])); }, /after leftover/],
    ["尾端不到 16 位元組", wal => fs.appendFileSync(wal, Buffer.alloc(15, 1)), /incomplete frame/],
  ];
  const { damageable, verify } = orca(t), damaged = damageable();
  t.mock.method(Atomics, "wait", () => "timed-out"); // 壞檔重試也不會好，不用真的等
  refused(verify("pass", "ctx_review", damaged(wal => assert.equal(fs.statSync(wal).size, 8272))), /line 1 must be exactly/); // 沒弄壞時讀得到 WAL 裡的要改
  for (const [name, damage, why] of cases) {
    const result = verify("pass", "ctx_review", damaged(damage));
    assert.equal(result.ok, false, name);
    assert.match(result.error ?? "", why, name);
  }
});

test("WAL 剛寫回主檔、長度是 0，照常通過", t => {
  const { db, dbPath, review, verify } = orca(t);
  review(); db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  assert.equal(fs.statSync(`${dbPath}-wal`).size, 0);
  assert.equal(verify().ok, true);
});

test("WAL 超過 8 MB 後被截成 8388608：尾端是上一輪的舊資料，照常讀到最新的", t => {
  const { db, dbPath, review, done, verify } = orca(t);
  db.exec(`PRAGMA journal_size_limit = 8388608;
    INSERT INTO messages (id, from_handle, to_handle, subject, body) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500) SELECT 'fill_' || i, 'a', 'b', 'x', hex(zeroblob(2000)) FROM n;
    PRAGMA wal_checkpoint(PASSIVE);`);
  review({ body: report("要改") });
  done("ctx_review", "task_ctx_review", report());
  const { size } = fs.statSync(`${dbPath}-wal`);
  assert.equal(size, 8388608);
  assert.notEqual((size - 32) % (24 + 4096), 0, "真的有不完整的尾巴");
  const result = verify();
  assert.equal(result.ok, true, result.error);
});

test("核對前後，Orca 的資料夾一個位元組都沒變", t => {
  const { source, review, verify } = orca(t);
  review();
  const before = contents(source);
  assert.deepEqual(before.map(file => file.name), ["orchestration.db", "orchestration.db-shm", "orchestration.db-wal"]);
  assert.equal(verify().ok, true);
  refused(verify("request_changes"), /must be exactly/);
  assert.deepEqual(contents(source), before);
});
