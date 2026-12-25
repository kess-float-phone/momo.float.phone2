# Float 暮色玻璃字型

[Float Atelier 第 4 版](https://float-atelier.amusinggait65.chatgpt.site) 的四個西文 WOFF 原樣沿用。繁中使用同版本的 Noto CJK TC，依 Unicode 字元範圍切成 WOFF2。字型依 SIL Open Font License 1.1 散布，授權全文及著作權聲明隨檔提供。

| 字型 | 字重和用途 | 授權檔 |
| --- | --- | --- |
| Manrope | 400、700，英文與數字 | manrope-OFL.txt |
| Lora | 400，英文標題 | lora-OFL.txt |
| Cormorant Garamond | 400 Italic，裝飾英文 | cormorant-garamond-OFL.txt |
| tc/sans-*.woff2 | Noto Sans CJK TC 400，繁中內文 | Noto-CJK-license.txt |
| tc/serif-*.woff2 | Noto Serif CJK TC 400，繁中標題與圖示名稱 | Noto-CJK-license.txt |
| tc/serif-light-*.woff2 | Noto Serif CJK TC 300（Light），照設計圖做的頁面標題與數字 | Noto-CJK-license.txt |
| ../art-digits/serif-ipa.woff2 | Noto Serif 330，背單字的音標（用 subset-font 取拉丁字母、IPA 區與重音，不含斜線） | ../art-digits/NotoSerif-OFL.txt |
| tc/sans-light-*.woff2 | Noto Sans TC 300（Light），照設計圖做的頁面小字、備註、日期 | NotoSansTC-OFL.txt |

繁中字型取自 [Noto CJK](https://github.com/notofonts/noto-cjk) 的 Debian fonts-noto-cjk 套件。Noto Sans CJK TC 2.004 © 2014–2021 Adobe，Noto Serif CJK TC 2.003 © 2017–2024 Adobe。各取 Regular TTC 第 4 個字面。PingFang TC 只使用裝置內建字型，專案沒有散布 Apple 字型檔。

## 分片

由專案根目錄執行 `python3 scripts/split-atelier-fonts.py`。需要系統的 fonts-noto-cjk、fontTools 4.61.1、Brotli 1.2.1 與 uharfbuzz 0.57.0。一般建置不必安裝這些工具。產生的 `tc/` 和 `styles/atelier-tc.css` 須一起更新。每片上限 150,000 位元組，產生時會逐片解碼，檢查對照表無重複、無遺漏。保留原來字形，移除字型的 hinting 指令。

每種字體第 000 片收錄桌面、外觀、裝扮和文字面板常用字、標點與指定姓名。其餘按介面字頻、Big5 常用字及其他字元分片。瀏覽器按需載入，沒有預載全部分片。詳見[冷快取驗收](../../../docs/gpt-redesign/appearance-fix/README.md)。

## 細明體（serif-light）

分片範圍沿用 `tc/serif-*`，只收含 Big5 常用字的 49 片，加一片拉丁字與標點；其他字退回 400 的明體。來源是 Noto CJK 儲存庫的 `Serif/OTF/TraditionalChinese/NotoSerifCJKtc-Light.otf`（OFL 1.1），用 `node scripts/split-atelier-light.cjs <otf 路徑>` 產生，需要另外在暫存資料夾安裝 npm 的 `subset-font`（專案不必裝）。

## 細黑體與明體數字（sans-light、art-digits）

`node scripts/split-art-fonts.cjs` 一次產生，檔頭有用法。來源都是 google/fonts 儲存庫的可變字型（OFL 1.1）：Noto Sans TC 取字重 300，分片範圍沿用 `tc/sans-*`，只收含 Big5 常用字的分片；明體數字放在 `../art-digits/`，小字用 Source Serif 4（opsz 11、字重 365），大數字用 Newsreader（opsz 60、字重 320），只收數字和標點。
## 細黑體、明體數字與全形標點（sans-light、art-digits、*-punct）

`node scripts/split-art-fonts.cjs` 一次產生，檔頭有用法。來源都是 google/fonts 儲存庫的可變字型（OFL 1.1）：Noto Sans TC 取字重 300，分片範圍沿用 `tc/sans-*`，只收含 Big5 常用字的分片；明體數字放在 `../art-digits/`，小字用 Source Serif 4（opsz 11，字重 365 配 400 的明體、315 配細明體），大數字用 Newsreader（opsz 60、字重 320），只收數字和標點。
