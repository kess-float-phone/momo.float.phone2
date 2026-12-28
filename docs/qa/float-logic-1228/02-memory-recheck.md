# 記憶回歸核對

[main · 6179e496](https://github.com/kess-float-phone/momo.float.phone2/tree/6179e4964b4790b0f62f576cae3c77c344484813)　原 172 個失敗斷言有 0 個轉為通過，172 個仍失敗。原有 21 個通過案例繼續通過。本表是測試結果。不同案例可能來自同一個原因。原報告的操作、嚴重程度、檔案位置和「懷疑」分類仍以受測版本為準。

本次仍是 155 項重現、17 項懷疑。ME51–57、ME71–72 未變。假模型把「嗯不要」判成同意時，記憶引擎仍接受，整理途中收回或改字也仍保留舊內容。

另見[聊天共用測試](../../../tests/logic-1228/01-private-more.test.ts#L141)。P355、P356、P358 均通過，能區分小數、同卡連按只寫一次、組合動作有留下確認要求。P357 和 P359 仍失敗。這些編號已計入私聊，本表沒有重算。

## 原測試逐檔結果

[查看原報告](02-memory-manual.md)。只列前次失敗的編號，通過總數也含對照。失敗全部是預期值與實際值的差異。

|測試檔|本次轉為通過|仍失敗（含原報告懷疑）|本次通過總數|
|---|---|---|---:|
|[02-memory-api](../../../tests/logic-1228/02-memory-api.test.ts)|—|ME114、ME115、ME116、ME117、ME118、ME119、ME120、ME121、ME122、ME123、ME124、ME125、ME126、ME127、ME128、ME129、ME130|2|
|[02-memory-bank](../../../tests/logic-1228/02-memory-bank.test.ts)|—|ME151、ME152、ME153、ME154、ME155、ME156、ME157、ME158、ME159、ME160、ME161、ME162、ME163、ME164、ME165、ME166、ME167、ME168、ME169、ME170、ME171、ME172|3|
|[02-memory-boxes](../../../tests/logic-1228/02-memory-boxes.test.ts)|—|ME101、ME102、ME103、ME104、ME105、ME106、ME107、ME108、ME109、ME110、ME111、ME112、ME113|2|
|[02-memory-core](../../../tests/logic-1228/02-memory-core.test.ts)|—|ME84、ME85、ME86、ME87、ME88、ME89、ME90、ME91、ME92、ME93、ME94、ME95、ME96、ME97、ME98、ME99、ME100|1|
|[02-memory-dates](../../../tests/logic-1228/02-memory-dates.test.ts)|—|ME15、ME16、ME17、ME18、ME19、ME20、ME21、ME22、ME23、ME24、ME25、ME26、ME27、ME28、ME29、ME30|2|
|[02-memory-import](../../../tests/logic-1228/02-memory-import.test.ts)|—|ME31、ME32、ME33、ME34、ME35、ME36、ME37、ME38、ME39、ME40、ME41、ME42、ME43、ME44、ME45、ME46、ME47、ME48、ME49、ME50|2|
|[02-memory-proof](../../../tests/logic-1228/02-memory-proof.test.ts)|—|ME51、ME52、ME53、ME54、ME55、ME56、ME57、ME58、ME59、ME60、ME61、ME62、ME63、ME64、ME65、ME66、ME67、ME68、ME69、ME70|3|
|[02-memory-recall](../../../tests/logic-1228/02-memory-recall.test.ts)|—|ME131、ME132、ME133、ME134、ME135、ME136、ME137、ME138、ME139、ME140、ME141、ME142、ME143、ME144、ME145、ME146、ME147、ME148、ME149、ME150|1|
|[02-memory-storage](../../../tests/logic-1228/02-memory-storage.test.ts)|—|ME01、ME02、ME03、ME04、ME05、ME06、ME07、ME08、ME09、ME10、ME11、ME12、ME13、ME14|3|
|[02-memory-summary](../../../tests/logic-1228/02-memory-summary.test.ts)|—|ME71、ME72、ME73、ME74、ME75、ME76、ME77、ME78、ME79、ME80、ME81、ME82、ME83|2|

## 閱讀範圍

前次全檔閱讀清單沿用。此次補讀下列檔案的變動與新檔全文，本 App 清單無其他變更。未讀的跨 App 依賴見原報告。無實體裝置、付費生成或正式資料。

- [lib/memory-request-cards.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/memory-request-cards.ts)
- [lib/mood-tracker.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/mood-tracker.ts)

## 重跑方式

沿用原報告隔離目錄步驟，將 main 工作樹鎖在 6179e4964b4790b0f62f576cae3c77c344484813，從 QA 分支取 tests/logic-1228，Node 24 安裝專案相依套件後分檔跑。

```sh
for f in tests/logic-1228/02-memory-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
