"use client";

// 資源集市畫素圖示：16×16 畫素網格手繪，渲染為銳邊 SVG。
// 零圖片資源，Win98 經典配色，縮放不糊。
// 網格字元 → 顏色見 PALETTE；"." 為透明。

import type { ImportDestination } from "@/lib/resource-hub-types";

const PALETTE: Record<string, string> = {
    k: "#1a1a1a", // 黑（描邊）
    i: "var(--c-text-title)", // 跟字色走：單獨畫在底上的線條，深底也看得見
    w: "#ffffff", // 白
    g: "#c6c6c6", // 淺灰
    d: "#7a7a7a", // 深灰
    y: "#f8d838", // 黃
    r: "#d84848", // 紅
    b: "#4868d8", // 藍
    B: "#203890", // 深藍
    c: "#38a8a0", // 青
    t: "#e8c890", // 皮膚/紙箱
    n: "#000080", // 藏青
    p: "#b868d0", // 紫
    o: "#c88030", // 橙（紙箱）
};

type PixelGrid = string[];

const DEST_ICONS: Record<ImportDestination, PixelGrid> = {
    // 調音臺滑桿
    preset: [
        "................",
        "....bb..........",
        "..ddBBdddddddd..",
        "....bb..........",
        "................",
        ".........bb.....",
        "..dddddddBBddd..",
        ".........bb.....",
        "................",
        "......bb........",
        "..ddddBBdddddd..",
        "......bb........",
        "................",
        "................",
        "................",
        "................",
    ],
    // 剪刀
    regex: [
        "................",
        "................",
        "..ii........ii..",
        "..iii......iii..",
        "...iii....iii...",
        "....iii..iii....",
        ".....iiiiii.....",
        "......iiii......",
        ".....iiiiii.....",
        "....iii..iii....",
        "...rrr....rrr...",
        "..rrrr....rrrr..",
        "..rrr......rrr..",
        "................",
        "................",
        "................",
    ],
    // 開啟的書
    worldbook: [
        "................",
        "................",
        "..kkkkkk.kkkkk..",
        ".kwwwwwkkwwwwwk.",
        ".kwwwwwkkwwwwwk.",
        ".kwddwwkkwwddwk.",
        ".kwwwwwkkwwwwwk.",
        ".kwddwwkkwwddwk.",
        ".kwwwwwkkwwwwwk.",
        ".kwwwwwkkwwwwwk.",
        ".kpppppkkpppppk.",
        ".kkkkkkkkkkkkkk.",
        "................",
        "................",
        "................",
        "................",
    ],
    // 角色卡
    character: [
        "................",
        ".kkkkkkkkkkkkk..",
        ".kwwwwwwwwwwwk..",
        ".kwwwwwttwwwwk..",
        ".kwwwwttttwwwk..",
        ".kwwwwttttwwwk..",
        ".kwwwwwttwwwwk..",
        ".kwwwbbbbbbwwk..",
        ".kwwbbbbbbbbwk..",
        ".kwwbbbbbbbbwk..",
        ".kwwwwwwwwwwwk..",
        ".kkkkkkkkkkkkk..",
        "................",
        "................",
        "................",
        "................",
    ],
    // 對話氣泡
    chat_session_css: [
        "................",
        "................",
        "..kkkkkkkkkkk...",
        ".kwwwwwwwwwwwk..",
        ".kwddddddwwwwk..",
        ".kwwwwwwwwwwwk..",
        ".kwddddddddwwk..",
        ".kwwwwwwwwwwwk..",
        "..kkkkkkkkkkk...",
        "....kkw.........",
        "...kkw..........",
        "...kk...........",
        "................",
        "................",
        "................",
        "................",
    ],
    // 手機
    chat_app_css: [
        "................",
        "....kkkkkkkk....",
        "....kwwwwwwk....",
        "....kwbbbbwk....",
        "....kwbbbbwk....",
        "....kwbbbbwk....",
        "....kwbbbbwk....",
        "....kwbbbbwk....",
        "....kwbbbbwk....",
        "....kwwwwwwk....",
        "....kwwddwwk....",
        "....kkkkkkkk....",
        "................",
        "................",
        "................",
        "................",
    ],
    // 調色盤
    global_css: [
        "................",
        "................",
        "....kkkkkkk.....",
        "..kkwwwwwwwkk...",
        ".kwwrrwwyywwwk..",
        ".kwwrrwwyywwwk..",
        ".kwwwwwwwwwbbk..",
        ".kwccwwwwwwbbk..",
        ".kwccwwwkkwwwk..",
        "..kwwwwwkkwwk...",
        "...kkwwwwwkk....",
        ".....kkkkk......",
        "................",
        "................",
        "................",
        "................",
    ],
    // 紙箱
    custom_app: [
        "................",
        "................",
        "..kkkkkkkkkkkk..",
        "..kooooyyooook..",
        "..kooooyyooook..",
        "..kyyyyyyyyyyk..",
        "..kooooyyooook..",
        "..kooooyyooook..",
        "..kooooyyooook..",
        "..kooooyyooook..",
        "..kkkkkkkkkkkk..",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    // 街機搖桿
    game: [
        "................",
        "......rrrr......",
        ".....rrrrrr.....",
        ".....rrrrrr.....",
        "......rrrr......",
        ".......kk.......",
        ".......kk.......",
        ".......kk.......",
        "...kkkkkkkkkk...",
        "..kggggggggggk..",
        "..kgyyggggddgk..",
        "..kgyyggggddgk..",
        "..kkkkkkkkkkkk..",
        "................",
        "................",
        "................",
    ],
    // 劇場（幕布 + 星）
    theater: [
        "................",
        ".kkkkkkkkkkkkkk.",
        ".krrrrrrrrrrrrk.",
        ".krrrknnnnkrrrk.",
        ".krrknnnnnnkrrk.",
        ".krrknnnnnnkrrk.",
        ".krrknnyynnkrrk.",
        ".krrknnyynnkrrk.",
        ".krrknnnnnnkrrk.",
        ".krrknnnnnnkrrk.",
        ".kkkkkkkkkkkkkk.",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    // 拼圖塊
    plugin: [
        "................",
        "......kkkk......",
        "......kcck......",
        "..kkkkkcckkkkk..",
        "..kcccccccccck..",
        "..kcccccccccck..",
        "..kcccccccccck..",
        "..kcccccccccck..",
        "..kcccccccccck..",
        "..kcccccccccck..",
        "..kkkkkkkkkkkk..",
        "................",
        "................",
        "................",
        "................",
        "................",
    ],
    // 調色盤（主題包）
    theme: [
        "................",
        "................",
        "................",
        "......kkkk......",
        "....kkwwwwkk....",
        "...kwrrwwyywk...",
        "..kwwrrwwyywwk..",
        "..kwbbwwwwwcck..",
        "..kwbbwwwwwcck..",
        "..kwwwwwwwwwwk..",
        "..kwwwwwwkkwwk..",
        "...kwwwwwkkwk...",
        "....kkwwwwkk....",
        "......kkkk......",
        "................",
        "................",
    ],
    // 列表卡片 + 加號徽標（單條預設條目）
    preset_entry: [
        "................",
        "................",
        "..kkkkkkkkkkkk..",
        "..kwwwwwwwwwwk..",
        "..kwddddddddwk..",
        "..kwddddddddwk..",
        "..kwwwwwwwwwwk..",
        "..kwbbbbbbbbwk..",
        "..kwbbbbbbbbwk..",
        "..kwwwwwwkkkkk..",
        "..kwdddddkkykk..",
        "..kwdddddkyyyk..",
        "..kkkkkkkkkykk..",
        ".........kkkkk..",
        "................",
        "................",
    ],
    // 主頁卡片：頭部條 + 頭像 + 文字行 + 評論區（自定義狀態列）
    status_bar: [
        "................",
        "..kkkkkkkkkkkk..",
        "..krrrrrrrrrrk..",
        "..krrrrrrrrrrk..",
        "..kwbbwwwwwwwk..",
        "..kwbbwddddwwk..",
        "..kwwwwwwwwwwk..",
        "..kwddddddwwwk..",
        "..kwddddwwwwwk..",
        "..kwwwwwwwwwwk..",
        "..kwggggggggwk..",
        "..kwgddddddgwk..",
        "..kwggggggggwk..",
        "..kkkkkkkkkkkk..",
        "................",
        "................",
    ],
    // 馬天尼杯：獨家特調
    mixology: [
        "................",
        ".kkkkkkkkkkkkkk.",
        ".kppppppyppppk..",
        "..kpppppppppk...",
        "...kpppppppk....",
        "....kpppppk.....",
        ".....kpppk......",
        "......kpk.......",
        ".......k........",
        ".......k........",
        ".......k........",
        ".......k........",
        "....kkkkkkk.....",
        "................",
        "................",
        "................",
    ],
};

function renderGrid(grid: PixelGrid, size: number, className?: string) {
    const rects: React.ReactNode[] = [];
    grid.forEach((row, y) => {
        // 同色連續畫素合併成一個 rect，減少節點數
        let x = 0;
        while (x < row.length) {
            const ch = row[x];
            if (ch === "." || !PALETTE[ch]) { x++; continue; }
            let end = x + 1;
            while (end < row.length && row[end] === ch) end++;
            rects.push(<rect key={`${x},${y}`} x={x} y={y} width={end - x} height={1} fill={PALETTE[ch]} />);
            x = end;
        }
    });
    return (
        <svg viewBox="0 0 16 16" width={size} height={size} className={className} shapeRendering="crispEdges" aria-hidden>
            {rects}
        </svg>
    );
}

export function DestPixelIcon({ dest, size = 34 }: { dest: ImportDestination; size?: number }) {
    return renderGrid(DEST_ICONS[dest], size);
}

// ── 按副檔名生成的檔案圖示（詳情頁檔案條用）──
// 統一的"折角文件"底版，"a" 為型別強調色（內容線條區）。

const FILE_DOC_TEMPLATE: PixelGrid = [
    "................",
    "...kkkkkkkk.....",
    "...kwwwwwwkk....",
    "...kwwwwwwkwk...",
    "...kwwwwwwkkkk..",
    "...kwaaaawwwwk..",
    "...kwwwwwwwwwk..",
    "...kwaaaaaawwk..",
    "...kwwwwwwwwwk..",
    "...kwaaaaaawwk..",
    "...kwwwwwwwwwk..",
    "...kwaaaawwwwk..",
    "...kwwwwwwwwwk..",
    "...kkkkkkkkkkk..",
    "................",
    "................",
];

const FILE_TYPE_COLORS: Record<string, string> = {
    zip: "#c88030",
    json: "#4868d8",
    txt: "#7a7a7a",
    css: "#b868d0",
    js: "#d8a828",
    mjs: "#d8a828",
    html: "#d84848",
    htm: "#d84848",
    png: "#38a8a0",
    jpg: "#38a8a0",
    jpeg: "#38a8a0",
    webp: "#38a8a0",
    gif: "#38a8a0",
};

export function fileExtension(filename: string): string {
    const match = /\.([A-Za-z0-9]+)$/.exec(filename);
    return match ? match[1].toLowerCase() : "";
}

export function FileTypePixelIcon({ filename, size = 34 }: { filename: string; size?: number }) {
    const accent = FILE_TYPE_COLORS[fileExtension(filename)] || "#7a7a7a";
    const rects: React.ReactNode[] = [];
    FILE_DOC_TEMPLATE.forEach((row, y) => {
        let x = 0;
        while (x < row.length) {
            const ch = row[x];
            const fill = ch === "a" ? accent : PALETTE[ch];
            if (!fill) { x++; continue; }
            let end = x + 1;
            while (end < row.length && row[end] === ch) end++;
            rects.push(<rect key={`${x},${y}`} x={x} y={y} width={end - x} height={1} fill={fill} />);
            x = end;
        }
    });
    return (
        <svg viewBox="0 0 16 16" width={size} height={size} shapeRendering="crispEdges" aria-hidden>
            {rects}
        </svg>
    );
}
