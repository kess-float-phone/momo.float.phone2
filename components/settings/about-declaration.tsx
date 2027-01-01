"use client";

import { useState } from "react";
import { Info, ShieldAlert, Ruler } from "lucide-react";
import { LineIcon } from "@/components/ui/feedback";
import { ViewportLogViewer } from "../viewport-diagnostic";
import { SettingRow } from "@/components/ui/setting-row";
import { CrashNotesSheet } from "./crash-notes-sheet";

export function AboutDeclaration() {
    const [showViewportLog, setShowViewportLog] = useState(false);
    const [showCrashes, setShowCrashes] = useState(false);
    return (
        <div className="flex flex-col gap-[14px] h-full">
            <section className="settings-section">
            <p className="settings-menu-section-title">免責宣告</p>
            <div className="g-card">
                <div className="flex items-baseline gap-3">
                    <LineIcon icon={ShieldAlert} className="menu-label !text-[var(--c-warning)]" />
                    <div className="flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
                        <span className="menu-label">AI 生成內容宣告</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">
                            本 App 內的所有角色對話、動態內容均為人工智慧模型自動生成。生成內容不代表本平台的立場與觀點，亦不對應任何現實中的人物、事件。使用者應當自行辨別並承擔使用風險。
                        </span>
                    </div>
                </div>
                <div className="ui-row-divider !mx-0" />
                <div className="flex items-baseline gap-3">
                    <LineIcon icon={Info} className="menu-label !text-[var(--c-icon-active)]" />
                    <div className="flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
                        <span className="menu-label">隱私與資料安全</span>
                        <span className="menu-desc ts-13 leading-relaxed !mt-0">
                            你的日記、聊天紀錄、身份與預設等敏感資料預設儲存在本機瀏覽器中（LocalStorage/IndexedDB）。清理瀏覽器快取可能會導致資料丟失，請注意妥善備份。
                        </span>
                    </div>
                </div>
            </div>

            </section>

            <section className="settings-section">
                <p className="settings-menu-section-title">相關資訊</p>
                <button type="button" className="g-card min-h-11 flex-row items-center" onClick={() => setShowViewportLog(true)}>
                    <Ruler size={20} className="shrink-0 text-[var(--c-icon-active)]" />
                    <span className="menu-label flex-1">查看畫面量測紀錄</span>
                    <span className="menu-desc !mt-0">底部白條時看這裡</span>
                </button>
                <div className="menu-group">
                    <SettingRow className="settings-row" label="上次當掉前停在哪" desc="Float 突然整頁重開時看這裡" onClick={() => setShowCrashes(true)} />
                </div>
                {showCrashes && <CrashNotesSheet onClose={() => setShowCrashes(false)} />}
                {showViewportLog && <ViewportLogViewer onClose={() => setShowViewportLog(false)} />}
            </section>

        </div>
    );
}
