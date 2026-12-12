// lib/use-weixin-bridge.ts
// React hook：管理所有 WeChat Bot 的輪詢生命週期 + 後臺保活。

import { useEffect, useRef, useState, useCallback } from "react";
import { loadWeixinBots, loadKeepAlive, type WeixinBotConfig } from "./weixin-storage";
import { runBotLoop } from "./weixin-bridge";

export type BotRunStatus = {
    status: "running" | "stopped" | "error";
    message?: string;
};

// ⏸ 臨時總開關：暫停微信 Bot 的 getupdates 長輪詢，止血 Netlify compute
//（長輪詢會全程佔用函式時長）。僅停輪詢，不影響後臺保活（保活是通用功能）。
// 恢復功能：改回 false 重新部署。長期方案=使用者電腦本地助手接管輪詢。
const WEIXIN_BRIDGE_PAUSED: boolean = true;

// 模組級狀態：讓設定頁面也能讀到
const _statusMap = new Map<string, BotRunStatus>();

export function getWeixinBotStatus(id: string): BotRunStatus {
    return _statusMap.get(id) ?? { status: "stopped" };
}

function broadcastStatus() {
    window.dispatchEvent(new CustomEvent("weixin-status-changed"));
}

// ── 保活：Wake Lock + 靜音音訊 ───────────────────────────────
let _wakeLock: WakeLockSentinel | null = null;
let _keepAliveAudio: HTMLAudioElement | null = null;

let _keepAliveWanted = false; // 標記：想要保活但還沒獲得使用者手勢
let _suspendedForCall = false; // 標記：因語音/視訊通話臨時暫停了保活

function ensureAudioCreated() {
    if (_keepAliveAudio) return;
    _keepAliveAudio = new Audio();
    // 生成 1 秒靜音 WAV。取樣率必須是 48kHz：iOS 的系統音訊會話取樣率跟著正在
    // 播放的媒體走，之前用 8kHz 會把整個會話拖到 8kHz，隨後播放的 TTS 語音被壓到
    // 4kHz 以下，聽感發悶。48kHz 是手機硬體的原生取樣率。單聲道即可，雙聲道下
    // 交錯寫入的 ±1 會退化成左右聲道各自的直流，反而失去"有能量"的意義。
    const sampleRate = 48000;
    const samples = sampleRate;
    const buf = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(buf);
    const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + samples * 2, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, samples * 2, true);
    // ±1 LSB 微噪聲（約 -90dB，不可聞）：純零波形會被 Chrome 判為"無聲頁面"，
    // 安卓後臺 5 分鐘後定時器被強節流（輪詢延遲拉到分鐘級）；有能量的音訊
    // 可獲得 "playing audio" 豁免。
    for (let i = 0; i < samples; i++) {
        view.setInt16(44 + i * 2, i % 2 === 0 ? 1 : -1, true);
    }
    const blob = new Blob([buf], { type: "audio/wav" });
    _keepAliveAudio.src = URL.createObjectURL(blob);
    _keepAliveAudio.loop = true;
    _keepAliveAudio.volume = 0.01;
}

/** 使用者觸控時嘗試播放（瀏覽器要求音訊必須在使用者手勢中啟動） */
function onUserGesture() {
    if (!_keepAliveWanted || !_keepAliveAudio) return;
    _keepAliveAudio.play().then(() => {
        // 成功了，移除監聽
        document.removeEventListener("touchstart", onUserGesture, true);
        document.removeEventListener("click", onUserGesture, true);
    }).catch(() => {});
}

async function startKeepAlive() {
    _keepAliveWanted = true;

    // Wake Lock
    try {
        if ("wakeLock" in navigator) {
            _wakeLock = await navigator.wakeLock.request("screen");
            _wakeLock.addEventListener("release", () => { _wakeLock = null; });
        }
    } catch {}

    // 準備音訊
    ensureAudioCreated();

    // 先嚐試直接播放（如果之前已有使用者手勢則可以成功）
    _keepAliveAudio!.play().catch(() => {
        // 失敗了：註冊監聽，等下一次使用者觸控時播放
        document.addEventListener("touchstart", onUserGesture, { capture: true, once: false });
        document.addEventListener("click", onUserGesture, { capture: true, once: false });
    });
}

function stopKeepAlive() {
    _keepAliveWanted = false;
    _suspendedForCall = false;
    _wakeLock?.release().catch(() => {});
    _wakeLock = null;
    if (_keepAliveAudio) {
        _keepAliveAudio.pause();
        _keepAliveAudio.currentTime = 0;
    }
    document.removeEventListener("touchstart", onUserGesture, true);
    document.removeEventListener("click", onUserGesture, true);
}

