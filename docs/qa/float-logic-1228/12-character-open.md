# 角色與世界書 · 失敗測試索引

[總表](README.md) · [九項逐查](12-character-manual.md) · [版本補讀](12-character-delta.md) · [重跑清單](40-shell-suites.md)

[受測 main · 8e1ea491](https://github.com/kess-float-phone/momo.float.phone2/tree/8e1ea491e5f859907fabcd2d275e0f628eeffd28)　共 100 例，通過 87 例。已重現 7 例，其中高 3 例。另列懷疑 6 例。

點編號看本次使用的測試，點情境看原報告的操作、實際與應有結果。右欄列出一個對應位置，原報告包含其他相關行。位置指向 8e1ea491，可對照相同程式片段。標「舊」的位置保留原始版本。表內計測例，同一原因可能影響多項。懷疑區的程度為可能影響。

CH46、56 的設定與讀取情境仍待確定，請對照不同 App 的世界書使用方式。

## 已重現

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[BX01](../../../tests/logic-1228/12-character-board-recheck.test.ts#L185)|高|[清單空時舊頁把已刪兩人寫回](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L11)|[phone-character-app.tsx 371–385](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/phone-character-app.tsx#L371-L385)|
|[BX02](../../../tests/logic-1228/12-character-board-recheck.test.ts#L188)|高|[新增一人復活兩人](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L12)|[phone-character-app.tsx 283–288](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/phone-character-app.tsx#L283-L288)|
|[BX11](../../../tests/logic-1228/12-character-board-recheck.test.ts#L212)|高|[角色已刪切回 V2 留下舊資料](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L17)|[phone-character-app.tsx 396–408](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/phone-character-app.tsx#L396-L408)|
|[BX04](../../../tests/logic-1228/12-character-board-recheck.test.ts#L196)|中|[角色已刪仍報切換成功](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L13)|[phone-character-app.tsx 396–408](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/phone-character-app.tsx#L396-L408)|
|[BX07](../../../tests/logic-1228/12-character-board-recheck.test.ts#L208)|中|[兩處同時改卡，備份有舊名](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L14)|[phone-character-app.tsx 371–386](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/components/phone-character-app.tsx#L371-L386)|
|[BX08](../../../tests/logic-1228/12-character-npc-recheck.test.ts#L191)|低|[動態裡的表情在配角提示截半](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L15)|[npc-generator.ts 127–129](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/npc-generator.ts#L127-L129)|
|[BX09](../../../tests/logic-1228/12-character-npc-recheck.test.ts#L194)|低|[留言裡的表情也截半](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L16)|[npc-generator.ts 134–144](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/npc-generator.ts#L134-L144)|

## 懷疑

|測試|程度|情境與原始步驟|程式位置|
|---|---|---|---|
|[BX10](../../../tests/logic-1228/12-character-npc-recheck.test.ts#L197)|中|[等待記憶時角色卡被覆蓋](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L24)|[npc-generator.ts 198–235](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/npc-generator.ts#L198-L235)|
|[CH11](../../../tests/logic-1228/12-character-manual.test.ts#L140)|中|[換了人設沿用舊簡介](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-manual.md?plain=1#L100)|[character-world-storage.ts 387–406](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/character-world-storage.ts#L387-L406)|
|[CH13](../../../tests/logic-1228/12-character-manual.test.ts#L151)|中|[離開後仍寫入](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-manual.md?plain=1#L101)|[舊 phone-character-app.tsx 1044–1060](https://github.com/kess-float-phone/momo.float.phone2/blob/5748c00e510aff481baae93c21da73b034e94229/components/phone-character-app.tsx#L1044-L1060)|
|[CH46](../../../tests/logic-1228/12-character-world.test.ts#L100)|中|[空的舊加掛蓋過卡內取代](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-manual.md?plain=1#L111)|[settings-storage.ts 1165–1170](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/settings-storage.ts#L1165-L1170)|
|[CH56](../../../tests/logic-1228/12-character-world.test.ts#L136)|中|[其他 App 仍帶出常駐 0%](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-manual.md?plain=1#L113)|[llm-prompt-assembler.ts 1574–1580](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/llm-prompt-assembler.ts#L1574-L1580)|
|[BX03](../../../tests/logic-1228/12-character-board-recheck.test.ts#L191)|低|[跨時區版本排序](https://github.com/kess-float-phone/momo.float.phone2/blob/07f986c0249ed707204aaba32cb4edf146217114/docs/qa/float-logic-1228/12-character-delta.md?plain=1#L23)|[character-version-storage.ts 80–89](https://github.com/kess-float-phone/momo.float.phone2/blob/8e1ea491e5f859907fabcd2d275e0f628eeffd28/lib/character-version-storage.ts#L80-L89)|
