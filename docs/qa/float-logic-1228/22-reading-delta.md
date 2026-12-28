# 閱讀 · 版本補讀

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　新增重現 21 例，另列懷疑 4 例，通過 5 例。原失敗案例中有 91 例本次通過。

Evan，優先看 QZ01–05、16–17、21–24。使用者只要說明，回答示範「刪除」卻會動到紙條。重試舊的一輪會帶上她剛剛刪掉的字。另一個方向是除錯預覽漏掉真正要傳的個人筆記。切角色時晚回覆不再顯示給別人，RE50–52、RE57、RE60、RE98、RE100、RE164、RE166、RE168 本次通過。RE102、103 關鍵字只在正文時仍未觸發，沿用原報告的判定。

九項重查涵蓋全形、換行與輸入界線，閏日跨年和摘要時間，0、6、7、20、21、30、31、300、301 的清單或範圍，連按、斷線、遲到與跨頁，拒絕和同名判斷，重試和重複請求，選人和進度，角色卡、世界書、記憶、撤回和失敗保稿。閱讀沒有付款或週起始欄。原批次之後 main 又合入 #421，本頁包括從 #420 到 #421 的所有閱讀元件及 lib 變更，另核對 styles/chat.css 這次變更、除錯預覽和彈窗相關行。替換四套測試以配合新匯入、書架計數、書本 key、草稿角色、關閉和重試提示、批註選單與按鈕改名。採實際函式、元件回呼和記憶組裝，掛載器替代 DOM、計時、儲存或網路。QZ01–05 使用固定回覆，QZ21 驗到重試參數和同一組裝函式，QZ23–24 檢查攔下的外送請求。未測真機長按、實際模型頻率與兩台裝置同步。

