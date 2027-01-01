import { ChevronLeft } from "lucide-react";

/** 標題列左上角的返回：每個 App 同一個大小（styles/components.css 的 .ui-back-icon）、粗細。顏色跟著按鈕。
 *  粗細寫在這裡：各 App 有「這一頁的圖示多粗」的規則，返回不跟著變；要改就改 tokens.css 的 --back-stroke */
export function BackIcon() {
  return <ChevronLeft className="ui-back-icon" style={{ strokeWidth: "var(--back-stroke)" }} aria-hidden="true" />;
}