/**
 * Pause keep-alive for the duration of a voice/video call. Starting STT grabs
 * the mic and the OS audio focus, which would otherwise interrupt the looping
 * silent audio and leave it dead after the call. The call holds the mic + audio
 * session itself, so keep-alive is redundant meanwhile. No-op if keep-alive is off.
 */
export function suspendKeepAliveForCall() {
    if (!_keepAliveWanted) return;
    _suspendedForCall = true;
    _wakeLock?.release().catch(() => {});
    _wakeLock = null;
    if (_keepAliveAudio) {
        try { _keepAliveAudio.pause(); } catch {}
    }
    document.removeEventListener("touchstart", onUserGesture, true);
    document.removeEventListener("click", onUserGesture, true);
}

/** Re-arm keep-alive after a call ends, unless the user turned it off meanwhile. */
export function resumeKeepAliveAfterCall() {
    if (!_suspendedForCall) return;
    _suspendedForCall = false;
    if (!_keepAliveWanted) return; // keep-alive was switched off during the call
    void startKeepAlive(); // re-acquires Wake Lock + replays the silent audio
}

export function useWeixinBridge() {
    const [bots, setBots] = useState<WeixinBotConfig[]>([]);
    const abortMap = useRef(new Map<string, AbortController>());

    // 初始載入 + 監聽配置變更
    useEffect(() => {
        setBots(loadWeixinBots());
        const handler = () => setBots(loadWeixinBots());
        window.addEventListener("weixin-config-changed", handler);
        return () => window.removeEventListener("weixin-config-changed", handler);
    }, []);

    // 啟動 bot（可複用：首次 + 回前臺恢復）
    const startBot = useCallback((bot: WeixinBotConfig) => {
        if (WEIXIN_BRIDGE_PAUSED) {
            _statusMap.set(bot.id, { status: "stopped", message: "已暫停（為節省額度臨時關閉，稍後恢復）" });
            broadcastStatus();
            return;
        }
        if (abortMap.current.has(bot.id)) return;

        const ctrl = new AbortController();
        abortMap.current.set(bot.id, ctrl);

        _statusMap.set(bot.id, { status: "running" });
        broadcastStatus();

        runBotLoop(
            bot,
            ctrl.signal,
            (status, message) => {
                _statusMap.set(bot.id, { status, message });
                broadcastStatus();
            },
        ).finally(() => {
            abortMap.current.delete(bot.id);
            if (!_statusMap.get(bot.id)?.message) {
                _statusMap.set(bot.id, { status: "stopped" });
                broadcastStatus();
            }
        });
    }, []);

    // 同步輪詢 loop
    useEffect(() => {
        const activeBots = bots.filter(b => b.enabled && b.botToken.trim());

        for (const bot of activeBots) startBot(bot);

        // 停止已停用或已刪除的 bot
        for (const [id, ctrl] of abortMap.current) {
            if (!activeBots.find(b => b.id === id)) {
                ctrl.abort();
                _statusMap.set(id, { status: "stopped" });
            }
        }
        broadcastStatus();
    }, [bots, startBot]);

    // 保活管理：只要使用者開啟保活就啟動，不依賴 Bot 是否啟用。
    useEffect(() => {
        const shouldKeepAlive = loadKeepAlive();
        if (shouldKeepAlive) {
            startKeepAlive();
        } else {
            stopKeepAlive();
        }

        // 監聽保活設定變更
        const onCfg = () => {
            const on = loadKeepAlive();
            if (on) startKeepAlive(); else stopKeepAlive();
        };
        window.addEventListener("weixin-config-changed", onCfg);
        return () => {
            window.removeEventListener("weixin-config-changed", onCfg);
            stopKeepAlive();
        };
    }, []);

    // 回到前臺：恢復被掛起的輪詢 + 重新獲取 Wake Lock
    useEffect(() => {
        const onVisibility = () => {
            if (document.visibilityState !== "visible") return;

            // 重啟所有已停止（非錯誤）的 bot
            const activeBots = loadWeixinBots().filter(b => b.enabled && b.botToken.trim());
            for (const bot of activeBots) {
                if (!abortMap.current.has(bot.id)) {
                    startBot(bot);
                }
            }

            // Wake Lock 在 visibilitychange 時會自動釋放，需重新獲取
            if (loadKeepAlive()) {
                startKeepAlive();
            }
        };
        document.addEventListener("visibilitychange", onVisibility);
        return () => document.removeEventListener("visibilitychange", onVisibility);
    }, [startBot]);

    // 解除安裝時全部停止
    useEffect(() => {
        return () => {
            for (const ctrl of abortMap.current.values()) ctrl.abort();
        };
    }, []);
}
