# 專注逐行複查

[main · 841b0689](https://github.com/kess-float-phone/momo.float.phone2/tree/841b0689192b23276a684bf543ecd7c375ed5e83)　逐行讀完 20 檔，共 1,566 行。31 個失敗斷言，其中 14 個已重現的問題案例。另有 4 個對照通過。

Evan，建議先看 FO09–11。FO11 在記憶體 IndexedDB 中走正式的刪角清理流程，確認私聊已移除，專注結算卻又建立該角色的私聊。建議結算保留個人分鐘數，在補記及生成落筆前核對角色和輪次。

FO01–04、30 是到點、跨日與補記問題。FO19–22 影響角色說話，建議沿用聊天語氣開關，顯示前過濾內心標籤，模型截斷時用完整備用句。提示有角色人設、性格、範例對話和陪伴背景，這條短句路徑沒有直接呼叫完整聊天的世界書檢索或長期記憶。沒有把是否應加入這些內容算成故障。

|核對項目|範圍|
|---|---|
|輸入|時長只提供 15、25、50，沒有輸入框。以模型回傳測空白、0、負數、小數、千分位、全形、長文、表情、引號和換行|
|日期|跨午夜、月底、年底、閏日、不同偏移、過去與未來，最近七天按今天往前推，無固定週首|
|清單|空、1、200、201、同時、重複 ID、移除目前角色|
|時機|連按、過半前後、斷線、重開、等待時換角色和刪角、兩份快取及慢回覆|
|條件|到秒、過半、休息、無角色、隱藏、同角色不同輪次|
|算錢和次數|無交易。無方案 0 次的舊案例這版對照通過，空金鑰仍算一次。斷線有送出才計一次，休息不扣|
|一致|歷史、日期、聊天備註、語氣開關、下輪分鐘、角色狀態|
|誰看得到|檢查內心文字及刪角後重建的私聊。專注無群聊或訊息收回入口|
|失敗時|模型斷線、截斷、背景讀取、補記失敗、壞資料和提示。無使用者文字草稿|

測試執行真實函式和元件處理器，部分案例以簡化的 React hooks、時間、資料與模型替身隔離。FO11、30 採用專案的聊天儲存與 fake-indexeddb。未連外、未計費、未以兩個實體分頁或兩種電量模式做真機觸控。案例分層驗證相同原因，例如 FO03 和 FO30，不能相加當作獨立根因數。

## 已重現

測試編號連到測試檔，正式程式行號固定在受測版本。

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[FO01](../../../tests/logic-1228/13-focus-manual.test.ts#L114)|中|暫停卡在零秒<br>[components/focus/focus-app.tsx:312-317](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L312-L317)<br>[lib/focus.ts:141-146](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L141-L146)<br>[components/focus/focus-app.tsx:209-214](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L209-L214)|開始 25 分鐘，剛到點、下一次更新前按暫停|留下暫停中的零秒，歷史仍空白|先結算到點的一輪|
|[FO02](../../../tests/logic-1228/13-focus-manual.test.ts#L118)|中|放棄可抹掉已完成紀錄<br>[components/focus/focus-app.tsx:327](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L327)<br>[lib/focus.ts:157-159](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L157-L159)|到點後 1 毫秒按放棄|進度清空，完成 0 次|已到點只結算一次|
|[FO03](../../../tests/logic-1228/13-focus-manual.test.ts#L122)|中|跨日補記時間不一致<br>[components/focus/focus-app.tsx:213-215](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L213-L215)<br>[lib/focus.ts:268-272](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L268-L272)|閏日 23:35 開始 25 分鐘，3 月 2 日重開|統計屬 3 月 1 日，私聊屬 2 日|補記帶上完成時刻|
|[FO04](../../../tests/logic-1228/13-focus-manual.test.ts#L126)|低|跨午夜統計未換日<br>[components/focus/focus-app.tsx:95-100](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L95-L100)<br>[components/focus/focus-app.tsx:192-212](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L192-L212)<br>[components/focus/focus-app.tsx:263-264](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L263-L264)|今天有 25 分，暫停，隔日回前景|元件未發出狀態更新，今天仍為 25 分|回前景時按新日期重算為 0|
|[FO09](../../../tests/logic-1228/13-focus-manual.test.ts#L148)|高|已刪角色仍被補記<br>[components/focus/focus-app.tsx:198-215](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L198-L215)<br>[lib/focus.ts:270-272](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L270-L272)|啟動後移除甲，過期再打開|仍向聊天層要求甲的會話|保留個人分鐘，略過不存在的對象|
|[FO10](../../../tests/logic-1228/13-focus-manual.test.ts#L151)|中|刪角後回覆仍寫回<br>[lib/focus.ts:244-249](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L244-L249)|生成中移除甲，回傳一句話|已刪角色的開場寫入進度|捨棄不再有效的回覆|
|[FO11](../../../tests/logic-1228/13-focus-manual.test.ts#L155)|高|正式刪除後重新建立私聊<br>[lib/focus.ts:263-273](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L263-L273)<br>[lib/chat-storage.ts:1542-1557](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/chat-storage.ts#L1542-L1557)|建立角色和私聊，開始專注，執行 cleanupDeletedCharacter 並移除角色，確認會話已消失，再結算|刪除前後檢查通過，結算後同一角色又有一個會話|結算後仍無該會話|
|[FO17](../../../tests/logic-1228/13-focus-manual.test.ts#L178)|低|金鑰為空仍計次<br>[lib/focus.ts:241-244](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L241-L244)<br>[lib/api-helpers.ts:115-120](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/api-helpers.ts#L115-L120)|選有位址但金鑰空白的設定，觸發開場|fetch 為 0，calls 已是 1|未送出的請求不計|
|[FO19](../../../tests/logic-1228/13-focus-manual.test.ts#L186)|中|陪伴句被截斷仍採用<br>[lib/focus.ts:217-229](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L217-L229)<br>[lib/api-helpers.ts:235-250](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/api-helpers.ts#L235-L250)|回傳「你要不要先把」並標為截斷|半句成了開場白|捨棄並用完整備用句|
|[FO20](../../../tests/logic-1228/13-focus-manual.test.ts#L190)|中|內心文字當作台詞<br>[lib/focus.ts:171-174](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L171-L174)<br>[components/focus/focus-app.tsx:258-275](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L258-L275)|回傳內心標籤行，下一行加油|顯示用欄位取第一行內心內容|只顯示可說的話|
|[FO21](../../../tests/logic-1228/13-focus-manual.test.ts#L194)|低|截斷拆壞表情<br>[lib/focus.ts:174](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L174)|38 個中文字後接糖果表情和好|留下半個代理字元|保持有效 Unicode|
|[FO22](../../../tests/logic-1228/13-focus-manual.test.ts#L197)|低|關掉台灣用語仍要求台灣用語<br>[lib/focus.ts:213-215](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L213-L215)<br>[lib/tone-rule.ts:8-11](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/tone-rule.ts#L8-L11)|設定 taiwanPhrasing 為 false，讀開場提示|共用規則已關，末行仍硬性要求|遵守使用者設定|
|[FO30](../../../tests/logic-1228/13-focus-manual.test.ts#L259)|中|正式聊天補記用寫入當下時間<br>[lib/focus.ts:268-272](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L268-L272)<br>[lib/chat-storage.ts:1690-1695](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/chat-storage.ts#L1690-L1695)|對舊進度以原結束時間結算，再讀私聊訊息|訊息時間是執行測試當下|對應原結束時刻或明示補記日期|
|[FO31](../../../tests/logic-1228/13-focus-manual.test.ts#L264)|低|七日合計在第 201 筆少 15 分<br>[lib/focus.ts:102-115](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L102-L115)<br>[components/focus/focus-app.tsx:263-265](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L263-L265)|七日內每天最多 32 輪，每輪 15 分間隔 1 分，完成 201 輪|只剩 3000 分鐘|顯示 3015 分或揭示只統計最近 200 輪|

## 懷疑

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[FO05](../../../tests/logic-1228/13-focus-manual.test.ts#L132)|低|過半仍問開場白<br>[components/focus/focus-app.tsx:223-225](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L223-L225)|還未觸發開場的 25 分鐘進度在第 15 分重開|先送剛開始的提示|依當下進度只說過半|
|[FO06](../../../tests/logic-1228/13-focus-manual.test.ts#L136)|中|同伴上一輪的收尾覆蓋本輪<br>[components/focus/focus-app.tsx:218-219](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L218-L219)|延遲第一次結語，快轉第二輪完成，再返回第一次|第二輪變第一輪|以輪次編號核對|
|[FO07](../../../tests/logic-1228/13-focus-manual.test.ts#L141)|中|選單只剩乙卻由甲開始<br>[components/focus/focus-app.tsx:175-177](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L175-L177)<br>[components/focus/focus-app.tsx:246-252](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L246-L252)<br>[components/focus/focus-app.tsx:296-298](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L296-L298)|不卸載元件，讓可見清單移除甲再開始|選項只有乙，進度寫甲|重選可見角色或禁用|
|[FO08](../../../tests/logic-1228/13-focus-manual.test.ts#L145)|中|隱藏全部仍可開始<br>[components/focus/focus-app.tsx:290-292](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L290-L292)<br>[components/focus/focus-app.tsx:312](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L312)|已選定甲，畫面中途隱藏所有角色|按鈕仍可用|要求重新選擇|
|[FO12](../../../tests/logic-1228/13-focus-manual.test.ts#L161)|中|兩份快取可重複補記<br>[lib/focus.ts:263-272](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L263-L272)<br>[lib/chat-storage.ts:1687-1693](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/chat-storage.ts#L1687-L1693)|從同一進度複製兩頁快取，分別結算|兩次向聊天層要求補記|同一輪只補一次|
|[FO13](../../../tests/logic-1228/13-focus-manual.test.ts#L165)|低|相同編號被加兩遍<br>[lib/focus.ts:108-115](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L108-L115)|統計放入兩筆同 ID 的 25 分鐘|今天 50 分|同一輪只算 25|
|[FO14](../../../tests/logic-1228/13-focus-manual.test.ts#L168)|低|同日的未來紀錄先算了<br>[lib/focus.ts:110-119](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L110-L119)|傳入一分鐘之後完成的歷史|今天已累加 25|按檢視時間排除未來值|
|[FO15](../../../tests/logic-1228/13-focus-manual.test.ts#L171)|中|選單殘留已刪角色<br>[components/focus/focus-app.tsx:197-207](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L197-L207)<br>[components/focus/focus-app.tsx:296-298](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L296-L298)|刪掉甲並發送角色更新事件，再渲染|甲仍列在選單|移除失效選項並更新預選|
|[FO16](../../../tests/logic-1228/13-focus-manual.test.ts#L175)|中|快速啟動兩次<br>[components/focus/focus-app.tsx:246-253](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L246-L253)<br>[components/focus/focus-app.tsx:313-317](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L313-L317)|同一渲染的開始事件呼叫兩次|兩次模型請求，前一輪被取代|一次開始只建一輪|
|[FO18](../../../tests/logic-1228/13-focus-manual.test.ts#L182)|中|收尾重入超出三次<br>[lib/focus.ts:253-256](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L253-L256)|同輪已開場和過半，對結算結果呼叫兩次收尾|合計 4 次請求|維持每輪上限 3 次|
|[FO23](../../../tests/logic-1228/13-focus-manual.test.ts#L200)|中|生成前的讀取錯誤沒有備用句<br>[lib/focus.ts:199-217](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L199-L217)<br>[lib/focus.ts:239-249](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L239-L249)|令陪伴背景組裝拋錯|觸發已記，台詞空白|失敗也留下備用句|
|[FO24](../../../tests/logic-1228/13-focus-manual.test.ts#L204)|高|歷史存不進去進度先消失<br>[lib/focus.ts:263-268](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L263-L268)|讓歷史寫入同步拋錯|歷史和進度皆無|保留待重試的完成狀態|
|[FO25](../../../tests/logic-1228/13-focus-manual.test.ts#L208)|低|補記失敗無提示<br>[lib/focus.ts:270-275](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L270-L275)<br>[components/focus/focus-app.tsx:217-220](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L217-L220)|令聊天寫入拋錯，觀察完成頁|只記一次 console 警告|完成頁顯示補記未成功|
|[FO26](../../../tests/logic-1228/13-focus-manual.test.ts#L212)|中|一項空歷史阻止開頁<br>[lib/focus.ts:91-98](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L91-L98)<br>[lib/focus.ts:110-112](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L110-L112)<br>[components/focus/focus-app.tsx:263](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L263)|放入正常紀錄和 null 後重繪|讀 endedAt 拋錯|跳過壞項|
|[FO27](../../../tests/logic-1228/13-focus-manual.test.ts#L215)|低|負分鐘抵銷統計<br>[lib/focus.ts:110-115](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L110-L115)|25 和負 15 一起傳入|今天 10 分|不合法值不計|
|[FO28](../../../tests/logic-1228/13-focus-manual.test.ts#L216)|中|缺少到期時間仍被載入<br>[lib/focus.ts:72-81](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L72-L81)<br>[lib/focus.ts:161-163](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts#L161-L163)|載入含角色與分鐘但缺 endAt 的進度|倒數得到 NaN|拒絕或修復|
|[FO29](../../../tests/logic-1228/13-focus-manual.test.ts#L220)|低|休息重開時長重設<br>[components/focus/focus-app.tsx:202-203](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L202-L203)<br>[components/focus/focus-app.tsx:331-333](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx#L331-L333)|選 50，完成後休息，關掉再開至休息完|下輪回到 25|同一段休息前後保留選擇|

以上列為懷疑的斷言刻意固定部分條件。FO05 需要有一輪從沒送過開場。FO06 以可控時鐘快轉兩輪，未證實舊請求會撐過正式逾時。FO07、08、15 需確認改名單時頁面仍掛載。FO12、16、18 還需驗證真實跨頁、點按或重入。FO13、14、26–28 需確認壞資料或未來資料來源。FO23–25 注入例外，尤其正式 KV 的非同步失敗不等於測試裡的同步拋錯。FO29 需確認跨重開的保存規格。

## 已讀與未讀

原清單兩檔共 636 行與專注直接用到的陪伴、角色、計時、刪角等共用檔如下，包含前一輪逐行讀過的共用檔。原清單沒有未讀檔。lib/chat-storage.ts、lib/api-helpers.ts、lib/kv-db.ts、lib/future-letters.ts 按補記、用量、寫入、日期查相關段落。沒有在本輪全篇重讀這些檔案以及跨 App 的模型、角色儲存、設定、主題和通用 UI。
本輪從 5748c00e 更新到 841b0689，逐行核對角色刪除及時間共用檔差異，重跑上述 35 項。

|全檔讀完|行數|重點|
|---|---:|---|
|[components/focus/focus-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/focus/focus-app.tsx)|359|計時元件、角色選擇、完成與統計|
|[lib/focus.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/focus.ts)|277|暫停與結算、生成、歷史與補記|
|[lib/companion-line.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/companion-line.ts)|61|陪伴短句與代碼區塊|
|[lib/companion-context.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/companion-context.ts)|30|時間、使用者、世界觀與關係|
|[lib/use-visible-timer.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/use-visible-timer.ts)|78|頁面隱藏、恢復|
|[components/ui/no-one-here.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/ui/no-one-here.tsx)|10|沒有角色的提示|
|[lib/tone-rule.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/tone-rule.ts)|14|台灣用語開關|
|[lib/plain-talk.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/plain-talk.ts)|34|陪伴話語規則|
|[lib/user-macro.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/user-macro.ts)|27|稱呼替換|
|[lib/prompt-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/prompt-time.ts)|112|目前時間與時區|
|[lib/tone-rule-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/tone-rule-text.ts)|2|口吻文字|
|[lib/real-world/relationship.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/real-world/relationship.ts)|102|見面條件|
|[lib/character-view.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/character-view.ts)|152|可見角色|
|[lib/recent-character.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/recent-character.ts)|27|預選角色|
|[lib/example-dialogue.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/example-dialogue.ts)|24|對話範例|
|[lib/world-setting-priority.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/world-setting-priority.ts)|52|見面設定優先順序|
|[components/ui/use-character-view.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/ui/use-character-view.ts)|14|可見性更新|
|[lib/character-delete.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/character-delete.ts)|73|刪角前後狀態|
|[lib/character-chat-cleanup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/character-chat-cleanup.ts)|70|私聊清理|
|[lib/chat-session-remove.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/chat-session-remove.ts)|48|移除對話和背景任務|

## 重跑方式

從倉庫根目錄，Node 24，在獨立目錄只加測試。每份測試分開執行，失敗會回傳非零。

```sh
git fetch origin main qa/float-logic-1228
git worktree add --detach ../float-focus-review 841b0689192b23276a684bf543ecd7c375ed5e83
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-focus-review
cd ../float-focus-review
npm ci
npm install --no-save --package-lock=false --ignore-scripts fake-indexeddb@6.2.4
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/13-focus-manual.test.ts
```
