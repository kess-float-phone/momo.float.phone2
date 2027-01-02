#!/usr/bin/env bash
# Cross-platform POSIX PR watcher (Linux / macOS / Git Bash).
# Subscribes to check_suite completion (pass OR fail), PR state change (merge/close), AND merge conflicts
# so CI failures wake the commander immediately instead of timing out silently.
# Note: gh event listen exits after the first event by default; inspect `gh pr checks <n>` / `gh pr view <n>`
# after each wake-up and re-run this script if checks are still pending, or pass --follow as the 4th argument.
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <pr-number> [timeout, default 25m] [owner/repo] [--follow]" >&2
  exit 1
fi

PR_NUM="$1"
TIMEOUT="${2:-25m}"
REPO="${3:-kess-float-phone/momo.float.phone2}"
EXTRA_FLAG="${4:-}"

if [ "${EXTRA_FLAG}" = "--follow" ]; then
  exec gh event listen \
    --follow \
    --resource "https://github.com/${REPO}/pull/${PR_NUM}" \
    --event "com.github.pull_request.check_suite.status.changed.v1,com.github.pull_request.state.changed.v1,com.github.pull_request.merge_conflict.v1" \
    --timeout "${TIMEOUT}"
fi

exec gh event listen \
  --resource "https://github.com/${REPO}/pull/${PR_NUM}" \
  --event "com.github.pull_request.check_suite.status.changed.v1,com.github.pull_request.state.changed.v1,com.github.pull_request.merge_conflict.v1" \
  --timeout "${TIMEOUT}"
