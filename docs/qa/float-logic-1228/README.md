# 小手機邏輯查核 · 給 Evan

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　[1,098 檔閱讀清單](40-shell-coverage.md)　[測試與重跑方式](40-shell-suites.md)

**40 組，聊天拆成私聊、群聊。** 依指定順序逐組讀完元件和 lib，核對呼叫端、寫入、回讀及失敗時的處理。原版閱讀紀錄與 main 後續變更合計涵蓋 `components/` 和 `lib/` 的 1,098 個檔案、376,274 行。版本補讀有 26 份，含私聊和群聊。只新增與更新 QA 報告及測試，未改產品或合併。

|測例|通過|已重現|懷疑|舊預期失效|
|---:|---:|---:|---:|---:|
|5,565|2,590|1,705|1,269|1|

已重現中，高 469、中 1,009、低 227。高包含錯帳、誤刪、給錯人或失去主要操作能力。中為功能或資料不一致。低多為顯示與格式。這是針對風險挑選的測例。同一原因、不同邊界和兩種模式各自計數，沒有按根因去重。這個比例不能用來估計一般操作出錯的機率。

## 建議優先驗的路徑

1. **不要把拒絕或收回記成同意。** [記憶 MX17、18](02-memory-open.md) 在整理期間撤回「好」或改為「我不要」，邀約還在，系統仍寫入答應接送。[在場 IZ06–12](21-interview-open.md) 把對另一件事的同意套回已拒絕的提議。請讓每筆承諾保留說話者、提議和答覆的來源編號，寫入前重讀答覆與編輯版本。
2. **同名和換身分要分清楚。** [群聊 GX03、04](01-group-open.md) 群外角色的全形標頭可能併到甲的話。[脆 TZ02–04](29-threads-open.md) 不同帳號同名，連結後仍把舊貼文當成現在這個人的近況。群組解析、記憶、接聽與付款應用穩定編號，找不到對應就保留待確認狀態。
3. **不要送出已刪的資訊。** [日記 DX01](06-diary-open.md) 已撤回的舊地址仍能觸發世界書。[閱讀 QZ21、23、24](22-reading-open.md) 重試沿用舊筆記，預覽也可能漏掉實送的個人筆記。建議在最後送出前依照現有可見範圍重建資料，預覽也共用同一份內容。
4. **保留草稿，只還原這次變更。** [私聊 V01、02、04、P95](01-private-open.md) 換版判斷用不同時區的字串，重新生成失敗會還原另一封剛刪除的信，外掛取消送出可能吃掉草稿。[共創 WZ05–08](25-cocreate-open.md) 兩種模式重寫失敗後再送可能改掉原文。
5. **扣款與退款依交易編號判重。** [錢包 WY01、02](04-wallet-open.md) 同一筆退款掉出 300 筆可見歷史後，另一份副本能再退 5 元。同單兩張待付也能重複扣款。[購物 SZ01–03](16-shopping-open.md) 負號、數量和錯誤千分位會被讀為正價。
6. **兩種模式都要能完成操作。** [漫卷 VN41、42](23-vn-open.md) 長選單首項滑不回來。[工坊 QW01、02](37-qa-open.md) 小畫面捲到底仍按不到儲存。[桌面 SH33–36、51–52](40-shell-open.md) 滿頁拖入項目會消失，編輯時點悄悄話設定會被攔截。

## 角色回覆與記憶

人設與口吻請先看 [P141、142](01-private-open.md)，世界書比對看同頁 P261、262、351。建議用一份固定角色卡，分別給它閒聊、衝突、說反話、改口和收回的對話。逐輪記錄命中條目、選入記憶、組裝出的訊息、最後寫回內容。能從紀錄找出角色為何記錯之後，再盲測回覆是否自然。先前群聊私下摘要、同名分送、私人內容觸發共用世界書與收回後整理的 G11、12、15、47 在新版均通過，請保留這些對照。

## App 索引

點 App 看本次仍失敗的測試。每頁分開列已重現和懷疑，編號連測試，情境連原步驟和結果，右欄連程式行。逐查頁包含輸入、日期、清單、時機、條件、金額和次數、一致性、可見範圍、失敗處理及各組限制。補讀頁保留版本變更和舊測試轉為通過的紀錄。較早頁面的統計只適用當時版本。

