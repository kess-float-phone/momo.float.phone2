---
name: float-quota-dispatch
description: Float 動態模型與訂閱額度管理、顯式派工與防空轉紀律。每次派工前核對額度與白名單，避免誤承 Bot 預設高階模型、重複派工或雙重寫入。
---

# Float 動態模型、額度管理與防空轉派工

## 代理白名單（技術強制）
- 僅允許：`claude`、`codex`、`antigravity`（由 `scripts/ops/hooks/agent-allowlist-guard.mjs` 於 `PreToolUse` 攔截）。
- 個人專屬 AI 顧問永久排除於自動派工、備援、監控、摘要與排程之外。

## 派工前必做
1. **查即時額度**：執行 `orca account list --json`，核對 5 小時與每週使用率及重置時間。
   - 週使用率 **>= 70%** 或 5 小時 **>= 75%**：提前降耗或改派。
   - 週使用率 **>= 85%**：暫停該帳號非必要派工，等額度恢復再評估。
   - **禁止擅自啟用額外付費 API、超額計費或購買點數**。
2. **確認單一寫入主責**：執行 `orca orchestration worker-list --json`，確保同時**最多只有一名 Claude 寫入者**；改派任務前必先停止舊工作者，防止額度重置自動續做造成雙重寫入。

## 顯式派工與模型分級
- 每次 `worker-start` **必須明確帶齊 `--agent`、`--model`、`--effort`**（避免 Bot 子工作者預設繼承 Bot 自身的 `antigravity / gemini-4-neon / high`）：
  - 簡單查詢／文件整理：輕量模型（`claude-haiku-5-5`、`gpt-6.2-sol`）。
  - 一般開發／測試：中階模型＋中等推理（`claude-sonnet-5-6` / `medium`）。
  - 核心架構／記憶引擎／隱私安全／高難度除錯／獨立審查：高階模型＋高推理（開發 `claude-opus-5-6` / `high`；審查 `gpt-6.3-astra` / `high`）。
- 派工後必以 `orca orchestration dispatch-show` 或 `worker-show` 核對實際生效帳號、完整模型 ID、推理強度與工作樹，並記錄於 GitHub PR／日誌。

## 防空轉與防循環
- 派工後**結束當輪**，交由 Orca 原生喚醒；禁止頻繁輪詢或無意義等待。
- 同一任務的退回修正優先用 `orca orchestration send` 沿用原工作者。
- 每個 PR 僅設一名監看責任人，使用 `scripts/ops/gh-watch-pr.sh` 同時監看檢查完成、狀態變更與合併衝突。
- 能用 RTK（已掛載於 Claude／Codex PreToolUse）、CI、本地確定性腳本完成的檢查，不浪費模型重複執行。
