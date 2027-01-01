# Float 第四輪｜iPhone 新手全站查核

[回到團隊驗收清單](https://github.com/kess-float-phone/momo.float.phone2/pull/396)　·　[受測版本 b36fb4d](https://github.com/kess-float-phone/momo.float.phone2/commit/b36fb4dbec969b41cecc8c7eb0c208af84c2f540)　·　[四頁與 Dock 的入口定義](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/desktop-config.ts#L68-L87)

**範圍已覆蓋 35 / 35 個預設桌面入口。** 補查上輪缺的應用市場、築境、工坊、資源集市、iOS 現實橋。新增 15 筆觀察，沿用編號 81–95，其中 81、82 建議最先複驗。沒有修改產品、真實帳號、玩家資料或正式服務。

- **先看記憶。** 現實橋的當下聊天有照指定人稱，但整理記憶時會把兩人反過來，旁白也會掛在人名下。另有一條顯示寫入成功、角色讀取卻是零筆的路徑。
- **再看第一次設定。** 剪貼簿拒絕時仍報成功。沒配好雲端時連空金鑰也能複製。工坊說明指向新手找不到的名稱。
- **保留半透明。** 桌布透色、日記本、信紙、在場的雜誌感和築境的深色工具列都保留。優先處理能看到底層筆畫的彈窗、小字與觸控範圍，見 91–93、95。沒有發現需要全站加厚遮罩的證據。

## 測試條件與界線

| 測法 | 實際查到的範圍 |
|---|---|
| WebKit 26.5，390 × 844 | 新機、無玩家資料，34 個內嵌 App，另開群聊、朋友圈及獨立頁。棲所、遊戲與應用市場另等動畫結束重截。 |
| Chromium 156，393 × 852、430 × 932 | 同一批 34 個 App 分別用深色模式、125% 內建字級與長角色名。資料含兩位合成角色、私聊、信件、記帳。模式、資料和尺寸有差異，不能把所有畫面差別歸因於深淺色。 |
| 築境 | WebKit 查獨立路由，另以 Chromium 390 × 844 載入 3D 編輯畫面、工具列與五個對話框。未驗 iPhone GPU 效能。 |
| 補測 | 375 × 667、390 × 664，另縮到 375 × 410、390 × 474，測聚焦與高度變更。WebKit 部分案例設定 `navigator.standalone`，媒體查詢仍回非獨立模式。尺寸皆為 CSS 像素。 |
| 資料與請求 | 自架模式本機建置。入口巡查以程式的開啟事件進頁，另測桌面文字實點。內頁用點按、輸入、匯入合成檔案、檢查請求與儲存。外部請求攔截，分別使用斷線、假模型或測試替身。 |
| 判讀 | 35 / 35 指全站入口和下表所列路徑。前 80 項保留原編號，只列本次有新證據的複驗。未送真人訊息、未公開上傳、未部署雲端、沒有以真實模型對話估算發生率。 |

## 現實橋的人稱對照

用專案的 [memory-kit 測試替身](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/tests/memory/helpers/memory-kit.ts) 各送一則原文，指定阿澈為角色，玩家未設暱稱。依序比對 `processBridgeItem` 寫入的六筆、`assemblePromptPayload`、`runSummarizationPipeline` 交給模擬模型的原文。最後兩筆是對照組。表內「玩家」對應資料中的「使用者」。

| 輸入原文 | 畫面顯示 | 指定 TA 記成 | 當下聊天 | 長期整理收到 |
|---|---|---|---|---|
| 我買了黃花 | 玩家 | 阿澈 | 阿澈 | **玩家** |
| 我改到南站 | 阿澈 | 玩家 | 玩家 | **阿澈** |
| 西站班車停駛 | 玩家 | 事件 | 事件 | **玩家** |
| 下雨了 | 阿澈 | 事件 | 事件 | **阿澈** |
| 我先買車票 | 玩家 | 玩家 | 玩家 | 玩家 |
| 我等你 | 阿澈 | 阿澈 | 阿澈 | 阿澈 |

這個差異在模型回覆前就已經存在。四筆刻意分開設定的測例不能換算成一般聊天的出錯率。

## 新增觀察與驗收

### 81　現實橋的「TA 記成」在長期整理時失效，事件也變成台詞（高）

在「新建聯動 → 決定動作 → 告訴一個角色」分開設定顯示和記憶身份。透過實際規則處理器送入下表六個訊號，關閉要求回覆。聊天請求六則正確，長期整理請求的前四則誤用畫面身份。兩筆相同身份的對照正確。

**驗收**　在私聊、跨 App 時間線、摘要來源和長期整理逐一核對六則。旁白不歸給任何人。保留聊天泡泡原本的左右位置。

[reality-bridge-app.tsx L1390-1409](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L1390-L1409)　·　[engine.ts L122-131](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L122-L131)　·　[llm-prompt-assembler.ts L193-199](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/llm-prompt-assembler.ts#L193-L199)　·　[short-term-assembler.ts L423-425](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/short-term-assembler.ts#L423-L425)　·　[short-term-assembler.ts L481-490](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/short-term-assembler.ts#L481-L490)

### 82　「記入和角色的短期記憶」顯示已寫入，角色時間線讀不到（高）

乾淨資料只建立阿澈，沒有安裝自訂 App。只啟用「記入和角色的短期記憶」，傳「七點一起去淡水看船」。動作記錄含「寫入時間線」，儲存鍵 `ai_phone_custom_app_timeline_v1:reality_bridge` 有 1 筆。`loadCustomAppTimelineEntries` 回傳 0 筆，`loadNativeTimeline` 也沒有這句。讀取端只列舉已安裝自訂 App。

**驗收**　在沒有安裝任何市集 App 的手機讓阿澈讀到一次，另一位角色讀不到。重開 App 後仍只出現一次。另驗關閉來源時不能帶入。

[reality-bridge-app.tsx L1437-1452](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L1437-L1452)　·　[engine.ts L180-187](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L180-L187)　·　[custom-app-storage.ts L1051-1061](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/custom-app-storage.ts#L1051-L1061)　·　[short-term-assembler.ts L910-929](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/short-term-assembler.ts#L910-L929)

### 83　現實橋找舊記憶時，把角色的話當成玩家的查詢（中）

用 81 前兩筆呼叫產品的 `buildRecallQuery`。使用者查詢變成「我買了黃花」，權重 1。真正要記為玩家說的「我改到南站」只得 0.5。再加入兩個旁白，查詢還拼入「西站班車停駛」。可能影響找回哪些事，尚未量測最終模型回覆。

**驗收**　改約要進入使用者查詢。角色的上一句可當輔助線索。兩筆事件不得以玩家自述身分加權。

[memory-service.ts L125-131](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/memory-service.ts#L125-L131)　·　[memory-recall-query.ts L48-66](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/memory-recall-query.ts#L48-L66)　·　[llm-prompt-assembler.ts L193-199](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/llm-prompt-assembler.ts#L193-L199)

### 84　一個訊號同時送文字與卡片，時間線重複兩次「我說」（中）

同一個聯動對同一角色勾「告訴一個角色」與「做成卡片發到聊天裡」，傳一次「北門買花」。聊天室有純文字與卡片各一份，原生時間線也有兩筆一模一樣的「使用者：北門買花」，已失去同源關係。這會讓模型讀到重複輸入。

**驗收**　兩種呈現可以保留。給模型整理時能辨認這是同一事件，兩次不同時間真正發生的事仍應分開。

[reality-bridge-app.tsx L1457-1473](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L1457-L1473)　·　[engine.ts L161-165](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L161-L165)　·　[engine.ts L221-238](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L221-L238)　·　[short-term-assembler.ts L423-425](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/short-term-assembler.ts#L423-L425)

### 85　同一條聯動在聊天有角色名，寫進日曆就少一個人（中）

同時寫入阿澈的聊天與今天日曆，傳 `{{char}}和{{user}}晚上去散步`。聊天得到「阿澈和使用者晚上去散步」，日曆標題卻從「和使用者」開始。此測試沒設暱稱，所以「使用者」是正常預設。日曆展開文字時沒有傳入角色。

**驗收**　只有一個角色時能明確呈現兩人。沒有或有多個可能角色時，設定階段提供選人或提示，不要悄悄吞字。

[reality-bridge-app.tsx L819-821](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L819-L821)　·　[engine.ts L53-63](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L53-L63)　·　[engine.ts L126-131](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L126-L131)　·　[engine.ts L211-217](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L211-L217)

### 86　「套個句式」會改寫送進來的原文（中）

句式填「我記下了：{payload}」，訊號名用 `tpl`，內容用 `金額 NT$&29，備註{type}`。寫入聊天變成「我記下了：金額 NT{payload}29，備註tpl」。這是含特殊字串的邊界案例。

**驗收**　只替換句式本身的欄位。資料內的 `$&` 和 `{type}` 要逐字保留，另驗一般金額和中文。

[engine.ts L47-51](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L47-L51)　·　[engine.ts L73-77](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/reality-bridge/engine.ts#L73-L77)　·　[reality-bridge-app.tsx L1342-1347](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L1342-L1347)

### 87　剪貼簿拒絕或不存在，仍提示「已複製」（中）

WebKit 390 × 844。進現實橋新建聯動第二步，分別模擬 `writeText` 拒絕、沒有剪貼簿 API、允許寫入。拒絕地址與金鑰時各跳成功，缺少 API 也跳「地址已複製」。成功路徑顯示同樣訊息。

**驗收**　只有實際成功才報成功。拒絕或不支援時，有能手動選取的內容與提示。以有效設定和測試值重驗。

[reality-bridge-app.tsx L779-788](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L779-L788)

### 88　雲端未配置時可以複製範例網址和空金鑰（中）

第一步顯示「尚未配置雲端儲存」，仍可往第二步。地址複製收到 `https://你的專案.supabase.co/…`。明明顯示「<請先完成第一步>」，允許寫入時金鑰複製收到的卻只有 `Bearer `，尾端有一個空格。

**驗收**　教學可以先預覽。缺少配置時區分範例和可直接使用的值，提供回到設定的動線。

[reality-bridge-app.tsx L474-475](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L474-L475)　·　[reality-bridge-app.tsx L648-660](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L648-L660)　·　[reality-bridge-app.tsx L803-818](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L803-L818)

### 89　應用市場同步失敗後，發現頁把未知寫成零上架（中）

模擬斷線，關掉同步失敗視窗。右上寫「市場未同步」，中央卻邀請使用者發布第一個應用。再搜尋「鬧鐘」，變成「暫時沒有找到匹配的應用」。新手可能以為搜尋已經成功。

**驗收**　首次同步失敗時直接提供重試。有快取時標示最後同步，確定成功取得空清單才顯示空市場或查無結果。

[app-market-app.tsx L1115-1125](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/app-market/app-market-app.tsx#L1115-L1125)　·　[app-market-app.tsx L1149-1159](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/app-market/app-market-app.tsx#L1149-L1159)

### 90　工坊教學要找「桌面上的小卷」，預設桌面沒有這個名字（中）

從工坊輸入框的加號打開「工坊說明與範例」。教學把角色創作、世界書、美化引去「桌面上的小卷」。新機四頁和 Dock 查不到「小卷」。實際可在「聊天 → AI助手」進入，元件選單也叫「AI助手」。

**驗收**　說明給出新機看得到的路徑。若已改名或有桌寵元件，也能從說明直接開啟助手。

[phone-qa-app.tsx L1252-1260](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/phone-qa-app.tsx#L1252-L1260)　·　[mascot-settings.ts L6-8](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/mascot-settings.ts#L6-L8)　·　[widget-types.ts L105-106](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/widget-types.ts#L105-L106)　·　[desktop-config.ts L68-87](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/desktop-config.ts#L68-L87)

### 91　築境五個視窗的關閉鍵只有約 16 × 14（低）

390 × 844 進築境，依序開匯入、生成、儲存、載入及偏好設定。五個右上角 ✕ 都量到約 16 × 14 CSS px，只有符號。工具列右端可橫移，移到按鈕後能開啟。

**驗收**　保留小圖形，擴大實際點按區並提供「關閉」名稱。建議用 44 × 44 CSS px 作為手指測試目標，按附近不誤關。

[world-builder.css L573-583](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/styles/world-builder.css#L573-L583)　·　[ImportModal.tsx L43-45](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/world-builder/ImportModal.tsx#L43-L45)　·　[GenerateModal.tsx L321-323](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/world-builder/GenerateModal.tsx#L321-L323)　·　[SceneSaveLoadModal.tsx L67-69](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/world-builder/SceneSaveLoadModal.tsx#L67-L69)　·　[SettingsModal.tsx L93-95](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/world-builder/SettingsModal.tsx#L93-L95)

### 92　設定卡片的編輯、刪除相距很近（低）

在 API 設定、語音 API 和使用者身份卡片，按鈕各 18 × 18、中心相隔 26 CSS px。文字 API 卡片額外用逐點命中驗證，實際範圍也是 18 × 18。刪除另有確認。與 26 的無障礙命名分開記錄。

**驗收**　手指可分別點到編輯與刪除，擴充範圍不重疊，留住刪除確認。

[api-settings.tsx L331-353](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/settings/api-settings.tsx#L331-L353)　·　[voice-settings.tsx L662-685](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/settings/voice-settings.tsx#L662-L685)　·　[user-identity.tsx L186-208](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/settings/user-identity.tsx#L186-L208)

### 93　查手機空白頁的下一步提示偏淡（低）

390 × 844 預設淺色，空角色時「先到『角色』建一位」約 12.7 CSS px，前景 `#626876`。在文字下緣附近 5 點取背景，估算約 4.34–4.41 比 1，略低於小字常用的 4.5 比 1 參考值。主按鈕仍可辨認。

**驗收**　優先調深這一行或加局部襯底。保留照片、玻璃按鈕和透明感。真機用低亮度再看。

[checkphone-home.tsx L245-250](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/checkphone/checkphone-home.tsx#L245-L250)　·　[checkphone-art.css L3-7](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/styles/checkphone-art.css#L3-L7)　·　[checkphone-art.css L188-193](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/styles/checkphone-art.css#L188-L193)

### 94　購物搜尋的失敗文案引導玩家排錯方向（低）

在購物搜「圍巾」，讓模擬模型回一般文字、不含商品格式。視窗卻說「同步資料失敗」及「未找到有效的搜尋結果商品塊」。查手機收到不符格式的回覆時也用了相同的同步失敗標題。

**驗收**　分清連不上、生成結果讀不懂、搜尋結果為空。保留檢視原因，主畫面說明能否直接重試。

[shopping-engine.ts L442-450](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/shopping-engine.ts#L442-L450)　·　[shopping-app.tsx L1344-1346](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/shopping/shopping-app.tsx#L1344-L1346)　·　[checkphone-debug-error-card.tsx L98-105](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/checkphone/checkphone-debug-error-card.tsx#L98-L105)

### 95　現實橋半透明視窗會透出上一層的字（低）

在 WebKit 390 × 844 開新建聯動，等候 2.5 秒後，第一步的步驟圓點後可辨識「自動聯動／快捷動作」等字，說明附近還有底下提示。第二步教學也看得到後方頁籤。屬於特定渲染條件的視覺觀察。

**驗收**　留住半透明邊緣、桌布顏色與光感。在有小字的區域局部加強模糊或襯底，確認仍有層次、底層字形讀不出來。真機另驗。

[reality-bridge-app.tsx L1215-1232](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/components/reality-bridge-app.tsx#L1215-L1232)　·　[reality-bridge.css L116-136](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/styles/reality-bridge.css#L116-L136)

## 入口逐項核對

每列另列一條或多條實際查過的路徑。到達確認畫面、等待外部憑證、僅看失敗處理的地方保留說明，不視為完整成功交易。

| 頁面 | 入口 | 這輪深入的位置 |
|---|---|---|
| 一 | 聊天 | 新手教學、聯絡人、AI助手、私聊輸入與＋、聊天資訊、朋友圈發布、主頁餘額、追發、離線推送、全域設定、朋友圈互動、表情包、CSS、外掛與背景紀錄 |
| 一 | 手記 | 空白日記、讓 TA 寫、日記字型與定時設定 |
| 一 | 音樂 | 沒有音樂、加入音樂入口。未接外部音樂服務 |
| 一 | 日曆 | 月份切換、時間軸、新增事項、日期時間、主題與自訂 CSS |
| 一 | 查手機 | 無角色、角色切換、未解鎖、開始查看、生成失敗畫面，見 93、94 |
| 一 | 購物 | 空首頁、訂單、購物車、收藏、搜尋與解析失敗，見 94 |
| 一 | 閱讀 | 匯入本機合成 TXT、書架、打開內頁、閱讀設定、文字與外觀 |
| 一 | 在場 | 尚未出刊、策劃第一期、主題、受訪者與身份選擇區 |
| 二 | 共創 | 無作品、新增作品表單、作品獨立資料提示 |
| 二 | 遊戲 | 無法同步提示、遊戲大廳、創作工坊、我的與收藏。沒有逐款驗完外部遊戲 |
| 二 | 應用市場 | 斷線、發現、搜尋、創作、已安裝，見 89 |
| 二 | 小紅書 | 未產生內容、我的、訊息 |
| 二 | 棲所 | 空白狀態、長名、選角與生成房間的入口 |
| 二 | 劇情 | 選角、主線新章起始與輸入區 |
| 二 | 漫卷 | 選角、章節星圖、新章節閱讀介面、設定、場景和立繪管理。另查章節與遊玩內頁，不多算桌面入口 |
| 二 | 冒險 | 無世界、建立世界、規模、風格與類型表單 |
| 三 | 築境 | 素材列、工具列、匯入模型、生成模型、儲存場景、載入場景、偏好設定。沒有送出付費模型請求 |
| 三 | 工坊 | 連線倉庫、呼叫記錄、對話記錄、附件選單、說明與範例，見 90 |
| 三 | 資源集市 | 首次須知、貨攤、共同建設、資料夾與設定、斷線、上傳公開提醒。停在確認前 |
| 三 | iOS 現實橋 | 新建聯動六步、橋接設定、接收歷史、快捷動作、主動查詢、螢幕速聊、剪貼簿、實際程式處理合成事件，見 81–88、95 |
| 三 | 獨家特調 | 空酒櫃、配方、角色卡、我的配方、更多選單 |
| 三 | 包裹 | 空清單、新增包裹、查詢金鑰說明與設定 |
| 四 | 熱點 | 斷線與再試一次。沒把刻意離線列為服務故障 |
| 四 | 脆 | 首次連結說明、輸入假權杖與網路錯誤。未存取真實帳號 |
| 四 | 現實世界 | 我們在哪裡、天氣、時間與節日、進階與隱私 |
| 四 | 專注 | 無陪伴者、選擇與開始倒數、暫停及放棄控制項 |
| 四 | 記帳 | 預算設定、輸入金額、空金額按記一筆、有紀錄與長備註 |
| 四 | 背單字 | 空清單、加單字、一次貼很多、縮短畫面後的輸入 |
| 四 | 時光信 | 空信箱、寄件與拆封篩選、寫信、長內容、送達天數 |
| 四 | 攻略本 | 空角色與選角後的第一局入口 |
| 四 | 夢境劇場 | 空角色、切角入口、入夢和歷史空狀態 |
| Dock | 設定 | 16 個連結子頁，包括文字、語音、影像、套用規則、身份、預設、世界書、正則、生成字數、現實世界、聊天工具箱、角色電腦、通知、資料管理、雲服務部署、關於與宣告。另看省電模式 |
| Dock | 主題 | 主題色、桌布、圖示、桌面元件、狀態列、文字與介面、CSS 變數、主題預設、主題匯入匯出、恢復預設確認 |
| Dock | 資源庫 | 記憶庫、選角、檢視單人紀錄、向量 API 選擇、漫卷資源 |
| Dock | 角色 | 空頁、新增、檔案、編輯、角色名稱、長名與輸入框 |

**額外路徑**　另開群聊與朋友圈的內部入口。獨立網址 `/world-builder` 有編輯器，`/characters` 顯示「角色中心頁面重做中，敬請期待」，桌面角色頁能用。`/verify` 顯示啟用碼申請已結束與查詢欄。沒有發現新機必經後兩個網址的證據。

## 舊案與 iPhone 觀察

- **02 桌面名稱**　390 × 664 下，第一排四個名稱中心的 `elementFromPoint` 落在查手機、購物、閱讀、在場。Chromium 實際點按卻分別正確打開聊天、手記、音樂、日曆。WebKit 這組連點圖示本身也只有觸控事件、未收到 click。這個尺寸保留為真機待驗，不能據幾何就判定開錯。
- **16、25**　390 × 844 的 WebKit 新手機看得到完整教學和購物空狀態說明。之前較短尺寸的觀察照舊保留。
- **21、22**　未設地點的桌面仍出現 63°，主頁仍有預設活動數字。
- **24、52**　棲所深色次要文字仍偏暗。390 × 844 的餘額卡片能看完，不能因此推翻較小螢幕裁切。
- **73**　390 × 664 的 WebKit 逐月檢查 2026 年 1 到 12 月，共 365 個日期中心均能命中對應格。更窄裝置和日期格邊緣仍需分開看。
- **按鍵實際範圍**　390 × 844 WebKit 的聊天列圖形雖是 20 × 20，逐點測得線下模式等左側按鈕約 34 × 44，傳送 28 × 44，觸發回覆 36 × 44。沒有把圖形大小直接當成點按大小。設定的 18 × 18 另見 92。
- **縮短畫面**　WebKit 390 × 474 下，角色名稱、聊天長輸入、單字仍在可見區。記帳金額聚焦後位於 y=500–544，長信輸入區延伸到 y=684。這是縮短視窗的壓力測試，尚未重現真機鍵盤捲動，先不列正式故障。

## 測試與保留事項

1. [記憶與周邊測試](https://github.com/kess-float-phone/momo.float.phone2/tree/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/tests/memory) 263 個測試檔，首跑 1,692 項，1,688 通過。另三項個別複驗通過。補齊同版素材清單與原版推送 SQL 後，素材及推送包檢查通過。微信同步組裝在多項測試並行時兩次超過 20 秒，較低負載個別重測為 6,864 ms。此為測試機時間。
2. **剩一項結果不穩。** [私聊提示詞快照](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/tests/memory/prompt-tail-snapshot.test.ts#L58-L83) 首跑在「冷場重連」、複驗在「稍後送出快照」對不上。舊事 3–6 換成 10、9、11、8。排序有 [隨機選取因素](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/lib/memory-service.ts#L190-L209)，需固定隨機性再看，不能當成人稱記反或玩家實際遇到跳針的證據。
3. 專案內建的 84 件標準案例各跑一次。有向量全數想起，無向量有 1 件沒想起來，兩組的記錯人均為 0。這組結果與上方現實橋分離身份案例涵蓋的路徑不同。
4. **外觀腳本另計。** [首頁檢查](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/scripts/qa/appearance.cjs#L99-L106) 原預期只有兩個 000 字型分檔，實際另載入 sans-001、002，檔案大小合計多 251,308 bytes。[字型檢查](https://github.com/kess-float-phone/momo.float.phone2/blob/b36fb4dbec969b41cecc8c7eb0c208af84c2f540/scripts/qa/appearance-fonts.cjs#L46-L54) 的 378 個分檔中有 20 個超過 150,000 bytes，最大 179,652 bytes。這是下載量風險，沒有實測行動網路延遲。混排和黑體的指定樣本文字都能載入。
5. **操作複驗。** 在隔離診斷中另記錄分檔差異，依現行「更換聊天圖示 → 上傳圖片」操作，並獨立記錄設定標題小字實測 17 px、原驗收預期 16.15 px。其餘 20 種圖示與底板組合、透明度、換圖、桌布、混排和黑體明體、重開保留及文字重設都走完。原版驗收腳本仍有差異。沒有修改專案原始碼或測試基準。
6. **還要真機和真服務才能確認的部分。** iPhone Safari 網址列伸縮、加入主畫面後的瀏海與底部安全區、注音鍵盤選字、跨 App 剪貼簿、實際捷徑、鎖屏推送、相機麥克風、實際模型長時間多輪與斷線恢復。優先驗 02、81、82、87、88、95。不要以本次結果宣稱所有裝置、所有帳號或每個生成分支都已通過。
