# 暮色玻璃外觀驗收

使用 390 × 844 的 Chromium 觸控視窗，裝置像素比為 2，開啟減少動態效果。從首頁進入，操作正式元件和專案內的圖片。測試在獨立瀏覽器環境執行。深色比較使用美化包的 `data-float-theme="dark"` 和 `data-float-dark` 訊號。

## 外觀補充

| 畫面 | 淺色 | 深色 |
| --- | --- | --- |
| 桌面 | ![桌面](home.png) | ![午夜藍桌面](home-dark.png) |
| 外觀 | ![淡天藍外觀](menu.png) | ![深灰藍外觀](menu-dark.png) |
| 桌面裝扮 | ![圖示調整](studio.png) | ![深色圖示調整](studio-dark.png) |

- 保留 PR #240 的時鐘、心情氣泡、桌面排列、細線圖示、無底板、即時預覽和 1px 圖文間距。小組件名稱位置留白，保留原有高度。
- 細線圖示至多增加一處天藍或杏色點綴。圖案主色改為 `#22aacc`，瀏覽器量到主線與細節都變為該色，單項重設恢復原色。[霧彩](pastel.png) 改成淡天藍。
- 內建桌布的深色採午夜藍和灰藍，保留淺色天空與上傳圖片。檢查兩張外觀、深色桌面及深色裝扮完整截圖，色相 245° 至 335°、飽和度與明度至少 15% 的像素皆為 0。淺色桌面及其預覽含原始照片。
- 以獨立 Chromium 工作階段觀察主題儲存的同步鏡像。每組連續觸發 7 次圖案大小輸入，放開前量測最後的 SVG 寬度並檢查尚未寫入。停下 300ms、放開指標、離開頁面三組，分別只寫入 36px、38px、40px 各一次。按鈕、單項重設及明確儲存繼續立即套用。
- 本次只處理外觀範圍。其他 App 內頁與共用色票留待後續分支。

## 字型下載

關閉快取，以實際標題樣式顯示「蔣飛、張鵬、林曳、周廷南、程思思」。表中是瀏覽器 Resource Timing 回報的回應內容大小，不含 HTTP 標頭。開發者工具驗證 16 個字形全部由指定 Noto CJK TC Regular 繪製。瀏覽器還會載入該模式的西文字型。

| 模式 | 中文字型檔 | 位元組 | 西文字型檔 | 位元組 | 合計 |
| --- | --- | ---: | --- | ---: | ---: |
| 混排標題 | serif-000.woff2 | 137,372 | Lora_400Regular.woff | 25,292 | 162,664 |
| 黑體標題 | sans-000.woff2 | 122,556 | Manrope_400Regular.woff | 17,960 | 140,516 |

保留原本每個中文字型的所有字元對照。明體 171 片，最大 149,716 位元組。黑體 121 片，最大 146,496 位元組。清除舊版兩個完整 WOFF2 和兩個超過上限的中文 WOFF。

原預覽收錄的 1,133 字即使去掉 hinting 再壓縮，明體仍需 579,372 位元組，黑體需 407,428 位元組。為了遵守每片 150,000 位元組上限，首片優先涵蓋實際桌面各頁、外觀首頁、預設裝扮和文字面板。從這些畫面收集到的 230 個西文字型以外的字元，兩套首片均無缺字。實際從桌面依序開啟上述面板，只請求了 serif-000 和 sans-000 兩個中文檔。其他 App 及子頁的其餘字元依字頻分片，缺字才載入。上傳字型仍優先。

## 修改前後

修改前取自 `main` 的 `512dcf1`。時間隨截圖當下的系統時鐘變化。

| 畫面 | 淺色修改前 | 淺色修改後 | 深色修改前 | 深色修改後 |
| --- | --- | --- | --- | --- |
| 桌面 | ![原桌面](before.png) | ![新桌面](home.png) | ![原深色桌面](before-dark.png) | ![新深色桌面](home-dark.png) |
| 外觀 | ![原外觀](before-menu.png) | ![新外觀](menu.png) | ![原深色外觀](before-menu-dark.png) | ![新深色外觀](menu-dark.png) |
| 文字與介面 | ![原文字設定](before-text.png) | ![混排與真實桌面](mixed.png) | ![原深色文字設定](before-type-dark.png) | ![深色文字設定](type-dark.png) |

## 圖案和底板

| 白色細線＋無底板 | 白色細線＋透明玻璃 | 原始圖案＋磨砂玻璃 | 上傳圖片＋無底板 |
| --- | --- | --- | --- |
| ![無底板](none.png) | ![透明玻璃](clear.png) | ![磨砂玻璃](frosted.png) | ![聊天圖示換成透明 PNG](image.png) |

