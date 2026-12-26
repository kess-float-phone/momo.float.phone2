"use client";

// 資源集市的線條圖示：預設頭像、檔案、處理中。顏色都跟著字走，淺色深色共用。
import { Braces, FileArchive, FileCode2, FileImage, FileText, UserRound, type LucideIcon } from "lucide-react";

export function fileExtension(filename: string): string {
    const match = /\.([A-Za-z0-9]+)$/.exec(filename);
    return match ? match[1].toLowerCase() : "";
}

const FILE_ICONS: Record<string, LucideIcon> = {
    zip: FileArchive,
    json: Braces,
    css: FileCode2, js: FileCode2, mjs: FileCode2, html: FileCode2, htm: FileCode2,
    png: FileImage, jpg: FileImage, jpeg: FileImage, webp: FileImage, gif: FileImage,
};

export function FileTypeIcon({ filename, size = 34 }: { filename: string; size?: number }) {
    const Icon = FILE_ICONS[fileExtension(filename)] ?? FileText;
    return <Icon className="rh-file-icon" size={size} strokeWidth={size > 24 ? 1.15 : 1.4} aria-hidden="true" />;
}

/** 沒設頭像時的樣子 */
export function DefaultAvatar({ size = 48 }: { size?: number }) {
    return (
        <span className="rh-avatar-default" aria-hidden="true">
            <UserRound size={Math.round(size * 0.5)} strokeWidth={1.3} />
        </span>
    );
}

// 沙子從上往下漏的四格，輪流顯示（動畫寫在 market.css）
const SAND = ["M9 6.2h6M9.8 7.8h4.4", "M9.8 7.8h4.4M12 13v3M10 19.4h4", "M10.8 9h2.4M12 13v3M9.4 19.4h5.2M10.6 17.8h2.8", "M9 19.4h6M9.8 17.8h4.4"];

/** 處理中的沙漏 */
export function BusyHourglass({ size = 14 }: { size?: number }) {
    return (
        <svg className="rh-hourglass" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
            strokeWidth={size > 24 ? 1.3 : 1.7} strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="處理中">
            <path d="M5 22h14M5 2h14M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4a2 2 0 0 0 .6-1.4V2" />
            {SAND.map((d, index) => <path key={d} d={d} style={{ animationDelay: `${index * 0.25}s` }} />)}
        </svg>
    );
}
