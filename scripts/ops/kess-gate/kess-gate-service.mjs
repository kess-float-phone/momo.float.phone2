#!/usr/bin/env node
// Cross-platform (Linux systemd Unix Socket + Windows Named Pipe) OS-Isolated Signing & Attestation Service.
// Runs under a dedicated unprivileged nologin service user (e.g. kess-gate on Linux); holds private-key.pem in /etc/kess-gate (0700 dir, 0600 kess-gate:kess-gate).
// Exposes ONLY two fixed operations over a local Unix Domain Socket / Named Pipe (group kess-gate-client 0660): /v1/status and /v1/attest.
// NEVER returns private keys, JWTs, or installation tokens; NEVER proxies arbitrary GitHub API calls.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_ROOT = process.platform === "win32" ? "C:\\ProgramData\\KessGate" : "/etc/kess-gate";
const DEFAULT_SOCKET = process.platform === "win32" ? "\\\\.\\pipe\\kess-gate-v1" : "/run/kess-gate/gate.sock";
const ROOT = process.env.KESS_GATE_ROOT || DEFAULT_ROOT;
const GH_API = "https://api.github.com";
const UA = "kess-engineering-service/1.0";
const MAX_BODY_BYTES = 16384;

function loadConfig(root) {
  const base = root || process.env.KESS_GATE_ROOT || DEFAULT_ROOT;
  const policyPath = path.join(base, "policy.json");
  const appPath = path.join(base, "app.json");
  const keyPath = path.join(base, "private-key.pem");
  const policy = JSON.parse(fs.readFileSync(policyPath, "utf8"));
  const app = JSON.parse(fs.readFileSync(appPath, "utf8"));
  const privateKey = fs.readFileSync(keyPath, "utf8");
  if (!app.appId) throw new Error("app.json missing appId");
  if (!Array.isArray(policy.allowedRepos) || !policy.allowedRepos.length) {
    throw new Error("policy.json missing allowedRepos");
  }
  return { root: base, policy, app, privateKey };
}

function appendAudit(policy, record, root = ROOT) {
  try {
    const p = policy.auditLogPath || path.join(root, "logs", "audit.jsonl");
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, JSON.stringify({ ts: new Date().toISOString(), ...record }) + "\n", "utf8");
  } catch (err) {
    console.error("[audit-error]", err.message);
  }
}

function mintJwt(appId, privateKey) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const header = b64({ alg: "RS256", typ: "JWT" });
  const payload = b64({ iat: now - 60, exp: now + 300, iss: String(appId) });
  const sig = crypto.sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url");
  return `${header}.${payload}.${sig}`;
}

