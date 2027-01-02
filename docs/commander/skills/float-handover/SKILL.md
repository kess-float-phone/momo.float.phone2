---
name: float-handover
description: Float 專案冷啟動接手與跨會話恢復。在開啟新聊天、切換代理、正式交接或需快速核對最新進度時使用；直接讀取倉庫單一真實來源，禁止整庫重掃。
---

# Float 專案接手（單一真實來源）

## 接手前必確認
- **單一指揮原則**：確認沒有其他總指揮正在並行派工或寫入，避免雙重寫入與重複部署。
- **單一真實來源**（於 Float 倉庫根目錄按順序唯讀，跨平台相對路徑、不重複掃描整座倉庫）：
  1. `CLAUDE.md`
  2. `docs/decisions.md`
  3. `docs/commander/handover-20270102.md`
  4. `docs/evan-progress.md`（頂端最新進度區）
  5. `.claude/skills/float-ui-check/SKILL.md`

## 即時外部狀態核對（確定性指令，Linux／Windows 通用）
1. 進行中 PR 與最新 `main`：
   - `git fetch origin && git log -n 5 --oneline origin/main`
   - `gh pr list --repo kess-float-phone/momo.float.phone2 --state open --json number,title,headRefName,isDraft,mergeStateStatus`
2. 即時訂閱額度與運行中工作者：
   - `orca account list --json`
   - `orca orchestration worker-list --json`
3. GitHub App 強制關卡狀態：於 Linux 主機完成系統層私鑰隔離後，透過 `node scripts/ops/kess-gate/kess-gate-client.mjs status --repo kess-float-phone/momo.float.phone2` 唯讀查詢（絕不直接讀取私鑰檔案）。

## 永久禁令
- 草稿 PR `#521`、`#522` 僅供歷史交接參考，**永久禁止合併**；`#522` 第六節第 1 條雙帳號設計永久作廢。
- 不建立多套互相矛盾的管理文件；進度與技術明細留在 GitHub PR 與倉庫文件，Bot 記憶只保留精簡長期決策。
- 不觸碰無關專案、不改無關全域設定、不自動開立雲端主機、不讀取任何私人顧問目錄。
