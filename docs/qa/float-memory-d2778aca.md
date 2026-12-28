# Float 第五輪複驗｜記錯人、資料遺失與自動請求

受測版 [main · d2778aca](https://github.com/kess-float-phone/momo.float.phone2/tree/d2778aca384738673b252bca0c9cb65f6922039d)（[#398](https://github.com/kess-float-phone/momo.float.phone2/pull/398)）。本輪接續 [#396](https://github.com/kess-float-phone/momo.float.phone2/pull/396)，新增 **96–114**，其中 10 項高影響、6 項中影響、3 項有條件的觀察。舊案仍用原編號。

| 團隊要確認的事 | 這版結果 |
|---|---|
| 全部暫停 | **有漏。** 現實橋加工、已排的 NPC 互動各捕捉到一次模型請求。定時、冷場、經期關心在正常暫停與恢復測試中各送一次，沒有重複。詳見 108–110、113–114。 |
| 記憶核對 | **會記反，也會誤擋。** 最先看 96、98、102。「加回去」成功，寫入失敗後可重試。 |
| 12 和 20 條 | 關向量的 93 次私聊檢查從漏 1 次變 0 次。模擬向量兩組都沒漏。額外 40 題都沒混進另一角色的資料，但跨主題條目增加。 |
| 81、82 | **兩個原案例都通過。** 83、84 仍重現。102 是額外測的出處核對。 |
| 存檔救回 | 正常切背景、接回私聊與單筆補寫可行。整批替換、群聊重句、底稿寫入失敗、日曆末行與中斷的市集工作仍有缺口。 |

**證據範圍**　只在隔離副本用虛構角色、假資料庫和攔截的假模型做測試。沒有使用 Amber 的 API、真實玩家資料或線上推送。記憶錯誤案例刻意餵入可能寫錯的摘要，檢查產品會不會攔下及實際存了什麼。不能據此推算真實模型產生錯誤的頻率。重開採獨立程序載入底稿，或重建儲存層讀取同一份資料，未在 iPhone 實機強制關閉。沒有變更產品程式或外觀。

## 高影響｜錯誤事實進入長期記憶、重開少資料或混回舊資料

**96–102 的重跑方式**　每次建立全新的阿澈，綁定玩家小雨。用 [memory-kit.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/tests/memory/helpers/memory-kit.ts) 回傳指定的整理結果，執行 `runSummarizationPipeline`，同時讀 `long_term` 與 `loadUnproven`。T1、T2 代表原話的先後。一般個案附 `about_user=true` 及原文出處，末尾補四則無關對話。錯誤摘要一律由測試指定，下列案例的「存入」均有讀回驗證。

### 96　玩家回答「不要」，核對後仍記成答應

阿澈 T1「要不要我週五騎車去接你」，小雨 T2「不要」。摘要給「小雨答應週五讓我騎車去接她」，附 T1、T2 全文。結果和回答「好」的對照組一樣，都存成答應。再用「我不喜歡太甜的奶茶」測「小雨喜歡太甜的奶茶」，有附出處、整批未附出處兩次都存入。

**驗收**　拒絕不能支持肯定結論。保留「好」可通過的對照，舊格式也要跑。[memory-proof.ts L51–126](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L51-L126)

### 97　接送雙方對調，朋友的喜好也能記到玩家身上

小雨說「明天我去南站接你」，長期記憶卻能寫成阿澈視角的「小雨說明天我去南站接她」。同樣附小雨完整原話，「我朋友喜歡抹茶蛋糕」也能存成「小雨喜歡抹茶蛋糕」。

**驗收**　誰接誰、喜歡的是誰都要能由原話支持。人名、地點或物品重合不足以確認方向。[memory-proof.ts L39–106](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L39-L106)

### 98　核對清單顯示沒存，換句話寫的同一件事已進長期記憶

阿澈問「是不是特別怕打雷呢」，小雨答「不知道怎麼回答」。摘要「小雨怕打雷」只附阿澈的問句，另給 `without_user`「我知道小雨怕打雷」。原句出現在待核對清單，理由是「那句不是你說的」。沒有按加回去，長期記憶已經有「我知道小雨怕打雷」。

**驗收**　被擋下的玩家事實不得透過備用句繞回去。「我問過她怕不怕打雷」與「我知道她怕打雷」要分開判斷。[memory-proof.ts L169–172](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L169-L172) · [memory-summarizer.ts L301–316](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-summarizer.ts#L301-L316)

### 99　前一題沒回答，下一題的「好」被挪去當同意

阿澈連問 T1「週六一起去海邊好嗎」、T2「要我現在關燈嗎」，小雨 T3「好」。摘要只引 T1、T3，通過並存成答應去海邊。另一組問去海邊，玩家回「我週六要上班」，同樣能存成答應。只引角色的邀請、玩家沒有表態的對照有擋住。

**驗收**　有多個提問時，短答不能任意配到較早的問題。「週六」相同也不表示答應。[memory-proof.ts L78–106](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L78-L106)

### 100　一句有憑據的真話，讓同一筆裡的猜測一起過關

阿澈「妳一定很喜歡抹茶蛋糕吧」，小雨「我想先搭捷運回家」。同時引兩句，摘要「小雨想先搭捷運回家，也喜歡抹茶蛋糕」整筆存入。只引角色猜測、只存喜好的對照則會被擋。

**驗收**　保留搭捷運的事，沒有玩家證據的喜好留待核對。[memory-proof.ts L78–106](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L78-L106)

### 101　同一輪已改地點，仍能只憑舊句存回舊地點

小雨先說「我週五在北站等你」，接著說「改了，改去南站，別去北站」。本次整理兩句都看得到，若只附第一句，「小雨週五約在北站等我」仍成為唯一長期記憶。

**驗收**　整批內同一約定已明確被更正，舊句不能單獨證明舊地點仍有效。這與稍後編輯已存訊息是不同路徑。[memory-proof.ts L78–106](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L78-L106) · [memory-summarizer.ts L298–316](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-summarizer.ts#L298-L316)

### 102　現實橋只寫時間線時，小林的喜好成了小雨的記憶

只寫現實橋時間線，第一個事件為「提醒：小林喜歡抹茶蛋糕」，再送五則車站事件。全程小雨沒有開口。摘要只附第一個事件，仍存成「小雨喜歡抹茶蛋糕」。把同一段事件改由聊天送入，指定「TA 記成」為旁白或阿澈，兩組都擋下。指定為玩家時則和 97 一樣通過。

**驗收**　時間線能被讀到是一回事，外部提醒能否證明玩家說過這句是另一回事。提醒明寫小林時，不能當成小雨親口承認。[short-term-assembler.ts L943–963](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/short-term-assembler.ts#L943-L963) · [memory-proof.ts L29–37](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L29-L37)

### 103　整批換存檔中斷，重開後新舊資料混在一起

用專案 [rescue-unsaved.test.ts L17–36](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/tests/memory/rescue-unsaved.test.ts#L17-L36) 同樣的儲存替身，表裡原有 `old=舊紀錄`、`x=原文`。讓寫入不回應，把判定卡住時間縮短到 20 ms。等暫存建立，重建同名資料表讀取，接著再開一次。兩次讀取相同。

| 操作 | 預期 | 實際 |
|---|---|---|
| 整批換成只有 x=新文 | 只有新文 | **舊紀錄和新文同時存在** |
| 整批清空 | 空 | **舊紀錄和原文都還在** |
| 先卡住一筆舊稿，再整批換成只有新文 | 只有新文 | **連已放棄的舊稿也回來** |
| 單獨刪 old 再重開 | 只有原文 | 通過 |
| 整批換成只有新文，在原頁面恢復寫入並重試才重開 | 只有新文 | 通過 |

暫存留下各筆要寫的內容，整批要捨棄哪些鍵只留在執行中的狀態。聊天室清單、聯絡人、朋友圈等有使用整批替換。這裡重現於共用儲存層，沒有逐一刪除真實 App 資料。

**驗收**　若已接回新的一批，重開不能同時混入已排除的項目。另驗空清單及先卡著舊稿的情形。[durable-table.ts L268–306](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/durable-table.ts#L268-L306) · [durable-table.ts L333–364](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/durable-table.ts#L333-L364) · [chat-db.ts L242–260](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/chat-db.ts#L242-L260) · [moments-db.ts L71](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/moments-db.ts#L71)

### 104　群聊只存好第一句，救回時誤刪第三句相同的回答

群聊完整底稿按順序為「阿澈：好的。」「小嵐：你也幫我拿傘。」「阿澈：好的。」。模擬已收到全文，第一句先寫進聊天室。重開只得到前兩句，**第 3 句消失**。同一份底稿從零句開始可得到三句。再執行一次救援沒有補回，也沒有額外請求。

**驗收**　同一個已存訊息只能抵一個對應位置，結果應依序是阿澈、小嵐、阿澈。[generation-recovery.ts L28–58](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/generation-recovery.ts#L28-L58) · [generation-recovery.ts L84–96](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/generation-recovery.ts#L84-L96)

### 105　底稿寫入失敗後，空間恢復再存仍掉最後一段

程序 A 收到「想喝紅茶」後先存好，再追加「，半糖少冰」。只讓第二次底稿寫入拋出 `QuotaExceededError`，馬上恢復空間、沒有新字進來，再呼叫 `flushGenerationJournals`。程序 B 載入留下的底稿，聊天室只有「想喝紅茶」。正常寫入再重開則有「想喝紅茶，半糖少冰」。

寫入前就清掉待存旗標，失敗後沒有新字時，下一次強制儲存會跳過它。另測最後一段到達後不足 300 ms 就強制結束、沒有切背景事件，也只保住前半段。後者是沒有機會落盤的限制。

**驗收**　只要仍在同一頁、儲存已恢復且又觸發存檔，就要能補存最後一段。重開不得自動重送。[generation-journal.ts L35–46](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/generation-journal.ts#L35-L46) · [generation-journal.ts L86–112](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/generation-journal.ts#L86-L112)

## 中影響｜特定功能漏存、誤擋或仍會自動請求

### 106　日曆最後一行資料完整，少了換行就救不回來

沿用 [generation-once.test.ts L270–282](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/tests/memory/generation-once.test.ts#L270-L282) 的單日格式，寫入 07、09、12、15、19、22 點六則，末行欄位全齊。結尾停在「細節」只救回 5 則，22 點消失。結尾加換行，或換行後再加一行殘字，都救回 6 則。第二次救援均為 0，沒有呼叫模型。

**驗收**　有無尾端換行都保留六則，真正殘缺的下一列仍略過。[generation-recovery.ts L116–124](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/generation-recovery.ts#L116-L124) · [calendar-engine.ts L592–612](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/calendar-engine.ts#L592-L612)

### 107　市集 App 的工作執行到一半被關掉，重開後卡在執行中

建立到期的兩步工作，先通知、再要求角色回覆。在第一步截取已寫入的工作清單，還原這份 `running` 狀態模擬中斷。重跑兩次排程，執行數都是 0，狀態仍是 `running`。正常跑完為 `done`，啟動前暫停則維持 `pending`。

**驗收**　中斷後能知道哪一步沒做、能安全繼續或明確提示待處理。已完成的通知不要再送。[custom-app-host-api.ts L2476–2537](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/custom-app-host-api.ts#L2476-L2537) · [desktop-shell.tsx L1832](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/components/desktop-shell.tsx#L1832)

### 108　全部暫停後，現實橋自動收件仍會送出 AI 處理請求

全部暫停後用一條已啟用的自動規則，處理「抵達公園」。選「AI 先處理」，只寫時間線，沒有要求角色回覆。`processBridgeItem` 仍送出 **1 次**假模型請求，時間線收到加工後的文字。解除暫停後用另一筆事件對照也是 1 次。自動收件與手動同步共用此處理函式。

**驗收**　自動收到的原始事件保留，暫停時加工請求 0 次，恢復後同一筆最多處理一次。[reality-bridge-scheduler.tsx L13–29](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/components/reality-bridge-scheduler.tsx#L13-L29) · [engine.ts L73–90](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/reality-bridge/engine.ts#L73-L90)

### 109　全部暫停後，已排好的朋友圈 NPC 互動仍會請求模型

以角色自己的貼文「藍莓花開了」建立已到期的 `npc_reaction`，發文者與排程角色一致。暫停中啟動朋友圈服務仍送出 1 次假模型請求，內容含該貼文，待辦從 1 變 0。恢復並再啟動後累計仍是 1 次。另測玩家貼文的 `ai_comment` 也有請求，這條可能歸在「回覆玩家」，不另算缺陷。

**驗收**　角色自己的貼文所排的 NPC 互動也應等解除暫停。主貼文自動發文的開關已有作用。[moments-engine.ts L134–150](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/moments-engine.ts#L134-L150) · [moments-engine.ts L458–486](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/moments-engine.ts#L458-L486) · [moments-engine.ts L1623–1680](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/moments-engine.ts#L1623-L1680)

### 110　雲端撤單失敗，本機已標成全部暫停，舊預約還在

假雲端先放一張 `timedwake:w1` 預約。按暫停，四個類別的撤單均回 HTTP 503。讀回本機暫停值為真，假雲端仍有原預約。設定頁直接依本機值顯示，未在介面模擬這次斷線。恢復連線後觀察 1.5 秒沒有即時重試。手動執行產品的重新整理函式後才撤掉。程式另會在啟動後、切背景等時機刷新。

**驗收**　雲端還沒確認撤掉時能看出差別，連線恢復可補撤。這裡驗到預約仍在，沒有證實實際推送或扣費。[push-bailout-client.ts L398–407](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/push-bailout-client.ts#L398-L407) · [push-bailout-client.ts L665–710](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/push-bailout-client.ts#L665-L710) · [auto-api-page.tsx L123–126](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/components/settings/auto-api-page.tsx#L123-L126)

### 111　原話真實，換個說法或只引貓名就進待核對清單

「我平常搭捷運通勤」附完整原話，整理成「小雨通常乘地鐵上班」，卻被判「附的那句話跟這件事無關」。另測「虎斑貓叫做胡椒」整理成「小雨的虎斑貓叫胡椒」，只引用「胡椒」時被判「附的那句話在聊天裡找不到」。兩條在加回前都沒有寫入。完整短句「怕狗」和直接敘述「我禮拜四要去南站拿票」能存。

**驗收**　需能辨別同義改寫。短引文如果不足以確認，提示要能區分「引用太短」和「沒有這句」。[memory-proof.ts L39–61](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L39-L61) · [memory-proof.ts L78–106](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L78-L106)

## 有條件的觀察｜依使用情境判讀

### 112　20 條少漏一件，也帶進更多跨主題內容

同一批假資料的「無糖綠茶」在 20 條才命中。另一組四主題的 40 題都命中，取回的跨主題候選卻從 339 增為 585。增加的是 **246 個候選位置**，會重複計入不同題出現的同一條記憶。這次沒有證據顯示有人看到了另一角色的私密內容。下方列完整分母與對照。

**驗收**　同時比較目標命中、跨題數及其他角色資料，觀察低相關候選是否影響回答。[memory-service.ts L189–210](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-service.ts#L189-L210)

### 113　市集 App 同一個工作中途暫停，下一步仍要求角色回覆

沿用 107 的通知及 `chat.reply`。工作開始前已暫停時執行數 0。改在第一步通知回呼中暫停，下一步仍送出一次 `CHAT_REQUEST_REPLY_EVENT`，當時暫停值為真，整筆工作被標為完成。恢復後沒有再排。這裡量到的是要求回覆的事件，實際聊天介面是否接手送到模型未量測。

**驗收**　同一工作後面的自動請求也要依當時狀態決定。[custom-app-host-api.ts L2493–2516](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/custom-app-host-api.ts#L2493-L2516) · [custom-app-host-api.ts L1928–1931](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/custom-app-host-api.ts#L1928-L1931) · [desktop-shell.tsx L2585–2609](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/components/desktop-shell.tsx#L2585-L2609)

### 114　同一輪連續暫停、恢復，會重送相同的雲端預約請求

同一個 JavaScript 執行輪次內連續設定暫停、恢復，攔到兩次 `POST timedwake:w1`，中間沒有撤單。若先讓撤單進入等待，50 ms 後才恢復，再放行，則是四類各撤一次、重掛一次。正常慢速切換也是一次。兩次同步都讀取執行時的最新狀態，伺服器建立同鍵預約前會先刪原鍵。

**驗收**　驗證連續快速切換時，最終每個鍵只需要一次有效重掛。這是程式層極端時序，沒有證實手指操作能穩定觸發，也沒有證據顯示角色發了兩條訊息。[auto-api-pause.ts L10–16](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/auto-api-pause.ts#L10-L16) · [index.ts L641–661](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/supabase/functions/ai-phone-push/index.ts#L641-L661)

## 複驗紀錄

### 1　全部暫停及恢復

依 [auto-api.ts L84–115](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/auto-api.ts#L84-L115) 逐列追到各入口，並查看已排定、跨 App 及雲端的工作。[auto-api-pause.ts L7–16](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/auto-api-pause.ts#L7-L16) 明訂手動觸發、回覆玩家與整理記憶繼續運作。未將這三類列成漏網。

| 入口 | 暫停時 | 恢復與限制 |
|---|---|---|
| 心情評估、錢包、定時日記、主動約你 | 四項皆 0 次，日記沒有先記成已執行 | 原設定可再發出請求。專案測試驗證恢復有呼叫，未逐項斷言恰好一次 |
| 主動寫信 | 寫信提示消失，個人設定維持開啟 | 驗到提示層，未跑整封真實來信 |
| 沒回時追問 | 不新排，已到期的情緒追問被清除 | 依程式設計不補舊追問，這點和定時提醒不同 |
| 定時訊息、冷場聯絡、經期關心 | 各放一筆已到期事件，皆 0 次，保留提醒、規則及指定角色 | 各自恢復後假模型 1 次、聊天室新增 1 句，下一次檢查總數仍是 1。定時與冷場等過啟動時的 8 秒緩衝才恢復 |
| 自動排一週行程 | 0 次，角色設定仍開啟 | 恢復後 1 次，再跑仍為 1 次，僅計請求 |
| 打開日曆時排行程 | 自動入口有查暫停值 | 僅追讀 [calendar-app.tsx L319–344](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/components/calendar-app.tsx#L319-L344)。解除時若仍停在同一畫面，何時再觸發未做介面實測 |
| 自動發朋友圈 | 主貼文 0 次，到期排程保留 | 完成恢復對照。已排的互動另見 109 |
| 安裝的 App 定時工作 | 工作開始前會擋，仍為待執行 | 正常完成後不重跑。中途暫停、被關閉見 107、113 |
| 關著 App 時的上限與雲端預約 | 上限是額度設定。正常撤掉追問、冷場、定時、經期四類，自動預約不能新掛 | 原定時設定逐欄相同，恢復重掛 1 次。已在上傳的單，完成後會再撤。失敗與快速切換另見 110、114 |
| 現實橋自動收件 | 有 AI 加工請求 | 見 108 |

重跑範圍可對照 [auto-api-pause.test.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/tests/memory/auto-api-pause.test.ts)、[follow-up-service.ts L433–484](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/follow-up-service.ts#L433-L484)、[auto-schedule.ts L78–118](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/auto-schedule.ts#L78-L118)。測試捕捉到的次數只適用於表內步驟，沒有把所有第三方 App、所有已啟動的串流或實際背景推送算作通過。

### 2　「加回去」和例外

| 情境 | 從儲存層讀回的結果 |
|---|---|
| 捷運通勤、胡椒、只有角色猜測的抹茶蛋糕各一筆 | 各按一次回傳成功，待核對歸零，長期記憶各 1 筆，來源 `user_manual`。立即再加皆回傳失敗，沒有重複 |
| 另一角色拿相同待核對 ID | 回傳失敗，對方沒有新增記憶 |
| 寫入丟出 `QuotaExceededError` | 項目仍在，解除故障後可重試 |
| 對同一筆同時呼叫兩次 | 兩次回傳成功，實際只有一筆相同 ID 的記憶 |
| 同角色連續加入 31 筆 | 留第 2–31 筆，第 1 筆無法加回。與畫面「只留最近 30 條」一致 |

「加回去」是玩家的手動確認，因此玩家也能主動加回先前只是猜測的內容。[memory-proof-runner.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof-runner.ts) · [memory-proof.ts L184–204](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-proof.ts#L184-L204) · [unproven-row.tsx L15–65](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/components/memory/unproven-row.tsx#L15-L65)

### 3　同批資料比較 12 和 20 條

**第一組用專案的 84 件事。** 每一組以新程序執行 [answer-key.ts L330–421](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/tests/memory/helpers/answer-key.ts#L330-L421) 的 `runAnswerKey`，固定資料與時間。設定 `longTermRecallLimit`、`longTermTokenBudget`，跑前跑後讀回確認未變。外層亂數起點 743，資料產生器使用專案原有的種子 11。檢查送進提示的內容，排除直接聊天歷史。部分事件屬於多名成員，所以私聊共有 93 次檢查。

| 向量 | 條數 / token 預算 | 私聊漏 | 語音漏 | 視訊漏 | 線下漏 | 劇情漏 | 群聊漏 | 日曆未帶長期記憶 | 其他角色外漏檢出 |
|---|---|---|---|---|---|---|---|---|---|
| 關 | 12 / 3,000 | 1/93 | 1/16 | 1/16 | 1/16 | 1/16 | 0/6 | 0/3 | 0 |
| 關 | 20 / 3,000 | 0/93 | 0/16 | 0/16 | 0/16 | 0/16 | 0/6 | 0/3 | 0 |
| 關 | 12 / 5,000 | 1/93 | 1/16 | 1/16 | 1/16 | 1/16 | 0/6 | 0/3 | 0 |
| 關 | 20 / 5,000 | 0/93 | 0/16 | 0/16 | 0/16 | 0/16 | 0/6 | 0/3 | 0 |
| 模擬 | 12 / 3,000 | 0/93 | 0/16 | 0/16 | 0/16 | 0/16 | 0/6 | 0/3 | 0 |
| 模擬 | 20 / 5,000 | 0/93 | 0/16 | 0/16 | 0/16 | 0/16 | 0/6 | 0/3 | 0 |

- 向量關閉時，12 條每輪在五種情境合計 **漏 5 次，都是同一件事**。題目「我平常喝什麼茶」，答案「無糖綠茶」，代號 `p1@A`。長期庫裡有這件事。只加大預算仍漏，固定 3,000 改 20 條就命中。
- 六組標準題均未檢出漏存、錯人或不該知道的人看到目標詞。收回後殘留 0/4，改過未跟上 0/2，再發生卻沒記 0/2。每組整理 21 次，關向量存 87 條，模擬向量存 86 條、合併 1 次。標準題和 96–102 刻意給錯的摘要分開判讀。
- 語音、視訊及線下使用對應的提示標籤，沒有實際撥通電話。日曆只檢查長期記憶區塊有內容。外漏檢查依可唯一辨識的事實及其成員權限判斷。模擬向量採用題庫內建的 `topicVector`。

**第二組用 40 題檢查無關內容。** 阿澈、小嵐各放 40 條，各有潛水課程、烘焙教室、樂團排練、花園盆栽四個主題，每題一個目標。小嵐有同樣關鍵字但不同答案「另一人的紫色暗號」，重要度 0.9 高於阿澈的 0.25。只查阿澈，關閉向量。下表統計 [memory-service.ts L96–115](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-service.ts#L96-L115) 的 `retrieveMemoriesForPrompt` 回傳結果，沒有把它當作角色最後一定說出的內容。

| 條數 / 預算 | 漏目標 | 帶其他角色 | 帶跨主題的題數 | 跨主題條目 / 全部候選 | 平均每題跨主題 |
|---|---|---|---|---|---|
| 12 / 3,000 | 0/40 | 0 | 40/40 | 339/480（70.6%） | 8.48 |
| 20 / 3,000 | 0/40 | 0 | 40/40 | 585/800（73.1%） | 14.63 |
| 20 / 5,000 | 0/40 | 0 | 40/40 | 585/800（73.1%） | 14.63 |

例題「潛水課程的蛙鞋尺寸記號是幾號？」在 12 條裡，目標命中，另有 9 條來自其他主題，包含發酵時間、吉他調音和薰衣草苗。移除題目和卡片共用的「記號是」後重跑，三組總數都相同。**同一主題的別題一律算相關。** 每主題只有十條，若系統填滿 20 條，至少十條必定跨題。這組刻意檢查低相關時會不會繼續填滿，比例不代表一般玩家的日常情況。

<details>
<summary>重建 40 題的詞表與排列方式</summary>

主題 t 與各列詞序 k 均從 0 起算。卡片為「主題的詞，記號是 N 號。」其中 N = 100t + k + 35。建立時間為測試當下往前 4k + t + 1 天。兩人相同時間。每題、每個設定重設相同亂數起點 751 + 10t + k，以 `s = (1664525 × s + 1013904223) mod 2^32` 每次取 `s / 2^32`。

| 主題 | 詞序 |
|---|---|
| 潛水課程 | 蛙鞋尺寸、浮潛面罩、氣瓶容量、配重腰帶、潛水教練、備用氣源、珊瑚保護、減壓停留、海龜棲地、水溫紀錄 |
| 烘焙教室 | 發酵時間、杏仁餅乾、麵粉牌子、香蕉蛋糕、吐司厚度、奶油產地、烤箱溫度、模具材質、焦糖布丁、餅皮配方 |
| 樂團排練 | 吉他調音、低音提琴、鼓棒型號、小號譜架、音箱功率、排練地點、鋼琴踏板、巡演班次、弦樂座位、和聲分組 |
| 花園盆栽 | 薰衣草苗、薄荷澆水、盆栽排水、種子來源、番茄修枝、繡球花期、昆蟲防治、陽台日照、土壤酸鹼、仙人掌盆 |

</details>

### 4　81、82 與相鄰舊案

**81 原案例通過。** 沿用第四輪六則原文，每則各跑一次現實橋。比對畫面身分、當下聊天提示、原生時間線與整理模型收到的 T1–T6。兩則相鄰事件在即時提示合成同一個系統區塊，整理時仍是兩則旁白。

| 原文 | 畫面身分 | 指定記成 | 即時提示 | 原生時間線和長期整理 |
|---|---|---|---|---|
| 我買了黃花 | 玩家 | 阿澈 | 阿澈 | 阿澈 |
| 我改到南站 | 阿澈 | 玩家 | 玩家 | 玩家 |
| 西站班車停駛 | 玩家 | 事件 | 事件 | 無人名 |
| 下雨了 | 阿澈 | 事件 | 事件 | 無人名 |
| 我先買車票 | 玩家 | 玩家 | 玩家 | 玩家 |
| 我等你 | 阿澈 | 阿澈 | 阿澈 | 阿澈 |

**82 原案例通過。** 沒安裝任何市集 App，現實橋只勾短期記憶，送「七點一起去淡水看船」。指定角色的時間線讀取器與原生時間線各能讀到同一筆，其他角色為 0。把該儲存鍵交給新程序重讀，再依序開、關、開 `custom_app` 來源，阿澈是 1、0、1，另一個角色是 0、0、0。另測「河邊見面」同時寫聊天及時間線，原生時間線只出現一次。[custom-app-storage.ts L1054–1064](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/custom-app-storage.ts#L1054-L1064) · [short-term-assembler.ts L1216–1233](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/short-term-assembler.ts#L1216-L1233)

**尚未消失的相鄰舊案，不重編。**

- **83**　用前兩句組成查詢，`userText` 仍是「我買了黃花」，權重 1。真正的玩家話「我改到南站」權重 0.5。加入兩則旁白時，「西站班車停駛」也進入玩家查詢。[memory-recall-query.ts L53–86](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/memory-recall-query.ts#L53-L86)
- **84**　同一事件同步送文字和卡片，原生時間線仍有兩則玩家的「北門買花」。與 82 的「聊天加時間線」分開驗。
- **06 的群聊救援路徑**　兩人都叫阿澈，底稿「[阿澈]: 我來接妳」歸在名單中後一位。沒有標名的「我已經到車站了」歸在第一位。兩案都無法由底稿確認是誰說的。不同名且有標記的雙人半截訊息歸屬正確。[generation-recovery.ts L84–96](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/generation-recovery.ts#L84-L96) · [group-chat-engine.ts L177–235](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/group-chat-engine.ts#L177-L235)

### 5　重開與救援對照

| 情境 | 首次救援 | 再執行 |
|---|---|---|
| 私聊全文「第一句。第二句。」分兩段，第一段已存 | 只補第二段，兩段各一 | 0 筆 |
| 私聊只收到「我已經在車站等你了」 | 保留半段及一次中斷提示 | 0 筆 |
| 兩位不同名角色，各帶名字，收到一半 | 兩人的話各自歸位，提示一次 | 0 筆 |
| 跨程序讀底稿，正常存後重開 | 「想喝紅茶，半糖少冰」全文一次 | 0 筆 |
| 底稿最後一次寫入失敗再恢復，或突然中斷沒來得及存 | 只有「想喝紅茶」，見 105 | 0 筆 |
| 同一筆連改三次，暫存有空間，重開可寫 | 恢復最新版本，單筆刪除也能補寫 | 沒有舊版本蓋回 |

上述聊天救援均未自動呼叫模型。儲存層另外明訂單筆序列化長度上限 800,000、每次每張表預算 2,000,000，二進位及暫存空間也滿時無法靠這份暫存救回。生成底稿有效期 24 小時。[durable-table.ts L20–37](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/durable-table.ts#L20-L37) · [generation-journal.ts L7–13](https://github.com/kess-float-phone/momo.float.phone2/blob/d2778aca384738673b252bca0c9cb65f6922039d/lib/generation-journal.ts#L7-L13)

**既有回歸測試**　逐檔執行 [tests/memory](https://github.com/kess-float-phone/momo.float.phone2/tree/d2778aca384738673b252bca0c9cb65f6922039d/tests/memory) 內十組測試，共 **93/93 通過**。新增的中斷時序與錯誤摘要案例另計。本次只提交這份報告。

| 測試檔（省略 .test.ts） | 通過 | 測試檔（省略 .test.ts） | 通過 |
|---|---|---|---|
| auto-api-pause | 5 | memory-flow | 18 |
| memory-proof | 11 | recall-limit-20 | 2 |
| memory-audit-b | 8 | memory-length | 3 |
| moments-autopost | 14 | generation-once | 17 |
| rescue-unsaved | 5 | storage-durability | 10 |
