#!/usr/bin/env node
// Cross-platform (Linux Unix Socket + Windows Named Pipe) unprivileged client for OS-isolated KessGateService.
// Holds ZERO keys, ZERO tokens, ZERO admin rights.
import http from "node:http";

const DEFAULT_SOCKET = process.platform === "win32" ? "\\\\.\\pipe\\kess-gate-v1" : "/run/kess-gate/gate.sock";
const SOCKET_PATH = process.env.KESS_GATE_SOCKET || process.env.KESS_GATE_PIPE || DEFAULT_SOCKET;

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}
function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function postSocket(endpoint, payload) {
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(payload);
    const req = http.request(
      {
        socketPath: SOCKET_PATH,
        path: endpoint,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(raw),
        },
        timeout: 30000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode, data: JSON.parse(text) });
          } catch {
            resolve({ status: res.statusCode, data: { raw: text } });
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error("Socket request timed out"));
    });
    req.write(raw);
    req.end();
  });
}

async function main() {
  const cmd = process.argv[2];
  if (cmd === "status") {
    const repo = arg("repo");
    if (!repo) {
      console.error("Usage: kess-gate-client.mjs status --repo <owner/repo>");
      process.exit(1);
    }
    const r = await postSocket("/v1/status", { repo });
    console.log(JSON.stringify(r.data, null, 2));
    process.exit(r.status === 200 && r.data?.ok === true ? 0 : 2);
  }
  if (cmd === "attest") {
    const repo = arg("repo");
    const pr = Number(arg("pr"));
    const codexDispatch = arg("codex-dispatch");
    const verdict = arg("verdict");
    const autoMerge = hasFlag("auto-merge");
    if (!repo || !pr || !codexDispatch || !verdict) {
      console.error("Usage: kess-gate-client.mjs attest --repo <owner/repo> --pr <n> --codex-dispatch <ctx_...> --verdict <pass|request_changes> [--auto-merge]");
      process.exit(1);
    }
    const r = await postSocket("/v1/attest", { repo, pr, codexDispatch, verdict, autoMerge });
    console.log(JSON.stringify(r.data, null, 2));
    process.exit(r.status === 200 && r.data?.ok === true ? 0 : 2);
  }
  console.error("Unknown command. Allowed: status, attest");
  process.exit(1);
}

main().catch((err) => {
  console.error(`[kess-gate-client] ERROR: ${err.message}`);
  process.exit(2);
});
