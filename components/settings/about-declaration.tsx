"use client";

import { useState } from "react";
import { Info, ShieldAlert, Heart, Ruler } from "lucide-react";
import { ViewportLogViewer } from "../viewport-diagnostic";

export function AboutDeclaration() {
    const [showViewportLog, setShowViewportLog] = useState(false);
    return (
        <div className="flex flex-col gap-5 h-full">
            <p className="card-section-label m-0 mx-2">免責宣告</p>

            <div className="g-card">
                <div className="flex items-start gap-3">
                    <ShieldAlert size={20} className="shrink-0 mt-0.5 text-[var(--c-warning)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">AI 生成內容宣告</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">
                            本應用內的所有角色對話、動態內容均為人工智慧模型自動生成。生成內容不代表本平臺的立場與觀點，亦不對應任何現實中的人物、事件。使用者應當自行辨別並承擔使用風險。
                        </span>
                    </div>
                </div>
                <div className="ui-row-divider !mx-0" />
                <div className="flex items-start gap-3">
                    <Info size={20} className="shrink-0 mt-0.5 text-[var(--c-icon-active)]" />
                    <div className="flex flex-col gap-2">
                        <span className="menu-label font-semibold">隱私與資料安全</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">
                            您的日記、聊天記錄及身份預設等敏感資料預設儲存在本地瀏覽器中（LocalStorage/IndexedDB）。清理瀏覽器快取可能會導致資料丟失，請注意妥善備份。
                        </span>
                    </div>
                </div>
            </div>

            <p className="card-section-label m-0 mx-2">相關資訊</p>

            <div className="flex flex-col gap-2">
                <button className="g-card flex-row items-center">
                    <Heart size={20} fill="currentColor" className="shrink-0 text-[var(--c-icon-rose)]" />
                    <span className="menu-label flex-1">支援開發者</span>
                    <span className="menu-desc !mt-0">請我喝杯咖啡</span>
                </button>
                <button type="button" className="g-card flex-row items-center" onClick={() => setShowViewportLog(true)}>
                    <Ruler size={20} className="shrink-0 text-[var(--c-icon-active)]" />
                    <span className="menu-label flex-1">查看畫面量測紀錄</span>
                    <span className="menu-desc !mt-0">底部白條時看這裡</span>
                </button>
                {showViewportLog && <ViewportLogViewer onClose={() => setShowViewportLog(false)} />}
            </div>

        </div>
    );
}
