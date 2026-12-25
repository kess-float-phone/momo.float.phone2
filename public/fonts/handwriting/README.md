# 手寫體

便籤牆和日記內容用，CSS 字族名 `Float Hand TC`（`styles/handwriting-tc.css`，瀏覽器按需下載分片）。

| 分片 | 來源 | 授權 |
| --- | --- | --- |
| `hand-*` | [辰宇落雁體 2.0](https://github.com/Chenyu-otf/chenyuluoyan_thin)（Thin） | OFL 1.1，ChenYuluoyan-OFL.txt |
| `fill-*` | [芫荽 1.020](https://github.com/ButTaiwan/iansui)，只補落雁體沒有的字 | OFL 1.1，Iansui-OFL.txt |

重新產生：`node scripts/split-handwriting.cjs <落雁 ttf> <芫荽 ttf>`，需要在暫存資料夾另裝 `subset-font`、`fontkit`，專案不必裝。
