# Float 新手體驗、角色回覆與記憶檢查

兩輪共 **54 項觀察**，高影響 14 項、中影響 27 項、低影響 13 項。建議先驗 **誤換身份（01）、主客顛倒（03、04、33）、收回後又看到原文（28）、重試及清空造成資料消失（30、31）**。另請留意虛擬紅包的五種狀態問題（48）。

受測版本為 [`ae31331`](https://github.com/kess-float-phone/momo.float.phone2/commit/ae3133149b7c0f7dd5ddeef06c83a5040432944e)。第一輪 01–26，第二輪 27–54，編號只對應本報告，以下按影響分組。**請在草稿 PR 的清單勾選已於目標版本複驗通過的項目**。同一原因可能影響多個入口，54 項不等於 54 個獨立成因。

## 與現有開發進度對照

整理時 `main` 已到 [`49a11a6`](https://github.com/kess-float-phone/momo.float.phone2/commit/49a11a6825ef2e1d18badb0525ce35a241a1067e)。以下依 PR 與 [Evan 的進度紀錄](https://github.com/kess-float-phone/momo.float.phone2/blob/49a11a6825ef2e1d18badb0525ce35a241a1067e/docs/evan-progress.md) 對照，尚未在新版逐項重跑。

| 進度 | 本報告編號 | 複驗重點 |
| --- | --- | --- |
| [PR 389](https://github.com/kess-float-phone/momo.float.phone2/pull/389) 已合併 | 06、15、18、47 | 群聊少括號、取消建群、日曆遮擋、改帳提醒與手動更新已有相關調整。06 仍要另測同名及全形冒號。 |
| [PR 394](https://github.com/kess-float-phone/momo.float.phone2/pull/394) 審查中 | 05、09、28、29、39 | 涵蓋引用、錯誤提示、收回、部分來源開關與陪讀書名。28 分開測新舊資料，29 逐一核對各入口。 |
| [PR 386](https://github.com/kess-float-phone/momo.float.phone2/pull/386) 審查中 | 03、04、05 | 涉及記憶出處與主客辨認。另查輸入時是否已貼錯姓名、原始更正是否在去重時遺失。 |

## 怎麼讀這份清單

- **畫面** 為 Chromium 行動觸控模擬，涵蓋 320×568、360×640、375×667、390×844。各項標出相關尺寸，未在實體 iPhone 驗證。
- **流程** 使用隔離測試資料檢查實際函式、儲存結果或解析結果。**請求** 檢視組給模型的內容，能判斷輸入是否出錯，無法保證模型最後會怎麼回答。
- **模擬** 使用固定回應、失敗情境或測試向量。**程式** 標示程式路徑，只有此標記的項目仍需實機或完整操作複驗。
- 人名、台詞及金額皆為範例。沒有使用真實對話或金鑰，未量測線上模型的發生率，也未驗證真實語音服務或雲端同步。原始碼連結固定在受測版本。

| 要查的路徑 | 原編號 |
| --- | --- |
| 身份、記憶、引用、收回與聊天資料 | 01、03–07、09–14、27–32、34、41–42、54 |
| 新手引導、桌面、日曆與小螢幕 | 02、08、15–26、52–53 |
| 劇情、共讀、遊戲、跨 App 回覆 | 33、35–40、43–46 |
| 記帳、虛擬紅包與轉帳 | 47–51 |

## 高影響（14 項）

- [ ] **01　只打開「使用者身份」就換了人**  〔畫面＋請求〕  
  全新帳號的主頁顯示「未設定身份」。先私聊「哈囉，我叫小雨」，再開設定 → 使用者身份，直接返回。系統建立兩筆範例並套用「李斯特」，日曆也換名。下一次私聊同時送出「我叫小雨」、`The user's name is 李斯特.` 和範例職業。  
  **驗收**　只瀏覽再離開，身份仍未設定。聊天、日曆與送給模型的內容都不應套用範例。  
  [user-identity.tsx L24–82](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/settings/user-identity.tsx#L24-L82) · [settings-storage.ts L1341–1349](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/settings-storage.ts#L1341-L1349)

- [ ] **02　點桌面文字卻打開下一排的 App**  〔畫面〕  
  360×640 點「聊天」文字（61, 399）開了「查手機」，第 4 頁點「現實世界」（219, 144）開了「時光信」。320×568 第一排抽查的三個文字區都落到下一排，375×667 也有重疊，390×844 未重現。點圖示本身正常。  
  **驗收**　在四種尺寸分別點圖示、文字中央與文字下緣，都只開啟標示的 App。  
  [phone-shell.css L329–353](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/styles/phone-shell.css#L329-L353) · [phone-shell.css L447–462](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/styles/phone-shell.css#L447-L462)

- [ ] **03　切換身份後，歷史訊息被冠上另一個名字**  〔流程＋請求〕  
  私聊用「小雨」，群聊用「小晴」。整理記憶的時間軸出現「小雨：我是小晴，我喜歡花生」。在 Threads 用小晴讀取舊私聊，又看到「小晴：我是小雨，我怕水」。  
  **驗收**　保留發送當下的身份，無法判定時用中性標記。兩個方向都驗，另檢查共用讀取流程的時光信。  
  [short-term-assembler.ts L266–290](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/short-term-assembler.ts#L266-L290) · [short-term-assembler.ts L423–430](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/short-term-assembler.ts#L423-L430) · [app-character-context.ts L33–41](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/app-character-context.ts#L33-L41)

- [ ] **04　群聊話題寫入記憶時，接送雙方對調仍被當作重複**  〔流程＋模擬〕  
  在相近時間已有「明天晚上七點由阿青去車站接小雨，兩人一起去餐廳吃晚餐。」再把接送雙方對調，`topicToMemberMemory` 回傳 `null`。答應改成不答應、早上九點改晚上九點也曾被略過。另以相同的模擬向量測長期記憶，09:00／21:00 及我陪她／她陪我也被判定為重複。  
  **驗收**　改變主客、否定或時段要保留更正，真正重複的敘述才合併。向量案例須另用實際服務複驗。  
  [group-topic-share.ts L90–102](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/group-topic-share.ts#L90-L102) · [memory-same-thing.ts L208–248](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/memory-same-thing.ts#L208-L248)

- [ ] **05　引用「好，就這個」進入整理流程後失去指向**  〔流程〕  
  角色接連問「我去北車接你嗎？」和「還是你來機場接我？」使用者引用第一句回「好，就這個」。聊天室看得到引用，整理記憶的輸入只剩「使用者：好，就這個」。  
  **驗收**　整理時能辨識使用者答應的是角色去北車接人，且引用原話保留原發話者。  
  [short-term-assembler.ts L423–489](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/short-term-assembler.ts#L423-L489)

- [ ] **06　群聊同名或輸出格式改變，台詞歸錯人**  〔模擬〕  
  設兩名都叫阿青的角色，分別是船長與畫家。兩行 `[阿青]: …` 都掛到最後一個 ID。另一組測試中，`[使用者]：我在門口` 用全形冒號會接到阿青上一句，用半形時則會過濾。省略方括號的「小嵐：我到樓下」也曾掛給阿青。  
  **驗收**　分開驗同名、全半形及少括號。無法唯一辨識時不代填角色，使用者台詞不可變成角色台詞。  
  [group-chat-engine.ts L174–226](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/group-chat-engine.ts#L174-L226)

- [ ] **07　刪掉禁談要求後，後續請求仍逐字帶出原文**  〔流程＋請求〕  
  傳「不要再提搬家了，我已經換了地址」，觸發一次回覆後單獨刪除該訊息。確認聊天記錄已無該句，再說「午安」。隱藏提示仍引用整句，連換地址的細節也在。  
  **驗收**　若保留禁談偏好，只留必要的主題與限制，讓使用者能檢視或清除，後續請求不再附帶已刪的完整原話。  
  [rested-topics.ts L61–84](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/rested-topics.ts#L61-L84)

- [ ] **27　群聊按「確認寫入」後，記憶落到群組名下**  〔流程〕  
  開啟「寫入記憶 → 需確認」。讓群內一名角色申請記住「小美從小害怕打雷」，按確認後顯示「已寫入長期記憶」。檢查測試資料，群組 `contactId` 下有 1 筆，申請角色下有 0 筆。群聊生成按成員 ID 取記憶。  
  **驗收**　確認卡應標出申請者。核准後該角色下可查到 1 筆，下一輪能取用，其他成員不會平白取得同一筆。  
  [chat-room.tsx L3646–3703](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-room.tsx#L3646-L3703) · [group-chat-engine.ts L462–465](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/group-chat-engine.ts#L462-L465)

- [ ] **28　角色回過別的話後，先前沒看到的收回訊息又出現**  〔請求＋模擬〕  
  私聊、群聊各傳「密語藍杏仁42」，在角色回話前收回。傳「午安」時請求正確標示沒看到，讓角色回「午安你好」，再傳「晚安」。下一次請求出現密語及「當時看過、也聊過了」。  
  **驗收**　在首次回覆前就收回的內容，後續各輪都不再送出。另測生成中收回、對方已回覆後收回。  
  [retracted-messages.ts L10–22](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/retracted-messages.ts#L10-L22)

- [ ] **29　關閉記憶來源後，部分內容仍從其他入口送出**  〔請求〕  
  以相同測試資料切換開關。關群聊上下文，一般時間軸消失，私聊仍有群聊摘要。關劇情小劇場，摘要消失，私聊仍有近期正文。關私聊上下文，Threads、時光信仍讀近期私聊，私聊也仍出現線下回歸內容。  
  **驗收**　逐一對照開關前後的請求。關掉的來源應涵蓋原文和摘要。若有刻意保留的例外，設定頁需寫清楚範圍。  
  [chat-engine.ts L2350–2363](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/chat-engine.ts#L2350-L2363) · [app-character-context.ts L33–41](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/app-character-context.ts#L33-L41)

- [ ] **30　聊天室重試失敗，原本的回覆也消失**  〔畫面〕  
  保留最後一則角色回覆「記得多穿一點」，在未設定 API 時按「重試以下」。沒有再次確認，舊回覆被移除，畫面只剩失敗訊息。  
  **驗收**　新回覆成功前保留原文，斷線、缺少設定或取消時仍可回到原對話。  
  [chat-room.tsx L5143–5169](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-room.tsx#L5143-L5169)

- [ ] **31　「只清空普通聊天記錄」也清掉共讀討論**  〔流程〕  
  同一聊天室放普通訊息 2 則、共讀討論 2 則、線下訊息 1 則。執行「清空線上聊天記錄」後，三者從 2／2／1 變成 0／0／1。  
  **驗收**　依現有說明應留下 0／2／1。若要包含共讀，執行前應明列範圍並讓使用者確認。  
  [chat-storage.ts L2172–2186](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/chat-storage.ts#L2172-L2186)

- [ ] **32　編輯或刪除原訊息後，引用仍把舊地點送給角色**  〔流程＋請求〕  
  使用者引用角色說的「南港」，再將該批角色回覆改成「松山」。引用仍留舊預覽和舊 ID，請求同時包含兩個地點。單獨刪除原訊息後，引用框及請求仍有舊文。  
  **驗收**　編輯後同步或清楚標明歷史版本，讓模型辨識最新約定。刪除後只保留必要的引用狀態。  
  [chat-storage.ts L2115–2138](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/chat-storage.ts#L2115-L2138) · [chat-storage.ts L2576–2600](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/chat-storage.ts#L2576-L2600)

- [ ] **33　多人聊天接進劇情後，不同人的話都變成同一人說的**  〔流程＋請求〕  
  開「聊天記錄接進劇情」。阿青說去火車站，小嵐說去機場，再由小嵐用語音改到高鐵站。劇情輸入把前兩句都標成阿青，第三句只留下阿青和空白。  
  **驗收**　依每則訊息的發送者標名，語音帶可用文字或明確的媒體標記，保留小嵐最後改口的資訊。  
  [story-app-base.tsx L736–743](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/story/story-app-base.tsx#L736-L743)

## 中影響（27 項）

- [ ] **08　按紙飛機後只有已讀，新手不容易發現還要按回覆鍵**  〔畫面〕  
  從角色頁按「開始聊天」，輸入訊息後按紙飛機。畫面只顯示已讀，按旁邊的 ✨ 才開始回覆。新手清單有教這一步，但第一次進房時未必已讀到。  
  **驗收**　在第一次送出的位置說明兩顆按鈕的用途。保留可連發多則再請角色回覆的玩法。  
  [onboarding-checklist.tsx L54–62](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/onboarding-checklist.tsx#L54-L62)

- [ ] **09　API 錯誤被帶進角色對話和記憶整理**  〔請求＋模擬〕  
  分別測未設定金鑰及模擬斷線。下一次對話及整理輸入中出現「⚠️ 回覆失敗」、API 設定和 Base URL 等介面說明。未觀察到金鑰外洩。  
  **驗收**　錯誤留在介面。恢復連線後，對話、短期記錄及整理輸入都不把它當角色說過的話。  
  [chat-room.tsx L4463–4471](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-room.tsx#L4463-L4471) · [short-term-assembler.ts L379–421](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/short-term-assembler.ts#L379-L421)

- [ ] **10　連續五輪同一句回覆仍全部顯示**  〔模擬＋請求〕  
  把模擬服務固定為「好，我記住了」，連續觸發五次。第 4、5 輪請求已有近三輪防重複提示，畫面仍收到五次相同回答。  
  **驗收**　針對跨輪完全相同的回覆，提供可辨識的重複提示或重試方式。另測自然短答，避免誤擋。這個測試無法推論真模型的跳針率。

- [ ] **11　「別再提」的否定、改口和主題切分不穩**  〔流程〕  
  「別再叫我喝水了」沒有觸發，「你不要再提醒我喝水了」抽成「醒我喝水」，「我沒說不要再提搬家」反而禁談。先禁談搬家，再說「我不想聊工作，想聊搬家」，搬家仍被禁止。  
  **驗收**　分句判斷要停與想重開的主題，確認雙重否定、提醒和主動重啟都反映在下一輪。  
  [rested-topics.ts L28–85](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/rested-topics.ts#L28-L85)

- [ ] **12　朋友圈指定回「好」，卻接到「不好」底下**  〔流程〕  
  留言先有「好」，之後有「不好」。讓 `extractScopedReplies` 指定回覆「好」，結果指向較新的「不好」。變換引號格式時也曾漏掉回覆。  
  **驗收**　先用留言識別碼或完整文字確認對象，驗證相反意思、同字串與不同引號。  
  [moments-reply-target.ts L6–57](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/moments-reply-target.ts#L6-L57)

- [ ] **13　補寫早期時光信，當時可用的聊天記錄消失**  〔流程〕  
  在寫信截止日前保留多則對話，再於截止日後新增 25 則。系統先取最新 24 則再篩日期，舊日期的信就讀不到當時的聊天。  
  **驗收**　先限制在寫信時間以前，再選最近的對話。補寫能看到當時資料，不能看到未來訊息。  
  [app-character-context.ts L33–41](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/app-character-context.ts#L33-L41) · [future-letters.ts L410–420](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/future-letters.ts#L410-L420)

- [ ] **14　使用者身份名稱含特殊符號，收款預覽報錯或亂碼**  〔流程＋程式〕  
  將「使用者身份」的名字設成 `小雨(`，加入接受轉帳通知後，產生預覽時拋出 `SyntaxError`。改成 `.` 後，紅包通知的許多字都變成「你」。此處讀的是使用者身份名稱。  
  **驗收**　將名字視為一般文字，只替換完整名稱。驗證括號、句點及正常姓名都能開啟聊天列表。  
  [chat-storage.ts L607–637](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/chat-storage.ts#L607-L637)

- [ ] **15　取消建群仍可能留下新好友和私聊**  〔程式〕  
  建群時選「尚未加好友」的角色，再取消。受測版在勾選當下就執行加好友及建立私聊，取消路徑未復原。  
  **驗收**　取消後好友、私聊數量與進入前相同，完成建群才新增。  
  [group-create-modal.tsx L34–41](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/group-create-modal.tsx#L34-L41)

- [ ] **16　新手教學下半部與底部導覽列重疊**  〔畫面〕  
  在 320×568 初次開啟聊天的新手清單，「開始聊天」教學落到固定頁籤下方。往下捲動才能看完整。  
  **驗收**　首屏能看見關鍵操作或清楚的繼續閱讀提示，捲到底時末項完整且可點。

- [ ] **17　從回覆失敗進設定後，難以回到原對話**  〔畫面〕  
  按錯誤卡的「去設定」能進入設定，但返回時停在設定或桌面，必須自己找回聊天室。成功回覆前，聊天列表仍顯示舊錯誤。  
  **驗收**　保留來源聊天室和待重試內容。設定完成能返回原位置並重試，列表顯示正確狀態。

- [ ] **18　日曆「時間軸」右側被新增按鈕攔截**  〔畫面〕  
  360×640 顯示五週的月份，點「時間軸」右側（309, 609），實際打開「新增行程」。  
  **驗收**　切換不同週數和視窗高度，整個時間軸按鈕都能切換檢視，只有點加號才新增。

- [ ] **19　My Space 有一排看似可操作的裝飾按鈕**  〔畫面＋程式〕  
  桌面第 2 頁的加好友、信件、選單和 `Cut / Copy / Look Up / Delete / >` 點了沒回應。同卡的頭像及名稱卻能操作。  
  **驗收**　可操作項目要有回饋，純裝飾在外觀上可以明確區分。  
  [widget-renderer.tsx L733–774](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/widgets/widget-renderer.tsx#L733-L774)

- [ ] **34　同一批有兩筆記憶申請，只出現第一張確認卡**  〔流程＋程式〕  
  在「需確認」模式讓兩名群員同批提出不同寫入要求。處理結果時以 `find` 取第一筆，第二筆沒有獨立確認入口。  
  **驗收**　兩筆都顯示申請者和內容，可逐筆同意或忽略，結果互不影響。  
  [chat-room.tsx L3646–3659](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-room.tsx#L3646-L3659)

- [ ] **35　獨立劇情同時接入聊天時，角色收到互相衝突的指示**  〔請求〕  
  選獨立劇情，再開「聊天記錄接進劇情」。請求一方面要求不帶外部記憶，同時又附上當前聊天。  
  **驗收**　介面說明哪個選項優先。送出內容應符合顯示狀態，不能要求忽略某段又把它當前情。  
  [story-engine.ts L424–430](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/story-engine.ts#L424-L430)

- [ ] **36　圍觀群能從劇情裡的小手機發言**  〔流程＋請求〕  
  一般聊天裡無法向圍觀群發言。從劇情懸浮小手機進入同一群卻可送出，請求同時出現「[小美]：…」及「小美不在群裡」。從程式看，禁言也需要複查。  
  **驗收**　圍觀群和禁言成員從每個入口都遵守同一限制，拒絕送出時說明原因。  
  [story-app-base.tsx L1751–1771](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/story/story-app-base.tsx#L1751-L1771)

- [ ] **37　劇情找不到符合的群組時，可能選到無關的群**  〔程式〕  
  準備兩個不同群組，建立成員不相符的劇情，或先開另一段劇情再切回。選群邏輯可能保留先前選項或回退到第一個群。  
  **驗收**　無符合群組時明示未選擇，先由使用者確認，再讀取或發送。切換劇情時重新核對成員。  
  [story-app-base.tsx L723–737](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/story/story-app-base.tsx#L723-L737) · [story-app-base.tsx L760–767](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/story/story-app-base.tsx#L760-L767)

- [ ] **38　劇情小手機再次顯示收回原文，還混入共讀訊息**  〔流程＋程式〕  
  在一般私聊收回一則訊息，另留一則平常隱藏的共讀討論。再由劇情小手機開同一個聊天，原文與共讀內容都能進入列表。  
  **驗收**　小手機套用相同的收回及可見性規則。接進劇情時也要確認不把隱藏原文送出。  
  [story-app-base.tsx L736–743](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/story/story-app-base.tsx#L736-L743) · [story-app-base.tsx L2547–2552](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/story/story-app-base.tsx#L2547-L2552)

- [ ] **39　連續換書後，討論紀錄看不出在哪裡換了書**  〔流程〕  
  和同一角色陪讀甲書後立刻換乙書，兩本討論混在同一份記錄。整理內容開頭是甲書、結尾是乙書，中間沒有明確切換點。  
  **驗收**　討論列表和每段輸入能辨識所屬書籍，書中事件和使用者親身經歷分得開。  
  [short-term-assembler.ts L1104–1146](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/short-term-assembler.ts#L1104-L1146)

- [ ] **40　共讀送出後，角色沒有回覆也沒有失敗說明**  〔流程＋程式〕  
  未設定 API 時傳送共讀討論，使用者訊息已保存，等待提示消失。生成函式可回傳空值，畫面沒有提供原因或重試入口。  
  **驗收**　保留原訊息並顯示可操作的提示，完成設定後能重試且不重複送出。  
  [reading-engine.ts L82–91](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/reading-engine.ts#L82-L91) · [reading-engine.ts L454–462](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/reading-engine.ts#L454-L462) · [reading-viewer.tsx L1514–1582](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/reading/reading-viewer.tsx#L1514-L1582)

- [ ] **41　已收回原文在「查詢聊天記錄」裡仍直接可見**  〔畫面＋流程〕  
  在聊天室收回一則文字，開「查詢聊天記錄」後不必搜尋就能看到原文。匯出的資料也同時包含原文和收回旗標。  
  **驗收**　一般查詢遵守聊天室的收回顯示。若完整備份刻意保留原文，匯出前明示內容與範圍。  
  [chat-settings-panel.tsx L281–305](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-settings-panel.tsx#L281-L305)

- [ ] **42　匯入數字暱稱時，台詞被併入上一位發言者**  〔畫面＋流程〕  
  匯入四則記錄，其中一行「1234：我不帶傘」接在阿青後面。結果只顯示三則，該句併給阿青，略過數仍為 0。  
  **驗收**　數字暱稱可以單獨辨識，無法判定時在預覽提示，讓使用者修正歸屬。  
  [chat-text-import.ts L37–74](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/chat-text-import.ts#L37-L74)

- [ ] **43　真心話大冒險呼叫失敗時，不同角色說出相同台詞**  〔模擬〕  
  讓兩名角色面對三個不同問題並模擬 API 失敗，都出現「……讓我想想該怎麼說。這種事，本來是不打算告訴別人的。」這句也被帶進遊戲摘要。  
  **驗收**　清楚區分生成失敗和正式回答，提供重試，不把備用台詞當成角色真的透露過的事。  
  [game-builtin-html.ts L6](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/game-builtin-html.ts#L6)

- [ ] **44　遊戲記憶寫入失敗仍提示已記住**  〔模擬〕  
  讓真心話大冒險的 `recordGameEvent` 回傳失敗，結束畫面仍顯示「已把今晚寫進…的記憶」。  
  **驗收**　依實際寫入結果顯示成功或失敗。失敗時可重試，同一局只存一次。  
  [game-builtin-html.ts L6](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/game-builtin-html.ts#L6)

- [ ] **45　回覆達到長度上限時，非正文欄位被當成角色回答**  〔模擬〕  
  在相容 OpenAI 的測試回應中，讓 `content` 空白、`finish_reason` 為 `length`，在 `reasoning_content` 放測試標記。Threads、慢信回信、背單字鼓勵、記帳月底回顧都顯示了該標記。  
  **驗收**　只顯示有效的最終正文。缺少正文或被截斷時提示未完成，測試標記不得出現在顯示及儲存結果中。  
  [api-helpers.ts L424–459](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/api-helpers.ts#L424-L459)

- [ ] **46　多段文字格式在四個入口顯示成 `[object Object]`**  〔模擬〕  
  在上一項四個入口把 `message.content` 改為含文字區塊的陣列。四處都把物件直接轉成字串，使用者看不到回答內容。  
  **驗收**　依順序讀取可顯示文字，舊有純字串仍正常。無法解析的格式要顯示可理解的錯誤。  
  [api-helpers.ts L424–459](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/api-helpers.ts#L424-L459)

- [ ] **47　記帳改了支出，月底回顧仍沿用舊數字**  〔流程＋模擬〕  
  相同月份、同一角色，先以支出 100 產生回顧，再把支出改成 2,300 並重新查看。畫面仍寫 100，兩次查看合計只發出一次請求。  
  **驗收**　內容過期時標明帳目已變動，更新後採用 2,300。切換角色時也應只顯示該角色的結果。  
  [ledger.ts L91–111](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/ledger.ts#L91-L111)

- [ ] **48　虛擬紅包的收回、拒收、領取與餘額不一致**  〔畫面＋流程＋模擬〕  
  在獨立測試帳本分開測五種狀況。① 10,000 發 12.30 後收回，餘額仍為 9,987.70 且無說明。② 收回後仍可領。③ 發 10 後模擬重複拒收，餘額從 10,000 到 9,990 再到 10,010。④ 群組把 0.01 分三份，首份出現 −0.01。⑤ 群裡顯示已拒收，資料仍為待領，之後可再領。  
  **驗收**　收回時明示資金狀態。拒收、領取、退款各自只能生效一次，結束後不再互轉。各份非負、合計等於原額，無法分配時阻止送出。僅涉及 App 內虛擬餘額。  
  [chat-room.tsx L2496–2653](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-room.tsx#L2496-L2653)

## 低影響（13 項）

- [ ] **20　My Space 統計文字擠出卡片**  〔畫面〕  
  360×640 查看桌面第 2 頁，Following、Follower、Like 超出原本的卡片區域，貼近下方裝飾選單。  
  **驗收**　統計數字、標籤和選單在小尺寸仍各自完整，不互相遮擋。  
  [widget-renderer.tsx L768–774](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/widgets/widget-renderer.tsx#L768-L774)

- [ ] **21　尚未設定位置，桌面已顯示固定的 63°**  〔畫面＋程式〕  
  全新狀態下，桌面裝飾文字有 `63°`，另一頁的天氣元件卻顯示未設定位置。該數值來自預設文字。  
  **驗收**　沒有天氣資料時，使用者能分辨裝飾與即時讀數，兩處狀態一致。  
  [widget-renderer.tsx L1898–1906](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/widgets/widget-renderer.tsx#L1898-L1906)

- [ ] **22　新帳號的訪客和聊天數看起來像真實活動**  〔畫面＋程式〕  
  僅 1 名聯絡人、0 篇發文時，主頁訪客有 1,251。計算為 `1234 + 17 × 聯絡人數 + 43 × 發文數`，聊天數也直接取聯絡人數。  
  **驗收**　標明模擬統計，或讓名稱、數值和實際統計來源一致。  
  [user-profile-panel.tsx L186–213](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/user-profile-panel.tsx#L186-L213)

- [ ] **23　「未設定身份」無法點擊，提示與選單名稱不同**  〔畫面〕  
  在聊天主頁點「未設定身份」沒有動作，點頭像看到「使用者資訊」提示，設定裡的入口卻叫「使用者身份」。  
  **驗收**　統一名稱，未設定時能從主頁直接抵達正確設定頁。

- [ ] **24　棲所深色畫面的提示文字對比偏低**  〔畫面＋程式〕  
  深色底上，11px 副標與 13px「還未生成 ta 的房間」對比分別約為 2.4:1、4.1:1，小字較難辨識。  
  **驗收**　按實際背景複驗，普通文字對比至少達 4.5:1，淺色與深色都檢查。  
  [dwelling.css L7–11](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/styles/dwelling.css#L7-L11) · [dwelling.css L80–86](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/styles/dwelling.css#L80-L86) · [dwelling.css L133–142](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/styles/dwelling.css#L133-L142)

- [ ] **25　購物空白狀態的說明在第一屏之外**  〔畫面〕  
  360×640 第一次打開購物，約 340px 的空白佔住首屏，往下捲才看到空狀態說明，容易誤認仍在載入。  
  **驗收**　第一次打開即可辨認目前沒有內容，也能看到下一步。

- [ ] **26　聊天和 API 設定的圖示缺少可辨識名稱**  〔畫面〕  
  檢查聊天加號、表情、貼圖及 API 設定的編輯、刪除圖示，部分只有圖案，缺少可讀的按鈕名稱。API 圖示外觀約 18px，實際觸控範圍另需量測。  
  **驗收**　以螢幕閱讀器逐顆聚焦時能辨識用途，實機檢查相鄰按鈕是否容易點錯。

- [ ] **49　群聊先後轉給兩個人，第一個人無法領取自己的款項**  〔流程〕  
  在同一群組依序轉給甲、乙，再讓甲領第一筆。沒有錯誤提示，兩筆都停在待領。  
  **驗收**　依收款人與交易識別碼找到正確一筆，甲領完後乙仍可獨立領取。  
  [chat-room.tsx L2656–2667](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-room.tsx#L2656-L2667)

- [ ] **50　金額輸入兩個小數點，送出時悄悄截斷**  〔畫面＋程式〕  
  在金額欄輸入 `12.3.4` 仍可送出，最後按 `12.30` 處理。  
  **驗收**　格式有誤時阻止送出並標示原因，確認畫面的數值與實際扣款相同。  
  [rich-input-modals.tsx L110–115](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/rich-input-modals.tsx#L110-L115)

- [ ] **51　編輯紅包祝福後，卡片與角色看到不同版本**  〔畫面＋請求〕  
  打開既有紅包編輯，欄位起初為空。改存「生日快樂」，卡片和直接送給角色的內容仍是「恭喜發財，大吉大利」，時間軸卻是「生日快樂」。  
  **驗收**　帶入原值，儲存後卡片、直接對話和記憶時間軸都使用同一份最新祝福。

- [ ] **52　餘額管理的銀行卡內容在小螢幕被裁掉**  〔畫面〕  
  320×568 時卡片可見高度約 134px，內容約需 207px。360×640 仍有裁切和換行，375×667 略溢出，390×844 正常。  
  **驗收**　四種尺寸都能讀到關鍵資訊，放大字體後仍可捲到完整內容。

- [ ] **53　「番外指令模式」最後一字單獨換行**  〔畫面〕  
  320×568 展開聊天室加號面板，「番外指令模式」的「式」獨佔一行。  
  **驗收**　窄螢幕下整行或按語意分行，文字和關閉按鈕都看得清楚。  
  [chat-room.tsx L918–930](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/components/chat/chat-room.tsx#L918-L930)

- [ ] **54　查手機仍用使用者視角，已收回貼圖名稱也會出現**  〔畫面＋請求〕  
  使用者向阿青發起語音通話，再進阿青手機看真實對話，仍顯示「你向阿青發起了語音通話」。收回一般文字後內容有隱藏，收回貼圖後名稱仍在畫面及生成資料中。  
  **驗收**　以手機持有者為基準標明誰撥給誰。文字、貼圖等媒體一律檢查收回狀態，生成資料遵守相同規則。  
  [checkphone-engine.ts L1080–1113](https://github.com/kess-float-phone/momo.float.phone2/blob/ae3133149b7c0f7dd5ddeef06c83a5040432944e/lib/checkphone-engine.ts#L1080-L1113)
