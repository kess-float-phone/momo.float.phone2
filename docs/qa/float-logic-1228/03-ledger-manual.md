# 記帳逐行複查

[main · 0ac636fb](https://github.com/kess-float-phone/momo.float.phone2/tree/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7)　逐行讀完 9 檔，共 1,000 行。34 個失敗斷言，其中 28 個已重現的問題案例。另有 7 個對照通過。

優先看 LD14–17 的帳目消失或復活，再看 LD24–27 的回顧競爭和刪角殘留。數量按案例，可能共用同一根因。舊版 L04、L05、L08、L09 本輪對照都通過，L06 引用的 LEDGER_ENTRY_CAP 已不存在，本輪改測真正的每頁 60 筆。

|九項|檢查與限制|
|---|---|
|輸入|空白、零、負數、小數、千分位、全形、兩萬字、表情、前後空白、換行、組字事件。|
|日期|午夜、跨月跨年、閏日、台北和洛杉磯、過去和未來。無週起始設定。|
|清單|0、1、60、61、120、121、同日順序、重複 id、確認刪除與重開。|
|時機|重按新增、共用儲存的兩份頁面狀態、換人、延遲和逆序生成。|
|條件|半分上下、剛好用完、欄位缺漏、同名異 id、空帳主按鈕和更新按鈕。|
|錢和次數|測到分、上限、快取、兩次同時生成與失敗不加聊天註記。本 App 沒有真實扣款及退款。|
|一致|畫面、儲存、圓環進度、查手機、刪角與回顧文字。|
|可見性|同名角色分開快取。提示含月合計、預算、分類，對照未傳備註，無群組發送。生成短句帶人設、性格與對話示例，這條路沒有額外傳世界書和長期記憶。|
|失敗|錯誤金額保留備註、舊預算未清空、斷線無快取、舊稿保留、壞 JSON 和結構。|

測試執行實際 TS 邏輯及 TSX 事件。替身涵蓋 React hooks、時鐘、儲存、聊天寫入與模型回傳。測到呼叫次數和註記請求，未接真實 API、付費帳戶、實機雙分頁或系統輸入法。圓環正常與減少動效皆到相同數值，未把這項當成整機雙模式實測。

## 已重現

測試編號連到測試檔，正式程式行號固定在受測版本。

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[LD01](../../../tests/logic-1228/03-ledger-manual.test.ts#L113)|低|金額上限少一分<br>[lib/number-draft.ts:33-52](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/number-draft.ts#L33-L52)<br>[components/ledger/ledger-app.tsx:51-54](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L51-L54)|輸入 90071992547409.91，顯示該筆|被接受，尾數顯示 .90|精確保留 .91 或提示超出可表示範圍|
|[LD02](../../../tests/logic-1228/03-ledger-manual.test.ts#L117)|低|未達半分被進位<br>[lib/number-draft.ts:33-52](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/number-draft.ts#L33-L52)|輸入 0.00499999999999999999|先變成 0.005 再存成一分|依原字串拒絕小於半分|
|[LD04](../../../tests/logic-1228/03-ledger-manual.test.ts#L119)|中|預算顯示為零卻已超支<br>[lib/number-draft.ts:55-59](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/number-draft.ts#L55-L59)<br>[components/ledger/ledger-app.tsx:246-256](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L246-L256)<br>[components/ledger/ledger-app.tsx:312-315](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L312-L315)|花 0.01，設預算 0.001|顯示預算 0，標題超出預算|拒絕或統一精度，避免顯示 0 卻仍啟用|
|[LD05](../../../tests/logic-1228/03-ledger-manual.test.ts#L123)|中|剛生成就提示過期<br>[lib/ledger.ts:105-114](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L105-L114)<br>[components/ledger/ledger-app.tsx:370-373](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L370-L373)|預算 1.005，生成後不改帳立即比對|只把舊數字捨入，判定改過，提示再用一次 API|相同數字不提示更新|
|[LD06](../../../tests/logic-1228/03-ledger-manual.test.ts#L127)|低|大額加總多一分<br>[lib/ledger.ts:69-87](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L69-L87)|依序記 0.01、0.01、80000000000000|倒序累加後月支出尾數 .03|應為 .02|
|[LD07](../../../tests/logic-1228/03-ledger-manual.test.ts#L131)|中|查手機把支出說成零<br>[lib/peek-phone.ts:179-184](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/peek-phone.ts#L179-L184)<br>[lib/ledger.ts:85-87](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L85-L87)|當月只花 0.21，讀取分享的記帳摘要|本月支出 0，餐飲 0|與帳本一致或清楚說不足一元|
|[LD08](../../../tests/logic-1228/03-ledger-manual.test.ts#L148)|低|早期年份切月跳 1900 年<br>[lib/ledger.ts:56-59](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L56-L59)|0001-01 往後一月|1901-02|0001-02 或限制年份|
|[LD10](../../../tests/logic-1228/03-ledger-manual.test.ts#L153)|中|平年閏日入帳<br>[lib/ledger.ts:30-39](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L30-L39)<br>[lib/ledger.ts:72-74](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L72-L74)|存檔含 2025-02-29 支出 10|計入二月 10|另保留異常列，排除統計|
|[LD11](../../../tests/logic-1228/03-ledger-manual.test.ts#L154)|中|日期前綴誤算<br>[lib/ledger.ts:72-74](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L72-L74)|存檔日期 2024-020-31|算進二月|只統計完整有效日期|
|[LD12](../../../tests/logic-1228/03-ledger-manual.test.ts#L155)|中|負支出沖銷<br>[lib/ledger.ts:30-39](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L30-L39)<br>[lib/ledger.ts:77-83](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L77-L83)|存檔支出 -50 和 70|支出為 20|與輸入規則一致，隔離非法列，支出 70|
|[LD13](../../../tests/logic-1228/03-ledger-manual.test.ts#L156)|中|缺類型直接當支出<br>[lib/ledger.ts:30-39](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L30-L39)<br>[lib/ledger.ts:77-83](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L77-L83)|讀只有金額 200 和日期的列|記入支出 200|缺必要欄位先保留待辨識|
|[LD14](../../../tests/logic-1228/03-ledger-manual.test.ts#L157)|高|清單形狀壞掉時原文被覆寫<br>[lib/ledger.ts:33-49](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L33-L49)<br>[lib/keep-unreadable.ts:8-15](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/keep-unreadable.ts#L8-L15)|entries 為含舊帳的物件，開頁新增一筆|舊帳消失，未留原文|同壞 JSON 一樣先備份或阻止覆寫|
|[LD15](../../../tests/logic-1228/03-ledger-manual.test.ts#L177)|高|刪一筆跨月連刪<br>[components/ledger/ledger-app.tsx:222-230](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L222-L230)|二、三月各有一筆同 id 的匯入帳，二月確認刪除|三月也消失|只刪目標，或先阻止重複 id|
|[LD16](../../../tests/logic-1228/03-ledger-manual.test.ts#L182)|高|兩份舊畫面相互抹除<br>[components/ledger/ledger-app.tsx:147-165](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L147-L165)<br>[components/ledger/ledger-app.tsx:187](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L187)<br>[lib/ledger.ts:47-50](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L47-L50)|兩畫面同開空帳，先後記 8、9|重讀只剩 9|合併為 17 或偵測衝突|
|[LD17](../../../tests/logic-1228/03-ledger-manual.test.ts#L186)|高|改預算復活已刪支出<br>[components/ledger/ledger-app.tsx:196-204](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L196-L204)<br>[components/ledger/ledger-app.tsx:222-230](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L222-L230)<br>[lib/ledger.ts:47-50](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L47-L50)|兩畫面同開，甲刪唯一支出，乙改預算|支出回來了|保留刪除|
|[LD18](../../../tests/logic-1228/03-ledger-manual.test.ts#L191)|中|輸入法確認提前記帳<br>[components/ledger/ledger-app.tsx:324](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L324)|金額 １２，發出組字中的 Enter|自動新增 12|待組字結束才接受送出|
|[LD19](../../../tests/logic-1228/03-ledger-manual.test.ts#L196)|中|輸入法確認改寫預算<br>[components/ledger/ledger-app.tsx:305](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L305)|預算 99，輸入 １，組字 Enter|預算已改成 1|確認選字時不提交|
|[LD20](../../../tests/logic-1228/03-ledger-manual.test.ts#L201)|中|重按同一種類改分類<br>[components/ledger/ledger-app.tsx:167-170](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L167-L170)<br>[components/ledger/ledger-app.tsx:320-328](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L320-L328)|選交通，再按已選的花出去，記一筆|存成餐飲|保留交通|
|[LD23](../../../tests/logic-1228/03-ledger-manual.test.ts#L214)|低|進度與文字不一致<br>[components/ledger/ledger-app.tsx:66-71](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L66-L71)<br>[components/ledger/ledger-ring.tsx:80-83](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-ring.tsx#L80-L83)|預算 100，花 99.90，關動效看圓環屬性|進度 100，文字 99%|尚未用完時數值也小於 100|
|[LD24](../../../tests/logic-1228/03-ledger-manual.test.ts#L226)|高|不同角色同時寫入少一份<br>[lib/ledger.ts:124-138](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L124-L138)|兩個不同 id 同時要求回顧|兩次請求只存最後一篇|兩個快取鍵都在|
|[LD25](../../../tests/logic-1228/03-ledger-manual.test.ts#L230)|中|相同回顧重複請求<br>[lib/ledger.ts:124-141](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L124-L141)|同月同人同時要求未快取回顧|呼叫兩次模型，兩次聊天註記|共用進行中的請求，只註記一次|
|[LD26](../../../tests/logic-1228/03-ledger-manual.test.ts#L234)|中|慢回覆蓋新帳<br>[lib/ledger.ts:125-138](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L125-L138)|一元時要求回顧，另頁加九元並先收新回覆，再放行舊回覆|快取變回花一元|保留十元版|
|[LD27](../../../tests/logic-1228/03-ledger-manual.test.ts#L240)|高|刪角後舊回覆寫回<br>[lib/companion-line.ts:26-31](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/companion-line.ts#L26-L31)<br>[lib/ledger.ts:129-141](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L129-L141)<br>[lib/chat-storage.ts:1504-1520](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/chat-storage.ts#L1504-L1520)|模型等待時移除角色再回覆|儲存回顧並呼叫建立會話及寫入註記|失效角色不再寫入|
|[LD28](../../../tests/logic-1228/03-ledger-manual.test.ts#L246)|低|同額分類次序影響更新提示<br>[lib/ledger.ts:86](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L86)<br>[lib/ledger.ts:105-114](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L105-L114)|餐飲、交通各 1，回顧後只交換兩筆順序|判定金額改過|金額完全相同不提示再用 API|
|[LD29](../../../tests/logic-1228/03-ledger-manual.test.ts#L251)|中|舊回顧欄位損毀時渲染丟錯<br>[lib/ledger.ts:90-96](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L90-L96)<br>[lib/ledger.ts:111-114](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L111-L114)<br>[components/ledger/ledger-app.tsx:370](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L370)|已有文字但 facts 是數字 32，檢查是否過期|facts.replace is not a function|當成無法比對，仍可讀舊稿|
|[LD32](../../../tests/logic-1228/03-ledger-manual.test.ts#L264)|中|空帳仍可消耗更新請求<br>[components/ledger/ledger-app.tsx:366-374](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L366-L374)|回顧後刪唯一支出，點照新的金額再說一次|主按鈕停用，更新仍發第二次請求|空帳採一致條件|
|[LD33](../../../tests/logic-1228/03-ledger-manual.test.ts#L271)|中|已刪角色仍可選<br>[components/ledger/ledger-app.tsx:147-155](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L147-L155)<br>[components/ledger/ledger-app.tsx:362-366](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L362-L366)|頁面已開時更新角色來源移除甲，重新渲染|選單仍有甲|同步可見名單並重選有效 id|
|[LD34](../../../tests/logic-1228/03-ledger-manual.test.ts#L282)|低|回顧切斷表情<br>[lib/companion-line.ts:54-56](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/companion-line.ts#L54-L56)<br>[lib/ledger.ts:129-134](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L129-L134)|模型回 148 個字、🍎 和結尾|截斷後有未配對代理碼|依完整字元截斷再加省略號|

## 懷疑

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[LD03](../../../tests/logic-1228/03-ledger-manual.test.ts#L118)|中|換行變連續金額<br>[lib/number-draft.ts:22-25](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/number-draft.ts#L22-L25)<br>[lib/number-draft.ts:33-37](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/number-draft.ts#L33-L37)|把 10 換行 20 傳給金額解析|變 1020|提示一次一筆，待釐清允許空白的規格和各瀏覽器貼上行為|
|[LD09](../../../tests/logic-1228/03-ledger-manual.test.ts#L149)|低|跨午夜預設未更新<br>[components/ledger/ledger-app.tsx:99](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L99)<br>[components/ledger/ledger-app.tsx:179-191](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L179-L191)<br>[components/ledger/ledger-app.tsx:264-266](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L264-L266)|12/31 開頁，1/1 未動日期即新增|存成 12/31，畫面也顯示舊日期|若預設跟隨今天，未手選時應更新|
|[LD21](../../../tests/logic-1228/03-ledger-manual.test.ts#L207)|中|月預算共用<br>[lib/ledger.ts:27](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts#L27)<br>[components/ledger/ledger-app.tsx:196-204](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L196-L204)<br>[components/ledger/ledger-app.tsx:312-315](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L312-L315)|二月預算 99，切三月設 88 再返回|二月也變成 88|若「這個月」按月計應留 99，若固定月額應標明套用所有月|
|[LD22](../../../tests/logic-1228/03-ledger-manual.test.ts#L211)|低|小額分類長條比例<br>[components/ledger/ledger-app.tsx:160](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L160)<br>[components/ledger/ledger-app.tsx:347-351](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L347-L351)|唯一類別 0.01|長條僅 1%|若以最大類別為基準，最大值應佔滿|
|[LD30](../../../tests/logic-1228/03-ledger-manual.test.ts#L255)|低|更新失敗蓋住舊稿<br>[components/ledger/ledger-app.tsx:232-239](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L232-L239)<br>[components/ledger/ledger-app.tsx:369-374](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L369-L374)|有回顧後新增一筆，再生成失敗|畫面只剩錯誤，舊稿仍在快取|若應保留畫面，分開呈現提示和舊稿|
|[LD31](../../../tests/logic-1228/03-ledger-manual.test.ts#L260)|低|換人後按鈕無提示停用<br>[components/ledger/ledger-app.tsx:108-110](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L108-L110)<br>[components/ledger/ledger-app.tsx:232-234](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L232-L234)<br>[components/ledger/ledger-app.tsx:366-368](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx#L366-L368)|甲等待時切到乙|沒有等待字樣，乙按鈕也停用|若須序列執行應標示等待原因，或允許乙使用|

上表為已跑出差異但規格或觸發條件待定。另未實跑原生日期取消、實機貼上與輸入法按鍵順序、同時耗盡 IndexedDB 與備援空間、捲動時色彩切換。LD10–15 和 LD29 是預置異常存檔，不主張一般表單能產生這些值。

## 已讀與未讀

記帳本身 4 檔全讀完，未讀 0。加讀或重讀 5 份共用 lib。lib/future-letters.ts 只讀日期函式，其餘留在時光信。聊天輪已讀的 lib/peek-phone.ts、chat-storage.ts、character-storage.ts、character-view.ts、kv-db.ts 本次只核對相關路徑。沒有把共用介面 art-backdrop、own-css、page-shell、rolling-number、use-own-page、no-one-here 或短句的跨 App 相依檔重算為記帳全讀。

|全檔讀完|行數|重點|
|---|---:|---|
|[components/ledger/ledger-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-app.tsx)|411|新增、刪除、月份、預算、選角、回顧及分頁|
|[components/ledger/ledger-icons.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-icons.tsx)|50|類別與操作圖示|
|[components/ledger/ledger-ring.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/components/ledger/ledger-ring.tsx)|106|進場、切換、減少動效與讀屏數字|
|[lib/ledger.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/ledger.ts)|146|本機讀寫、彙總、回顧快取、對話註記|
|[lib/number-draft.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/number-draft.ts)|60|金額、預算、全半形、分位與上限|
|[lib/companion-line.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/companion-line.ts)|60|卡片、身分、口吻、截斷、斷線|
|[lib/keep-unreadable.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/keep-unreadable.ts)|27|毀損原文與壞列備份|
|[lib/recent-character.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/recent-character.ts)|27|排除群組、最近時間與可選角色|
|[lib/home-glass-sides.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7/lib/home-glass-sides.ts)|113|滾動位置、觀察器邊界與清除|

## 重跑方式

從倉庫根目錄，Node 24，在獨立目錄只加測試。每份測試分開執行，失敗會回傳非零。

```sh
git fetch origin main qa/float-logic-1228
git worktree add --detach ../float-ledger-review 0ac636fbc2f9a9f632fc7ebed9f6cd3134952aa7
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-ledger-review
cd ../float-ledger-review
npm ci
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/03-ledger-manual.test.ts
```
