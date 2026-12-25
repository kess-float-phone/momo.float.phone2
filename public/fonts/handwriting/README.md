# 手寫體（角色的筆跡）

角色編輯頁「筆跡與簽名」可以選的內建筆跡，也用在便籤牆、日記、時光信。清單在 `lib/handwriting.ts`。

| 畫面上的名字 | 檔案 | 來源 | 授權 |
| --- | --- | --- | --- |
| 落雁體（預設） | `hand-*`，樣式 `styles/handwriting-tc.css` | [辰宇落雁體 2.0](https://github.com/Chenyu-otf/chenyuluoyan_thin)（Thin） | OFL 1.1，ChenYuluoyan-OFL.txt |
| （補字） | `fill-*`，只補落雁體沒有的字 | [芫荽](https://github.com/ButTaiwan/iansui) | OFL 1.1，Iansui-OFL.txt |
| 芫荽 | `sets/iansui*` | 同上 | OFL 1.1，Iansui-OFL.txt |
| 內海體 | `sets/naikai*` | [內海字體](https://github.com/max32002/naikaifont) `tw/NaikaiFont-Regular.ttf`，改自[瀨戶字體](http://setofont.osdn.jp/)（v6.20 起 OFL） | OFL 1.1，Naikai-OFL.txt |
| 清松行楷 | `sets/jason5*` | [清松手寫體 5p](https://github.com/jasonhandwriting/JasonHandwriting)（游清松） | OFL 1.1，JasonHandwriting-OFL.txt |
| 清松俏皮 | `sets/jason6*` | [清松手寫體 6p](https://github.com/jasonhandwriting/JasonHandwriting)（游清松） | OFL 1.1，JasonHandwriting-OFL.txt |

- 這裡的檔案都改過：切成小段、整套等比縮放、統一行高。依 OFL 保留字型名的規定，檔案內部的字型名一律改成 `Float Hand …`，不用原名。
- 除了落雁體，樣式不進全站，選到那套才載 `sets/<id>.css`，再依用到的字下載分片；沒有的字退回落雁體。`*-sample.woff2` 只有選單示範句的字。
- 清松手寫體的倉庫沒有另附授權檔，授權寫在它的 README 和字型檔的版權欄；這裡附上 OFL 1.1 全文。

重新產生：`node scripts/split-handwriting.cjs <放原始 ttf 的資料夾>`，需要在暫存資料夾另裝 `subset-font`、`fontkit`，專案不必裝。
