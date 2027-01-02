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
type Review = { id?: string; agent?: string; state?: string; status?: string; body?: string; outcome?: string; startOptions?: object };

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

  const done = (dispatchId: string, taskId: string, body: string, outcome = "succeeded") => {
    const id = `msg_${crypto.randomUUID()}`;
    db.prepare("INSERT INTO messages (id, from_handle, to_handle, subject, body, type, payload) VALUES (?, 'worker', 'coordinator', '審查完成', ?, 'worker_done', ?)")
      .run(id, body, JSON.stringify({ taskId, dispatchId, outcome, workerSettings: { configured: { model: "gpt-6.3-astra", effort: "high" } } }));
    return id;
  };
  const review = ({ id = "ctx_review", agent = "codex", state = "succeeded", status = "completed", body = report(), outcome, startOptions }: Review = {}) => {
    const launch = { agent, model: "gpt-6.3-astra", effort: "high" };
    db.prepare("INSERT INTO worker_dispatches (dispatch_id, state, stage, start_options) VALUES (?, ?, 'settled', ?)")
      .run(id, state, JSON.stringify(startOptions ?? { agent, launch: { requested: launch, effective: launch }, runtime: { source: "provider", model: "gpt-6.3-astra", effort: "high" } }));
    db.prepare("INSERT INTO dispatch_contexts (id, task_id, status) VALUES (?, ?, ?)").run(id, `task_${id}`, status);
    return done(id, `task_${id}`, body, outcome);
  };
  const verify = (verdict = "pass", id = "ctx_review"): Result => {
    const before = made.mock.callCount(), result = verifyCodexReview({ orcaDbPath: dbPath, requiredReviewAgent: "codex" }, id, PR, SHA, verdict);
    assert.equal(made.mock.callCount(), before + 1, "要在暫存快照上讀");
    assert.deepEqual(fs.readdirSync(temp), [], "暫存快照要清掉");
    return result;
  };
  return { db, close, dbPath, root, source, review, done, verify };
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
  refused(verify("pass"), /pass conclusion/);
  refused(verify("request_changes", "ctx_pass"), /changes-requested conclusion/);
});

test("PR 不符或寫了兩個 PR，擋", t => {
  const { review, verify } = orca(t);
  review({ body: report("通過", 999) });
  review({ id: "ctx_two", body: `${report()}\n覆核目標：PR #999` });
  review({ id: "ctx_loose", body: `覆核結論：通過\n看過 PR #${PR} 和 PR #999，提交 ${SHA}` });
  for (const id of ["ctx_review", "ctx_two", "ctx_loose"]) refused(verify("pass", id), /PR #527/);
});

test("提交不符或寫了兩個提交，擋", t => {
  const { review, verify } = orca(t);
  review({ body: report("通過", PR, OTHER_SHA) });
  review({ id: "ctx_two", body: `${report()}\n覆核提交：${OTHER_SHA}` });
  review({ id: "ctx_loose", body: `覆核結論：通過\n看過 PR #${PR}，提交 ${SHA} 和 ${OTHER_SHA}` });
  for (const id of ["ctx_review", "ctx_two", "ctx_loose"]) refused(verify("pass", id), new RegExp(SHA));
});

test("不是 Codex 做的，擋；代理欄位互相矛盾或沒寫也擋", t => {
  const { review, verify } = orca(t);
  review({ agent: "claude" });
  review({ id: "ctx_mixed", startOptions: { agent: "codex", launch: { effective: { agent: "claude" } } } });
  review({ id: "ctx_blank", startOptions: {} });
  for (const id of ["ctx_review", "ctx_mixed", "ctx_blank"]) refused(verify("pass", id), /required 'codex'/);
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
  refused(verify(), /pass conclusion/);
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

test("核對前後，Orca 的資料夾一個位元組都沒變", t => {
  const { source, review, verify } = orca(t);
  review();
  const before = contents(source);
  assert.deepEqual(before.map(file => file.name), ["orchestration.db", "orchestration.db-shm", "orchestration.db-wal"]);
  assert.equal(verify().ok, true);
  refused(verify("request_changes"), /conclusion/);
  assert.deepEqual(contents(source), before);
});
