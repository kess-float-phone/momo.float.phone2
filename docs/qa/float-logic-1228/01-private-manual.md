# 私聊逐行複查 · main #407

給 Evan　[閱讀紀錄（已讀、部分、未讀）](./01-private-files.md) · [前一輪報告](./01-chat.md) · [本輪 main](https://github.com/kess-float-phone/momo.float.phone2/tree/97d4c39d5ff9a70a2a88d350e26416382d652927)

目前逐行讀完 **290 檔、83,509 行**，以下有 **367 個可重現的失敗案例、73 個通過的對照**。按測例計數，有些共用原因。範圍含前輪 01-chat 的非群聊專屬檔、完整聊天目錄中非群聊專屬元件，以及閱讀清單列出的共用程式。群聊專屬與其他 App 另計。其他 App 與先前兩種耗電模式的結論不在這個數字裡。

## 新版重跑通過，已移出失敗數

[P40](../../../tests/logic-1228/01-private-prompt.test.ts#L46), [P154](../../../tests/logic-1228/01-private-cards.test.ts#L66), [P173](../../../tests/logic-1228/01-private-friends.test.ts#L158), [P174](../../../tests/logic-1228/01-private-friends.test.ts#L159), [P175](../../../tests/logic-1228/01-private-friends.test.ts#L160), [P321](../../../tests/logic-1228/01-private-shared.test.ts#L83), [P322](../../../tests/logic-1228/01-private-shared.test.ts#L87), [P323](../../../tests/logic-1228/01-private-shared.test.ts#L90)。包含世界書量詞與多行規則、聊天夾信的天數、助手名稱和圖片預覽。P173 依新版明文規則將負數收至隔天，原來三天的問題已消失。下方九項沿用歷次測試編號，以失敗明細為準。

## 導讀

優先看 **P01、P03、P04、P38、P39** 的可見範圍及 **P08、P10** 的資料去向。這些情況會讓角色讀到刪掉的話、採用收回的照片，或讓部分歷史從目前會話消失。

另請優先看 **P71** 的收款目標、**P79** 的輸入恢復，及 **P56、P66** 的串流中途錯誤。聊天室主檔優先看 **P83、P88–P91、P98**，涉及草稿、款項、收回和刪除範圍。

訊息氣泡先看 **P103–P106** 的代付重扣、失效和顯示差異，以及 **P109** 的引用殘留。使用隔離的本機錢包、轉譯後的元件和模擬的媒體及語音來源，兩個舊視窗以兩份事件處理函式重現。

角色反應建議先看 **P122、P125、P136、P138–P139**。把收回與可見性判斷套在情緒、長度、連傳計數和話題更新前。讓角色依實際可讀的對話調整語氣。P133–P134、P141 是提示詞選材，已驗證程式產生或漏掉哪些線索，未測遠端成文。

角色卡先看 **P143–P144、P150–P152、P155、P157**。書籍開關在還原、重用與單條匯入時有不同結果，應在組裝前保留原本的可見範圍。這批測試查到資料讀回、綁定、啟動或過濾階段，沒有把測試內容送往模型。

名片和好友申請先看 **P160、P163、P170–P172**。其中 P171–P172 執行聯絡人的實際表單事件，讀取預填文字。P163–P164 驗的是申請解析器收到指定文字的結果，未證實遠端服務會回傳這些格式。

聊天資訊的 **P176–P179** 記錄送進備註請求的歷史及處理合成回答後準備寫入的值。P180–P182 用圖片與下載替身控制完成順序。

通話請先看 **P192–P198**。模擬點按事件與麥克風，追蹤有沒有停止音軌或呼叫轉寫，不錄音、不上傳。P200–P203 以合成回應和播放替身測試。鍵盤僅驗證座標函式，真機鍵盤仍待確認。

語音與視訊優先看 **P204–P206、P209–P212、P216–P217**。執行通話元件的點按、計時器和卸載，辨識、轉寫、鏡頭、合成與生成使用替身。測得啟動或釋放呼叫次數，沒有檢測真機指示燈或對外傳輸。

外掛的 **P220–P222** 涉及安全模式、啟動與清除，會影響使用者以為已停用的內容。以記憶體資料表、模擬外掛及本機請求替身驗證，沒有安裝第三方程式。

貼圖先看 **P230–P234、P236**。用本機替代素材儲存與實際圖集函式控制先後順序。**P240–P241** 比較真實的提示詞和特效開關，沒有請模型擲骰。

聊天資訊的「他的每一天」請看 **P244、P250、P252–P255**。使用模擬行程、合成回覆和真實角色錢包函式。P256–P258 以同一個畫面換網址測試，未產生真實支付。P259–P260 在已到貨商品候選入口放入指定數量標籤，未驗商店能否下出這種訂單。

世界書請看 **P261–P262**，確實執行啟動判斷。**P263–P267** 使用合成文字執行解析與派送，用替身記錄寫入目的地，不發真實訊息。**P274** 用選單原始碼取出的標籤與 DOM 替身測插入次數。

主頁請優先看 **P280–P284**。用真實表單和本機排程函式，依客戶端送出的鍵在記憶體記錄預約及取消。驗證到請求與未撤銷的鍵，沒有向雲端發送，未測實際投遞。P290–P293 用受控讀取順序和計時器。

主動邀約、此刻和一起看請先看 **P294–P295、P300、P305–P306、P312**。邀請用固定時間和骰子，驗證生成前的要求與送往日曆的參數。P300 比對見面門檻和邀請指令，有省略其餘提示詞。影片與模型回應都是測試資料。

同一聊天目錄下的助手、錢包與貼文編輯器先看 **P319、P325、P328、P331–P332**。測到呼叫、實際本機帳戶狀態與傳給發文函式的資料，未對外發文。這些共用頁的檢查不取代後續各 App 的完整範圍。

補讀的情緒與代付請看 **P334–P336、P343–P345**。記錄心情模組實際送給生成和記憶選材的參數。代付驗到結算函式及傳給儲存層的訂單狀態，未證實正常點按一定能造成編號矛盾，也沒有實際扣款。

新版打字節奏請看 P348–P350。P349 只查本機過濾後的副本，P350 驗證引擎使用的兩個函式，未呼叫服務。P351、P354 執行世界書啟動函式。

聊天工具請優先看 **P355–P358、P365–P367**。執行工具分派函式，記憶讀寫、行程與播放使用替身。P356 測同意函式重入，未推論所有裝置都能連點。P365–P367 驗到給儲存層的刪除編號與順序。P371–P373 驗傳入參數與排程呼叫，未實際播放或預約。

## 在受測版本重跑

QA 分支只放報告與測試。從已抓取兩個分支的儲存庫執行，避免直接跑到 QA 分支原有的舊產品碼。節點版本 Node 24，測試檔個別執行，預期失敗時回傳 1。編號連到測試，原始碼連到固定版本。

~~~sh
git worktree add --detach ../float-private-review 97d4c39d5ff9a70a2a88d350e26416382d652927
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-private-review
cd ../float-private-review
npm ci
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-actions.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-alive.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-audio.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-background.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-bubble.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-calls.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-cards.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-context.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-daily.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-engine.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-entry.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-friends.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-invites.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-more.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-panel.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-plugins.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-profile.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-prompt.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-retry.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-room.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-shared.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-signal.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-stickers.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/01-private-storage.test.ts
~~~

實際執行原始函式。儲存使用專案記憶測試環境，P10 替代 Node 缺少的 Dexie 索引刪除。搜尋使用原始過濾及文字函式。入口、匯入和訊息視窗元件用 TypeScript 轉譯，替代 hooks、下層畫面及非同步資料來源，驅動事件並讀 JSX 結果。角色卡對照已驗到人設、性格和示例進入私聊提示詞，單在示例出現的詞沒有觸發世界書。P38–P45 檢查組裝結果或共用規則。這些測試定位邏輯路徑，沒有在手機上點擊，也沒有連真實模型、雲端或用戶資料。P52 起另以本機 fetch 替身、合成串流及生成底稿覆蓋請求與恢復。測到的是程式在指定資料下的行為，沒有推論特定服務一定回傳這些格式。P81 起也從原始聊天室抽取元件、事件、JSX 和 effect 逐項執行。外掛取消與延時使用專案 hook，雲端、分線建立、口語重寫和圖片讀取使用替身。高代表私密文字、錯誤對象或資料去向，中代表功能或狀態不一致，低代表時間或顯示邊界。

## 九項檢查進度

|項目|這次已驗證與待查|
|---|---|
|輸入|P15–P20，另驗證 BOM、CRLF、表情、0、負數、小數、千分位和全形數字作為聊天文字的保留。金額與組字見 P46、P47、P49。另見 P55、P67、P73–P76。 P81、P82、P97。 P111、P112、P120。 P140、P142。 P145–P148。 P171–P175。 P178–P179、P183、P186–P187。 P190–P191。 通話空白、一般話語含標記字樣見 P214–P215。 P219、P226–P227 檢查數字。 P235、P237–P238、P243 核對貼上換行、網址和表情。 P248–P250、P259–P260 核對選字、極值與件數。 P266–P270、P272 標記、空白與引號。 P277–P279。 P297–P299、P303–P304、P310、P313–P315。 P323、P326–P327。 P333。 P350、P352 P355、P357、P360、P363、P372–373|
|日期|P06、P09、P17、P20，含隔日、月底、閏年、跨年、時區、界線。另測週日跨週一、P27–P32 的未來與跨時區場景，未測所有週首設定。P51 另測時區巨集。跨回合間隔見 P62。  P113。 P123、P126–P132、P137，另驗週日夜班跨週一元旦及尼泊爾時差。 P173–P175 驗日期偏移量。 計數視窗在 599999ms 和 600000ms 通過對照。 P252 閏日 30 分鐘邊界，另驗到貨前一毫秒。 P276 零時戳。 P282–P283、P286–P287。跨年左右端與閏日 UTC+5:45 通過。 P294、P296、P307–P309。另驗閏日、七日與八日、跨年午夜。 P338–P342，另驗跨年週一及閏日。 P352 P366–P367|
|清單|P07、P08、P11、P12、P15、P16，含 0、1、重複、同分、12 和 13 人。另測 P45 的 10 筆界線。P52、P57、P63、P78 核對上限、分段與重複。 P91、P98。 P109、P110。 P122。 P149、P158。 P165、P170。 P176、P187。 P188–P189。 P213–P215 檢查起訖成對。 日誌在 100、101 筆保留最新百筆。 P230、P242 核對重名和 50 筆上限，貼圖搜尋 13 筆取前 12 筆通過。 P247、P253 另對照長中短 2、3、4 筆、成就 12 筆與提示 6 筆。 P268–P269、P275 順序和上限。 P280–P281。 一起看歷史 0、50、51 筆與重複通過。 P324、P325。助手 30 段及刪除最後一段通過。 日誌 150、151 筆與兩種通道通過。 P348 P364、P368|
|時機|P04、P07、P10、P13、P14，控制資料何時回來，測切換、取消、刪除和重複提交。另見 P21–P23、P26、P35 記錄遲到與寫入衝突，另有 P48 選圖先後，未做雙實體分頁或裝置回收。P53、P70、P71、P77–P80。另測真實函式拒絕第二次啟動、599 與 600 毫秒界線。 P84、P85、P87、P93、P96。 P103–P105、P115–P117、P121。 P124、P125。 P143–P144。 P161、P165–P168。 P180–P182。 P192–P199、P203。另驗 399／400 毫秒及鍵盤高度差 120／121。 P204–P212、P216–P217 控制重試、轉寫、合成和授權順序。 P221、P229 慢啟動與檔案讀取。 P231–P233 控制上傳和刪改順序。 P246、P254–P258 交錯回覆與切換。 P265 刪除後的動作。 P284、P290–P293。 P301、P311、P318。 P319–P320、P328、P330–P332。 P336、P344。 P348 P356–P358|
|條件|P05、P06、P11、P15，含接受拒絕同時成立、正好到上限和超過上限。P40–P43、P50 檢查世界書比對、正則和同名。P61、P67、P69、P76。 P94、P101。 P114。 P133–P137、P141。 P150–P154。 P163、P164。 P183。 P196。 P218 檢查精確要求失敗後的方向。 P224、P228 比對註冊與外掛 ID。 P240–P241 比較單項及全關。 P244–P246 區分已齊全與無法生成。 P261–P262 世界書誤判。 P277、P278。 P300、P302、P316。 P337、P347。 P361–P363、P371|
|算錢和次數|P07、P12、P16，已檢未讀、記憶和匯入數。P46、P47 已測轉帳視窗送出的金額，已驗重按收款與事後退回不再生效。實際餘額尚待核對。P60、P64、P71、P74、P75。 P88、P100、P101 止於訊息狀態、請求與標記。 P103–P108 已比對測試錢包的實際餘額、交易數和卡面，含餘額不足的對照。 P122 對照有效三則。 P165、P167。 P182。 P202。 P204–P208 核對實際辨識啟動數。 上限 20 次和同時一筆通過，輸出限制見 P226–P227。 P236 核對成功數。 P249–P255 核對明細、次數與結清。 P276 另驗證一般時間去重、三次上限與重置。 P285。另驗每日上限 10 和 2000。 連點答應、改天只記一次。 P327–P329。 P343–P346。 P356、P359|
|一致|P03、P05、P09、P12，對照兩種刪除、解析和實存、列表活動時間及未讀數。另見 P33、P34、P36、P37 的設定覆蓋、草稿和記憶進度，P44、P45 的歷史摘要及補入。P54、P65、P68、P69。 P86、P92、P99。 P107、P118、P119。 P125、P129。 P155–P156、P159。 P169、P171。 P183、P185–P186。 P188、P191。 P213 對照語音和視訊卸載。 P220、P221、P225 核對外掛狀態。 P230、P240、P242 核對各頁或提示。 P249、P253、P257 核對跨頁與同卡顯示。 P271–P274 預覽、摘要與入口。 P279、P282、P291。 P294、P299、P308、P317。 P321–P322。 P342。 P349–P354 P365、P369–P370、P374–P375|
|誰看得到|P01–P04，含未送達信件、系統指令、引用及已收回照片，P38、P39 檢查未讀收回後的世界書與巨集。在測試資料中重現，未向任何真人或模型發送。P58、P59、P72 為角色內部內容誤進正文。 P89、P90 為收回後本機仍可見。 P109。 P122、P135、P138、P139。 P150、P152、P155、P157。 P160–P164、P170–P172。 P176–P177。 P192–P198。 P204–P206、P209–P212 追蹤關閉後的媒體呼叫與生成。 P222 清空與重裝後殘留。 貼圖備註未出現在角色可用名稱中。 P253 檢查角色讀到的五筆資料。 P263–P265 私聊作者與派送目標。 P289 的現實設定去重。 P305–P306、P312。查手機來源白名單、一起看排除撤回與他房通過。 P331–P332。 P334、P335。 P358|
|失敗時|P10、P16，檢查重試回填與空匯入。另以 Dexie 表替身讓第一塊寫入失敗再重試，見 P21–P23。未覆蓋所有故障、提示與草稿。P53、P56、P66、P77–P80。對照實際讀取器拋錯時保留文字且不重送。 P83、P94、P95、P102。 P117。 P145、P149。 P161、P166。 P178、P184，另驗純空白備註提示。 P197–P203。 P218 只有前鏡頭的退路。 P223 複製失敗。 P234、P236、P239 檢查失敗後的輸入與狀態。 P244、P245、P252、P256 驗證斷線與尚未回覆。 P273 無內容的摘要。 P285、P288。 P295。一起看送出受阻保留草稿。 P320、P326。 心情只回部分欄位見 P337。 P359、P367、P370|

## 已跑出來的案例

### [P01](../../../tests/logic-1228/01-private-storage.test.ts#L27)　高　搜尋提前顯示還在路上的信

[lib/letter-notices.ts:21-43](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/letter-notices.ts#L21-L43) · [components/chat/chat-room.tsx:370-372](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L370-L372) · [components/chat/chat-settings-panel.tsx:279-293](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L279-L293) · [components/chat/chat-settings-panel.tsx:1005-1007](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L1005-L1007) · [lib/chat-search-text.ts:6-14](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-search-text.ts#L6-L14)

- **重現**　用 pushLetterNotice 建立有正文的 wrote 事件，尚未送達時取聊天記錄搜尋候選、索引與顯示字。
- **現在**　一般聊天隱藏它，搜尋卻會命中並輸出完整 hidden-system 正文。
- **應有**　整筆排除，不進歷史清單、關鍵字或搜尋結果。

### [P02](../../../tests/logic-1228/01-private-storage.test.ts#L35)　中　搜尋會列出通知裡的隱藏指令

[components/chat/chat-settings-panel.tsx:1873](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L1873) · [components/chat/chat-settings-panel.tsx:569-573](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L569-L573) · [lib/chat-search-text.ts:6-14](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-search-text.ts#L6-L14)

- **重現**　送出帶公開文字與隱藏區塊的備註更新，搜尋隱藏區塊裡的舊暱稱。
- **現在**　內部文字匹配成功，顯示包含標記與指令。
- **應有**　只搜尋並顯示公開的通知文字。

### [P03](../../../tests/logic-1228/01-private-storage.test.ts#L60)　高　單刪後引用仍向角色提供原文

[components/chat/chat-room.tsx:5583-5590](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L5583-L5590) · [lib/chat-storage.ts:2044-2073](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2044-L2073) · [lib/chat-storage.ts:2174-2183](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2174-L2183) · [lib/chat-line-notes.ts:56-63](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-line-notes.ts#L56-L63) · [components/chat/message-bubble.tsx:1791-1798](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1791-L1798)

- **重現**　回覆並引用「門牌 543」，單獨刪掉被引用的訊息，檢查剩餘氣泡資料及 quoteHead。
- **現在**　預覽還是門牌，組成的角色文字仍寫「回覆阿澈說的『門牌 543』」。多選刪除同一筆能清掉。
- **應有**　單刪也清理引用，保留回覆，不保留門牌。

### [P04](../../../tests/logic-1228/01-private-storage.test.ts#L74)　高　已收回的圖片仍可被設成頭像

[lib/chat-avatar-intent.ts:27-39](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-avatar-intent.ts#L27-L39) · [lib/chat-avatar-intent.ts:81-111](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-avatar-intent.ts#L81-L111) · [lib/chat-storage.ts:526-571](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L526-L571)

- **重現**　送圖後要求換頭像，收回該圖，再讓角色的接受標記抵達。
- **現在**　讀回角色卡時頭像已變成該圖。
- **應有**　取消套用收回的圖片，保留原頭像。

### [P05](../../../tests/logic-1228/01-private-storage.test.ts#L77)　中　遇到矛盾的頭像指令時反向執行

[lib/chat-avatar-intent.ts:130-135](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-avatar-intent.ts#L130-L135) · [lib/chat-storage.ts:545-570](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L545-L570)

- **重現**　同一輪回覆先放接受再放拒絕標記。
- **現在**　判定函式回拒絕，實際存檔卻換上照片。
- **應有**　依既有拒絕優先規則處理，兩處決定一致。

### [P06](../../../tests/logic-1228/01-private-storage.test.ts#L92)　中　同輪圖文超過半小時仍配對

[lib/chat-avatar-intent.ts:42-46](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-avatar-intent.ts#L42-L46) · [lib/chat-avatar-intent.ts:49-55](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-avatar-intent.ts#L49-L55) · [lib/chat-avatar-intent.ts:97-107](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-avatar-intent.ts#L97-L107)

- **重現**　2 月 29 日先發圖，隔 31 分鐘要求換頭像，期間沒有角色回覆。
- **現在**　找到逾時圖片。中間有角色回覆時正好 30 分鐘可用、31 分鐘不可用。
- **應有**　兩種情形都遵守 30 分鐘的保護界線。

### [P07](../../../tests/logic-1228/01-private-storage.test.ts#L93)　中　固定編號重送會多算未讀和記憶

[lib/chat-storage.ts:1609-1632](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1609-L1632) · [lib/chat-storage.ts:1661-1690](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1661-L1690)

- **重現**　同一私聊以相同 id 連呼叫兩次 pushChatMessage。
- **現在**　快取訊息、未讀、取得的記憶計數各為 2。測到寫入 API，未證明一般按兩次會產生同編號。
- **應有**　遵守固定編號只算一次的約定，三個值都為 1。

### [P08](../../../tests/logic-1228/01-private-storage.test.ts#L99)　高　三份重複私聊整理後少了最早一份

[lib/chat-storage.ts:1052-1080](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1052-L1080) · [lib/chat-storage.ts:1161-1179](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1161-L1179) · [lib/chat-storage.ts:1485-1489](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1485-L1489)

- **重現**　以相同角色的 A、B、C 三份資料各放一則 0、1、2，照活躍時間由舊到新送進會話整理。
- **現在**　只保留 C。A 指到 B，B 指到 C，但訊息只移一層，C 只讀到 1 和 2。
- **應有**　全部導向最後保留的會話，三則均可達。未斷言資料已從磁碟永久消失。

### [P09](../../../tests/logic-1228/01-private-storage.test.ts#L107)　低　補送跨月的舊信讓列表時間倒退

[lib/chat-storage.ts:1681-1682](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1681-L1682) · [lib/chat-storage.ts:1342-1363](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1342-L1363) · [lib/chat-storage.ts:1474-1482](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1474-L1482)

- **重現**　3 月 1 日已有聊天，補送 2 月 29 日的回信通知後重載清單。
- **現在**　寫入時有防倒退判斷，重算預覽後 updatedAt 從 3 月 1 日退回 2 月 29 日（UTC）。
- **應有**　保留較晚的聊天活動時間。

### [P10](../../../tests/logic-1228/01-private-storage.test.ts#L113)　高　重試失敗可回填已刪會話

[components/chat/chat-room.tsx:5119-5125](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L5119-L5125) · [lib/chat-storage.ts:1540-1560](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1540-L1560) · [lib/chat-storage.ts:2077-2103](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2077-L2103)

- **重現**　先取走重試範圍，在等待時刪會話，模擬新回覆沒存成，執行原本的還原函式。
- **現在**　新回覆已被攔下，舊訊息卻又可由已刪會話 ID 讀到。
- **應有**　已刪會話不回填。這是本機資料路徑，未觀察到列表重新開房。

### [P11](../../../tests/logic-1228/01-private-storage.test.ts#L125)　中　有序號與無序號的訊息混排形成循環

[lib/chat-storage.ts:776-789](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L776-L789) · [lib/chat-storage.ts:2036-2041](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2036-L2041)

- **重現**　A、B 序號 1、2，C 無序號。日期依次 29、27、28 日，兩兩比較。
- **現在**　A 在 B 前，B 在 C 前，C 卻在 A 前。
- **應有**　排序必須可傳遞，讓呈現和「刪除以下」對界線有相同理解。

### [P12](../../../tests/logic-1228/01-private-storage.test.ts#L132)　中　清空訊息後仍顯示未讀數

[lib/chat-storage.ts:2143-2177](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2143-L2177) · [lib/chat-storage.ts:2246-2249](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2246-L2249)

- **重現**　未開房時收到唯一一則角色訊息，以批次刪除路徑清空。
- **現在**　內容 0 筆、會話未讀仍為 1。
- **應有**　零訊息也應零未讀。

### [P13](../../../tests/logic-1228/01-private-entry.test.ts#L84)　高　延遲載入時切換角色卻開啟並已讀舊房

[components/chat/phone-chat-app.tsx:113-142](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/phone-chat-app.tsx#L113-L142) · [components/chat/phone-chat-app.tsx:227-232](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/phone-chat-app.tsx#L227-L232)

- **重現**　以 A 啟動，延遲 hydrateChatStorage，在讀完前將 initialSessionId 改成 B，放行後取 active 房間及已讀事件。
- **現在**　A 被打開並標已讀，B 沒開。
- **應有**　只打開並已讀最新指定的 B。

### [P14](../../../tests/logic-1228/01-private-entry.test.ts#L85)　中　載入時取消進房仍打開 A

[components/chat/phone-chat-app.tsx:113-142](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/phone-chat-app.tsx#L113-L142) · [components/chat/phone-chat-app.tsx:227-232](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/phone-chat-app.tsx#L227-L232)

- **重現**　重做 P13，第二次傳 null 代表返回列表。
- **現在**　A 仍然開啟及已讀。
- **應有**　留在列表，沒有房間被標記已讀。

### [P15](../../../tests/logic-1228/01-private-entry.test.ts#L106)　中　第 13 位發言者沒有選單卻被預選匯入

[components/chat/chat-text-import-dialog.tsx:43-58](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-text-import-dialog.tsx#L43-L58) · [components/chat/chat-text-import-dialog.tsx:115-135](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-text-import-dialog.tsx#L115-L135)

- **重現**　貼入 13 位每人一則、前 12 位均陌生、第 13 位是角色甲。
- **現在**　12 個可操作選單全是略過，匯入卻啟用，甲被自動納入，不能改成略過。
- **應有**　讓所有納入的人都可調整，或未提供選項時預設略過。

### [P16](../../../tests/logic-1228/01-private-entry.test.ts#L110)　中　空白對話可點匯入，實際零筆

[components/chat/chat-text-import-dialog.tsx:56-70](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-text-import-dialog.tsx#L56-L70) · [components/chat/chat-text-import-dialog.tsx:152-155](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-text-import-dialog.tsx#L152-L155) · [lib/chat-text-import.ts:91-95](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L91-L95)

- **重現**　貼入兩行「甲：」，一行另加全形與半形空白，甲為已配對角色。
- **現在**　預覽有兩筆且按鈕可用，實際匯入函式回 0。成功分支會清空輸入。
- **應有**　預覽、可按狀態與實際內容採同一個去空白判斷。

### [P17](../../../tests/logic-1228/01-private-entry.test.ts#L117)　低　文字匯入把不存在的閏日轉成三月

[lib/chat-text-import.ts:37-48](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L37-L48)

- **重現**　貼入「[2023-02-29 11:12] 甲：今天」。
- **現在**　台北時區解析成 2023-03-01 11:12。
- **應有**　回報日期無效或不帶時間，不可悄悄改日。

### [P18](../../../tests/logic-1228/01-private-entry.test.ts#L121)　高　行首空白造成私聊發言人對調

[lib/chat-text-import.ts:33-53](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L33-L53) · [lib/chat-text-import.ts:65-72](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L65-L72)

- **重現**　貼上「我：回來了」換行接兩個空格和「甲：好 🥳」。
- **現在**　只有一則，甲的內容接到我名下。
- **應有**　能辨識的說話者先去除前導空白，分為兩人兩則。

### [P19](../../../tests/logic-1228/01-private-entry.test.ts#L125)　高　暱稱超過 20 字時併到上一人

[lib/chat-text-import.ts:32-33](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L32-L33) · [lib/chat-text-import.ts:65-72](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L65-L72)

- **重現**　第一行是我，下一行說話者 21 字，冒號後寫「私事」。
- **現在**　整行變成我的續句，即使想略過該說話者也無法選。
- **應有**　辨識長暱稱或提示該行需確認，避免誤歸屬。

### [P20](../../../tests/logic-1228/01-private-entry.test.ts#L129)　中　跨年帶時區的字串變成陌生說話者

[lib/chat-text-import.ts:31-52](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L31-L52)

- **重現**　貼入「2025-01-01T00:30:00+08:00 甲：跨年」。
- **現在**　說話者為 +08，內容變成「00 甲：跨年」。
- **應有**　解析完整時區並保留甲和正文，或明確提示格式不支援。

### [P21](../../../tests/logic-1228/01-private-retry.test.ts#L17)　高　首次遷移中斷，下一次啟動略過會話和好友

[lib/chat-db.ts:69-76](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-db.ts#L69-L76) · [lib/chat-db.ts:91-102](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-db.ts#L91-L102) · [lib/chat-db.ts:104-139](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-db.ts#L104-L139)

- **重現**　舊儲存三張表各有一筆。替代 Dexie 表，讓訊息成功、會話因配額失敗。解除錯誤後再執行初始化。
- **現在**　第一輪能從舊儲存取得會話。第二輪讀到 1 則訊息、0 會話、0 好友，還標記遷移完成。
- **應有**　部分寫入不能代表已完整遷移。續傳或回到完整資料，三表都應有 1 筆。

### [P22](../../../tests/logic-1228/01-private-retry.test.ts#L63)　高　第 2001 筆匯入重試後仍未寫入

[lib/chat-storage.ts:1779-1812](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1779-L1812) · [lib/chat-db.ts:211-216](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-db.ts#L211-L216) · [lib/chat-record-transfer.ts:175-194](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-record-transfer.ts#L175-L194)

- **重現**　匯入 2001 則，讓首塊寫入拋出配額錯誤。恢復空間，重新匯入同一檔，等待補寫並比對快取與模擬資料表。
- **現在**　未嘗試的尾段也在快取，重試全被判重。待寫為零，快取 2001、表內 2000。換成 2000 筆能全部補齊。
- **應有**　只跳過已寫入或確認能補寫的資料，完整寫進 2001 則才算完成。

### [P23](../../../tests/logic-1228/01-private-retry.test.ts#L83)　高　同名資料表的另一個寫入者可清掉待救援資料

[lib/durable-table.ts:281-304](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/durable-table.ts#L281-L304) · [lib/durable-table.ts:307-316](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/durable-table.ts#L307-L316)

- **重現**　以兩個 DurableTable 實例共用同名庫、表和 localStorage。甲因配額失敗留下救援副本，乙成功寫 201 筆不同編號。
- **現在**　甲的救援鍵消失。乙改寫 200 筆時鍵仍在。測到救援副本消失，未宣稱甲執行中的內容也消失。
- **應有**　乙只能解除自己已確認完成的備份，不影響無關編號。

### [P24](../../../tests/logic-1228/01-private-retry.test.ts#L85)　中　跨房匯入連正文也被重新編號

[lib/chat-record-transfer.ts:68-77](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-record-transfer.ts#L68-L77) · [lib/chat-record-transfer.ts:148-173](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-record-transfer.ts#L148-L173)

- **重現**　用一筆 id 和 content 都為 same 的紀錄匯入另一間編號 copy 的私聊。
- **現在**　儲存的正文也變成 import_copy_same。
- **應有**　只有編號和實際引用欄位能改寫，正文仍為 same。

### [P25](../../../tests/logic-1228/01-private-retry.test.ts#L92)　中　不同來源的相同訊息編號會互相覆蓋判重

[lib/chat-record-transfer.ts:149-156](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-record-transfer.ts#L149-L156) · [lib/chat-storage.ts:1779-1788](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1779-L1788)

- **重現**　從兩個舊會話各取一份記錄，編號都為 0001、內容分別為 x、y，依序匯入同一個新會話。
- **現在**　產生的目標編號完全相同，第二筆被當成重複，只留下 x。
- **應有**　保留不同來源的兩則資料。重匯同一來源才去重，或提示編號衝突。

### [P26](../../../tests/logic-1228/01-private-retry.test.ts#L97)　中　較慢的啟動讀取覆蓋新會話快取

[lib/chat-storage.ts:1398-1413](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1398-L1413) · [lib/chat-storage.ts:1485-1496](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1485-L1496)

- **重現**　讓初始化先取得舊快照但延遲回傳，期間儲存 fresh 並確認寫入成功，才回傳只有 old 的快照。
- **現在**　載入後快取只有 old，剛寫的 fresh 消失。
- **應有**　完成初始化時調和期間新增的資料。此處只驗到記憶體，未判定磁碟也遺失。

### [P27](../../../tests/logic-1228/01-private-context.test.ts#L30)　中　明天才發生的線下場景被寫成剛見完面

[lib/chat-offline-bridge.ts:568-575](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L568-L575) · [lib/chat-offline-bridge.ts:596-604](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L596-L604) · [lib/chat-engine.ts:2390-2401](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2390-L2401)

- **重現**　用時鐘校正前留下的未來 24 小時場景，在當下組裝私聊銜接段。
- **現在**　出現未來場景正文和「你記得剛剛見過面」。
- **應有**　過濾尚未發生的場景，不把未來寫成記憶。

### [P28](../../../tests/logic-1228/01-private-context.test.ts#L33)　中　第 40 則連發後角色又被告知剛見面

[lib/chat-offline-bridge.ts:493-502](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L493-L502) · [lib/chat-offline-bridge.ts:573-575](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L573-L575) · [lib/chat-offline-bridge.ts:603](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L603)

- **重現**　線下已過 48 小時，45 小時前角色已回過。後接使用者連發 39 則，再加一則。
- **現在**　39 則時沒有銜接。40 則後先前回覆超出掃描範圍，被當成從未回過，又加入見面提示。
- **應有**　有回覆紀錄的場景依一般 24 小時上限處理。

### [P29](../../../tests/logic-1228/01-private-context.test.ts#L38)　低　線下銜接超過 1200 字上限

[lib/chat-offline-bridge.ts:463-465](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L463-L465) · [lib/chat-offline-bridge.ts:577-595](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L577-L595)

- **重現**　角色回覆 1190 字、使用者輸入 120 字，雙方為單字名。
- **現在**　去掉標題與換行仍有 1314 字。使用者文字未套用剩餘額度。
- **應有**　兩種角色都要遵守總長上限。

### [P30](../../../tests/logic-1228/01-private-context.test.ts#L43)　低　銜接截短時表情符號只留一半

[lib/chat-offline-bridge.ts:585-591](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-bridge.ts#L585-L591)

- **重現**　使用者輸入 119 個中文字再加 🥳，讀取後續聊天會帶的線下片段。
- **現在**　文字最後留下一個未配對的 UTF-16 高代理碼。
- **應有**　依完整字元截短，不產生破損文字。

### [P31](../../../tests/logic-1228/01-private-context.test.ts#L47)　中　線下最新一輪按日期字面排序

[lib/chat-offline-storage.ts:73-92](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L73-L92) · [lib/chat-offline-storage.ts:264-276](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L264-L276)

- **重現**　同房有跨年 00:30 +08:00 和前一天 23:00 UTC 兩輪。
- **現在**　選到 00:30，那是前日 16:30 UTC，實際較舊。
- **應有**　選 23:00 UTC。觸發前提為資料混用兩種合法時區表示。

### [P32](../../../tests/logic-1228/01-private-context.test.ts#L54)　中　線下記憶界線重複帶入較早資料

[lib/chat-offline-storage.ts:174-203](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L174-L203)

- **重現**　用 P31 的 00:30 +08:00 建立摘要，讀取 23:00 UTC 之後的投影。
- **現在**　早於界線六個半小時的事件仍回傳 1 筆。
- **應有**　按絕對時間比較，應回 0 筆。

### [P33](../../../tests/logic-1228/01-private-context.test.ts#L59)　中　全域關閉後單一私聊開不回原生狀態列

[components/chat/chat-settings-panel.tsx:1279-1291](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L1279-L1291) · [lib/chat-status-region.ts:133-141](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-status-region.ts#L133-L141) · [lib/chat-status-region.ts:155-164](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-status-region.ts#L155-L164)

- **重現**　全域設為關閉且沒有自訂契約。在一間私聊依開關的寫法另存 native，再重讀。
- **現在**　儲存時刪掉該房設定，重讀仍是 off。
- **應有**　明確設定 native 應覆蓋全域，選擇「恢復全域」才移除覆蓋。

### [P34](../../../tests/logic-1228/01-private-context.test.ts#L68)　中　完整刪除私聊後草稿仍可讀

[components/chat/chat-settings-panel.tsx:899](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L899) · [lib/chat-session-remove.ts:21-43](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-session-remove.ts#L21-L43) · [lib/chat-draft-keeper.ts:17-34](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-draft-keeper.ts#L17-L34)

- **重現**　先存一則未送出的私聊草稿，執行完整刪除，以原會話編號讀草稿。
- **現在**　會話已不在列表，私聊草稿仍讀得出原文。
- **應有**　一併清除該會話的草稿，保留無關會話資料。

### [P35](../../../tests/logic-1228/01-private-context.test.ts#L76)　高　空白頁回到前景會刪除同房另一頁的草稿

[lib/chat-draft-keeper.ts:39-43](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-draft-keeper.ts#L39-L43) · [lib/chat-draft-keeper.ts:61-67](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-draft-keeper.ts#L61-L67)

- **重現**　先在無草稿的頁面安裝監聽，模擬另一頁存同房草稿，再向空白頁發送回到前景的事件。
- **現在**　空白頁未恢復任何文字，卻把另一頁存的字也刪了。
- **應有**　僅在該版本確實被恢復或明確清掉時刪除。以事件及共享儲存模擬兩頁。

### [P36](../../../tests/logic-1228/01-private-context.test.ts#L88)　中　批次匯入較早內容沒進待整理清單

[lib/chat-text-import.ts:95-119](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-text-import.ts#L95-L119) · [lib/chat-storage.ts:1738-1743](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1738-L1743) · [lib/chat-storage.ts:1806-1816](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1806-L1816) · [lib/late-messages.ts:38-48](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/late-messages.ts#L38-L48) · [lib/short-term-assembler.ts:472-474](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts#L472-L474) · [lib/short-term-assembler.ts:1552-1559](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts#L1552-L1559)

- **重現**　進度到一小時前，分別用單筆和文字批次功能匯入兩小時前的私聊，再新增一句，開啟略過已整理原文、尾端留 1 則，檢查補入清單、長期整理的時間線和短期歷史。
- **現在**　單筆三處都有，批次訊息在會話內可讀卻三處都缺。
- **應有**　對未曾整理的早期內容使用一致的補入機制。測至組裝用歷史與整理來源，未推論模型必定遺忘。

### [P37](../../../tests/logic-1228/01-private-context.test.ts#L104)　中　跨時區補來的舊訊息沒被認出

[lib/late-messages.ts:38-48](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/late-messages.ts#L38-L48)

- **重現**　進度為 12 月 31 日 23:00 UTC，補入 1 月 1 日 00:30 +08:00。
- **現在**　按字串比較後跳過，未列在遲到清單內。
- **應有**　實際為 16:30 UTC，應列入。

### [P38](../../../tests/logic-1228/01-private-prompt.test.ts#L36)　高　未讀就收回的字仍會觸發世界書

[lib/llm-prompt-assembler.ts:742-747](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L742-L747) · [lib/llm-prompt-assembler.ts:1505-1521](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1505-L1521) · [lib/llm-prompt-assembler.ts:576-579](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L576-L579)

- **重現**　綁定關鍵字「薄荷密語」，送這四個字後在角色讀到前收回，取實存歷史組私聊提示詞。
- **現在**　一般歷史正文已隱去原文，該關鍵字獨有的世界書段落卻進了正文。
- **應有**　掃描器與可見歷史用同一套收回規則，沒別的觸發來源時不應加入該段。

### [P39](../../../tests/logic-1228/01-private-prompt.test.ts#L41)　高　巨集把未讀就收回的話放回正文

[lib/llm-prompt-assembler.ts:764-766](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L764-L766) · [lib/macro-engine.ts:150-153](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/macro-engine.ts#L150-L153)

- **重現**　在預設加入 {{lastUserMessage}} 和 {{lastMessage}}，最後一則使用者訊息未讀就收回，組提示詞。
- **現在**　一般歷史已隱去，使用巨集仍可在送出用的文字找到原文。
- **應有**　改用可見歷史或收回提示，不能還原原句。

### [P41](../../../tests/logic-1228/01-private-prompt.test.ts#L51)　中　常駐條目勾選觸發機率 0% 仍出現

[components/settings/worldbook-manager.tsx:1374-1387](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx#L1374-L1387) · [lib/llm-prompt-assembler.ts:1570](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1570) · [lib/llm-prompt-assembler.ts:1596-1600](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1596-L1600)

- **重現**　設定常駐並啟用機率 0%，與一般命中關鍵字但機率 0% 的條目對照。
- **現在**　前者仍加入正文，後者不加入。
- **應有**　若允許勾選就要尊重 0%，否則應明確停用此選項。

### [P42](../../../tests/logic-1228/01-private-prompt.test.ts#L54)　中　正則替換誤取整段輸入

[lib/llm-prompt-assembler.ts:1714-1732](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1714-L1732) · [lib/llm-prompt-assembler.ts:1833-1837](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1833-L1837)

- **重現**　在共用正則預覽以 /x/g 匹配 axb，替換為不存在的 $2。
- **現在**　得到 aaxbb，第二組實際取到整個輸入。
- **應有**　沿用缺組時補空字串的規則得到 ab，不能讀到回呼的非群組參數。

### [P43](../../../tests/logic-1228/01-private-prompt.test.ts#L60)　中　最新一句正則的深度差一

[lib/llm-prompt-assembler.ts:561-575](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L561-L575) · [lib/llm-prompt-assembler.ts:1221-1225](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1221-L1225) · [lib/llm-prompt-assembler.ts:1612](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1612) · [lib/llm-prompt-assembler.ts:1770-1774](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1770-L1774)

- **重現**　私聊僅一則，提示詞正則限定歷史、位置 1，最大深度由 1 改 0。
- **現在**　深度 1 能替換，0 不處理。
- **應有**　依 RegexContext 最新為 0 的規則，應處理最後一則。

### [P44](../../../tests/logic-1228/01-private-prompt.test.ts#L65)　中　卡片指定的歷史摘要和記憶時間線內容不同

[lib/llm-prompt-assembler.ts:1355-1361](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1355-L1361) · [lib/short-term-assembler.ts:149-155](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts#L149-L155) · [lib/short-term-assembler.ts:520-535](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts#L520-L535)

- **重現**　送一張正文為空的 app_card，分別設定顯示內容和角色歷史摘要。
- **現在**　私聊提示詞使用指定摘要，時間線直接取完整顯示內容。
- **應有**　同一則卡片需要用同一份給角色看的歷史文字。

### [P45](../../../tests/logic-1228/01-private-prompt.test.ts#L73)　中　線下接續時提早停止讀取漏掉未整理的私聊

[lib/chat-engine.ts:2637-2643](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2637-L2643) · [lib/short-term-assembler.ts:537-559](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts#L537-L559) · [lib/short-term-assembler.ts:1556-1559](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/short-term-assembler.ts#L1556-L1559)

- **重現**　原文銜接留 1 則，在整理界線前補進一則，再寫 10 則新訊息，預算足夠，依線下參數帶入私聊。
- **現在**　預設倒著讀的結果缺少補入那句，停用提前終止後同筆可見。
- **應有**　完整讀與提早停止應相同，不能略過尚未整理的補入訊息。

### [P46](../../../tests/logic-1228/01-private-entry.test.ts#L153)　高　負數被改成正數交給轉帳

[components/chat/rich-input-modals.tsx:112-118](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx#L112-L118) · [components/chat/rich-input-modals.tsx:148-151](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx#L148-L151) · [lib/chat-money.ts:22-31](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-money.ts#L22-L31)

- **重現**　在私聊轉帳貼入 -5 或 －５，若確認可點就按一次。
- **現在**　兩次送出回呼都收到 5。
- **應有**　負值應提示並阻止送出。測到回呼，未執行扣款。

### [P47](../../../tests/logic-1228/01-private-entry.test.ts#L156)　高　轉帳自動串起錯誤格式的數字

[components/chat/rich-input-modals.tsx:148-151](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx#L148-L151) · [components/chat/rich-input-modals.tsx:189-192](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx#L189-L192) · [lib/number-draft.ts:22-25](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/number-draft.ts#L22-L25)

- **重現**　分別輸入 1,5、1e3、12🍵34，按可用的確認鍵。
- **現在**　交給送出函式的金額為 15、13、1234。
- **應有**　只接受有效分隔，無法辨識時提示。空白、0、三位小數與全形 １，２３４．５０ 對照均通過。

### [P48](../../../tests/logic-1228/01-private-entry.test.ts#L159)　高　照片晚讀完會換掉最後選的那張

[components/chat/rich-input-modals.tsx:24-32](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx#L24-L32) · [components/chat/rich-input-modals.tsx:78-81](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx#L78-L81)

- **重現**　選 A 再選 B，控制 FileReader 讓 B 先完成，確認預覽 B，再讓 A 完成，按傳送。
- **現在**　最後送出回呼拿到 A。
- **應有**　最後一次選擇 B 優先，舊讀取不得更改預覽或送出內容。

### [P49](../../../tests/logic-1228/01-private-entry.test.ts#L174)　中　組字確認鍵會提前分享位置

[components/chat/rich-input-modals.tsx:231-237](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/rich-input-modals.tsx#L231-L237)

- **重現**　地名打到台北ㄓ，送出組字中的 Enter 事件，isComposing 為真且 keyCode 為 229。
- **現在**　位置傳送回呼已帶出未完成的地名。
- **應有**　選候選字不觸發傳送。測至元件事件層。

### [P50](../../../tests/logic-1228/01-private-prompt.test.ts#L90)　中　其他角色巨集漏掉同名不同編號的人

[lib/macro-engine.ts:245-255](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/macro-engine.ts#L245-L255)

- **重現**　儲存自己、同名的另一人和第三人，用目前角色展開 {{realCharacterList}}。
- **現在**　只列第三人。
- **應有**　只排除自己，同名的另一個編號仍要計入。測的是共用巨集，使用者預設需有用到才有影響。

### [P51](../../../tests/logic-1228/01-private-prompt.test.ts#L99)　低　關掉時間感知仍留下角色時區

[lib/macro-engine.ts:35-36](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/macro-engine.ts#L35-L36) · [lib/macro-engine.ts:172-177](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/macro-engine.ts#L172-L177) · [lib/llm-prompt-assembler.ts:340-346](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L340-L346)

- **重現**　裝置台北、角色紐約，預設同時寫角色時間和時區巨集，把時間感知關掉。
- **現在**　角色時間清空，時區仍保留。
- **應有**　依角色時間巨集關閉時一律清空的說明，兩處應一致。

### [P52](../../../tests/logic-1228/01-private-engine.test.ts#L29)　中　未讀收回的圖佔用唯一圖片名額

[lib/chat-engine.ts:385-399](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L385-L399) · [lib/chat-engine.ts:2661-2669](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2661-L2669) · [lib/llm-prompt-assembler.ts:574-579](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L574-L579)

- **重現**　先傳圖 A、B，未讀就收回 B，再按上限 1 組影像歷史。
- **現在**　A 的圖片資料被清掉，唯一名額給了不顯示的 B。
- **應有**　先排除不可見圖，保留 A。無收回時上限 0、1、2 均符合。

### [P53](../../../tests/logic-1228/01-private-engine.test.ts#L37)　中　主動取消被翻成 500 秒超時

[lib/chat-engine.ts:1114-1122](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1114-L1122) · [lib/chat-engine.ts:1198-1204](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1198-L1204)

- **重現**　一般請求進入替代的 fetch 後立即觸發外部取消，讓讀取拋出 AbortError。
- **現在**　得到 ChatEngineError，原始錯誤文字為 AI 回覆超時（500秒）。
- **應有**　與串流分支一致傳遞主動取消，避免上層誤判成網路失敗。

### [P54](../../../tests/logic-1228/01-private-engine.test.ts#L42)　中　原生工具串流漏套輸出正則

[lib/chat-engine.ts:1301-1307](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1301-L1307) · [lib/chat-engine.ts:1432-1468](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1432-L1468) · [lib/chat-engine.ts:1570-1582](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1570-L1582) · [lib/chat-engine.ts:3145-3170](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3145-L3170)

- **重現**　輸出規則把「草稿」換成「晚安」，啟用原生工具，回傳相同內容，分別用整份與串流函式。
- **現在**　整份是晚安，串流仍是草稿。
- **應有**　同一套規則對兩個最終文字結果都生效。測至引擎回傳值。

### [P55](../../../tests/logic-1228/01-private-engine.test.ts#L155)　中　分段文字串流顯示物件字樣

[lib/llm-provider-adapter.ts:896-925](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L896-L925)

- **重現**　相容服務的 delta.content 是兩個文字物件，內容為早和安。
- **現在**　結果為 [object Object],[object Object]。
- **應有**　對提供分段陣列的中轉格式讀出早安，或明確拒絕無法處理的格式。

### [P56](../../../tests/logic-1228/01-private-engine.test.ts#L58)　高　上游回報錯誤後仍被視為正常收尾

[lib/chat-engine.ts:849-871](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L849-L871) · [lib/chat-engine.ts:906-923](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L906-L923) · [lib/llm-stream-collect.ts:173-180](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-stream-collect.ts#L173-L180)

- **重現**　串流先有文字，再有 error 事件，最後 DONE，允許保留前半段。
- **現在**　整份讀取會報中斷，逐字讀取卻回傳前半段且沒有 interrupted。
- **應有**　明確的失敗事件應標示未完成並保留已收文字，不自動重送。

### [P57](../../../tests/logic-1228/01-private-engine.test.ts#L66)　中　兩次分段傳來的動作只留最後一個

[lib/llm-provider-adapter.ts:970-984](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L970-L984) · [lib/chat-engine.ts:1238-1247](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1238-L1247) · [lib/chat-engine.ts:1353-1368](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1353-L1368)

- **重現**　模擬 Gemini 兩個事件各含一個不同的完整動作。
- **現在**　每個事件都從編號 0 開始，最後只回傳第二個。
- **應有**　依序保留兩個獨立動作。只讀取解析結果，沒有執行動作。

### [P58](../../../tests/logic-1228/01-private-engine.test.ts#L72)　高　Gemini 相容格式的內部片段混進正文

[lib/llm-provider-adapter.ts:868-882](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L868-L882) · [lib/llm-provider-adapter.ts:980-985](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L980-L985) · [lib/api-helpers.ts:412-427](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L412-L427)

- **重現**　第一段只標 type=thinking，第二段是一般文字晚安。對照三個解析入口。
- **現在**　串流與共用擷取只給晚安，主聊天整份解析卻帶前一段。
- **應有**　支援的內部標記應在各入口一致排除。使用合成字串。

### [P59](../../../tests/logic-1228/01-private-engine.test.ts#L78)　高　相容模型的分段回覆把內部片段接進對話

[lib/llm-provider-adapter.ts:360-368](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L360-L368) · [lib/llm-provider-adapter.ts:802-811](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L802-L811) · [lib/api-helpers.ts:430-447](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L430-L447)

- **重現**　message.content 陣列先放 type=reasoning 的合成字串，再放 type=text 的晚安。
- **現在**　私聊正文包含兩段，另一個共用讀取函式只回晚安。
- **應有**　一般聊天只應輸出可見段落。

### [P60](../../../tests/logic-1228/01-private-engine.test.ts#L83)　低　同一份 Gemini 用量在共用日誌擷取時消失

[lib/api-helpers.ts:268-278](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L268-L278) · [lib/llm-provider-adapter.ts:883-892](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L883-L892)

- **重現**　輸入頂層 usageMetadata，輸入 7、輸出 3、總數 10。
- **現在**　模型轉接器讀到 10，共用 extractUsage 卻沒有數字。
- **應有**　同一份回應應記相同數字。未驗帳單。

### [P61](../../../tests/logic-1228/01-private-engine.test.ts#L88)　中　收回最後一句使上一句有效問題被當續寫

[lib/chat-engine.ts:544-555](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L544-L555) · [lib/chat-engine.ts:590-611](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L590-L611)

- **重現**　開啟空生成防護，先傳「明天幾點？」再傳一句，未讀收回第二句後請求回覆。
- **現在**　仍有未回答的新問題，卻附上使用者沒有輸入新訊息的限制。
- **應有**　判斷仍未答覆的可見訊息，避免錯加續寫規則。

### [P62](../../../tests/logic-1228/01-private-engine.test.ts#L105)　中　跨輪追問得到負秒數

[lib/chat-engine.ts:3909-3925](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3909-L3925) · [lib/follow-up-service.ts:553-576](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L553-L576)

- **重現**　相隔各一分鐘依次存使用者、追問、使用者、追問，產生下一次追問預覽。
- **現在**　舊追問用最新那句話回推，出現距上次回覆已過約 -60 秒。
- **應有**　按當輪之前最後一則有效使用者訊息計算，應為 60 秒。已跑預覽，背景程式也有相同算法。

### [P63](../../../tests/logic-1228/01-private-engine.test.ts#L113)　中　再次回話後第一輪追問沒有自己的間隔標記

[lib/chat-engine.ts:3971-4003](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3971-L4003) · [lib/follow-up-service.ts:558-577](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L558-L577)

- **重現**　兩輪使用者回話，兩次第一次追問的 followUpIndex 都是 1，檢查請求預覽。
- **現在**　兩筆過去的追問加本次只得到 2 個時間提示。
- **應有**　使用者重新開口後重新計輪，兩筆追問與本次各一個。

### [P64](../../../tests/logic-1228/01-private-engine.test.ts#L121)　中　空正文被當作內容又花一次摘要請求

[lib/chat-offline-storage.ts:242-255](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L242-L255) · [lib/chat-engine.ts:3003-3023](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3003-L3023)

- **重現**　開啟線下摘要補提，模擬只回空的 content 起訖標籤，計算請求數。
- **現在**　空標籤成為正文，發了兩次請求。
- **應有**　沒有可用正文就提示失敗，保留原輸入，避免多一次無意義的請求。

### [P65](../../../tests/logic-1228/01-private-engine.test.ts#L127)　中　共用 Anthropic 請求只保留第一段系統文字

[lib/api-helpers.ts:142-152](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L142-L152) · [lib/llm-provider-adapter.ts:218-232](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-provider-adapter.ts#L218-L232)

- **重現**　經共用 simpleLLMCall 依序放角色規則、另一段世界觀兩個系統段落，再放使用者訊息，攔下請求。
- **現在**　請求只剩第一段規則。
- **應有**　保留兩段。這是共用簡易入口，完整私聊組裝器另有合併邏輯，不推論所有世界書都漏掉。

### [P66](../../../tests/logic-1228/01-private-engine.test.ts#L134)　高　串流明確報錯後仍交回可執行的動作

[lib/chat-engine.ts:1336-1356](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1336-L1356) · [lib/chat-engine.ts:1438-1442](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1438-L1442) · [lib/chat-engine.ts:3187-3208](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3187-L3208)

- **重現**　模擬原生工具串流先交回文字和一個動作，再發送錯誤與 DONE。
- **現在**　回傳內容仍含該動作，未進中斷時丟棄的分支。
- **應有**　按中斷規則只保留文字，不交付動作。僅檢查返回陣列。

### [P67](../../../tests/logic-1228/01-private-background.test.ts#L19)　中　只含數字的語音條被當成角色狀態

[lib/state-value-parser.ts:10-33](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/state-value-parser.ts#L10-L33) · [lib/rich-message-parser.ts:259-268](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L259-L268) · [lib/rich-message-parser.ts:694-695](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L694-L695)

- **重現**　分別解析 [語音條:你好] 和 [語音條:123]。
- **現在**　第一個有語音，第二個在狀態擷取時被吃掉。
- **應有**　數字語音也要保留為語音條，不要改變角色狀態。

### [P68](../../../tests/logic-1228/01-private-background.test.ts#L23)　中　背景改備註有成功台詞但實際沒改

[lib/follow-up-service.ts:1161-1169](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L1161-L1169) · [lib/rich-message-parser.ts:698-712](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L698-L712) · [components/chat/chat-room.tsx:3206-3227](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3206-L3227)

- **重現**　背景回覆只有 [給使用者備註:小月]，等存檔後讀會話。
- **現在**　訊息說備註已是小月，會話欄位仍未設定。
- **應有**　依前景相同規則更新，未寫入就不要顯示成功。

### [P69](../../../tests/logic-1228/01-private-background.test.ts#L31)　中　靜默追問只給數字時狀態沒有存回

[lib/follow-up-service.ts:1240-1258](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L1240-L1258) · [lib/chat-storage.ts:2900-2921](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2900-L2921)

- **重現**　背景追問只回 [焦慮值:0]，再讀角色最新狀態。
- **現在**　這輪可解析到 0，但下一次讀取為空。
- **應有**　不需要可見氣泡，仍應保留下次用的狀態。

### [P70](../../../tests/logic-1228/01-private-background.test.ts#L38)　高　會話刪除後背景結果仍寫入孤立訊息

[lib/follow-up-service.ts:1161-1169](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L1161-L1169) · [lib/follow-up-service.ts:1330-1356](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L1330-L1356)

- **重現**　用空會話清單模擬等待期間已刪除，再把原會話的回覆交給背景存檔。
- **現在**　會話清單是空的，舊編號卻有一則新訊息。
- **應有**　存檔前核對會話仍存在，已刪除就丟棄。未模擬所有上層取消流程。

### [P71](../../../tests/logic-1228/01-private-background.test.ts#L55)　高　等回覆時收回新轉帳會改收舊的

[lib/follow-up-service.ts:1019-1028](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L1019-L1028) · [lib/follow-up-service.ts:1081-1089](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L1081-L1089) · [lib/chat-money.ts:79-86](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-money.ts#L79-L86)

- **重現**　同房有 300 和 1 兩筆待收款，保留生成時的快照，收回 1，再處理背景 [接受轉帳]。
- **現在**　300 的狀態變成 received。
- **應有**　先在快照固定原目標再核對現況，原目標失效時不應換成另一筆。僅測本機訊息狀態。

### [P72](../../../tests/logic-1228/01-private-background.test.ts#L64)　高　隱藏內心裡的邀請被取出成見面卡

[lib/rich-message-parser.ts:586-593](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L586-L593) · [lib/rich-message-parser.ts:694-713](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L694-L713) · [lib/rich-message-parser.ts:733-747](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L733-L747)

- **重現**　正文只有晚安，僅在內心段落中提到一個完整的邀請見面標記。
- **現在**　正文外又產生待同意的見面邀請。
- **應有**　只對可見回覆辨識邀請，避免把角色沒說出口的念頭真的發出。

### [P73](../../../tests/logic-1228/01-private-background.test.ts#L69)　中　引用回覆漏出 HTML 佔位符

[lib/rich-message-parser.ts:225-231](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L225-L231) · [lib/rich-message-parser.ts:662-670](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L662-L670) · [lib/rich-message-parser.ts:754-762](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L754-L762)

- **重現**　將完整 HTML 程式碼區塊緊接在引用標記後。
- **現在**　單獨解析可還原，加引用後正文只剩 HTML_BLOCK_0 和控制字元。
- **應有**　引用也應還原原始區塊。

### [P74](../../../tests/logic-1228/01-private-background.test.ts#L74)　中　生成的無效小額轉帳直接成為待領卡

[lib/rich-message-parser.ts:96-108](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L96-L108) · [lib/follow-up-service.ts:1330-1352](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L1330-L1352) · [lib/chat-money.ts:22-31](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-money.ts#L22-L31)

- **重現**　把金額為 0 與 0.001 的轉帳標記交給背景存檔。
- **現在**　兩筆都變成待領轉帳。
- **應有**　套用與手動轉帳相同的最小金額和小數位規則。

### [P75](../../../tests/logic-1228/01-private-background.test.ts#L79)　中　生成的超長轉帳成為無限大

[lib/rich-message-parser.ts:96-108](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L96-L108)

- **重現**　在轉帳標記金額給 400 個 9。
- **現在**　解析產生金額 Infinity 的待收卡片。
- **應有**　拒絕非有限或超出可安全表示範圍的金額。

### [P76](../../../tests/logic-1228/01-private-background.test.ts#L83)　中　狀態值前後空白使焦慮沒有歸零

[lib/state-value-parser.ts:20-40](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/state-value-parser.ts#L20-L40) · [lib/rich-message-parser.ts:694-696](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L694-L696)

- **重現**　歷史焦慮為 99，這次輸出「晚安[焦慮值： 0 ]」。
- **現在**　回傳仍是 99。
- **應有**　欄位周圍空白應正規化，明確指定的 0 應覆蓋舊值。

### [P77](../../../tests/logic-1228/01-private-background.test.ts#L99)　低　生成底稿換輪後仍標為斷線

[lib/generation-journal.ts:110-122](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-journal.ts#L110-L122) · [lib/generation-recovery.ts:83-92](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-recovery.ts#L83-L92)

- **重現**　同一底稿標記中斷、重設、寫入第二輪完整回覆，再讀本機暫存。
- **現在**　partial 仍為真。
- **應有**　重設新一輪時清除上一輪狀態。測至底稿 API，未確定一般畫面是否會連續走此順序。

### [P78](../../../tests/logic-1228/01-private-background.test.ts#L108)　中　恢復把別輪同一句話當成已存內容

[lib/generation-recovery.ts:41-64](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-recovery.ts#L41-L64) · [lib/generation-recovery.ts:87-106](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-recovery.ts#L87-L106)

- **重現**　上輪完整收到「收到」但未存，之後已有新問題和另一批「收到」，執行恢復。
- **現在**　只剩一筆「收到」。
- **應有**　不能只憑下限時間和同一句文字就跨回合去重。

### [P79](../../../tests/logic-1228/01-private-background.test.ts#L117)　高　線下只收到起始標籤，重開拿不回輸入

[lib/generation-recovery.ts:123-138](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-recovery.ts#L123-L138) · [lib/chat-engine.ts:2913-2917](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2913-L2917) · [lib/chat-offline-storage.ts:242-255](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-offline-storage.ts#L242-L255)

- **重現**　底稿含使用者未存的話，回覆只收到 content 起始標籤，模擬重開。
- **現在**　恢復輸入取到空字串。
- **應有**　沒有正文時要把她的話交還輸入框，不能將空標籤當作收到回覆。

### [P80](../../../tests/logic-1228/01-private-background.test.ts#L123)　中　取消背景生成沒有發送結束事件

[lib/follow-up-service.ts:273-311](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/follow-up-service.ts#L273-L311) · [components/chat/chat-room.tsx:1793-1829](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1793-L1829)

- **重現**　啟動背景回覆，模擬請求進行中取消，監聽同房開始和結束事件。
- **現在**　函式明確回覆已取消，只發出開始事件。
- **應有**　取消也應通知訂閱者結束，讓輸入中狀態與排隊請求收尾。畫面是否另有解除途徑列在懷疑。

### [P81](../../../tests/logic-1228/01-private-room.test.ts#L88)　中　組字還沒結束，星號鍵把半個字送出

[components/chat/chat-room.tsx:867-878](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L867-L878) · [components/chat/chat-room.tsx:979-983](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L979-L983) · [components/chat/chat-room.tsx:1057-1073](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1057-L1073)

- **重現**　在 compositionstart 與 compositionend 中間，讓輸入為「台ㄅ」，按傳送並請對方回覆。
- **現在**　按鍵交出「台ㄅ」並清空，普通傳送鍵對照會擋下來。
- **應有**　兩鍵都應等組字完成。測試指定事件順序，實機鍵盤是否先結束組字有差別。

### [P82](../../../tests/logic-1228/01-private-room.test.ts#L89)　中　線下送出鍵漏擋組字

[components/chat/chat-room.tsx:1216-1228](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1216-L1228) · [components/chat/chat-room.tsx:1236-1260](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1236-L1260) · [components/chat/chat-room.tsx:1306-1312](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1306-L1312)

- **重現**　線下輸入「台ㄅ」，在組字完成前觸發傳送按鍵。
- **現在**　交出未完成文字，輸入框清空。
- **應有**　按鍵與線下 Enter 都要擋下組字中的送出。

### [P83](../../../tests/logic-1228/01-private-room.test.ts#L101)　高　有新稿時消耗了待恢復的舊稿，還說放回去了

[components/chat/chat-room.tsx:1208-1211](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1208-L1211) · [components/chat/chat-room.tsx:1902-1911](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1902-L1911) · [lib/generation-journal.ts:188-196](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generation-journal.ts#L188-L196)

- **重現**　模擬線下中斷已有「上一段」待恢復，進入時輸入框已有「新草稿」。
- **現在**　新稿還在，取回舊稿回傳空，提示卻稱已還原。
- **應有**　保留兩份內容，讓她選擇，成功填入才報還原。

### [P84](../../../tests/logic-1228/01-private-room.test.ts#L102)　中　翻譯慢一拍，甲的譯文跑到乙

[components/chat/chat-room.tsx:1607-1630](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1607-L1630) · [components/chat/chat-room.tsx:7462-7471](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L7462-L7471)

- **重現**　翻譯第一則，切到另一則讓彈窗重設，再讓第一個請求完成。
- **現在**　新彈窗的譯文狀態變成甲。
- **應有**　換內容應取消舊請求或忽略過期結果。

### [P85](../../../tests/logic-1228/01-private-room.test.ts#L123)　中　先選的桌布較晚讀到，蓋過新桌布

[components/chat/chat-room.tsx:1551-1572](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1551-L1572)

- **重現**　讓舊資產讀取等待，換成 B，才返回舊圖。
- **現在**　最後顯示舊圖。
- **應有**　以最後選定的 B 為準。

### [P86](../../../tests/logic-1228/01-private-room.test.ts#L124)　低　換到找不到的桌布仍顯示前一張

[components/chat/chat-room.tsx:1551-1572](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L1551-L1572) · [lib/chat-asset-storage.ts:12-14](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-asset-storage.ts#L12-L14)

- **重現**　已顯示 A，再換成讀取回傳 null 的資產。
- **現在**　載入狀態結束但解析後的圖仍是 A。
- **應有**　清掉過期圖，回到預設或提示檔案遺失。

### [P87](../../../tests/logic-1228/01-private-room.test.ts#L134)　中　往上看舊訊息時收到回覆，捲動位置被重設

[components/chat/chat-room.tsx:2325-2371](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2325-L2371) · [components/chat/scroll-hold.ts:7-15](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scroll-hold.ts#L7-L15)

- **重現**　非初次顯示，捲離底部至 200，訊息從兩筆增至三筆。
- **現在**　離底判定為真，更新事件仍把 scrollTop 指向 scrollHeight。
- **應有**　閱讀舊訊息時保留位置，停在底部才跟隨新回覆。

### [P88](../../../tests/logic-1228/01-private-room.test.ts#L144)　高　前景收款選到模型尚未看過的轉帳

[components/chat/chat-room.tsx:2464-2474](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2464-L2474) · [components/chat/chat-room.tsx:2530-2549](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2530-L2549) · [components/chat/chat-room.tsx:3262-3270](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3262-L3270)

- **重現**　生成時只有 1 元，另一寫入者新增 300 元，再讓回覆處理接受轉帳。
- **現在**　300 元那筆變成 received。
- **應有**　限制在送出請求當下可見、至今仍有效的原目標。測的是本機狀態，未驗真實付款。

### [P89](../../../tests/logic-1228/01-private-room.test.ts#L153)　高　收回語音後展開的逐字稿仍在

[components/chat/chat-room.tsx:5128-5134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L5128-L5134) · [components/chat/chat-room.tsx:6777-6795](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L6777-L6795) · [components/chat/chat-room.tsx:6955-6967](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L6955-L6967)

- **重現**　發語音，轉文字，維持展開，再收回。
- **現在**　訊息已標收回，文字元件依舊拿到原語音文字。
- **應有**　收回要同時隱藏附屬文字。

### [P90](../../../tests/logic-1228/01-private-room.test.ts#L179)　高　通話紀錄展開又能讀到已收回內容

[components/chat/chat-room.tsx:5880-5922](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L5880-L5922) · [components/chat/chat-room.tsx:6519-6569](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L6519-L6569)

- **重現**　在通話開始和結束間放入一則使用者訊息，收回，再展開紀錄。
- **現在**　展開後的文字元件拿到原句。
- **應有**　與一般訊息列同樣只顯示收回提示。只驗本機畫面。

### [P91](../../../tests/logic-1228/01-private-room.test.ts#L185)　高　多選通話前後兩則會把整段通話列為刪除目標

[components/chat/chat-room.tsx:5984-6020](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L5984-L6020) · [components/chat/chat-room.tsx:6078-6091](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L6078-L6091) · [components/chat/chat-room.tsx:7157-7163](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L7157-L7163)

- **重現**　兩則普通訊息中間有一段含三筆紀錄、可展開的通話。只選前後兩則。
- **現在**　刪除清單有五筆，確認框將多出的統稱為看不到的紀錄。
- **應有**　通話不能視為隱藏工具紀錄，應保留或明示並單獨確認。

### [P92](../../../tests/logic-1228/01-private-room.test.ts#L189)　低　姓名有重疊，通話通知改掉角色名

[components/chat/chat-room.tsx:3645-3652](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3645-L3652) · [lib/call-notice.ts:7-14](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/call-notice.ts#L7-L14)

- **重現**　使用者「安」向「小安」打語音電話。
- **現在**　顯示「你向小你發起了語音通話」。
- **應有**　角色名仍應是小安，僅替換使用者欄位。

### [P93](../../../tests/logic-1228/01-private-room.test.ts#L203)　中　同一張邀請連按同意，會要求建立兩次分線

[components/chat/message-bubble.tsx:228-236](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L228-L236) · [components/chat/chat-room.tsx:4589-4591](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4589-L4591) · [components/chat/chat-room.tsx:4604-4648](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4604-L4648)

- **重現**　讓劇情資料非同步載入，未回來前按兩次同意。
- **現在**　建立函式收到兩個分線請求。
- **應有**　第一下進行中時鎖住同一邀請，完成只啟動一次。測到建立呼叫，未寫真實劇情。

### [P94](../../../tests/logic-1228/01-private-room.test.ts#L208)　中　忙碌時拒絕見面，沒有送達卻已鎖掉按鈕

[components/chat/chat-room.tsx:4512-4520](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4512-L4520) · [components/chat/chat-room.tsx:4589-4602](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4589-L4602) · [components/chat/message-bubble.tsx:228-238](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L228-L238)

- **重現**　生成其他回覆時按不同意。
- **現在**　提示請先等待，沒有拒絕訊息，但狀態已成 declined。
- **應有**　送出失敗時保留可選狀態，或確保排隊送達。

### [P95](../../../tests/logic-1228/01-private-room.test.ts#L212)　中　外掛取消傳送，整段草稿清空

[components/chat/chat-room.tsx:873-879](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L873-L879) · [components/chat/chat-room.tsx:4571-4587](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4571-L4587) · [lib/chat-plugin-types.ts:80-86](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-types.ts#L80-L86)

- **重現**　登記 beforeSend 回傳 cancelled，輸入後按送出。
- **現在**　無新訊息且輸入框變空。
- **應有**　未送成時應可找回原文，不覆蓋新稿。

### [P96](../../../tests/logic-1228/01-private-room.test.ts#L219)　中　外掛回傳順序改變聊天先後

[components/chat/chat-room.tsx:4532-4567](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4532-L4567) · [components/chat/chat-room.tsx:4571-4587](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4571-L4587) · [lib/chat-plugin-hooks.ts:101-123](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-hooks.ts#L101-L123)

- **重現**　先送甲再送乙，讓 beforeSend 只延遲甲。
- **現在**　歷史依序為乙、甲。
- **應有**　依操作順序存入，避免改變後續角色接到的語境。

### [P97](../../../tests/logic-1228/01-private-room.test.ts#L227)　低　引用在表情中間截斷

[components/chat/chat-room.tsx:4527-4532](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4527-L4532)

- **重現**　引用 49 個 a 後接一個 😀 的訊息。
- **現在**　儲存的預覽結尾只有一半代理對，isWellFormed 回傳 false。
- **應有**　以完整字元截斷。

### [P98](../../../tests/logic-1228/01-private-room.test.ts#L233)　高　雲端刪除進行中，新到的訊息也被本機刪掉

[components/chat/chat-room.tsx:5529-5542](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L5529-L5542) · [components/chat/chat-room.tsx:5609-5622](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L5609-L5622) · [lib/chat-storage.ts:2107-2120](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2107-L2120)

- **重現**　只有一筆，選刪除以下，讓雲端回呼延遲，期間新增第二筆，再放行。
- **現在**　送往雲端的清單只有第一筆，本機兩筆都消失。
- **應有**　以已確認的 ID 集合刪除，新增資料不受影響。

### [P99](../../../tests/logic-1228/01-private-room.test.ts#L256)　中　前景只更新狀態值的回覆沒有留下紀錄

[components/chat/chat-room.tsx:3197-3201](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3197-L3201) · [components/chat/chat-room.tsx:3296-3316](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3296-L3316)

- **重現**　前景只回「[焦慮值:0]」。
- **現在**　解析到 0，重新讀角色快照卻是空陣列。
- **應有**　即使不顯示氣泡，仍要保存本輪狀態。與 P69 為兩條路徑。

### [P100](../../../tests/logic-1228/01-private-room.test.ts#L262)　中　兩段語音口語重寫都沒帶入各自要講的句子

[components/chat/chat-room.tsx:3137-3157](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3137-L3157) · [components/chat/chat-room.tsx:3328-3339](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3328-L3339) · [components/chat/chat-room.tsx:3428-3451](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3428-L3451)

- **重現**　同輪回早上買花、晚上看海兩條語音，在生成函式邊界記錄參數。
- **現在**　呼叫兩次，兩份歷史與標籤都不含各自原句。
- **應有**　如要保留原意，重寫應帶入各句內容或保留原文，避免重新回答同一題。未呼叫遠端，未推定兩段最後一定重複。

### [P101](../../../tests/logic-1228/01-private-room.test.ts#L268)　中　沒有可退轉帳也把這輪當成已拒收

[components/chat/chat-room.tsx:2471-2475](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2471-L2475) · [components/chat/chat-room.tsx:3262-3270](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3262-L3270) · [components/chat/chat-room.tsx:4397-4402](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4397-L4402) · [components/chat/chat-room.tsx:4448-4451](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4448-L4451)

- **重現**　沒有待收款項，解析「[拒收轉帳]」。
- **現在**　無任何處理紀錄，hasDecline 卻為真，符合補回覆條件。
- **應有**　實際變更狀態才排後續回合。未驗計費。

### [P102](../../../tests/logic-1228/01-private-room.test.ts#L273)　中　生成中貼圖送不出去，原本輸入卻消失

[components/chat/chat-room.tsx:956-966](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L956-L966) · [components/chat/chat-room.tsx:3903-3921](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3903-L3921) · [components/chat/chat-room.tsx:7151](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L7151)

- **重現**　生成期間輸入晚安，觸發貼圖聯想選取。
- **現在**　傳送遭擋，訊息數為零，輸入框清空。
- **應有**　確認送成後才清草稿。

### [P103](../../../tests/logic-1228/01-private-bubble.test.ts#L91)　高　舊代付按鈕重複扣款

[components/chat/message-bubble.tsx:1840-1849](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1840-L1849) · [components/chat/message-bubble.tsx:1872-1903](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1872-L1903) · [lib/wallet-storage.ts:438-466](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/wallet-storage.ts#L438-L466)

- **重現**　在測試錢包放 100 元，代付 25 元，同一待付訊息分別建立兩個尚未刷新的詳情，各按一次代付。
- **現在**　餘額 50、交易兩筆、成功回呼兩次。
- **應有**　依原訊息或請求 ID 核對最新狀態，餘額 75，只扣一次。這裡模擬兩份舊畫面，沒有對外支付。

### [P104](../../../tests/logic-1228/01-private-bubble.test.ts#L96)　高　代付訊息已刪除，舊明細還能扣款

[components/chat/message-bubble.tsx:1872-1903](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1872-L1903) · [lib/chat-storage.ts:2435-2448](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2435-L2448)

- **重現**　打開 25 元代付明細，在儲存層刪除訊息，再按舊明細的代付。
- **現在**　餘額從 100 降至 75，成功回呼一次，已無原訊息。
- **應有**　找不到原單應取消操作且不扣款。

### [P105](../../../tests/logic-1228/01-private-bubble.test.ts#L101)　高　已扣款的代付又被標成拒絕

[components/chat/message-bubble.tsx:1895-1914](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1895-L1914)

- **重現**　用同一待付訊息開兩份舊明細，一份付款，另一份按拒絕。
- **現在**　扣了一次 25 元，狀態變 declined，成功處理回呼兩次。
- **應有**　應保留 paid，第二次不可改寫。

### [P106](../../../tests/logic-1228/01-private-bubble.test.ts#L106)　高　代付顯示金額比實扣少一分

[lib/rich-message-parser.ts:112-125](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rich-message-parser.ts#L112-L125) · [components/chat/message-bubble.tsx:1872-1881](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1872-L1881) · [components/chat/message-bubble.tsx:1943-1956](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1943-L1956)

- **重現**　讓回覆帶 2.675 元代付請求，檢視明細並付款。
- **現在**　顯示 2.67，實際記帳為 -2.68。
- **應有**　先拒絕超過兩位小數，或統一以同一個分值顯示和結帳。

### [P107](../../../tests/logic-1228/01-private-bubble.test.ts#L113)　低　卡面已取消，詳情沒說原因

[components/chat/message-bubble.tsx:938-946](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L938-L946) · [components/chat/message-bubble.tsx:1934-1940](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1934-L1940) · [components/chat/message-bubble.tsx:2001-2009](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2001-L2009)

- **重現**　把代付狀態更新為 canceled，重開角色發出的卡。
- **現在**　卡面顯示已取消，詳情無按鈕也無狀態。
- **應有**　詳情顯示相同的取消結果。

### [P108](../../../tests/logic-1228/01-private-bubble.test.ts#L119)　中　小額轉帳零入帳卻已收款

[components/chat/message-bubble.tsx:1863-1870](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1863-L1870) · [components/chat/chat-room.tsx:3874-3885](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3874-L3885) · [components/chat/chat-room.tsx:7488-7497](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L7488-L7497) · [lib/chat-money.ts:78-85](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-money.ts#L78-L85)

- **重現**　生成 0.001 元轉帳並按收款，比對交易、訊息及餘額。
- **現在**　狀態 received，餘額不變且無入帳交易。
- **應有**　無效金額應直接拒絕，成功入帳才能標記已收。接續 P74。

### [P109](../../../tests/logic-1228/01-private-bubble.test.ts#L139)　高　收回後引用框仍可沿用原文

[lib/chat-storage.ts:2186-2198](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2186-L2198) · [lib/chat-storage.ts:2222-2233](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2222-L2233) · [components/chat/message-bubble.tsx:154-181](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L154-L181) · [components/chat/message-bubble.tsx:1790-1801](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1790-L1801)

- **重現**　引用一則文字，收回原訊息，用更新前後的資料呼叫元件實際比較器並按其結果渲染。
- **現在**　儲存已改「已撤回的訊息」，比較器判定可跳過更新，畫面沿用原句。
- **應有**　預覽變化必須重畫。指元件未卸載且其他屬性不變時。

### [P110](../../../tests/logic-1228/01-private-bubble.test.ts#L140)　中　編輯原句後引用框保留舊版本

[lib/chat-storage.ts:2199-2209](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L2199-L2209) · [components/chat/message-bubble.tsx:154-181](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L154-L181) · [components/chat/message-bubble.tsx:1790-1801](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1790-L1801)

- **重現**　引用後修改原句，其他屬性不變，檢查比較結果與引用框。
- **現在**　儲存已更新，元件仍判定可以沿用舊畫面。
- **應有**　引用顯示也要同步修改。

### [P111](../../../tests/logic-1228/01-private-bubble.test.ts#L141)　低　名片顯示半個表情

[components/chat/message-bubble.tsx:1287-1294](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1287-L1294)

- **重現**　無頭像、姓名為「😀安」，渲染名片替代頭像。
- **現在**　只拿到代理對前半。
- **應有**　顯示完整首字 😀。

### [P112](../../../tests/logic-1228/01-private-bubble.test.ts#L145)　中　小數骰子資料使元件拋出例外

[components/chat/message-bubble.tsx:1665-1680](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1665-L1680)

- **重現**　直接載入 diceFace 為 1.5 的異常訊息。
- **現在**　解構未定義的旋轉值，拋出 TypeError。
- **應有**　遇到非整數應降級處理。測試僅確認壞資料進元件後的結果，未發現一般擲骰會產生小數。

### [P113](../../../tests/logic-1228/01-private-bubble.test.ts#L149)　低　未來紀錄當成剛發出的骰子

[components/chat/message-bubble.tsx:1674-1686](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1674-L1686)

- **重現**　載入建立時間為明天的骰子訊息。
- **現在**　帶有播放翻滾動畫的標記。
- **應有**　只有已發出且相隔不到六秒才播放。

### [P114](../../../tests/logic-1228/01-private-bubble.test.ts#L153)　中　卡片禁止開啟，內層按鈕看似仍可操作

[components/chat/message-bubble.tsx:994-1001](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L994-L1001) · [components/chat/message-bubble.tsx:1080-1094](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1080-L1094) · [components/chat/message-bubble.tsx:1200-1209](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1200-L1209)

- **重現**　設定 openDisabled 為真，放一個未另行禁用的開啟操作。
- **現在**　按鈕 disabled 為 false，但共用開啟函式立即返回。
- **應有**　子按鈕同步顯示停用或隱藏。

### [P115](../../../tests/logic-1228/01-private-bubble.test.ts#L167)　中　圖片換成找不到的本機引用仍顯示舊圖

[components/chat/message-bubble.tsx:1481-1496](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1481-L1496) · [components/chat/message-bubble.tsx:1570-1590](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1570-L1590)

- **重現**　同一個圖片氣泡先傳 A，再改成查無資料的媒體引用，等待完成。
- **現在**　仍出現來源為 A 的圖片。
- **應有**　清掉舊圖，顯示缺檔狀態。

### [P116](../../../tests/logic-1228/01-private-bubble.test.ts#L174)　中　已過期的檔案換成可讀的仍顯示過期

[components/chat/message-bubble.tsx:2113-2133](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2113-L2133) · [components/chat/message-bubble.tsx:2200-2206](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2200-L2206)

- **重現**　第一次讀回 null，保持元件掛載，換成可成功讀回的媒體引用。
- **現在**　讀回成功，仍顯示檔案已過期。
- **應有**　新檔成功後重設失效狀態。

### [P117](../../../tests/logic-1228/01-private-bubble.test.ts#L181)　中　讀取丟出錯誤後檔案一直顯示載入中

[components/chat/message-bubble.tsx:2125-2132](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2125-L2132) · [components/chat/message-bubble.tsx:2215-2223](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2215-L2223) · [lib/media-cache-storage.ts:129-133](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/media-cache-storage.ts#L129-L133)

- **重現**　在媒體引用讀取時模擬 Promise 拒絕，再重畫。
- **現在**　只寫入警告，畫面繼續顯示載入中。
- **應有**　轉成失敗或可重試狀態。

### [P118](../../../tests/logic-1228/01-private-bubble.test.ts#L186)　中　重開後漏掉圖片重新生成中標示

[lib/generated-image-retry.ts:70-83](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/generated-image-retry.ts#L70-L83) · [components/chat/message-bubble.tsx:2280-2302](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2280-L2302)

- **重現**　已經有圖，重試狀態存為 pending，重新掛載檔案氣泡。
- **現在**　即使仍待處理，也不顯示生成中。
- **應有**　依保存在訊息的進度顯示狀態。

### [P119](../../../tests/logic-1228/01-private-bubble.test.ts#L190)　中　換貼圖標籤仍顯示舊圖

[components/chat/message-bubble.tsx:1734-1769](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1734-L1769)

- **重現**　同一氣泡先顯示笑，然後變成哭，兩個標籤均對應可用的自訂圖。
- **現在**　哭的標籤配上笑的網址。
- **應有**　按新標籤和角色重新解析。

### [P120](../../../tests/logic-1228/01-private-bubble.test.ts#L201)　中　單組雙語後的另行原文被併進翻譯

[lib/bilingual-text.ts:51-65](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/bilingual-text.ts#L51-L65) · [lib/bilingual-text.ts:87-101](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/bilingual-text.ts#L87-L101) · [components/chat/message-bubble.tsx:699-738](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L699-L738)

- **重現**　輸入 Hi、半形直線、嗨，換行後另寫 Bye。
- **現在**　原文欄只剩 Hi，折疊中文時看不見 Bye。
- **應有**　與多組雙語時一致，未配對的行保留在原文。

### [P121](../../../tests/logic-1228/01-private-bubble.test.ts#L204)　中　語音文字改了，新氣泡拿到上一版合成結果

[components/chat/message-bubble.tsx:2446-2475](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2446-L2475) · [components/chat/message-bubble.tsx:2533-2540](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L2533-L2540)

- **重現**　合成「甲」期間卸載氣泡，修改同一筆為「乙」，再掛載點播，最後讓甲完成。
- **現在**　測試替身記錄到乙的畫面回呼拿到甲的音訊，卻標成由乙合成。
- **應有**　相同 ID 而文字不同時應分開，舊結果不能覆蓋新版。未呼叫實際語音服務。

### [P122](../../../tests/logic-1228/01-private-alive.test.ts#L41)　中　未讀已收回仍算進三則叫醒門檻

[lib/reply-hold.ts:123-136](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reply-hold.ts#L123-L136) · [lib/reply-hold.ts:174-183](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reply-hold.ts#L174-L183)

- **重現**　設睡眠 23 至 7 點。凌晨一點，過去三分鐘有一則已收回未讀、兩則正常訊息。
- **現在**　判定立即回覆，兩則正常訊息的對照有延後。
- **應有**　只算可見的兩則。

### [P123](../../../tests/logic-1228/01-private-alive.test.ts#L49)　中　未來的拍一拍現在就把角色叫醒

[lib/reply-hold.ts:174-183](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reply-hold.ts#L174-L183)

- **重現**　凌晨睡眠中，提供時鐘快十分鐘的拍一拍。
- **現在**　判定可以立刻回覆。
- **應有**　只有已發生且五分鐘內的拍一拍可叫醒。

### [P124](../../../tests/logic-1228/01-private-alive.test.ts#L52)　中　過了睡眠時間判定已回復，延後標記仍在

[lib/reply-hold.ts:184-195](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reply-hold.ts#L184-L195) · [components/chat/reply-hold-banner.tsx:44-55](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/reply-hold-banner.tsx#L44-L55)

- **重現**　凌晨建立延後，到 07:05 同一房又有新話，直接重算是否延後。
- **現在**　不再延後，但讀回仍有 07:00 的標記。
- **應有**　不再延後時清理標記。是否導致額外一輪未確認。

### [P125](../../../tests/logic-1228/01-private-alive.test.ts#L59)　中　改作息後可回覆，頁首卻還說在睡

[lib/reply-hold.ts:184-195](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reply-hold.ts#L184-L195) · [lib/char-presence.ts:59-66](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-presence.ts#L59-L66)

- **重現**　凌晨一點已延後，把入睡改為三點，再算同房回覆與狀態。
- **現在**　回覆已放行，狀態仍 sleep。
- **應有**　清掉已失效標記，頁首與同一刻的決策一致。

### [P126](../../../tests/logic-1228/01-private-alive.test.ts#L65)　中　時間往回調，角色以為被未來的訊息吵醒

[lib/reply-hold.ts:99-115](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/reply-hold.ts#L99-L115)

- **重現**　一點強制叫醒，改用零點讀叫醒提示。
- **現在**　仍將一點那則當成剛發生。
- **應有**　只取過去二十分鐘內的事件。

### [P127](../../../tests/logic-1228/01-private-alive.test.ts#L69)　中　未來半小時的使用者訊息當成剛傳

[lib/char-routine.ts:475-484](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-routine.ts#L475-L484)

- **重現**　提供時間為現在加三十分鐘的尾端訊息。
- **現在**　回傳 reply。
- **應有**　未來訊息不能觸發「剛傳」判定。

### [P128](../../../tests/logic-1228/01-private-alive.test.ts#L72)　低　不到十分鐘先顯示已睡十分鐘

[lib/char-presence.ts:95-102](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-presence.ts#L95-L102)

- **重現**　相差 599999 毫秒，呼叫睡眠顯示。
- **現在**　睡了約 10 分鐘。
- **應有**　按註解未滿十分鐘先不顯示。

### [P129](../../../tests/logic-1228/01-private-alive.test.ts#L75)　中　作息的午休沒有阻止主動訊息

[lib/char-presence.ts:72-84](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-presence.ts#L72-L84) · [lib/proactive-timing.ts:9-16](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/proactive-timing.ts#L9-L16)

- **重現**　在作息加入 12 到 13 點午休，同時讀中午狀態與主動訊息休息判斷。
- **現在**　狀態 rest，主動檢查卻回傳非休息。
- **應有**　午休可回覆，但主動訊息應等到休息結束。

### [P130](../../../tests/logic-1228/01-private-alive.test.ts#L82)　低　作息結束時間跟著查詢秒數漂移

[lib/char-routine.ts:259-265](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-routine.ts#L259-L265)

- **重現**　01:00:59.999 查原定 07:00 結束的睡眠。
- **現在**　得到 07:00:59.999。
- **應有**　應為 07:00:00，同一分鐘的查詢應得到相同結束時間。

### [P131](../../../tests/logic-1228/01-private-alive.test.ts#L88)　中　日光節約時間切換日，角色的結束時刻差一小時

[lib/char-routine.ts:224-235](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-routine.ts#L224-L235) · [lib/calendar-storage.ts:334-338](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/calendar-storage.ts#L334-L338)

- **重現**　裝置台北，在紐約 2024-03-10 01:30 查紐約當日 07:00 的絕對時刻。
- **現在**　得到 UTC 12:00，即當地 08:00。
- **應有**　應為 UTC 11:00，即當地 07:00。

### [P132](../../../tests/logic-1228/01-private-alive.test.ts#L93)　中　同一天相隔二十小時就提示角色已隔天

[lib/chat-alive.ts:251-263](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-alive.ts#L251-L263) · [lib/chat-alive.ts:376-385](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-alive.ts#L376-L385)

- **重現**　台北 2 月 29 日 01:00 到當晚 21:00，組此刻段。
- **現在**　告訴角色「已經隔天了」。
- **應有**　依當地日期比較，兩次都在 29 日。

### [P133](../../../tests/logic-1228/01-private-alive.test.ts#L97)　中　取消晚餐使面試續問線索也被移除

[lib/chat-alive.ts:417-430](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-alive.ts#L417-L430)

- **重現**　先說去面試，再說晚餐取消，對方回好，四小時後回來打招呼。
- **現在**　接續段回空。
- **應有**　只結束對應的晚餐，保留未有下文的面試線索，是否問由角色自行決定。

### [P134](../../../tests/logic-1228/01-private-alive.test.ts#L101)　中　只有「明天」相同就把兩件事合在一起

[lib/chat-alive.ts:425-430](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-alive.ts#L425-L430)

- **重現**　便利貼記明天買牛奶，聊天提明天面試，隔四小時回來打招呼。
- **現在**　續問線索回空。
- **應有**　單獨時間詞不能作為已記下同一件事的依據。

### [P135](../../../tests/logic-1228/01-private-alive.test.ts#L105)　中　已寫進禁提清單的未讀撤回內容無法撤銷

[lib/rested-topics.ts:66-87](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rested-topics.ts#L66-L87)

- **重現**　先跑一次禁提更新，再以同一筆已標為未讀撤回的「不要再提搬家」重跑。
- **現在**　仍保留原話、詞及時間。
- **應有**　若唯一來源已未讀收回，移除該來源的影響。確認的是先後兩次更新，正常操作是否剛好走此順序待查。

### [P136](../../../tests/logic-1228/01-private-alive.test.ts#L111)　中　想聊別的事也會解除禁提

[lib/rested-topics.ts:51-63](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rested-topics.ts#L51-L63)

- **重現**　已有禁提「工作」，輸入「工作先放著，想聊旅行」。
- **現在**　判定同意再聊工作。
- **應有**　開啟意圖只對旅行有效。

### [P137](../../../tests/logic-1228/01-private-alive.test.ts#L114)　中　跨年及不同時區的主動重啟無效

[lib/rested-topics.ts:75-83](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/rested-topics.ts#L75-L83)

- **重現**　00:30 +08 禁提搬家，接著在前一日 23:00 UTC 說我們來聊搬家。
- **現在**　晚六個半小時的主動重啟沒有清除禁提。
- **應有**　比較絕對時間，解除舊限制。

### [P138](../../../tests/logic-1228/01-private-alive.test.ts#L125)　高　已收回的怒氣把人設提示切到吵架

[lib/char-routine.ts:322-337](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-routine.ts#L322-L337) · [lib/chat-engine.ts:2431-2440](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2431-L2440)

- **重現**　近期僅有一則未讀撤回的「生氣！失望！分手！」，實際組裝人設提醒。
- **現在**　出現「現在在吵架或對方在氣頭上」。
- **應有**　排除未讀撤回內容，不能由此推斷正在衝突。

### [P139](../../../tests/logic-1228/01-private-alive.test.ts#L129)　中　收回長文後一句招呼被判定突然說很多

[lib/chat-rhythm.ts:31-54](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-rhythm.ts#L31-L54) · [lib/chat-rhythm.ts:60-75](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-rhythm.ts#L60-L75) · [lib/chat-engine.ts:2403-2407](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2403-L2407)

- **重現**　兩輪簡短互動，接著未讀撤回長文，再發嗨。
- **現在**　節奏提示說「說得比前面長很多」。
- **應有**　只看實際能讀的文字，應無此提示。

### [P140](../../../tests/logic-1228/01-private-alive.test.ts#L134)　低　使用者名稱含替換符號，角色卡巨集沒有展開

[lib/persona-anchor.ts:23-25](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/persona-anchor.ts#L23-L25) · [lib/persona-anchor.ts:36-40](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/persona-anchor.ts#L36-L40)

- **重現**　使用者名為 $&，角色卡寫一直記得使用者的約定，名字用雙大括號 user 巨集。
- **現在**　提醒仍含原始巨集。
- **應有**　將名稱當一般文字處理。

### [P141](../../../tests/logic-1228/01-private-alive.test.ts#L139)　低　只在衝突時使用的口吻排在平常口吻前

[lib/persona-anchor.ts:47-58](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/persona-anchor.ts#L47-L58)

- **重現**　角色個性寫「只有吵架時才會對你說話很兇。平常說話溫柔。」取日常提醒。
- **現在**　兩句都擷取，條件式的兇排在最前。
- **應有**　依檔內規則排除限時情境。只確認擷取結果，沒有推定角色一定講得兇。

### [P142](../../../tests/logic-1228/01-private-alive.test.ts#L144)　中　使用者在同一行補字，舊規則仍被改寫

[lib/chat-alive.ts:11-16](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-alive.ts#L11-L16) · [lib/chat-alive.ts:119-125](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-alive.ts#L119-L125)

- **重現**　在原廠舊版長度規則同一行加「但只對會議生效」，執行規則相容處理。
- **現在**　原文部分被新規則取代，註解殘留。
- **應有**　只換完全沒改過的整行。影響生成時規則，沒有改本機設定。

### [P143](../../../tests/logic-1228/01-private-cards.test.ts#L13)　高　剛刪掉的舊角色又回來

[lib/character-storage.ts:58-61](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L58-L61) · [lib/character-storage.ts:76-90](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L76-L90)

- **重現**　讀取缺 wechatID 的舊卡，當輪立即存空清單，等補欄位的計時器。
- **現在**　再次讀取仍有一張卡。
- **應有**　只補仍在的卡，不恢復刪除內容。

### [P144](../../../tests/logic-1228/01-private-cards.test.ts#L17)　高　補舊資料覆蓋新的人設

[lib/character-storage.ts:58-61](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L58-L61) · [lib/character-storage.ts:76-90](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L76-L90)

- **重現**　同上，改為將艦長更新成副艦長。
- **現在**　計時器跑完又是艦長。
- **應有**　保留最後一次更新。

### [P145](../../../tests/logic-1228/01-private-cards.test.ts#L21)　中　一張卡的壞頭像讓整份名單空白

[lib/character-storage.ts:48-82](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L48-L82) · [lib/character-storage.ts:127-134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L127-L134)

- **重現**　舊儲存放一張正常卡及一張 avatar 為物件的卡。
- **現在**　讀取結果連正常卡都消失，未驗到磁碟刪除。
- **應有**　單獨捨棄壞頭像或壞卡。

### [P146](../../../tests/logic-1228/01-private-cards.test.ts#L25)　中　空白描述吃掉有效人設

[lib/character-storage.ts:223](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L223) · [lib/character-storage.ts:241-243](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L241-L243)

- **重現**　卡上同時有空格換行的 description 及 persona 醫師。
- **現在**　解析後人設只剩空白。
- **應有**　優先採用非空白文字。

### [P147](../../../tests/logic-1228/01-private-cards.test.ts#L28)　低　物件被當成角色名

[lib/character-storage.ts:221-223](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L221-L223) · [lib/character-storage.ts:241-243](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L241-L243)

- **重現**　只給 name 為空物件的 JSON。
- **現在**　通過卡片檢查，取名 [object Object]。
- **應有**　要求可用的名字或人設。

### [P148](../../../tests/logic-1228/01-private-cards.test.ts#L31)　低　PNG 頭像首字表情被切半

[lib/character-storage.ts:426-437](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L426-L437) · [lib/character-storage.ts:470](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-storage.ts#L470)

- **重現**　無頭像，用 🌻晴 匯出，記錄傳給畫布的字。
- **現在**　只給半個代理對。
- **應有**　畫完整的 🌻。

### [P149](../../../tests/logic-1228/01-private-cards.test.ts#L47)　中　角色卡帶第 31 本書時靜默少一本

[lib/character-worldbook-transfer.ts:27](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts#L27) · [lib/character-worldbook-transfer.ts:52-64](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts#L52-L64) · [lib/character-worldbook-transfer.ts:74-77](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts#L74-L77)

- **重現**　私聊專屬掛 31 本，收集後讀回同一份 JSON。
- **現在**　匯出 31 本只讀回 30 本，0、1、30 正常。
- **應有**　對齊上限，超出時明示哪些沒帶入。

### [P150](../../../tests/logic-1228/01-private-cards.test.ts#L56)　高　停用的世界書隨卡還原後變成可讀

[lib/character-worldbook-transfer.ts:142-155](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts#L142-L155) · [lib/character-worldbook-transfer.ts:178-186](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts#L178-L186) · [lib/worldbook-groups.ts:76-80](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/worldbook-groups.ts#L76-L80)

- **重現**　卡內私聊書關閉，本機有同名同條目已開的書，還原再解析綁定及過濾。
- **現在**　沿用既有書，通過 1 本。
- **應有**　卡上關閉狀態應維持，勿影響舊書。

### [P151](../../../tests/logic-1228/01-private-cards.test.ts#L57)　中　本機有停用本時新角色少讀內容

[lib/character-worldbook-transfer.ts:142-155](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts#L142-L155) · [lib/character-worldbook-transfer.ts:178-186](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-worldbook-transfer.ts#L178-L186)

- **重現**　和 P150 相反，卡開、本機關。
- **現在**　可讀 0 本。
- **應有**　新角色應可讀 1 本，舊角色維持關閉。

### [P152](../../../tests/logic-1228/01-private-cards.test.ts#L58)　高　酒館格式往返重開整本書

[components/settings/worldbook-manager.tsx:594-599](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx#L594-L599) · [lib/sillytavern-worldbook.ts:146-153](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L146-L153) · [lib/sillytavern-worldbook.ts:184-213](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L184-L213)

- **重現**　關整本，匯出酒館格式，再解析並過濾。
- **現在**　沒有帶回停用狀態，整本通過。
- **應有**　保留整本開關或在重新啟用前明示。

### [P153](../../../tests/logic-1228/01-private-cards.test.ts#L62)　中　酒館單一含逗號的詞被拆成兩個條件

[lib/sillytavern-worldbook.ts:41-55](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L41-L55) · [lib/llm-prompt-assembler.ts:1528-1530](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1528-L1530)

- **重現**　匯入鍵陣列只有「紅,藍」一項，聊天只說紅。
- **現在**　條目啟動。
- **應有**　保留原本單一詞的邊界。

### [P155](../../../tests/logic-1228/01-private-cards.test.ts#L72)　高　酒館單條匯入把停用條目打開

[components/settings/worldbook-manager.tsx:656-674](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx#L656-L674) · [lib/sillytavern-worldbook.ts:87-96](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L87-L96)

- **重現**　同一份 enabled=false 條目分別整本及單條匯入。
- **現在**　整本判為停用，單條判為啟用。
- **應有**　兩條路徑一致停用。

### [P156](../../../tests/logic-1228/01-private-cards.test.ts#L76)　中　單條匯入忽略次要關鍵字

[components/settings/worldbook-manager.tsx:656-691](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx#L656-L691) · [lib/sillytavern-worldbook.ts:106-112](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L106-L112)

- **重現**　酒館主鍵天還須含雨，只說天。
- **現在**　整本不觸發，單條觸發。
- **應有**　兩者都等雨出現。

### [P157](../../../tests/logic-1228/01-private-cards.test.ts#L80)　高　單條還原遺失「他還不知道」

[components/settings/worldbook-manager.tsx:656-691](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx#L656-L691) · [components/settings/worldbook-manager.tsx:1311-1316](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx#L1311-L1316) · [lib/sillytavern-worldbook.ts:126-127](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L126-L127) · [lib/sillytavern-worldbook.ts:185-186](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L185-L186)

- **重現**　勾隱藏，匯出酒館格式，取出第一條由單條匯入，執行送出前過濾。
- **現在**　隱藏標記丟失，書通過過濾。
- **應有**　還原隱藏設定，未揭露前過濾掉。

### [P158](../../../tests/logic-1228/01-private-cards.test.ts#L84)　高　匯入同編號條目後刪一筆連另一筆也消失

[lib/settings-storage.ts:456-458](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/settings-storage.ts#L456-L458) · [components/settings/worldbook-manager.tsx:758-762](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/settings/worldbook-manager.tsx#L758-L762)

- **重現**　同本書匯入 uid 相同的甲乙，刪第一條。
- **現在**　兩條都消失。
- **應有**　匯入時分配不同編號，留下乙。

### [P159](../../../tests/logic-1228/01-private-cards.test.ts#L90)　中　刪除 API 後殘留重排序綁定

[lib/settings-storage.ts:1048-1063](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/settings-storage.ts#L1048-L1063) · [lib/settings-types.ts:381](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/settings-types.ts#L381)

- **重現**　向量及重排序綁同一配置，執行清理引用。
- **現在**　向量欄清空，重排序仍存原編號。
- **應有**　一併清空，避免留下失效參照。

### [P160](../../../tests/logic-1228/01-private-friends.test.ts#L69)　高　建立名片時把未讀收回的文字用來生成人設

[lib/contact-card.ts:40-46](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/contact-card.ts#L40-L46) · [lib/contact-card.ts:56-66](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/contact-card.ts#L56-L66) · [components/chat/contact-card-generate-flow.tsx:45-50](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/contact-card-generate-flow.tsx#L45-L50)

- **重現**　送私人片段，未讀就收回，再發名片，讀建檔用的摘錄。
- **現在**　仍有私人片段。
- **應有**　摘錄前套用收回可見範圍。

### [P161](../../../tests/logic-1228/01-private-friends.test.ts#L75)　高　名片已刪時誤拿後來的私聊

[lib/contact-card.ts:56-66](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/contact-card.ts#L56-L66)

- **重現**　刪除名片後繼續聊天，再以舊名片編號取摘錄。
- **現在**　改讀目前最新的私人對話。
- **應有**　缺來源就中止或不提供摘錄。

### [P162](../../../tests/logic-1228/01-private-friends.test.ts#L80)　中　推薦摘要夾帶舊訊息內心

[lib/contact-card.ts:40-46](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/contact-card.ts#L40-L46) · [lib/hidden-blocks.ts:231-246](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/hidden-blocks.ts#L231-L246)

- **重現**　推薦原文內含隱藏區，對照折疊後的正文。
- **現在**　正文只有推薦，建檔摘要還含內心。
- **應有**　按可見的推薦內容建立配角。

### [P163](../../../tests/logic-1228/01-private-friends.test.ts#L89)　高　只想過加好友也會發申請

[lib/friend-request-engine.ts:191-200](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-request-engine.ts#L191-L200)

- **重現**　生成結果只有內心提到完整申請，外面寫放棄，呼叫解析。
- **現在**　回傳 add。
- **應有**　只從外面的明確選擇建立申請。

### [P164](../../../tests/logic-1228/01-private-friends.test.ts#L92)　高　信件內容被誤認為好友申請

[lib/friend-request-engine.ts:191-200](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-request-engine.ts#L191-L200)

- **重現**　申請標記只在五天後寄達的信裡，正文寫放棄。
- **現在**　解析成當下要加好友。
- **應有**　先移除信再辨識動作。

### [P165](../../../tests/logic-1228/01-private-friends.test.ts#L95)　中　同一份申請被接受兩次

[lib/friend-request-engine.ts:93-118](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-request-engine.ts#L93-L118)

- **重現**　對一份待辦並行呼叫兩次接受。
- **現在**　有兩筆通過紀錄。
- **應有**　只記一次。

### [P166](../../../tests/logic-1228/01-private-friends.test.ts#L100)　中　接受已刪角色的舊申請仍會新增聯絡人

[lib/friend-request-engine.ts:96-114](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-request-engine.ts#L96-L114)

- **重現**　取得申請後清掉角色卡，再送出接受。
- **現在**　聯絡人儲存仍有該編號。
- **應有**　確認角色、申請仍有效才寫入。

### [P167](../../../tests/logic-1228/01-private-friends.test.ts#L105)　中　連加同一人時重複問候

[lib/add-friend.ts:9-27](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/add-friend.ts#L9-L27) · [lib/chat-storage.ts:1451-1458](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1451-L1458)

- **重現**　對同一人連續呼叫兩次加好友，問候都填嗨。
- **現在**　已存在的回傳值被忽略，兩次問候都進入聊天。
- **應有**　忽略重複要求。

### [P168](../../../tests/logic-1228/01-private-friends.test.ts#L110)　中　已重新加回仍留下申請

[lib/friend-request-engine.ts:153-184](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/friend-request-engine.ts#L153-L184)

- **重現**　以生成替身控制回傳，等待期間先加回好友，再回申請。
- **現在**　歷史留下過期申請內容。
- **應有**　寫入前重驗好友狀態。

### [P169](../../../tests/logic-1228/01-private-friends.test.ts#L117)　中　移往不存在的世界會離開原有世界

[lib/character-world-storage.ts:128-133](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-world-storage.ts#L128-L133) · [lib/character-world-storage.ts:203-219](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/character-world-storage.ts#L203-L219)

- **重現**　先加入自訂世界，再傳入已失效的目的編號。
- **現在**　角色被挪到預設世界。
- **應有**　目的地無效時保留原狀。

### [P170](../../../tests/logic-1228/01-private-friends.test.ts#L121)　高　同名名片跟著角色列表順序改人

[lib/contact-card.ts:22-37](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/contact-card.ts#L22-L37) · [components/chat/message-bubble.tsx:1234-1248](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L1234-L1248)

- **重現**　同世界有兩個小白，同一張名片只改兩人的儲存順序。
- **現在**　先解析到 a，後解析到 b。
- **應有**　保留唯一目標或要求消歧，不要直接挑第一個。

### [P171](../../../tests/logic-1228/01-private-friends.test.ts#L149)　高　申請問候預填成另一個身份

[components/chat/chat-contacts-list.tsx:71-73](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx#L71-L73) · [components/chat/chat-contacts-list.tsx:246-253](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx#L246-L253) · [components/chat/chat-contacts-list.tsx:585-598](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx#L585-L598)

- **重現**　全域名公開名，對方私聊另綁私聊身份。從聯絡人選他加好友。
- **現在**　預填我是公開名，傳送系統紀錄則會按私聊綁定取名。
- **應有**　應用對方實際綁定的身份。

### [P172](../../../tests/logic-1228/01-private-friends.test.ts#L152)　高　換申請對象帶出上一人的私密問候

[components/chat/chat-contacts-list.tsx:478-481](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx#L478-L481) · [components/chat/chat-contacts-list.tsx:502-508](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx#L502-L508) · [components/chat/chat-contacts-list.tsx:566-573](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx#L566-L573) · [components/chat/chat-contacts-list.tsx:604-606](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-contacts-list.tsx#L604-L606)

- **重現**　為甲輸入私人片段，取消後退回清單，再點乙加好友。
- **現在**　乙的輸入框已是給甲的內容，未實際送出。
- **應有**　切換對象時分開保存問候。

### [P176](../../../tests/logic-1228/01-private-panel.test.ts#L28)　中　備註生成把隱藏工具呼叫當成對話

[components/chat/chat-settings-panel.tsx:803-817](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L803-L817) · [components/chat/chat-room.tsx:3515-3525](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3515-L3525)

- **重現**　建立 assistant 的 tool_call，要求 TA 取備註，攔下歷史段。
- **現在**　工具指令進入歷史。
- **應有**　選最近 30 條有對話意義的紀錄。

### [P177](../../../tests/logic-1228/01-private-panel.test.ts#L31)　中　內心被存成給使用者的稱呼

[components/chat/chat-settings-panel.tsx:830-844](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L830-L844)

- **重現**　回覆第一行為完整內心段，第二行老朋友。
- **現在**　只存了內心和標籤。
- **應有**　先移除內心，再取老朋友。

### [P178](../../../tests/logic-1228/01-private-panel.test.ts#L34)　低　兩個引號也當成有效備註

[components/chat/chat-settings-panel.tsx:830-844](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L830-L844)

- **重現**　回傳帶標籤的備註，內容只有雙引號和前後空白。
- **現在**　沒有無效提示，寫入一個引號。
- **應有**　去除包裝後無字就保留原值並提示。

### [P179](../../../tests/logic-1228/01-private-panel.test.ts#L88)　低　稱呼殘留單邊引號

[components/chat/chat-settings-panel.tsx:830-844](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L830-L844)

- **重現**　備註標籤內放 “老朋友” 並在右引號後留白。
- **現在**　得到老朋友”。
- **應有**　得到老朋友。

### [P180](../../../tests/logic-1228/01-private-panel.test.ts#L41)　中　慢圖片覆蓋新選的角色頭像

[components/chat/chat-settings-panel.tsx:661-677](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L661-L677)

- **重現**　依序選 A、B，以解碼替身讓 A 最後完成。
- **現在**　角色卡最後存 A。
- **應有**　以最後選的 B 為準。

### [P181](../../../tests/logic-1228/01-private-panel.test.ts#L48)　中　全域頭像也會被舊檔覆蓋

[components/chat/global-chat-info-settings.tsx:165-172](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/global-chat-info-settings.tsx#L165-L172)

- **重現**　全域選 A 再選 B，控制 B 先完成。
- **現在**　最後寫回 A。
- **應有**　全域仍應用 B。

### [P182](../../../tests/logic-1228/01-private-panel.test.ts#L54)　低　匯出回報數字含檔案完成後的新訊息

[components/chat/chat-settings-panel.tsx:599-608](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L599-L608)

- **重現**　匯出替身先取 1 則，在下載完成前收到新訊息。
- **現在**　成功訊息寫 2 則。
- **應有**　回報實際匯出時的 1 則。

### [P183](../../../tests/logic-1228/01-private-panel.test.ts#L62)　低　空白雙語提示在面板和生成端不同

[components/chat/chat-settings-panel.tsx:917-925](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L917-L925) · [components/chat/chat-settings-panel.tsx:1487-1490](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L1487-L1490) · [lib/bilingual-prompt-defaults.ts:109-124](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/bilingual-prompt-defaults.ts#L109-L124)

- **重現**　自訂線上提示只填空白後儲存，對照目前設定與讀取。
- **現在**　暫存空白顯示已改，實際使用預設。
- **應有**　立即對齊，或拒絕空白。

### [P184](../../../tests/logic-1228/01-private-panel.test.ts#L68)　中　無關的 JSON 讓全域狀態草稿被清空

[components/chat/global-chat-info-settings.tsx:210-221](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/global-chat-info-settings.tsx#L210-L221)

- **重現**　已有契約和渲染，呼叫載入方案傳只有 name 的 JSON。
- **現在**　草稿契約與渲染清空，尚未套用。
- **應有**　拒收無關檔案並保留輸入。

### [P185](../../../tests/logic-1228/01-private-panel.test.ts#L73)　中　新狀態方案帶入上一份預覽

[components/chat/chat-settings-panel.tsx:364-376](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L364-L376)

- **重現**　先放私人範例，再套用明確存空字串作預覽的有效方案。
- **現在**　預覽仍是舊內容。
- **應有**　尊重新方案存下的空值。

### [P186](../../../tests/logic-1228/01-private-panel.test.ts#L79)　低　預覽變更連續美元符號

[components/chat/custom-status-frame.tsx:16-27](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/custom-status-frame.tsx#L16-L27)

- **重現**　預覽原文含兩個連續美元符號，核對傳給範本的原文變數。
- **現在**　原文變數只剩一個美元符號，和模板直插不同。
- **應有**　保留原始文字。

### [P187](../../../tests/logic-1228/01-private-panel.test.ts#L84)　低　長文末尾搜尋無結果

[components/chat/chat-settings-panel.tsx:236-240](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L236-L240) · [components/chat/chat-settings-panel.tsx:567-573](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L567-L573) · [lib/chat-search-text.ts:11-15](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-search-text.ts#L11-L15)

- **重現**　前 20,000 字相同，關鍵字放在其後搜尋。
- **現在**　關鍵字未納入搜尋。
- **應有**　分段查完整內容或明示只查開頭。

### [P188](../../../tests/logic-1228/01-private-audio.test.ts#L64)　低　新手開始聊天的勾會消失

[components/chat/onboarding-checklist.tsx:16-22](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/onboarding-checklist.tsx#L16-L22) · [lib/chat-storage.ts:1582-1585](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1582-L1585)

- **重現**　已有一則回覆，後面只傳使用者訊息，分別在 49、50 則時重算。
- **現在**　從已完成變成未完成。
- **應有**　保留達成紀錄，或按全歷史核對。

### [P189](../../../tests/logic-1228/01-private-audio.test.ts#L70)　低　沒有可見回覆也算完成新手第一聊

[components/chat/onboarding-checklist.tsx:16-22](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/onboarding-checklist.tsx#L16-L22)

- **重現**　私聊只有一則角色工具指令。
- **現在**　開始聊天標成完成。
- **應有**　等收到可見的角色回覆。

### [P190](../../../tests/logic-1228/01-private-audio.test.ts#L87)　低　音訊網址全刪後立刻復原

[components/chat/chat-sound-editor.tsx:83-90](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-sound-editor.tsx#L83-L90)

- **重現**　已存網址，全選刪光，再讀輸入框。
- **現在**　原網址立即回來。
- **應有**　區分未編輯和刻意清空。

### [P191](../../../tests/logic-1228/01-private-audio.test.ts#L90)　低　清除提示音仍顯示原網址

[components/chat/chat-sound-editor.tsx:50-55](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-sound-editor.tsx#L50-L55) · [components/chat/chat-sound-editor.tsx:75-88](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-sound-editor.tsx#L75-L88)

- **重現**　填新網址，點使用再清除音訊。
- **現在**　設定已空，網址框仍顯示剛才的來源。
- **應有**　同步清空草稿。

### [P192](../../../tests/logic-1228/01-private-audio.test.ts#L114)　高　已鬆手卻開始錄音

[components/chat/use-hold-to-talk.ts:73-85](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L73-L85) · [components/chat/use-hold-to-talk.ts:92-97](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L92-L97)

- **重現**　按下後立刻鬆開，再讓麥克風授權與啟動完成。
- **現在**　進 recording，沒有取消，錄音器另有 60 秒上限。
- **應有**　晚到的錄音器應立刻釋放。

### [P193](../../../tests/logic-1228/01-private-audio.test.ts#L117)　高　觸控被取消仍送轉寫

[components/chat/use-hold-to-talk.ts:98-115](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L98-L115) · [components/chat/use-hold-to-talk.ts:131-138](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L131-L138)

- **重現**　錄滿 400 毫秒後發 pointercancel。
- **現在**　呼叫轉寫並交回文字。
- **應有**　取消時丟棄錄音。

### [P194](../../../tests/logic-1228/01-private-audio.test.ts#L120)　高　離開通話後才發起錄音轉寫

[components/chat/use-hold-to-talk.ts:56-63](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L56-L63) · [components/chat/use-hold-to-talk.ts:94-111](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L94-L111)

- **重現**　按住再放開，停止錄音結果交回前卸載，然後交回資料。
- **現在**　仍呼叫轉寫，僅擋住收到文字後的回傳。
- **應有**　卸載後不再啟動新請求。

### [P195](../../../tests/logic-1228/01-private-audio.test.ts#L123)　中　第二根手指能提前送出錄音

[components/chat/use-hold-to-talk.ts:121-138](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L121-L138)

- **重現**　指標 1 開始，500 毫秒後指標 2 在同按鈕放開。
- **現在**　第一段被停止並轉寫。
- **應有**　只理會正在錄音的指標。

### [P196](../../../tests/logic-1228/01-private-audio.test.ts#L126)　中　等待開麥時已不允許錄音，仍轉為錄音中

[components/chat/use-hold-to-talk.ts:73-86](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L73-L86)

- **重現**　開始時可錄，等權限時把 canStart 改為否，再交回錄音器。
- **現在**　仍進入 recording。
- **應有**　重新檢查狀態並釋放已失效的錄音器。

### [P197](../../../tests/logic-1228/01-private-audio.test.ts#L141)　高　錄音器建構失敗未關麥

[lib/stt-cloud.ts:69-90](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stt-cloud.ts#L69-L90)

- **重現**　取得麥克風後讓錄音器建構拋錯。
- **現在**　拋錯後沒有停止音軌。
- **應有**　任何初始化失敗都立即釋放。

### [P198](../../../tests/logic-1228/01-private-audio.test.ts#L144)　高　錄音器啟動失敗未關麥

[lib/stt-cloud.ts:85-90](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stt-cloud.ts#L85-L90) · [lib/stt-cloud.ts:112-117](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stt-cloud.ts#L112-L117)

- **重現**　錄音器建立成功，start 拋錯。
- **現在**　函式拒絕時音軌仍未停止。
- **應有**　清計時器並停止音軌。

### [P199](../../../tests/logic-1228/01-private-audio.test.ts#L147)　中　按住達上限鬆手後錄音消失

[lib/stt-cloud.ts:93-122](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stt-cloud.ts#L93-L122) · [components/chat/use-hold-to-talk.ts:102-106](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L102-L106)

- **重現**　模擬到 60 秒自停、已收到非空資料，再放開按鈕。
- **現在**　讀回空值，會走沒有錄到聲音。
- **應有**　保存已有片段供鬆手處理或明示超時。

### [P200](../../../tests/logic-1228/01-private-audio.test.ts#L155)　中　空內容也當成合成成功

[lib/tts-service.ts:170-177](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tts-service.ts#L170-L177)

- **重現**　合成回應 HTTP 200、零位元組。
- **現在**　回傳空 mp3 物件。
- **應有**　報失敗或回空值。

### [P201](../../../tests/logic-1228/01-private-audio.test.ts#L158)　中　損壞的語音資料被當成檔案

[lib/tts-service.ts:134-143](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tts-service.ts#L134-L143)

- **重現**　語音欄填 ZZZZ，模擬成功回應。
- **現在**　產生兩個零位元組的 mp3 物件。
- **應有**　拒絕無效編碼。

### [P202](../../../tests/logic-1228/01-private-audio.test.ts#L166)　中　通知音播放失敗也算已通知

[lib/chat-sound.ts:188-201](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-sound.ts#L188-L201) · [lib/chat-sound.ts:223-231](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-sound.ts#L223-L231)

- **重現**　打開多則只通知一次，兩則新訊息連續到達，播放器拒絕第一次播放。
- **現在**　只嘗試 1 次。
- **應有**　失敗時釋回通知機會。

### [P203](../../../tests/logic-1228/01-private-audio.test.ts#L174)　中　共用播放換段，原播放的等待沒有結束

[lib/tts-service.ts:355-384](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tts-service.ts#L355-L384)

- **重現**　同一播放器先播 A 再播 B，停止 B，觀察 A。
- **現在**　A 的回呼被覆蓋，B 結束後 A 仍在等，須另行停止。
- **應有**　替換時讓被中止的工作結束。

### [P204](../../../tests/logic-1228/01-private-calls.test.ts#L97)　高　無聲後靜音仍重開辨識

[components/chat/voice-call-screen.tsx:552-564](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L552-L564) · [components/chat/video-call-screen.tsx:527-533](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L527-L533)

- **重現**　兩種通話以瀏覽器辨識，第一次報無聲，300ms 內靜音。
- **現在**　兩者都第二次呼叫 start。
- **應有**　靜音期間維持一次。

### [P205](../../../tests/logic-1228/01-private-calls.test.ts#L98)　高　改打字仍重開辨識

[components/chat/voice-call-screen.tsx:552-564](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L552-L564) · [components/chat/voice-call-screen.tsx:625-632](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L625-L632) · [components/chat/video-call-screen.tsx:527-533](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L527-L533) · [components/chat/video-call-screen.tsx:552-563](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L552-L563)

- **重現**　第一次回報無聲後立刻切文字，觸發 300ms 重試。
- **現在**　兩個畫面都啟動第二次辨識。
- **應有**　停用語音直到重新切回。

### [P206](../../../tests/logic-1228/01-private-calls.test.ts#L99)　高　縮小後仍重開辨識

[components/chat/voice-call-screen.tsx:128-134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L128-L134) · [components/chat/voice-call-screen.tsx:552-564](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L552-L564) · [components/chat/video-call-screen.tsx:128-135](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L128-L135) · [components/chat/video-call-screen.tsx:527-533](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L527-L533)

- **重現**　無聲後立即縮小，觸發舊重試。
- **現在**　兩種通話在縮小期間都再次啟動辨識。
- **應有**　縮小期間保持暫停。

### [P207](../../../tests/logic-1228/01-private-calls.test.ts#L105)　中　聆聽中靜音再解除無法續聽

[components/chat/voice-call-screen.tsx:525-531](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L525-L531) · [components/chat/voice-call-screen.tsx:598-612](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L598-L612) · [components/chat/video-call-screen.tsx:513-516](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L513-L516) · [components/chat/video-call-screen.tsx:559-564](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L559-L564)

- **重現**　辨識回傳中間文字，按靜音再解除，推進 500ms。
- **現在**　兩者都已終止第一次，未啟動第二次。
- **應有**　解除後恢復待命並續聽。

### [P208](../../../tests/logic-1228/01-private-calls.test.ts#L106)　中　聆聽中縮小再回來無法續聽

[components/chat/voice-call-screen.tsx:128-134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L128-L134) · [components/chat/voice-call-screen.tsx:598-605](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L598-L605) · [components/chat/video-call-screen.tsx:128-135](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L128-L135) · [components/chat/video-call-screen.tsx:559-562](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L559-L562)

- **重現**　辨識回傳中間文字後縮小再回來，推進 500ms。
- **現在**　仍停在說話中，兩者都沒重開辨識。
- **應有**　恢復待命並續聽。

### [P209](../../../tests/logic-1228/01-private-calls.test.ts#L112)　高　縮小後仍播私聊語音

[components/chat/voice-call-screen.tsx:446-463](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L446-L463)

- **重現**　已收到回覆，合成尚未完成時縮小，再交付語音。
- **現在**　啟動一次播放。
- **應有**　縮小期間不播。

### [P210](../../../tests/logic-1228/01-private-calls.test.ts#L113)　高　縮小後仍播視訊回覆

[components/chat/video-call-screen.tsx:470-486](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L470-L486)

- **重現**　視訊通話收到回覆，縮小後才取得音檔。
- **現在**　啟動一次播放。
- **應有**　縮小期間不播。

### [P211](../../../tests/logic-1228/01-private-calls.test.ts#L121)　高　語音掛斷後仍送出轉寫

[components/chat/voice-call-screen.tsx:660-670](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L660-L670) · [components/chat/voice-call-screen.tsx:680-710](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L680-L710) · [components/chat/voice-call-screen.tsx:404-428](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L404-L428) · [components/chat/use-hold-to-talk.ts:110-115](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/use-hold-to-talk.ts#L110-L115)

- **重現**　按住說話後放開，轉寫期間掛斷，在 1.5 秒關窗前完成轉寫。
- **現在**　結束記號後仍寫入私語並呼叫一次生成。
- **應有**　不新增訊息或生成。

### [P212](../../../tests/logic-1228/01-private-calls.test.ts#L122)　高　視訊掛斷後仍送出轉寫

[components/chat/video-call-screen.tsx:600-610](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L600-L610) · [components/chat/video-call-screen.tsx:620-633](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L620-L633) · [components/chat/video-call-screen.tsx:440-455](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L440-L455)

- **重現**　視訊轉寫中掛斷，關窗前交付辨識文字。
- **現在**　結束記號後仍寫入私語並呼叫一次生成。
- **應有**　保留結束記號為末筆，不生成。

### [P213](../../../tests/logic-1228/01-private-calls.test.ts#L123)　中　已接視訊直接離開缺結束記號

[components/chat/video-call-screen.tsx:357-361](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L357-L361) · [components/chat/video-call-screen.tsx:638-645](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L638-L645)

- **重現**　接聽視訊，沒有按掛斷就卸載畫面。
- **現在**　只有通話開始。
- **應有**　同語音補一筆結束。

### [P214](../../../tests/logic-1228/01-private-calls.test.ts#L126)　中　一般用語讓語音記錄中斷

[components/chat/voice-call-screen.tsx:171-195](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L171-L195)

- **重現**　接聽後打「活動取消了」，回覆前卸載。
- **現在**　末句被當成取消記號，沒有寫結束。
- **應有**　只以真正的結束事件防重。

### [P215](../../../tests/logic-1228/01-private-calls.test.ts#L129)　中　談到通話就漏寫下一通

[components/chat/voice-call-screen.tsx:283-298](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/voice-call-screen.tsx#L283-L298) · [components/chat/video-call-screen.tsx:334-348](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L334-L348)

- **重現**　上一句是「他昨天發起了語音通話的測試」，再接語音，視訊換對應字詞。
- **現在**　兩種通話都未寫開始。
- **應有**　一般描述不應阻擋新通話記號。

### [P216](../../../tests/logic-1228/01-private-calls.test.ts#L141)　高　視訊離開後才拿到的鏡頭軌未釋放

[components/chat/video-call-screen.tsx:204-231](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L204-L231) · [components/chat/video-call-screen.tsx:357-361](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L357-L361) · [components/chat/video-call-screen.tsx:619-625](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L619-L625)

- **重現**　開鏡頭，掛斷卸載後才讓權限請求成功。
- **現在**　新軌道未呼叫 stop。
- **應有**　立即釋放晚到的軌道。

### [P217](../../../tests/logic-1228/01-private-calls.test.ts#L146)　高　快速連點開鏡頭會漏釋放一條軌道

[components/chat/video-call-screen.tsx:211-231](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L211-L231) · [components/chat/video-call-screen.tsx:239-247](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L239-L247) · [components/chat/video-call-screen.tsx:193-202](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L193-L202)

- **重現**　第一次尚未完成又開一次，兩個請求都成功後掛斷卸載。
- **現在**　仍有一條軌道未收到 stop。
- **應有**　最多保留一條，離開時全部釋放。

### [P218](../../../tests/logic-1228/01-private-calls.test.ts#L151)　中　前後鏡頭切換失敗卻更新方向

[components/chat/video-call-screen.tsx:215-231](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L215-L231) · [components/chat/video-call-screen.tsx:249-260](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/video-call-screen.tsx#L249-L260)

- **重現**　只有前鏡頭，要求後鏡頭失敗後寬鬆請求回傳前鏡頭，再按切換。
- **現在**　再次精確請求前鏡頭 user。
- **應有**　核實實際方向，重試應要求後鏡頭 environment。

### [P219](../../../tests/logic-1228/01-private-plugins.test.ts#L45)　中　版本欄位放行無效版本

[lib/chat-plugin-storage.ts:70-83](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-storage.ts#L70-L83) · [lib/chat-plugin-docs.ts:52-57](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-docs.ts#L52-L57)

- **重現**　依次驗證 0、−1、0.5、NaN、1、2。
- **現在**　只有 2 被拒。
- **應有**　依目前契約只接受 1。

### [P220](../../../tests/logic-1228/01-private-plugins.test.ts#L49)　中　安全模式仍套用舊外掛提示詞

[lib/chat-plugin-runtime.ts:108-111](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts#L108-L111) · [lib/chat-plugin-storage.ts:210-221](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-storage.ts#L210-L221) · [lib/chat-engine.ts:2689-2695](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2689-L2695)

- **重現**　儲存「改用古文」後開安全模式重新啟動並組裝外掛提示片段。
- **現在**　執行中清單空，提示片段仍有「改用古文」。
- **應有**　暫停外掛影響時一併略過片段，不必刪除設定。

### [P221](../../../tests/logic-1228/01-private-plugins.test.ts#L54)　高　啟動中停用的外掛仍在執行

[lib/chat-plugin-runtime.ts:131-146](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts#L131-L146) · [lib/chat-plugin-runtime.ts:208-216](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts#L208-L216)

- **重現**　讓第一次 setup 暫停，中途關閉該外掛後完成 setup。
- **現在**　安裝記錄已關閉，執行中仍列該 ID。
- **應有**　完成啟動時依最新狀態解除註冊。

### [P222](../../../tests/logic-1228/01-private-plugins.test.ts#L61)　高　出錯頁清空後重新帶回舊私有資料

[components/chat/chat-plugin-page-boundary.tsx:61-68](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-page-boundary.tsx#L61-L68) · [lib/chat-plugin-storage.ts:125-130](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-storage.ts#L125-L130)

- **重現**　存私有資料及提示詞，從錯誤頁連按兩次清空，重裝同 ID。
- **現在**　清單確實變空，但重裝後兩項舊值又可讀。
- **應有**　清空時依解除安裝邏輯移除外掛私有資料和片段。

### [P223](../../../tests/logic-1228/01-private-plugins.test.ts#L67)　低　無剪貼簿時複製錯誤詳情無反應

[components/chat/chat-plugin-page-boundary.tsx:49-54](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-page-boundary.tsx#L49-L54)

- **重現**　在沒有 clipboard 介面的環境按複製錯誤詳情。
- **現在**　沒有複製也沒有跳出手動複製。
- **應有**　和寫入失敗一樣提供文字。

### [P224](../../../tests/logic-1228/01-private-plugins.test.ts#L70)　中　取消舊的訊息卡註冊也撤掉新版

[lib/chat-plugin-runtime.ts:432-443](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts#L432-L443)

- **重現**　同外掛同類型先後註冊不同顯示函式，呼叫第一份的解除函式。
- **現在**　查不到任何顯示函式。
- **應有**　保留最後一次有效註冊。

### [P225](../../../tests/logic-1228/01-private-plugins.test.ts#L75)　中　用網址啟動後退出安全模式無效

[lib/chat-plugin-runtime.ts:68-78](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts#L68-L78) · [components/chat/chat-plugin-manager.tsx:185-192](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-manager.tsx#L185-L192)

- **重現**　帶 plugin-safe-mode=1 開啟，執行退出按鈕的清除動作，再用同網址查狀態。
- **現在**　畫面宣告已退出，實際仍為 true。
- **應有**　同步更新網址或告知要先移除參數。

### [P226](../../../tests/logic-1228/01-private-plugins.test.ts#L87)　中　沒指定長度時未套用外掛輸出上限

[lib/chat-plugin-runtime.ts:375-388](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts#L375-L388) · [lib/api-helpers.ts:188-199](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L188-L199) · [lib/app-call-limiter.ts:80-81](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/app-call-limiter.ts#L80-L81)

- **重現**　外掛只給 prompt，攔下 OpenAI 相容請求。
- **現在**　請求未帶 max_tokens。
- **應有**　在宿主送出前套用上限 4096。

### [P227](../../../tests/logic-1228/01-private-plugins.test.ts#L90)　中　正小數截為 0 也漏掉上限

[lib/chat-plugin-runtime.ts:385-388](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-runtime.ts#L385-L388) · [lib/api-helpers.ts:193-199](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L193-L199)

- **重現**　設 maxTokens 為 0.5，讀請求本文。
- **現在**　欄位消失。
- **應有**　拒絕無效值或發送範圍內正整數。

### [P228](../../../tests/logic-1228/01-private-plugins.test.ts#L167)　中　外掛 ID 碰到匯入按鈕代號

[components/chat/chat-plugin-manager.tsx:46-47](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-manager.tsx#L46-L47) · [components/chat/chat-plugin-manager.tsx:128-139](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-manager.tsx#L128-L139) · [lib/chat-plugin-storage.ts:71-76](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-plugin-storage.ts#L71-L76)

- **重現**　外掛 ID 為合法值 import，按更新後選檔。
- **現在**　走新增路徑，未提供 expectedId。
- **應有**　更新時仍傳入 import 核對身分。

### [P229](../../../tests/logic-1228/01-private-plugins.test.ts#L168)　中　慢讀檔案套用別張卡的更新目標

[components/chat/chat-plugin-manager.tsx:109-130](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-manager.tsx#L109-L130) · [components/chat/chat-plugin-manager.tsx:295-302](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-plugin-manager.tsx#L295-L302)

- **重現**　更新 abc 的檔案尚未讀完時開啟 other 的選檔器，讓前一檔完成。
- **現在**　用 other 核對第一檔。
- **應有**　選檔後固定原本的 abc。

### [P230](../../../tests/logic-1228/01-private-stickers.test.ts#L75)　中　點第一張也送出第二張同名圖

[lib/custom-sticker-storage.ts:335-348](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L335-L348) · [components/chat/emoji-panel.tsx:191-199](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/emoji-panel.tsx#L191-L199)

- **重現**　同一包兩次單張新增「喵」，網址不同，依序點兩張。
- **現在**　兩次送出的都是第二個網址。
- **應有**　各依貼圖 ID 取圖或先禁止重名。

### [P231](../../../tests/logic-1228/01-private-stickers.test.ts#L82)　高　上傳完成讓已刪圖集重現

[lib/custom-sticker-storage.ts:104-118](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L104-L118) · [lib/custom-sticker-storage.ts:145-159](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L145-L159)

- **重現**　開始上傳一張，素材尚未完成時刪除圖集，再完成寫入。
- **現在**　舊清單連同新圖一起回來。
- **應有**　保持已刪，丟棄過期寫入。

### [P232](../../../tests/logic-1228/01-private-stickers.test.ts#L86)　高　批次上傳蓋掉其他新圖集

[lib/custom-sticker-storage.ts:167-194](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L167-L194)

- **重現**　圖集甲批次儲存時新建乙。
- **現在**　甲完成後只剩甲。
- **應有**　保留兩個圖集。

### [P233](../../../tests/logic-1228/01-private-stickers.test.ts#L90)　高　同時新增兩張只剩一張

[lib/custom-sticker-storage.ts:145-159](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L145-L159)

- **重現**　同包發出兩次單張新增，第一張寫完前啟動第二張。
- **現在**　兩次均回傳成功，重讀只剩第二張。
- **應有**　兩張都保留。

### [P234](../../../tests/logic-1228/01-private-stickers.test.ts#L94)　中　刪圖失敗後角色仍綁著不存在的圖集

[lib/custom-sticker-storage.ts:104-118](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L104-L118) · [lib/custom-sticker-storage.ts:258-266](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L258-L266)

- **重現**　圖集綁定角色，刪除時讓素材刪除報錯，再重試。
- **現在**　圖集不在，仍查到綁定且重試無效。
- **應有**　完成解除綁定或保留可重試的原始記錄。

### [P235](../../../tests/logic-1228/01-private-stickers.test.ts#L100)　低　新圖集名稱截斷表情

[lib/custom-sticker-storage.ts:80-82](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L80-L82) · [components/chat/sticker-manager.tsx:177-182](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L177-L182) · [components/chat/sticker-manager.tsx:198-204](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L198-L204)

- **重現**　新建時輸入 39 個甲再接一個笑臉。
- **現在**　截成 40 個 UTF-16 單元，尾字不完整。
- **應有**　留下有效字串。

### [P236](../../../tests/logic-1228/01-private-stickers.test.ts#L112)　中　批次全部失敗仍關窗

[components/chat/sticker-manager.tsx:915-933](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L915-L933) · [lib/custom-sticker-storage.ts:176-194](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L176-L194)

- **重現**　批次選一張 GIF，模擬寫入失敗。
- **現在**　新增零張，仍執行完成關窗。
- **應有**　列出失敗項並保留可重試的輸入。

### [P237](../../../tests/logic-1228/01-private-stickers.test.ts#L118)　中　貼上多行網址時丟掉無效行

[components/chat/sticker-manager.tsx:803-819](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L803-L819) · [components/chat/sticker-manager.tsx:866-882](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L866-L882)

- **重現**　貼入有效名稱和網址，另起一行打待修正再新增 URL。
- **現在**　錯誤列未加入且整個文字框清空。
- **應有**　保留無效行並標示原因。

### [P238](../../../tests/logic-1228/01-private-stickers.test.ts#L122)　中　貼圖網址中間的分號截掉後半

[components/chat/sticker-manager.tsx:777-788](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L777-L788) · [components/chat/sticker-manager.tsx:803-819](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L803-L819)

- **重現**　批次貼入路徑結尾為 1.gif;v=4?q=5 的網址。
- **現在**　預覽網址只到 1.gif。
- **應有**　保留路徑和參數。

### [P239](../../../tests/logic-1228/01-private-stickers.test.ts#L126)　中　圖集消失仍當新增成功

[components/chat/sticker-manager.tsx:673-688](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/sticker-manager.tsx#L673-L688) · [lib/custom-sticker-storage.ts:202-215](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/custom-sticker-storage.ts#L202-L215)

- **重現**　在失效圖集的新增畫面填好名稱與網址再按新增。
- **現在**　底層回傳 null 仍跑完成關窗。
- **應有**　提示圖集已不存在，保留輸入。

### [P240](../../../tests/logic-1228/01-private-stickers.test.ts#L131)　中　關閉骰子卻仍教角色擲骰

[lib/chat-screen-effects.ts:161-177](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-screen-effects.ts#L161-L177) · [lib/chat-engine.ts:2716](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L2716)

- **重現**　只關閉骰子再組裝私聊特效提示。
- **現在**　實際擲骰判定為否，提示仍鼓勵角色用骰子。
- **應有**　只提可用功能。

### [P241](../../../tests/logic-1228/01-private-stickers.test.ts#L135)　中　只留表情雨時仍列五種關閉的特效

[lib/chat-screen-effects.ts:167-177](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-screen-effects.ts#L167-L177)

- **重現**　全部內建特效關閉，保留表情雨。
- **現在**　提示逐一列出五種內建特效。
- **應有**　省略停用項目。

### [P242](../../../tests/logic-1228/01-private-stickers.test.ts#L139)　中　第 51 條規則畫面有，重開就沒了

[components/chat/screen-effect-settings-modal.tsx:34-39](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/screen-effect-settings-modal.tsx#L34-L39) · [components/chat/screen-effect-settings-modal.tsx:105-109](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/screen-effect-settings-modal.tsx#L105-L109) · [lib/chat-screen-effects.ts:90-99](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-screen-effects.ts#L90-L99)

- **重現**　載入 50 條，再新增第 51 條，填入新詞，重讀。
- **現在**　畫面 51 條，儲存只有 50 條。
- **應有**　達上限時說明並禁止新增，或完整保存。

### [P243](../../../tests/logic-1228/01-private-stickers.test.ts#L147)　低　表情雨拆散膚色與愛心

[components/chat/chat-screen-effect.tsx:56-69](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-screen-effect.tsx#L56-L69)

- **重現**　輸入 👍🏻❤️，檢視產生粒子前的字串陣列。
- **現在**　分成四個碼點，膚色與變體選擇符單獨落下。
- **應有**　按兩個完整表情分組。

### [P244](../../../tests/logic-1228/01-private-daily.test.ts#L86)　中　目標生成斷線卻說每一期都有

[lib/char-goals.ts:143-162](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts#L143-L162) · [components/chat/char-goals-section.tsx:52-60](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/char-goals-section.tsx#L52-L60) · [lib/api-helpers.ts:261-262](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L261-L262)

- **重現**　三期全空，點依人設補上，模擬請求失敗回傳空內容和錯誤。
- **現在**　顯示「每一期都有目標了」，沒有新增。
- **應有**　顯示產生失敗，允許重試。

### [P245](../../../tests/logic-1228/01-private-daily.test.ts#L92)　中　沒有有效目標行時回傳已齊全的代號

[lib/char-goals.ts:126-130](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts#L126-L130) · [lib/char-goals.ts:149-160](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts#L149-L160)

- **重現**　缺目標時讓模型只回空白與表情。
- **現在**　回傳 0，跟原本已有三期目標一樣。
- **應有**　回傳失敗或明示沒有可匯入的結果。

### [P246](../../../tests/logic-1228/01-private-daily.test.ts#L95)　中　等待補目標時自己先填仍被追加

[lib/char-goals.ts:127-130](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts#L127-L130) · [lib/char-goals.ts:152-159](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts#L152-L159)

- **重現**　請模型補齊，期間手動加長期作畫，再交付長期寫詩。
- **現在**　長期同時有作畫及寫詩。
- **應有**　提交時重查，只補還空著的期別。

### [P247](../../../tests/logic-1228/01-private-daily.test.ts#L99)　中　重複回答占滿兩個長期目標

[lib/char-goals.ts:58-65](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts#L58-L65) · [lib/char-goals.ts:153-159](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-goals.ts#L153-L159)

- **重現**　模型連回兩次長期學畫，末尾空白不同。
- **現在**　寫入兩個完全相同的目標。
- **應有**　同一期去重後只占一格。

### [P248](../../../tests/logic-1228/01-private-daily.test.ts#L102)　中　選字時按 Enter 提前新增目標

[components/chat/char-goals-section.tsx:99-108](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/char-goals-section.tsx#L99-L108)

- **重現**　長期欄輸入注音，鍵盤事件仍在組字時按 Enter。
- **現在**　把還沒選完的注音存進目標。
- **應有**　選字完成後才接受加入操作。

### [P249](../../../tests/logic-1228/01-private-daily.test.ts#L118)　中　角色餘額與其他金額進位不一致

[components/chat/char-wallet-section.tsx:38-41](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/char-wallet-section.tsx#L38-L41) · [lib/char-wallet.ts:69-70](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L69-L70) · [lib/char-wallet.ts:87-95](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L87-L95) · [lib/number-draft.ts:46-53](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/number-draft.ts#L46-L53)

- **重現**　以同一全形 １．００５ 分別走餘額和一般金額讀取。
- **現在**　餘額 1，金額 1.01。
- **應有**　以同一分值進位。

### [P250](../../../tests/logic-1228/01-private-daily.test.ts#L122)　高　超長數字把既有角色餘額存成空

[components/chat/char-wallet-section.tsx:38-41](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/char-wallet-section.tsx#L38-L41) · [lib/char-wallet.ts:69-70](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L69-L70) · [lib/char-wallet.ts:87-95](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L87-L95)

- **重現**　原有 100，輸入 307 個 9，依欄位的讀值和寫入流程重讀。
- **現在**　乘百溢位後變成 null。
- **應有**　拒絕超限輸入並保留 100。

### [P251](../../../tests/logic-1228/01-private-daily.test.ts#L125)　中　角色收款留下零元紀錄

[lib/char-wallet.ts:98-108](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L98-L108) · [lib/char-wallet.ts:203-210](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L203-L210)

- **重現**　交給收款處理一筆 0.001 元轉帳。
- **現在**　餘額相同，明細多一筆 0。
- **應有**　進位後為零就不入帳。

### [P252](../../../tests/logic-1228/01-private-daily.test.ts#L128)　中　三次斷線將未估價行程當作已結清

[lib/char-wallet.ts:158-166](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L158-L166) · [lib/char-wallet.ts:180-194](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L180-L194) · [lib/api-helpers.ts:261-262](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/api-helpers.ts#L261-L262)

- **重現**　同日 20 點起每隔 30 分鐘結算同一項，模擬 API 三次傳回斷線錯誤。測試提供固定的待估清單。
- **現在**　與模型漏答共用次數，第三次便寫入已結清 ID。
- **應有**　分開記錄請求失敗和漏答，保留失敗狀態供恢復。

### [P253](../../../tests/logic-1228/01-private-daily.test.ts#L133)　中　補登的舊行程擠走角色真正的近期收支

[lib/char-wallet.ts:114-120](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L114-L120) · [lib/char-wallet.ts:186-194](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L186-L194)

- **重現**　先記五筆較新聊天收入，之後補登一筆較早的行程支出。
- **現在**　提示將舊行程放第一，漏掉一筆較新交易。
- **應有**　合併後按實際時間取最近五筆。

### [P254](../../../tests/logic-1228/01-private-daily.test.ts#L137)　高　重開錢包後舊估算仍扣款

[lib/char-wallet.ts:76-83](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L76-L83) · [lib/char-wallet.ts:180-194](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L180-L194)

- **重現**　餘額 100，行程估算中關掉再開，啟用時已略過該行程，舊結果晚到扣 10。
- **現在**　餘額 90，同一 ID 在結清清單兩次。
- **應有**　忽略已處理結果，餘額 100，ID 一次。

### [P255](../../../tests/logic-1228/01-private-daily.test.ts#L142)　中　估算中刪除行程還是扣掉估價

[lib/char-wallet.ts:139-149](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L139-L149) · [lib/char-wallet.ts:180-194](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/char-wallet.ts#L180-L194)

- **重現**　請求後將當日清單清空，再交付支出 10。
- **現在**　100 變 90。
- **應有**　先確認原行程還有效或提供取消本筆的方式。

### [P256](../../../tests/logic-1228/01-private-daily.test.ts#L156)　低　支付碼生成中先顯示失敗

[components/chat/scan-pay-card.tsx:12-23](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scan-pay-card.tsx#L12-L23) · [components/chat/scan-pay-card.tsx:39-44](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scan-pay-card.tsx#L39-L44)

- **重現**　未交付二維碼結果前檢視第一幀。
- **現在**　直接寫二維碼生成失敗。
- **應有**　等待中先顯示載入狀態。

### [P257](../../../tests/logic-1228/01-private-daily.test.ts#L159)　高　換支付目標後仍顯示上筆二維碼

[components/chat/message-bubble.tsx:642](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L642) · [components/chat/message-bubble.tsx:668](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/message-bubble.tsx#L668) · [components/chat/scan-pay-card.tsx:12-23](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scan-pay-card.tsx#L12-L23) · [components/chat/scan-pay-card.tsx:39-49](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scan-pay-card.tsx#L39-L49)

- **重現**　同一張卡先完成甲，再換乙網址，乙仍生成中。
- **現在**　新連結旁仍有甲的圖片。
- **應有**　換網址即隱藏舊圖。

### [P258](../../../tests/logic-1228/01-private-daily.test.ts#L163)　中　換支付目標仍提示已複製

[components/chat/scan-pay-card.tsx:15-31](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scan-pay-card.tsx#L15-L31) · [components/chat/scan-pay-card.tsx:47-51](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/scan-pay-card.tsx#L47-L51)

- **重現**　複製甲碼後 1.5 秒內切換乙。
- **現在**　乙的按鈕顯示已複製，剪貼簿上次只寫甲。
- **應有**　新目標重置狀態。

### [P259](../../../tests/logic-1228/01-private-daily.test.ts#L172)　中　零件數訂單冒出一件可送禮物

[lib/shopping-gift-utils.ts:29-35](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-gift-utils.ts#L29-L35) · [lib/shopping-gift-utils.ts:80-85](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-gift-utils.ts#L80-L85)

- **重現**　給已到貨候選清單一筆數量 x 0。
- **現在**　可送一件。
- **應有**　零件數不列入或提示資料錯誤。

### [P260](../../../tests/logic-1228/01-private-daily.test.ts#L173)　中　全形三件禮物只列一件

[lib/shopping-gift-utils.ts:29-35](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-gift-utils.ts#L29-L35) · [lib/shopping-gift-utils.ts:80-85](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-gift-utils.ts#L80-L85)

- **重現**　對照已到貨商品 ×３ 和 ×3。
- **現在**　前者一件，後者三件。
- **應有**　都列三件。

### [P261](../../../tests/logic-1228/01-private-actions.test.ts#L21)　中　世界書漏認常見簡繁詞

[lib/simplified-normalizer.ts:273-289](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/simplified-normalizer.ts#L273-L289) · [lib/llm-prompt-assembler.ts:1533-1540](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1533-L1540) · [lib/llm-prompt-assembler.ts:1575-1583](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1575-L1583)

- **重現**　分別用夢境、櫻花、树對照梦境、樱花、樹。
- **現在**　三項都沒啟動。字表以 UTF-16 單元兩兩配對，夢被換成梼。
- **應有**　三項都應啟動，字表按完整字元配對。

### [P262](../../../tests/logic-1228/01-private-actions.test.ts#L24)　中　無關用字誤開世界書

[lib/simplified-normalizer.ts:273-289](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/simplified-normalizer.ts#L273-L289) · [lib/llm-prompt-assembler.ts:1575-1583](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1575-L1583)

- **重現**　世界書鍵設機，歷史只給杀。
- **現在**　機被對應成杀，判斷為命中。
- **應有**　無關字不應啟動。

### [P263](../../../tests/logic-1228/01-private-actions.test.ts#L41)　高　私聊可指定另一人代發私信

[lib/chat-engine.ts:3588](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3588) · [lib/chat-engine.ts:3655-3659](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3655-L3659) · [lib/action-parser.ts:288-297](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L288-L297) · [lib/action-parser.ts:443-450](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L443-L450)

- **重現**　甲的私聊生成含指定乙的私信動作，記錄交給存檔函式的會話。
- **現在**　內容送到乙的私聊存檔入口。
- **應有**　私聊發言身分鎖定當前角色，忽略越界動作。

### [P264](../../../tests/logic-1228/01-private-actions.test.ts#L44)　高　同名把私聊交給另一人

[lib/action-parser.ts:288-297](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L288-L297) · [lib/action-parser.ts:443-450](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L443-L450)

- **重現**　兩人都叫甲，當前 ID 是 a，名單第一人 b，動作指名甲。
- **現在**　存檔目標為 b。
- **應有**　使用已知 ID 或拒絕歧義。

### [P265](../../../tests/logic-1228/01-private-actions.test.ts#L48)　高　角色不存在仍要求建立私聊

[lib/action-parser.ts:302-310](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L302-L310) · [lib/action-parser.ts:443-450](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L443-L450) · [lib/chat-storage.ts:1499-1515](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-storage.ts#L1499-L1515)

- **重現**　只剩乙，讓甲之前的私信動作進入派送。
- **現在**　跳過加好友，卻仍要求建會話並呼叫寫入。
- **應有**　找不到角色即停止。

### [P266](../../../tests/logic-1228/01-private-actions.test.ts#L51)　中　普通標題被當成私聊動作

[lib/action-parser.ts:71-77](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L71-L77) · [lib/action-parser.ts:107-129](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L107-L129) · [lib/action-parser.ts:430-437](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L430-L437)

- **重現**　回覆含「[訊息通知]還在忙」。
- **現在**　標題當作訊息動作，還在忙被另送存檔。
- **應有**　只匹配完整動作名稱。

### [P267](../../../tests/logic-1228/01-private-actions.test.ts#L54)　中　空白評論交給儲存

[lib/action-parser.ts:132-137](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L132-L137) · [lib/action-parser.ts:372-390](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L372-L390)

- **重現**　指定可見貼文「早安」，評論標籤中只有空格。
- **現在**　寫入入口收到空字串。
- **應有**　跳過空評論。

### [P268](../../../tests/logic-1228/01-private-actions.test.ts#L57)　中　混合閉合與缺尾動作順序顛倒

[lib/action-parser.ts:169-185](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L169-L185)

- **重現**　先私信甲不收尾，再給有收尾的訊息乙。
- **現在**　動作清單乙、甲。
- **應有**　依原文順序甲、乙。

### [P269](../../../tests/logic-1228/01-private-actions.test.ts#L60)　中　漏掉第一個結束標記吞掉下一則私信

[lib/action-parser.ts:106-137](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L106-L137)

- **重現**　第一個私信甲沒有收尾，接完整的私信乙。
- **現在**　只解析成一則，內含第二個起始標記。
- **應有**　按下一個動作分開解析，或略過不完整的一則。

### [P270](../../../tests/logic-1228/01-private-actions.test.ts#L63)　低　有動作就改寫正文引號

[lib/action-parser.ts:46-49](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L46-L49) · [lib/action-parser.ts:169-175](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L169-L175)

- **重現**　正文為她說「好」，後面加私信動作。
- **現在**　正文變成她說"好"。
- **應有**　只處理標頭的引號，保留正文。

### [P271](../../../tests/logic-1228/01-private-actions.test.ts#L66)　中　串流先顯示送往別處的內容

[lib/stream-preview.ts:52-80](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stream-preview.ts#L52-L80) · [components/chat/chat-room.tsx:4306](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L4306) · [lib/action-parser.ts:169-185](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/action-parser.ts#L169-L185)

- **重現**　串流輸入你好，後接給社團的群訊息區塊。
- **現在**　預覽保留整段指令和內容，最終正文只剩你好。
- **應有**　預覽也隱藏動作區塊。

### [P272](../../../tests/logic-1228/01-private-actions.test.ts#L69)　中　簡體工具參數留在串流預覽

[lib/stream-preview.ts:57-64](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/stream-preview.ts#L57-L64) · [lib/text-tool-protocol.ts:7-11](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/text-tool-protocol.ts#L7-L11) · [lib/simplified-normalizer.ts:17-22](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/simplified-normalizer.ts#L17-L22)

- **重現**　送入簡體「执行动作」查詢和參數。
- **現在**　預覽原樣保留，繁體對照正確移除。
- **應有**　兩種寫法都省略工具內容。

### [P273](../../../tests/logic-1228/01-private-actions.test.ts#L77)　中　空標籤擋掉線下補提摘要

[lib/offline-prompt-builder.ts:9-14](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/offline-prompt-builder.ts#L9-L14) · [lib/chat-engine.ts:3003-3023](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3003-L3023)

- **重現**　原文含空的 summary 標籤，回合另有已補提的摘要。
- **現在**　輸出的歷史仍只有空標籤。
- **應有**　歷史應包含補提內容。

### [P274](../../../tests/logic-1228/01-private-actions.test.ts#L81)　中　聊天資訊缺少隱藏思維鏈開關

[components/chat-reasoning-visibility-controller.tsx:102-115](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat-reasoning-visibility-controller.tsx#L102-L115) · [components/chat/chat-settings-panel.tsx:1691](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-settings-panel.tsx#L1691)

- **重現**　用當前私聊選單的實際文字執行開關插入函式。
- **現在**　找「自定義 CSS 樣式」，實際是「自訂 CSS 樣式」，插入 0 列。
- **應有**　插入一個可操作開關，定位避免依賴容易變動的文字。

### [P275](../../../tests/logic-1228/01-private-actions.test.ts#L97)　中　冷場規則滿百後新增靜默遺失

[lib/idle-reconnect-storage.ts:53-62](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/idle-reconnect-storage.ts#L53-L62) · [components/chat/user-profile-panel.tsx:1314-1321](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1314-L1321)

- **重現**　連續儲存 101 個不同角色的規則。
- **現在**　最後一條沒有留在本機且無失敗訊號，呼叫端繼續預約。
- **應有**　提示已滿並停止預約，或保存新增規則。

### [P276](../../../tests/logic-1228/01-private-actions.test.ts#L101)　低　冷場重複零時戳連算兩次

[lib/idle-reconnect-storage.ts:69-77](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/idle-reconnect-storage.ts#L69-L77)

- **重現**　同一規則兩次提供時間戳 0。
- **現在**　計數變成 2。
- **應有**　拒絕或依時間去重。

### [P277](../../../tests/logic-1228/01-private-profile.test.ts#L112)　中　沉默未滿一分鐘仍建規則

[components/chat/user-profile-panel.tsx:1295-1303](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1295-L1303) · [components/chat/user-profile-panel.tsx:1605-1631](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1605-L1631)

- **重現**　選沉默模式，填 0.1 分鐘建立。
- **現在**　建立一分鐘規則，最小值提示永遠走不到。
- **應有**　先比原始時長，拒絕不足一分鐘。

### [P278](../../../tests/logic-1228/01-private-profile.test.ts#L115)　中　超過 72 小時被進位掩蓋

[components/chat/user-profile-panel.tsx:1298-1302](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1298-L1302)

- **重現**　輸入 4320.4 分鐘。
- **現在**　取整到 4320 後通過。
- **應有**　先檢查實際上限。

### [P279](../../../tests/logic-1228/01-private-profile.test.ts#L118)　低　沉默成功提示與規則相差 24 秒

[components/chat/user-profile-panel.tsx:1298-1321](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1298-L1321) · [components/chat/user-profile-panel.tsx:1646-1655](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1646-L1655)

- **重現**　模擬預約成功，填 1.6 分鐘。
- **現在**　提示 1.6，紀錄為 2。
- **應有**　同一時間基準顯示，或拒絕精度不符的數字。

### [P280](../../../tests/logic-1228/01-private-profile.test.ts#L128)　高　固定訊息取代後留下兩個預約鍵

[components/chat/user-profile-panel.tsx:1339-1359](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1339-L1359) · [lib/timed-wake-storage.ts:40-47](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/timed-wake-storage.ts#L40-L47) · [lib/push-bailout-client.ts:581-600](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L581-L600)

- **重現**　同一角色先建 5 分鐘再建 10 分鐘，依請求鍵記錄未撤單。
- **現在**　本機剩 1，預約仍有 2。
- **應有**　只留新的一筆。

### [P281](../../../tests/logic-1228/01-private-profile.test.ts#L132)　高　新沉默規則沒有清掉舊規則的預約

[components/chat/user-profile-panel.tsx:1305-1321](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1305-L1321) · [lib/push-bailout-client.ts:500-514](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L500-L514) · [lib/push-bailout-client.ts:540-546](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L540-L546)

- **重現**　同角色依序建 5、10 分鐘，連延遲清理也跑完。
- **現在**　新 ID 的前綴清不掉舊 ID，兩鍵並存。
- **應有**　更換後只保留新規則的任務。

### [P282](../../../tests/logic-1228/01-private-profile.test.ts#L136)　中　改了安靜時段，重新預約仍留舊單

[lib/push-bailout-client.ts:556-564](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L556-L564) · [lib/push-bailout-client.ts:705-707](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L705-L707)

- **重現**　21點59先約兩小時後聯絡，再存 23 至 08 安靜時段並重跑該單的預約。
- **現在**　回報已落入安靜時段，但沒有取消上一筆。
- **應有**　讓舊單也遵從新設定。

### [P283](../../../tests/logic-1228/01-private-profile.test.ts#L142)　中　加上寬限期使預約進入安靜時段

[lib/push-bailout-client.ts:561-562](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L561-L562) · [lib/push-bailout-client.ts:581-585](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L581-L585)

- **重現**　21點59分50秒設定 60 分鐘後聯絡，23 點起安靜。
- **現在**　送出的執行時間約 23點00分05秒。
- **應有**　用實際預約時間判斷。

### [P284](../../../tests/logic-1228/01-private-profile.test.ts#L146)　高　刪除定時後舊快照仍發出預約

[lib/push-bailout-client.ts:568-585](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L568-L585) · [components/chat/user-profile-panel.tsx:1363-1367](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1363-L1367)

- **重現**　重掛時讓組裝暫停，刪本機排程及預約，再放行。
- **現在**　先 DELETE 後 POST，該鍵又存在。
- **應有**　送出前重驗排程，已刪就停止。

### [P285](../../../tests/logic-1228/01-private-profile.test.ts#L153)　中　預約失敗也耗掉來電機會

[lib/push-bailout-client.ts:66-80](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L66-L80) · [lib/push-bailout-client.ts:573-581](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L573-L581)

- **重現**　預約拒絕後用同一資料重試並成功，比對兩份請求。
- **現在**　失敗的請求含來電選項，成功時被 20 小時限制移除。
- **應有**　以成功掛單為頻控基準。

### [P286](../../../tests/logic-1228/01-private-profile.test.ts#L159)　中　離線追發給角色負秒數

[lib/push-bailout-client.ts:247-271](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-bailout-client.ts#L247-L271)

- **重現**　使用者發話兩秒後追問，六秒後使用者回覆，再為下一次追發組裝。
- **現在**　上輪補入約 -6 秒。
- **應有**　以上輪當時最近的使用者訊息計算，或略過舊輪。

### [P287](../../../tests/logic-1228/01-private-profile.test.ts#L164)　低　不合法的安靜時段仍生效

[lib/push-client.ts:37-57](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-client.ts#L37-L57)

- **重現**　經儲存函式寫入 22點75分到 08點，查 23點45。
- **現在**　算在安靜時段內。
- **應有**　依函式約定將無效值視為未開。原生時間輸入框未必能輸入此值。

### [P288](../../../tests/logic-1228/01-private-profile.test.ts#L173)　中　退訂失敗回成功

[lib/push-client.ts:301-328](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/push-client.ts#L301-L328) · [components/chat/user-profile-panel.tsx:1267-1272](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L1267-L1272)

- **重現**　模擬裝置仍有訂閱，網路刪除失敗，瀏覽器退訂回 false。
- **現在**　退訂函式回成功。
- **應有**　提示未能確認關閉並容許重試。

### [P289](../../../tests/logic-1228/01-private-profile.test.ts#L178)　中　現實設定的反義句被當成重複

[lib/real-world/chat-hint.ts:28-38](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/chat-hint.ts#L28-L38)

- **重現**　系統已有「今天不可以見面。」，送「可以見面。」進行去重。
- **現在**　設定行被移除。
- **應有**　按完整句去重。這裡測輸入到函式的句子。

### [P290](../../../tests/logic-1228/01-private-profile.test.ts#L194)　中　較慢的資料夾覆蓋後選的目錄

[components/chat/character-computer-page.tsx:57-72](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/character-computer-page.tsx#L57-L72) · [components/chat/character-computer-page.tsx:155-158](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/character-computer-page.tsx#L155-L158)

- **重現**　連點 A、B，B 先回。
- **現在**　最後標題為 A。
- **應有**　留在 B。

### [P291](../../../tests/logic-1228/01-private-profile.test.ts#L199)　高　預覽舊檔卻從新路徑下載

[components/chat/character-computer-page.tsx:105-122](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/character-computer-page.tsx#L105-L122) · [components/chat/character-computer-page.tsx:216-219](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/character-computer-page.tsx#L216-L219)

- **重現**　點根目錄 n.txt，讀取中進 B，舊預覽回來按儲存。
- **現在**　要求下載 /B/n.txt。
- **應有**　儲存原檔或切換時作廢過期預覽。

### [P292](../../../tests/logic-1228/01-private-profile.test.ts#L205)　低　一起聽隱藏後仍每秒刷新

[components/chat/listen-together-chip.tsx:23-35](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/listen-together-chip.tsx#L23-L35)

- **重現**　打開一起聽後暫停播放，重繪並數計時器。
- **現在**　畫面已空仍有一個週期更新。
- **應有**　面板不顯示時停止刷新。

### [P293](../../../tests/logic-1228/01-private-profile.test.ts#L215)　中　主頁慢頭像覆蓋後選圖

[components/chat/user-profile-panel.tsx:204-219](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L204-L219) · [components/chat/user-profile-panel.tsx:306-315](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/user-profile-panel.tsx#L306-L315)

- **重現**　先選 A 再選 B，B 先完成。
- **現在**　最後儲存 A。
- **應有**　保留最後所選 B。

### [P294](../../../tests/logic-1228/01-private-invites.test.ts#L88)　中　23:59 接受後無有效日程

[lib/float-invites.ts:219-239](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L219-L239) · [lib/calendar-utils.ts:130-134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/calendar-utils.ts#L130-L134) · [lib/calendar-storage.ts:146-155](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/calendar-storage.ts#L146-L155)

- **重現**　答應開始於 23:59 的邀請，用正式日期範圍檢查寫入參數。
- **現在**　開始和結束同為 23:59，被日曆讀取規則排除。
- **應有**　拒絕無法儲存的時間或正確處理跨日。

### [P295](../../../tests/logic-1228/01-private-invites.test.ts#L92)　高　日曆寫入失敗還說約好了

[lib/float-invites.ts:219-245](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L219-L245)

- **重現**　答應時讓日曆拋出寫入錯誤。
- **現在**　仍存 accepted，送出約好提示。
- **應有**　停在可重試狀態並明示日曆失敗。

### [P296](../../../tests/logic-1228/01-private-invites.test.ts#L96)　中　多年前的待回邀請還能接受

[lib/float-invites.ts:219-245](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L219-L245) · [components/chat/float-invite-card.tsx:32-39](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/float-invite-card.tsx#L32-L39)

- **重現**　對 2000 年的 pending 卡按答應。
- **現在**　新增過去的行程。
- **應有**　標示已過期，請重新約定。

### [P297](../../../tests/logic-1228/01-private-invites.test.ts#L103)　低　時間尾巴被丟掉

[lib/float-invites.ts:182-199](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L182-L199)

- **重現**　給 when 欄 2024-02-29 19:599。
- **現在**　接受為 19:59。
- **應有**　拒絕格式錯誤。

### [P298](../../../tests/logic-1228/01-private-invites.test.ts#L106)　低　全形三點半讀不出

[lib/spoken-time.ts:12-16](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/spoken-time.ts#L12-L16) · [lib/spoken-time.ts:31-45](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/spoken-time.ts#L31-L45)

- **重現**　解析明天下午３點半到。
- **現在**　回 null。
- **應有**　同半形，得到 15:30。

### [P299](../../../tests/logic-1228/01-private-invites.test.ts#L109)　中　邀約話語和卡片不同時

[lib/float-invites.ts:181-202](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L181-L202) · [lib/float-invites.ts:312-314](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L312-L314)

- **重現**　明確寫晚上八點見，when 給 18:00。
- **現在**　兩種說法原樣通過。
- **應有**　能確定兩者矛盾時勿建立。

### [P300](../../../tests/logic-1228/01-private-invites.test.ts#L116)　中　平行世界會要求出門見面

[lib/float-invites.ts:64-69](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L64-L69) · [lib/float-invites.ts:296-303](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L296-L303) · [lib/real-world/relationship.ts:25-37](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/relationship.ts#L25-L37) · [lib/world-setting-priority.ts:30-39](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/world-setting-priority.ts#L30-L39)

- **重現**　角色選平行世界，不另指定見面方式，讓邀請骰選中。
- **現在**　私聊見面門檻為否，主動邀約卻要求約 U 出門走走。
- **應有**　使用相同世界觀限制。

### [P301](../../../tests/logic-1228/01-private-invites.test.ts#L120)　中　邀請關閉後仍送出

[lib/float-invites.ts:326-349](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L326-L349) · [lib/float-invites.ts:372-389](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/float-invites.ts#L372-L389)

- **重現**　開始生成，關掉該角色邀請，讓有效答案回來。
- **現在**　仍寫出一則邀請。
- **應有**　投遞前確認仍有啟用。

### [P302](../../../tests/logic-1228/01-private-invites.test.ts#L125)　中　否認戀愛卻被判成交往

[lib/real-world/relationship.ts:7-9](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/relationship.ts#L7-L9) · [lib/real-world/relationship.ts:53-59](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/real-world/relationship.ts#L53-L59)

- **重現**　關係備註「只是同事，沒有交往」。
- **現在**　關係判斷回 true。
- **應有**　不能單憑被否定的關鍵字判成戀人。

### [P303](../../../tests/logic-1228/01-private-invites.test.ts#L133)　低　邀約間隔全形數字無效

[components/chat/float-invite-section.tsx:60-65](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/float-invite-section.tsx#L60-L65) · [components/chat/float-invite-section.tsx:93-104](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/float-invite-section.tsx#L93-L104)

- **重現**　輸入１２，離開欄位。
- **現在**　仍是預設 5。
- **應有**　存 12。

### [P304](../../../tests/logic-1228/01-private-invites.test.ts#L134)　低　負號刪掉變八天

[components/chat/float-invite-section.tsx:60-65](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/float-invite-section.tsx#L60-L65) · [components/chat/float-invite-section.tsx:93-104](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/float-invite-section.tsx#L93-L104)

- **重現**　貼 -8，失焦。
- **現在**　存 8。
- **應有**　提示或依下限整理。

### [P305](../../../tests/logic-1228/01-private-invites.test.ts#L153)　中　此刻仍取撤回的狀態值

[lib/now-moment.ts:113-121](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L113-L121) · [lib/now-moment.ts:292-300](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L292-L300)

- **重現**　唯一的焦慮 90 來自已撤回角色訊息。
- **現在**　仍被取為最新值。
- **應有**　取可見的上一筆或留空。

### [P306](../../../tests/logic-1228/01-private-invites.test.ts#L157)　高　隱藏工具呼叫進入此刻的對話

[lib/now-moment.ts:134-143](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L134-L143) · [lib/now-moment.ts:265-270](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L265-L270) · [lib/now-moment.ts:295-306](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L295-L306) · [components/chat/chat-room.tsx:3510-3527](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3510-L3527)

- **重現**　最近只有隱藏的 assistant tool_call，打開此刻。
- **現在**　標記內容送入最近幾句。
- **應有**　如聊天室略過工具流程。

### [P307](../../../tests/logic-1228/01-private-invites.test.ts#L161)　中　未來線下時間被當剛見過

[lib/now-moment.ts:38-42](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L38-L42)

- **重現**　當下 1000，線下時間 2000，可見面且沒有聊天。
- **現在**　回 meet。
- **應有**　排除未來事件。

### [P308](../../../tests/logic-1228/01-private-invites.test.ts#L164)　中　睡眠中仍使用正在聊天的舊句

[lib/now-moment.ts:221-247](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L221-L247)

- **重現**　以同一末則訊息和行程先生成，再設睡眠延後重開。
- **現在**　仍讀原快取，沒有檢查延後狀態。
- **應有**　睡眠或忙碌變化時重新取值。

### [P309](../../../tests/logic-1228/01-private-invites.test.ts#L169)　低　時鐘回撥使舊句延長有效

[lib/now-moment.ts:99-107](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L99-L107)

- **重現**　現在為 0，放入時間戳 90000000 的快取。
- **現在**　時間差為負仍命中。
- **應有**　過期或來自未來的快取失效。

### [P310](../../../tests/logic-1228/01-private-invites.test.ts#L173)　低　心情表情被切半

[lib/now-moment.ts:183-190](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/now-moment.ts#L183-L190)

- **重現**　心情 39 個中文字後加一個笑臉。
- **現在**　輸出含半個 UTF-16 字元。
- **應有**　按完整字元截斷。

### [P311](../../../tests/logic-1228/01-private-invites.test.ts#L177)　中　此刻重開被首輪晚回覆蓋

[components/chat/now-moment-chip.tsx:68-80](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/now-moment-chip.tsx#L68-L80)

- **重現**　同一角色開啟、關閉、再開啟，第二次先完成。
- **現在**　最後顯示第一筆 A。
- **應有**　留最新的 B。

### [P312](../../../tests/logic-1228/01-private-invites.test.ts#L203)　高　一起看把工具指令畫在小聊天欄

[components/chat/chat-room.tsx:370-374](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L370-L374) · [components/chat/chat-room.tsx:3510-3527](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3510-L3527) · [components/chat/chat-room.tsx:7323-7328](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L7323-L7328) · [components/chat/watch-together-view.tsx:201-211](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/watch-together-view.tsx#L201-L211) · [components/chat/watch-together-view.tsx:369-376](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/watch-together-view.tsx#L369-L376)

- **重現**　把隱藏的 assistant tool_call 放在訊息末尾開啟一起看。
- **現在**　工具文字直接出現在 JSX。
- **應有**　與主聊天室共用顯示規則。

### [P313](../../../tests/logic-1228/01-private-invites.test.ts#L206)　低　校正 00:99 當 01:39

[components/chat/watch-together-view.tsx:259-267](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/watch-together-view.tsx#L259-L267)

- **重現**　在 B 站影片校正時間輸入 00:99 按 Enter。
- **現在**　提示詞改為 01:39。
- **應有**　拒絕超過 59 的秒數。

### [P314](../../../tests/logic-1228/01-private-invites.test.ts#L210)　低　起播時間溢出

[lib/watch-together.ts:37-42](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/watch-together.ts#L37-L42) · [lib/watch-together.ts:65-71](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/watch-together.ts#L65-L71)

- **重現**　網址 t 給四百位數。
- **現在**　解析為 Infinity。
- **應有**　拒絕或退回有限值。

### [P315](../../../tests/logic-1228/01-private-invites.test.ts#L213)　低　B 站錯號截成有效號

[lib/watch-together.ts:65-71](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/watch-together.ts#L65-L71)

- **重現**　合法 BV 號尾再加一位英文字母。
- **現在**　保留前十二碼並接受。
- **應有**　拒絕無法辨識的完整編號。

### [P316](../../../tests/logic-1228/01-private-invites.test.ts#L216)　低　一起看單行字幕提前顯示下一幕

[lib/watch-together.ts:171-182](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/watch-together.ts#L171-L182) · [components/chat/watch-together-view.tsx:270-271](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/watch-together-view.tsx#L270-L271)

- **重現**　暫停在十秒，十秒和十二秒各有一句，呼叫畫面的單行取詞。
- **現在**　取十二秒的下一幕。
- **應有**　取目前已播到的最後一句。

### [P317](../../../tests/logic-1228/01-private-invites.test.ts#L219)　中　沒有第二集也讀第一集字幕

[lib/watch-captions.ts:198-212](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/watch-captions.ts#L198-L212)

- **重現**　以替身回一集資料，指定第二集。
- **現在**　改用主 cid 並取得第一集字幕。
- **應有**　指定分集不存在要留空或提示。

### [P318](../../../tests/logic-1228/01-private-invites.test.ts#L240)　中　等待查手機時關閉仍跳出分享

[components/chat/peek-phone-section.tsx:147-164](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/peek-phone-section.tsx#L147-L164) · [components/chat/peek-phone-section.tsx:180-190](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/peek-phone-section.tsx#L180-L190) · [components/chat/peek-phone-section.tsx:242-252](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/peek-phone-section.tsx#L242-L252)

- **重現**　開始分享，回應前按開關關閉，再讓內容返回。
- **現在**　已關閉仍產生 live 面板。
- **應有**　取消未完成展示，避免繼續播放。

### [P319](../../../tests/logic-1228/01-private-shared.test.ts#L71)　高　停止助手仍繼續下一個工具

[lib/mascot-chat-store.ts:496-499](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts#L496-L499) · [lib/mascot-chat-store.ts:676-721](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts#L676-L721)

- **重現**　同輪兩個動作，第一個執行時按停止。
- **現在**　仍呼叫第二個替身。
- **應有**　停止後不再派新動作。

### [P320](../../../tests/logic-1228/01-private-shared.test.ts#L75)　中　中斷後卡片一直顯示執行中

[lib/mascot-chat-store.ts:592-609](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts#L592-L609) · [lib/mascot-chat-store.ts:730-745](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts#L730-L745) · [components/chat/mascot-chat-room.tsx:1125-1132](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/mascot-chat-room.tsx#L1125-L1132)

- **重現**　串流先開始工具，停止後請求以 AbortError 結束。
- **現在**　思考已結束，仍有未完成工具卡。
- **應有**　移除暫時卡或顯示已停止。

### [P324](../../../tests/logic-1228/01-private-shared.test.ts#L93)　中　50 筆截斷留下孤立工具結果

[lib/mascot-chat-store.ts:123-125](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts#L123-L125) · [lib/mascot-chat-store.ts:300-306](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts#L300-L306)

- **重現**　放工具呼叫、結果，後接 49 則。
- **現在**　最前一則是沒有呼叫的結果。
- **應有**　按完整工具輪次修剪。

### [P325](../../../tests/logic-1228/01-private-shared.test.ts#L98)　高　重用工具編號會跨輪刪除

[lib/mascot-chat-store.ts:226-253](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mascot-chat-store.ts#L226-L253)

- **重現**　兩個不同回合都用編號 a，刪第一輪結果。
- **現在**　兩輪的呼叫及結果一起消失。
- **應有**　只移除對應回合。

### [P326](../../../tests/logic-1228/01-private-shared.test.ts#L121)　中　負餘額仍新增卡

[components/chat/wallet-panel.tsx:253-270](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/wallet-panel.tsx#L253-L270) · [lib/wallet-storage.ts:20-24](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/wallet-storage.ts#L20-L24) · [lib/wallet-storage.ts:223-234](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/wallet-storage.ts#L223-L234)

- **重現**　新增卡填 -7 按確認。
- **現在**　關閉面板，新增零額卡。
- **應有**　提示輸入有誤並留在原欄位。

### [P327](../../../tests/logic-1228/01-private-shared.test.ts#L124)　中　新卡半分與共用金額不同

[components/chat/wallet-panel.tsx:253-260](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/wallet-panel.tsx#L253-L260) · [lib/wallet-storage.ts:20-24](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/wallet-storage.ts#L20-L24) · [lib/number-draft.ts:48-58](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/number-draft.ts#L48-L58)

- **重現**　初始餘額輸入 1.005。
- **現在**　共用金額 1.01，新卡 1。
- **應有**　依同一規則進位或拒收額外位數。

### [P328](../../../tests/logic-1228/01-private-shared.test.ts#L128)　高　原卡刪除後金額轉給別張卡

[components/chat/wallet-panel.tsx:133-154](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/wallet-panel.tsx#L133-L154) · [components/chat/wallet-panel.tsx:233-239](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/wallet-panel.tsx#L233-L239) · [components/chat/wallet-panel.tsx:495-507](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/wallet-panel.tsx#L495-L507)

- **重現**　A 鎖定轉入 37，確認前由另一處刪 A，再確認。
- **現在**　剩下的預設卡收到 37。
- **應有**　中止並重新確認對象。

### [P329](../../../tests/logic-1228/01-private-shared.test.ts#L134)　高　大額卡扣款成功，餘額不減

[lib/wallet-storage.ts:379-412](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/wallet-storage.ts#L379-L412)

- **重現**　以 10 的 16 次方為初始餘額，轉出 1。
- **現在**　成功且餘額不變。
- **應有**　超過可安全計算範圍就拒絕。

### [P330](../../../tests/logic-1228/01-private-shared.test.ts#L157)　中　圖片解碼中可提早發表

[components/chat/moments-compose.tsx:103-127](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L103-L127) · [components/chat/moments-compose.tsx:201-203](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L201-L203)

- **重現**　輸入正文後選圖，解碼尚未完成時檢查發表。
- **現在**　按鈕仍可用。
- **應有**　選圖起先停用，失敗則說明。

### [P331](../../../tests/logic-1228/01-private-shared.test.ts#L160)　高　已移除的照片仍被貼文帶出

[components/chat/moments-compose.tsx:124-134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L124-L134) · [components/chat/moments-compose.tsx:147-152](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L147-L152) · [components/chat/moments-compose.tsx:183-191](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L183-L191)

- **重現**　預覽出現後移除照片，讓舊寫入成功後發表。
- **現在**　無預覽仍送出被移除的資產網址。
- **應有**　移除後不再附檔。

### [P332](../../../tests/logic-1228/01-private-shared.test.ts#L164)　高　預覽 B 卻能送出 A

[components/chat/moments-compose.tsx:124-134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L124-L134) · [components/chat/moments-compose.tsx:147-152](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L147-L152) · [components/chat/moments-compose.tsx:201-203](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/moments-compose.tsx#L201-L203)

- **重現**　移除 A 換 B，B 預覽出現後只有 A 儲存完成。
- **現在**　發表已啟用，記住的附件仍是 A。
- **應有**　只接受最後一次選圖的完成結果。

### [P333](../../../tests/logic-1228/01-private-signal.test.ts#L33)　低　心情基調只看第一位

[lib/mood-tracker.ts:66-72](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L66-L72)

- **重現**　給基調 12。
- **現在**　取 1。
- **應有**　拒絕或按範圍處理整個數。

### [P334](../../../tests/logic-1228/01-private-signal.test.ts#L36)　高　心情把隱藏工具呼叫當角色台詞

[lib/mood-tracker.ts:79-94](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L79-L94) · [lib/mood-tracker.ts:109-113](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L109-L113) · [components/chat/chat-room.tsx:3510-3526](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3510-L3526)

- **重現**　隱藏工具指令後正常回答，開始評估。
- **現在**　最近對話含隱藏原文。
- **應有**　只用實際對話。

### [P335](../../../tests/logic-1228/01-private-signal.test.ts#L39)　中　隱藏指令影響心情查記憶

[lib/mood-tracker.ts:79-80](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L79-L80) · [lib/mood-tracker.ts:95-98](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L95-L98)

- **重現**　同樣的歷史，記錄交給長期記憶選材的查詢。
- **現在**　包含工具文字。
- **應有**　搜尋只放可讀的句子。

### [P336](../../../tests/logic-1228/01-private-signal.test.ts#L42)　中　評估慢回時寫回已刪訊息

[lib/mood-tracker.ts:109-119](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L109-L119)

- **重現**　等待評估時刪除對話內容。
- **現在**　完成仍把已刪 ID 記為最新。
- **應有**　失效結果不再寫入。

### [P337](../../../tests/logic-1228/01-private-signal.test.ts#L47)　低　沒有新基調也改動心情

[lib/mood-tracker.ts:87-89](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L87-L89) · [lib/mood-tracker.ts:114-119](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L114-L119)

- **重現**　第一輪給 1，第二輪只寫冷淡為無。
- **現在**　原 0.4 漂移到 0.2。
- **應有**　缺欄時延用原值，不要再進位。

### [P338](../../../tests/logic-1228/01-private-signal.test.ts#L52)　低　時鐘回撥引入未來心情

[lib/mood-tracker.ts:127-134](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/mood-tracker.ts#L127-L134)

- **重現**　目前時間 0，讀更新時間 90000000。
- **現在**　加入心情很好。
- **應有**　不帶來自未來的結果。

### [P339](../../../tests/logic-1228/01-private-signal.test.ts#L61)　低　未來日期候選列入過去的本週一

[lib/date-anchors.ts:26-37](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/date-anchors.ts#L26-L37)

- **重現**　3 月 1 日週五解析這週一。
- **現在**　回 2 月 26 日。
- **應有**　如絕對日期路徑排除過去日期。

### [P340](../../../tests/logic-1228/01-private-signal.test.ts#L64)　低　完整連字號日期漏掉

[lib/date-anchors.ts:23-24](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/date-anchors.ts#L23-L24) · [lib/date-anchors.ts:38-46](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/date-anchors.ts#L38-L46)

- **重現**　跨年解析 2025-01-02。
- **現在**　無日期。
- **應有**　取得 1 月 2 日。

### [P341](../../../tests/logic-1228/01-private-signal.test.ts#L67)　中　評分誤成日期錨點

[lib/date-anchors.ts:23-24](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/date-anchors.ts#L23-L24) · [lib/date-anchors.ts:38-46](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/date-anchors.ts#L38-L46)

- **重現**　三月說「這部片我打 8/10 分」。
- **現在**　取得 8 月 10 日。
- **應有**　跳過明確的評分。

### [P342](../../../tests/logic-1228/01-private-signal.test.ts#L75)　低　關閉時間後虛擬曆仍在

[lib/prompt-time.ts:49-60](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/prompt-time.ts#L49-L60) · [lib/prompt-time.ts:77-93](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/prompt-time.ts#L77-L93)

- **重現**　以虛擬曆產生私聊事件標籤後移除時間。
- **現在**　仍有星年和時間。
- **應有**　只保留私聊標籤。

### [P343](../../../tests/logic-1228/01-private-signal.test.ts#L85)　高　代付兩個編號相衝時兩張訂單都改

[lib/shopping-payment-request.ts:151-180](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-payment-request.ts#L151-L180) · [components/chat/chat-room.tsx:2496-2502](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L2496-L2502)

- **重現**　結算參數同時給 A 訂單和 B 的請求 ID。
- **現在**　兩筆都變已代付。
- **應有**　拒絕矛盾編號，不能改兩筆。

### [P344](../../../tests/logic-1228/01-private-signal.test.ts#L89)　高　遲到拒絕覆蓋成功代付

[lib/shopping-payment-request.ts:161-193](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-payment-request.ts#L161-L193)

- **重現**　同一代付先接受再拒絕。
- **現在**　已付款被改成拒絕。
- **應有**　已完成狀態不可由舊回覆推翻。

### [P345](../../../tests/logic-1228/01-private-signal.test.ts#L93)　高　已取消的代付可以重新成功

[lib/shopping-payment-request.ts:161-178](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-payment-request.ts#L161-L178)

- **重現**　對已取消代付的資料執行舊接受。
- **現在**　改為角色代付成功。
- **應有**　只結算等待中的請求。

### [P346](../../../tests/logic-1228/01-private-signal.test.ts#L97)　中　代付歷史半分進位錯誤

[lib/shopping-payment-request.ts:131-145](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/shopping-payment-request.ts#L131-L145)

- **重現**　歷史格式化 1.005。
- **現在**　顯示 1.00。
- **應有**　與輸入規則相同，1.01。

### [P347](../../../tests/logic-1228/01-private-signal.test.ts#L98)　中　只開網頁檢視卻要求先搜尋

[lib/tool-prompt.ts:16-31](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-prompt.ts#L16-L31) · [lib/tool-prompt.ts:35-48](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-prompt.ts#L35-L48)

- **重現**　只提供檢視網頁工具。
- **現在**　仍要求必須先用網頁搜尋。
- **應有**　只提示已開啟的能力。

### [P348](../../../tests/logic-1228/01-private-more.test.ts#L69)　低　兩句相同的回覆把猶豫套到前一句

[lib/pace-mark.ts:61-73](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/pace-mark.ts#L61-L73) · [lib/pace-mark.ts:87-100](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/pace-mark.ts#L87-L100)

- **重現**　第一句好，下一行是帶猶豫標記的好，按順序讀取節奏。
- **現在**　第一句拿到猶豫，第二句無標記。
- **應有**　保留原本是哪一次出現。

### [P349](../../../tests/logic-1228/01-private-more.test.ts#L76)　中　代回副本拿掉一整則使用者原文

[lib/pace-mark.ts:27-28](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/pace-mark.ts#L27-L28) · [lib/chat-engine.ts:3388](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3388) · [lib/chat-engine.ts:3536](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3536)

- **重現**　使用者貼以「### 傳訊息的節奏」開頭的文章，呼叫副本過濾函式。
- **現在**　輸出陣列為空。
- **應有**　只過濾引擎自己加的規則，保留她的文字。

### [P350](../../../tests/logic-1228/01-private-more.test.ts#L77)　中　使用者原文能誤開節奏過濾

[lib/pace-mark.ts:22-26](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/pace-mark.ts#L22-L26) · [lib/chat-engine.ts:1133-1138](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L1133-L1138)

- **重現**　沒有打字規則，歷史只有同名文章，將「[普通] 這是標題」交給相同判斷和清理函式。
- **現在**　被當作已要求標記，原有的普通標籤消失。
- **應有**　未要求節奏時保留原文。

### [P351](../../../tests/logic-1228/01-private-more.test.ts#L81)　中　正規式字元集裡的左括號讓量詞又失效

[lib/worldbook-keys.ts:2-14](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/worldbook-keys.ts#L2-L14) · [lib/llm-prompt-assembler.ts:1528-1530](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/llm-prompt-assembler.ts#L1528-L1530)

- **重現**　正規式 ^[(]a{1,3}$ 比對 (aa。
- **現在**　原生比對成功，世界書未啟動。
- **應有**　字元集內的左括號不改變巢狀深度。

### [P352](../../../tests/logic-1228/01-private-more.test.ts#L85)　中　信件 .5 天變五天

[lib/letter-tag.ts:25-29](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/letter-tag.ts#L25-L29) · [lib/letter-tag.ts:37-43](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/letter-tag.ts#L37-L43)

- **重現**　同一份寄信指令，分別填 .5 與 0.5。
- **現在**　前者 5 天，後者 1 天。
- **應有**　兩者一致取 1 天或明確拒絕缺位小數。

### [P353](../../../tests/logic-1228/01-private-more.test.ts#L89)　中　問包裹仍被判成問了信

[lib/letter-notices.ts:85-93](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/letter-notices.ts#L85-L93)

- **重現**　角色說「我寄給妳的包裹收到了嗎？」。
- **現在**　已提過信回傳真，去掉包裹後仍有另一條寄給妳的條件成立。
- **應有**　已明講在問包裹，不應消耗信件話題。

### [P354](../../../tests/logic-1228/01-private-more.test.ts#L90)　中　酒館正規式斜線內的逗號使一個條件變兩個

[lib/sillytavern-worldbook.ts:41-56](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/sillytavern-worldbook.ts#L41-L56) · [lib/worldbook-keys.ts:2-14](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/worldbook-keys.ts#L2-L14)

- **重現**　單一正規式鍵 /紅,藍/ 匯入，只聊紅。
- **現在**　已啟動。
- **應有**　保留原式中必須連著的紅、半形逗號和藍。

### [P355](../../../tests/logic-1228/01-private-more.test.ts#L141)　高　記憶去重吃掉小數點

[lib/tool-executor.ts:3080-3093](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3080-L3093) · [lib/tool-executor.ts:2972-2985](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2972-L2985)

- **重現**　先記每天跑 1.5 公里，再記每天跑 15 公里。
- **現在**　第二條被視為重複，只有一條。
- **應有**　保留數量的語意差異，能更新或存下新事實。

### [P356](../../../tests/logic-1228/01-private-more.test.ts#L144)　中　同一張記憶卡兩次確認會雙寫

[components/chat/chat-room.tsx:3603-3617](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/components/chat/chat-room.tsx#L3603-L3617) · [lib/tool-executor.ts:3095-3129](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3095-L3129) · [lib/tool-executor.ts:3148-3151](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3148-L3151)

- **重現**　同一份待同意請求在第一筆寫入前呼叫兩次同意。
- **現在**　記憶儲存收到兩筆不同編號的同文。
- **應有**　同一份確認只存一次。

### [P357](../../../tests/logic-1228/01-private-more.test.ts#L149)　中　記憶內容是物件時被存成無意義文字

[lib/tool-executor.ts:2948-2962](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2948-L2962) · [lib/tool-executor.ts:3111-3119](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3111-L3119)

- **重現**　把空物件交給自動寫入的 content。
- **現在**　儲存收到 [object Object]。
- **應有**　拒絕非文字欄並說明格式。

### [P358](../../../tests/logic-1228/01-private-more.test.ts#L152)　高　組合動作裡的記憶同意卡消失

[lib/tool-executor.ts:750-761](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L750-L761) · [lib/tool-executor.ts:775-787](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L775-L787) · [lib/tool-executor.ts:2996-3007](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2996-L3007) · [lib/memory-request-cards.ts:4-6](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/memory-request-cards.ts#L4-L6)

- **重現**　記憶設定需確認，組合動作只執行一步寫入生日。
- **現在**　回傳成功且文字說要確認，能產生的確認卡為 0 張，也沒有寫入。
- **應有**　保留待同意請求或明確拒絕不支援的組合。

### [P359](../../../tests/logic-1228/01-private-more.test.ts#L158)　中　空記憶被拒後仍要求寫歷史並續聊

[lib/tool-executor.ts:798-806](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L798-L806) · [lib/tool-executor.ts:2949-2959](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2949-L2959) · [lib/chat-engine.ts:3787-3798](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/chat-engine.ts#L3787-L3798)

- **重現**　傳入空白記憶，讀取對外回傳的兩個旗標。
- **現在**　兩個內部 false 都變 true。
- **應有**　保留這次失敗的停止與不寫歷史指示。未計量遠端請求。

### [P360](../../../tests/logic-1228/01-private-more.test.ts#L162)　中　損壞的動作參數靜默變成空物件

[lib/tool-executor.ts:408-418](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L408-L418) · [lib/tool-executor.ts:439-447](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L439-L447)

- **重現**　貼入有配對括號但 content 後缺值的寫入動作。
- **現在**　解析出一個空參數動作，從原文移除。
- **應有**　保留解析錯誤資訊，不交給執行器。

### [P361](../../../tests/logic-1228/01-private-more.test.ts#L168)　中　指定 REST 套件名新增卻找不到

[lib/tool-executor.ts:1288-1295](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1288-L1295) · [lib/tool-executor.ts:1303-1311](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1303-L1311) · [lib/tool-executor.ts:1714-1719](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1714-L1719)

- **重現**　已有 AI 套件，依說明只給 packageName，工具名另取。
- **現在**　用動作名找套件，沒有存入。
- **應有**　按指定套件名建立。

### [P362](../../../tests/logic-1228/01-private-more.test.ts#L171)　中　組合工具同樣忽略指定套件名

[lib/tool-executor.ts:1364-1386](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1364-L1386) · [lib/tool-executor.ts:1574-1581](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1574-L1581)

- **重現**　給現有 AI 套件名稱和不同的組合動作名。
- **現在**　儲存未收到新工具。
- **應有**　工具和套件各用自己的名稱。

### [P363](../../../tests/logic-1228/01-private-more.test.ts#L174)　中　文字 false 建立出啟用中的工具

[lib/tool-executor.ts:1243-1245](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1243-L1245) · [lib/tool-executor.ts:1728-1733](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1728-L1733)

- **重現**　新增 REST 動作時傳字串 false。
- **現在**　enabled 為真。
- **應有**　拒絕型別或明確轉成關閉。

### [P364](../../../tests/logic-1228/01-private-more.test.ts#L177)　中　零步驟組合可新增成功，執行必失敗

[lib/tool-executor.ts:1440-1449](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1440-L1449) · [lib/tool-executor.ts:1574-1597](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1574-L1597) · [lib/tool-executor.ts:718-720](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L718-L720)

- **重現**　指定套件編號和空 steps 新增。
- **現在**　回傳新增成功且預設啟用。
- **應有**　在設定時就提示沒有可執行步驟。

### [P365](../../../tests/logic-1228/01-private-more.test.ts#L181)　高　聊天取消日程會代刪另一場會議

[lib/tool-executor.ts:2137-2149](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2137-L2149) · [lib/tool-executor.ts:2155-2162](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2155-L2162) · [lib/tool-executor.ts:2055-2061](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2055-L2061)

- **重現**　傳不存在的日程編號和關鍵字會議，另有同名活動。
- **現在**　刪除函式收到另一筆的編號。
- **應有**　已有明確編號卻找不到就停止。

### [P366](../../../tests/logic-1228/01-private-more.test.ts#L184)　高　不存在的閏日被當成不限日期

[lib/tool-executor.ts:2119-2129](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2119-L2129) · [lib/tool-executor.ts:2137-2141](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2137-L2141) · [lib/tool-executor.ts:2155-2162](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2155-L2162)

- **重現**　要求取消 2025-02-29 會議，今天有同名活動。
- **現在**　刪除函式收到今天的編號。
- **應有**　日期不合法時拒絕，不放寬搜尋。

### [P367](../../../tests/logic-1228/01-private-more.test.ts#L187)　高　跨週改期失敗時已經先刪原件

[lib/tool-executor.ts:2028-2045](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2028-L2045)

- **重現**　將 2024-12-31 改為 2025-01-07，令寫入丟出例外。
- **現在**　工具回報失敗，已呼叫原週刪除且未補回。
- **應有**　先確保新資料可儲存，失敗時保有原件。

### [P368](../../../tests/logic-1228/01-private-more.test.ts#L192)　中　一週行程被截斷在 JSON 字串中間

[lib/tool-executor.ts:290-293](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L290-L293) · [lib/tool-executor.ts:1975-1990](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L1975-L1990)

- **重現**　當週放 18 個短標題行程後執行檢視。
- **現在**　回報成功，但在第 2000 個字元截斷，解析失敗。
- **應有**　保留完整項目並標明剩餘筆數。

### [P369](../../../tests/logic-1228/01-private-more.test.ts#L197)　低　標題是圖片但附件變成普通檔案

[lib/tool-executor.ts:2335-2339](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2335-L2339) · [lib/tool-executor.ts:2372-2379](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2372-L2379)

- **重現**　指定標題照片.png 和無副檔名的媒體參照，不給類別。
- **現在**　推斷為 file。
- **應有**　網址沒有副檔名時採用標題後綴。

### [P370](../../../tests/logic-1228/01-private-more.test.ts#L201)　中　播放器回報失敗，動作卻成功

[lib/tool-executor.ts:2380-2390](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2380-L2390) · [lib/tool-executor.ts:2501-2509](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2501-L2509)

- **重現**　用回傳 ok 為假且訊息為未能播放的播放器替身。
- **現在**　通知說不能播放，結果 success 為真。
- **應有**　內外狀態一致。

### [P371](../../../tests/logic-1228/01-private-more.test.ts#L205)　中　文字 false 讓播放佇列收到取代及啟播

[lib/tool-executor.ts:2514-2519](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2514-L2519) · [lib/tool-executor.ts:2536-2542](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2536-L2542)

- **重現**　模擬本機一筆，replace 及 playFirst 都傳字串 false。
- **現在**　傳給播放器的兩個值都為真。
- **應有**　拒絕錯誤型別或保留兩個關閉值。

### [P372](../../../tests/logic-1228/01-private-more.test.ts#L209)　中　負分鐘排成一分鐘後主動聯絡

[lib/tool-executor.ts:2731-2736](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2731-L2736) · [lib/tool-executor.ts:3050-3065](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3050-L3065)

- **重現**　主動聯絡傳 -5 分鐘和有效目的。
- **現在**　排程函式收到一筆 1 分鐘預約。
- **應有**　依工具說明拒絕非正數。

### [P373](../../../tests/logic-1228/01-private-more.test.ts#L212)　中　全形半小時被改成十五分鐘

[lib/tool-executor.ts:2731-2736](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L2731-L2736) · [lib/tool-executor.ts:3050-3065](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3050-L3065)

- **重現**　傳全形 ３０ 分鐘。
- **現在**　排程收到 15。
- **應有**　轉成 30 或要求修正輸入。

### [P374](../../../tests/logic-1228/01-private-more.test.ts#L215)　低　小紅書短網址漏走專屬解析

[lib/tool-executor.ts:3608-3612](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3608-L3612) · [lib/tool-executor.ts:3983-3987](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3983-L3987) · [lib/tool-executor.ts:3999-4006](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L3999-L4006)

- **重現**　對 https://xhslink.com/demo 執行網址分類。
- **現在**　回傳 false，只有帶子網域的形式才符合這個條件。
- **應有**　裸網域也能識別。未發網路請求。

### [P375](../../../tests/logic-1228/01-private-more.test.ts#L218)　中　成功的空回應在角色提示詞變未知錯誤

[lib/tool-executor.ts:5355-5362](https://github.com/kess-float-phone/momo.float.phone2/blob/97d4c39d5ff9a70a2a88d350e26416382d652927/lib/tool-executor.ts#L5355-L5362)

- **重現**　將 success 為真、data 空字串的單筆工具結果格式化。
- **現在**　產生未知錯誤標記。
- **應有**　告知執行成功且沒有回傳正文。

## 懷疑（未列入失敗數）

- P23、P35 以兩個本機寫入者或事件模擬共用儲存。瀏覽器兩個真實分頁在背景回收後會遺失哪些內容，仍待真機確認。
- P80 只確認缺少結束事件。手動停止另有直接復位（chat-room.tsx 2976–3003），不能據此推論一定卡住。其他取消途徑與背景切回前景仍待實機確認。
- P56、P66 已驗到收到錯誤事件後仍被當成完整結果。沒有讓工具真正執行，也未證實特定服務會產生這個事件順序。
