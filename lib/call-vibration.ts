// 語音/影片來電振動：來電等待接聽期間迴圈振動，替代鈴聲（App 全程不出聲）。
// 開關在聊天主頁「語音/影片來電振動」，預設開。iOS Safari 不支援
// Vibration API，此模組自動降級為 no-op，呼叫方不用關心平臺。

import { loadChatAppSettings } from "@/lib/chat-storage";

// 一輪"嗡—嗡"仿來電節奏；間隔後重復，直到 stop
const PULSE_PATTERN = [500, 250, 500, 1400];
const PULSE_TOTAL = PULSE_PATTERN.reduce((sum, ms) => sum + ms, 0);

export function isCallVibrationEnabled(): boolean {
    return loadChatAppSettings().callVibrationEnabled !== false;
}

function vibrationSupported(): boolean {
    return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

/**
 * 開始來電振動迴圈，返回停止函式。開關關閉或平臺不支援時返回 no-op。
 * 呼叫方在「等待接聽」態啟動，接聽/結束通話/解除安裝時呼叫返回的函式停止。
 */
export function startIncomingCallVibration(): () => void {
    if (!vibrationSupported() || !isCallVibrationEnabled()) return () => {};
    try { navigator.vibrate(PULSE_PATTERN); } catch { return () => {}; }
    const timer = window.setInterval(() => {
        try { navigator.vibrate(PULSE_PATTERN); } catch { /* 忽略 */ }
    }, PULSE_TOTAL);
    return () => {
        window.clearInterval(timer);
        try { navigator.vibrate(0); } catch { /* 忽略 */ }
    };
}