async function ghFetch(urlPath, { token, bearer, method = "GET", body } = {}) {
  const auth = bearer ? `Bearer ${bearer}` : `token ${token}`;
  const headers = {
    Authorization: auth,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": UA,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${GH_API}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { ok: res.ok, status: res.status, data: json };
}

async function mintRepoToken(cfg, owner, repoName) {
  const jwt = mintJwt(cfg.app.appId, cfg.privateKey);
  const instRes = await ghFetch(`/repos/${owner}/${repoName}/installation`, { bearer: jwt });
  if (!instRes.ok) {
    throw new Error(`App not installed on ${owner}/${repoName} (HTTP ${instRes.status})`);
  }
  const instId = instRes.data.id;
  const tokRes = await ghFetch(`/app/installations/${instId}/access_tokens`, {
    bearer: jwt,
    method: "POST",
    body: { repositories: [repoName] },
  });
  if (!tokRes.ok) {
    throw new Error(`Failed to mint scoped token (HTTP ${tokRes.status})`);
  }
  return {
    token: tokRes.data.token,
    expiresAt: tokRes.data.expires_at,
    permissions: tokRes.data.permissions,
    repositories: (tokRes.data.repositories || []).map((r) => r.full_name),
    installationId: instId,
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
  const dbPath = policy.orcaDbPath;
  if (!dbPath || !fs.existsSync(dbPath)) {
    return { ok: false, error: "Orca orchestration DB not readable" };
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const d = db.prepare(`
      SELECT id, task_id, agent_id, model, effort, state, stage
      FROM dispatches WHERE id = ?
    `).get(dispatchId);
    if (!d) return { ok: false, error: `Unknown dispatchId: ${dispatchId}` };
    const reqAgent = (policy.requiredReviewAgent || "codex").toLowerCase();
    if (String(d.agent_id || "").toLowerCase() !== reqAgent) {
      return { ok: false, error: `Dispatch ${dispatchId} agent is '${d.agent_id}', required '${reqAgent}'` };
    }
    if (d.state !== "succeeded") {
      return { ok: false, error: `Dispatch ${dispatchId} state is '${d.state}', must be 'succeeded'` };
    }

    // Structurally bind worker_done report by exact JSON payload dispatchId + taskId + outcome
    const rows = db.prepare(`
      SELECT id, subject, body, payload_json, created_at
      FROM messages
      WHERE type = 'worker_done' AND payload_json IS NOT NULL
      ORDER BY created_at DESC LIMIT 200
    `).all();
    const report = rows.find((r) => {
      try {
        const p = JSON.parse(r.payload_json);
        return p && p.dispatchId === dispatchId && p.taskId === d.task_id && p.outcome === "succeeded";
      } catch {
        return false;
      }
    });
    if (!report) {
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
        dispatchId: d.id,
        agent: d.agent_id,
        model: d.model,
        effort: d.effort,
        state: d.state,
        stage: d.stage,
        reportId: report.id,
      },
    };
  } finally {
    db.close();
  }
}

function validateRepo(policy, repo) {
  if (typeof repo !== "string" || repo.includes("..") || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return { ok: false, status: 400, error: "Invalid repo format" };
  }
  if (!policy.allowedRepos.includes(repo)) {
    return { ok: false, status: 403, error: `Repo '${repo}' is not in policy.allowedRepos` };
  }
  const [owner, name] = repo.split("/");
  return { ok: true, owner, name };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, obj) {
  const raw = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(raw);
}

async function handleStatus(cfg, body) {
  const check = validateRepo(cfg.policy, body.repo);
  if (!check.ok) return { status: check.status, data: { ok: false, error: check.error } };
  const scoped = await mintRepoToken(cfg, check.owner, check.name);
  appendAudit(cfg.policy, { op: "status", repo: body.repo, ok: true });
  return {
    status: 200,
    data: {
      ok: true,
      app: { id: cfg.app.appId, slug: cfg.app.slug || "kess-engineering" },
      targetRepo: body.repo,
      installationId: scoped.installationId,
      tokenExpiresAt: scoped.expiresAt,
      scopedRepositories: scoped.repositories,
      permissions: scoped.permissions,
    },
  };
}

async function handleAttest(cfg, body) {
  const check = validateRepo(cfg.policy, body.repo);
  if (!check.ok) return { status: check.status, data: { ok: false, error: check.error } };

  const prNum = Number(body.pr);
  if (!Number.isInteger(prNum) || prNum <= 0) {
    return { status: 400, data: { ok: false, error: "Invalid PR number" } };
  }
  const verdict = String(body.verdict || "").toLowerCase();
  if (verdict !== "pass" && verdict !== "request_changes") {
    return { status: 400, data: { ok: false, error: "verdict must be 'pass' or 'request_changes'" } };
  }
  const codexDispatch = String(body.codexDispatch || "");
  if (!/^ctx_[a-zA-Z0-9_-]+$/.test(codexDispatch)) {
    return { status: 400, data: { ok: false, error: "Invalid codexDispatch ID" } };
  }
  const wantAutoMerge = Boolean(body.autoMerge) && verdict === "pass" && Boolean(cfg.policy.allowAutoMerge);

  const scoped = await mintRepoToken(cfg, check.owner, check.name);
  const prRes = await ghFetch(`/repos/${check.owner}/${check.name}/pulls/${prNum}`, { token: scoped.token });
  if (!prRes.ok) {
    return { status: 502, data: { ok: false, error: `Failed to fetch PR #${prNum} (HTTP ${prRes.status})` } };
  }
  const pr = prRes.data;
  if (pr.state !== "open") {
    return { status: 409, data: { ok: false, error: `PR #${prNum} is not open (state=${pr.state})` } };
  }
  if (verdict === "pass" && pr.draft) {
    return { status: 409, data: { ok: false, error: `PR #${prNum} is Draft; refusing pass attestation` } };
  }
  const headSha = pr.head?.sha;
  if (!headSha || !/^[0-9a-f]{40}$/i.test(headSha)) {
    return { status: 502, data: { ok: false, error: "PR missing valid 40-char head SHA" } };
  }

  const codex = verifyCodexReview(cfg.policy, codexDispatch, prNum, headSha, verdict);
  if (!codex.ok) {
    appendAudit(cfg.policy, { op: "attest", repo: body.repo, pr: prNum, headSha, codexDispatch, verdict, ok: false, reason: codex.error });
    return { status: 403, data: { ok: false, error: codex.error } };
  }

  const conclusion = verdict === "pass" ? "success" : "failure";
  const title = verdict === "pass"
    ? `獨立審查通過（${codex.meta.agent} ${codex.meta.model}/${codex.meta.effort}）`
    : `獨立審查退回修正（${codex.meta.agent} ${codex.meta.model}/${codex.meta.effort}）`;
  // Public GitHub output emits ONLY fixed non-sensitive fields (never arbitrary internal subjects or dispatch IDs)
  const summary = [
    `### 獨立審查${verdict === "pass" ? "通過" : "要改"}（Kess Engineering Service）`,
    `- **目標提交 SHA**：\`${headSha}\``,
    `- **目標分支**：\`${pr.head.ref}\` → \`${pr.base.ref}\``,
    `- **審查環境**：代理 \`${codex.meta.agent}\`｜模型 \`${codex.meta.model}\`｜推理 \`${codex.meta.effort}\``,
    `- **簽發結論**：\`${verdict}\``,
  ].join("\n");

  const crRes = await ghFetch(`/repos/${check.owner}/${check.name}/check-runs`, {
    token: scoped.token,
    method: "POST",
    body: {
      name: "check-review",
      head_sha: headSha,
      status: "completed",
      conclusion,
      output: { title, summary },
    },
  });
  if (!crRes.ok) {
    return { status: 502, data: { ok: false, error: `Failed to post check-review (HTTP ${crRes.status})` } };
  }

  const revRes = await ghFetch(`/repos/${check.owner}/${check.name}/pulls/${prNum}/reviews`, {
    token: scoped.token,
    method: "POST",
    body: {
      commit_id: headSha,
      event: verdict === "pass" ? "APPROVE" : "REQUEST_CHANGES",
      body: summary,
    },
  });
  if (!revRes.ok) {
    return { status: 502, data: { ok: false, error: `Failed to submit PR review (HTTP ${revRes.status})` } };
  }

  let autoMerge = null;
  if (wantAutoMerge) {
    try {
      const gqlRes = await ghFetch("/graphql", {
        token: scoped.token,
        method: "POST",
        body: {
          query: `mutation($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH }) { pullRequest { autoMergeRequest { enabledAt mergeMethod } } } }`,
          variables: { id: pr.node_id },
        },
      });
      const gqlErrors = Array.isArray(gqlRes.data?.errors) ? gqlRes.data.errors.map((e) => e.message) : [];
      autoMerge = { ok: gqlRes.ok && gqlErrors.length === 0, status: gqlRes.status, errors: gqlErrors };
    } catch (err) {
      autoMerge = { ok: false, status: 0, errors: [err?.message || "auto-merge request failed"] };
    }
  }

  const partialFailure = Boolean(wantAutoMerge && autoMerge && !autoMerge.ok);
  appendAudit(cfg.policy, {
    op: "attest",
    repo: body.repo,
    pr: prNum,
    headSha,
    codexDispatch,
    verdict,
    ok: !partialFailure,
    partialFailure,
    checkRunId: crRes.data.id,
    reviewId: revRes.data.id,
    autoMerge,
  });

  return {
    status: partialFailure ? 207 : 200,
    data: {
      ok: !partialFailure,
      partialFailure,
      repo: body.repo,
      pr: prNum,
      headSha,
      appId: cfg.app.appId,
      checkRun: { id: crRes.data.id, name: crRes.data.name, conclusion: crRes.data.conclusion },
      review: { id: revRes.data.id, state: revRes.data.state, commitId: revRes.data.commit_id },
      codexMeta: codex.meta,
      autoMerge,
    },
  };
}

export function startServer(customRoot) {
  const cfg = loadConfig(customRoot);
  const socketPath = process.env.KESS_GATE_SOCKET || process.env.KESS_GATE_PIPE || cfg.policy.socketPath || cfg.policy.pipeName || DEFAULT_SOCKET;
  if (process.platform !== "win32") {
    fs.mkdirSync(path.dirname(socketPath), { recursive: true });
    if (fs.existsSync(socketPath)) fs.unlinkSync(socketPath);
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== "POST") {
        return sendJson(res, 405, { ok: false, error: "Method not allowed; POST only" });
      }
      const body = await readJsonBody(req);
      if (req.url === "/v1/status") {
        const r = await handleStatus(cfg, body);
        return sendJson(res, r.status, r.data);
      }
      if (req.url === "/v1/attest") {
        const r = await handleAttest(cfg, body);
        return sendJson(res, r.status, r.data);
      }
      return sendJson(res, 404, { ok: false, error: "Endpoint not allowed (only /v1/status and /v1/attest)" });
    } catch (err) {
      const status = err.status || 500;
      sendJson(res, status, { ok: false, error: err.message || "Internal error" });
    }
  });

  server.listen(socketPath, () => {
    if (process.platform !== "win32") {
      try { fs.chmodSync(socketPath, 0o660); } catch {}
    }
    console.log(`[kess-gate-service] listening on ${socketPath} (allowedRepos=${cfg.policy.allowedRepos.join(",")})`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startServer();
}
