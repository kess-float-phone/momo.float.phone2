# 漫卷 · 版本補讀

[main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　新增重現 9 例，另列懷疑 4 例，通過 2 例。原失敗案例中有 0 例本次通過。

Evan，刪之前重讀這個方向有效。新增一句確實會讓舊確認失效，改原句、補摘要和節拍仍會丟資料。另看 NZ05、06，舊分頁開出一個已被標成刪除的編號。NZ06 是寫入層的驗證，播放器也會在送出前直接返回。刪第一章後，原第二章固定編號、變更顯示章名、寫入摘要和隔離另一角色的對照正常。

九項沿用原案例，補測 0、1、500、501 筆與重複資料、空白和表情、閏日跨月跨年、不同時區、確認兩次讀取、歸檔、連點、重試、兩頁同步、刪除後重開和寫入失敗。此頁無收付款和週起始。保留角色卡、世界書與記憶組裝測試。新增案例使用兩個模組共享 fake-indexeddb、測試用儲存和受控延遲，依照確認窗第二次讀取和比對的步驟，沒有實際刪除任何使用者資料。對話與語音為替身。四份重跑版補進新章節模組、刪除紀錄與訂閱。離線 Chromium 360×660 一般與省電各測，VN41、42 第一個選項 top = −189 px，往上捲後中心仍點不到。高度 252 的 VN45、46 歸檔項 top = 282 px。兩個選項、角色資源改名和排隊移除對照均通過。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[NZ01](../../../tests/logic-1228/23-vn-deletion.test.ts#L45)|高|改句後舊確認仍可刪<br>[lib/vn-storage.ts:441-457](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L441-L457)<br>[components/vn/vn-delete-dialog.tsx:43-52](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-delete-dialog.tsx#L43-L52)|甲頁確認刪章前，乙頁將我去改成我不要去，等存完再按確認|比對只看編號和位置，直接刪掉|提醒內容更新再確認|
|[NZ03](../../../tests/logic-1228/23-vn-deletion.test.ts#L45)|高|跳過長期記憶提醒<br>[components/vn/vn-delete-dialog.tsx:47-51](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-delete-dialog.tsx#L47-L51)<br>[components/vn/vn-delete-dialog.tsx:76-77](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-delete-dialog.tsx#L76-L77)<br>[lib/vn-storage.ts:455-456](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L455-L456)|另一分頁在確認期間歸檔並完成摘要後再按刪除|新資料 summarized 已為真，舊視窗仍直接刪|顯示長期記憶不隨刪的提示再確認|
|[NZ04](../../../tests/logic-1228/23-vn-deletion.test.ts#L45)|高|節拍未納入變動確認<br>[lib/vn-storage.ts:340-352](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L340-L352)<br>[lib/vn-storage.ts:456](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L456)|刪章確認開著時在另一頁新增節拍再確認|新節拍未觸發確認|保留待確認|
|[NZ05](../../../tests/logic-1228/23-vn-deletion.test.ts#L54)|高|開出不能送的章<br>[lib/vn-chapter.ts:20-31](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-chapter.ts#L20-L31)<br>[lib/vn-storage.ts:378-396](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L378-L396)<br>[components/vn/vn-player.tsx:644-646](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-player.tsx#L644-L646)|兩頁停留於第一章已歸檔，甲新增再刪第二章，乙直接開新章|新章編號仍命中已刪檢查|跳過已刪的所有編號|
|[NZ06](../../../tests/logic-1228/23-vn-deletion.test.ts#L59)|高|寫入回傳訊息但沒存<br>[lib/vn-storage.ts:243-253](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L243-L253)<br>[components/vn/vn-player.tsx:712-722](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-player.tsx#L712-L722)|承 NZ05，呼叫寫入，重新載入相同資料庫|回傳有 ID 的訊息，重開 0 筆|能送進新章或明示失敗|
|[NZ07](../../../tests/logic-1228/23-vn-deletion.test.ts#L63)|高|整篇刪除也漏同編號修改<br>[lib/vn-storage.ts:441-457](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L441-L457)<br>[lib/vn-storage.ts:482-490](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L482-L490)|開整篇刪除視窗，另一頁改原句後確認|直接刪整篇|攔截內容更新|
|[NZ08](../../../tests/logic-1228/23-vn-deletion.test.ts#L64)|高|慢讀讓新句從快取消失<br>[lib/vn-storage.ts:461-479](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L461-L479)|刪除預覽已取舊資料，延後傳回，中間送另一句並等落盤|資料庫兩筆，預覽及目前清單只剩一筆|取最新兩筆|
|[NZ09](../../../tests/logic-1228/23-vn-deletion.test.ts#L68)|高|空間不足後忽略其他頁刪除<br>[lib/vn-deleted.ts:29-34](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-deleted.ts#L29-L34)<br>[lib/vn-deleted.ts:45-51](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-deleted.ts#L45-L51)|甲頁 localStorage 寫失敗一次，恢復後乙頁記錄刪除編號 2|甲只讀自己的暫存|合併目前儲存和未寫入的記錄|
|[NZ10](../../../tests/logic-1228/23-vn-deletion.test.ts#L71)|高|恢復寫入時覆蓋別頁紀錄<br>[lib/vn-deleted.ts:37-51](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-deleted.ts#L37-L51)|承 NZ09，甲再記錄刪除 3，乙重讀|只剩 1 和 3|三個刪除記錄都保留|

## 懷疑

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[NZ02](../../../tests/logic-1228/23-vn-deletion.test.ts#L45)|中|語音新增未偵測<br>[lib/vn-storage.ts:307-321](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L307-L321)<br>[lib/vn-storage.ts:456](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L456)|停在刪章確認，另一側補上原句語音再確認|同編號的語音也被清除，僅驗存取層|提示變動再確認，待真實合成路徑核對|
|[NZ11](../../../tests/logic-1228/23-vn-deletion.test.ts#L74)|中|超出 500 後舊訊息回流<br>[lib/vn-deleted.ts:37-42](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-deleted.ts#L37-L42)<br>[lib/vn-storage.ts:278-283](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L278-L283)|刪一章再注入 499 和 500 筆刪章紀錄，依次用舊資料呼叫恢復|前一次擋住，後一次寫回一筆，未確認使用者能否在這麼久後觸發|對已不存在的章仍應阻擋|
|[NZ12](../../../tests/logic-1228/23-vn-deletion.test.ts#L77)|中|刪章重算末句按字串排序<br>[lib/vn-storage.ts:67-71](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L67-L71)<br>[lib/vn-storage.ts:93-98](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L93-L98)|保留另一章 1 月 1 日 00:01 +08 及前一天 23:30 Z，刪首章|預覽採較早的前者，待核對不同格式來源|按實際時間顯示後者|
|[NZ13](../../../tests/logic-1228/23-vn-deletion.test.ts#L80)|低|末句預覽截斷表情<br>[lib/vn-storage.ts:71](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L71)<br>[lib/vn-storage.ts:255-260](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts#L255-L260)|送 63 字加 🧡|預覽欄存半個代理碼，是否在介面顯示待核|保留有效字元|

## 原測試回歸

沿用[上次逐項報告](23-vn-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 26 個通過，163 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[23-vn-engine](../../../tests/logic-1228/23-vn-engine.test.ts)|—|VN76、VN77、VN78、VN79、VN80、VN81、VN82、VN83、VN84、VN86、VN87、VN88、VN89、VN90、VN91、VN92、VN93、VN94、VN95、VN96、VN97、VN98、VN99、VN170、VN171、VN172|11|
|[23-vn-manual](../../../tests/logic-1228/23-vn-manual.test.ts)|—|VN01、VN02、VN03、VN04、VN05、VN06、VN07、VN08、VN09、VN10、VN11、VN12、VN13、VN14、VN15、VN16、VN17、VN18、VN19、VN20、VN21、VN23、VN24、VN25、VN26、VN27、VN28、VN29、VN30、VN31、VN32、VN33、VN34、VN35、VN36、VN37、VN38|4|
|[23-vn-panels-recheck](../../../tests/logic-1228/23-vn-panels-recheck.test.ts)|—|VN145、VN146、VN147、VN148、VN149、VN150、VN151、VN152、VN153、VN154、VN155、VN156、VN157、VN158、VN159、VN160、VN161、VN162、VN163、VN164、VN165、VN166、VN167、VN168、VN169|3|
|[23-vn-player-recheck](../../../tests/logic-1228/23-vn-player-recheck.test.ts)|—|VN106、VN107、VN108、VN109、VN110、VN111、VN112、VN113、VN114、VN115、VN116、VN117、VN118、VN119、VN120、VN121、VN122、VN123、VN124、VN125、VN126、VN127、VN128、VN129、VN130、VN131、VN132、VN133、VN134、VN135、VN136、VN137、VN138、VN139、VN140、VN141、VN142、VN143、VN144、VN173、VN174、VN175|3|
|[23-vn-screen-recheck](../../../tests/logic-1228/23-vn-screen-recheck.test.ts)|—|VN41、VN42、VN45、VN46|4|
|[23-vn-storage-recheck](../../../tests/logic-1228/23-vn-storage-recheck.test.ts)|—|VN47、VN48、VN49、VN50、VN51、VN52、VN53、VN54、VN55、VN56、VN57、VN58、VN59、VN60、VN61、VN62、VN63、VN64、VN65、VN66、VN67、VN68、VN69、VN70、VN71、VN72、VN73、VN74、VN75|1|

## 已讀與未讀

原逐行清單沿用，以下補讀 8 個檔案的新版差異，另核對 3 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [components/vn/vn-delete-dialog.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-delete-dialog.tsx)
- 全文 [lib/vn-chapter.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-chapter.ts)
- 全文 [lib/vn-deleted.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-deleted.ts)
- 變更 [components/vn/vn-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-app.tsx)，與 #414 比對
- 變更 [components/vn/vn-chapters.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-chapters.tsx)，與 #414 比對
- 變更 [components/vn/vn-player.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-player.tsx)，與 #414 比對
- 變更 [components/vn/vn-select.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/vn/vn-select.tsx)，與 #414 比對
- 變更 [lib/vn-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-engine.ts)，與 #414 比對
- 變更 [lib/vn-reply-tracker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-reply-tracker.ts)，與 #414 比對
- 變更 [lib/vn-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-storage.ts)，與 #414 比對
- 變更 [lib/vn-types.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/vn-types.ts)，與 #414 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 8e1ea491e5f859907fabcd2d275e0f628eeffd28，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/23-vn-deletion.test.ts tests/logic-1228/23-vn-engine.test.ts tests/logic-1228/23-vn-manual.test.ts tests/logic-1228/23-vn-panels-recheck.test.ts tests/logic-1228/23-vn-player-recheck.test.ts tests/logic-1228/23-vn-screen-recheck.test.ts tests/logic-1228/23-vn-storage-recheck.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
