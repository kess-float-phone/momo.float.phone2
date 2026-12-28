# 錢包 · 失敗測試索引

[總表](README.md) · [九項逐查](04-wallet-manual.md) · [版本補讀](04-wallet-delta.md) · [#409 回歸](04-wallet-recheck.md) · [重跑清單](40-shell-suites.md)

[受測 main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　共 68 例，通過 53 例。已重現 9 例，其中高 3 例。另列懷疑 6 例。

點編號看本次使用的測試，點情境看原報告的操作、實際與應有結果。右欄列出一個對應位置，原報告包含其他相關行。位置指向 8e1ea491，可對照相同程式片段。標「舊」的位置保留原始版本。表內計測例，同一原因可能影響多項。懷疑區的程度為可能影響。

包含另外一份換行測試 WX01，單行輸入框可能會先處理貼上的換行，列懷疑。

## 已重現

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[WY01](../../../tests/logic-1228/04-wallet-recheck.test.ts#L379)|高|[退款判重在第 301 筆失效](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L11)|[chat-money.ts 50–57](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-money.ts#L50-L57)|
|[WY02](../../../tests/logic-1228/04-wallet-recheck.test.ts#L380)|高|[同單兩則代付各扣一次](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L12)|[chat-money.ts 112–124](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-money.ts#L112-L124)|
|[WY06](../../../tests/logic-1228/04-wallet-recheck.test.ts#L401)|高|[改完行程仍扣舊估價](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L16)|[char-wallet.ts 159–160](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-wallet.ts#L159-L160)|
|[WY03](../../../tests/logic-1228/04-wallet-recheck.test.ts#L386)|中|[同名不同編號不能各領一份](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L13)|[chat-money.ts 67–79](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-money.ts#L67-L79)|
|[WY04](../../../tests/logic-1228/04-wallet-recheck.test.ts#L391)|中|[同名者拒收會擋領](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L14)|[chat-money.ts 67–71](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-money.ts#L67-L71)|
|[WY05](../../../tests/logic-1228/04-wallet-recheck.test.ts#L397)|中|[收款人與發款人同名](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L15)|[chat-money.ts 171–179](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-money.ts#L171-L179)|
|[WY07](../../../tests/logic-1228/04-wallet-recheck.test.ts#L407)|中|[行程入帳突破上限](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L17)|[char-wallet.ts 109–115](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-wallet.ts#L109-L115)|
|[WY08](../../../tests/logic-1228/04-wallet-recheck.test.ts#L411)|中|[交易內金額壞了沒留底](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L18)|[wallet-storage.ts 104–124](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/wallet-storage.ts#L104-L124)|
|[WA21](../../../tests/logic-1228/04-wallet-recheck.test.ts#L158)|低|[明細只能看到 60 筆](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L19)|[wallet-panel.tsx 163–164](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/wallet-panel.tsx#L163-L164)|

## 懷疑

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[WA08](../../../tests/logic-1228/04-wallet-recheck.test.ts#L108)|中|[訂單雙扣](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L25)|[wallet-storage.ts 483–512](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/wallet-storage.ts#L483-L512)|
|[WA46](../../../tests/logic-1228/04-wallet-recheck.test.ts#L317)|中|[行程可超支](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L26)|[char-wallet.ts 128–129](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-wallet.ts#L128-L129)|
|[WA47](../../../tests/logic-1228/04-wallet-recheck.test.ts#L320)|中|[午夜跨日跳過最後一筆](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L27)|[char-wallet.ts 145–152](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-wallet.ts#L145-L152)|
|[WX01](../../../tests/logic-1228/04-wallet-multiline.test.ts#L5)|中|[兩筆金額不可拼成一筆 12 元](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-recheck.md?plain=1#L11)|[chat-money.ts 22–34](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/chat-money.ts#L22-L34)|
|[WA48](../../../tests/logic-1228/04-wallet-recheck.test.ts#L325)|低|[跨年重用行程編號](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L28)|[char-wallet.ts 147–152](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-wallet.ts#L147-L152)|
|[WA51](../../../tests/logic-1228/04-wallet-recheck.test.ts#L338)|低|[截斷尾端有換行](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/04-wallet-delta.md?plain=1#L29)|[char-wallet.ts 176–185](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/char-wallet.ts#L176-L185)|
