# CLAUDE.md

Float（momo.float.phone2）的代理工作規則。只管本 repo；糯米（SullyOS）的規則、進度與程式不在這裡改。

- 主模型不自行切換。唯讀的搜尋、日誌、例行檢查交 `scout`（Haiku）；需求明確、邊界獨立的實作與測試切片可交 `builder`（Sonnet），交辦寫齊需求與驗收條件，由主工作整合驗收（定義在 `.claude/agents/`）。
- 每完成一個功能切片就更新 `docs/evan-progress.md`，不靠剩餘額度判斷何時存檔。
- 不做全庫掃描、重複審查與空轉等待；詳細規格放 `docs/`，用到才讀。
- `main` 受保護：開分支、發 PR 再合併，不直推、不強推。
