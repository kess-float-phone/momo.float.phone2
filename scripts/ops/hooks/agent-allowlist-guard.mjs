#!/usr/bin/env node
// Cross-platform (Linux / Windows) Antigravity global PreToolUse guard:
// 1. Enforces project worker dispatch allowlist (ONLY claude, codex, antigravity).
// 2. Hard-blocks direct reading/writing/printing of GitHub App secret paths (/etc/kess-gate, orca-github-app, private-key.pem),
//    allowing ONLY a single unchained invocation of kess-gate-client.mjs (or legacy kess-gate.mjs) with status|attest.
// 3. Optionally loads local-only excluded CLI/path regex patterns from ~/.config/kess-ops/excluded-patterns.json (fail-closed on parse error).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ALLOWED_DISPATCH_AGENTS = new Set(["claude", "codex", "antigravity"]);

const ORCA_DISPATCH_RE = /\borca(?:-ide|-dev)?(?:\.exe)?\b[\s\S]*\b(?:worker-start|agent\s+launch|worktree\s+create|automations?\s+(?:create|edit)|bot\s+(?:create|run|reply|start))/i;
const AGENT_FLAG_RE = /--agent(?:=|\s+)(['"]?)([a-zA-Z0-9._-]+)\1/gi;

const GH_APP_SECRET_RE = /(?:\/etc\/kess-gate|orca-github-app|private-key\.pem|kess-engineering[^\s"'/\\]*\.pem|kess-gate-service\.mjs|KESS_APP_DIR|KESS_GATE_ROOT)/i;
const GATE_CLIENT_INVOCATION_RE = /\b(?:kess-gate-client|kess-gate)\.mjs\b/i;
const SHELL_CHAIN_RE = /[;|&><`\r\n]|\$\(/;
const ALLOWED_GATE_CMD_RE = /^\s*node(?:\.exe)?\s+(?:"[^"]*(?:^|[\\/])(?:kess-gate-client|kess-gate)\.mjs"|'[^']*(?:^|[\\/])(?:kess-gate-client|kess-gate)\.mjs'|[^\s"']*(?:^|[\\/])?(?:kess-gate-client|kess-gate)\.mjs)\s+(?:status|attest)(?:\s+[a-zA-Z0-9_./:@=\\"' -]+)?\s*$/;

function deny(reason) {
  process.stdout.write(JSON.stringify({ decision: "deny", reason }) + "\n");
  process.exit(0);
}

function allow() {
  process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
  process.exit(0);
}

function loadLocalExcludedPatterns() {
  const cfgPath = process.env.KESS_OPS_EXCLUDED_PATTERNS || path.join(os.homedir(), ".config", "kess-ops", "excluded-patterns.json");
  if (!fs.existsSync(cfgPath)) return { ok: true, patterns: [] };
  try {
    const data = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    if (!Array.isArray(data?.patterns)) {
      return { ok: false };
    }
    return { ok: true, patterns: data.patterns.map((p) => new RegExp(p, "i")) };
  } catch {
    return { ok: false };
  }
}

let raw = "";
try {
  raw = fs.readFileSync(0, "utf8");
} catch {
  deny("PreToolUse 輸入無法讀取，基於安全預設拒絕執行。");
}
if (!raw.trim()) {
  deny("PreToolUse 輸入為空，基於安全預設拒絕執行。");
}

let input;
try {
  input = JSON.parse(raw);
} catch {
  deny("PreToolUse 輸入 JSON 無法解析，基於安全預設拒絕執行。");
}

const loaded = loadLocalExcludedPatterns();
if (!loaded.ok) {
  deny("本機排除設定檔格式或規則異常，基於安全預設拒絕執行。");
}
const excludedRes = loaded.patterns;

const toolName = String(input?.toolCall?.name || "");
const args = input?.toolCall?.args || {};

// 1. Block reading/writing/editing GitHub App secret paths or local excluded private directories
const filePath = String(args.Path || args.path || args.file_path || "");
if (filePath && GH_APP_SECRET_RE.test(filePath)) {
  deny("GitHub App 私鑰技術隔離：禁止直接讀取、寫入或編輯私鑰目錄與簽章服務檔案（僅允許透過單一 kess-gate-client.mjs status/attest 執行）。");
}
if (filePath && excludedRes.some((re) => re.test(filePath))) {
  deny("私人資料隔離：禁止專案代理讀寫或引用本機排除清單內的私人目錄或資料。");
}

// 2. Inspect shell commands
if (toolName === "run_command" || args.CommandLine || args.command) {
  const cmd = String(args.CommandLine || args.command || "");

  if (ORCA_DISPATCH_RE.test(cmd)) {
    for (const m of cmd.matchAll(AGENT_FLAG_RE)) {
      const agentId = (m[2] || "").toLowerCase();
      if (!ALLOWED_DISPATCH_AGENTS.has(agentId)) {
        deny(`代理白名單阻擋：禁止透過 Orca 將專案任務或自動化派給 '${agentId}'（僅允許：claude、codex、antigravity）。`);
      }
    }
  }

  if (excludedRes.some((re) => re.test(cmd))) {
    deny("私人資料與排除代理隔離：禁止專案代理呼叫或存取本機排除清單內的對象與目錄。");
  }

  if (GH_APP_SECRET_RE.test(cmd) || GATE_CLIENT_INVOCATION_RE.test(cmd)) {
    const isSafeGate =
      !SHELL_CHAIN_RE.test(cmd) &&
      !/\/etc\/kess-gate|private-key\.pem|app\.json|policy\.json|backups|kess-gate-service\.mjs/i.test(cmd) &&
      ALLOWED_GATE_CMD_RE.test(cmd);
    if (!isSafeGate) {
      deny("GitHub App 私鑰技術隔離：禁止直接存取私鑰目錄、設定檔或在簽發指令串接其他命令。");
    }
  }
}

allow();
