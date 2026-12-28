# 群聊回歸核對

[main · 6179e496](https://github.com/kess-float-phone/momo.float.phone2/tree/6179e4964b4790b0f62f576cae3c77c344484813)　原 47 個失敗斷言有 1 個轉為通過，46 個仍失敗。原有 18 個通過案例繼續通過。本表是測試結果。不同案例可能來自同一個原因。原報告的操作、嚴重程度、檔案位置和「懷疑」分類仍以受測版本為準。

G03 已收回的代付不再結算。G04 和 G05 仍可將群外名字送到代付或領取函式，沒有執行真實金流。G11、G12、G15 和 G47 的私聊摘要、世界書觸發和收回後寫入話題問題仍在。45 項重現，G39 仍列懷疑，跨日是否應排除同一次聚談有待決定。

群聊 16 份專屬檔案未改動。共用處理見[私聊回歸](01-private-recheck.md)，另核對 [chat-room.tsx 2579–2617](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/chat-room.tsx#L2579-L2617) 和 2743–2782。測試原本缺新版 messages，現以當輪快照和測試儲存讓 findGroupMoney 重讀，含合法的代付及紅包兩個通過對照。

## 原測試逐檔結果

[查看原報告](01-group-manual.md)。只列前次失敗的編號，通過總數也含對照。失敗全部是預期值與實際值的差異。

|測試檔|本次轉為通過|仍失敗（含原報告懷疑）|本次通過總數|
|---|---|---|---:|
|[01-group-calls](../../../tests/logic-1228/01-group-calls.test.ts)|—|G25、G26、G27、G28、G29、G30|1|
|[01-group-logic](../../../tests/logic-1228/01-group-logic.test.ts)|—|G06、G07、G08、G09、G10、G11、G12、G13、G14、G15、G16、G17、G18、G19、G20、G21、G22、G23、G24、G31、G32、G33、G34、G35、G36、G37、G38、G39、G40、G41、G42、G43、G44、G45、G46、G47|14|
|[01-group-room](../../../tests/logic-1228/01-group-room.test.ts)|G03|G01、G02、G04、G05|4|

## 閱讀範圍

前次全檔閱讀清單沿用。此次補讀下列檔案的變動與新檔全文，本 App 清單無其他變更。未讀的跨 App 依賴見原報告。無實體裝置、付費生成或正式資料。

本 App 清單沒有檔案變更。

## 重跑方式

沿用原報告隔離目錄步驟，將 main 工作樹鎖在 6179e4964b4790b0f62f576cae3c77c344484813，從 QA 分支取 tests/logic-1228，Node 24 安裝專案相依套件後分檔跑。

```sh
for f in tests/logic-1228/01-group-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
