# Float 新手體驗與角色記憶查錯報告 · 第三輪

**本輪新增 26 項觀察，編號 55–80。** 依影響分為高 9 項、中 13 項、低 4 項。另複驗前兩輪 6 項。三輪合計 80 個追蹤編號，包含已改善與待複驗的項目。相同的程式可能造成多個不同症狀。

受測版本為 [`749ef3a`](https://github.com/kess-float-phone/momo.float.phone2/tree/749ef3a1de790902b085dcb9d4a85355a49ce25b)。整理時比對到 [`b36fb4d`](https://github.com/kess-float-phone/momo.float.phone2/compare/749ef3a1de790902b085dcb9d4a85355a49ce25b...b36fb4dbec969b41cecc8c7eb0c208af84c2f540)，後續有儲存、API 與攻略本返回等變更，本輪數據取自前述受測版本。前兩輪在[原始報告](https://github.com/kess-float-phone/momo.float.phone2/blob/d03f4008ee965bed69c9785d9fcd80be4e0bed16/docs/qa/float-first-use-ae31331.md)，可在 [PR #396](https://github.com/kess-float-phone/momo.float.phone2/pull/396) 依編號勾選。

## 建議優先複驗

| 新手會遇到的事 | 編號 | 第一次複驗要看什麼 |
| --- | --- | --- |
| 明確拒絕交往，仍寫成在一起 | 58 | 同時測「我不是在開玩笑」及不同結局說法 |
| 刪原信也刪掉回信，刪未寄信卻留下正文 | 66、60 | 分別查信箱兩個分頁、私聊提示與記憶時間軸 |
| 說過的更正失效，或不知道誰打給誰 | 55、56、57、69、72 | 同一份對話進脆、時光信、攻略本和夢境後，逐項比對 |
| 換人後看到上一個人的回覆，或路人使用我的暱稱 | 65、67 | 讓第一個請求延遲、使用與身份名不同的暱稱 |
| 點日期卻打開不同日期的新增表單 | 73 | 在 320 × 568 選 2026 年 10 月 31 日 |
| 初次建群不清楚會加好友，點圍觀文字也沒反應 | 78、79、80 | 觀察勾選值、成員名單及建群後的提示文字 |

## 前兩輪複驗

下表保留原編號，不重複計入本輪。原始操作、條件與證據見[前兩輪報告](https://github.com/kess-float-phone/momo.float.phone2/blob/d03f4008ee965bed69c9785d9fcd80be4e0bed16/docs/qa/float-first-use-ae31331.md)。

| 編號 | 本輪判定 | 觀察 |
| --- | --- | --- |
| 06 群聊發言人 | 部分通過 | 缺方括號的「小嵐：我在樓下」歸到小嵐。連續兩次相同成員的「好」只剩一則。但兩行「[阿青]：好」及「[使用者]：我已經上車」用全形冒號時，後者仍黏在阿青台詞末尾。改成半形冒號可排除。兩個角色同名阿青，畫家和船長兩句仍都掛到船長的 ID。[group-chat-engine.ts L177–245](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/group-chat-engine.ts#L177-L245) |
| 13 慢信補寫 | 仍重現 | 對照組先聊「密語是紅豆湯」，再寄「密語是什麼？」能在回信請求看到答案。補入寫信時間以後的 24 則對話再觸發補寫，請求變成「（最近沒有對話）」。未來對話沒有外洩，但當時的答案也不見了。[future-letters.ts L412–416](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/future-letters.ts#L412-L416) |
| 15 取消建群 | 此路徑通過 | 選還不是好友的阿青，按取消。沒有新增私聊，聯絡人仍為空。新增好友動作已移至確認建立時。另見 78、79。[group-create-modal.tsx L141–150](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/group-create-modal.tsx#L141-L150) |
| 16 新手清單 | 仍重現 | 320 × 568，無角色、無 API，初次進聊天，底部導覽列擋住第三步「開始聊天」的操作說明。這是初始可見範圍，沒有判定為完全無法操作。[onboarding-checklist.tsx L55–72](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/onboarding-checklist.tsx#L55-L72) |
| 18 日曆時間軸 | 此路徑通過 | 360 × 640，2026 年 12 月五週月曆，點目前時間軸按鈕靠右側約 (260, 622)，正常進入逐小時畫面。另一個尺寸仍有日期格遮擋，見 73。[month-page.tsx L346–354](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/calendar/month-page.tsx#L346-L354) |
| 47 月底回顧 | 新資料通過部分測試 | 新紀錄從 100 改為 2,300 後，過期判斷為真，手動更新請求帶有 2,300。見 63 舊資料相容及 65 等待中換人。[ledger.ts L98–116](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/ledger.ts#L98-L116) |

## 怎麼讀證據

- **觸控、畫面、量測**　用本機自架模式的正式建置，在 Chromium 模擬手機觸控。使用繁體中文、台北時區、預設樣式及隔離資料。入口巡查透過 Float 的 `open-app` 事件開啟，細項再用觸控、選單或座標驗證。畫面座標與尺寸均為 CSS 像素。
- **請求、流程**　執行受測版的資料組裝、訊息解析和狀態更新，檢查準備送出的對話、攔截的請求，或明確列出的中間結果。部分函式測試使用記憶體中的測試資料，未驗證重開後的持久性。夢境檢查的是「最近的回憶」實際選用的文字素材。
- **模擬、程式**　模擬表示刻意提供固定回覆或延遲，驗證 Float 如何處理。程式表示另核對畫面或資料路徑。模型會不會自然答錯、發生頻率、實體裝置及 iOS Safari 表現仍需要另測。
- **影響分級**　高代表可能丟失內容、認錯人、誤會重要約定或違背明確意願。中代表操作受阻、對話偏離或需要重做。低代表主要影響理解、視覺或可讀性。

## 跨 App 對照資料

使用者為「小雨」，角色為「阿青」。下列各列是在同一組或等價測例看到的結果。檢查的是模型拿到什麼資料。一般收回文字作為對照，四處都沒有帶入其原文。

| 聊天記錄 | 脆回覆 | 慢信回信 | 攻略本出題 | 記憶型夢境 |
| --- | --- | --- | --- | --- |
| 先用文字約北站，再用語音改南站 | 留北站及 [語音] | 同左 | 同左 | 同左 |
| 共讀者說「我搶了王子的皇冠」 | 缺書名與來源 | 同左 | 同左 | 同左 |
| 隱藏的工具呼叫 | 列成阿青台詞 | 同左 | 同左 | 同左 |
| 阿青訂好位的訊息被拒收 | 缺拒收狀態 | 同左 | 同左 | 同左 |
| 小雨撥語音給阿青 | 小雨：你向阿青發起了語音通話 | 同左 | 同左 | 同左 |
| 收回一般文字 | 未出現 | 未出現 | 未出現 | 未出現 |

主動邀約也使用相似的近期私聊組裝方式，見 [float-invites.ts L283–290](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/float-invites.ts#L283-L290)。此處只核對程式，未列入已重現的四個入口。

## 人稱、記憶與跨 App 對話

### 55　語音已改約，四處仍只看得到舊地點

**高影響**　請求＋流程

私聊先打「晚上七點約在北站」，再送一則語音條，文字為「不去北站了，改成八點南站」。原時間軸能讀到語音文字。脆（Threads）、慢信回信、攻略本出題的請求及記憶型夢境素材卻只有「小雨：[語音]」和舊約定。

**驗收方式**　同一個測例在四處都看得到語音裡的更正。無文字稿才用媒體標記，不把未確認的舊地點當成最後結論。

**程式位置**　[chat-room.tsx L7269–7272](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/chat-room.tsx#L7269-L7272) · [chat-storage.ts L564–569](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/chat-storage.ts#L564-L569) · [app-character-context.ts L33–41](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/app-character-context.ts#L33-L41) · [dream-theatre.ts L327–336](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/dream-theatre.ts#L327-L336) · [strategy-book.ts L377–384](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/strategy-book.ts#L377-L384)

### 56　共讀情節在其他 App 變成使用者親口講的私事

**高影響**　請求＋流程

在《白雪奇案》共讀討論說「我搶了王子的皇冠」。與 55 相同的四個入口都把它列為一般私聊的「小雨：我搶了王子的皇冠」，沒有書名或共讀標記。一般收回文字對照組沒有混進去。

**驗收方式**　保留書名、共讀來源及發話者，或排除該類訊息。與 39 的換書問題分開驗，單本也要測。

**程式位置**　[reading-viewer.tsx L1520–1529](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/reading/reading-viewer.tsx#L1520-L1529) · [chat-storage.ts L581–583](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/chat-storage.ts#L581-L583) · [chat-storage.ts L607–609](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/chat-storage.ts#L607-L609) · [app-character-context.ts L33–41](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/app-character-context.ts#L33-L41)

### 57　隱藏的工具呼叫變成角色說過的話

**中影響**　請求＋流程

依聊天室的儲存格式加入一則角色工具呼叫，內容用「[測試工具 風鈴42]」作標記。近期私聊的組裝先拿到空預覽，又退回原文。脆、慢信回信、攻略本出題及記憶型夢境素材都出現「阿青：[測試工具 風鈴42]」。

**驗收方式**　工具動作和可見台詞分開。工具標記不進引用對話，有實際結果時只帶需要的事件。

**程式位置**　[chat-room.tsx L3531–3543](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/chat-room.tsx#L3531-L3543) · [chat-storage.ts L613–616](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/chat-storage.ts#L613-L616) · [app-character-context.ts L35–41](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/app-character-context.ts#L35-L41)

### 69　角色被拒收的訊息，跨 App 後看起來已經送達

**高影響**　請求＋流程

放入一則角色說的「我已經訂好位了」，設為聊天裡被拒收的狀態。依聊天室程式會提示拒收。脆、慢信回信、攻略本出題與記憶型夢境都拿到一般的「阿青：我已經訂好位了」，缺少投遞狀態。角色可能以為已經通知使用者。

**驗收方式**　保留角色曾經嘗試傳送和對方沒有收到的差異。不能把拒收當成雙方都知道，更不能當成使用者已確認。

**程式位置**　[chat-storage.ts L1619–1628](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/chat-storage.ts#L1619-L1628) · [chat-room.tsx L6912–6914](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/chat-room.tsx#L6912-L6914) · [app-character-context.ts L33–41](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/app-character-context.ts#L33-L41) · [dream-theatre.ts L327–336](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/dream-theatre.ts#L327-L336) · [strategy-book.ts L377–384](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/strategy-book.ts#L377-L384)

### 72　通話記錄寫成「小雨：你向阿青發起了語音通話」

**高影響**　請求＋流程

小雨先打語音給阿青，阿青再撥視訊給小雨。脆的請求原文依序是「小雨：你向阿青發起了語音通話」「阿青：阿青向你發起了視訊通話」。讀這段的角色就是阿青，兩個「你」都沿用手機持有者的視角。第一句也出現在慢信回信、攻略本出題和記憶型夢境。54 記的是查手機顯示，這裡驗的是其他入口送給角色的資料。

**驗收方式**　兩次都改用明確的人名與事件方向，驗收時分別問誰先打、誰回撥、各用哪種方式。

**程式位置**　[voice-call-screen.tsx L286–297](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/voice-call-screen.tsx#L286-L297) · [video-call-screen.tsx L337–346](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/video-call-screen.tsx#L337-L346) · [chat-storage.ts L641–651](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/chat-storage.ts#L641-L651) · [app-character-context.ts L33–41](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/app-character-context.ts#L33-L41)

### 59　訪談換身份後，第三者名字和普通名詞也跟著改

**中影響**　流程

以「小雨」完成訪談，摘要寫「小雨說，小雨傘是小雨姐姐送給小嵐的。」切到「大海」讀取時間軸，出現「大海說，大海傘是大海姐姐送給小嵐的。」若舊名字只叫「小」，連「小嵐」也會變成「大海嵐」。

**驗收方式**　只替換確定指向使用者的稱呼。一般名詞、其他人物姓名及原文引用要保留。

**程式位置**　[user-macro.ts L22–27](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/user-macro.ts#L22-L27) · [interview-magazine-memory.ts L81–95](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/interview-magazine-memory.ts#L81-L95) · [short-term-assembler.ts L870–884](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/short-term-assembler.ts#L870-L884)

## 拒絕意願、重複回覆與投遞

### 58　攻略本明確拒絕後，換個說法仍存成在一起

**高影響**　模擬＋流程

同一組局末條件下，直接說「我不想跟你交往。」時，程式會擋掉「他們在一起了。」但在前面加上「我不是在開玩笑。」就存成已結束。同樣直接拒絕，模擬結局改成「他們終於不再猶豫，開始交往了。」也存成功。說「我拒絕你的告白。」後，「從今以後，他們是男女朋友。」也通過。

**驗收方式**　三組矛盾結局都應保留在可重試狀態，符合拒絕的「兩人各自回家」仍能正常結束。

**程式位置**　[strategy-book.ts L855–887](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/strategy-book.ts#L855-L887) · [strategy-book.ts L942–952](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/strategy-book.ts#L942-L952)

### 61　角色已問過是否收到，後面三輪還在提示可以問一次

**中影響**　請求＋流程

角色寄出的信已到三天。測試中每輪都讓角色問「前幾天寄出去的東西，你有沒有看？」，使用者依次回「午安」「幫我看菜單」「我有點餓了」。三次組裝私聊提示都仍有「可以順口問一次」。之後只說「我今天收到銀行寄的信」，這封角色信就被當成已提過。這裡重現的是提醒沒有消失。

**驗收方式**　按信件及實際提問追蹤，已經問過就停止提醒。錄取通知、銀行信件或包裹不該替這封信結案。

**程式位置**　[letter-notices.ts L70–105](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/letter-notices.ts#L70-L105) · [future-letters.ts L382–393](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/future-letters.ts#L382-L393) · [chat-engine.ts L2309–2314](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/chat-engine.ts#L2309-L2314)

### 62　同一篇脆貼文，角色相同的回覆可連存三次

**中影響**　模擬＋流程

同一角色對「明天吃火鍋」依次請求三次，每次帶入先前已存的回覆，測試服務固定回「下次一起去。」結果三則一樣的回覆都存下。此處會提示模型避免重複，沒有辨識這次與既有留言相同。

**驗收方式**　同一角色緊接著回一模一樣的內容時，提示重複或提供重試，保留不同角色自然同意的情況。

**程式位置**　[threads-app.tsx L180–197](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/threads/threads-app.tsx#L180-L197) · [threads-reply-engine.ts L71–76](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/threads-reply-engine.ts#L71-L76) · [threads-client.ts L175–182](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/threads-client.ts#L175-L182)

### 60　未寄出的角色信刪除後，下一輪私聊仍帶著信件全文

**中影響**　請求＋流程

讓角色寫一封明天才寄到的信，正文放唯一測試字串，接著刪除。信箱資料變成 0 筆，記憶時間軸仍有 1 筆寫信事件，私聊提示也含該段原文。畫面只提示「刪掉就不會寄出，無法復原」。

**驗收方式**　若刪信後仍保留角色寫過信的記憶，刪除前明示保留內容並提供一併移除的選擇。移除後在提示與時間軸都搜不到原文。

**程式位置**　[letters-app.tsx L131–141](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/letters/letters-app.tsx#L131-L141) · [future-letters.ts L288–310](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/future-letters.ts#L288-L310) · [letter-notices.ts L20–43](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/letter-notices.ts#L20-L43)

### 66　時光信刪除寄件時，已拆封的回信也消失

**高影響**　觸控＋程式

360 × 640，準備一封已寄出且已收到並讀完回信的慢信。「已寄出 1」「已拆封 1」各有一筆。從已寄出按垃圾桶，只看到「要刪掉這封信嗎？」「刪掉就不能再看，無法復原。」確認後已寄出清空，切到已拆封也顯示「還沒有拆過的信」。寄件和回信共用同一筆紀錄。

**驗收方式**　如要整組刪除，確認時須明示會連同哪封回信一起刪。若允許分開刪，驗證刪寄件後仍能讀回信。兩個分頁都要測。

**程式位置**　[letters-app.tsx L131–141](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/letters/letters-app.tsx#L131-L141) · [letters-app.tsx L227–254](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/letters/letters-app.tsx#L227-L254) · [letter-labels.ts L10–19](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/letters/letter-labels.ts#L10-L19) · [future-letters.ts L301–305](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/future-letters.ts#L301-L305)

## 身份切換、記帳與小紅書

### 65　等阿青回顧時切到小嵐，阿青的回覆出現在小嵐名下

**高影響**　觸控＋模擬

360 × 640，記一筆餐飲 100，選阿青並點「請 TA 說說這個月」。把測試服務延遲 1.8 秒，約 0.18 秒後改選小嵐。只發出一個以阿青為角色的請求。回來時選單是小嵐，下方卻顯示「阿青記得蛋糕是一百元。」此次確認的是畫面歸屬。

**驗收方式**　等待中切換角色、月份再切回，結果只顯示在原角色與原月份。換角後不應把舊請求的結果接到新選項下。

**程式位置**　[ledger-app.tsx L101–103](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/ledger/ledger-app.tsx#L101-L103) · [ledger-app.tsx L219–226](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/ledger/ledger-app.tsx#L219-L226) · [ledger-app.tsx L344–354](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/ledger/ledger-app.tsx#L344-L354)

### 63　舊版記帳回顧沒有新欄位，改帳後仍看不到更新入口

**中影響**　流程＋程式

新版建立的回顧從支出 100 改為 2,300 能判定過期，手動更新可拿到新值。換成舊版只含文字及時間的回顧，改為 2,300 後仍回傳「舊版支出100元」，過期判斷為否。介面依這個判斷顯示更新按鈕。

**驗收方式**　升級前已存在的回顧也有手動更新入口。無法核對當時金額時，標示舊回顧尚未核對。

**程式位置**　[ledger.ts L98–116](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/ledger.ts#L98-L116) · [ledger-app.tsx L348–357](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/ledger/ledger-app.tsx#L348-L357)

### 64　記帳回顧把女性測試身份固定寫成「他」

**低影響**　請求

將使用者小雨設定為女性，產生月底回顧。請求出現「小雨在記帳，這是他這個月的收支彙總」，未依身份調整。

**驗收方式**　切換不同性別或留空，提示都可以使用姓名或「本月收支」等中性敘述。

**程式位置**　[ledger.ts L112–118](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/ledger.ts#L112-L118) · [companion-line.ts L20–39](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/companion-line.ts#L20-L39)

### 67　小紅書路人可用使用者的站內暱稱回覆本人

**高影響**　模擬＋流程

身份名「小雨」，在小紅書用「烤布丁」留言「我喜歡下雨天」。讓模擬服務分別用「小雨」和「烤布丁」回覆。前者被排除，後者保留。在同一串套用後，使用者與路人的顯示名都叫烤布丁，後者卻說「我討厭下雨天」。資料中的作者類型仍分得開。

**驗收方式**　站內使用的名稱也應受保護。對照組使用其他暱稱仍可正常回覆。

**程式位置**　[xiaohongshu-engine.ts L169–181](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/xiaohongshu-engine.ts#L169-L181) · [xiaohongshu-engine.ts L615–636](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/xiaohongshu-engine.ts#L615-L636) · [xiaohongshu-engine.ts L1367–1397](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/xiaohongshu-engine.ts#L1367-L1397) · [xiaohongshu-app.tsx L1888–1898](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/xiaohongshu/xiaohongshu-app.tsx#L1888-L1898)

### 68　小紅書回覆指到不存在的留言時，對話關係斷掉

**中影響**　模擬＋流程＋程式

同一則使用者留言 ID 是 user1。模擬回覆「我也喜歡」指定不存在的留言 ID。解析和套用後仍保留該無效 ID，未指回 user1。依畫面分串邏輯，找不到上層的留言會變成獨立一則，讀者看不出在回誰。

**驗收方式**　檢查目標是否屬於這篇筆記。無效時回到這次觸發的留言或請求重試。有合法目標的樓中樓繼續保留。

**程式位置**　[xiaohongshu-comment-ids.ts L49–55](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/xiaohongshu-comment-ids.ts#L49-L55) · [xiaohongshu-engine.ts L1748–1768](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/xiaohongshu-engine.ts#L1748-L1768) · [xiaohongshu-app.tsx L617–624](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/xiaohongshu/xiaohongshu-app.tsx#L617-L624) · [xiaohongshu-app.tsx L697–701](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/xiaohongshu/xiaohongshu-app.tsx#L697-L701)

## 日曆選日與角色行程

### 73　月曆 31 日被「＋」蓋住，點下去新增的日期是 1 日

**高影響**　觸控

320 × 568，預設樣式，沒有行程。開日曆，從 2026 年 12 月往前翻兩個月。10 月最後一排右側星期六的 31 日被圓形「＋」遮住。日期格中心約 (276, 517)，實際命中「新增事項」。新增表單的開始和結束都是 10 月 1 日。11 月 28 日在上一排，同位置欄位能正常選日。

**驗收方式**　五週及六週月份的所有可見日期都能直接選，日期和浮動按鈕不互相遮擋。選 31 日再新增，預設日期應為 31 日。

**程式位置**　[month-page.tsx L54–77](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/calendar/month-page.tsx#L54-L77) · [calendar.css L1493–1529](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/styles/calendar.css#L1493-L1529)

### 70　跨日行程和另一件事都從零時開始，較長的一件會消失

**中影響**　流程

請解析 5 月 4、5 日兩天。只給 4 日 22:00 到 08:00 睡覺，能保留隔日 00:00 到 08:00。加上 5 日 00:00 到 00:30 在車站碰面，隔天只剩半小時的碰面，後面七個半小時的睡眠也沒了。把碰面結束改成 10:00，反過來只剩睡覺。

**驗收方式**　只有確定是同一件事才去重。不同活動應保留衝突供確認，或至少保留未重疊的部分，不得直接漏掉約定。

**程式位置**　[calendar-engine.ts L281–294](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/calendar-engine.ts#L281-L294) · [calendar-engine.ts L337–361](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/calendar-engine.ts#L337-L361) · [calendar-storage.ts L416–437](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/calendar-storage.ts#L416-L437)

### 71　日曆把夜間同起訖時間擴成接近一整天

**中影響**　流程

給同一組兩日日期，不放其他行程。08:00 到 08:00 會被排除，21:00 到 21:00 卻變成當日 21:00 到 23:59 和隔日 00:00 到 21:00。原資料沒有寫隔日或全天。

**驗收方式**　遇到同起訖時間，白天和晚上都要能辨識無效或歧義。明確的 22:00 到隔天 08:00 仍能正常拆分。

**程式位置**　[calendar-engine.ts L281–294](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/calendar-engine.ts#L281-L294) · [calendar-engine.ts L337–355](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/calendar-engine.ts#L337-L355)

## 第一次設定、畫面與觸控

### 74　小紅書第一次生成失敗，引導新手到沒有方案可選的頁面

**中影響**　觸控

完全沒設 API 時點「生成小紅書內容」，照提示到「設定 › API 套用規則」，再選「文字 API」。視窗只說「還沒有可選文字 API，請先在對應設定頁面建立。」只有關閉，沒有指出第一組要去哪建。

**驗收方式**　完全沒有方案時引導到「設定 › API 設定」建立。已有方案但未指定給這個 App 時才導到套用規則。兩條路都要能回小紅書。

**程式位置**　[xiaohongshu-engine.ts L1239–1241](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/lib/xiaohongshu-engine.ts#L1239-L1241) · [xiaohongshu-app.tsx L1536–1544](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/xiaohongshu/xiaohongshu-app.tsx#L1536-L1544) · [binding-manager.tsx L800–808](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/settings/binding-manager.tsx#L800-L808) · [binding-manager.tsx L926–933](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/settings/binding-manager.tsx#L926-L933)

### 75　同一則錯誤提醒疊兩層，展開原因時頂端提示蓋到標題

**低影響**　觸控

320 × 568，同 74。未設定 API 的文字同時出現在上方浮動提示和中央視窗。趁提示還在點「檢視原因」，提示會暫時壓到視窗標題，內文重複錯誤並顯示空白的「AI原始輸出」和複製鍵。

**驗收方式**　同一個錯誤保留一個清楚可操作的提示。沒有送出模型請求時不顯示空白的輸出區。快速展開後標題、關閉和主要操作都可見。

**程式位置**　[xiaohongshu-app.tsx L969–981](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/xiaohongshu/xiaohongshu-app.tsx#L969-L981) · [checkphone-debug-error-card.tsx L87–121](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/checkphone/checkphone-debug-error-card.tsx#L87-L121)

### 76　還沒建角色時，有的入口只能看提示或關閉

**中影響**　觸控＋程式

320 × 568。手記「讓TA寫」可點，進去要求選角色，卻只有關閉可用。在場「策劃第一期」能開到選題頁，下方才提示要先選嘉賓。專注「開始」與時光信「寫一封信」則已停用。四處都欠缺直接建立角色的入口。對照「查手機」的「前往角色」可到建立與匯入頁。

**驗收方式**　需要角色才能繼續時，清楚標明前置條件並提供「前往角色」。建立後能回到原功能，保留已填的題目。已停用按鈕不算點擊失效。

**程式位置**　[diary-entries-app.tsx L783–788](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/diary/diary-entries-app.tsx#L783-L788) · [diary-entries-app.tsx L1317–1335](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/diary/diary-entries-app.tsx#L1317-L1335) · [interview-magazine-app.tsx L1409](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/interview/interview-magazine-app.tsx#L1409) · [focus-app.tsx L281–304](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/focus/focus-app.tsx#L281-L304) · [letters-app.tsx L274](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/letters/letters-app.tsx#L274) · [checkphone-home.tsx L249](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/checkphone/checkphone-home.tsx#L249)

### 77　新增角色時，兩個換照片操作正落在深色雲層上

**低影響**　畫面＋量測

320 × 568，預設背景，進「建立角色」。頭像下的「更換照片」「貼圖片網址」為 13 px 深色字，沒有底色。讀取實際字色 #18223A，再暫時隱藏文字取樣背後雲層，兩段區域的對比中位數約為 2.54 與 2.69 比 1。小字在這個位置不容易辨認。

**驗收方式**　一般文字對比至少 4.5 比 1。測預設背景的不同高度，並確認自訂背景時仍可辨讀。

**程式位置**　[phone-character-app.tsx L2444–2448](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/phone-character-app.tsx#L2444-L2448) · [character.css L544–545](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/styles/character.css#L544-L545)

### 78　建立群聊前，「建立時一起加好友」的提醒被截斷

**中影響**　觸控＋程式

選擇還不是好友的阿青和小嵐。頭像下原本有「還沒加好友，建立時一起加」，在 320 × 568 上文字寬 119 px，顯示區僅 48 px，只看到「還沒加…」。下一頁只列名字。按建立時會替尚未加好友的成員加好友，影響超出建群本身。

**驗收方式**　在按建立前以不會被截斷的方式顯示將新增哪些好友。取消時保持原狀，已是好友的成員不重複新增。

**程式位置**　[group-create-modal.tsx L62–75](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/group-create-modal.tsx#L62-L75) · [group-create-modal.tsx L99–150](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/group-create-modal.tsx#L99-L150) · [chat-list.css L420](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/styles/chat-list.css#L420) · [chat.css L430–441](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/styles/chat.css#L430-L441)

### 79　圍觀模式點文字不會切換，只有小方框有效

**中影響**　觸控＋程式

320 × 568，選兩人後到「群聊名稱」。初始未勾，依次點「圍觀模式：我不加入群聊」文字和下方說明，兩次讀值仍是未勾。直接點 13 × 13 px 的方框後才勾上。再點標題仍維持勾選。外層標籤和內層方框共用點擊流程，文字點按的結果被抵消。

**驗收方式**　點標題、說明或方框都只切換一次，連點兩次回到原狀。確認建群後的成員、群主和發言權與畫面最後的勾選一致。

**程式位置**　[group-create-modal.tsx L123–148](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/group-create-modal.tsx#L123-L148)

### 80　圍觀群的提示字在三種手機寬度都被切掉

**低影響**　觸控＋量測

勾選圍觀，建立阿青、小嵐的群。輸入框已停用，提示「圍觀中，你不在這個群裡」換行後被裁切。320、360、390 px 寬下，框內可見高度都為 34 px，實際內容高度分別為 73、51、51 px。320 px 只能完整讀到「圍觀中，」。

**驗收方式**　在三個尺寸都能讀到完整原因和下一步，無須操作停用的輸入框。改字級後再驗一次。

**程式位置**　[chat-room.tsx L995–1000](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/components/chat/chat-room.tsx#L995-L1000) · [chat-input-row.css L23–32](https://github.com/kess-float-phone/momo.float.phone2/blob/749ef3a1de790902b085dcb9d4a85355a49ce25b/styles/chat-input-row.css#L23-L32)

## 本輪範圍與限制

- 320 × 568 的乾淨環境依次開啟 30 個入口，涵蓋聊天、手記、音樂、閱讀、共創、劇情、遊戲、小紅書、查手機、棲所、購物、包裹、熱點、脆、現實世界、專注、時光信、攻略本、夢境劇場、記帳、背單字、在場、漫卷、冒險、設定、資源庫、日曆、角色、主題與獨家特調。
- 在 360 × 640 以合成資料再開 17 個入口，390 × 844 以乾淨環境再開 11 個入口。額外做換角、建群、刪信、行程、站內暱稱與提示組裝等測試。開到首頁只代表巡查了該畫面，沒有逐一走完每個分支。
- 測試沒有用真實帳號、模型金鑰、私人對話或付費呼叫。外部服務請求被攔截，測試造成的網路失敗不列為缺陷。個別針對「尚未設定 API」的操作是在請求送出前觸發。
- 本報告只記錄調查，未修改 Float 程式。複驗留言請註明編號、版本、畫面尺寸、測試條件與結果。勿張貼真實金鑰或私人對話。
