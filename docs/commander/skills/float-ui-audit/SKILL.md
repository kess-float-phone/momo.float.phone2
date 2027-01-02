---
name: float-ui-audit
description: Float 介面與字型驗收技能。直接引用倉庫既有 float-ui-check 規範與自動化工具，保護有意識的明體／黑體／數字字型混用與懸浮球原設計，禁止另建第二套檢查。
---

# Float 介面驗收（引用既有工具與規範）

## 權威規範（不重複維護，以倉庫相對路徑為準）
- 完整規則、設計準則與禁改區一律以 Float 倉庫為準：
  - `.claude/skills/float-ui-check/SKILL.md`
  - `styles/art-fonts.css`
  - `styles/tokens.css`

## Float 設計保護紅線
- **保留原始混用字型設計**：Float 刻意混用明體、黑體與專用數字字型（如 `Float Art Digits*` 疊加中文主字型），嚴禁全面統一成單一字型或把合法混搭判錯。
- **保留懸浮球原設計**：懸浮球閒置貼邊藏一半（`data-tucked` 且球心貼邊）是負責人刻意設計，**不可改動元件行為**；畫面檢查只精準排除此狀態，非閒置或其他任何元素超出畫面照常攔截。
- **保留使用者自訂能力**：不得誤判自訂字體（`[data-custom-font]`）、字體模式（`[data-type-mode]`）、字重（`[data-font-weight]`）、美化包與深淺模式。
- **雙寬度、雙模式、雙掛載**：持續驗收 320px / 390px 寬度、淺色 / 深色模式，以及桌機 `.phone-shell` 與手機 `<body>` 掛載。

## 既有驗收工具（直接沿用，禁止重複安裝）
- 靜態樣式、字級與頁面覆蓋檢查：
  - `node scripts/qa/ui-rules.cjs --check`
  - `node scripts/qa/type-scale.cjs --check`
  - `node scripts/qa/ui/surfaces.cjs --check`
  - `npm run check:tw`
- 驗收自測（正反案例）：
  - `node scripts/qa/ui/self-test.cjs`
- 相關單元測試：
  - `npx tsx --test tests/memory/ui-rules.test.ts tests/memory/type-scale.test.ts tests/memory/ui-audit-judge.test.ts`
- 瀏覽器畫面量測：本機僅針對受影響頁面小範圍快測（**不在本機跑超慢的整台 700 頁量測**）；完整 8 分片整機量測一律交由 GitHub Actions `check-ui`（`.github/workflows/ui-check.yml`）執行。

## 誠實回報
- 明確分開標註：靜態檢查、Playwright 模擬器量測、以及尚未執行之 **iPhone 實機目視驗收**；未實測項目絕不宣稱通過。
