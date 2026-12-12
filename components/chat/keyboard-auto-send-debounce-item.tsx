"use client";

// 聊天設定面板裡的「收起鍵盤後自動回覆」設定項，自包含：
// 自己讀寫 keyboard-auto-send-config，不向面板要任何 props（sessionId 除外）。
// 掛載方式：在 chat-settings-panel.tsx 的任意 menu-group 裡插一行
//   <KeyboardAutoSendDebounceItem sessionId={session.id} />
//
// 視覺與面板其他行保持一致：左側彩色圖示 + 標題/說明 + 右側 Toggle；
// 開啟後下面多一行等待秒數的輸入框。開關關掉後行為與原版完全一致。

import { useState, type CSSProperties } from "react";
import { KeyboardOff } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import {
    getKeyboardAutoSendDebounceMs,
    isKeyboardAutoSendEnabled,
    setSessionKeyboardAutoSendEnabled,
    setSessionKeyboardAutoSendDebounce,
    MAX_AUTO_SEND_DEBOUNCE_MS,
} from "@/lib/keyboard-auto-send-config";

export function KeyboardAutoSendDebounceItem({ sessionId }: { sessionId: string }) {
    const [enabled, setEnabled] = useState(() => isKeyboardAutoSendEnabled(sessionId));
    const [seconds, setSeconds] = useState(() => getKeyboardAutoSendDebounceMs(sessionId) / 1000);

    const commit = (value: number) => {
        const clamped = Math.max(0, Math.min(MAX_AUTO_SEND_DEBOUNCE_MS / 1000, value));
        if (!Number.isFinite(clamped)) return;
        setSeconds(clamped);
        setSessionKeyboardAutoSendDebounce(sessionId, Math.round(clamped * 1000));
    };

    return (
        <>
            <div className="menu-item">
                {/* 與面板其他行同款圖示殼（chat-info-icon 吃 --icon-color 變數） */}
                <span className="chat-info-icon" style={{ "--icon-color": "var(--c-icon-teal, #2a9d8f)" } as CSSProperties}>
                    <KeyboardOff size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">收起鍵盤後自動回覆</span>
                    <span className="menu-desc">打完字收起鍵盤，TA 就會開始回；不用再點「觸發回覆」（只對本聊天生效）</span>
                </div>
                <div className="menu-right">
                    <Toggle
                        checked={enabled}
                        onChange={next => {
                            setEnabled(next);
                            setSessionKeyboardAutoSendEnabled(sessionId, next);
                        }}
                    />
                </div>
            </div>
            {/* 常駐 DOM、只用 display 收起：聊天資訊頁還有指令碼在這組裡動態插行
                （隱藏思維鏈），條件掛載會讓 React 以「自定義 CSS」為錨重新插入，
                這行就會落到外來行的下面去 */}
            <label className="menu-item" style={enabled ? undefined : { display: "none" }}>
                <div className="menu-label-group" style={{ paddingLeft: 48 }}>
                    <span className="menu-label">收起後等幾秒再回</span>
                    <span className="menu-desc">這幾秒內又點回輸入框，就當你還沒說完，先不回</span>
                </div>
                <div className="menu-right">
                    <input
                        type="number"
                        inputMode="decimal"
                        autoComplete="off"
                        min={0}
                        max={MAX_AUTO_SEND_DEBOUNCE_MS / 1000}
                        step={0.5}
                        value={seconds}
                        onChange={e => commit(Number(e.target.value))}
                        className="ui-input h-8 w-16 text-center"
                    />
                </div>
            </label>
        </>
    );
}
