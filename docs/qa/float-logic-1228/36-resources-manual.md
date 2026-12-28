# 資源庫逐行複查

[main · b30c8cbb](https://github.com/kess-float-phone/momo.float.phone2/tree/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6)　逐行讀完 22 檔，共 8,331 行。31 個失敗斷言，其中 20 個已重現的問題案例。另有 9 個對照通過。

Evan，先看 RS01–04、07–16、23–26。

- 記憶庫已按真正的時間排列，資源庫首頁又按文字排序。閏日案例裡，乙的最新記憶完全消失在五張卡之外。建議兩邊共用時間比較函式。
- 首頁只在掛載讀一次。另一頁改掉約定、刪記憶、刪角色或設定隱藏後，舊卡還可以留著。點進去前建議再核對角色編號和可見性，回前景時重讀。這是本機資訊顯示問題，未證明訊息送給了其他角色。
- 清除核心或長期記憶，開庫失敗會被當成空清單。建議比照首頁使用嚴格讀取，確認刪除成功才清畫面。單筆刪除的開庫失敗已能拋錯。

|九項|核對|
|---|---|
|輸入|文字傳入空白、0、負小數、千分位、全形、表情、換行、長名，首頁沒有金額輸入|
|日期|建立與事件日期、午夜、跨年、跨月、2/29、不同時區、週日與過去未來，無週起始日選擇|
|清單|空、單筆、五筆、六筆、同名同時、101 筆跨頁、刪除選取中項目|
|時機|同時寫、兩個分頁、讀取慢、離開再進、讀取中斷。沒有雙擊付款流程|
|條件|過濾認知、空字、隱藏角色、核心和長期分流、ID 與名字|
|錢和次數|無付款退款。檢查筆數、上限、重複寫入及交易回退|
|一致|設定、改名、事件日期與兩個入口。正確時同名按編號進入|
|誰看得到|開頁前已隱藏能過濾，開著才隱藏則失效。沒有發送私聊、群聊或收回入口|
|失敗時|錯誤提示、部分失敗、舊資料及清除失敗|

RS01–24 在 Chromium 360×660 真實 IndexedDB 離線測資各跑正常、省電。原首頁、選單卡、標題列、角色可見性和記憶儲存，角色名單、KV、圖示與兩個子頁用替身。子頁只核對傳入參數。RS07–12、23–24 同一瀏覽器環境開兩頁，延遲和例外由測試注入。RS25 起是 fake-indexeddb 的原儲存函式。無真實帳戶、模型或實機。案例分計。

## 已重現

測試編號連到測試檔，正式程式行號固定在受測版本。

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[RS01](../../../tests/logic-1228/36-resources-screen.test.ts#L47)|中|正常・跨年時區反序<br>[components/phone-resources-app.tsx:46-51](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L46-L51)<br>[lib/memory-storage.ts:43-44](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L43-L44)<br>[lib/time-order.ts:1-8](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/time-order.ts#L1-L8)|存元旦 00:01 +08 和除夕 23:50 Z，開首頁|資料庫依實際先後，首頁把較早的排第一|最新的在前|
|[RS02](../../../tests/logic-1228/36-resources-screen.test.ts#L47)|中|省電・跨年時區反序<br>[components/phone-resources-app.tsx:46-51](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L46-L51)<br>[lib/memory-storage.ts:43-44](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L43-L44)<br>[lib/time-order.ts:1-8](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/time-order.ts#L1-L8)|存元旦 00:01 +08 和除夕 23:50 Z，開首頁|資料庫依實際先後，首頁把較早的排第一|最新的在前|
|[RS03](../../../tests/logic-1228/36-resources-screen.test.ts#L50)|中|正常・最新一條掉出前五<br>[components/phone-resources-app.tsx:44-52](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L52)|甲五條 3/1 00:00 +08，乙一條 2/29 21:00 Z|只剩甲五條|乙和甲四條|
|[RS04](../../../tests/logic-1228/36-resources-screen.test.ts#L50)|中|省電・最新一條掉出前五<br>[components/phone-resources-app.tsx:44-52](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L52)|甲五條 3/1 00:00 +08，乙一條 2/29 21:00 Z|只剩甲五條|乙和甲四條|
|[RS07](../../../tests/logic-1228/36-resources-screen.test.ts#L56)|中|正常・已刪仍顯示<br>[components/phone-resources-app.tsx:39-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L39-L57)<br>[components/phone-resources-app.tsx:66-71](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L66-L71)|第二頁刪掉港口，第一頁回前景確認庫空|仍有一列港口|去掉舊列|
|[RS08](../../../tests/logic-1228/36-resources-screen.test.ts#L56)|中|省電・已刪仍顯示<br>[components/phone-resources-app.tsx:39-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L39-L57)<br>[components/phone-resources-app.tsx:66-71](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L66-L71)|第二頁刪掉港口，第一頁回前景確認庫空|仍有一列港口|去掉舊列|
|[RS09](../../../tests/logic-1228/36-resources-screen.test.ts#L60)|高|正常・點已刪除角色<br>[components/phone-resources-app.tsx:130-135](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L130-L135)<br>[components/phone-resources-app.tsx:203](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L203)<br>[components/memory/memory-bank-page.tsx:2591-2598](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L2591-L2598)|另一頁刪掉角色後按舊記憶|仍向詳情傳入該角色 ID|比照記憶庫重新檢查|
|[RS10](../../../tests/logic-1228/36-resources-screen.test.ts#L60)|高|省電・點已刪除角色<br>[components/phone-resources-app.tsx:130-135](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L130-L135)<br>[components/phone-resources-app.tsx:203](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L203)<br>[components/memory/memory-bank-page.tsx:2591-2598](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L2591-L2598)|另一頁刪掉角色後按舊記憶|仍向詳情傳入該角色 ID|比照記憶庫重新檢查|
|[RS11](../../../tests/logic-1228/36-resources-screen.test.ts#L64)|中|正常・隱藏後仍露出<br>[components/phone-resources-app.tsx:39-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L39-L57)<br>[lib/character-view.ts:126-136](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/character-view.ts#L126-L136)|另一分頁將角色從資源庫隱藏再返回|已能讀到新設定，記憶仍在|重新篩選|
|[RS12](../../../tests/logic-1228/36-resources-screen.test.ts#L64)|中|省電・隱藏後仍露出<br>[components/phone-resources-app.tsx:39-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L39-L57)<br>[lib/character-view.ts:126-136](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/character-view.ts#L126-L136)|另一分頁將角色從資源庫隱藏再返回|已能讀到新設定，記憶仍在|重新篩選|
|[RS13](../../../tests/logic-1228/36-resources-screen.test.ts#L68)|低|正常・改名後卡片留舊名<br>[components/phone-resources-app.tsx:44-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L57)<br>[lib/character-storage.ts:92](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/character-storage.ts#L92)|小滿改名小海並發角色更新事件|首頁小滿|顯示小海|
|[RS14](../../../tests/logic-1228/36-resources-screen.test.ts#L68)|低|省電・改名後卡片留舊名<br>[components/phone-resources-app.tsx:44-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L57)<br>[lib/character-storage.ts:92](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/character-storage.ts#L92)|小滿改名小海並發角色更新事件|首頁小滿|顯示小海|
|[RS15](../../../tests/logic-1228/36-resources-screen.test.ts#L71)|中|正常・慢讀途中隱藏<br>[components/phone-resources-app.tsx:44-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L57)<br>[lib/character-view.ts:126-136](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/character-view.ts#L126-L136)|等記憶讀回前隱藏甲|晚到的結果又顯示甲|寫回畫面前重查|
|[RS16](../../../tests/logic-1228/36-resources-screen.test.ts#L71)|中|省電・慢讀途中隱藏<br>[components/phone-resources-app.tsx:44-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L57)<br>[lib/character-view.ts:126-136](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/character-view.ts#L126-L136)|等記憶讀回前隱藏甲|晚到的結果又顯示甲|寫回畫面前重查|
|[RS23](../../../tests/logic-1228/36-resources-screen.test.ts#L84)|中|正常・讀取期間舊文蓋新<br>[components/phone-resources-app.tsx:39-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L39-L57)|延遲港口回傳，第二頁把同一筆改成約定已取消，讓舊讀完成|仍顯示港口|前景重讀或偵測變動|
|[RS24](../../../tests/logic-1228/36-resources-screen.test.ts#L84)|中|省電・讀取期間舊文蓋新<br>[components/phone-resources-app.tsx:39-57](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L39-L57)|延遲港口回傳，第二頁把同一筆改成約定已取消，讓舊讀完成|仍顯示港口|前景重讀或偵測變動|
|[RS25](../../../tests/logic-1228/36-resources-manual.test.ts#L15)|高|清核心失敗當成功<br>[lib/memory-storage.ts:360-375](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L360-L375)<br>[lib/memory-storage.ts:426-432](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L426-L432)<br>[components/memory/memory-bank-page.tsx:716-722](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L716-L722)|已有一筆，清除時開庫故障，恢復重讀|正常返回，資料仍一筆|保留畫面並報錯|
|[RS26](../../../tests/logic-1228/36-resources-manual.test.ts#L15)|高|清長期失敗當成功<br>[lib/memory-storage.ts:333-336](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L333-L336)<br>[lib/memory-storage.ts:426-432](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L426-L432)<br>[components/memory/memory-bank-page.tsx:716-722](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L716-L722)|已有一筆，清除時開庫故障，恢復重讀|正常返回，資料仍一筆|保留畫面並報錯|
|[RS27](../../../tests/logic-1228/36-resources-manual.test.ts#L19)|中|核心筆數假零<br>[lib/memory-storage.ts:472-493](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L472-L493)|先存一筆，計數時開庫失敗|回 0|區分讀不到|
|[RS28](../../../tests/logic-1228/36-resources-manual.test.ts#L19)|中|長期筆數假零<br>[lib/memory-storage.ts:472-493](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L472-L493)|先存一筆，計數時開庫失敗|回 0|區分讀不到|

## 懷疑

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[RS05](../../../tests/logic-1228/36-resources-screen.test.ts#L53)|低|正常・改事件日沒反映<br>[components/phone-resources-app.tsx:48-50](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L48-L50)<br>[components/phone-resources-app.tsx:69](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L69)<br>[components/memory/memory-bank-page.tsx:1412](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L1412)<br>[lib/memory-date-edit.ts:61-81](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-date-edit.ts#L61-L81)|2/29 建立、事件日期改到次年 6/1|首頁仍顯示 2/29|標明建立日或與內頁一致|
|[RS06](../../../tests/logic-1228/36-resources-screen.test.ts#L53)|低|省電・改事件日沒反映<br>[components/phone-resources-app.tsx:48-50](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L48-L50)<br>[components/phone-resources-app.tsx:69](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L69)<br>[components/memory/memory-bank-page.tsx:1412](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L1412)<br>[lib/memory-date-edit.ts:61-81](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-date-edit.ts#L61-L81)|2/29 建立、事件日期改到次年 6/1|首頁仍顯示 2/29|標明建立日或與內頁一致|
|[RS17](../../../tests/logic-1228/36-resources-screen.test.ts#L74)|中|正常・長名推走日期<br>[styles/settings.css:278-286](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/styles/settings.css#L278-L286)<br>[components/phone-resources-app.tsx:67-70](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L67-L70)|360 寬，角色名 80 個 W|日期左緣約 1310px|名稱斷行，日期在螢幕內|
|[RS18](../../../tests/logic-1228/36-resources-screen.test.ts#L74)|中|省電・長名推走日期<br>[styles/settings.css:278-286](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/styles/settings.css#L278-L286)<br>[components/phone-resources-app.tsx:67-70](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L67-L70)|360 寬，角色名 80 個 W|日期左緣約 1310px|名稱斷行，日期在螢幕內|
|[RS19](../../../tests/logic-1228/36-resources-screen.test.ts#L77)|低|正常・單一失敗拖累全頁<br>[components/phone-resources-app.tsx:44-55](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L55)<br>[components/phone-resources-app.tsx:63-66](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L63-L66)|甲一筆讀完，乙拋錯|只剩錯誤，甲不顯示|保留甲並提示乙失敗|
|[RS20](../../../tests/logic-1228/36-resources-screen.test.ts#L77)|低|省電・單一失敗拖累全頁<br>[components/phone-resources-app.tsx:44-55](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L44-L55)<br>[components/phone-resources-app.tsx:63-66](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L63-L66)|甲一筆讀完，乙拋錯|只剩錯誤，甲不顯示|保留甲並提示乙失敗|
|[RS21](../../../tests/logic-1228/36-resources-screen.test.ts#L80)|中|正常・返回清單後設定仍指定甲<br>[components/phone-resources-app.tsx:108-119](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L108-L119)<br>[components/phone-resources-app.tsx:212-217](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L212-L217)<br>[components/memory/memory-bank-page.tsx:1920-1928](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L1920-L1928)|先從記憶庫選甲，返回清單按更多|設定仍收甲的 ID|確認清單要不要保留選取|
|[RS22](../../../tests/logic-1228/36-resources-screen.test.ts#L80)|中|省電・返回清單後設定仍指定甲<br>[components/phone-resources-app.tsx:108-119](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L108-L119)<br>[components/phone-resources-app.tsx:212-217](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx#L212-L217)<br>[components/memory/memory-bank-page.tsx:1920-1928](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx#L1920-L1928)|先從記憶庫選甲，返回清單按更多|設定仍收甲的 ID|確認清單要不要保留選取|
|[RS29](../../../tests/logic-1228/36-resources-manual.test.ts#L23)|高|批次未全回退<br>[lib/memory-storage.ts:278-313](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L278-L313)|第二筆帶不能序列化的函式|整批拋錯，第一筆仍進庫|交易完整回退|
|[RS30](../../../tests/logic-1228/36-resources-manual.test.ts#L27)|高|補寫失敗後第一筆仍在<br>[lib/memory-storage.ts:278-313](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L278-L313)|沒有 patch，補寫回呼拋錯|整批失敗卻留下第一筆|中止交易|
|[RS31](../../../tests/logic-1228/36-resources-manual.test.ts#L31)|低|同一進度字串不同<br>[lib/memory-storage.ts:599-604](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts#L599-L604)|同一瞬間分別存 +08 及無毫秒的 Z|一個帶 .000，另一個不帶|統一精度或按時間比較|

RS05–06 要確認首頁想顯示建立日或事件日。RS17–18 要確認 80 字角色名能從哪些入口存入及實機字寬。RS19–22 需確認單人載入失敗及設定沿用選取的設計。RS29–30 可確認交易現象，尚未重現在實際編輯器產生這兩類例外。RS31 未確認其他頁直接比較原字串。

## 已讀與未讀

本輪重新通讀首頁及下表共用元件和資料函式。原清單還列 5 個黑市與 6 個便籤牆 lib，實際歸購物與日記，先前已逐行讀完。沿用已讀全文並核對至本版所有變更，記憶庫和漫卷資源兩子頁也照此核對。下表為聯集，跨報告會重複，不把黑市、便籤牆列成首頁功能。未全讀 styles/settings.css（本輪查 268–287）、桌面、角色儲存、其他記憶或漫卷的共用模組。詳見 [記憶](02-memory-manual.md)、[漫卷](23-vn-manual.md)、[購物](16-shopping-manual.md)、[日記](06-diary-manual.md)。

|全檔讀完|行數|重點|
|---|---:|---|
|[components/phone-resources-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/phone-resources-app.tsx)|228|首頁、最近五筆、子頁、返回與記憶篩選|
|[lib/black-market-builtins.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/black-market-builtins.ts)|555|購物輪讀完，核對至本版無變更|
|[lib/black-market-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/black-market-client.ts)|141|重讀交易、讀取及異常回傳|
|[lib/black-market-scene-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/black-market-scene-engine.ts)|335|購物輪全文加本版差異，重試、丟棄和摘要|
|[lib/black-market-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/black-market-storage.ts)|970|購物輪全文加本版差異，未結束場次與上限|
|[lib/black-market-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/black-market-types.ts)|161|交易與進行中場次的欄位|
|[lib/notewall-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/notewall-client.ts)|212|日記輪全文，核對至本版無變更|
|[lib/notewall-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/notewall-engine.ts)|226|日記輪全文，核對至本版無變更|
|[lib/notewall-local.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/notewall-local.ts)|58|日記輪全文，核對至本版無變更|
|[lib/notewall-memory.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/notewall-memory.ts)|158|日記輪全文，核對至本版無變更|
|[lib/notewall-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/notewall-types.ts)|114|日記輪全文，核對至本版無變更|
|[lib/notewall-utils.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/notewall-utils.ts)|485|日記輪全文，核對至本版無變更|
|[components/ui/page-shell.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/ui/page-shell.tsx)|69|標題、返回與內容容器|
|[components/ui/card-grid.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/ui/card-grid.tsx)|129|按鈕與選單卡片|
|[lib/character-view.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/character-view.ts)|152|角色順序、隱藏、刪除和通知|
|[lib/memory-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-storage.ts)|658|分頁交易、跨時區、寫入與刪除、遷移與計數|
|[lib/idb-open.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/idb-open.ts)|104|開庫重試、阻塞與版本|
|[lib/memory-date-edit.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/memory-date-edit.ts)|81|手選日期、時區和盒內日期|
|[lib/time-order.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/time-order.ts)|8|文字和實際時刻比較|
|[components/memory/memory-bank-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/memory/memory-bank-page.tsx)|2615|記憶輪全文加全部變更，返回、選取、詳情、編輯和保護|
|[components/vn/vn-asset-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/components/vn/vn-asset-page.tsx)|594|漫卷輪全文，核對至本版無變更|
|[lib/vn-asset-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6/lib/vn-asset-storage.ts)|278|漫卷輪全文，核對至本版無變更|

## 重跑方式

從倉庫根目錄，Node 24，在獨立目錄只加測試。每份測試分開執行，失敗會回傳非零。

```sh
git fetch origin main qa/float-logic-1228
git worktree add --detach ../float-resources-review b30c8cbb558d9f24bf4b903bd5c24fd53e3565e6
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-resources-review
cd ../float-resources-review
npm ci
npm install --no-save --package-lock=false --ignore-scripts playwright@1.62.1 fake-indexeddb@6.2.4
npx playwright install chromium
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/36-resources-manual.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/36-resources-screen.test.ts
```
