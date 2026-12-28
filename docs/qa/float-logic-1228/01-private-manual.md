# 私聊逐行複查 · 進行中

給 Evan　[閱讀紀錄（已讀、部分、未讀）](./01-private-files.md) · [前一輪報告](./01-chat.md) · [本輪 main](https://github.com/kess-float-phone/momo.float.phone2/tree/01987122cd36a5d51eb8db8ca263f9fa0a4ef671)

目前逐行讀完 **14 檔、4,717 行**，以下有 **20 個可重現的失敗案例、7 個通過的對照**。按測例計數，有些共用原因。這是私聊的階段紀錄，還沒換到群聊。其他 App 與先前兩種耗電模式的結論不在這個數字裡。

優先看 **P01、P03、P04** 的可見範圍及 **P08、P10** 的資料去向。這些情況會讓角色讀到刪掉的話、採用收回的照片，或讓部分歷史從目前會話消失。

## 在受測版本重跑

QA 分支只放報告與測試。從已抓取兩個分支的儲存庫執行，避免直接跑到 QA 分支原有的舊產品碼。節點版本 Node 24，測試檔個別執行，預期失敗時回傳 1。編號連到測試，原始碼連到固定版本。

~~~sh
git worktree add --detach ../float-private-review 01987122cd36a5d51eb8db8ca263f9fa0a4ef671
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-private-review
cd ../float-private-review
npm ci
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-entry.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-storage.test.ts
~~~

實際執行原始函式。儲存使用專案記憶測試環境，P10 替代 Node 缺少的 Dexie 索引刪除。搜尋使用原始過濾及文字函式。入口、匯入元件用 TypeScript 轉譯，替代 hooks、下層畫面及非同步資料來源，驅動事件並讀 JSX 結果。這些測試定位邏輯路徑，沒有在手機上點擊，也沒有連真實模型、雲端或用戶資料。高代表私密文字、錯誤對象或資料去向，中代表功能或狀態不一致，低代表時間或顯示邊界。

## 九項檢查進度

|項目|這次已驗證與待查|
|---|---|
|輸入|P15–P20，另驗證 BOM、CRLF、表情、0、負數、小數、千分位和全形數字作為聊天文字的保留。金額欄位待查。|
|日期|P06、P09、P17、P20，含隔日、月底、閏年、跨年、時區、界線。未逐區測週首及未來排程。|
|清單|P07、P08、P11、P12、P15、P16，含 0、1、重複、同分、12 和 13 人。|
|時機|P04、P07、P10、P13、P14，控制資料何時回來，測切換、取消、刪除和重複提交。未做雙實體分頁或裝置回收。|
|條件|P05、P06、P11、P15，含接受拒絕同時成立、正好到上限和超過上限。|
|算錢和次數|P07、P12、P16，已檢未讀、記憶和匯入數。私聊金流待查。|
|一致|P03、P05、P09、P12，對照兩種刪除、解析和實存、列表活動時間及未讀數。|
|誰看得到|P01–P04，含未送達信件、系統指令、引用及已收回照片。在測試資料中重現，未向任何真人或模型發送。|
|失敗時|P10、P16，檢查重試回填與空匯入。未覆蓋所有故障、提示與草稿。|

## 已跑出來的案例

### [P01](../../../tests/logic-1228/01-private-storage.test.ts#L27)　高　搜尋提前顯示還在路上的信

[lib/letter-notices.ts:21-43](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/letter-notices.ts#L21-L43) · [components/chat/chat-room.tsx:369-371](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-room.tsx#L369-L371) · [components/chat/chat-settings-panel.tsx:276-290](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-settings-panel.tsx#L276-L290) · [components/chat/chat-settings-panel.tsx:1001-1003](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-settings-panel.tsx#L1001-L1003) · [lib/chat-search-text.ts:6-14](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-search-text.ts#L6-L14)

- **重現**　用 pushLetterNotice 建立有正文的 wrote 事件，尚未送達時取聊天記錄搜尋候選、索引與顯示字。
- **現在**　一般聊天隱藏它，搜尋卻會命中並輸出完整 hidden-system 正文。
- **應有**　整筆排除，不進歷史清單、關鍵字或搜尋結果。

### [P02](../../../tests/logic-1228/01-private-storage.test.ts#L35)　中　搜尋會列出通知裡的隱藏指令

[components/chat/chat-settings-panel.tsx:1867](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-settings-panel.tsx#L1867) · [components/chat/chat-settings-panel.tsx:566-570](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-settings-panel.tsx#L566-L570) · [lib/chat-search-text.ts:6-14](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-search-text.ts#L6-L14)

- **重現**　送出帶公開文字與隱藏區塊的備註更新，搜尋隱藏區塊裡的舊暱稱。
- **現在**　內部文字匹配成功，顯示包含標記與指令。
- **應有**　只搜尋並顯示公開的通知文字。

### [P03](../../../tests/logic-1228/01-private-storage.test.ts#L60)　高　單刪後引用仍向角色提供原文

[components/chat/chat-room.tsx:5500-5507](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-room.tsx#L5500-L5507) · [lib/chat-storage.ts:2039-2068](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L2039-L2068) · [lib/chat-storage.ts:2169-2178](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L2169-L2178) · [lib/chat-line-notes.ts:56-63](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-line-notes.ts#L56-L63) · [components/chat/message-bubble.tsx:1791-1798](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/message-bubble.tsx#L1791-L1798)

- **重現**　回覆並引用「門牌 543」，單獨刪掉被引用的訊息，檢查剩餘氣泡資料及 quoteHead。
- **現在**　預覽還是門牌，組成的角色文字仍寫「回覆阿澈說的『門牌 543』」。多選刪除同一筆能清掉。
- **應有**　單刪也清理引用，保留回覆，不保留門牌。

### [P04](../../../tests/logic-1228/01-private-storage.test.ts#L74)　高　已收回的圖片仍可被設成頭像

[lib/chat-avatar-intent.ts:27-39](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-avatar-intent.ts#L27-L39) · [lib/chat-avatar-intent.ts:81-111](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-avatar-intent.ts#L81-L111) · [lib/chat-storage.ts:521-566](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L521-L566)

- **重現**　送圖後要求換頭像，收回該圖，再讓角色的接受標記抵達。
- **現在**　讀回角色卡時頭像已變成該圖。
- **應有**　取消套用收回的圖片，保留原頭像。

### [P05](../../../tests/logic-1228/01-private-storage.test.ts#L77)　中　遇到矛盾的頭像指令時反向執行

[lib/chat-avatar-intent.ts:130-135](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-avatar-intent.ts#L130-L135) · [lib/chat-storage.ts:540-565](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L540-L565)

- **重現**　同一輪回覆先放接受再放拒絕標記。
- **現在**　判定函式回拒絕，實際存檔卻換上照片。
- **應有**　依既有拒絕優先規則處理，兩處決定一致。

### [P06](../../../tests/logic-1228/01-private-storage.test.ts#L92)　中　同輪圖文超過半小時仍配對

[lib/chat-avatar-intent.ts:42-46](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-avatar-intent.ts#L42-L46) · [lib/chat-avatar-intent.ts:49-55](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-avatar-intent.ts#L49-L55) · [lib/chat-avatar-intent.ts:97-107](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-avatar-intent.ts#L97-L107)

- **重現**　2 月 29 日先發圖，隔 31 分鐘要求換頭像，期間沒有角色回覆。
- **現在**　找到逾時圖片。中間有角色回覆時正好 30 分鐘可用、31 分鐘不可用。
- **應有**　兩種情形都遵守 30 分鐘的保護界線。

### [P07](../../../tests/logic-1228/01-private-storage.test.ts#L93)　中　固定編號重送會多算未讀和記憶

[lib/chat-storage.ts:1604-1627](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1604-L1627) · [lib/chat-storage.ts:1656-1685](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1656-L1685)

- **重現**　同一私聊以相同 id 連呼叫兩次 pushChatMessage。
- **現在**　快取訊息、未讀、取得的記憶計數各為 2。測到寫入 API，未證明一般按兩次會產生同編號。
- **應有**　遵守固定編號只算一次的約定，三個值都為 1。

### [P08](../../../tests/logic-1228/01-private-storage.test.ts#L99)　高　三份重複私聊整理後少了最早一份

[lib/chat-storage.ts:1047-1075](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1047-L1075) · [lib/chat-storage.ts:1156-1174](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1156-L1174) · [lib/chat-storage.ts:1480-1484](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1480-L1484)

- **重現**　以相同角色的 A、B、C 三份資料各放一則 0、1、2，照活躍時間由舊到新送進會話整理。
- **現在**　只保留 C。A 指到 B，B 指到 C，但訊息只移一層，C 只讀到 1 和 2。
- **應有**　全部導向最後保留的會話，三則均可達。未斷言資料已從磁碟永久消失。

### [P09](../../../tests/logic-1228/01-private-storage.test.ts#L107)　低　補送跨月的舊信讓列表時間倒退

[lib/chat-storage.ts:1676-1677](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1676-L1677) · [lib/chat-storage.ts:1337-1358](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1337-L1358) · [lib/chat-storage.ts:1469-1477](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1469-L1477)

- **重現**　3 月 1 日已有聊天，補送 2 月 29 日的回信通知後重載清單。
- **現在**　寫入時有防倒退判斷，重算預覽後 updatedAt 從 3 月 1 日退回 2 月 29 日（UTC）。
- **應有**　保留較晚的聊天活動時間。

### [P10](../../../tests/logic-1228/01-private-storage.test.ts#L113)　高　重試失敗可回填已刪會話

[components/chat/chat-room.tsx:5036-5042](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-room.tsx#L5036-L5042) · [lib/chat-storage.ts:1535-1555](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L1535-L1555) · [lib/chat-storage.ts:2072-2098](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L2072-L2098)

- **重現**　先取走重試範圍，在等待時刪會話，模擬新回覆沒存成，執行原本的還原函式。
- **現在**　新回覆已被攔下，舊訊息卻又可由已刪會話 ID 讀到。
- **應有**　已刪會話不回填。這是本機資料路徑，未觀察到列表重新開房。

### [P11](../../../tests/logic-1228/01-private-storage.test.ts#L125)　中　有序號與無序號的訊息混排形成循環

[lib/chat-storage.ts:771-784](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L771-L784) · [lib/chat-storage.ts:2031-2036](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L2031-L2036)

- **重現**　A、B 序號 1、2，C 無序號。日期依次 29、27、28 日，兩兩比較。
- **現在**　A 在 B 前，B 在 C 前，C 卻在 A 前。
- **應有**　排序必須可傳遞，讓呈現和「刪除以下」對界線有相同理解。

### [P12](../../../tests/logic-1228/01-private-storage.test.ts#L132)　中　清空訊息後仍顯示未讀數

[lib/chat-storage.ts:2138-2172](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L2138-L2172) · [lib/chat-storage.ts:2241-2244](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-storage.ts#L2241-L2244)

- **重現**　未開房時收到唯一一則角色訊息，以批次刪除路徑清空。
- **現在**　內容 0 筆、會話未讀仍為 1。
- **應有**　零訊息也應零未讀。

### [P13](../../../tests/logic-1228/01-private-entry.test.ts#L84)　高　延遲載入時切換角色卻開啟並已讀舊房

[components/chat/phone-chat-app.tsx:113-142](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/phone-chat-app.tsx#L113-L142) · [components/chat/phone-chat-app.tsx:227-232](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/phone-chat-app.tsx#L227-L232)

- **重現**　以 A 啟動，延遲 hydrateChatStorage，在讀完前將 initialSessionId 改成 B，放行後取 active 房間及已讀事件。
- **現在**　A 被打開並標已讀，B 沒開。
- **應有**　只打開並已讀最新指定的 B。

### [P14](../../../tests/logic-1228/01-private-entry.test.ts#L85)　中　載入時取消進房仍打開 A

[components/chat/phone-chat-app.tsx:113-142](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/phone-chat-app.tsx#L113-L142) · [components/chat/phone-chat-app.tsx:227-232](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/phone-chat-app.tsx#L227-L232)

- **重現**　重做 P13，第二次傳 null 代表返回列表。
- **現在**　A 仍然開啟及已讀。
- **應有**　留在列表，沒有房間被標記已讀。

### [P15](../../../tests/logic-1228/01-private-entry.test.ts#L106)　中　第 13 位發言者沒有選單卻被預選匯入

[components/chat/chat-text-import-dialog.tsx:43-58](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-text-import-dialog.tsx#L43-L58) · [components/chat/chat-text-import-dialog.tsx:115-135](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-text-import-dialog.tsx#L115-L135)

- **重現**　貼入 13 位每人一則、前 12 位均陌生、第 13 位是角色甲。
- **現在**　12 個可操作選單全是略過，匯入卻啟用，甲被自動納入，不能改成略過。
- **應有**　讓所有納入的人都可調整，或未提供選項時預設略過。

### [P16](../../../tests/logic-1228/01-private-entry.test.ts#L110)　中　空白對話可點匯入，實際零筆

[components/chat/chat-text-import-dialog.tsx:56-70](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-text-import-dialog.tsx#L56-L70) · [components/chat/chat-text-import-dialog.tsx:152-155](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/components/chat/chat-text-import-dialog.tsx#L152-L155) · [lib/chat-text-import.ts:91-95](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts#L91-L95)

- **重現**　貼入兩行「甲：」，一行另加全形與半形空白，甲為已配對角色。
- **現在**　預覽有兩筆且按鈕可用，實際匯入函式回 0。成功分支會清空輸入。
- **應有**　預覽、可按狀態與實際內容採同一個去空白判斷。

### [P17](../../../tests/logic-1228/01-private-entry.test.ts#L117)　低　文字匯入把不存在的閏日轉成三月

[lib/chat-text-import.ts:37-48](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts#L37-L48)

- **重現**　貼入「[2023-02-29 11:12] 甲：今天」。
- **現在**　台北時區解析成 2023-03-01 11:12。
- **應有**　回報日期無效或不帶時間，不可悄悄改日。

### [P18](../../../tests/logic-1228/01-private-entry.test.ts#L121)　高　行首空白造成私聊發言人對調

[lib/chat-text-import.ts:33-53](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts#L33-L53) · [lib/chat-text-import.ts:65-72](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts#L65-L72)

- **重現**　貼上「我：回來了」換行接兩個空格和「甲：好 🥳」。
- **現在**　只有一則，甲的內容接到我名下。
- **應有**　能辨識的說話者先去除前導空白，分為兩人兩則。

### [P19](../../../tests/logic-1228/01-private-entry.test.ts#L125)　高　暱稱超過 20 字時併到上一人

[lib/chat-text-import.ts:32-33](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts#L32-L33) · [lib/chat-text-import.ts:65-72](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts#L65-L72)

- **重現**　第一行是我，下一行說話者 21 字，冒號後寫「私事」。
- **現在**　整行變成我的續句，即使想略過該說話者也無法選。
- **應有**　辨識長暱稱或提示該行需確認，避免誤歸屬。

### [P20](../../../tests/logic-1228/01-private-entry.test.ts#L129)　中　跨年帶時區的字串變成陌生說話者

[lib/chat-text-import.ts:31-52](https://github.com/kess-float-phone/momo.float.phone2/blob/01987122cd36a5d51eb8db8ca263f9fa0a4ef671/lib/chat-text-import.ts#L31-L52)

- **重現**　貼入「2025-01-01T00:30:00+08:00 甲：跨年」。
- **現在**　說話者為 +08，內容變成「00 甲：跨年」。
- **應有**　解析完整時區並保留甲和正文，或明確提示格式不支援。

## 懷疑（未列入失敗數）

- 啟動遷移若第一張表寫入而第二張表失敗，重開會不會直接採用不完整的資料庫？見 `lib/chat-db.ts:91–139`，待注入資料庫錯誤。
- 快取先放入整批訊息，才逐塊寫入，若前段失敗，重試可能把後段也當成重複。見 `lib/chat-storage.ts:1774–1807`，待驗證未開始寫入的尾段。