- 用五種圖案各切換四種材質。每次檢查 SVG 內容不變，底板無漸層。無底板的背景色 alpha 為 0，邊框為 0px，陰影、濾鏡與兩層偽元素都為 none。
- 透明度只控制底色。透明玻璃的 100% 仍有玻璃輪廓，要完全移除請選「無底板」。測試另將圓角設為 20px、描邊 2px、底板模糊 8px、陰影 32%、圖案 40px、線寬 2.1，逐項重設。
- 經由「換圖」上傳 `public/mascot.png`，再從「桌布」選取 `public/default-wallpaper.webp`。儲存後重新整理，檢查圖示圖片、底板及桌布。再次點選套用中的桌布可回到預設天空。

| 0% | 100% | 磨砂儲存後重整 | 桌布切換中 | 圖片與桌布重整後 |
| --- | --- | --- | --- | --- |
| ![不透光](alpha0.png) | ![完全透色](alpha100.png) | ![磨砂保留](reload.png) | ![更換桌布](wallpaper.png) | ![圖片桌布保留](wall-reload.png) |

玻璃模糊隨介面設定調整，指定底板模糊後以該數值優先。實測介面模糊 10px 時圖示模糊為 6px，將圖示獨立設為 8px 後把介面模糊調到 30px，圖示仍為 8px。重設該項後圖示回到 18px。

## 字體與間距

對照 [Float Atelier 第 4 版](https://float-atelier.amusinggait65.chatgpt.site) 的實際桌面截圖、樣式和字型檔。依最後的尺寸調整，桌面和 Dock 名稱採用預覽版的小螢幕字級 13px，保留 400 字重與 1.42 行高。暮色字距 .065em，長名稱收至 .005em。圖文間距預設 1px。無底板圖案靠下對齊，實測桌面和 Dock 的 SVG 盒底至名稱行框頂端均為 1px。字形本身仍有留白。保留各 App 的頁首高度、格線和專屬排版。

以 Chromium DevTools Protocol 的 `CSS.getPlatformFontsForNode` 核對實際繪製字型。混排時，時間為 Manrope Regular，日期數字為 Manrope Bold，中文名稱與標題為 Noto Serif CJK TC Regular，中文內文為 Noto Sans CJK TC Regular，Dusk 為 Lora Regular，Float 為 Cormorant Garamond Italic。Apple 裝置優先使用內建 PingFang TC 作為中文內文。[字型來源及授權](../../../public/fonts/atelier/README.md)

分片後的黑體與明體分別保有 44,810 與 44,777 個字元映射。另以 Python 的 Big5 對照表列舉 U+3400 到 U+9FFF 的 13,061 個不同漢字，透過 fontTools 比對兩套分片的 cmap，兩者均無缺字。這項檢查不涵蓋所有 Unicode 罕字。

| 混排 | 黑體 | 明體 | 明體小字 |
| --- | --- | --- | --- |
| ![混排](mixed.png) | ![黑體](sans.png) | ![明體](serif.png) | ![小字](small.png) |

小字為 85%，桌面名稱實測從 13px 降至 11.05px。接著將字重設為 700、行距 1.8、字距 .1em、圖文間距 8px，重新整理後名稱的行高為 19.89px、字距 1.105px。逐項重設後恢復混排。另將 Lora WOFF 當成自訂字型上傳，測試重新整理和清除。

| 自訂字距和行距 | 重新整理後 | 小組件預覽 | 資料夾預覽 | 展開資料夾 |
| --- | --- | --- | --- | --- |
| ![間距](spacing.png) | ![保留間距](type-reload.png) | ![透明玻璃](widget.png) | ![資料夾純色](folder.png) | ![展開資料夾](openfolder.png) |

實測讓 Dock 使用純色與 20% 透明度、小組件使用透明玻璃與 60% 透明度、資料夾無底板，重整後三項互不覆蓋。另拖放購物及閱讀建立資料夾，選取純色與 30% 透明度，縮圖與展開面板實測 alpha 都為 0.7。

## 重跑驗收

先在安裝好專案相依套件的環境啟動自架模式，再由另一個終端機執行 [Playwright 腳本](../../../scripts/qa/appearance.cjs)。腳本使用本機首頁和全新的瀏覽器環境。若使用系統 Chromium，可透過 `CHROMIUM_PATH` 指定執行檔。

```sh
NEXT_PUBLIC_SELF_HOSTED_MODE=1 npx next dev --hostname 127.0.0.1 -p 3431
NODE_PATH=/path/to/playwright/node_modules node scripts/qa/appearance.cjs 3431
NODE_PATH=/path/to/playwright/node_modules node scripts/qa/appearance-fonts.cjs 3431
```

涵蓋桌面長按、外觀 App、20 種圖示組合、透明度端點、單項重設、中文字型首片與冷快取下載、三種字體、設定 App 的跨頁套用、圖片與桌布、儲存和重新整理。實機 iOS、所有第三方美化包及每個 App 的每個子頁仍需另行檢查。
