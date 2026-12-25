# 聊天室開著時，通知橫幅被蓋住：原因與建議修法

還沒改，給負責桌面的人用。行號以 `c38b7e38` 為準。下面的修法還沒套進程式跑過；只把橫幅複製一份掛到 `body`（層級 60）驗過：在最上層，位置和樣式跟原本相同（402×874，淺深色）。

## 原因

- 手機版聊天室掛在 `document.body`（`components/chat/chat-room.tsx` 7804～7805、`mascot-chat-room.tsx` 1319～1320），層級 50（`styles/chat.css` 的 `.chat-viewport[data-portal]`）。聊天資訊頁一樣。
- 橫幅在 `components/desktop-shell.tsx`（來電 4469、新訊息 4550），外層 `.phone-shell-wrap` 手機版有 `transform`，自成一層、等級 0。
- 橫幅自己的 190、200 只在框內比大小，所以只調 z-index 沒用，要換掛的位置。

## 建議

只有「手機版而且聊天室開著」才掛到 `body`，其他時候留在框裡，桌機和一般 App 不變。

### `components/desktop-shell.tsx`

第 48 行後加：

```tsx
import { createPortal } from "react-dom";
import { useChatPortalTarget } from "@/components/chat/use-chat-viewport";
```

第 2508 行（`showMiniChat`）後加：

```tsx
const [chatRoomOpen, setChatRoomOpen] = useState(false);
const isPhoneScreen = useChatPortalTarget();
// 手機版聊天室掛在 body，橫幅也要跟出去才不會被蓋住；桌機和其他 App 留在框裡
const mountNotice = (node: ReactNode) => isPhoneScreen && (chatRoomOpen || showMiniChat) ? createPortal(
  <div className="phone-shell app-open-shell notice-mount" style={{ display: "contents" }}
    data-ui-motion={cssOverrides["--ui-motion"]} data-type-mode={cssOverrides["--float-type-mode"] || "mixed"} data-font-weight={cssOverrides["--float-weight"]}
    data-custom-font={["upload", "specified"].includes(fontDecision(Boolean(fontDataUrl), draftTheme, cssOverrides)) ? "" : undefined}>{node}</div>,
  document.body) : node;
```

改這幾行（結尾不用動）：

| 行 | 改前 | 改後 |
|---|---|---|
| 4080 | `onSessionChange={setActiveChatSession}` | 後面加 `onRoomOpenChange={setChatRoomOpen}` |
| 4469 | `{incomingCall && (` | `{incomingCall && mountNotice(` |
| 4550 | `{chatMessageNotice && !incomingCall ? (` | `{chatMessageNotice && !incomingCall ? mountNotice(` |
| 4487、4526 | 拒接、接聽按鈕 | 加 `aria-label="拒接"`、`aria-label="接聽"` |

`phone-shell` 讓字型變數、關閉動效、自訂 CSS 照樣有效；`app-open-shell` 不能省，否則會多一個 `::before`；`display: contents` 不佔位置、不擋點擊。

### `components/chat/phone-chat-app.tsx`

`PhoneChatAppProps` 和參數加 `onRoomOpenChange?: (open: boolean) => void`，再加：

```tsx
useEffect(() => {
  onRoomOpenChange?.(Boolean(activeSession || activeMascot));
  return () => onRoomOpenChange?.(false);
}, [activeSession, activeMascot, onRoomOpenChange]);
```

不能只看 `activeChatSession`：AI 助手的聊天室會回報 `null`。

### `styles/notice-bars.css`

```css
/* 在聊天室（50）上面，在通話縮小窗（90）、通話畫面（100）下面 */
:where(.notice-mount) > .chat-message-notice-bar { position: fixed; z-index: 60; }
:where(.notice-mount) > .incoming-call-bar { position: fixed; z-index: 61; }
```

## 要知道的

- `evan/letters-arrival` 改的是 `desktop-shell.tsx` 30、1108、4750、4787、5172 附近，跟上面的行沒有重疊；沒有實際試合併。
- 聊天室自己的彈窗和選單包在 50 那層，橫幅會壓在它們上緣。群組通話掛在框內，橫幅現在就在它上面，改後一樣。
- 用 `[data-app="…"]`、`.phone-shell-wrap …` 當前綴的自訂 CSS，在聊天室裡會對不到橫幅。

## 改好要試（手機尺寸，淺深色）

1. 在 A 的聊天室，B 傳訊息：橫幅出現，點一下換到 B，未讀清掉；A 傳訊息不跳橫幅。
2. 往上滑收掉、往下拉彈回、6 秒自動消失。
3. B 來電：拒接、接聽，通話畫面不被橫幅蓋住。
4. 橫幅收掉後，返回、更多、輸入框、送出都按得到。
5. AI 助手聊天室、聊天資訊頁、音樂裡的聊天小窗；通話中和圖片預覽開著時收到訊息；橫幅在的時候進出聊天室。
6. 關閉動效、自訂字型、粗體、自訂 CSS。
7. 鍵盤打開時：一定要用真的 iPhone 試，電腦模擬不出來。
