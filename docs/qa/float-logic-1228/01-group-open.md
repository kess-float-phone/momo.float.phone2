# 群聊 · 失敗測試索引

[總表](README.md) · [九項逐查](01-group-manual.md) · [版本補讀](01-group-delta.md) · [#409 回歸](01-group-recheck.md) · [重跑清單](40-shell-suites.md)

[受測 main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　共 75 例，通過 67 例。已重現 6 例，其中高 0 例。另列懷疑 2 例。

點編號看本次使用的測試，點情境看原報告的操作、實際與應有結果。右欄列出一個對應位置，原報告包含其他相關行。位置指向 8e1ea491，可對照相同程式片段。標「舊」的位置保留原始版本。表內計測例，同一原因可能影響多項。懷疑區的程度為可能影響。

G18 沒有傳新版進度編號，只當舊資料情境看。新流程的證據請看 GX01、GX02、GX06。

## 已重現

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[G13](../../../tests/logic-1228/01-group-logic.test.ts#L133)|中|[全形標頭把別人的話併進甲](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-manual.md?plain=1#L46)|[group-chat-engine.ts 242–246](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-chat-engine.ts#L242-L246)|
|[GX01](../../../tests/logic-1228/01-group-boundary.test.ts#L26)|中|[手動補舊資料吃進最近 40 則](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-delta.md?plain=1#L13)|[group-topic-boxes.ts 304–325](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts#L304-L325)|
|[GX02](../../../tests/logic-1228/01-group-boundary.test.ts#L35)|中|[同批重送摘要](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-delta.md?plain=1#L14)|[group-topic-boxes.ts 310–324](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts#L310-L324)|
|[GX03](../../../tests/logic-1228/01-group-boundary.test.ts#L42)|中|[群外角色全形首行錯掛第一人](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-delta.md?plain=1#L15)|[group-chat-engine.ts 224–253](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-chat-engine.ts#L224-L253)|
|[GX04](../../../tests/logic-1228/01-group-boundary.test.ts#L46)|中|[群外角色名字有數字遭併入](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-delta.md?plain=1#L16)|[group-chat-engine.ts 182–194](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-chat-engine.ts#L182-L194)|
|[GX06](../../../tests/logic-1228/01-group-boundary.test.ts#L29)|中|[同時間僅一則越界也誤收](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-delta.md?plain=1#L17)|[group-topic-boxes.ts 305–326](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/group-topic-boxes.ts#L305-L326)|

## 懷疑

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[G18](../../../tests/logic-1228/01-group-logic.test.ts#L156)|中|[往後整理漏掉同毫秒訊息](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-manual.md?plain=1#L51)|[舊 group-topic-boxes.ts 132–144](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/group-topic-boxes.ts#L132-L144)|
|[GX05](../../../tests/logic-1228/01-group-boundary.test.ts#L58)|低|[群名殘留已刪角色](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/01-group-delta.md?plain=1#L23)|[group-create-modal.tsx 41–67](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/chat/group-create-modal.tsx#L41-L67)|
