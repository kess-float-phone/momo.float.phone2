// Read-only check of a review record in Orca's orchestration database (schema of Orca 1.4.329).
// Pure local reading: holds no credentials, opens no socket, makes no network call, never writes next to the source database.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const MAX_COPY_ATTEMPTS = 5;
const WAL_HEADER = 32;
const FRAME_HEADER = 24;

const identity = (st) => [st.dev, st.ino, st.size, st.mtimeNs].join(":");

// Identity, size and time of both files: any write, checkpoint, WAL reset, appearance or removal changes the token.
// lstat, not existsSync: a -wal that exists but is unreadable or not a regular file must be refused, never count as "no WAL".
function sourceState(dbPath) {
  const wal = fs.lstatSync(`${dbPath}-wal`, { bigint: true, throwIfNoEntry: false });
  if (wal && !wal.isFile()) throw new Error("-wal is not a regular file");
  return { hasWal: Boolean(wal), token: `${identity(fs.statSync(dbPath, { bigint: true }))}|${wal ? identity(wal) : "none"}` };
}

// SQLite silently ignores a WAL with a damaged header and reads only the main file, which may hold an older verdict.
// Returns why the copied WAL cannot be trusted, or null.
function walProblem(walPath) {
  const wal = fs.readFileSync(walPath);
  if (!wal.length) return null; // empty is normal: just checkpointed with truncation
  if (wal.length < WAL_HEADER) return "-wal is shorter than its header";
  const magic = wal.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return "-wal has no valid magic number";
  const pageSize = wal.readUInt32BE(8);
  if (pageSize < 512 || pageSize > 65536 || (pageSize & (pageSize - 1)) !== 0) return "-wal has an invalid page size";
  const word = magic === 0x377f0683 ? (at) => wal.readUInt32BE(at) : (at) => wal.readUInt32LE(at);
  let s0 = 0, s1 = 0;
  for (let at = 0; at < 24; at += 8) {
    s0 = (s0 + word(at) + s1) >>> 0;
    s1 = (s1 + word(at + 4) + s0) >>> 0;
  }
  if (s0 !== wal.readUInt32BE(24) || s1 !== wal.readUInt32BE(28)) return "-wal header checksum does not match";
  // Orca sets journal_size_limit, so SQLite may cut a reused WAL in the middle of a frame left over from an earlier round.
  // That tail carries other salts and is never read; a partial frame with the current salts is truncated live data.
  const tail = (wal.length - WAL_HEADER) % (FRAME_HEADER + pageSize);
  if (tail) {
    const at = wal.length - tail;
    if (tail < 16 || wal.subarray(at + 8, at + 16).equals(wal.subarray(16, 24))) return "-wal ends in an incomplete frame";
  }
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
// A line that states a conclusion, target or commit again, whatever its markup, numbering or character width
const HEADER_LIKE = /^(?:(?:(?:最終|最後|整體|總|覆核|審查)\s*)*結論(?:\s*:|[\s是為]*(?:通過|不通過|未通過|要改|退回))|覆核(?:目標|提交)\s*(?::|PR|#|[0-9a-f]{7}))/i;
const BARE_REJECT = /^要改(?:$|[\s,。;:!])/;
const plain = (line) => line.normalize("NFKC").replace(/[\p{Cf}*_`~#>]/gu, "").replace(/[\[\]【】「」『』]/g, " ").replace(/^[\s\-•·\d.)、]+/, "").trim();

// The first three non-empty lines must be exactly the three headers; nothing later may contradict them.
function headerProblem(report, prNum, expectedSha, verdict) {
  const sameSha = (line) => line.replace(/[0-9a-f]{40}$/i, (sha) => sha.toLowerCase());
  const expected = [`覆核結論：${CONCLUSION[verdict]}`, `覆核目標：PR #${prNum}`, `覆核提交：${expectedSha.toLowerCase()}`];
  const lines = String(report.body ?? "").split(LINE_BREAK).filter((line) => line.trim()).map(sameSha);
  const wrong = expected.findIndex((line, i) => lines[i] !== line);
  if (wrong >= 0) return `Codex report line ${wrong + 1} must be exactly '${expected[wrong]}'`;
  const rest = [...String(report.subject ?? "").split(LINE_BREAK).map(sameSha), ...lines.slice(3)];
  const conflict = rest.some((line) => !expected.includes(line)
    && (HEADER_LIKE.test(plain(line)) || (verdict === "pass" && BARE_REJECT.test(plain(line)))));
  return conflict ? "Codex report states a second, conflicting conclusion, target or commit" : null;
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