補正 RE26。舊測試用的 script 不支援新版呼叫的 remove，造成斷言失敗。補齊後兩次斷線各載入一次，也各清理一次，RE26 撤回。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[QZ01](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L300)|高|換行例句刪掉紙條<br>[lib/reading-engine.ts:279-307](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L279-L307)<br>[components/reading/reading-viewer.tsx:1902-1909](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1902-L1909)|給甲已有批註 n，回覆「我不會刪除，例如：」換行接【刪除批註 ID=n】|n 消失|保留原文|
|[QZ02](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L300)|高|否定後換行照改<br>[lib/reading-engine.ts:279-307](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L279-L307)<br>[components/reading/reading-viewer.tsx:1909-1919](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1909-L1919)|甲回「請不要這樣寫」換行示範改 n 為寄錯人|原註解變成寄錯人|維持上一句|
|[QZ03](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L300)|中|另一種範例格式新增<br>[lib/reading-engine.ts:260-264](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L260-L264)<br>[lib/reading-engine.ts:294-307](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L294-L307)|回「舉例」及方括號批註 1 的示範|多存一張示範紙條|僅顯示說明|
|[QZ04](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L300)|高|不想刪仍刪<br>[lib/reading-engine.ts:275-286](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L275-L286)|甲回我不想刪，緊接刪 n 的標記|n 被移除|識別拒絕|
|[QZ05](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L300)|高|一個示範含兩個標記<br>[lib/reading-engine.ts:279-286](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L279-L286)|範例二字後連貼兩次刪 n|第一個被擋，第二個刪掉 n|整組只作例句|
|[QZ06](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L304)|低|結束頁越界仍請求<br>[components/reading/reading-viewer.tsx:1219-1235](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1219-L1235)|31 頁 PDF 預批註 30 到 32|自動改至 31 並送一次|提示或先確認實際頁碼|
|[QZ07](../../../tests/logic-1228/22-reading-together.test.ts#L26)|高|摘要提前知道章名<br>[lib/reading-together.ts:82-96](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L82-L96)<br>[lib/reading-together.ts:114-115](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L114-L115)<br>[lib/memory-summarizer.ts:816-821](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/memory-summarizer.ts#L816-L821)|台北閏日 11 時讀序，10 分才到結局，取至 05 分|批註停在序，卻說已看到「結局是雪」|只說截止前到過的章名或略去|
|[QZ08](../../../tests/logic-1228/22-reading-together.test.ts#L31)|中|改字繞過總字數<br>[lib/reading-together.ts:66-75](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L66-L75)<br>[lib/reading-together.ts:130-134](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L130-L134)|七則留六，將六則各改成兩百字|每則只剩 80，合計 480|更新後合計亦不超過 300|
|[QZ09](../../../tests/logic-1228/22-reading-together.test.ts#L36)|中|閃一下算讀到了結局<br>[lib/reading-together.ts:241-248](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L241-L248)<br>[lib/reading-together.ts:114-115](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L114-L115)|前兩頁停 10 和 4 秒，第 15 秒跳至結局|結局永久成為當日最高章|沒有一章滿 15 秒先不記章名|
|[QZ13](../../../tests/logic-1228/22-reading-together.test.ts#L63)|高|收回未讀的問句仍算選過<br>[components/reading/use-reading-together.ts:40-44](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/use-reading-together.ts#L40-L44)<br>[components/reading/use-reading-together.ts:54-74](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/use-reading-together.ts#L54-L74)|未選陪讀，只有同名書的唯一提問已撤回且未讀，停 60 秒|自動帶上的人得到共讀紀錄|沒有選人、有效討論或批註時不記|
|[QZ14](../../../tests/logic-1228/22-reading-together.test.ts#L64)|高|同書名誤認陪讀對象<br>[components/reading/use-reading-together.ts:41-44](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/use-reading-together.ts#L41-L44)<br>[components/reading/reading-viewer.tsx:1788-1795](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1788-L1795)|曾陪讀第一冊，開同名不同 ID 新書 60 秒，未選人|新書也記給該角色|用書 ID 區分，舊紀錄不確定時不要替她選|
|[QZ15](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L310)|中|連按存兩筆<br>[components/reading/reading-viewer.tsx:1418-1425](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1418-L1425)|選字寫新註，寫入慢時連按儲存|同文兩個 ID|只存一筆|
|[QZ16](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L311)|高|成功時後打的字消失<br>[components/reading/reading-viewer.tsx:1418-1425](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1418-L1425)<br>[components/reading/reading-viewer.tsx:3298-3306](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L3298-L3306)|輸入前文、按儲存、再打後文，讓第一筆成功|框關閉，只有前文|保留變動後的稿|
|[QZ17](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L311)|高|失敗時新稿退回<br>[components/reading/reading-viewer.tsx:1418-1425](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1418-L1425)|同上，但儲存失敗|顯示字還在，實際只剩前文|保留前文後文並提示|
|[QZ18](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L312)|中|同頁多筆書籤<br>[components/reading/reading-viewer.tsx:2439-2450](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L2439-L2450)|PDF 寫入慢時連點夾書籤兩次|同一頁兩筆|同頁至多一筆|
|[QZ19](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L315)|中|夾書籤靜默失敗<br>[lib/reading-storage.ts:307-314](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-storage.ts#L307-L314)<br>[components/reading/reading-viewer.tsx:1402-1411](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1402-L1411)|另頁刪書後原頁點夾書籤，模擬儲存層回 false|既未存也無提醒|說明書已不存在|
|[QZ20](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L316)|低|截下半個表情<br>[components/reading/reading-viewer.tsx:2446-2453](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L2446-L2453)|首段 59 字再加 🌿，夾書籤|quote 末尾孤立高代理碼|保留完整表情或略去|
|[QZ21](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L321)|高|刪除後重送舊批註<br>[components/reading/reading-viewer.tsx:1828-1833](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1828-L1833)<br>[lib/reading-engine.ts:219-224](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L219-L224)|帶私人批註討論失敗，從筆記刪除後按再試一次|相同問題重用整份舊資料，提示仍有私人的話|重試可留頁碼，筆記和可見內容須取最新|
|[QZ22](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts#L324)|高|其實刪了一半<br>[components/reading/reading-viewer.tsx:1431-1452](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx#L1431-L1452)|選一則我的、一則他的，模擬刪除我的那步失敗|他的已消失，畫面說沒有刪掉|一起回滾或分開回報成功和失敗|
|[QZ23](../../../tests/logic-1228/22-reading-engine-recheck.test.ts#L118)|中|討論預覽少了個人文字<br>[components/debug-prompt-panel.tsx:554-568](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/debug-prompt-panel.tsx#L554-L568)<br>[lib/reading-engine.ts:505-510](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L505-L510)|同章同段寫夜車筆記，照除錯頁參數預覽再發討論|預覽無夜車，實際請求有|兩者都反映會送出的個人文字|
|[QZ24](../../../tests/logic-1228/22-reading-engine-recheck.test.ts#L118)|中|批註預覽漏掉她的筆記<br>[components/debug-prompt-panel.tsx:569-571](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/debug-prompt-panel.tsx#L569-L571)<br>[lib/reading-engine.ts:434-455](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L434-L455)<br>[lib/reading-engine.ts:384-390](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts#L384-L390)|同一段改為請他批註，比較預覽|預覽無夜車，實際請求有|預覽也載入本段個人筆記|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[QZ10](../../../tests/logic-1228/22-reading-together.test.ts#L42)|中|另一畫面仍持有刪前批註<br>[lib/reading-together.ts:106-113](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L106-L113)<br>[lib/reading-together.ts:126-128](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L126-L128)|記一分鐘後移除，再傳入仍開著的舊畫面資料|函式層舊文回到紀錄，未驗實際雙分頁同步|舊畫面不能恢復已刪內容|
|[QZ11](../../../tests/logic-1228/22-reading-together.test.ts#L48)|中|損壞的批註連累整批<br>[lib/reading-together.ts:49-55](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L49-L55)<br>[lib/reading-together.ts:85-95](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L85-L95)|注入一筆 notes 含 null 和一筆正常紀錄|讀取 at 拋錯，正常資料也拿不到，未驗一般操作能否生成|隔離壞筆|
|[QZ12](../../../tests/logic-1228/22-reading-together.test.ts#L52)|低|最近更新被淘汰<br>[lib/reading-together.ts:114-121](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts#L114-L121)|同日建 300 筆，把第一本讀至第五章，再加第 301 本|第一本剛讀過仍被移除|若採最近使用排序應留第一本，淘汰規格待定|
|[QZ25](../../../tests/logic-1228/22-reading-engine-recheck.test.ts#L128)|低|不同時區選舊線<br>[lib/reading-marks.ts:95-104](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-marks.ts#L95-L104)|輸入 21 筆，最末兩筆候選為 3 月 1 日 00 時 +08 和 2 月 29 日 23 時 Z|較早的 +08 留下，未確認目前有無舊資料採這個格式|照時間選最近 20 筆|

## 原測試回歸

沿用[上次逐項報告](22-reading-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 109 個通過，77 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[22-reading-engine-recheck](../../../tests/logic-1228/22-reading-engine-recheck.test.ts)|RE100、RE101、RE104、RE105、RE110、RE113、RE114、RE115、RE116、RE118、RE119、RE120、RE121、RE166、RE167、RE168|RE99、RE102、RE103、RE106、RE107、RE108、RE109、RE111、RE112、RE117、RE122、RE123|22|
|[22-reading-manual](../../../tests/logic-1228/22-reading-manual.test.ts)|RE04、RE05、RE06、RE07、RE11、RE15、RE16、RE17、RE18、RE22、RE24、RE25、RE26、RE27、RE28、RE29|RE01、RE02、RE03、RE08、RE09、RE10、RE12、RE13、RE14、RE19、RE20、RE21、RE23、RE30、RE31|20|
|[22-reading-pdf](../../../tests/logic-1228/22-reading-pdf.test.ts)|RE147、RE148、RE149|RE145、RE146、RE150、RE151、RE152、RE153、RE154、RE155、RE156|4|
|[22-reading-shelf-recheck](../../../tests/logic-1228/22-reading-shelf-recheck.test.ts)|RE124、RE125、RE126、RE127、RE129、RE133、RE135、RE144|RE128、RE130、RE131、RE132、RE134、RE136、RE137、RE138、RE139、RE140、RE141、RE142、RE143|11|
|[22-reading-storage-recheck](../../../tests/logic-1228/22-reading-storage-recheck.test.ts)|RE32、RE33、RE34、RE35、RE36、RE37、RE38、RE39、RE40、RE41、RE42、RE45、RE46|RE43、RE44、RE47、RE48|14|
|[22-reading-viewer-recheck](../../../tests/logic-1228/22-reading-viewer-recheck.test.ts)|RE49、RE50、RE51、RE52、RE54、RE55、RE56、RE57、RE58、RE60、RE61、RE62、RE63、RE64、RE65、RE67、RE68、RE69、RE71、RE72、RE73、RE74、RE76、RE77、RE79、RE82、RE83、RE97、RE98、RE157、RE160、RE161、RE162、RE164、RE165|RE53、RE59、RE66、RE70、RE75、RE78、RE80、RE81、RE84、RE85、RE86、RE87、RE88、RE89、RE90、RE91、RE92、RE93、RE94、RE95、RE96、RE158、RE159、RE163|38|

## 已讀與未讀

原逐行清單沿用，以下補讀 11 個檔案的新版差異，另核對 14 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [components/reading/reading-annotation-menu.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-annotation-menu.tsx)
- 全文 [components/reading/reading-layout-controls.module.css](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-layout-controls.module.css)
- 全文 [components/reading/reading-layout-controls.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-layout-controls.tsx)
- 全文 [components/reading/use-reading-together.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/use-reading-together.ts)
- 全文 [lib/reading-annotation-menu.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-annotation-menu.ts)
- 全文 [lib/reading-mood.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-mood.ts)
- 全文 [lib/reading-spot.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-spot.ts)
- 全文 [lib/reading-together.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-together.ts)
- 全文 [components/reading/reading-mark-menu.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-mark-menu.tsx)
- 全文 [components/reading/reading-marks.module.css](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-marks.module.css)
- 全文 [components/reading/reading-notes-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-notes-panel.tsx)
- 全文 [components/reading/reading-selector.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-selector.tsx)
- 全文 [lib/reading-marks.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-marks.ts)
- 全文 [lib/reading-pick.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-pick.ts)
- 變更 [components/reading/reading-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-app.tsx)，與 #413 比對
- 變更 [components/reading/reading-appearance-dialog.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-appearance-dialog.tsx)，與 #413 比對
- 變更 [components/reading/reading-chrome.module.css](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-chrome.module.css)，與 #413 比對
- 變更 [components/reading/reading-pdf-viewer.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-pdf-viewer.tsx)，與 #413 比對
- 變更 [components/reading/reading-shelf.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-shelf.tsx)，與 #413 比對
- 變更 [components/reading/reading-viewer.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/reading/reading-viewer.tsx)，與 #413 比對
- 變更 [lib/reading-appearance.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-appearance.ts)，與 #413 比對
- 變更 [lib/reading-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-engine.ts)，與 #413 比對
- 變更 [lib/reading-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-parser.ts)，與 #413 比對
- 變更 [lib/reading-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-storage.ts)，與 #413 比對
- 變更 [lib/reading-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/reading-types.ts)，與 #413 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 8e1ea491e5f859907fabcd2d275e0f628eeffd28，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/22-reading-engine-recheck.test.ts tests/logic-1228/22-reading-manual.test.ts tests/logic-1228/22-reading-pdf.test.ts tests/logic-1228/22-reading-shelf-recheck.test.ts tests/logic-1228/22-reading-storage-recheck.test.ts tests/logic-1228/22-reading-together.test.ts tests/logic-1228/22-reading-viewer-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
