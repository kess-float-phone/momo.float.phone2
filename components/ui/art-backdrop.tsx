import type { CSSProperties } from "react";

/** 整頁底圖：只當背景，字和按鈕都疊在上面用真的元件。打開那個 App 才會下載。
 *  用 CSS 背景而不是 <img>，狀態列取色（lib/ios-status-bar-edge.ts）才讀得到頂端顏色；
 *  取色假設 center / cover，要換位置請改用裁好的圖。 */
export function ArtBackdrop({ src, tone, className = "" }: {
    src: string;
    /** 圖還沒載入時的底色，取圖的主色 */
    tone?: string;
    className?: string;
}) {
    return <div aria-hidden="true" className={`art-backdrop ${className}`}
        style={{ "--art-image": `url("${src}")`, ...(tone ? { "--art-tone": tone } : {}) } as CSSProperties} />;
}
