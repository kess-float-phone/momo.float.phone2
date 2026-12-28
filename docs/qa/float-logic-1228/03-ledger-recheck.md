# 記帳回歸核對

[main · 6179e496](https://github.com/kess-float-phone/momo.float.phone2/tree/6179e4964b4790b0f62f576cae3c77c344484813)　原 34 個失敗斷言有 0 個轉為通過，34 個仍失敗。原有 7 個通過案例繼續通過。本表是測試結果。不同案例可能來自同一個原因。原報告的操作、嚴重程度、檔案位置和「懷疑」分類仍以受測版本為準。

28 例重現、6 例懷疑。一般金額格式對照通過，LD01–03 仍會碰到極端精度或換行合併的問題。LD16–17 模擬兩份同時打開的頁面，新增遺失與刪除後再出現均未變。沒有開實體瀏覽器分頁。

## 原測試逐檔結果

[查看原報告](03-ledger-manual.md)。只列前次失敗的編號，通過總數也含對照。失敗全部是預期值與實際值的差異。

|測試檔|本次轉為通過|仍失敗（含原報告懷疑）|本次通過總數|
|---|---|---|---:|
|[03-ledger-manual](../../../tests/logic-1228/03-ledger-manual.test.ts)|—|LD01、LD02、LD03、LD04、LD05、LD06、LD07、LD08、LD09、LD10、LD11、LD12、LD13、LD14、LD15、LD16、LD17、LD18、LD19、LD20、LD21、LD22、LD23、LD24、LD25、LD26、LD27、LD28、LD29、LD30、LD31、LD32、LD33、LD34|7|

## 閱讀範圍

前次全檔閱讀清單沿用。此次補讀下列檔案的變動與新檔全文，本 App 清單無其他變更。未讀的跨 App 依賴見原報告。無實體裝置、付費生成或正式資料。

- [lib/number-draft.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/number-draft.ts)

## 重跑方式

沿用原報告隔離目錄步驟，將 main 工作樹鎖在 6179e4964b4790b0f62f576cae3c77c344484813，從 QA 分支取 tests/logic-1228，Node 24 安裝專案相依套件後分檔跑。

```sh
for f in tests/logic-1228/03-ledger-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
