# 錢包回歸核對

[main · 6179e496](https://github.com/kess-float-phone/momo.float.phone2/tree/6179e4964b4790b0f62f576cae3c77c344484813)　原 51 個失敗斷言有 7 個轉為通過，44 個仍失敗。本次原測試共 14 個通過。本表是測試結果。不同案例可能來自同一個原因。原報告的操作、嚴重程度、檔案位置和「懷疑」分類仍以受測版本為準。

WA05、WA10–13、WA42–43 轉為通過，WA01 新卡消失、WA29–30 收款對象與 WA44 結清項目超過 80 筆後重複扣款仍失敗。

測試接入新版實際 roundMoney。舊 W01–03 那組對照原先也假設千分位和全形數字一律無效，現在解析器已明確支援，已調整為「1,000」讀為 1000、「１」讀為 1，兩者通過。原先一起測的換行拆出如下，沒有算成通過。

## 懷疑

[WX01](../../../tests/logic-1228/04-wallet-multiline.test.ts#L5)　中　[lib/chat-money.ts 22–34](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-money.ts#L22-L34)、lib/number-draft.ts 22–25、components/chat/rich-input-modals.tsx 118、155。把第一行 1、第二行 2 直接給金額解析器，現在得到 12。希望提示分開輸入，金額先回 0。舊版解析回 0，新版斷言失敗。單行 input 和不同手機剪貼簿可能提前移除換行，未證實實機路徑。這一例另計，本次共 45 個失敗斷言。

## 原測試逐檔結果

[查看原報告](04-wallet-manual.md)。只列前次失敗的編號，通過總數也含對照。失敗全部是預期值與實際值的差異。

|測試檔|本次轉為通過|仍失敗（含原報告懷疑）|本次通過總數|
|---|---|---|---:|
|[04-wallet-manual](../../../tests/logic-1228/04-wallet-manual.test.ts)|WA05、WA10、WA11、WA12、WA13、WA42、WA43|WA01、WA02、WA03、WA04、WA06、WA07、WA08、WA09、WA14、WA15、WA16、WA17、WA18、WA19、WA20、WA21、WA22、WA23、WA24、WA25、WA26、WA27、WA28、WA29、WA30、WA31、WA32、WA33、WA34、WA35、WA36、WA37、WA38、WA39、WA40、WA41、WA44、WA45、WA46、WA47、WA48、WA49、WA50、WA51|14|

## 閱讀範圍

前次全檔閱讀清單沿用。此次補讀下列檔案的變動與新檔全文，本 App 清單無其他變更。未讀的跨 App 依賴見原報告。無實體裝置、付費生成或正式資料。

- [components/chat/char-wallet-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/char-wallet-section.tsx)
- [components/chat/scan-pay-card.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/scan-pay-card.tsx)
- [components/chat/wallet-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/components/chat/wallet-panel.tsx)
- [lib/char-wallet.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/char-wallet.ts)
- [lib/chat-money.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/chat-money.ts)
- [lib/currency.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/currency.ts)
- [lib/wallet-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/6179e4964b4790b0f62f576cae3c77c344484813/lib/wallet-storage.ts)

## 重跑方式

沿用原報告隔離目錄步驟，將 main 工作樹鎖在 6179e4964b4790b0f62f576cae3c77c344484813，從 QA 分支取 tests/logic-1228，Node 24 安裝專案相依套件後分檔跑。

```sh
for f in tests/logic-1228/04-wallet-*.test.ts
do
  TZ=Asia/Taipei npx tsx@4.23.16 "$f"
done
```
