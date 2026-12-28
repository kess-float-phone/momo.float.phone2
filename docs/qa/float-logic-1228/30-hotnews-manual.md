# 熱點逐行複查

[main · a6883275](https://github.com/kess-float-phone/momo.float.phone2/tree/a6883275066427f90dc6b50a609489dcbf46809a)　逐行讀完 8 檔，共 1,306 行。59 個失敗斷言，其中 32 個已重現的問題案例。另有 17 個對照通過。

Evan，先看三個地方。

- **讀到的意思**　NW08–12 摘要只比標題多一句，像「市府否認」或「僅限山區」，會整段消失。NW38–39 連雨量 1.5 和 15、氣溫 -5 和 5 都會合為一則且標多家。建議先保留數字與否定，再限定只刪已知來源尾綴。NW36 同一媒體兩個頻道也被算多家。
- **角色記得什麼**　NW30 同連結原本寫停班，更正為上班後再看，角色短期時間軸還只有舊標題。NW57–58 無效網址也算看過。建議時間軸保留實際點選過的最新版標題，並把動作寫成「點開」，避免角色據此假定她讀完了新聞。
- **更新失敗**　NW32–33 全部上游無可用回應卻可能成功回空，覆蓋手機日報。NW51 伺服器快取有舊結果晚到問題。NW53–54 從清單底部重新整理失敗，錯誤文字在捲動區上端，使用者會覺得按了沒反應。

|九項|核對結果與邊界|
|---|---|
|輸入|唯讀無表單。以標題、摘要、日期和連結測空白、0、負值、小數、逗號、全形、長文、表情、換行與實體碼|
|日期|午夜、跨月閏日、過去未來、台北與 UTC、整 24 小時、30 分鐘、1 小時與校時。實跑跨年和週日到週一，無週首選項|
|清單|0、1、單源 5/6、20/21、重複標題和連結、同分、淘汰最舊、整批消失|
|時機|雙擊新聞、兩次並行刷新、慢回、重讀快取、網路失敗。沒有切角色入口|
|條件|來源和媒體、欄位缺值、嚴格與包含邊界、標題去重、日期備援|
|錢和次數|無金流或生成。核上游請求數、每小時同址去重與閱讀上限|
|一致|標題和摘要、更正前後、畫面與角色讀到的標題、有效更新及快取|
|誰看得到|角色短期時間軸開與關，無私聊、群組或收回入口，也不直接調用模型、角色卡或世界書|
|失敗時|502、維修頁、空回、壞資料、離線失敗提示、重新整理和空頁重試|

對照舊 HN1 和 HN2 均通過。NW01–31 用原 lib。NW32–52 逐案載入原 GET，模擬時鐘和五個來源的 XML，沒有請求新聞網站。NW53–60 是 360×660 的離線 Chromium，奇數正常、偶數省電。原頁殼、元件、陳列和省電樣式，替代 KV、圖示與網路，取消連結的外部導航。兩模式第 20 則可展開與收合，展開本身不算已讀，雙點只留一筆。空頁可重試，放大字級後長標題仍能到底。並行為同一程序中兩次獨立請求，未使用兩部裝置。各例按斷言計。

## 已重現

測試編號連到測試檔，正式程式行號固定在受測版本。

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[NW01](../../../tests/logic-1228/30-hotnews-manual.test.ts#L18)|中|新空表被舊回應覆蓋<br>[lib/hot-news.ts:87-90](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L87-L90)|快取較新的空清單，才回舊版|寫成舊的一篇|保留較新的空表|
|[NW05](../../../tests/logic-1228/30-hotnews-manual.test.ts#L22)|中|同連結重複<br>[lib/hot-news.ts:35-50](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L35-L50)<br>[components/hotnews/hot-news-app.tsx:122-124](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L122-L124)|兩筆標題不同，連結相同|兩筆同鍵|保留新版|
|[NW08](../../../tests/logic-1228/30-hotnews-manual.test.ts#L26)|高|否認消失<br>[lib/hot-news-text.ts:53-63](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L53-L63)|標題市長辭職，摘要市長辭職？市府否認|空|保留澄清|
|[NW09](../../../tests/logic-1228/30-hotnews-manual.test.ts#L26)|高|負號消失<br>[lib/hot-news-text.ts:50-61](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L50-L61)|標題氣溫5度，摘要氣溫-5度|空|保留差異|
|[NW10](../../../tests/logic-1228/30-hotnews-manual.test.ts#L26)|高|小數點消失<br>[lib/hot-news-text.ts:50-61](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L50-L61)|標題雨量15毫米，摘要雨量1.5毫米|空|保留差異|
|[NW11](../../../tests/logic-1228/30-hotnews-manual.test.ts#L26)|高|範圍消失<br>[lib/hot-news-text.ts:53-63](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L53-L63)|標題明日停課，摘要加僅限山區|空|保留地區|
|[NW12](../../../tests/logic-1228/30-hotnews-manual.test.ts#L26)|中|延期資訊消失<br>[lib/hot-news-text.ts:53-63](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L53-L63)|展覽開幕附來源，摘要加延後一週|空|保留延期|
|[NW13](../../../tests/logic-1228/30-hotnews-manual.test.ts#L29)|低|長文表情破字<br>[lib/hot-news-text.ts:63](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L63)|159 字加 😀|半個表情|完整字元|
|[NW14](../../../tests/logic-1228/30-hotnews-manual.test.ts#L30)|低|拆散家庭表情<br>[lib/hot-news-text.ts:43](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L43)|親子合成表情|分成三人|保留連接符|
|[NW16](../../../tests/logic-1228/30-hotnews-manual.test.ts#L30)|中|連結後正文消失<br>[lib/hot-news-text.ts:42](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L42)|網址緊接全形驚嘆號和另外下雨|只留今日|只移除網址|
|[NW17](../../../tests/logic-1228/30-hotnews-manual.test.ts#L30)|低|溫度單位<br>[lib/hot-news-text.ts:5-13](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L5-L13)<br>[lib/hot-news-text.ts:82](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L82)|溫度含 &amp;deg;C|只剩 C|°C|
|[NW22](../../../tests/logic-1228/30-hotnews-manual.test.ts#L32)|中|無效連接埠<br>[lib/hot-news-text.ts:67-69](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L67-L69)|網址用 abc 作連接埠|當可開|拒絕|
|[NW23](../../../tests/logic-1228/30-hotnews-manual.test.ts#L32)|中|主機空<br>[lib/hot-news-text.ts:67-69](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L67-L69)|https://#|當可開|拒絕|
|[NW24](../../../tests/logic-1228/30-hotnews-manual.test.ts#L32)|中|主機括號無效<br>[lib/hot-news-text.ts:67-69](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L67-L69)|http://[]/|當可開|拒絕|
|[NW25](../../../tests/logic-1228/30-hotnews-manual.test.ts#L38)|中|時鐘退回<br>[lib/cross-app-timeline.ts:161-168](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L161-L168)<br>[lib/cross-app-timeline.ts:215-219](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L215-L219)|先有明天的閱讀紀錄，校時後再看|現在的被前者擋，而未來也不顯示|保留本次|
|[NW27](../../../tests/logic-1228/30-hotnews-manual.test.ts#L40)|中|介面清理與記憶不同<br>[components/hotnews/hot-news-app.tsx:70-75](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L70-L75)<br>[lib/hot-news-text.ts:84](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L84)<br>[lib/cross-app-timeline.ts:181](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L181)|標題帶裸網域路徑，點開|畫面移除，角色時間軸仍帶網址|兩邊一致|
|[NW28](../../../tests/logic-1228/30-hotnews-manual.test.ts#L41)|低|角色摘要破字<br>[lib/cross-app-timeline.ts:67-69](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L67-L69)<br>[lib/cross-app-timeline.ts:181](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L181)|含前綴 78 字後加表情|切半|保留完整字|
|[NW30](../../../tests/logic-1228/30-hotnews-manual.test.ts#L43)|中|更正後記憶留錯標題<br>[lib/cross-app-timeline.ts:165-168](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L165-L168)|同址原稱停班，第 2 次點更正上班|仍只見停班|不增加筆數、同步更正|
|[NW32](../../../tests/logic-1228/30-hotnews-route.test.ts#L35)|中|維修頁假成功<br>[app/api/hot-news/route.ts:86-93](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L86-L93)<br>[app/api/hot-news/route.ts:105-109](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L105-L109)|四來源斷線，剩一個 200 HTML|200 空表|辨識全部失效|
|[NW33](../../../tests/logic-1228/30-hotnews-route.test.ts#L36)|中|空回應洗掉手機快取<br>[app/api/hot-news/route.ts:63-69](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L63-L69)<br>[app/api/hot-news/route.ts:159-161](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L159-L161)<br>[lib/hot-news.ts:84-90](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L84-L90)|先有正常日報，唯一來源只剩缺連結的文章|舊快取消失|提示並保留|
|[NW36](../../../tests/logic-1228/30-hotnews-route.test.ts#L39)|中|單家顯示多家報導<br>[app/api/hot-news/route.ts:31-36](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L31-L36)<br>[app/api/hot-news/route.ts:117-122](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L117-L122)|中央社政治、社會同一篇|標多家|按媒體數|
|[NW37](../../../tests/logic-1228/30-hotnews-route.test.ts#L40)|中|同網址標題更新<br>[app/api/hot-news/route.ts:117-134](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L117-L134)|同網址改標題再收一筆|兩筆|保留更正版|
|[NW38](../../../tests/logic-1228/30-hotnews-route.test.ts#L41)|高|小數新聞被合併<br>[app/api/hot-news/route.ts:82-84](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L82-L84)<br>[app/api/hot-news/route.ts:117-122](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L117-L122)|兩媒體各報 1.5 和 15 毫米|一筆且多家|兩筆|
|[NW39](../../../tests/logic-1228/30-hotnews-route.test.ts#L41)|高|負溫被合併<br>[app/api/hot-news/route.ts:82-84](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L82-L84)<br>[app/api/hot-news/route.ts:117-122](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L117-L122)|兩媒體各報 -5 和 5 度|同上|兩筆|
|[NW42](../../../tests/logic-1228/30-hotnews-route.test.ts#L44)|中|新版時間丟失<br>[app/api/hot-news/route.ts:119-134](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L119-L134)|同標題後一來源較新|留 80 秒前時間|選最新|
|[NW43](../../../tests/logic-1228/30-hotnews-route.test.ts#L45)|中|熱門文章落榜<br>[app/api/hot-news/route.ts:119-134](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L119-L134)<br>[app/api/hot-news/route.ts:148-156](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L148-L156)|第一來源五篇較新，另有舊停水；另一來源停水最新|停水整則消失|保留最新那份|
|[NW47](../../../tests/logic-1228/30-hotnews-route.test.ts#L52)|中|已註解的項目仍發布<br>[app/api/hot-news/route.ts:60-66](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L60-L66)|RSS 註解包住一筆完整新聞|仍上榜|略過|
|[NW51](../../../tests/logic-1228/30-hotnews-route.test.ts#L57)|中|慢結果污染伺服器<br>[app/api/hot-news/route.ts:97-105](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L97-L105)<br>[app/api/hot-news/route.ts:159-160](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L159-L160)|兩次重整，新先回，舊後回，再讀|拿到舊消息|保留新版|
|[NW53](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|中|正常重整失敗看不到提示<br>[components/hotnews/hot-news-app.tsx:173-185](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L173-L185)<br>[components/hotnews/hot-news-app.tsx:221-225](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L221-L225)<br>[styles/hot-news.css:43-64](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/styles/hot-news.css#L43-L64)|滑到第 20 則按重整並斷線|提示在視窗外|目前位置能看到失敗|
|[NW54](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|中|省電重整失敗看不到提示<br>[components/hotnews/hot-news-app.tsx:173-185](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L173-L185)<br>[components/hotnews/hot-news-app.tsx:221-225](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L221-L225)|同上|提示在視窗外|可見|
|[NW57](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|中|正常無效網址算看過<br>[lib/hot-news-text.ts:67-69](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L67-L69)<br>[components/hotnews/hot-news-app.tsx:236-243](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L236-L243)<br>[lib/cross-app-timeline.ts:161-168](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L161-L168)|點網址為 https://# 的頭條|角色時間軸說看過|擋不可用網址|
|[NW58](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|中|省電無效網址算看過<br>[lib/hot-news-text.ts:67-69](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L67-L69)<br>[components/hotnews/hot-news-app.tsx:236-243](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L236-L243)<br>[lib/cross-app-timeline.ts:161-168](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L161-L168)|同上|同樣記錄|擋不可用網址|

## 懷疑

|測試|嚴重程度|問題與位置|怎麼重現|目前結果|應有結果|
|---|---|---|---|---|---|
|[NW02](../../../tests/logic-1228/30-hotnews-manual.test.ts#L19)|中|缺時間覆蓋快取<br>[lib/hot-news.ts:50](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L50)<br>[lib/hot-news.ts:87-90](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L87-L90)|舊快取有文章，回空表無更新日|清空|拒絕不完整版本|
|[NW03](../../../tests/logic-1228/30-hotnews-manual.test.ts#L20)|低|同時刷新<br>[lib/hot-news.ts:87-90](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L87-L90)|兩次更新同毫秒，舊回應晚到|舊蓋新|比請求次序|
|[NW04](../../../tests/logic-1228/30-hotnews-manual.test.ts#L21)|低|未來快取<br>[lib/hot-news.ts:87-90](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L87-L90)|舊快取日期在一年後|有效結果被擋|容許修正|
|[NW06](../../../tests/logic-1228/30-hotnews-manual.test.ts#L23)|低|舊資料超上限<br>[lib/hot-news.ts:35-50](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L35-L50)|21 筆都有效|全列|與路由同上限|
|[NW07](../../../tests/logic-1228/30-hotnews-manual.test.ts#L24)|低|只有實體碼的標題<br>[lib/hot-news.ts:37-39](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L37-L39)<br>[lib/hot-news-text.ts:82](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L82)|標題只有 &amp;bull;|通過但顯示空|確認略過或顯示閱讀原文|
|[NW15](../../../tests/logic-1228/30-hotnews-manual.test.ts#L30)|低|比較式當標籤<br>[lib/hot-news-text.ts:16-24](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L16-L24)|比分 A 小於 B、C 大於 D，使用半形符號|剩比分 A D|保留|
|[NW18](../../../tests/logic-1228/30-hotnews-manual.test.ts#L30)|低|48 字純英文<br>[lib/hot-news-text.ts:85](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L85)|連續 48 個 A|被移除|辨別是否為編碼|
|[NW19](../../../tests/logic-1228/30-hotnews-manual.test.ts#L30)|低|數字實體無效<br>[lib/hot-news-text.ts:7-13](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L7-L13)|含 D800 實體|留單一代理碼|略過|
|[NW20](../../../tests/logic-1228/30-hotnews-manual.test.ts#L30)|低|多個百分比<br>[lib/hot-news-text.ts:27-31](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts#L27-L31)|10%20%30%40|10 0@|確定是否為編碼再解|
|[NW26](../../../tests/logic-1228/30-hotnews-manual.test.ts#L39)|低|舊紀錄編號改變<br>[lib/cross-app-timeline.ts:167-177](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L167-L177)|頭兩筆同時，存到 21 淘汰第一筆|第二筆 ID 跟著換|穩定|
|[NW29](../../../tests/logic-1228/30-hotnews-manual.test.ts#L42)|中|壞資料阻擋記錄<br>[lib/cross-app-timeline.ts:164-169](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts#L164-L169)|紀錄有 null 再點新聞|新紀錄未寫入|跳過壞筆|
|[NW31](../../../tests/logic-1228/30-hotnews-manual.test.ts#L44)|低|回應中斷誤報<br>[lib/hot-news.ts:72-76](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L72-L76)<br>[lib/hot-news.ts:84-86](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts#L84-L86)|解析 JSON 時拋 AbortError|提示資料不完整|說明網路中止或逾時|
|[NW34](../../../tests/logic-1228/30-hotnews-route.test.ts#L37)|低|全部日期無效<br>[app/api/hot-news/route.ts:114-116](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L114-L116)|僅一筆不合法日期|成功空表|提示格式|
|[NW35](../../../tests/logic-1228/30-hotnews-route.test.ts#L38)|低|空日期忽略備用<br>[app/api/hot-news/route.ts:71-76](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L71-L76)|pubDate 空但 dc:date 有效|無文章|讀取有效日期|
|[NW40](../../../tests/logic-1228/30-hotnews-route.test.ts#L41)|中|疑問和肯定<br>[app/api/hot-news/route.ts:82-84](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L82-L84)<br>[app/api/hot-news/route.ts:117-122](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L117-L122)|交通免費？與交通免費！|合併|確認語意|
|[NW41](../../../tests/logic-1228/30-hotnews-route.test.ts#L43)|低|附媒體後綴<br>[app/api/hot-news/route.ts:82-84](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L82-L84)<br>[app/api/hot-news/route.ts:117-122](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L117-L122)|Google 同標題加中央社尾綴|兩篇|確認來源去重|
|[NW44](../../../tests/logic-1228/30-hotnews-route.test.ts#L46)|低|未來文章當頭條<br>[app/api/hot-news/route.ts:115-116](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L115-L116)<br>[app/api/hot-news/route.ts:154-156](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L154-L156)|另有一小時後的文章|未來文第一|確認時差容忍|
|[NW45](../../../tests/logic-1228/30-hotnews-route.test.ts#L50)|低|未保證每個來源<br>[app/api/hot-news/route.ts:138-156](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L138-L156)|五來源各 6，每組時間錯開|僅 4 組|確認註解承諾|
|[NW46](../../../tests/logic-1228/30-hotnews-route.test.ts#L51)|低|標題內有 XML 字串<br>[app/api/hot-news/route.ts:47-55](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L47-L55)|CDATA 正文討論 title 結尾標籤|截出原始開頭|正確解析|
|[NW48](../../../tests/logic-1228/30-hotnews-route.test.ts#L53)|低|摘要假日期<br>[app/api/hot-news/route.ts:51-55](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L51-L55)<br>[app/api/hot-news/route.ts:70-76](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L70-L76)|只在描述 CDATA 出現 pubDate|作發布時間|只讀文章日期|
|[NW49](../../../tests/logic-1228/30-hotnews-route.test.ts#L54)|低|快取跨過 24 小時<br>[app/api/hot-news/route.ts:97-102](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L97-L102)<br>[app/api/hot-news/route.ts:160](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L160)|恰 24 小時文章一分鐘後再取|仍在|確認以更新或閱讀時計|
|[NW50](../../../tests/logic-1228/30-hotnews-route.test.ts#L55)|低|伺服器時鐘回撥<br>[app/api/hot-news/route.ts:97-99](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L97-L99)|快取後退一天|沒有重抓|丟棄異常時間|
|[NW52](../../../tests/logic-1228/30-hotnews-route.test.ts#L58)|低|同時重整拉兩批<br>[app/api/hot-news/route.ts:97-105](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts#L97-L105)|同時呼叫兩次|10 次上游|評估共用五次|
|[NW55](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|低|正常新頭條在視窗外<br>[components/hotnews/hot-news-app.tsx:173-185](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L173-L185)<br>[components/hotnews/hot-news-app.tsx:236-247](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L236-L247)|同上，成功換新頭條|停在底部無變化|提示有新內容|
|[NW56](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|低|省電新頭條在視窗外<br>[components/hotnews/hot-news-app.tsx:173-185](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L173-L185)<br>[components/hotnews/hot-news-app.tsx:236-247](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L236-L247)|同上|停在原處|提示有新內容|
|[NW59](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|低|正常單筆看不到更新時間<br>[components/hotnews/hot-news-app.tsx:119](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L119)<br>[components/hotnews/hot-news-app.tsx:256](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L256)|20 則更新成一則|只留刊發時間及報頭日期|確認是否常顯更新時刻|
|[NW60](../../../tests/logic-1228/30-hotnews-screen.test.ts#L47)|低|省電單筆看不到更新時間<br>[components/hotnews/hot-news-app.tsx:119](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L119)<br>[components/hotnews/hot-news-app.tsx:256](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx#L256)|同上|一樣沒更新時間|確認是否常顯|

預期仍待確認者含非標準來源、舊檔、相同毫秒、極端時鐘、時間緩衝、來源平衡、是否在每次重整回頂或提示、單篇版面。NW26 只證實 ID 改變，未驗證重複整理。NW31 模擬讀正文時中止，未實等 70 秒。NW52 僅統計共用快取前同時發出的兩份請求。

## 已讀與未讀

熱點專屬元件、兩個 lib、API 路由和樣式均全讀。另讀共用頁殼、背景與跨 App 時間軸。對照 tests/memory/hot-news-text.test.ts 和原 QA。短期組裝器、備份、桌面、KV、共用樣式只追相關行，本輪未全讀。

|全檔讀完|行數|重點|
|---|---:|---|
|[components/hotnews/hot-news-app.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/hotnews/hot-news-app.tsx)|260|報紙頭條、摘要、分類、重試和狀態|
|[lib/hot-news-text.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news-text.ts)|89|RSS 清理、去重、摘要及連結|
|[lib/hot-news.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/hot-news.ts)|104|手機端快取、更新和時間格式|
|[app/api/hot-news/route.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/app/api/hot-news/route.ts)|162|代理抓取、合併、去重、時間與上限|
|[components/ui/page-shell.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/ui/page-shell.tsx)|69|導覽列與捲動區|
|[components/ui/art-backdrop.tsx](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/components/ui/art-backdrop.tsx)|66|底圖與捲動監聽|
|[lib/cross-app-timeline.ts](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/lib/cross-app-timeline.ts)|228|點開紀錄和角色短期時間軸|
|[styles/hot-news.css](https://github.com/kess-float-phone/momo.float.phone2/blob/a6883275066427f90dc6b50a609489dcbf46809a/styles/hot-news.css)|328|長文、日夜、展開與動態|

## 重跑方式

從倉庫根目錄，Node 24，在獨立目錄只加測試。每份測試分開執行，失敗會回傳非零。

```sh
git fetch origin main qa/float-logic-1228
git worktree add --detach ../float-hotnews-review a6883275066427f90dc6b50a609489dcbf46809a
git archive origin/qa/float-logic-1228 tests/logic-1228 | tar -x -C ../float-hotnews-review
cd ../float-hotnews-review
npm ci
npm install --no-save --package-lock=false --ignore-scripts playwright@1.62.1 fake-indexeddb@6.2.4
npx playwright install chromium
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/30-hotnews-manual.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/30-hotnews-route.test.ts
TZ=Asia/Taipei npx tsx@4.23.16 tests/logic-1228/30-hotnews-screen.test.ts
```
