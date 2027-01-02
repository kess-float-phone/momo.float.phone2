// Read-only check of a review record in Orca's orchestration database (schema of Orca 1.4.329).
// Pure local reading: holds no credentials, opens no socket, makes no network call, never writes next to the source database.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const MAX_COPY_ATTEMPTS = 5;
const WAL_HEADER = 32;
const FRAME_HEADER = 24;
const JOURNAL_SIZE_LIMIT = 8388608; // Orca's PRAGMA journal_size_limit

const identity = (st) => [st.dev, st.ino, st.size, st.mtimeNs].join(":");

// Identity, size and time of both files: any write, checkpoint, WAL reset, appearance or removal changes the token.
// lstat, not existsSync: a -wal that exists but is unreadable or not a regular file must be refused, never count as "no WAL".
function sourceState(dbPath) {
  const wal = fs.lstatSync(`${dbPath}-wal`, { bigint: true, throwIfNoEntry: false });
  if (wal && !wal.isFile()) throw new Error("-wal is not a regular file");
  return { hasWal: Boolean(wal), token: `${identity(fs.statSync(dbPath, { bigint: true }))}|${wal ? identity(wal) : "none"}` };
}

// SQLite silently stops at the first WAL frame it cannot verify and serves older data, which may hold an older verdict.
// So verify the copied WAL as the file format defines it: header, then the cumulative checksum of every current frame.
// Returns why it cannot be trusted, or null.
function walProblem(walPath) {
  const wal = fs.readFileSync(walPath);
  if (!wal.length) return null; // empty is normal: just checkpointed with truncation
  if (wal.length < WAL_HEADER) return "-wal is shorter than its header";
  const magic = wal.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return "-wal has no valid magic number";
  const pageSize = wal.readUInt32BE(8);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) return "-wal has an invalid page size";

  const view = new DataView(wal.buffer, wal.byteOffset, wal.length), littleEndian = magic === 0x377f0682;
  let s0 = 0, s1 = 0;
  const add = (from, to) => {
    for (let at = from; at < to; at += 8) {
      s0 = (s0 + view.getUint32(at, littleEndian) + s1) >>> 0;
      s1 = (s1 + view.getUint32(at + 4, littleEndian) + s0) >>> 0;
    }
  };
  const sumIsAt = (at) => s0 === view.getUint32(at) && s1 === view.getUint32(at + 4);
  const hasCurrentSalt = (at) => wal.subarray(at + 8, at + 16).equals(wal.subarray(16, 24));

  add(0, 24);
  if (!sumIsAt(24)) return "-wal header checksum does not match";
  const frameSize = FRAME_HEADER + pageSize;
  let at = WAL_HEADER, lastCurrent = 0, leftover = false;
  for (; at + frameSize <= wal.length; at += frameSize) {
    if (leftover) {
      if (hasCurrentSalt(at)) return "-wal has a current frame after leftover frames";
      continue;
    }
    add(at, at + 8);
    add(at + FRAME_HEADER, at + frameSize);
    // The checksum does not cover the salts: a frame that continues the chain under another salt is damaged, not leftover
    if (hasCurrentSalt(at) !== sumIsAt(at + 16)) return "-wal frame checksum does not match";
    if (!hasCurrentSalt(at)) leftover = true;
    else if (view.getUint32(at) === 0) return "-wal frame has no page number";
    else lastCurrent = at;
  }
  if (!lastCurrent) return "-wal has no frame matching its header";
  // A reused WAL cut to journal_size_limit may end inside a frame of an earlier round; any other partial frame is damage
  const tail = wal.length - at;
  if (tail && (wal.length !== JOURNAL_SIZE_LIMIT || tail < 16 || hasCurrentSalt(at))) return "-wal ends in an incomplete frame";
  if (view.getUint32(lastCurrent + 4) === 0) return "-wal ends before its transaction commits"; // cut exactly between frames
  return null;
}

// The live DB belongs to another OS user and runs in WAL mode, so SQLite cannot open it in place without write access.
// Copy db + -wal into a private 0700 temp dir and read there.
function openOrcaSnapshot(orcaDbPath) {
  const source = fs.realpathSync(orcaDbPath); // SQLite keeps -wal next to the real file, not next to a symlink
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orca-review-"));
  let db;
  const close = () => {
    try { db?.close(); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };
  try {
    const snapDb = path.join(dir, "orchestration.db");
    let problem;
    for (let attempt = 0; attempt < MAX_COPY_ATTEMPTS; attempt++) {
      if (attempt) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * attempt); // let a running write finish
      const before = sourceState(source);
      fs.rmSync(`${snapDb}-wal`, { force: true });
      fs.copyFileSync(source, snapDb);
      if (before.hasWal) fs.copyFileSync(`${source}-wal`, `${snapDb}-wal`);
      problem = sourceState(source).token !== before.token ? "database kept changing while it was being copied"
        : before.hasWal ? walProblem(`${snapDb}-wal`) : null;
      if (!problem) break;
    }
    if (problem) throw new Error(problem);
    db = new DatabaseSync(snapDb, { readOnly: true });
    return { db, close };
  } catch (err) {
    close();
    throw err;
  }
}

const text = (value) => (typeof value === "string" && value ? value : null);

