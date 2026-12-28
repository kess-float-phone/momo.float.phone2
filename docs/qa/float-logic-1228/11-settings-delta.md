# 設定 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 9 例，另列懷疑 0 例，通過 2 例。原失敗案例中有 261 例本次通過。

Evan，請跑清單中的九份 -recheck 及原 services、weixin。原 backup 的模擬回應只有 json，卡在 SET212 的重試，已停止該測試行程，以 text 替身重跑到最後。九項涵蓋各式數字、跨年當地日、上限重號、拖曳和慢讀、模式與按鈕、次數與釋放量、繼承、群聊私聊隔離、壞檔和斷線。回歸更新時間替身、按 key 重建輸入、跨頁差異儲存、顯示通知、角色刪除後全域身份、讀不到時拒絕、接入工具模式切換、秒數顯示、雲端合併參數、明示內建不可改與換引擎前的結果。SET30 是直接推入空記錄，非載入舊檔。SET262、263 仍應核對 LINE 群聊。EX09、10 同編號雲端優先，無異常列時本機獨有項可保留。元件、模型與存取使用測試替身，沒有操作真實帳戶或雲端。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[EX01](../../../tests/logic-1228/11-settings-manual-recheck.test.ts#L374)|中|清單夾空值整批不能選<br>[components/settings/api-settings.tsx:253-265](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/api-settings.tsx#L253-L265)|抓取模型，伺服器回一個 m 和 null|報無法讀取 id|保留一個可用模型並提示異常|
|[EX02](../../../tests/logic-1228/11-settings-manual-recheck.test.ts#L377)|中|舊方案按儲存拋錯<br>[lib/settings-storage.ts:697-718](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/settings-storage.ts#L697-L718)<br>[components/settings/api-settings.tsx:201-216](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/api-settings.tsx#L201-L216)|讀有編號與名稱但缺 defaultModel 的設定，編輯後打勾|對 undefined 呼叫 trim|提示補填或以空字串初始化|
|[EX03](../../../tests/logic-1228/11-settings-manual-recheck.test.ts#L380)|中|測試的模型與儲存值不同<br>[components/settings/api-settings.tsx:215](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/api-settings.tsx#L215)<br>[components/settings/api-settings.tsx:303-310](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/api-settings.tsx#L303-L310)<br>[lib/api-helpers.ts:192-195](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/api-helpers.ts#L192-L195)|模型名頭尾各貼兩個空格，先測試再儲存|呼叫端收到空格，存檔卻無空格|測試與儲存使用相同模型名稱|
|[EX04](../../../tests/logic-1228/11-settings-manual-recheck.test.ts#L384)|低|清單計數未去掉空格<br>[components/settings/api-settings.tsx:253-270](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/api-settings.tsx#L253-L270)|回傳 m 和前後有空白的 m|報拿到兩個|依儲存的名稱去重，顯示一個|
|[EX05](../../../tests/logic-1228/11-settings-manual-recheck.test.ts#L387)|中|舊世界書遷移帶入重號<br>[lib/settings-db.ts:106-127](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/settings-db.ts#L106-L127)|舊清單 id 均為 one，名稱甲乙，首次讀取|快取兩筆卻只有一個編號|區分兩筆或保留原文待核對，不能讓一個編號指兩本|
|[EX06](../../../tests/logic-1228/11-settings-backup-recheck.test.ts#L354)|高|本機壞一列，恢復後另筆完好設定消失<br>[lib/data-management/idb.ts:192-210](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/idb.ts#L192-L210)<br>[lib/data-management/idb.ts:763-765](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/idb.ts#L763-L765)<br>[lib/cloud-backup/engine.ts:929-932](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/cloud-backup/engine.ts#L929-L932)|本機 API 陣列含 local 和 null，雲端只有 remote，依雲端恢復參數匯入|整份替換，local 消失且錯誤清單空|保留獨有的有效列或在覆蓋前擋下|
|[EX07](../../../tests/logic-1228/11-settings-backup-recheck.test.ts#L359)|高|雲端一列損壞連累本機其他設定<br>[lib/data-management/idb.ts:192-210](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/idb.ts#L192-L210)<br>[lib/data-management/idb.ts:763-765](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/idb.ts#L763-L765)|本機只有 local，雲端為 remote 和 null|本機獨有資料無提示消失|保留本機有效列，標出讀不到的值|
|[EX08](../../../tests/logic-1228/11-settings-backup-recheck.test.ts#L364)|中|只有內建預設時重複匯入綁定<br>[lib/data-management/idb.ts:166-181](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/idb.ts#L166-L181)<br>[lib/data-management/idb.ts:768-775](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/idb.ts#L768-L775)|手機僅內建預設，合併匯入兩筆相同角色 a|留下兩筆 a|同 SET198 只補一筆|
|[EX11](../../../tests/logic-1228/11-settings-bindings-recheck.test.ts#L263)|中|本機頭像讀完蓋掉後貼的網址<br>[components/settings/user-identity.tsx:221-225](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/user-identity.tsx#L221-L225)<br>[components/settings/user-identity.tsx:252-253](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/user-identity.tsx#L252-L253)|同一身份選本機圖，未完成時貼新網址，等舊讀取完成再儲存|存成舊圖|保留最後填的網址|

## 懷疑

本次沒有新增。

## 原測試回歸

沿用[上次逐項報告](11-settings-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 296 個通過，31 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[11-settings-backup-recheck](../../../tests/logic-1228/11-settings-backup-recheck.test.ts)|SET184、SET185、SET186、SET187、SET188、SET189、SET190、SET191、SET192、SET194、SET195、SET196、SET197、SET198、SET199、SET200、SET201、SET202、SET203、SET204、SET205、SET206、SET207、SET208、SET209、SET210、SET211、SET212、SET213、SET214、SET215、SET216、SET217|SET193|37|
|[11-settings-bindings-recheck](../../../tests/logic-1228/11-settings-bindings-recheck.test.ts)|SET43、SET44、SET45、SET46、SET47、SET50、SET51、SET52、SET53、SET54、SET55、SET56、SET57、SET58、SET59、SET60、SET61、SET63、SET64、SET65|SET48、SET49、SET62|23|
|[11-settings-bridges-recheck](../../../tests/logic-1228/11-settings-bridges-recheck.test.ts)|SET253、SET254、SET255、SET256、SET257、SET258、SET259、SET260、SET261、SET264、SET265、SET266、SET267、SET268、SET269、SET270、SET271|SET262、SET263|18|
|[11-settings-extras-recheck](../../../tests/logic-1228/11-settings-extras-recheck.test.ts)|SET93、SET94、SET95、SET96、SET98、SET99、SET100、SET102、SET103、SET104、SET105、SET106、SET107、SET109、SET110、SET111、SET112、SET113、SET114、SET115、SET116、SET117、SET118、SET119、SET120、SET121|SET97、SET101、SET108|30|
|[11-settings-manual-recheck](../../../tests/logic-1228/11-settings-manual-recheck.test.ts)|SET01、SET02、SET03、SET04、SET05、SET06、SET07、SET09、SET10、SET11、SET12、SET13、SET14、SET15、SET16、SET17、SET18、SET19、SET20、SET21、SET22、SET23、SET24、SET25、SET26、SET27、SET28、SET29、SET31、SET32、SET33、SET34、SET35、SET36、SET37、SET39、SET40、SET41、SET42|SET08、SET30、SET38|47|
|[11-settings-panels-recheck](../../../tests/logic-1228/11-settings-panels-recheck.test.ts)|SET237、SET238、SET239、SET240、SET241、SET242、SET243、SET244、SET245、SET246、SET247、SET248、SET249、SET250、SET251、SET252|—|17|
|[11-settings-presets-recheck](../../../tests/logic-1228/11-settings-presets-recheck.test.ts)|SET66、SET67、SET68、SET69、SET70、SET71、SET72、SET73、SET74、SET75、SET76、SET78、SET79、SET80、SET81、SET85|SET77、SET82、SET83、SET84、SET86、SET87、SET88、SET89、SET90、SET91、SET92|18|
|[11-settings-services](../../../tests/logic-1228/11-settings-services.test.ts)|SET122、SET123、SET124、SET125、SET126、SET127、SET128、SET129、SET130、SET131、SET132、SET133、SET134、SET135、SET136、SET137、SET138、SET139|—|21|
|[11-settings-storage-recheck](../../../tests/logic-1228/11-settings-storage-recheck.test.ts)|SET218、SET219、SET220、SET221、SET222、SET223、SET224、SET225、SET226、SET227、SET228、SET229、SET230、SET231、SET232、SET233、SET234、SET235、SET236|—|21|
|[11-settings-toolbox-recheck](../../../tests/logic-1228/11-settings-toolbox-recheck.test.ts)|SET142、SET143、SET144、SET145、SET146、SET147、SET148、SET149、SET150、SET151、SET152、SET153、SET154、SET155、SET156、SET157、SET158、SET159、SET160、SET161、SET162、SET163、SET164、SET165、SET166、SET167、SET168、SET169、SET170、SET171、SET173、SET174、SET175、SET176、SET177、SET178、SET179、SET180、SET181、SET182、SET183|SET140、SET141、SET172|45|
|[11-settings-weixin](../../../tests/logic-1228/11-settings-weixin.test.ts)|SET272、SET273、SET274、SET275、SET276、SET278、SET280、SET282、SET283、SET284、SET285、SET286、SET287、SET290、SET291、SET292|SET277、SET279、SET281、SET288、SET289|19|

## 已讀與未讀

原逐行清單沿用，以下補讀 45 個檔案的新版差異，另核對 0 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 變更 [components/cloud-backup-scheduler.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/cloud-backup-scheduler.tsx)，與 #411 比對
- 變更 [components/debug-prompt-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/debug-prompt-panel.tsx)，與 #411 比對
- 變更 [components/phone-settings-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/phone-settings-app.tsx)，與 #411 比對
- 變更 [components/settings/agent-computer-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/agent-computer-settings.tsx)，與 #411 比對
- 變更 [components/settings/api-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/api-settings.tsx)，與 #411 比對
- 變更 [components/settings/auto-api-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/auto-api-page.tsx)，與 #411 比對
- 變更 [components/settings/binding-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/binding-manager.tsx)，與 #411 比對
- 變更 [components/settings/cloud-services-setup.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/cloud-services-setup.tsx)，與 #411 比對
- 變更 [components/settings/data-management.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/data-management.tsx)，與 #411 比對
- 變更 [components/settings/float-ball-appearance.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/float-ball-appearance.tsx)，與 #411 比對
- 變更 [components/settings/image-generation-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/image-generation-settings.tsx)，與 #411 比對
- 變更 [components/settings/length-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/length-settings.tsx)，與 #411 比對
- 變更 [components/settings/line-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/line-settings.tsx)，與 #411 比對
- 變更 [components/settings/moderation-center.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/moderation-center.tsx)，與 #411 比對
- 變更 [components/settings/preset-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/preset-manager.tsx)，與 #411 比對
- 變更 [components/settings/regex-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/regex-manager.tsx)，與 #411 比對
- 變更 [components/settings/toolbox-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/toolbox-settings.tsx)，與 #411 比對
- 變更 [components/settings/usage-log-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/usage-log-panel.tsx)，與 #411 比對
- 變更 [components/settings/user-identity.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/user-identity.tsx)，與 #411 比對
- 變更 [components/settings/voice-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/voice-settings.tsx)，與 #411 比對
- 變更 [components/settings/weixin-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/weixin-settings.tsx)，與 #411 比對
- 變更 [components/settings/worldbook-docx-preview.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/settings/worldbook-docx-preview.tsx)，與 #412 比對
- 變更 [lib/auto-api.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/auto-api.ts)，與 #411 比對
- 變更 [lib/builtin-preset.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/builtin-preset.ts)，與 #411 比對
- 變更 [lib/cloud-backup/engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/cloud-backup/engine.ts)，與 #413 比對
- 變更 [lib/cloud-backup/storage-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/cloud-backup/storage-client.ts)，與 #411 比對
- 變更 [lib/cloud-deploy-status.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/cloud-deploy-status.ts)，與 #411 比對
- 變更 [lib/data-management/backup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/backup.ts)，與 #413 比對
- 變更 [lib/data-management/idb.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/idb.ts)，與 #413 比對
- 變更 [lib/data-management/modules.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/modules.ts)，與 #413 比對
- 變更 [lib/data-management/serializers.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/serializers.ts)，與 #411 比對
- 變更 [lib/data-management/types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/data-management/types.ts)，與 #411 比對
- 變更 [lib/image-generation-binding.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/image-generation-binding.ts)，與 #413 比對
- 變更 [lib/image-generation-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/image-generation-service.ts)，與 #411 比對
- 變更 [lib/length-limits.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/length-limits.ts)，與 #413 比對
- 變更 [lib/preset-factory-compat.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/preset-factory-compat.ts)，與 #411 比對
- 變更 [lib/settings-db.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/settings-db.ts)，與 #411 比對
- 變更 [lib/settings-delete-notice.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/settings-delete-notice.ts)，與 #411 比對
- 變更 [lib/settings-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/settings-storage.ts)，與 #411 比對
- 變更 [lib/storage-space.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/storage-space.ts)，與 #411 比對
- 變更 [lib/thinking-level.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/thinking-level.ts)，與 #411 比對
- 變更 [lib/tool-executor.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/tool-executor.ts)，與 #411 比對
- 變更 [lib/tool-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/tool-storage.ts)，與 #411 比對
- 變更 [lib/tts-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/tts-service.ts)，與 #414 比對
- 變更 [lib/usage-log.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/usage-log.ts)，與 #411 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/11-settings-backup-recheck.test.ts tests/logic-1228/11-settings-bindings-recheck.test.ts tests/logic-1228/11-settings-bridges-recheck.test.ts tests/logic-1228/11-settings-extras-recheck.test.ts tests/logic-1228/11-settings-manual-recheck.test.ts tests/logic-1228/11-settings-panels-recheck.test.ts tests/logic-1228/11-settings-presets-recheck.test.ts tests/logic-1228/11-settings-storage-recheck.test.ts tests/logic-1228/11-settings-toolbox-recheck.test.ts tests/logic-1228/11-settings-services.test.ts tests/logic-1228/11-settings-weixin.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
