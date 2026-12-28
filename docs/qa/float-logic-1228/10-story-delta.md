# 劇情 · 版本補讀

[main · 9a571f0c](https://github.com/kess-float-phone/momo.float.phone2/tree/9a571f0cc44040b0b455186c8ac2cce66edcc51f)　新增重現 12 例，另列懷疑 0 例，通過 4 例。原失敗案例中有 75 例本次通過。

Evan，請執行 10-story-recheck 和 10-story-view-recheck，分別取代 manual 和 view。RY09 接受拒絕去重後不足兩人的群組，字數控制改看最後發送的提示。元件補齊載入成功、人稱及朗讀工具，關閉後重繪再讓請求返回，偏好比照儲存層合併，RY106 核對送往朗讀的文字。九項覆蓋數值和表情、跨年日期、分線與前後文上限、慢讀和雙擊、相反事件、記憶計次、設定、私聊收回與重試。文字和儲存走實作，回覆、檔案讀取和事件用替身。RX07、08、10、13 的半形日期、多段思考、全形正整數和分行對白對照通過。RY71 關閉後未讀已通過，但換群仍有問題。

## 新增重現

|測試|嚴重程度|問題和位置|重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[RX01](../../../tests/logic-1228/10-story-recheck.test.ts#L372)|高|小數被當作第 1 條<br>[lib/story-file.ts:47-50](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L47-L50)<br>[lib/story-file.ts:250-257](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L250-L257)|12 筆說過，解析更新｜.1｜取消|產生更改第 1 筆的操作|拒絕小數|
|[RX02](../../../tests/logic-1228/10-story-recheck.test.ts#L373)|高|全形小數也動到原紀錄<br>[lib/story-file.ts:47-50](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L47-L50)<br>[lib/story-file.ts:250-257](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L250-L257)|解析更新｜．１｜取消|仍更新 1|略過或提示核對|
|[RX03](../../../tests/logic-1228/10-story-recheck.test.ts#L374)|中|否定的編號被採用<br>[lib/story-file.ts:47-50](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L47-L50)<br>[lib/story-file.ts:250-257](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L250-L257)|解析更新｜不要改1｜取消|產生更新|只有有效的編號格式可以改資料|
|[RX04](../../../tests/logic-1228/10-story-recheck.test.ts#L375)|低|全形日期漏過過濾<br>[lib/story-file.ts:103-110](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L103-L110)<br>[lib/story-file.ts:262-264](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L262-L264)|解析日子｜１２月３１日|存了一個沒有事件的日子|同半形，沒有事件就不存|
|[RX05](../../../tests/logic-1228/10-story-recheck.test.ts#L376)|高|尚未答應和已答應合併<br>[lib/story-file.ts:70-76](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L70-L76)<br>[lib/story-file.ts:98-101](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L98-L101)<br>[lib/story-file.ts:153-190](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L153-L190)|依序輸入他還沒答應週六去看海、他答應週六去看海兩筆說過|只剩一筆|保留兩筆或明確更新，不能消掉態度變化|
|[RX06](../../../tests/logic-1228/10-story-recheck.test.ts#L377)|中|負溫被合併<br>[lib/story-file.ts:53-54](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L53-L54)<br>[lib/story-file.ts:71-76](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L71-L76)<br>[lib/story-file.ts:101](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L101)|比較室外溫度為 -10 度和 10 度的世界項目|判成相同|兩個不同數值|
|[RX09](../../../tests/logic-1228/10-story-recheck.test.ts#L380)|高|世界項目用小數也可結束<br>[lib/story-world.ts:170-175](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-world.ts#L170-L175)<br>[lib/story-file.ts:47-50](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts#L47-L50)|先建未了的借錢，解析結束｜.1|產生結束第 1 筆操作|應放待核對|
|[RX11](../../../tests/logic-1228/10-story-view-recheck.test.ts#L417)|中|恢復預設後字型又換掉<br>[components/story/story-settings-page.tsx:463-474](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-settings-page.tsx#L463-L474)<br>[components/story/story-settings-page.tsx:620-623](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-settings-page.tsx#L620-L623)|套用 a，選 b，讀完前恢復預設，再讓 b 完成|顯示 b.ttf|保留預設|
|[RX12](../../../tests/logic-1228/10-story-view-recheck.test.ts#L421)|中|網址讓慢讀的字型蓋掉<br>[components/story/story-settings-page.tsx:463-490](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-settings-page.tsx#L463-L490)|選本機 a，改套用網址 B，再讓 a 回來|網址被清掉|最後的網址生效|
|[RX14](../../../tests/logic-1228/10-story-view-recheck.test.ts#L427)|中|不同人對白合併<br>[lib/story-voice-groups.ts:52-72](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-voice-groups.ts#L52-L72)<br>[components/ui/story-html-renderer.tsx:270-286](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/ui/story-html-renderer.tsx#L270-L286)|開朗讀，解析她說：「你好。」他說：「早。」不指定人物名|兩句只有一個朗讀群組|分成兩組|
|[RX15](../../../tests/logic-1228/10-story-view-recheck.test.ts#L428)|中|切群後另一群的回覆標為已讀<br>[components/story/story-app-base.tsx:1860-1878](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-app-base.tsx#L1860-L1878)<br>[components/story/story-app-base.tsx:1926-1928](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-app-base.tsx#L1926-L1928)<br>[components/story/story-app-base.tsx:2698-2702](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-app-base.tsx#L2698-L2702)|懸浮小手機傳給一群，等讀取時切二群，放行回覆|一群有回覆，沒看也被標已讀|比對目前群聊編號|
|[RX16](../../../tests/logic-1228/10-story-view-recheck.test.ts#L435)|高|刪分線後又存逐字稿<br>[components/story/story-app-base.tsx:1852-1865](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-app-base.tsx#L1852-L1865)<br>[components/story/story-app-base.tsx:1913-1926](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-app-base.tsx#L1913-L1926)<br>[lib/story-storage.ts:1060-1086](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-storage.ts#L1060-L1086)|分線傳懸浮私聊，等載入時關閉小手機並刪分線，再讓請求繼續|已刪編號下多一筆逐字稿|寫入前重查分線存在|

## 懷疑

本次沒有新增。

## 原測試回歸

沿用[上次逐項報告](10-story-manual.md)的九項、判定範圍和對照，以下為重新執行舊測試的狀態，含原先列入懷疑的斷言。依前次各組受測版本比對，私聊至錢包以 #409 回歸為準。納入表格統計的舊測試本次共 87 個通過，38 個仍失敗。舊編號只指向原情境，行號以原文固定版本為準。通過只能代表該斷言的結果。請勿將不同版本、不同模式或相同原因的數量加總為缺陷數。

**暫不判讀的舊套件**　無。遇到載入、缺少依賴、對照未通過、測例數改變或無法核對等情況，整份排除，不把測試環境的錯誤算成產品問題。

|原測試|失敗轉通過|仍失敗|含對照通過|
|---|---|---|---:|
|[10-story-recheck](../../../tests/logic-1228/10-story-recheck.test.ts)|RY01、RY02、RY04、RY05、RY09、RY11、RY12、RY14、RY15、RY16、RY17、RY18、RY20、RY21、RY23、RY24、RY26、RY28、RY29、RY30、RY31、RY32、RY34、RY35、RY36、RY37、RY39、RY40、RY41、RY44、RY46、RY50、RY52、RY53、RY55、RY59、RY60、RY63、RY111、RY113|RY03、RY06、RY07、RY08、RY10、RY13、RY19、RY22、RY25、RY27、RY33、RY38、RY42、RY43、RY45、RY47、RY48、RY49、RY51、RY54、RY56、RY57、RY58、RY61、RY62、RY110、RY112|47|
|[10-story-view-recheck](../../../tests/logic-1228/10-story-view-recheck.test.ts)|RY64、RY65、RY66、RY67、RY68、RY69、RY70、RY71、RY73、RY74、RY77、RY78、RY79、RY80、RY81、RY83、RY84、RY85、RY87、RY88、RY91、RY93、RY94、RY95、RY96、RY97、RY99、RY100、RY102、RY103、RY104、RY105、RY106、RY107、RY109|RY72、RY75、RY76、RY82、RY86、RY89、RY90、RY92、RY98、RY101、RY108|40|

## 已讀與未讀

原逐行清單沿用，以下補讀 12 個檔案的新版差異，另核對 1 個檔案全文。共用檔案隨負責的 App 分組記錄，其他 App 的新版變更不在本頁，外部服務、第三方套件及未列入的範圍沿用原報告說明。

- 全文 [lib/story-voice-groups.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-voice-groups.ts)
- 變更 [components/story/story-app-base.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-app-base.tsx)，與 #411 比對
- 變更 [components/story/story-pagination-manager.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-pagination-manager.tsx)，與 #411 比對
- 變更 [components/story/story-script-pages.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-script-pages.tsx)，與 #411 比對
- 變更 [components/story/story-settings-page.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/components/story/story-settings-page.tsx)，與 #411 比對
- 變更 [lib/house-prose.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/house-prose.ts)，與 #411 比對
- 變更 [lib/story-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-engine.ts)，與 #411 比對
- 變更 [lib/story-file.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-file.ts)，與 #411 比對
- 變更 [lib/story-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-parser.ts)，與 #411 比對
- 變更 [lib/story-scripts.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-scripts.ts)，與 #411 比對
- 變更 [lib/story-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-storage.ts)，與 #411 比對
- 變更 [lib/story-tail.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-tail.ts)，與 #411 比對
- 變更 [lib/story-world.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/9a571f0cc44040b0b455186c8ac2cce66edcc51f/lib/story-world.ts)，與 #411 比對

## 重跑

依原報告在獨立目錄準備 Node 24 和相依套件，鎖定 9a571f0cc44040b0b455186c8ac2cce66edcc51f，只從 qa/float-logic-1228 取 tests/logic-1228。使用測試資料，分開執行，每份有失敗斷言時會回傳非零。

```sh
for f in tests/logic-1228/10-story-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
