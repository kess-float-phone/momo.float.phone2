# 背單字逐行複查

[main · 841b0689](https://github.com/kess-float-phone/momo.float.phone2/tree/841b0689192b23276a684bf543ecd7c375ed5e83)　逐行讀完 19 檔，共 1,779 行。37 個失敗斷言，其中 17 個已重現的問題案例。另有 4 個對照通過。

Evan，先看 VB01、02、07、24。貼錯格式時保留未加入的原始行，別把 Tab 轉成可能跟原詞衝突的冒號。單字字寬計算在極長輸入下會拋錯，存入後重開照樣觸發。結語要在模型回來時再查一次人是否還在，光是結果頁用輪次編號攔截已經太晚。

角色短句入口確實收到人設、說話範例和答題統計。生成處理器讀取時間、關係和使用者資料，沒有直接檢索聊天記憶與整本世界書。若希望陪背能延續角色關係，建議先讓角色只說自己參與的部分，並過濾不該說出口的第一行。查手機摘要的單字內容隔離對照通過。

|檢查|核對情形|
|---|---|
|輸入|空白、0、負值、小數、千分位、全形數字、表情、前後空格、換行、音標、混合長文、零寬字|
|日期|跨日月年、閏日、時區與夏令、星期日到星期一、過去與未來。複習按天排，無週首設定|
|清單|0、1、20／21、80／81、4999／5000／5001、同日錯題、重複 ID、刪正在看的卡|
|時機|快速重入、兩份畫面交錯寫、斷線、關閉、晚回覆、換人、刪角後完成。儲存讀取是同步快取，另模擬暫時讀不到|
|條件|到期含今天、錯誤次數大於 0、最高第六格、書籤、回覆輪次與角色編號|
|算錢與次數|無支付。檢查一輪請求數、失敗備用句、錯題次數、複習量、容量退回|
|一致|複習、題庫、錯題本、分布、私聊、查手機摘要和語氣設定|
|誰看得到|摘要僅顯示統計，另查換陪伴角色、刪角後私聊和內心標籤。本 App 沒有群聊及收回操作|
|失敗|批次留下的原文、過長輸入、截斷、讀寫失敗、朗讀失敗、提示|

用了元件處理器、實際排程與儲存函式、fake-indexeddb、簡化 hooks 及模擬模型和語音。VB10 跑過開動態和減少動態兩條分支，無法代表完整正常與省電模式的實機操作。VB24 以可控 fetch 等候點跑正式生成、刪角與聊天模組。未使用真人模型或付費服務。舊 V01、V02 在本版對照均通過。

## 已重現

測試編號連到測試檔，正式程式行號固定在受測版本。

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[VB01](../../../tests/logic-1228/14-vocab-manual.test.ts#L99)|高|混合貼上漏掉的行被清空<br>[components/vocab/vocab-app.tsx:305-317](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L305-L317)<br>[lib/vocab.ts:91-102](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L91-L102)|貼入 tree：樹、沒有分隔的原文、cat：三行，全部加入|只加第一行，文字框全空|留下未加入的原行並說明原因|
|[VB02](../../../tests/logic-1228/14-vocab-manual.test.ts#L102)|中|退回的內容再次解析變義<br>[components/vocab/vocab-app.tsx:313-316](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L313-L316)<br>[lib/vocab.ts:89-98](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L89-L98)|滿 5000 後貼 12:30 加 Tab 和十二點半，重讀退回的字串|單字變 12，意思變 30：十二點半|仍讀作 12:30 和十二點半|
|[VB04](../../../tests/logic-1228/14-vocab-manual.test.ts#L107)|中|音標拆法不一致<br>[lib/vocab-speech.ts:17-21](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab-speech.ts#L17-L21)<br>[lib/vocab-speech.ts:26-29](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab-speech.ts#L26-L29)<br>[lib/vocab.ts:92-98](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L92-L98)|貼 green/gri:n/：綠色，比較顯示拆音標函式|單字變 green/gri，意思 n/：綠色|保留整個音標，意思為綠色|
|[VB07](../../../tests/logic-1228/14-vocab-manual.test.ts#L113)|高|一個超長詞讓重開也無法顯示<br>[components/vocab/vocab-app.tsx:37-39](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L37-L39)<br>[components/vocab/vocab-app.tsx:433](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L433)|把 a 加空格重複 20 萬次當單字存入，重開複習|資料已存，計算字寬時 Math.max 參數過多拋 RangeError|允許頁面正常開啟，或存前提示限制|
|[VB08](../../../tests/logic-1228/14-vocab-manual.test.ts#L119)|中|過午夜答錯排回今天<br>[components/vocab/vocab-app.tsx:249-250](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L249-L250)<br>[components/vocab/vocab-app.tsx:364](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L364)<br>[lib/vocab.ts:114](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L114)|2/29 顯示卡片，3/1 不重繪直接按再練一次|到期 3/1|從答題日排到 3/2|
|[VB09](../../../tests/logic-1228/14-vocab-manual.test.ts#L122)|中|跨年答對少隔一天<br>[components/vocab/vocab-app.tsx:249](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L249)<br>[components/vocab/vocab-app.tsx:364](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L364)<br>[lib/vocab.ts:109-112](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L109-L112)|12/31 開第一格的卡，1/1 直接答對|下次 1/2|第二格隔兩天到 1/3|
|[VB10](../../../tests/logic-1228/14-vocab-manual.test.ts#L125)|中|刪卡後下一題露答案<br>[components/vocab/vocab-app.tsx:327-334](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L327-L334)<br>[components/vocab/vocab-app.tsx:347-348](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L347-L348)<br>[components/vocab/vocab-app.tsx:431-437](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L431-L437)|三張答一張，翻第二張，到單字庫刪第二張再回來|第三張已翻面，兩個動態分支皆同|新卡回到正面|
|[VB11](../../../tests/logic-1228/14-vocab-manual.test.ts#L129)|低|刪除最後待答題無結語<br>[components/vocab/vocab-app.tsx:346-350](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L346-L350)<br>[components/vocab/vocab-app.tsx:369-374](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L369-L374)|兩題答一題，到單字庫移除剩下那題|已顯示本輪完成，結語觸發 0 次|按實答一題收尾|
|[VB14](../../../tests/logic-1228/14-vocab-manual.test.ts#L140)|高|舊選單在刪角後仍能觸發私聊<br>[components/vocab/vocab-app.tsx:207-213](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L207-L213)<br>[components/vocab/vocab-app.tsx:369-373](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L369-L373)<br>[lib/vocab.ts:129-131](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L129-L131)|顯示單字後走正式刪除，仍在原元件答最後一題|確認已清理的私聊重新出現|不存在的角色不補記|
|[VB24](../../../tests/logic-1228/14-vocab-manual.test.ts#L189)|高|離開並刪角後晚到私聊重建<br>[lib/vocab.ts:120-132](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L120-L132)<br>[components/vocab/vocab-app.tsx:371-374](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L371-L374)<br>[lib/chat-storage.ts:1542-1557](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/chat-storage.ts#L1542-L1557)|讓模型等待，答完離開，正式刪角後確認私聊不存在，放行回覆|私聊重新建立|寫回前核對角色，不補記|
|[VB25](../../../tests/logic-1228/14-vocab-manual.test.ts#L196)|中|模型截斷仍當鼓勵<br>[lib/companion-line.ts:47-57](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/companion-line.ts#L47-L57)<br>[lib/vocab.ts:135](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L135)|回應 finish_reason 為 length|顯示「我想先幫你把」|採用完整備用句|
|[VB26](../../../tests/logic-1228/14-vocab-manual.test.ts#L199)|中|第一行內心文字被顯示<br>[lib/vocab.ts:135](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L135)<br>[lib/companion-line.ts:55-57](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/companion-line.ts#L55-L57)|模型先寫內心標籤，第二行今天好棒|只取了內心行|只顯示可說的鼓勵|
|[VB27](../../../tests/logic-1228/14-vocab-manual.test.ts#L202)|低|停用台灣用語仍要求使用<br>[lib/companion-line.ts:43-44](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/companion-line.ts#L43-L44)<br>[lib/tone-rule.ts:8-11](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/tone-rule.ts#L8-L11)|關閉設定並讀回，再擷取請求|提示仍明訂台灣用語|遵循開關|
|[VB30](../../../tests/logic-1228/14-vocab-manual.test.ts#L218)|低|朗讀錯誤無提示<br>[components/vocab/vocab-app.tsx:95-105](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L95-L105)|觸發 synthesis-failed|錯誤與正常結束同樣清除播放狀態，按鈕沒說明|提供失敗和重試提示|
|[VB33](../../../tests/logic-1228/14-vocab-manual.test.ts#L229)|低|查手機統計忽略指定日期<br>[lib/peek-phone.ts:157](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/peek-phone.ts#L157)<br>[lib/peek-phone.ts:185-187](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/peek-phone.ts#L185-L187)<br>[lib/vocab.ts:105-106](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L105-L106)|只有一字今天到期，要求昨日摘要|仍說待複習 1|昨日應為 0|
|[VB35](../../../tests/logic-1228/14-vocab-manual.test.ts#L236)|低|更改批次輸入仍報舊成功<br>[components/vocab/vocab-app.tsx:314-317](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L314-L317)<br>[components/vocab/vocab-app.tsx:577-581](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L577-L581)|加入 cat：貓，接著輸入沒有翻譯|狀態仍寫加了 1 個|新內容改顯示目前可解析 0 個|
|[VB36](../../../tests/logic-1228/14-vocab-manual.test.ts#L240)|低|純零寬字可加入<br>[components/vocab/vocab-app.tsx:291-299](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L291-L299)<br>[lib/vocab.ts:78-80](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L78-L80)|前後空白中間只有 U+200B，填入意思|新增一張看不見單字的卡|提示沒有可見內容|

## 懷疑

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[VB03](../../../tests/logic-1228/14-vocab-manual.test.ts#L106)|低|連字號誤當翻譯<br>[lib/vocab.ts:89-99](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L89-L99)|只貼 well-known|當成 well 和 known|需確認是否應要求翻譯|
|[VB05](../../../tests/logic-1228/14-vocab-manual.test.ts#L111)|低|意思裡的冒號先切開<br>[lib/vocab.ts:89-98](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L89-L98)|貼 noon - 中午 12:00|單字為 noon - 中午 12，意思為 00|保留 noon 和中午 12:00|
|[VB06](../../../tests/logic-1228/14-vocab-manual.test.ts#L112)|低|純 CR 換行合併資料<br>[lib/vocab.ts:91](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L91)|以單一 CR 分隔兩行|只解析一條|識別兩行|
|[VB12](../../../tests/logic-1228/14-vocab-manual.test.ts#L132)|中|中途改選將前面進度全算給乙<br>[components/vocab/vocab-app.tsx:365-373](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L365-L373)<br>[components/vocab/vocab-app.tsx:625](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L625)<br>[lib/vocab.ts:123-131](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L123-L131)|甲陪時答錯第一個，改乙答對第二個|傳給乙完成 2、忘記 1，私聊會說一起複習 2 個|分開計算實際陪伴數，或說明整輪歸屬|
|[VB13](../../../tests/logic-1228/14-vocab-manual.test.ts#L136)|中|角色移除後晚到台詞仍呈現<br>[components/vocab/vocab-app.tsx:207-213](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L207-L213)<br>[components/vocab/vocab-app.tsx:371-373](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L371-L373)|回覆中移除角色並通知，保持畫面|舊台詞留在結果頁|核對角色是否還在|
|[VB15](../../../tests/logic-1228/14-vocab-manual.test.ts#L146)|中|最後一張重複結算<br>[components/vocab/vocab-app.tsx:354-374](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L354-L374)|對同一個最後答題回呼連按|結語觸發兩次|按同一輪去重|
|[VB16](../../../tests/logic-1228/14-vocab-manual.test.ts#L149)|高|兩頁新增互蓋<br>[components/vocab/vocab-app.tsx:207-213](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L207-L213)<br>[components/vocab/vocab-app.tsx:267-270](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L267-L270)<br>[components/vocab/vocab-app.tsx:291-299](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L291-L299)|從空清單開 A、B，先 A 加 cat 再 B 加 dog|共享存檔只剩 dog|兩筆皆保留或要求重載|
|[VB17](../../../tests/logic-1228/14-vocab-manual.test.ts#L152)|高|刪掉後舊書籤把字復活<br>[components/vocab/vocab-app.tsx:321-333](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L321-L333)|兩頁都載入 cat，A 刪掉，B 加書籤|原本 0 筆變 1 筆|不重新加入已刪字|
|[VB18](../../../tests/logic-1228/14-vocab-manual.test.ts#L156)|高|讀取例外後覆蓋原檔<br>[lib/vocab.ts:35-58](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L35-L58)|讓讀取拋錯，恢復後以上次結果加新字整份存|舊字不見|讀取失敗停寫並提供重試|
|[VB19](../../../tests/logic-1228/14-vocab-manual.test.ts#L161)|中|重複編號一答改兩筆<br>[lib/vocab.ts:42-48](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L42-L48)<br>[components/vocab/vocab-app.tsx:255](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L255)<br>[components/vocab/vocab-app.tsx:364](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L364)|存 cat、dog 兩詞相同編號，答對一題|兩字一起升到第二格|修復編號後只影響目前一字|
|[VB20](../../../tests/logic-1228/14-vocab-manual.test.ts#L165)|高|超量舊檔更新截掉首筆<br>[lib/vocab.ts:35-58](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L35-L58)|讀 5001 筆，標記最後一筆再存|第一筆消失|保存既有資料或提示衝突|
|[VB21](../../../tests/logic-1228/14-vocab-manual.test.ts#L169)|低|負次數導致錯題未列入<br>[lib/vocab.ts:50](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L50)<br>[lib/vocab.ts:114](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L114)<br>[components/vocab/vocab-app.tsx:251-254](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L251-L254)|舊值負一，按再練一次並開錯題本|加成 0，找不到該題|先規整為非負整數再加一|
|[VB22](../../../tests/logic-1228/14-vocab-manual.test.ts#L172)|中|舊錯題日期型別使開頁失敗<br>[lib/vocab.ts:45-51](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts#L45-L51)<br>[components/vocab/vocab-app.tsx:251-254](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L251-L254)|兩個錯題其中第一個 wrongAt 為數字|排序對數字呼叫 localeCompare 拋錯|略過或修復不相容的日期|
|[VB23](../../../tests/logic-1228/14-vocab-manual.test.ts#L175)|中|保存失敗畫面仍升格<br>[components/vocab/vocab-app.tsx:267-270](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L267-L270)<br>[components/vocab/vocab-app.tsx:364](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L364)|注入同步寫入錯誤後答對|儲存仍第一格，頁面已不是第一格|顯示失敗，保留原狀或可重試|
|[VB28](../../../tests/logic-1228/14-vocab-manual.test.ts#L206)|中|語音可能非本機<br>[lib/vocab-speech.ts:38-41](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab-speech.ts#L38-L41)<br>[components/vocab/vocab-app.tsx:91-102](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L91-L102)|同時提供本機預設英式和非本機美式|優先選非本機美式|若承諾完全本機，須排除非本機|
|[VB29](../../../tests/logic-1228/14-vocab-manual.test.ts#L215)|中|翻面取消其他朗讀<br>[components/vocab/vocab-app.tsx:68-86](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L68-L86)|模擬共用朗讀佇列已有其他內容，本頁加一筆再翻面|呼叫全域 cancel，佇列全清|隔離本頁朗讀或明示限制|
|[VB31](../../../tests/logic-1228/14-vocab-manual.test.ts#L222)|低|朗讀拋錯卡播放中<br>[components/vocab/vocab-app.tsx:100-105](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L100-L105)|令 speak 同步拋錯|仍標為播放中|失敗要清狀態|
|[VB32](../../../tests/logic-1228/14-vocab-manual.test.ts#L225)|低|更多的單字分布殘留書籤篩選<br>[components/vocab/vocab-app.tsx:403](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L403)<br>[components/vocab/vocab-app.tsx:523-526](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L523-L526)<br>[components/vocab/vocab-app.tsx:617](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L617)|單字庫只看書籤，返回複習，從更多開單字分布|雖選全部，無書籤的字沒出現|和點分布圖一樣清掉舊篩選|
|[VB34](../../../tests/logic-1228/14-vocab-manual.test.ts#L233)|低|中途重開少算複習量<br>[components/vocab/vocab-app.tsx:195-198](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L195-L198)<br>[components/vocab/vocab-app.tsx:207-213](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L207-L213)<br>[components/vocab/vocab-app.tsx:365-373](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L365-L373)|兩個字，第一個忘記，重開後答對下一個|結語只算 1 個，0 個忘記|若允許跨重開續輪應為 2 和 1|
|[VB37](../../../tests/logic-1228/14-vocab-manual.test.ts#L243)|低|從錯題本移除後說從未忘過<br>[components/vocab/vocab-app.tsx:541-557](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx#L541-L557)|答錯一題，進錯題本按移出|顯示沒有忘過的字，很穩|只說錯題本目前為空|

VB03、05 涉及分隔優先規格，VB06 需確認貼上時瀏覽器是否先轉換。VB12、32、34、37 待確認陪伴統計、篩選、重開及文案預期。VB13、15–17 需驗證掛載與真實分頁時序。VB18–23 需確認壞資料來源、載入及同步拋錯條件。VB28–29、31 測得選音與佇列行為，仍需對照實機語音供應與共用音訊，未證明裝置真的上傳任何文字。

另在 Node 直接先載入 lib/vocab.ts 時碰到 lib/his-letters.ts 第 22 行讀取尚未初始化的 OWN_LETTER_DAYS_MAX。先載入聊天儲存可以完成整份測試，未以瀏覽器打包入口重現，未計入表內。

## 已讀與未讀

原清單三檔 819 行皆讀完。表中包含前一個 App 已讀完且在同一 main 版本的共用檔。lib/peek-phone.ts、lib/future-letters.ts、lib/api-helpers.ts、lib/chat-storage.ts、lib/settings-storage.ts、styles/vocab.css 僅按摘要、日期、模型、補記、設定與翻面等讀相關段落。未在本輪全讀跨 App 的讀寫底層、主題和殼層。

|全檔讀完|行數|重點|
|---|---:|---|
|[components/vocab/vocab-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/vocab/vocab-app.tsx)|641|卡片正反面、答題、列表、批次貼上、陪伴、發音|
|[lib/vocab.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab.ts)|136|補檔、解析、間隔、統計、私聊|
|[lib/vocab-speech.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/vocab-speech.ts)|42|音標、語音順序|
|[lib/calendar-utils.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/calendar-utils.ts)|167|日期有效性與星期|
|[lib/clip-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/clip-text.ts)|9|截斷與代理字元|
|[lib/companion-line.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/companion-line.ts)|61|角色卡與一次性短句|
|[lib/companion-context.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/companion-context.ts)|30|時間、身分與世界觀|
|[lib/character-view.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/character-view.ts)|152|可見角色|
|[lib/recent-character.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/recent-character.ts)|27|預選角色|
|[components/ui/no-one-here.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/components/ui/no-one-here.tsx)|10|空白角色提示|
|[lib/character-delete.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/character-delete.ts)|73|角色刪除時機|
|[lib/character-chat-cleanup.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/character-chat-cleanup.ts)|70|私聊與群組關係清除|
|[lib/chat-session-remove.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/chat-session-remove.ts)|48|終止背景和移除會話|
|[lib/tone-rule.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/tone-rule.ts)|14|口吻開關|
|[lib/user-macro.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/user-macro.ts)|27|稱呼替換|
|[lib/example-dialogue.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/example-dialogue.ts)|24|語氣參考|
|[lib/plain-talk.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/plain-talk.ts)|34|短句規則|
|[lib/prompt-time.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/prompt-time.ts)|112|時間感知開關|
|[lib/real-world/relationship.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/841b0689192b23276a684bf543ecd7c375ed5e83/lib/real-world/relationship.ts)|102|關係文字|

## 重跑方式

從倉庫根目錄，Node 24，在獨立目錄只加測試。每份測試分開執行，失敗會回傳非零。

```sh
git fetch origin main qa/float-logic-1228
git worktree add --detach ../float-vocab-review 841b0689192b23276a684bf543ecd7c375ed5e83
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-vocab-review
cd ../float-vocab-review
npm ci
npm install --no-save --package-lock=false --ignore-scripts fake-indexeddb@6.2.4
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/14-vocab-manual.test.ts
```