// What actually ran: the runtime's own report first, then the settings Orca launched with; never the mere request.
function workerIdentity(startOptions) {
  const o = JSON.parse(startOptions);
  const effective = o?.launch?.effective;
  return {
    agents: [o?.agent, effective?.agent], // both must be plain strings naming the required agent
    model: text(o?.runtime?.model) ?? text(effective?.model) ?? "unknown",
    effort: text(o?.runtime?.effort) ?? text(effective?.effort) ?? "unknown",
  };
}

const CONCLUSION = { pass: "通過", request_changes: "要改" };
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;
const HEADER_WORDS = ["覆核結論", "覆核目標", "覆核提交"];
const STATES_REJECT = /結論[是為]?(?:要改|不通過|退回|REQUESTCHANGES|FAIL)/i;
// Only letters, digits and sentence breaks survive, so markup, spacing, emoji or invisible characters cannot split a phrase
const compact = (value) => String(value ?? "").normalize("NFKC").replace(/(?![。、,.;!?])[^\p{L}\p{N}]/gu, "");

// The first three non-empty lines must be exactly the three headers, and the rest must not contain a header word anywhere.
function headerProblem(report, prNum, expectedSha, verdict) {
  const expected = [`覆核結論：${CONCLUSION[verdict]}`, `覆核目標：PR #${prNum}`, `覆核提交：${expectedSha.toLowerCase()}`];
  const lines = String(report.body ?? "").split(LINE_BREAK).filter((line) => line.trim());
  const wrong = expected.findIndex((line, i) => (i === 2 ? lines[i]?.toLowerCase() : lines[i]) !== line);
  if (wrong >= 0) return `Codex report line ${wrong + 1} must be exactly '${expected[wrong]}'`;
  const rest = compact(lines.slice(3).join("\n"));
  const repeated = HEADER_WORDS.find((word) => rest.includes(word));
  if (repeated) return `Codex report must not contain '${repeated}' after its first three lines`;
  if (verdict === "pass" && [rest, compact(report.subject)].some((part) => STATES_REJECT.test(part))) {
    return "Codex report states a conflicting conclusion";
  }
  return null;
}

export function verifyCodexReview(policy, dispatchId, prNum, expectedSha, verdict) {
  if (!policy.orcaDbPath) return { ok: false, error: "policy.json missing orcaDbPath" };
  if (!Object.hasOwn(CONCLUSION, verdict)) return { ok: false, error: "verdict must be 'pass' or 'request_changes'" };
  let snapshot;
  try {
    snapshot = openOrcaSnapshot(policy.orcaDbPath);
    const d = snapshot.db.prepare(`
      SELECT w.dispatch_id, w.state, w.stage, w.start_options, c.task_id, c.status, c.run_id, c.assignee_handle
      FROM worker_dispatches w JOIN dispatch_contexts c ON c.id = w.dispatch_id
      WHERE w.dispatch_id = ?
    `).get(dispatchId);
    if (!d) return { ok: false, error: `Unknown dispatchId: ${dispatchId}` };
    const reqAgent = (policy.requiredReviewAgent || "codex").toLowerCase();
    const worker = workerIdentity(d.start_options);
    if (worker.agents.some((a) => typeof a !== "string" || a.toLowerCase() !== reqAgent)) {
      return { ok: false, error: `Dispatch ${dispatchId} agent is ${JSON.stringify(worker.agents)}, required '${reqAgent}' in both fields` };
    }
    if (d.state !== "succeeded" || d.status !== "completed") {
      return { ok: false, error: `Dispatch ${dispatchId} is '${d.state}'/'${d.status}', must be 'succeeded'/'completed'` };
    }

    if (!text(d.run_id) || !text(d.assignee_handle)) {
      return { ok: false, error: `Dispatch ${dispatchId} has no run or assignee to match the report against` };
    }

    // Latest worker_done sent by this dispatch's own assignee in the same run, bound by exact payload dispatchId + taskId
    const report = snapshot.db.prepare(`
      SELECT id, subject, body, json_extract(payload, '$.outcome') AS outcome
      FROM messages
      WHERE type = 'worker_done' AND run_id = ? AND from_handle = ? AND CASE WHEN json_valid(payload) THEN
        json_extract(payload, '$.dispatchId') = ? AND json_extract(payload, '$.taskId') = ? END
      ORDER BY sequence DESC LIMIT 1
    `).get(d.run_id, d.assignee_handle, dispatchId, d.task_id);
    if (report?.outcome !== "succeeded") {
      return { ok: false, error: `No structurally matched worker_done report found for ${dispatchId} / ${d.task_id}` };
    }

    const problem = headerProblem(report, prNum, expectedSha, verdict);
    if (problem) return { ok: false, error: problem };

    return {
      ok: true,
      meta: {
        dispatchId: d.dispatch_id,
        agent: reqAgent,
        model: worker.model,
        effort: worker.effort,
        state: d.state,
        stage: d.stage,
        reportId: report.id,
      },
    };
  } catch (err) {
    // File errors carry private host paths in their message; report only the code and the failed call
    return { ok: false, error: `Orca orchestration DB not readable: ${err.syscall ? `${err.code} (${err.syscall})` : err.message}` };
  } finally {
    snapshot?.close();
  }
}
