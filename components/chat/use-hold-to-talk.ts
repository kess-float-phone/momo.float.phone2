"use client";

// 通話「按住說話」共享邏輯（非 iOS 通話輸入方案，三個通話介面共用）。
// 按下開始錄音，鬆開停止並送雲端轉寫，太短視為誤觸直接丟棄。
// 解除安裝時自動取消錄音並釋放麥克風。

import { useCallback, useEffect, useRef, useState } from "react";
import {
    resolveCloudSttConfig,
    startCallRecording,
    transcribeAudioBlob,
    type ActiveCallRecording,
} from "@/lib/stt-cloud";

export type HoldToTalkRecState = "idle" | "recording" | "transcribing";

const MIN_RECORDING_MS = 400;

export type HoldToTalkOptions = {
    /** 用於按角色繫結解析辨識設定 */
    characterId?: string;
    /** 當前是否允許開始錄音（如通話狀態是否 IDLE） */
    canStart: () => boolean;
    /** 錄音真正開始（麥克風已開啟） */
    onRecordingStart?: () => void;
    /** 鬆手後進入轉寫階段 */
    onTranscribeStart?: () => void;
    /** 轉寫成功，text 非空 */
    onTranscript: (text: string) => void;
    /** 錄音/轉寫失敗或被丟棄（太短、沒聲音）。UI 應回到待命態 */
    onError?: (message: string) => void;
};

export type HoldToTalkHandle = {
    recState: HoldToTalkRecState;
    error: string;
    /** 鋪到按鈕上的指標事件（含防止長按彈選單） */
    pressHandlers: {
        onPointerDown: (e: React.PointerEvent) => void;
        onPointerUp: (e: React.PointerEvent) => void;
        onPointerCancel: (e: React.PointerEvent) => void;
        onContextMenu: (e: React.MouseEvent) => void;
    };
};

export function useHoldToTalk(options: HoldToTalkOptions): HoldToTalkHandle {
    const [recState, setRecState] = useState<HoldToTalkRecState>("idle");
    const [error, setError] = useState("");
    const recordingRef = useRef<ActiveCallRecording | null>(null);
    const startedAtRef = useRef(0);
    const startingRef = useRef(false);
    const mountedRef = useRef(true);
    const optionsRef = useRef(options);
    optionsRef.current = options;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            recordingRef.current?.cancel();
            recordingRef.current = null;
        };
    }, []);

    const fail = useCallback((message: string) => {
        if (!mountedRef.current) return;
        setRecState("idle");
        setError(message);
        optionsRef.current.onError?.(message);
    }, []);

    const handlePress = useCallback(async () => {
        if (startingRef.current || recordingRef.current) return;
        if (!optionsRef.current.canStart()) return;
        setError("");
        startingRef.current = true;
        try {
            const recording = await startCallRecording();
            startingRef.current = false;
            if (!mountedRef.current) { recording.cancel(); return; }
            recordingRef.current = recording;
            startedAtRef.current = Date.now();
            setRecState("recording");
            optionsRef.current.onRecordingStart?.();
        } catch (e) {
            startingRef.current = false;
            fail(e instanceof Error ? e.message : String(e));
        }
    }, [fail]);

    const handleRelease = useCallback(async () => {
        const recording = recordingRef.current;
        if (!recording) return;
        recordingRef.current = null;

        const heldMs = Date.now() - startedAtRef.current;
        if (heldMs < MIN_RECORDING_MS) {
            recording.cancel();
            fail("說話時間太短，請按住說完再鬆開");
            return;
        }

        setRecState("transcribing");
        optionsRef.current.onTranscribeStart?.();
        try {
            const blob = await recording.stop();
            if (!blob) { fail("沒有錄到聲音"); return; }
            const config = resolveCloudSttConfig(optionsRef.current.characterId);
            if (!config) { fail("找不到可用的語音辨識設定"); return; }
            const text = await transcribeAudioBlob(blob, config);
            if (!mountedRef.current) return;
            setRecState("idle");
            if (!text.trim()) { fail("沒有辨識到內容"); return; }
            setError("");
            optionsRef.current.onTranscript(text.trim());
        } catch (e) {
            fail(e instanceof Error ? e.message : String(e));
        }
    }, [fail]);

    return {
        recState,
        error,
        pressHandlers: {
            onPointerDown: (e) => {
                e.preventDefault();
                try { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
                void handlePress();
            },
            onPointerUp: (e) => {
                e.preventDefault();
                void handleRelease();
            },
            onPointerCancel: (e) => {
                e.preventDefault();
                void handleRelease();
            },
            onContextMenu: (e) => { e.preventDefault(); },
        },
    };
}