|組別|App 與失敗測試|測例|通過|重現|其中高|懷疑|紀錄|
|---|---|---:|---:|---:|---:|---:|---|
|01|[私聊](01-private-open.md)|479|434|38|2|7|[九項逐查](01-private-manual.md) · [版本補讀](01-private-delta.md) · [#409 回歸](01-private-recheck.md) · [逐檔](01-private-files.md) · [共用更新](01-chat-manual.md)|
|01|[群聊](01-group-open.md)|75|67|6|0|2|[九項逐查](01-group-manual.md) · [版本補讀](01-group-delta.md) · [#409 回歸](01-group-recheck.md)|
|02|[記憶](02-memory-open.md)|215|189|19|11|7|[九項逐查](02-memory-manual.md) · [版本補讀](02-memory-delta.md) · [#409 回歸](02-memory-recheck.md)|
|03|[記帳](03-ledger-open.md)|48|43|3|0|2|[九項逐查](03-ledger-manual.md) · [版本補讀](03-ledger-delta.md) · [#409 回歸](03-ledger-recheck.md)|
|04|[錢包](04-wallet-open.md)|68|53|9|3|6|[九項逐查](04-wallet-manual.md) · [版本補讀](04-wallet-delta.md) · [#409 回歸](04-wallet-recheck.md)|
|05|[日曆與行程](05-calendar-open.md)|108|77|9|4|22|[九項逐查](05-calendar-manual.md) · [版本補讀](05-calendar-delta.md)|
|06|[日記](06-diary-open.md)|83|50|7|4|26|[九項逐查](06-diary-manual.md) · [版本補讀](06-diary-delta.md)|
|07|[時光信](07-letters-open.md)|89|51|7|3|30|[九項逐查](07-letters-manual.md) · [版本補讀](07-letters-delta.md)|
|08|[朋友圈](08-moments-open.md)|86|65|4|1|17|[九項逐查](08-moments-manual.md) · [版本補讀](08-moments-delta.md)|
|09|[攻略本](09-strategy-open.md)|76|54|10|5|12|[九項逐查](09-strategy-manual.md) · [版本補讀](09-strategy-delta.md)|
|10|[劇情](10-story-open.md)|141|91|18|7|32|[九項逐查](10-story-manual.md) · [版本補讀](10-story-delta.md)|
|11|[設定](11-settings-open.md)|338|298|25|8|15|[九項逐查](11-settings-manual.md) · [版本補讀](11-settings-delta.md)|
|12|[角色與世界書](12-character-open.md)|100|87|7|3|6|[九項逐查](12-character-manual.md) · [版本補讀](12-character-delta.md)|
|13|[專注](13-focus-open.md)|41|21|2|0|18|[九項逐查](13-focus-manual.md) · [版本補讀](13-focus-delta.md)|
|14|[背單字](14-vocab-open.md)|47|28|4|0|15|[九項逐查](14-vocab-manual.md) · [版本補讀](14-vocab-delta.md)|
|15|[包裹](15-package-open.md)|60|37|3|1|20|[九項逐查](15-package-manual.md) · [版本補讀](15-package-delta.md)|
|16|[購物](16-shopping-open.md)|145|43|57|3|45|[九項逐查](16-shopping-manual.md) · [版本補讀](16-shopping-delta.md)|
|17|[音樂](17-music-open.md)|106|21|53|0|32|[九項逐查](17-music-manual.md) · [版本補讀](17-music-delta.md)|
|18|[查手機](18-checkphone-open.md)|333|292|16|3|25|[九項逐查](18-checkphone-manual.md) · [版本補讀](18-checkphone-delta.md)|
|19|[夢境劇場](19-dreams-open.md)|76|24|27|1|25|[九項逐查](19-dreams-manual.md) · [版本補讀](19-dreams-delta.md)|
|20|[棲所](20-dwelling-open.md)|93|27|42|7|24|[九項逐查](20-dwelling-manual.md) · [版本補讀](20-dwelling-delta.md)|
|21|[在場](21-interview-open.md)|115|94|14|9|7|[九項逐查](21-interview-manual.md) · [版本補讀](21-interview-delta.md)|
|22|[閱讀](22-reading-open.md)|216|114|47|13|55|[九項逐查](22-reading-manual.md) · [版本補讀](22-reading-delta.md)|
|23|[漫卷](23-vn-open.md)|204|28|105|38|71|[九項逐查](23-vn-manual.md) · [版本補讀](23-vn-delta.md)|
|24|[冒險](24-map-open.md)|159|17|87|26|55|[九項逐查](24-map-manual.md)|
|25|[共創](25-cocreate-open.md)|184|27|95|58|62|[九項逐查](25-cocreate-manual.md) · [版本補讀](25-cocreate-delta.md)|
|26|[遊戲](26-game-open.md)|226|22|113|31|91|[九項逐查](26-game-manual.md)|
|27|[獨家特調](27-mixology-open.md)|229|20|139|32|70|[九項逐查](27-mixology-manual.md)|
|28|[小紅書](28-xiaohongshu-open.md)|130|20|66|16|44|[九項逐查](28-xiaohongshu-manual.md)|
|29|[脆](29-threads-open.md)|113|28|40|16|45|[九項逐查](29-threads-manual.md) · [版本補讀](29-threads-delta.md)|
|30|[熱點](30-hotnews-open.md)|76|17|32|6|27|[九項逐查](30-hotnews-manual.md)|
|31|[現實世界](31-realworld-open.md)|110|16|56|16|38|[九項逐查](31-realworld-manual.md)|
|32|[現實橋](32-bridge-open.md)|109|11|62|21|36|[九項逐查](32-bridge-manual.md)|
|33|[築境](33-world-open.md)|87|13|46|18|28|[九項逐查](33-world-manual.md)|
|34|[應用市場與匯入應用](34-market-open.md)|179|29|89|30|61|[九項逐查](34-market-manual.md)|
|35|[資源集市](35-hub-open.md)|82|11|39|16|32|[九項逐查](35-hub-manual.md)|
|36|[資源庫](36-resources-open.md)|40|9|20|4|11|[九項逐查](36-resources-manual.md)|
|37|[工坊](37-qa-open.md)|129|15|88|18|26|[九項逐查](37-qa-manual.md)|
|38|[桌面小助手](38-mascot-open.md)|160|17|90|26|53|[九項逐查](38-mascot-manual.md)|
|39|[主題](39-theme-open.md)|112|12|50|5|50|[九項逐查](39-theme-manual.md)|
|40|[桌面與共用模組](40-shell-open.md)|98|18|61|4|19|[九項逐查](40-shell-manual.md)|

## 如何判讀

- 每個編號只計一次。懷疑區包括替身能觸發但不確定實際操作是否可達、產品預期未定、必須由模型刻意複述或需要真機與外部服務才能確認的情況。時光信 LE45 的原斷言忽略到期時間回算，仍會失敗，單列為過時預期。
- 先前私聊 P351 的測試欄位已更正為 `use_regex`。P108 現在接受解析時拒絕 0.001 轉帳。P118、P275 改查真正在跑的任務和實際上限提示。PA39 補齊金鑰長度設定，RE26 補齊移除載入腳本的模擬方法。這些修訂都只在測試側。
- 依測例使用原函式、元件事件、模擬 IndexedDB、合成延遲及離線 Chromium 手機尺寸。正常與省電對照以各頁明列的案例為準，純函式不重複計兩種模式。沒有以真實帳號傳訊、付款、定位或呼叫外部生成服務。提示內容與寫回結果可驗證，未測真實模型的錯誤率與真人對談感受。
- 先前報告另見 [正常／省電操作與截圖](https://github.com/kess-float-phone/momo.float.phone2/blob/79f81e5dfbe60691b88d4c16cd6eb5f45ede707a/docs/qa/float-ui-a2d9d7a.md) 與 [角色卡、世界書、回覆和記憶](https://github.com/kess-float-phone/momo.float.phone2/blob/79f81e5dfbe60691b88d4c16cd6eb5f45ede707a/docs/qa/float-character-memory-a2d9d7a.md)，均為 a2d9d7a 的紀錄。[首輪自動分析與抽查](https://github.com/kess-float-phone/momo.float.phone2/blob/0ce87a61740b9e7d998a0646b8f762d75464f8e9/docs/qa/float-logic-1228/README.md) 保留在舊提交。這三份歷史資料均未列入本表。
