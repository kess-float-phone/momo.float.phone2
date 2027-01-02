---
name: float-privacy-gate
description: Float 公開倉庫隱私安全檢查、Codex 獨立審查與 GitHub App 強制品質關卡作業流程。
---

# Float 隱私檢查與強制品質關卡

## 公開倉庫與資料安全紅線
- `kess-float-phone/momo.float.phone2` 為**公開倉庫**：推送、開 PR、撰寫文件與記憶前，必檢不得包含私鑰、金鑰、Token、憑證、個人信箱（提交必用 GitHub noreply 信箱）、真實姓名、私人對話、角色卡、世界書、未授權非公開字型或本機私人路徑。
- 記憶與隱私過濾必從共用入口（`lib/memory-access.ts`）處理，並驗證生成、儲存、整理、檢索、注入、更新、復原完整流程，禁止任何路徑漏出私密記憶。
- **個人專屬 AI 顧問隔離**：嚴禁將專案任務、審查、監控或備援派給個人專屬顧問，亦嚴禁讀寫其私人資料目錄。

## 既有自動化關卡（引用倉庫 `scripts/qa/gate/`，Linux／Windows 通用）
- `check-all`（GitHub Actions）：規則（含 PR 6 欄清單、更新紀錄 `news.mjs`、共用架構與防測試弱化 `arch.mjs`、公開隱私 `privacy.mjs`）、提示詞健康、型別、四時區全套測試、打包。
- `check-ui`（GitHub Actions）：`ui-rules`、`type-scale`、`surfaces`、`ui-audit` 8 分片量測。
- `check-review`（受保護 GitHub App）＋至少 1 名獨立核准：由 `float-main-protection` Ruleset（`bypass_actors: []`）強制執行，新提交自動使舊核准失效。

## 獨立審查與簽發流程
1. 開發者（Claude Code）僅於獨立分支提交，**不得接觸 GitHub App 私鑰或自行核准／合併**；PR 說明必先補齊 `.github/pull_request_template.md` 6 欄再推送（因 `edited` 事件會重跑 `check-all`）。
2. 派工 **Codex（`gpt-6.3-astra / high`）** 執行唯讀獨立審查，覆核結論須載明精確 40 碼 `head.sha`、已驗證項目與未驗證項目；通過結論請寫「覆核結論：通過」與「無需修改、可放行」（避免正文出現容易誤觸關鍵字解析的詞彙）。
3. 確認三代理 `PreToolUse` Hook 與 Linux 系統層私鑰服務隔離有效，且 Codex 回報通過並對應最新 `head.sha` 後，透過無特權客戶端 `node scripts/ops/kess-gate/kess-gate-client.mjs attest --repo kess-float-phone/momo.float.phone2 --pr <編號> --codex-dispatch <ctx_...> --verdict pass --auto-merge` 簽發 `check-review` 與 `[bot] APPROVE`。
4. 若為退回修正，送 `--verdict request_changes` 並沿用原工作者修補後重審；嚴禁跳過、刪除或放寬測試與基準。
