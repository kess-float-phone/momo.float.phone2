# 群聊逐行複查

[main · 97d4c39d](https://github.com/kess-float-phone/momo.float.phone2/tree/97d4c39d5ff9a70a2a88d350e26416382d652927)　逐行讀完 16 檔，共 4,459 行。47 個失敗斷言，其中 46 個已重現的問題案例。另有 18 個對照通過。

**Evan 建議先查 G11、G12、G15 和 G47。** 前兩個在角色各自的線下摘要裡讀到錯的人才該知道的事。G15 會影響群聊觸發世界書的文字，G47 會讓收回內容進入以後的記憶。這幾項會讓角色像是知道不在場的事。再查 G25–27 的通話控制和 G01–02 無法停止。

### 證據範圍

- 直接使用產品的解析、時間判定、話題整理與測試用儲存。G08、G11–12、G47 有重讀結果。G15 只比對世界書觸發文字，未觀察遠端模型真的講出秘密。
- G01–05、G25–30、G32–35 用原元件或取出原處理函式，替代 React 狀態、計時、硬體及外部寫入。G30、G33 為回呼重入。G34–35 停在預覽。G03–05、G38、G45–46 到呼叫邊界為止，沒有實際扣款、調工具或對外傳送。G31 測相容參數，常規群聊另走 unifiedRecentItems。
- G39–44 用可控的聊天紀錄和時鐘測規劃與組提示。G45–47 模擬模型回傳，執行實際解析或寫入路徑。Node 載入通話測試會有地圖和 VN 缺 IndexedDB 警告，未用這兩個資料庫驗證。這輪沒有在真機分別操作正常與省電模式。
- 嚴重程度依發生後的影響估計。高包含隱私、資料遺失、控制失效、金錢或動作權限。中會改變功能或記錄，低多為局部文字與空值。數量是案例數，可能共用根因。

## 九項查核

|項目|本輪的實驗與限制|
|---|---|
|1 輸入|空白、前後空白、換行與全形標頭見 G13–14。路人名稱用 0、-1、0.5、1,000、１２、😀，視為文字。長摘要與表情見 G23。|
|2 日期|跨閏日、月、午夜 59/60 分對照通過。時區跨年 G09、G20，過去與未來 G17、G21、G37，跨日見懷疑。這些模組沒有按週首日分桶。|
|3 清單|0、1、49/50、139/140、191 句，61 盒保留 60。G10、G18–19、G32、G36、G38 測上限、同時、刪除及晚回覆。|
|4 時機|G08 用兩份舊資料重演兩個分頁的覆蓋。G25–35、G38、G40–41、G44、G47 測離開、連按、慢讀和切換。模擬斷線後重讀。未測完整瀏覽器重開與兩分頁同步。|
|5 條件|禁言到期前 1 毫秒與到期當刻、群名全半形與重名、10 分和 3 小時門檻均有對照。G06–07、G16、G42–46 測相反方向。|
|6 金錢與次數|G03–05、G36。群後私訊未設預設 2，0、負數、小數、11 無效，10 有效。記次與撤銷占用通過。依 group-aftertalk.ts 的明文，一般失敗照算，別頁占用才退。未測真實錢包尾差。|
|7 一致|G15 換順序、G32 刪角色、G36 新增數、G38 刪群、G40–41 改設定。|
|8 可見範圍|G09–12、G15、G24、G40、G44、G47。另測離開後重入不看整盒，已收回只剩 11 句時不組提示。|
|9 失敗|同群同時整理第二次回忙碌，斷線回錯誤、未推進、失敗 1 次，5 分鐘前不重試，到期成功清零。G14、G22、G36 為無效結果。輸入草稿共用路徑見私聊報告，未在真機驗證離線重開。|

## 已重現

測試編號連到測試檔，正式程式行號固定在受測版本。

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[G01](../../../tests/logic-1228/01-group-room.test.ts#L88)|高|圍觀時無法停止<br>[components/chat/chat-room.tsx:818-819](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L818-L819)<br>[components/chat/chat-room.tsx:867-872](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L867-L872)<br>[components/chat/chat-room.tsx:1036-1045](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1036-L1045)|生成中設成圍觀，按可用的停止鍵|輸入鎖先返回，停止回呼 0 次|停止 1 次，仍限制發言|
|[G02](../../../tests/logic-1228/01-group-room.test.ts#L89)|高|禁言時無法停止<br>[components/chat/chat-room.tsx:818-819](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L818-L819)<br>[components/chat/chat-room.tsx:867-872](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L867-L872)<br>[components/chat/chat-room.tsx:1036-1045](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1036-L1045)|禁言還有 60 秒時按同一鍵|停止回呼 0 次|停止 1 次|
|[G03](../../../tests/logic-1228/01-group-room.test.ts#L101)|高|已收回代付還能進結算<br>[components/chat/chat-room.tsx:2588-2616](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2588-L2616)<br>[lib/chat-storage.ts:2229](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2229)|群代付仍 pending 但已收回，向處理函式傳甲接受|結算函式被叫 1 次並要求改 paid|兩項都不執行|
|[G04](../../../tests/logic-1228/01-group-room.test.ts#L102)|高|群外名字能接代付<br>[components/chat/chat-room.tsx:2588-2616](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2588-L2616)<br>[components/chat/chat-room.tsx:2771-2776](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2771-L2776)|甲乙的群，讓處理函式收到丙接受未收回的單|結算 1 次並要求改 paid|驗證身分，丙不能代付|
|[G05](../../../tests/logic-1228/01-group-room.test.ts#L112)|高|群外名字能進紅包領取流程<br>[components/chat/chat-room.tsx:2576-2585](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2576-L2585)<br>[components/chat/chat-room.tsx:2743-2749](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2743-L2749)<br>[lib/chat-money.ts:105-111](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-money.ts#L105-L111)|甲乙群發 20 元，向處理函式傳丙領取|claimRedPacket 收到丙|拒絕非成員|
|[G06](../../../tests/logic-1228/01-group-logic.test.ts#L85)|高|管理動作同名選錯人<br>[lib/group-admin.ts:149-165](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-admin.ts#L149-L165)|兩個不同 ID 都叫同名，用名字查管理對象|取得第一位 ID|要求明確指定或暫停|
|[G07](../../../tests/logic-1228/01-group-logic.test.ts#L88)|中|不存在的角色通過邀請判定<br>[lib/group-admin.ts:134-140](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-admin.ts#L134-L140)|以 self 查可否邀請不存在的 gone|回 true|回 false，不讓無效選項通過|
|[G08](../../../tests/logic-1228/01-group-logic.test.ts#L91)|高|後邀的人覆蓋先前的成員<br>[lib/group-admin.ts:266-272](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-admin.ts#L266-L272)<br>[lib/group-admin.ts:286-294](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-admin.ts#L286-L294)|保留甲乙同群的兩份快照，先邀丙再從另一份邀丁，重讀|只剩甲乙丁|保留甲乙丙丁或阻擋過期寫入|
|[G09](../../../tests/logic-1228/01-group-logic.test.ts#L101)|中|入群後的訊息判成入群前<br>[lib/group-membership.ts:12-26](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-membership.ts#L12-L26)|元旦 00:00 +08 入群，查前一年 12/31 17:00 UTC|判不在場|已過一小時，應在場|
|[G10](../../../tests/logic-1228/01-group-logic.test.ts#L105)|高|加入紀錄被擠掉，早期內容可見<br>[lib/group-membership.ts:17-26](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-membership.ts#L17-L26)<br>[lib/group-membership.ts:42-47](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-membership.ts#L42-L47)|甲中途加入，乙反覆進退 200 次，沒有舊版系統通知，查甲加入前一分鐘|在場判定為真|不能因此開放過去內容|
|[G11](../../../tests/logic-1228/01-group-logic.test.ts#L123)|高|姓名含「和」讓秘密分錯人<br>[lib/round-summary.ts:41-47](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/round-summary.ts#L41-L47)<br>[lib/chat-offline-storage.ts:188-203](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L188-L203)|群內有宇和明、宇、明，把線下私密摘要指定給宇和明，逐人載入|三人的結果依次為無、有、有|只讓完整姓名匹配者讀到，歧義時先不分送|
|[G12](../../../tests/logic-1228/01-group-logic.test.ts#L126)|高|兩個同名者都收到私密摘要<br>[lib/round-summary.ts:41-47](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/round-summary.ts#L41-L47)<br>[lib/chat-offline-storage.ts:188-203](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L188-L203)|兩名小夏，線下摘要只寫小夏，逐一讀取|兩份記憶都有密語|先確認對象 ID，無法區分就不分送|
|[G13](../../../tests/logic-1228/01-group-logic.test.ts#L133)|中|全形標頭把別人的話併進甲<br>[lib/group-chat-engine.ts:191-214](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L191-L214)<br>[lib/group-chat-engine.ts:221-225](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L221-L225)|甲說早，下一行接「【離群】：不同意」|甲的發言連下一行也包含|只保留「早」，和半形處理一致|
|[G14](../../../tests/logic-1228/01-group-logic.test.ts#L134)|低|空白回覆被分給第一人<br>[lib/group-chat-engine.ts:226-234](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L226-L234)|解析空格、換行和空格|回傳一筆空發言|回傳空清單|
|[G15](../../../tests/logic-1228/01-group-logic.test.ts#L186)|高|成員順序決定私密內容是否進入共用世界書觸發文字<br>[lib/short-term-assembler.ts:1748-1768](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts#L1748-L1768)<br>[lib/chat-offline-storage.ts:195-203](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L195-L203)|乙獨知黑色雨傘私語，依甲乙、乙甲順序分別組群短期記憶|wbActivationContext 前者有密語，後者沒有|兩次共用文字都不該含乙的私語|
|[G16](../../../tests/logic-1228/01-group-logic.test.ts#L138)|中|未讀就收回仍阻止續聊<br>[lib/group-continue.ts:11-18](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-continue.ts#L11-L18)<br>[lib/group-chat-engine.ts:773-780](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L773-L780)|角色最後發話，使用者新話未讀即收回，判定能否續聊|回 false|按最後可見發言判為可續聊|
|[G17](../../../tests/logic-1228/01-group-logic.test.ts#L146)|低|未來私聊被當成剛聊過<br>[lib/group-private-gap.ts:39-46](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-private-gap.ts#L39-L46)|上次私聊時間設成明天，組成員提示|寫「不到 1 小時前」「剛私聊過」|忽略不合理時間|
|[G18](../../../tests/logic-1228/01-group-logic.test.ts#L156)|中|往後整理漏掉同毫秒訊息<br>[lib/group-topic-boxes.ts:132-144](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts#L132-L144)|191 句，已有進度，第 150、151 句同時，處理首批 150 後查待處理|沒有下一句|仍有 m150|
|[G19](../../../tests/logic-1228/01-group-logic.test.ts#L161)|中|補舊話題重複摘要<br>[lib/group-topic-boxes.ts:280-298](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts#L280-L298)|191 句，頭兩句同時，首次取最近一批後手動補舊|補 m0、m1，m1 先前已取|只補 m0|
|[G20](../../../tests/logic-1228/01-group-logic.test.ts#L167)|中|保留話題按字串跨年排序<br>[lib/group-topic-boxes.ts:79-83](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts#L79-L83)|同 G09 的兩個時間各一盒，限制保留 1 盒|留下實際較早的元旦 +08 盒|留下晚一小時的 UTC 盒|
|[G21](../../../tests/logic-1228/01-group-logic.test.ts#L170)|中|明天的事先進入回憶<br>[lib/group-topic-boxes.ts:226-240](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts#L226-L240)|只有明天的社團聚會話題，查今日成員記憶，關鍵字空白|提示稱群裡聊過|不加入未來的盒|
|[G22](../../../tests/logic-1228/01-group-logic.test.ts#L173)|中|錯誤摘要格式當成功<br>[lib/group-topic-boxes.ts:162-175](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts#L162-L175)|解析含 summary 為空物件的陣列|產生內容為 [object Object] 的話題盒|回報不能解析，不前推整理進度|
|[G23](../../../tests/logic-1228/01-group-logic.test.ts#L176)|低|摘要截斷表情<br>[lib/group-topic-boxes.ts:168-174](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts#L168-L174)|299 個中文字接 😀，經 300 字長度限制|字串有孤立代理碼|保留完整字元或整顆移除|
|[G24](../../../tests/logic-1228/01-group-logic.test.ts#L180)|高|公共話題來源夾入內心<br>[lib/group-chat-engine.ts:341-351](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L341-L351)<br>[lib/group-chat-engine.ts:362-368](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L362-L368)|載入 content 仍含「晚安[內心:測試密語]」的群訊息，建立整理素材|話題行包含測試密語|只保留晚安|
|[G25](../../../tests/logic-1228/01-group-calls.test.ts#L101)|高|靜音後又要求聆聽<br>[components/chat/group-call-screen.tsx:347-356](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L347-L356)<br>[components/chat/group-call-screen.tsx:371-385](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L371-L385)|語音及視訊各接通 500ms，觸發沒聽到聲音，在 300ms 重試前靜音|兩種都呼叫聆聽 2 次|只呼叫初始 1 次|
|[G26](../../../tests/logic-1228/01-group-calls.test.ts#L102)|高|切換文字後又要求聆聽<br>[components/chat/group-call-screen.tsx:347-356](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L347-L356)<br>[components/chat/group-call-screen.tsx:371-402](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L371-L402)|同 G25，在重試前切換文字|兩種都呼叫 2 次|各 1 次|
|[G27](../../../tests/logic-1228/01-group-calls.test.ts#L103)|高|掛斷後的轉寫仍送出<br>[components/chat/group-call-screen.tsx:228-245](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L228-L245)<br>[components/chat/group-call-screen.tsx:416-446](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L416-L446)|按住說話，開始轉寫，掛斷後才回傳文字|語音、視訊均收到 1 次送出及寫入文字的呼叫|丟棄晚到的轉寫|
|[G28](../../../tests/logic-1228/01-group-calls.test.ts#L108)|中|離開通話畫面缺結束紀錄<br>[components/chat/group-call-screen.tsx:448-458](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L448-L458)|接通視訊，直接卸載元件|紀錄最後仍是發起|已接通且終止時記結束|
|[G29](../../../tests/logic-1228/01-group-calls.test.ts#L111)|中|對話提及通話就吞掉新紀錄<br>[components/chat/group-call-screen.tsx:176-193](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L176-L193)|先聊「她昨天發起了語音通話嗎？」再接通語音|沒有新發起紀錄|普通文字不作為去重憑據|
|[G30](../../../tests/logic-1228/01-group-calls.test.ts#L114)|中|掛斷回呼重入<br>[components/chat/group-call-screen.tsx:435-446](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx#L435-L446)|同一通語音，連續呼叫相同掛斷回呼|兩筆結束紀錄|只記一次|
|[G31](../../../tests/logic-1228/01-group-logic.test.ts#L195)|中|近期記憶末筆重複<br>[lib/llm-prompt-assembler.ts:2462-2472](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L2462-L2472)<br>[lib/llm-prompt-assembler.ts:2490-2498](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L2490-L2498)|只傳含唯一字樣的一筆 recentBlocks，啟用 shortTermMemory|提示內出現兩次|同一區塊只出現一次|
|[G32](../../../tests/logic-1228/01-group-logic.test.ts#L201)|中|已刪成員仍可提交<br>[components/chat/group-create-modal.tsx:42-46](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-create-modal.tsx#L42-L46)<br>[components/chat/group-create-modal.tsx:150-155](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-create-modal.tsx#L150-L155)|選甲乙進入命名，最新名單刪除乙，按建立|送出兩個 ID|更新選擇並提醒人數不足|
|[G33](../../../tests/logic-1228/01-group-logic.test.ts#L212)|中|重入建立送兩次<br>[components/chat/group-create-modal.tsx:151-155](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-create-modal.tsx#L151-L155)|選兩人、空群名、圍觀，同一個建立回呼呼叫兩次|兩次送出甲、乙|同一次建立只接受一次|
|[G34](../../../tests/logic-1228/01-group-logic.test.ts#L234)|中|舊照片顯示在另一人<br>[components/chat/group-extras-section.tsx:57-65](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-extras-section.tsx#L57-L65)<br>[components/chat/group-extras-section.tsx:85-89](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-extras-section.tsx#L85-L89)|甲選頭像未完成，切換編輯乙再完成|乙表單顯示甲的頭像|丟棄非當前人的讀取|
|[G35](../../../tests/logic-1228/01-group-logic.test.ts#L237)|中|舊選圖蓋過新選圖<br>[components/chat/group-extras-section.tsx:57-65](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-extras-section.tsx#L57-L65)|同一路人先選圖一再選圖二，圖二先載完|最後顯示圖一|保留圖二|
|[G36](../../../tests/logic-1228/01-group-logic.test.ts#L247)|中|路人已滿仍回報新增成功<br>[lib/group-extras.ts:44-55](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-extras.ts#L44-L55)<br>[lib/group-extras.ts:86-90](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-extras.ts#L86-L90)<br>[lib/group-extras.ts:107-117](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-extras.ts#L107-L117)|7 人時生成，等待期間增加到 8 人，再回傳旅人|實存新增 0，回報新增 1|回報 0 及已滿|
|[G37](../../../tests/logic-1228/01-group-logic.test.ts#L261)|低|明天發言讓睡覺中的人醒著<br>[lib/group-now.ts:61-71](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-now.ts#L61-L71)|作息已睡，最近發言時間是明天|提示還醒著|忽略未來時間|
|[G38](../../../tests/logic-1228/01-group-logic.test.ts#L265)|高|刪群後仍要求存入成員記憶<br>[lib/group-topic-share-runner.ts:31-52](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-share-runner.ts#L31-L52)|開始分享話題，等待載入角色記憶時移除群|仍呼叫 saveMemoryEntry 一次|存前確認群和成員存在|
|[G40](../../../tests/logic-1228/01-group-logic.test.ts#L310)|高|改圍觀後仍組私訊提示<br>[lib/group-aftertalk.ts:199-210](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L199-L210)<br>[lib/follow-up-service.ts:970-984](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L970-L984)|已符合 12 句條件，組提示等待匯入時切成圍觀|仍產生完整私訊提示|回空並中止|
|[G41](../../../tests/logic-1228/01-group-logic.test.ts#L313)|中|關掉群後私訊仍組提示<br>[lib/group-aftertalk.ts:54-59](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L54-L59)<br>[lib/group-aftertalk.ts:199-210](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L199-L210)<br>[lib/follow-up-service.ts:970-984](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L970-L984)|組提示等待匯入時關掉該角色的選項|仍產生提示|尊重目前設定，回空|
|[G42](../../../tests/logic-1228/01-group-logic.test.ts#L316)|中|40 則通知蓋掉待回覆<br>[lib/group-aftertalk.ts:122-129](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L122-L129)|私聊末句是使用者「你在嗎」，再放 40 則系統通知|允許另開群後私訊|先處理尚未回覆的訊息|
|[G43](../../../tests/logic-1228/01-group-logic.test.ts#L320)|中|內心湊足公開發言門檻<br>[lib/group-aftertalk.ts:96-112](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L96-L112)<br>[lib/group-aftertalk.ts:201-209](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L201-L209)|12 句中有 1 句只有內心標籤|仍排定群後私訊|僅 11 句公開，不排|
|[G44](../../../tests/logic-1228/01-group-logic.test.ts#L323)|高|提示仍包含匯入期間收回的訊息<br>[lib/group-aftertalk.ts:200-210](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L200-L210)|13 句時開始組提示，在等待模組時以已收回版本取代第 5 句|提示仍有原句「不可見」|只使用剩下的 12 句|
|[G45](../../../tests/logic-1228/01-group-logic.test.ts#L350)|高|關閉工具仍分派文字動作<br>[lib/group-chat-engine.ts:520-523](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L520-L523)<br>[lib/group-chat-engine.ts:1170-1179](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L1170-L1179)<br>[lib/group-chat-engine.ts:1252-1274](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L1252-L1274)|停用工具且清單空，模擬甲回傳文字動作|執行器收到假動作|不應分派|
|[G46](../../../tests/logic-1228/01-group-logic.test.ts#L353)|高|內心動作被分派<br>[lib/group-chat-engine.ts:1170-1179](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L1170-L1179)<br>[lib/group-chat-engine.ts:1252-1274](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L1252-L1274)|甲說先不用，動作僅在內心區塊|執行器收到假動作|只解析可執行區域|
|[G47](../../../tests/logic-1228/01-group-logic.test.ts#L356)|高|收回後舊摘要仍存入<br>[lib/group-chat-engine.ts:361-370](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts#L361-L370)<br>[lib/chat-storage.ts:1548-1551](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1548-L1551)|140 句觸發摘要，請求送出後收回第一句，模型回來仍含該句|確認原句已收回，重讀話題盒仍新增 1 盒|捨棄舊結果或按新內容重做|

## 懷疑

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[G39](../../../tests/logic-1228/01-group-logic.test.ts#L307)|中|跨年重用同一段群聊<br>[lib/group-aftertalk.ts:139-154](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts#L139-L154)|23:43 後無發言，23:59 已記用過但私聊未留下新訊息，00:03 再查|同段又排定|若同段限一次，跨日也不應再排|

G39 確實又得到排程，但規格只明定每日限額。這個失敗斷言是假設同一次聚談跨日也應去重。未算入已確認。

未證實真機連點能在卸載前造成兩次建立或掛斷、實際麥克風是否重開、一般輸入是否能直接觸發群外代付或領款，以及一般生成是否仍保存 G24 的舊式內心原文。G45–46 沒有測試執行器後續是否會拒絕。這些影響不另計錯誤。

## 已讀與未讀

前輪聊天 197 檔現已全部讀過。私聊及共用模組的 290 檔列在[私聊逐檔清單](01-private-files.md)。該頁當時尚待讀取的群聊專屬檔案，已在本輪全部讀完，含新增的群後私訊。兩份合計 306 檔。群聊專屬清單內未讀 0 檔。跨 App 和通用依賴仍依私聊清單末段另列，並未把它們算進通讀。

|全檔讀完|行數|重點|
|---|---:|---|
|[components/chat/group-create-modal.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-create-modal.tsx)|163|建群、成員選擇、預設名、旁觀|
|[components/chat/group-extras-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-extras-section.tsx)|129|路人表單、頭像讀取、刪除時機|
|[components/chat/group-topic-item.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-topic-item.tsx)|120|摘要列表及手動重試與刪除|
|[components/chat/group-call-screen.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/group-call-screen.tsx)|870|群語音、視訊、辨識、掛斷、音訊、字幕|
|[lib/group-action-target.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-action-target.ts)|31|群名正規化與成員資格|
|[lib/group-admin.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-admin.ts)|358|管理員矩陣、移除、邀請、禁言、名單|
|[lib/group-aftertalk.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-aftertalk.ts)|211|群後私聊條件、次數、日期、提示詞|
|[lib/group-chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-chat-engine.ts)|1617|身分和提示組裝、群回覆解析、原生及文字動作、線下、摘要、預覽|
|[lib/group-continue.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-continue.ts)|52|未輸入時接續、空窗期|
|[lib/group-extras.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-extras.ts)|118|路人限額、名字、允許發言內容|
|[lib/group-membership.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-membership.ts)|47|新舊進退群紀錄與可見期間|
|[lib/group-now.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-now.ts)|142|作息、最近發言與心情|
|[lib/group-private-gap.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-private-gap.ts)|63|成員私聊區段、空窗、缺席|
|[lib/group-topic-boxes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts)|350|整理門檻、游標、保留、挑選與記錄|
|[lib/group-topic-share-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-share-runner.ts)|65|非同步分享、成員存在、寫入失敗|
|[lib/group-topic-share.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-share.ts)|123|相似度、時窗、來源與成員記憶|

## 重跑方式

從倉庫根目錄，Node 24，在獨立目錄只加測試。每份測試分開執行，失敗會回傳非零。

```sh
git fetch origin main qa/float-logic-1228
git worktree add --detach ../float-group-review 97d4c39d5ff9a70a2a88d350e26416382d652927
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-group-review
cd ../float-group-review
npm ci
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-group-calls.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-group-logic.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-group-room.test.ts
```
