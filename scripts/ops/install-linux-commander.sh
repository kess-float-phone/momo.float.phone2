#!/usr/bin/env bash
# Idempotent Linux commander setup & verification script (Google Cloud Linux / Oracle Cloud Linux).
# Links/installs the 6 Float commander skills into a Bot directory, validates script syntax and hooks,
# and verifies required CLI tools — ZERO secrets, ZERO credentials copied.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BOT_DIR="${1:-${ORCA_BOT_DIR:-$HOME/.orca/bots/float}}"
ORCA_BIN="${ORCA_CLI_COMMAND:-}"

if [ -z "${ORCA_BIN}" ]; then
  if command -v orca-ide >/dev/null 2>&1; then
    ORCA_BIN="orca-ide"
  elif command -v orca >/dev/null 2>&1; then
    ORCA_BIN="orca"
  else
    ORCA_BIN=""
  fi
fi

echo "=== Float Linux Commander Setup & Self-Check ==="
echo "Repo root : ${REPO_ROOT}"
echo "Bot dir   : ${BOT_DIR}"
echo "Orca CLI  : ${ORCA_BIN:-<not found in PATH>}"

echo ""
echo "[1/5] Installing/updating 6 commander skills into ${BOT_DIR}/skills/"
mkdir -p "${BOT_DIR}/skills"
SKILL_COUNT=0
for skill_dir in "${REPO_ROOT}"/docs/commander/skills/*; do
  if [ -f "${skill_dir}/SKILL.md" ]; then
    name="$(basename "${skill_dir}")"
    mkdir -p "${BOT_DIR}/skills/${name}"
    cp -f "${skill_dir}/SKILL.md" "${BOT_DIR}/skills/${name}/SKILL.md"
    SKILL_COUNT=$((SKILL_COUNT + 1))
    echo "  OK skill: ${name}"
  fi
done
if [ "${SKILL_COUNT}" -ne 6 ]; then
  echo "  FAIL expected 6 skills, installed ${SKILL_COUNT}" >&2
  exit 1
fi

echo ""
echo "[2/5] Checking Node.js syntax of cross-platform hooks & gate scripts"
for js in \
  "${REPO_ROOT}/scripts/ops/hooks/agent-allowlist-guard.mjs" \
  "${REPO_ROOT}/scripts/ops/hooks/worker-secret-guard.mjs" \
  "${REPO_ROOT}/scripts/ops/kess-gate/kess-gate-service.mjs" \
  "${REPO_ROOT}/scripts/ops/kess-gate/orca-review.mjs" \
  "${REPO_ROOT}/scripts/ops/kess-gate/kess-gate-client.mjs"; do
  node --check "${js}"
  echo "  OK syntax: ${js#${REPO_ROOT}/}"
done

echo ""
echo "[3/5] Self-testing PreToolUse guard hooks (allowlist + secret block)"
DENY_NON_ALLOW="$(printf '{"toolCall":{"name":"run_command","args":{"CommandLine":"orca orchestration worker-start --agent custom-other"}}}' | node "${REPO_ROOT}/scripts/ops/hooks/agent-allowlist-guard.mjs")"
ALLOW_CLAUDE="$(printf '{"toolCall":{"name":"run_command","args":{"CommandLine":"orca orchestration worker-start --agent claude --model claude-sonnet-5-6 --effort medium"}}}' | node "${REPO_ROOT}/scripts/ops/hooks/agent-allowlist-guard.mjs")"
DENY_KEY="$(printf '{"toolCall":{"name":"read_file","args":{"Path":"/etc/kess-gate/private-key.pem"}}}' | node "${REPO_ROOT}/scripts/ops/hooks/agent-allowlist-guard.mjs")"

echo "${DENY_NON_ALLOW}" | grep -q '"decision":"deny"' || { echo "  FAIL allowlist did not block non-allowlist agent" >&2; exit 1; }
echo "${ALLOW_CLAUDE}" | grep -q '"decision":"allow"' || { echo "  FAIL allowlist did not allow claude" >&2; exit 1; }
echo "${DENY_KEY}" | grep -q '"decision":"deny"' || { echo "  FAIL guard did not block private-key.pem" >&2; exit 1; }

set +e
printf '{"tool_input":{"command":"cat /etc/kess-gate/private-key.pem"}}' | node "${REPO_ROOT}/scripts/ops/hooks/worker-secret-guard.mjs" >/dev/null 2>&1
WORKER_DENY_RC=$?
printf '{"tool_input":{"command":"git status"}}' | node "${REPO_ROOT}/scripts/ops/hooks/worker-secret-guard.mjs" >/dev/null 2>&1
WORKER_ALLOW_RC=$?
set -e

[ "${WORKER_DENY_RC}" -eq 2 ] || { echo "  FAIL worker-secret-guard expected exit 2, got ${WORKER_DENY_RC}" >&2; exit 1; }
[ "${WORKER_ALLOW_RC}" -eq 0 ] || { echo "  FAIL worker-secret-guard expected exit 0, got ${WORKER_ALLOW_RC}" >&2; exit 1; }
echo "  OK hook self-tests passed (5/5)"

echo ""
echo "[4/5] Checking required CLI toolchain, node:sqlite & GitHub event listen support"
for bin in node git gh; do
  if command -v "${bin}" >/dev/null 2>&1; then
    echo "  OK ${bin}: $(command -v "${bin}")"
  else
    echo "  MISSING ${bin}" >&2
    exit 1
  fi
done
node -e 'import("node:sqlite").then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); })'
echo "  OK node:sqlite importable"
if gh auth status >/dev/null 2>&1; then
  echo "  OK gh auth status"
else
  echo "  WARN gh not logged in yet (owner must run gh auth login on this host)"
fi
if gh event listen --help >/dev/null 2>&1; then
  echo "  OK gh event listen available"
else
  echo "  WARN gh event listen unavailable (check gh CLI version / extension)"
fi
if command -v rtk >/dev/null 2>&1; then
  echo "  OK rtk: $(command -v rtk)"
else
  echo "  WARN rtk not installed (optional token-saving hook)"
fi
if [ -n "${ORCA_BIN}" ]; then
  echo "  OK orca CLI: $(command -v "${ORCA_BIN}")"
else
  echo "  WARN orca CLI not found in PATH"
fi

echo ""
echo "[5/5] Summary & Next Hook Wiring Paths"
echo "  Gemini PreToolUse hook : node ${REPO_ROOT}/scripts/ops/hooks/agent-allowlist-guard.mjs"
echo "  Claude/Codex hook      : node ${REPO_ROOT}/scripts/ops/hooks/worker-secret-guard.mjs"
echo "  Gate systemd example   : ${REPO_ROOT}/scripts/ops/kess-gate/kess-gate.service.example"
echo "  Handover manual        : ${REPO_ROOT}/docs/commander/handover-20270102.md"
echo "=== DONE ==="
