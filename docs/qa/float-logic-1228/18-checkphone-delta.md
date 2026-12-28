# 查手機 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 15 例，另列懷疑 4 例，通過 5 例。原失敗案例中有 250 例本次通過。

Evan，desktop 和 social 改跑對應的 recheck，接回 compareTime 和 clipText。原測試覆蓋九項，包含貼上、跨年與時區、筆數、批次和中斷、角色歸屬、金額次數、快照一致、撤回與權限、失敗保留。CF61–69 等原先的真實資料路徑本次已通過。CZ01–04 用同一份真實資料比較頁面重查及重新生成，CZ07 刪留言重查已消失。CZ05、06 由假模型刻意複述，特列懷疑。其餘對照為待付款、待出貨、半形千分位、YouTube 否定句。生成只使用假回應，存檔為測試資料。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[CZ01](../../../tests/logic-1228/18-checkphone-revision.test.ts#L38)|高|貼文已移除的圖說仍在快照<br>[lib/checkphone-engine.ts:1297-1311](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1297-L1311)<br>[components/checkphone/checkphone-chat-page.tsx:499-503](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L499-L503)|以含「私人舊地址」圖說的貼文生成聊天，移除圖說後用舊快照走頁面的重新檢查|全新生成已空，重查舊快照仍有舊地址|圖說跟隨可見原文|
|[CZ02](../../../tests/logic-1228/18-checkphone-revision.test.ts#L43)|高|換圖仍讀舊資產<br>[lib/checkphone-engine.ts:1297-1311](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1297-L1311)<br>[components/checkphone/checkphone-chat-page.tsx:531-546](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L531-L546)|同貼文把 asset://old 換成 asset://new，重查舊快照|交給頁面的網址仍為 old，未連外讀圖|只指向 new|
|[CZ03](../../../tests/logic-1228/18-checkphone-revision.test.ts#L48)|高|編輯留言後仍顯示編輯前內容<br>[lib/checkphone-engine.ts:1301-1310](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1301-L1310)<br>[components/checkphone/checkphone-chat-page.tsx:1710](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L1710)|生成後把留言「舊地址」改成「新內容」，再重查|只查編號，舊地址仍在，新生成則正確|同步最新可見文字|
|[CZ08](../../../tests/logic-1228/18-checkphone-revision.test.ts#L74)|中|第七本相簿被裁，但相片仍在<br>[lib/checkphone-engine.ts:5427-5441](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L5427-L5441)<br>[components/checkphone/checkphone-photos-page.tsx:364](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-photos-page.tsx#L364)|模型回七本相簿各一張|留下相片找不到所屬相簿|相片和相簿裁切後引用一致|
|[CZ09](../../../tests/logic-1228/18-checkphone-revision.test.ts#L78)|中|退款被算為待收貨<br>[lib/checkphone-engine.ts:7109-7113](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L7109-L7113)<br>[lib/checkphone-engine.ts:7222-7224](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L7222-L7224)|只有一筆「待退款」且沒有總計|待收貨 1|0|
|[CZ10](../../../tests/logic-1228/18-checkphone-revision.test.ts#L78)|中|取消後仍算待收貨<br>[lib/checkphone-engine.ts:7109-7113](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L7109-L7113)<br>[lib/checkphone-engine.ts:7222-7224](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L7222-L7224)|一筆「已取消，等待退款」|待收貨 1|0|
|[CZ13](../../../tests/logic-1228/18-checkphone-revision.test.ts#L78)|中|未完成被當成完成<br>[lib/checkphone-engine.ts:7109-7113](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L7109-L7113)<br>[lib/checkphone-engine.ts:7222-7224](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L7222-L7224)|一筆「未完成配送」|待收貨 0|1|
|[CZ14](../../../tests/logic-1228/18-checkphone-revision.test.ts#L84)|中|指定非閏年 2/29 錯排三月<br>[components/checkphone/checkphone-chat-page.tsx:270-279](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L270-L279)|聊天排序帶入 2023-02-29 12:00|當作 3/1 中午|日期無效，排名回 0|
|[CZ15](../../../tests/logic-1228/18-checkphone-revision.test.ts#L84)|中|無年份的十三月被接受<br>[components/checkphone/checkphone-chat-page.tsx:224-233](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L224-L233)|13月1日 12:00|歸到合法的一月|拒絕不存在的月份|
|[CZ16](../../../tests/logic-1228/18-checkphone-revision.test.ts#L84)|低|24:59 溢到明天<br>[components/checkphone/checkphone-chat-page.tsx:222-236](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L222-L236)|聊天時間 24:59|隔天 00:59|無效時刻不參與正常排名|
|[CZ17](../../../tests/logic-1228/18-checkphone-revision.test.ts#L84)|中|寫年份就略過時分檢查<br>[components/checkphone/checkphone-chat-page.tsx:264-268](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L264-L268)|2024年2月29日 28:60|3/1 05:00|拒絕非法時間|
|[CZ18](../../../tests/logic-1228/18-checkphone-revision.test.ts#L86)|中|全形千分位件數縮成一件<br>[components/checkphone/checkphone-shopping-page.tsx:108-116](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-shopping-page.tsx#L108-L116)<br>[components/checkphone/checkphone-shopping-page.tsx:220-228](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-shopping-page.tsx#L220-L228)|給商品件數 ×１，２００|只算 1，半形同值回 1200|1200，合計也使用完整件數|
|[CZ20](../../../tests/logic-1228/18-checkphone-revision.test.ts#L91)|中|「還沒有看完」被算完播<br>[components/checkphone/checkphone-bilibili-page.tsx:80-88](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-bilibili-page.tsx#L80-L88)|10 分鐘影片，進度寫還沒有看完|100%|沒有完播不得補成 100%|
|[CZ22](../../../tests/logic-1228/18-checkphone-revision.test.ts#L93)|低|全形時長的進度歸零<br>[components/checkphone/checkphone-bilibili-page.tsx:73-92](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-bilibili-page.tsx#L73-L92)|進度 ０５：００，時長 １０：００|0%|50%|
|[CZ23](../../../tests/logic-1228/18-checkphone-revision.test.ts#L94)|低|百分號前有空格就被當秒<br>[components/checkphone/checkphone-bilibili-page.tsx:80-92](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-bilibili-page.tsx#L80-L92)|10 分鐘影片，進度 ３０ ％|5%|30%|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[CZ04](../../../tests/logic-1228/18-checkphone-revision.test.ts#L54)|低|取消讚後仍有一讚<br>[lib/checkphone-engine.ts:1297-1311](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1297-L1311)<br>[components/checkphone/checkphone-chat-page.tsx:1636](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx#L1636)|按讚、建立快照、取消讚，重查|1 贊，新生成是 0 贊|跟來源一起歸零，是否允許保留舊統計待確認|
|[CZ05](../../../tests/logic-1228/18-checkphone-revision.test.ts#L59)|高|隱藏貼文的內容出現在補充對話<br>[lib/checkphone-engine.ts:1380-1388](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1380-L1388)<br>[lib/checkphone-engine.ts:6328-6352](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L6328-L6352)|請求送出後設貼文不可見，讓模型替身在阿春的回覆逐字抄回貼文|真實貼文已剔除，補充對話還留原文。未驗證真模型會照抄|來源權限變更後不採用含該原文的結果|
|[CZ06](../../../tests/logic-1228/18-checkphone-revision.test.ts#L64)|高|收回私聊原文可能經補充對話再次送出<br>[lib/checkphone-engine.ts:1272-1279](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1272-L1279)<br>[lib/checkphone-engine.ts:1317-1323](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1317-L1323)<br>[lib/checkphone-engine.ts:1380-1388](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1380-L1388)|送出後收回，模型替身把原文當阿春的訊息回傳，下一輪使用這份快照|第二次請求帶有已收回原文。發生前提為模型照抄，尚無真模型證據|作廢或重新組裝含已收回內容的補充資料|
|[CZ24](../../../tests/logic-1228/18-checkphone-revision.test.ts#L95)|中|同名成員舊發言推成自己說的<br>[lib/checkphone-engine.ts:1183-1199](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts#L1183-L1199)|兩人都叫甲，舊群訊息只有 senderName 甲，沒有編號|判為本人發出，無法得知真實發話人|有歧義時保留未知，不確定舊資料的降級規則|

## 原測試回歸

沿用[上次逐項報告](18-checkphone-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 287 個通過，22 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[18-checkphone-chat](../../../tests/logic-1228/18-checkphone-chat.test.ts)|CF150、CF151、CF152、CF153、CF154、CF155、CF156、CF157、CF158、CF159、CF160、CF161、CF162、CF163、CF164、CF165|—|17|
|[18-checkphone-desktop-recheck](../../../tests/logic-1228/18-checkphone-desktop-recheck.test.ts)|CF38、CF39、CF40、CF41、CF42、CF43、CF44、CF45、CF46、CF47、CF48、CF49、CF50、CF51、CF52、CF53、CF55|CF54|19|
|[18-checkphone-engine](../../../tests/logic-1228/18-checkphone-engine.test.ts)|CF56、CF57、CF58、CF59、CF60、CF61、CF62、CF63、CF64、CF65、CF66、CF67、CF68、CF69、CF70、CF71、CF72、CF73、CF74、CF75、CF76、CF77、CF78、CF79、CF80、CF81、CF82、CF83、CF84、CF85、CF86、CF87、CF88|—|38|
|[18-checkphone-fields](../../../tests/logic-1228/18-checkphone-fields.test.ts)|CF89、CF90、CF91、CF92、CF93、CF94、CF95、CF96、CF97、CF98、CF99、CF100、CF101、CF102、CF103、CF110、CF111、CF112、CF113、CF114、CF115、CF116、CF117|CF104、CF105、CF106、CF107、CF108、CF109|29|
|[18-checkphone-links](../../../tests/logic-1228/18-checkphone-links.test.ts)|CF118、CF121、CF122、CF123、CF124、CF125、CF126、CF127、CF128、CF129、CF130、CF131、CF132、CF133、CF134、CF135、CF136、CF137、CF138、CF139、CF140、CF141、CF142、CF143、CF144、CF145、CF146、CF147、CF148、CF149|CF119、CF120|33|
|[18-checkphone-manual](../../../tests/logic-1228/18-checkphone-manual.test.ts)|CF01、CF02、CF03、CF04、CF05、CF06、CF07、CF08、CF09、CF10、CF11、CF12、CF13、CF14、CF15、CF16、CF17、CF18、CF21、CF22、CF23、CF24、CF25、CF26、CF27、CF28、CF29、CF30、CF31、CF32、CF33、CF34、CF37|CF19、CF20、CF35、CF36|37|
|[18-checkphone-media](../../../tests/logic-1228/18-checkphone-media.test.ts)|CF247、CF248、CF249、CF250、CF251、CF252、CF253、CF256、CF257、CF258、CF259、CF260、CF261、CF262、CF263、CF264、CF265、CF266、CF267、CF268、CF269、CF271|CF254、CF255、CF270、CF272|30|
|[18-checkphone-pages](../../../tests/logic-1228/18-checkphone-pages.test.ts)|CF166、CF167、CF168、CF169、CF170、CF171、CF172、CF173、CF174、CF175、CF177、CF179、CF180、CF181、CF182、CF183、CF184、CF185、CF186、CF187、CF188、CF189、CF190|CF176、CF178|26|
|[18-checkphone-social-recheck](../../../tests/logic-1228/18-checkphone-social-recheck.test.ts)|CF191、CF192、CF193、CF194、CF195、CF196、CF197、CF198、CF200、CF201、CF202、CF203、CF204、CF205、CF206、CF207、CF208、CF209、CF210、CF211、CF212、CF213、CF214、CF215、CF216、CF217、CF218、CF219、CF220、CF222、CF223、CF224、CF225、CF226、CF227、CF228、CF229、CF230、CF231、CF232、CF233、CF234、CF235、CF236、CF237、CF239、CF240、CF241、CF242、CF243、CF244、CF245、CF246|CF199、CF221、CF238|58|

## 已讀與未讀

原逐行清單沿用，以下補讀 33 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/checkphone/checkphone-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-app.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-assets-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-assets-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-bilibili-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-bilibili-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-browser-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-browser-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-chat-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-chat-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-debug-error-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-debug-error-card.tsx)，與 #415 比對
- 變更 [components/checkphone/checkphone-douban-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-douban-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-douyin-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-douyin-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-email-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-email-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-home.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-home.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-instagram-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-instagram-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-messages-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-messages-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-music-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-music-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-notes-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-notes-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-phone-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-phone-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-photos-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-photos-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-reading-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-reading-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-reddit-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-reddit-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-shopping-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-shopping-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-steam-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-steam-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-takeout-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-takeout-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-telegram-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-telegram-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-weibo-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-weibo-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-x-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-x-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-xiaohongshu-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-xiaohongshu-page.tsx)，與 #413 比對
- 變更 [components/checkphone/checkphone-youtube-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/checkphone/checkphone-youtube-page.tsx)，與 #413 比對
- 變更 [lib/checkphone-batch-split.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-batch-split.ts)，與 #413 比對
- 變更 [lib/checkphone-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-engine.ts)，與 #413 比對
- 變更 [lib/checkphone-factory-compat.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-factory-compat.ts)，與 #413 比對
- 變更 [lib/checkphone-money.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-money.ts)，與 #413 比對
- 變更 [lib/checkphone-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-storage.ts)，與 #413 比對
- 變更 [lib/checkphone-text-compat.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/checkphone-text-compat.ts)，與 #413 比對
- 變更 [lib/peek-phone.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/peek-phone.ts)，與 #415 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/18-checkphone-chat.test.ts tests/logic-1228/18-checkphone-desktop-recheck.test.ts tests/logic-1228/18-checkphone-engine.test.ts tests/logic-1228/18-checkphone-fields.test.ts tests/logic-1228/18-checkphone-links.test.ts tests/logic-1228/18-checkphone-manual.test.ts tests/logic-1228/18-checkphone-media.test.ts tests/logic-1228/18-checkphone-pages.test.ts tests/logic-1228/18-checkphone-revision.test.ts tests/logic-1228/18-checkphone-social-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
