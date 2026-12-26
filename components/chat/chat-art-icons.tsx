/** 聊天列表、朋友圈和底部分頁列的細線圖示，照預覽圖的形狀與粗細畫（1 單位 = 1px）。 */
import type { ReactNode, SVGProps } from "react";

function Line({ w, h = 24, box = w, boxH = h, children, ...rest }: { w: number; h?: number; box?: number; boxH?: number; children: ReactNode } & Omit<SVGProps<SVGSVGElement>, "w" | "h">) {
    return (
        <svg width={w} height={h} viewBox={`0 0 ${box} ${boxH}`} fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
            {children}
        </svg>
    );
}

export const SearchLineIcon = () => <Line w={24}><circle cx="10.4" cy="10.35" r="7" /><path d="m15.4 15.4 5.5 5.5" /></Line>;

export const ComposeLineIcon = () => (
    <Line w={24}>
        <path d="M14.4 4.7H5.4a1.9 1.9 0 0 0-1.9 1.9v12.3a1.9 1.9 0 0 0 1.9 1.9h12.3a1.9 1.9 0 0 0 1.9-1.9v-8.5" />
        <path d="M10.4 14.6 18.5 6.2" strokeWidth={1.8} />
        <path d="m19.75 4.95.95-1" strokeWidth={2.1} strokeLinecap="butt" />
    </Line>
);

export const HeartLineIcon = ({ filled, className }: { filled?: boolean; className?: string }) => (
    <Line w={16} h={16} strokeWidth={1} fill={filled ? "currentColor" : "none"} className={className}>
        <path d="M8 13.7 2.8 8.5C1 6.7 1.1 4.1 2.8 3 4.7 1.7 7 2.4 8 4.4 9 2.4 11.3 1.7 13.2 3c1.7 1.1 1.8 3.7 0 5.5Z" />
    </Line>
);

export const CommentLineIcon = () => (
    <Line w={16} h={16} strokeWidth={1}><path d="M3.7 2.6h8.6a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H8L5.1 13.5v-1.9H3.7a1.5 1.5 0 0 1-1.5-1.5v-6a1.5 1.5 0 0 1 1.5-1.5Z" /></Line>
);

export const MoreDotsIcon = () => (
    <Line w={16} h={16} fill="currentColor" stroke="none"><circle cx="2.5" cy="8" r="1.15" /><circle cx="7.75" cy="8" r="1.15" /><circle cx="13" cy="8" r="1.15" /></Line>
);

/* ── 底部分頁 ── */
export const TabMessageIcon = () => <Line w={24}><path d="M5.7 16.8a9 7.36 0 1 1 3.3 1.74L4.6 20.1Z" /></Line>;

export const TabContactsIcon = () => (
    <Line w={28}>
        <circle cx="10.35" cy="8.1" r="3.3" />
        <circle cx="18.85" cy="8.7" r="2.6" />
        <path d="M4.4 19.75h12.2c.55 0 .85-.35.78-.9-.45-3-3.3-4.85-6.88-4.85s-6.43 1.85-6.88 4.85c-.07.55.23.9.78.9Z" />
        <path d="M18 13.9c3.4 0 6.1 1.7 6.65 4.5.1.55-.25.95-.8.95h-3.7" />
    </Line>
);

/** 七片光圈：每片從內圈七邊形的一角沿著邊延伸到外圈 */
const BLADES = (() => {
    const point = (radius: number, turn: number) => {
        const angle = (turn / 7) * Math.PI * 2 - 1.4;
        return `${(12 + radius * Math.cos(angle)).toFixed(2)} ${(12 + radius * Math.sin(angle)).toFixed(2)}`;
    };
    return Array.from({ length: 7 }, (_, i) => `M${point(4.5, i)}L${point(8.9, i + 1.55)}`).join("");
})();
export const TabMomentsIcon = () => <Line w={24}><circle cx="12" cy="12" r="8.9" strokeWidth={1.45} /><path d={BLADES} /></Line>;

export const TabHomeIcon = () => (
    <Line w={24}>
        <path d="M3.5 11.3 11.2 4.3a1.2 1.2 0 0 1 1.6 0l7.8 7" />
        <path d="M4.2 10.8v8.5a1.3 1.3 0 0 0 1.3 1.3h13.1a1.3 1.3 0 0 0 1.3-1.3v-8.5M10.3 20.5v-4.9a1.2 1.2 0 0 1 1.2-1.2h1.2a1.2 1.2 0 0 1 1.2 1.2v4.9" />
    </Line>
);
