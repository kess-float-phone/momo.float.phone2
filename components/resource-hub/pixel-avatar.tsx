"use client";

// 資源集市預設頭像：16×16 畫素風女孩，矩形構圖（和復古視窗一個調性）。
// 使用者沒設頭像時到處都用它——我的貨攤資料卡、詳情頁作者行。

const PALETTE: Record<string, string> = {
    h: "#5a3a2a", // 頭髮
    H: "#43291d", // 雙馬尾（暗一檔）
    s: "#f2d0b3", // 皮膚
    k: "#1a1a1a", // 眼睛
    p: "#e0708a", // 腮紅/嘴
    c: "#4868d8", // 衣服
};

const GRID: string[] = [
    "................",
    ".....hhhhhh.....",
    "....hhhhhhhh....",
    "...hhhhhhhhhh...",
    "..HhhhhhhhhhhH..",
    "..HhsssssssshH..",
    "..HhsssssssshH..",
    "..HhsskssksshH..",
    "..HhsskssksshH..",
    "..HhpssssssphH..",
    "..HhsssppssshH..",
    "..HhsssssssshH..",
    "...hhsssssshh...",
    "....cccccccc....",
    "..cccccccccccc..",
    "..cccccccccccc..",
];

/** 預設頭像（size 為畫素邊長；矩形，不裁圓） */
export function DefaultPixelAvatar({ size = 48 }: { size?: number }) {
    const rects: React.ReactNode[] = [];
    GRID.forEach((row, y) => {
        let x = 0;
        while (x < row.length) {
            const ch = row[x];
            if (!PALETTE[ch]) { x++; continue; }
            let end = x + 1;
            while (end < row.length && row[end] === ch) end++;
            rects.push(<rect key={`${x},${y}`} x={x} y={y} width={end - x} height={1} fill={PALETTE[ch]} />);
            x = end;
        }
    });
    return (
        <svg viewBox="0 0 16 16" width={size} height={size} shapeRendering="crispEdges" aria-hidden
            style={{ display: "block", background: "#dcd8d0" }}>
            {rects}
        </svg>
    );
}
