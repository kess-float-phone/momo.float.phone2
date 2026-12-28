# 記帳 · 失敗測試索引

[總表](README.md) · [九項逐查](03-ledger-manual.md) · [版本補讀](03-ledger-delta.md) · [#409 回歸](03-ledger-recheck.md) · [重跑清單](40-shell-suites.md)

[受測 main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　共 48 例，通過 43 例。已重現 3 例，其中高 0 例。另列懷疑 2 例。

點編號看本次使用的測試，點情境看原報告的操作、實際與應有結果。右欄列出一個對應位置，原報告包含其他相關行。位置指向 8e1ea491，可對照相同程式片段。標「舊」的位置保留原始版本。表內計測例，同一原因可能影響多項。懷疑區的程度為可能影響。

## 已重現

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[LX01](../../../tests/logic-1228/03-ledger-recheck.test.ts#L303)|中|[顯示和輸入的預算不同](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/03-ledger-delta.md?plain=1#L11)|[ledger-app.tsx 165–181](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/ledger/ledger-app.tsx#L165-L181)|
|[LX02](../../../tests/logic-1228/03-ledger-recheck.test.ts#L309)|中|[全是無效帳仍生成回顧](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/03-ledger-delta.md?plain=1#L12)|[ledger-app.tsx 248–257](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/ledger/ledger-app.tsx#L248-L257)|
|[LX06](../../../tests/logic-1228/03-ledger-recheck.test.ts#L329)|低|[重複編號的分辨方式也會重複](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/03-ledger-delta.md?plain=1#L13)|[ledger-app.tsx 67–76](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/ledger/ledger-app.tsx#L67-L76)|

## 懷疑

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[LD21](../../../tests/logic-1228/03-ledger-recheck.test.ts#L210)|中|[這個月的預算影響別月](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/03-ledger-delta.md?plain=1#L20)|[ledger-app.tsx 213–220](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/ledger/ledger-app.tsx#L213-L220)|
|[LX04](../../../tests/logic-1228/03-ledger-recheck.test.ts#L321)|中|[貼上斷行和小數點](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/03-ledger-delta.md?plain=1#L19)|[number-draft.ts 33–39](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/number-draft.ts#L33-L39)|
