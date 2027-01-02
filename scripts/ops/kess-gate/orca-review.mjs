// Read-only check of a review record in Orca's orchestration database (schema of Orca 1.4.329).
// Pure local reading: holds no credentials, opens no socket, makes no network call, never writes next to the source database.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// The token changes when the main file is checkpointed into or the WAL is reset (new salts in its 32-byte header).
// lstat, not existsSync: a WAL that exists but cannot be read must throw, never count as "no WAL".
function sourceState(dbPath) {
  const db = fs.statSync(dbPath, { bigint: true });
  const hasWal = Boolean(fs.lstatSync(`${dbPath}-wal`, { throwIfNoEntry: false }));
  const header = Buffer.alloc(32);
  if (hasWal) {
    const fd = fs.openSync(`${dbPath}-wal`, "r");
    try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
  }
  return { hasWal, token: [db.ino, db.size, db.mtimeNs, hasWal, header.toString("hex")].join(":") };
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
    let consistent = false;
    for (let attempt = 0; attempt < 5 && !consistent; attempt++) {
      const before = sourceState(source);
      fs.rmSync(`${snapDb}-wal`, { force: true });
      fs.copyFileSync(source, snapDb);
      if (before.hasWal) fs.copyFileSync(`${source}-wal`, `${snapDb}-wal`);
      consistent = sourceState(source).token === before.token;
    }
    if (!consistent) throw new Error("database kept changing while it was being copied");
    db = new DatabaseSync(snapDb, { readOnly: true });
    return { db, close };
  } catch (err) {
    close();
    throw err;
  }
}

// What actually ran: the runtime's own report first, then the settings Orca launched with; never the mere request.
function workerIdentity(startOptions) {
  const o = JSON.parse(startOptions);
  const effective = o.launch?.effective;
  return {
    agents: [o.agent, effective?.agent].filter(Boolean).map((a) => String(a).toLowerCase()),
    model: o.runtime?.model || effective?.model || "unknown",
    effort: o.runtime?.effort || effective?.effort || "unknown",
  };
}

function firstNonEmptyLine(text) {
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

export function verifyCodexReview(policy, dispatchId, prNum, expectedSha, verdict) {
  if (!policy.orcaDbPath) return { ok: false, error: "policy.json missing orcaDbPath" };
  let snapshot;
  try {
    snapshot = openOrcaSnapshot(policy.orcaDbPath);
    const d = snapshot.db.prepare(`
      SELECT w.dispatch_id, w.state, w.stage, w.start_options, c.task_id, c.status
      FROM worker_dispatches w JOIN dispatch_contexts c ON c.id = w.dispatch_id
      WHERE w.dispatch_id = ?
    `).get(dispatchId);
    if (!d) return { ok: false, error: `Unknown dispatchId: ${dispatchId}` };
    const reqAgent = (policy.requiredReviewAgent || "codex").toLowerCase();
    const worker = workerIdentity(d.start_options);
    if (!worker.agents.length || worker.agents.some((a) => a !== reqAgent)) {
      return { ok: false, error: `Dispatch ${dispatchId} agent is '${worker.agents.join("/")}', required '${reqAgent}'` };
    }
    if (d.state !== "succeeded" || d.status !== "completed") {
      return { ok: false, error: `Dispatch ${dispatchId} is '${d.state}'/'${d.status}', must be 'succeeded'/'completed'` };
    }

    // Structurally bind the latest worker_done report by exact JSON payload dispatchId + taskId, then require its outcome
    const report = snapshot.db.prepare(`
      SELECT id, subject, body, json_extract(payload, '$.outcome') AS outcome
      FROM messages
      WHERE type = 'worker_done' AND CASE WHEN json_valid(payload) THEN
        json_extract(payload, '$.dispatchId') = ? AND json_extract(payload, '$.taskId') = ? END
      ORDER BY sequence DESC LIMIT 1
    `).get(dispatchId, d.task_id);
    if (report?.outcome !== "succeeded") {
      return { ok: false, error: `No structurally matched worker_done report found for ${dispatchId} / ${d.task_id}` };
    }

    const bodyText = String(report.body || "");
    const combined = `${report.subject || ""}\n${bodyText}`;
    const headline = firstNonEmptyLine(bodyText) || firstNonEmptyLine(report.subject);
    const isPassHead = /^(?:覆核結論|結論)[：:\s]*通過(?:$|[\s，,。；;：:！!）)\]])/i.test(headline);
    const isRejectHead = /^(?:覆核結論|結論)[：:\s]*(?:要改|不通過|退回|REQUEST_CHANGES|FAIL)(?:$|[\s，,。；;：:！!）)\]])/i.test(headline) || /^【?要改】?(?:$|[\s，,。；;：:！!])/i.test(headline);
    if (verdict === "pass") {
      if (isRejectHead || !isPassHead) {
        return { ok: false, error: "Codex report headline does not state explicit pass conclusion" };
      }
    } else if (verdict === "request_changes") {
      if (isPassHead || !isRejectHead) {
        return { ok: false, error: "Codex report headline does not state explicit changes-requested conclusion" };
      }
    }

    // Bind unique target PR & HEAD SHA so citing another PR or conflicting headers cannot satisfy verification
    const prHeaders = [...bodyText.matchAll(/^覆核目標[：:\s]*PR\s*#?(\d+)\s*$/gm)];
    const shaHeaders = [...bodyText.matchAll(/^覆核提交[：:\s]*([0-9a-f]{40})\s*$/gim)];
    if (prHeaders.length > 0 || shaHeaders.length > 0) {
      if (prHeaders.length !== 1 || Number(prHeaders[0][1]) !== prNum) {
        return { ok: false, error: `Codex report must declare exactly one 覆核目標 header matching PR #${prNum}` };
      }
      if (shaHeaders.length !== 1 || shaHeaders[0][1].toLowerCase() !== expectedSha.toLowerCase()) {
        return { ok: false, error: `Codex report must declare exactly one 覆核提交 header matching ${expectedSha}` };
      }
    } else {
      const prNums = new Set([...combined.matchAll(/(?:#|\bPR\s*#?)(\d+)\b/gi)].map((m) => Number(m[1])));
      if (prNums.size !== 1 || !prNums.has(prNum)) {
        return { ok: false, error: `Codex report must unambiguously bind target PR #${prNum}` };
      }
      const shas = new Set([...combined.matchAll(/\b([0-9a-f]{40})\b/gi)].map((m) => m[1].toLowerCase()));
      if (shas.size !== 1 || !shas.has(expectedSha.toLowerCase())) {
        return { ok: false, error: `Codex report must unambiguously bind head SHA ${expectedSha}` };
      }
    }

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
