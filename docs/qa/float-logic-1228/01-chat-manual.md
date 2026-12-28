# 聊天新版逐行複查

[main · 0ac636fb](https://github.com/kess-float-phone/momo.float.phone2/tree/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7)　逐行讀完 30 檔，共 24,824 行。8 個失敗斷言，其中 8 個已重現的問題案例。另有 4 個對照通過。

**Evan 可先看 C07、C01 和 C02。** 這次直接比對私聊儲存和組出的提示文字。沒有付費詢問模型，未主張模型已實際對外透露或日曆已被取消。

## #408 重測

- [私聊](01-private-manual.md)原 24 份測試重跑，367 個失敗斷言，82 個通過（含前次已轉綠的 8 個）。[群聊](01-group-manual.md)原 3 份重跑，47 個失敗斷言，18 個通過。失敗編號與 #407 相同。G39 仍列懷疑。既有報告行號固定在舊版。
- P351 測試原先把世界書正規表示式欄位拼成 useRegex，前次已改用 use_regex，重跑仍失敗。同義詞對照通過。P244、P248 在 #408 首跑遇到測試缺少新依賴，已補上空的「他自己的事」清單，確認回到原斷言失敗。
- 上述基線九項和限制見兩份原報告。本次另測數字、全形、空白、換行、下限 1 與上限 20、狀態差剛好 15、收回前後、雙重否定、引文、問句、反悔、提示詞與記錄的一致性。C08 問句對照通過。日期、金額、跨分頁與離線重跑原案例，沒有新增裝置操作。

## 已重現

測試編號連到測試檔，正式程式行號固定在受測版本。

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[C01](../../../tests/logic-1228/01-chat-update.test.ts#L21)|高|刪掉的回覆又影響下一輪<br>[lib/feeling-aftermath.ts:65-82](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/feeling-aftermath.ts#L65-L82)|記下「信被偷看」的情緒，刪掉對應回覆，另聊早餐並收到回覆|刪後原先為空，早餐回覆讓舊情緒回到提示詞|只承認當時那次有效回覆|
|[C02](../../../tests/logic-1228/01-chat-update.test.ts#L25)|高|收回後原因仍進入提示詞<br>[lib/feeling-aftermath.ts:71-80](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/feeling-aftermath.ts#L71-L80)<br>[lib/feeling-aftermath.ts:136-149](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/feeling-aftermath.ts#L136-L149)|使用者說信被偷看，收到回覆後收回自己那句|仍有「因為『信被偷看』」|收回後不再把原因送出|
|[C03](../../../tests/logic-1228/01-chat-update.test.ts#L28)|中|已收回狀態仍觸發情緒<br>[lib/feeling-aftermath.ts:108-115](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/feeling-aftermath.ts#L108-L115)|兩則晴天訊息的情緒值 1 和 16，收回第 2 則|判定情緒明顯|忽略已收回狀態|
|[C04](../../../tests/logic-1228/01-chat-update.test.ts#L32)|低|情緒輕重只讀第一碼<br>[lib/feeling-mark.ts:25-31](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/feeling-mark.ts#L25-L31)|模型把輕重填 1,000|當作 1|格式無效時不記|
|[C05](../../../tests/logic-1228/01-chat-update.test.ts#L39)|中|約看電影被當成劇情<br>[lib/her-corrections.ts:40](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts#L40)<br>[lib/her-corrections.ts:84-96](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts#L84-L96)|傳「我們明天的電影約會取消了」|沒有取消指示|保留真實約會的取消|
|[C06](../../../tests/logic-1228/01-chat-update.test.ts#L40)|中|強調認真反遭略過<br>[lib/her-corrections.ts:38-40](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts#L38-L40)<br>[lib/her-corrections.ts:84-86](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts#L84-L86)|傳「我不是開玩笑，考試取消了」|沒有取消指示|應視作確定取消|
|[C07](../../../tests/logic-1228/01-chat-update.test.ts#L41)|高|明說不要取消卻叫他取消<br>[lib/her-corrections.ts:44-45](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts#L44-L45)<br>[lib/her-corrections.ts:94-96](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts#L94-L96)|傳「拜託不要取消明天的約會」|提示詞要求視為不會發生，禁止提醒|保留原約定|
|[C09](../../../tests/logic-1228/01-chat-update.test.ts#L43)|中|他人引文撤銷使用者決定<br>[lib/her-corrections.ts:121-135](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts#L121-L135)|傳「考試取消了」再傳「他回我『開玩笑』」，測試用直角引號|有效取消變成 0 筆|引用不改自己的決定|

## 懷疑


這份增補沒有另列未重現項。C03 只驗證帶收回旗標的歷史輸入，未驗證所有入口都會保留旗標。

## 已讀與未讀

[私聊檔案](01-private-files.md)與[群聊檔案](01-group-manual.md)已讀的 306 檔中，20 檔有變更，已逐段讀完所有變更行，未改動的行沿用先前逐行閱讀。下表另含 10 個完整補讀的檔案。清單內未讀 0，跨 App 尚未逐檔讀的檔案見私聊清單末段，記憶另列專報。

|全檔讀完|行數|重點|
|---|---:|---|
|[components/chat/char-goals-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/chat/char-goals-section.tsx)|185|長中短期輸入、生成及完成|
|[components/chat/chat-settings-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/chat/chat-settings-panel.tsx)|2350|完整補讀私聊資訊、搜尋、角色備註、封鎖、頭像、提示詞、狀態列與清理|
|[components/chat/global-chat-info-settings.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/chat/global-chat-info-settings.tsx)|425|全域設定、聲音、頭像、背景、狀態列與見面卡|
|[components/chat/user-profile-panel.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/chat/user-profile-panel.tsx)|1689|身分及頭像、顯示數字、設定、推送與規則|
|[lib/char-goals.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/char-goals.ts)|190|人設補目標、成就、提示詞與排程用途|
|[lib/char-routine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/char-routine.ts)|562|作息、跨日、情緒、日程與回話時間|
|[lib/chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/chat-engine.ts)|4105|完整生成、工具、串流與中斷、角色狀態、追問與預覽|
|[lib/chat-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/chat-storage.ts)|2926|訊息與會話全檔，含匯入、刪除、重試、頭像、預覽及狀態排序|
|[lib/follow-up-service.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/follow-up-service.ts)|1395|主動訊息、連發與取消、背景存檔及收款|
|[lib/generation-recovery.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/generation-recovery.ts)|186|未完成回覆、殘留內容回填與去重|
|[lib/group-chat-engine.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/group-chat-engine.ts)|1629|身分和提示組裝、群回覆解析、原生及文字動作、線下、摘要、預覽|
|[lib/now-moment.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/now-moment.ts)|387|最近狀態、提示詞與快取|
|[lib/peek-phone.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/peek-phone.ts)|313|分享來源、解析、儲存和回填|
|[lib/plan-cooldown.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/plan-cooldown.ts)|114|主動提約定的次數與跨日|
|[lib/push-bailout-client.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/push-bailout-client.ts)|748|推送重掛、撤銷與提示詞快照|
|[lib/rich-message-parser.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/rich-message-parser.ts)|773|富媒體指令、內心、備註、數值與回覆分段|
|[lib/schedule-now.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/schedule-now.ts)|92|跨日行程及可見範圍|
|[lib/stream-preview.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/stream-preview.ts)|81|串流預覽文字清理和分段|
|[lib/timed-wake-storage.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/timed-wake-storage.ts)|77|排程依會話取代和刪除|
|[lib/tool-executor.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/tool-executor.ts)|5367|1–5363 文字動作、組合、內建能力、確認、排程、回傳與錯誤|
|[components/chat/reply-count-section.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/chat/reply-count-section.tsx)|75|單一和全域回覆則數|
|[components/settings/day-range.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/settings/day-range.tsx)|29|輸入上下限與暫存|
|[lib/reply-count.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/reply-count.ts)|35|夾值和提示詞|
|[lib/char-life.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/char-life.ts)|315|日程和目標綁定、過期、已告知和上限|
|[lib/feeling-aftermath.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/feeling-aftermath.ts)|165|收回、時效、情緒選擇和保留|
|[lib/feeling-mark.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/feeling-mark.ts)|49|刪除標記與數字|
|[lib/her-corrections.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/her-corrections.ts)|378|取消辨識、歸屬、更正與復原|
|[lib/cancelled-plans.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/cancelled-plans.ts)|31|比對來源與標記|
|[lib/plan-wakes.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/plan-wakes.ts)|118|提醒移動、保留與解除|
|[lib/character-delete-links.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/character-delete-links.ts)|35|移除角色後的規則與情緒|

## 重跑方式

從倉庫根目錄，Node 24，在獨立目錄只加測試。每份測試分開執行，失敗會回傳非零。

```sh
git fetch origin main qa/float-logic-1228
git worktree add --detach ../float-update-review 0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-update-review
cd ../float-update-review
npm ci
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-chat-update.test.ts
```
