#!/usr/bin/env node
// Cross-platform (Linux / Windows) PreToolUse technical guard for Claude Code (#1/#2) and Codex:
// Hard-blocks ALL access to GitHub App secret paths/sockets/keys and shell invocation of kess-gate executables,
// while allowing read-only source inspection of public repo scripts under scripts/ops/kess-gate/.
// Optionally loads local-only excluded CLI/path regex patterns from ~/.config/kess-ops/excluded-patterns.json (fail-closed on parse error).
// Uses standard exit code 2 + stderr denial (supported by both Claude Code and Codex).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const GH_APP_SECRET_RE = /(?:\/etc\/kess-gate|\/run\/kess-gate|orca-github-app|private-key\.pem|kess-engineering[^\s"'/\\]*\.pem|KESS_APP_DIR|KESS_GATE_ROOT|KESS_GATE_SOCKET|KESS_GATE_PIPE)/i;
const GATE_EXEC_RE = /\bnode(?:\.exe)?\b[\s\S]*\bkess-gate(?:-(?:service|client))?\.mjs\b/i;

function deny(reason) {
  process.stderr.write(`${reason}\n`);
  process.exit(2);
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

function collectStrings(val, out = []) {
  if (typeof val === "string") {
    out.push(val);
  } else if (Array.isArray(val)) {
    for (const item of val) collectStrings(item, out);
  } else if (val && typeof val === "object") {
    for (const v of Object.values(val)) collectStrings(v, out);
  }
  return out;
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

let event;
try {
  event = JSON.parse(raw);
} catch {
  deny("PreToolUse 輸入 JSON 無法解析，基於安全預設拒絕執行。");
}

const loaded = loadLocalExcludedPatterns();
if (!loaded.ok) {
  deny("本機排除設定檔格式或規則異常，基於安全預設拒絕執行。");
}
const excludedRes = loaded.patterns;

const strings = collectStrings(event.tool_input ?? event.toolCall?.args ?? event);
for (const s of strings) {
  if (GH_APP_SECRET_RE.test(s) || GATE_EXEC_RE.test(s)) {
    deny("GitHub App 私鑰技術隔離：開發與審查代理（Claude / Codex）嚴禁存取私鑰目錄、Socket 或執行 kess-gate 簽發指令。");
  }
  if (excludedRes.some((re) => re.test(s))) {
    deny("私人資料隔離：開發與審查代理嚴禁存取本機排除清單內的私人目錄或指令。");
  }
}

process.exit(0);
