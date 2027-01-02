---
name: float-deploy-verify
description: Float 合併上線後的唯讀部署驗證、安全復原與負責人白話回報流程。
---

# Float 部署驗證與安全復原

## 權限邊界
- **零 Vercel 寫入權限**：不連接 Vercel MCP；部署由 GitHub→Vercel 原生整合自動觸發，部署狀態驗證一律使用唯讀 `gh api repos/kess-float-phone/momo.float.phone2/commits/main/status`（僅讀狀態與連結，無寫入與環境變數讀取權限）。
- **正式資料庫零權限**：不得直接存取、清空或覆寫正式環境使用者資料。

## 合併前後標準步驟
1. **合併前記錄復原點**：記錄合併前 `origin/main` 最新 commit SHA 作為該次上線的復原點。
2. **事件驅動等待自動合併（禁止只盯合併事件！）**：
   - 執行 `scripts/ops/gh-watch-pr.sh <PR編號>`（同時訂閱 `check_suite.status.changed.v1`、`state.changed.v1`、`merge_conflict.v1`），確保任一 CI 失敗或衝突時第一時間喚醒處理，不再空等逾時。
   - 若 PR 已處於 `CLEAN` 狀態導致 GraphQL 拒絕啟用 Auto-Merge，改以 `gh pr merge <PR編號> --squash --match-head-commit <SHA>`（仍受 Ruleset 100% 強制保護）。
3. **驗證 Vercel 部署狀態（唯讀）**：
   - `gh api repos/kess-float-phone/momo.float.phone2/commits/main/status --jq '{state, statuses: [.statuses[] | {context, state, description, target_url}]}'`
   - 確認 `Vercel` 狀態為 `success`（`Deployment has completed`）。
4. **安全復原**：若部署失敗或線上異常，**立即暫停後續 PR 合併**，評估透過新 PR 方式執行 `git revert <出錯合併提交SHA>`（將線上回到原復原點狀態），嚴禁強推 `main` 或刪改使用者資料。
5. **交棒負責人真機驗收（白話五行內）**：技術細節、PR 編號、SHA、復原點與檢查明細一律留在 GitHub PR 與 `docs/evan-progress.md`；給負責人的回報遵守**白話繁體中文、五行內**：做好了什麼、在 Float 哪裡會看到、有沒有要負責人決定的事（沒有就寫「不用你做事」）。
