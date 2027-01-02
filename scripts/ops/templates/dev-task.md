# 開發工作者派工範本（Claude Code，單一寫入主責）

請在指定獨立工作區與分支作業，先閱讀 `CLAUDE.md` 與 `docs/decisions.md`：

## 一、任務目標與背景
- 目標：<一句話說明要解決的根因與預期行為>
- 影響範圍：<受影響檔案、共用層與所有呼叫端>

## 二、架構與實作要求
1. 動手前先盤點完整資料流與所有入口，在共用層一次根治，禁止硬編碼個案、堆疊特例或複製第二套邏輯。
2. 優先用結構化屬性與來源資料傳遞狀態（禁止單靠標點、文字相似度、段落標題判斷）。
3. 保留既有使用者資料、相容性、Float 明體／黑體／數字字型混用、懸浮球閒置貼邊藏一半原設計與既有禁改區。
4. 若有使用者看得到的改變，更新 `data/whats-new.json`（置頂新版本號與當日 `date`、前 6 行彈窗有實質可見文字，保留既有歷史）。

## 三、必須附帶的自動化回歸測試與本機驗證
- 新增永久自動化回歸測試：修前必敗、修後必過，驗證最終實際輸出並附陽性對照（禁止 `.skip`、`.only`、`.todo` 或削弱既有斷言）。
- 本機提交前必跑：
  - 相關單元測試（`npx tsx --test ...`）
  - `node scripts/qa/gate/arch.mjs --base origin/main`
  - `node scripts/qa/gate/privacy.mjs --base origin/main`
  - `npx tsc --noEmit`、`npm run check:tw`、`npm run build`
  - 若改動介面或樣式：加跑 `node scripts/qa/ui-rules.cjs --check`、`node scripts/qa/type-scale.cjs --check`、`node scripts/qa/ui/surfaces.cjs --check`、`node scripts/qa/ui/self-test.cjs`（**不在本機跑整台 700 頁量測，留給 Linux CI 8 分片**）

## 四、嚴格限制與回報格式
- 禁止 `git push`、禁止改動 `main`、禁止合併 PR、禁止讀取私鑰或無關目錄、禁止寫入任何真實金鑰或個資。
- 確認工作區乾淨、僅本機提交後回報：新 commit SHA、根因與修法摘要、已跑驗證結果與未驗證項目（真機／真模型／雲端 CI）。
