"use client";

import { firstChar } from "@/lib/first-char";
import { settleChatMemory } from "@/lib/chat-memory-settle";
import { isCallEndMarker, isCallStartMarker } from "@/lib/call-marker";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { ChatSession, ChatMessage, loadChatMessages, pushChatMessage, getLatestCharacterStateValues, resolveChatUserAvatar } from "@/lib/chat-storage";
import { getStatusRegionConfig, isCustomStatusRegionActive } from "@/lib/chat-status-region";
import type { StateValue } from "@/lib/chat-storage";
import { parseStateValues, mergeStateValues } from "@/lib/state-value-parser";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { CALL_NO_SPEECH_NOTICE } from "@/lib/hidden-blocks";
import { answerCall } from "@/lib/char-calls";
import { generateChatCompletion, flattenCompletionResult } from "@/lib/chat-engine";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { cancelFollowUp } from "@/lib/follow-up-service";
import { createSTTSession, type STTSession } from "@/lib/stt-service";
import { CALL_NO_VOICE_NOTE, callIdleLabel } from "@/lib/call-idle-label";
import { resolveVoiceConfig, synthesizeSpeech, playAudioBlob, playAudioBlobViaMediaElement, setCallAudioSessionActive } from "@/lib/tts-service";
import { toneFor, voiceDelivery } from "@/lib/voice-tone";
import { isCallRecordingSupported, resolveCloudSttConfig } from "@/lib/stt-cloud";
import { useHoldToTalk } from "./use-hold-to-talk";
import { suspendKeepAliveForCall, resumeKeepAliveAfterCall } from "@/lib/use-weixin-bridge";
import { BilingualTextBlock } from "./message-bubble";
import { splitBilingualText } from "@/lib/bilingual-text";
import type { Character } from "@/lib/character-types";
import { useCallViewportBoxStyle } from "./use-call-keyboard-offset";
import { CallSttWarningDialog, hideCallSttWarningPermanently, isCallSttWarningHidden } from "./call-stt-warning-dialog";
import { isAndroidBrowser, isIOSDevice } from "./voice-input-platform";
import { CallVolumeControl } from "./call-volume-control";
import { CALL_PHOTO, CallPhoto, CallSky, useCallSides } from "./call-sky";
import { usePhotoTone } from "./use-photo-tone";
import { startIncomingCallVibration } from "@/lib/call-vibration";
import { useCallScreenSounds } from "@/lib/chat-sound";

// ── Types ───────────────────────────────────────────

type CallState =
    | "CONNECTING"
    | "IDLE"
    | "USER_SPEAKING"
    | "PROCESSING"
    | "AI_SPEAKING"
    | "ENDED";

type SubtitleEntry = {
    id: string;
    role: "user" | "assistant";
    text: string;
};

type VideoCallScreenProps = {
    session: ChatSession;
    character: Character;
    onEnd: () => void;
    onConnect?: () => void;
    initiator?: "user" | "character";
    /** 通話是否處於縮小的懸浮窗狀態：暫停麥克風監聽/計時/語音播放，僅顯示背景+名字 */
    minimized?: boolean;
    /** 點選左上角返回鍵：請求縮小為懸浮窗（通話邏輯凍結，不掛斷） */
    onMinimize?: () => void;
    /** 點選懸浮窗：請求恢復為全屏通話介面 */
    onRestore?: () => void;
};

function stripBilingualForSpeech(text: string): string {
    return text
        .split("\n")
        .map(line => splitBilingualText(line)?.original || line)
        .join("\n");
}

// ── Component ───────────────────────────────────────

export function VideoCallScreen({ session, character, onEnd, onConnect, initiator = "user", minimized = false, onMinimize, onRestore }: VideoCallScreenProps) {
    // 同 voice-call-screen：iOS 保留 Web Speech 擴音 + Web Audio 播放；
    // 其餘裝置改按住說話 + 雲端轉寫，播放走媒體元素。沒配識別時回落舊行為。
    const iosDeviceRef = useRef(isIOSDevice());
    const iosDevice = iosDeviceRef.current;
    const holdToTalkRef = useRef(
        !iosDeviceRef.current && isCallRecordingSupported() && resolveCloudSttConfig(session.contactId) !== null,
    );
    const holdToTalk = holdToTalkRef.current;
    const androidTextInputOnlyRef = useRef(isAndroidBrowser() && !holdToTalkRef.current);
    const androidTextInputOnly = androidTextInputOnlyRef.current;
    const playCallAudio = iosDevice ? playAudioBlob : playAudioBlobViaMediaElement;
    const viewportBoxStyle = useCallViewportBoxStyle();
    const [callState, setCallState] = useState<CallState>("CONNECTING");
    const hasConnectedRef = useRef(false);
    const [callDuration, setCallDuration] = useState(0);
    const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([]);
    const [interimText, setInterimText] = useState("");
    const [isMuted, setIsMuted] = useState(false);
    const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
    const [inputMode, setInputMode] = useState<"voice" | "text">(() => androidTextInputOnly ? "text" : "voice");
    const [typedText, setTypedText] = useState("");
    const [bgImageResolved, setBgImageResolved] = useState<string | null>(null);
    const [cameraEnabled, setCameraEnabled] = useState(false);
    const [cameraFacingMode, setCameraFacingMode] = useState<"user" | "environment">("user");
    const [cameraError, setCameraError] = useState<string | null>(null);
    const [pipSwapped, setPipSwapped] = useState(false);
    const [showSttWarning, setShowSttWarning] = useState(false);

    const sttRef = useRef<STTSession | null>(null);
    const audioAbortRef = useRef<(() => void) | null>(null);
    const timerRef = useRef<NodeJS.Timeout | null>(null);
    const subtitlesScrollRef = useRef<HTMLDivElement | null>(null);
    // 天空和淡玻璃（styles/chat-call-art.css）；有通話背景或角色頭像就照樣鋪滿那張圖；自己換到大畫面又沒開鏡頭，後面也是天空
    const rootRef = useRef<HTMLDivElement>(null);
    const callSky = !session.videoBackground && (!character.avatar || (pipSwapped && !cameraEnabled));
    useCallSides(rootRef, !minimized);
    // 大畫面是自己的鏡頭時，圖被蓋住了
    const photo = minimized || (pipSwapped && cameraEnabled) ? null : bgImageResolved;
    usePhotoTone(rootRef, photo, CALL_PHOTO);
    const callStartRef = useRef<number>(0);
    const pausedAtRef = useRef<number | null>(null);
    /** 結束記號寫過了（掛斷、拒絕、取消，或離開時補的） */
    const endMarkerWrittenRef = useRef(false);
    const minimizedRef = useRef(false);
    /** 現在還要不要自動聽：靜音、改打字、縮小時都不聽 */
    const canListenRef = useRef(true);
    canListenRef.current = inputMode === "voice" && !isMuted && !minimized;
    const stateRef = useRef<string>("CONNECTING");
    const interimTextRef = useRef<string>("");
    const sttWarningShownRef = useRef(false);
    const messagesRef = useRef<ChatMessage[]>([]);
    const cameraStreamRef = useRef<MediaStream | null>(null);
    const cameraEnabledRef = useRef<boolean>(false);
    const videoElRef = useRef<HTMLVideoElement | null>(null);
    const isSpeakerMutedRef = useRef<boolean>(false);
    const _initUi = resolveUserIdentity(session.contactId, "chat");
    const userNameRef = useRef<string>(_initUi?.name || "你");
    const userAvatarRef = useRef<string | null>(resolveChatUserAvatar(session, _initUi?.avatarUrl) || null);

    useEffect(() => { stateRef.current = callState; }, [callState]);
    useEffect(() => { minimizedRef.current = minimized; }, [minimized]);

    // 縮小為懸浮窗：凍結通話——停止監聽、打斷在播放的語音（攝像頭繼續保留，方便恢復時不用重新申請許可權）
    useEffect(() => {
        if (!minimized) return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; if (stateRef.current === "USER_SPEAKING") setCallState("IDLE"); }
        setInterimText("");
        if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
        if (window.speechSynthesis) window.speechSynthesis.cancel();
    }, [minimized]);

    // 來電等待接聽：迴圈振動（開關在聊天主頁，iOS 網頁不支援自動無效果）
    // + 來電/致電鈴聲與結束通話音（角色專屬提示音優先，其餘在"全域聊天資訊 → 提示音"）
    useCallScreenSounds({ initiator, callState, session });
    useEffect(() => {
        if (initiator !== "character" || callState !== "CONNECTING") return;
        const stop = startIncomingCallVibration();
        return stop;
    }, [initiator, callState]);

    // Pause WeChat keep-alive while the call holds the mic/audio; restore on exit.
    useEffect(() => {
        suspendKeepAliveForCall();
        return () => { resumeKeepAliveAfterCall(); };
    }, []);
    useEffect(() => { interimTextRef.current = interimText; }, [interimText]);
    useEffect(() => { cameraEnabledRef.current = cameraEnabled; }, [cameraEnabled]);

    const showSttCompatibilityWarning = useCallback(() => {
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        if (sttWarningShownRef.current || isCallSttWarningHidden()) return;
        sttWarningShownRef.current = true;
        setShowSttWarning(true);
    }, [androidTextInputOnly]);

    const handleNeverShowSttWarning = useCallback(() => {
        hideCallSttWarningPermanently();
        setShowSttWarning(false);
    }, []);

    useEffect(() => {
        const el = subtitlesScrollRef.current;
        if (!el) return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        // 量的時候最新一句已經加進來，要把它的高度算進去，不然長一點的回覆會停在畫面外
        const latest = (el.lastElementChild as HTMLElement | null)?.offsetHeight ?? 0;
        if (distanceFromBottom < 60 + latest) {
            window.requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
        }
    }, [subtitles.length, interimText]);
    useEffect(() => {
        isSpeakerMutedRef.current = isSpeakerMuted;
        if (isSpeakerMuted && audioAbortRef.current) {
            audioAbortRef.current();
            audioAbortRef.current = null;
        }
    }, [isSpeakerMuted]);

    useEffect(() => {
        if (!cameraError) return;
        const timer = window.setTimeout(() => setCameraError(null), 3500);
        return () => window.clearTimeout(timer);
    }, [cameraError]);

    /** 第幾次開鏡頭：關掉、離開、又開了一次之後，前面那次晚到的馬上放掉 */
    const cameraRequestRef = useRef(0);
    const stopCameraStream = useCallback(() => {
        cameraRequestRef.current += 1;
        const stream = cameraStreamRef.current;
        if (stream) {
            stream.getTracks().forEach((track) => track.stop());
            cameraStreamRef.current = null;
        }
        if (videoElRef.current) {
            videoElRef.current.srcObject = null;
        }
    }, []);

    /** 開好了回 true，開不了回 false；等的時候已經不要這次的了回 null */
    const startCameraStream = useCallback(async (facingMode: "user" | "environment"): Promise<boolean | null> => {
        if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
            setCameraError("目前的環境不支援鏡頭");
            return false;
        }
        // 安卓必須先釋放舊流：攝像頭被舊 track 佔用時，請求另一顆攝像頭會失敗，
        // 或在 ideal 模式下被靜默降級回前置（看起來"切不動"）。
        stopCameraStream();
        const request = cameraRequestRef.current;
        const stale = () => request !== cameraRequestRef.current;
        try {
            let stream: MediaStream;
            try {
                // exact 優先：切換語義明確，拿不到目標攝像頭時真正報錯而非靜默回退
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { exact: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } },
                    audio: false,
                });
            } catch {
                if (stale()) return null;
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { ideal: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } },
                    audio: false,
                });
            }
            if (stale()) { stream.getTracks().forEach(track => track.stop()); return null; }
            cameraStreamRef.current = stream;
            if (videoElRef.current) {
                videoElRef.current.srcObject = stream;
                videoElRef.current.play().catch(() => {});
            }
            return true;
        } catch (err) {
            if (stale()) return null;
            console.warn("[VideoCall] getUserMedia failed:", err);
            setCameraError("無法使用鏡頭");
            return false;
        }
    }, [stopCameraStream]);

    const handleCameraToggle = useCallback(async () => {
        if (cameraEnabled) {
            stopCameraStream();
            setCameraEnabled(false);
            return;
        }
        const ok = await startCameraStream(cameraFacingMode);
        if (ok) setCameraEnabled(true);
    }, [cameraEnabled, cameraFacingMode, startCameraStream, stopCameraStream]);

    const handleSwitchFacing = useCallback(async () => {
        if (!cameraEnabled) {
            setCameraError("請先開啟鏡頭");
            return;
        }
        const next: "user" | "environment" = cameraFacingMode === "user" ? "environment" : "user";
        const ok = await startCameraStream(next);
        if (ok === null) return;
        // 沒有另一顆鏡頭時手機會照樣給原本那顆：不能記成已經換過去
        const facing = ok ? cameraStreamRef.current?.getVideoTracks()[0]?.getSettings?.().facingMode : undefined;
        if (facing && facing !== next) setCameraError("無法切換鏡頭");
        else if (ok) setCameraFacingMode(next);
        else {
            setCameraError("無法切換鏡頭");
            await startCameraStream(cameraFacingMode);
        }
    }, [cameraEnabled, cameraFacingMode, startCameraStream]);

    const captureCameraFrame = useCallback((): string | null => {
        const video = videoElRef.current;
        if (!cameraEnabledRef.current || !video || !video.videoWidth || !video.videoHeight) return null;
        try {
            const canvas = document.createElement("canvas");
            const targetWidth = 640;
            const targetHeight = Math.round((video.videoHeight / video.videoWidth) * targetWidth);
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) return null;
            ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
            return canvas.toDataURL("image/jpeg", 0.7);
        } catch (err) {
            console.warn("[VideoCall] frame capture failed:", err);
            return null;
        }
    }, []);

    // ── Resolve videoBackground from IndexedDB ──────

    useEffect(() => {
        if (!session.videoBackground) {
            setBgImageResolved(null);
            return;
        }
        if (session.videoBackground.startsWith("data:") || session.videoBackground.startsWith("http")) {
            setBgImageResolved(session.videoBackground);
            return;
        }
        import("@/lib/chat-asset-storage").then(({ getChatImageFromIndexedDB }) => {
            getChatImageFromIndexedDB(session.videoBackground!).then(dataUrl => {
                if (dataUrl) setBgImageResolved(dataUrl);
            });
        });
    }, [session.videoBackground]);

    // ── Call timer ───────────────────────────────────

    useEffect(() => {
        if (callState === "CONNECTING" || callState === "ENDED") return;
        if (!callStartRef.current) callStartRef.current = Date.now();

        // 縮小為懸浮窗：凍結計時顯示，不再推進
        if (minimized) {
            if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
            if (pausedAtRef.current === null) pausedAtRef.current = Date.now();
            return;
        }
        // 從懸浮窗恢復：把凍結期間流逝的時間補回起點，避免時長跳變
        if (pausedAtRef.current !== null) {
            callStartRef.current += Date.now() - pausedAtRef.current;
            pausedAtRef.current = null;
        }

        timerRef.current = setInterval(() => {
            setCallDuration(Math.floor((Date.now() - callStartRef.current) / 1000));
        }, 1000);

        return () => { if (timerRef.current) clearInterval(timerRef.current); };
    }, [callState, minimized]);

    // ── Connecting animation ─────────────────────────

    useEffect(() => {
        cancelFollowUp(session.id);

        const ui = resolveUserIdentity(session.contactId, "chat");
        userNameRef.current = ui?.name || "你";
        userAvatarRef.current = resolveChatUserAvatar(session, ui?.avatarUrl) || null;

        messagesRef.current = loadChatMessages(session.id);

        const lastMsg = messagesRef.current[messagesRef.current.length - 1];
        const initRole = initiator === "character" ? "assistant" : "user";
        if (!lastMsg || !isCallStartMarker(lastMsg.content, "視訊")) {
            const callMsg = initiator === "character"
                ? `[我向${userNameRef.current}發起了視訊通話]`
                : `[我向${character.name}發起了視訊通話]`;
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: initRole,
                content: callMsg,
            });
            messagesRef.current = [...messagesRef.current, sysMsg];
        }

        // User-initiated: auto-connect after 3s fake dial
        // Character-initiated: wait for user to accept
        let connectTimer: NodeJS.Timeout | undefined;
        if (initiator !== "character") {
            connectTimer = setTimeout(() => setCallState("IDLE"), 3000);
        }

        return () => {
            if (connectTimer) clearTimeout(connectTimer);
            if (timerRef.current) clearInterval(timerRef.current);
            answerCall(session.id); // 還沒接就離開：他準備好的那句丟掉
            stopCameraStream();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Track first connect
    useEffect(() => {
        if (callState !== "CONNECTING" && !hasConnectedRef.current) {
            hasConnectedRef.current = true;
        }
    }, [callState]);

    const formatTime = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
    };

    const hasVoice = useMemo(() => Boolean(resolveVoiceConfig(session.contactId)), [session.contactId]);
    const stateLabel = (): string => {
        switch (callState) {
            case "CONNECTING": return initiator === "character" ? "來電..." : "正在呼叫...";
            case "IDLE": return isMuted ? "已靜音" : callIdleLabel({ spoken: subtitles.length > 0, typing: inputMode === "text", normal: "視訊通話中" });
            case "USER_SPEAKING": return "正在聆聽...";
            case "PROCESSING": return "對方正在思考...";
            case "AI_SPEAKING": return "對方正在說話...";
            case "ENDED": return "通話已結束";
        }
    };

    // ── AI response processing ──

    const processAIResponse = useCallback((aiResponseText: string): { cleanParts: string[]; stateValues: StateValue[] } => {
        const previousState = getLatestCharacterStateValues(session.contactId);

        const { parts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(aiResponseText, previousState);

        // 自定義狀態列渲染戳：不蓋的話 custom 模式下 [狀態列] 原文按 markdown 渲染，看著像掉格式
        const statusRegionMode = statusPanel && isCustomStatusRegionActive(getStatusRegionConfig(session.id))
            ? ("custom" as const)
            : undefined;

        // Filter out non-chat action types
        const chatParts = parts.filter(p =>
            !p.mediaType || !["voice_call", "video_call", "poke", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer", "accept_payment_request", "decline_payment_request"].includes(p.mediaType)
        );

        if (chatParts.length === 0 && (statusPanel || innerMonologue)) {
            const aiMsg = pushChatMessage({
                sessionId: session.id, role: "assistant", content: "",
                statusPanel,
                statusRegionMode,
                innerMonologue, stateValues: stateValues.length > 0 ? stateValues : undefined,
                freshStateValues,
            });
            messagesRef.current = [...messagesRef.current, aiMsg];
        } else {
            const newMsgs = chatParts.map((part, idx) =>
                pushChatMessage({
                    sessionId: session.id, role: "assistant", content: part.content,
                    mediaType: part.mediaType,
                    mediaData: part.mediaData,
                    statusPanel: idx === 0 && statusPanel ? statusPanel : undefined,
                    statusRegionMode: idx === 0 && statusPanel ? statusRegionMode : undefined,
                    innerMonologue: idx === 0 && innerMonologue ? innerMonologue : undefined,
                    stateValues: idx === 0 && stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues: idx === 0 ? freshStateValues : undefined,
                })
            );
            messagesRef.current = [...messagesRef.current, ...newMsgs];
        }

        const cleanParts = chatParts
            .filter(p => !p.mediaType && p.content.trim())
            .map(p => p.content);

        return { cleanParts, stateValues };
    }, [session.id, session.contactId]);

    // ── Full conversation turn ──────────────────────

    /** opening：他撥來、她接起來時他先說的那句，跟撥電話同一次回覆寫好的，不再打 API */
    const runConversationTurn = useCallback(async (userText?: string, opening?: string) => {
        if (userText) {
            const userMsg = pushChatMessage({ sessionId: session.id, role: "user", content: userText });
            messagesRef.current = [...messagesRef.current, userMsg];
            setSubtitles(prev => [...prev, { id: userMsg.id, role: "user", text: userText }]);
        }
        setCallState("PROCESSING");
        setInterimText("");

        try {
            const frame = opening ? null : captureCameraFrame();
            const aiResponseText = opening ?? flattenCompletionResult(await generateChatCompletion(session, messagesRef.current, {
                appTags: ["chat", "video"],
                attachedImages: frame ? [frame] : undefined,
            }));
            if (stateRef.current === "ENDED") return;

            const { cleanParts } = processAIResponse(aiResponseText);
            if (!opening) settleChatMemory(session.contactId);
            const displayText = cleanParts.join("\n");
            const speechText = stripBilingualForSpeech(displayText);

            if (!displayText) {
                if (!opening) setSubtitles(prev => [...prev, { id: `none-${Date.now()}`, role: "assistant", text: CALL_NO_SPEECH_NOTICE }]);
                setCallState("IDLE");
                return;
            }

            setSubtitles(prev => [...prev, { id: `ai-${Date.now()}`, role: "assistant", text: displayText }]);

            // 縮小為懸浮窗期間收到的回覆：只靜默記錄文字，不播放語音
            if (minimizedRef.current) {
                setCallState("IDLE");
                return;
            }

            setCallState("AI_SPEAKING");

            const voiceConfig = resolveVoiceConfig(session.contactId);
            if (voiceConfig && !isSpeakerMutedRef.current) {
                try {
                    // 語音世界書讓他標的停頓、嘆氣：字幕裡已經拿掉，唸的時候才放回去
                    const tone = toneFor(session.id, displayText);
                    const say = voiceDelivery(speechText, tone && stripBilingualForSpeech(tone), voiceConfig);
                    const audioBlob = await synthesizeSpeech(say.text, voiceConfig, { emotion: say.emotion, speed: say.speed });
                    if (stateRef.current === "ENDED") return;
                    // 合成的時候縮小了：字已經留著，不出聲
                    if (audioBlob && !isSpeakerMutedRef.current && !minimizedRef.current) {
                        const { promise, abort } = playCallAudio(audioBlob);
                        audioAbortRef.current = abort;
                        await promise;
                        audioAbortRef.current = null;
                    }
                } catch (e) { console.warn("[VideoCall] TTS failed:", e); }
            }

            if (stateRef.current !== "ENDED") setCallState("IDLE");
        } catch (error: any) {
            if (stateRef.current !== "ENDED") {
                setSubtitles(prev => [...prev, { id: `err-${Date.now()}`, role: "assistant", text: `⚠️ ${error?.message || "傳送失敗"}` }]);
                setCallState("IDLE");
            }
        }
    }, [session, processAIResponse, captureCameraFrame, playCallAudio]);

    // ── Auto-listen ────────────────────────────────

    const startListening = useCallback(() => {
        if (holdToTalk) return; // 按住說話模式不用 Web Speech 自動監聽
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        setInterimText(""); interimTextRef.current = "";

        const stt = createSTTSession({
            onInterim: (text) => {
                setInterimText(text); interimTextRef.current = text;
                if (stateRef.current === "IDLE") setCallState("USER_SPEAKING");
            },
            onFinal: (text) => {
                sttRef.current = null;
                if (text.trim()) runConversationTurn(text.trim());
                else { setInterimText(""); setCallState("IDLE"); }
            },
            onError: () => {
                sttRef.current = null; setInterimText("");
                showSttCompatibilityWarning();
                if (stateRef.current === "USER_SPEAKING" || stateRef.current === "IDLE") setCallState("IDLE");
            },
            onNoSpeech: () => {
                sttRef.current = null;
                showSttCompatibilityWarning();
                if (stateRef.current === "IDLE" || stateRef.current === "USER_SPEAKING") {
                    setTimeout(() => { if (stateRef.current === "IDLE" && canListenRef.current && !sttRef.current) startListening(); }, 300);
                }
            },
            onEnd: () => {
                sttRef.current = null;
                if (stateRef.current === "USER_SPEAKING" || stateRef.current === "IDLE") {
                    const fallback = interimTextRef.current;
                    if (fallback.trim()) runConversationTurn(fallback.trim());
                    else { setInterimText(""); setCallState("IDLE"); }
                }
            },
        }, "zh-TW");

        sttRef.current = stt;
        if (stt.isSupported) stt.start();
        else {
            sttRef.current = null;
            showSttCompatibilityWarning();
        }
    }, [androidTextInputOnly, holdToTalk, runConversationTurn, session.contactId, showSttCompatibilityWarning]);

    useEffect(() => {
        if (holdToTalk) return; // 按住說話模式無自動監聽
        if (inputMode === "text" && sttRef.current) {
            sttRef.current.abort();
            sttRef.current = null;
            setInterimText("");
        }
        if (!androidTextInputOnly && inputMode === "voice" && callState === "IDLE" && !isMuted && !minimized) {
            const timer = setTimeout(() => { if (stateRef.current === "IDLE" && !minimizedRef.current) startListening(); }, 500);
            return () => clearTimeout(timer);
        }
        if (isMuted && sttRef.current) {
            sttRef.current.abort(); sttRef.current = null;
            setInterimText("");
            if (stateRef.current === "USER_SPEAKING") setCallState("IDLE"); // 解除靜音才接得回來
        }
    }, [androidTextInputOnly, holdToTalk, callState, isMuted, inputMode, minimized, startListening]);

    const handleInputModeToggle = useCallback(() => {
        if (androidTextInputOnly) {
            if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
            setInterimText("");
            if (stateRef.current === "USER_SPEAKING") setCallState("IDLE");
            setInputMode("text");
            return;
        }
        if (inputMode === "voice") {
            if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
            setInterimText("");
            if (stateRef.current === "USER_SPEAKING") setCallState("IDLE");
            setInputMode("text");
        } else {
            setInputMode("voice");
        }
    }, [androidTextInputOnly, inputMode]);

    /** 接起來：他有寫第一句就由他先開口；沒寫照舊等她說 */
    const handleAnswer = useCallback(() => {
        const opening = answerCall(session.id);
        if (opening) void runConversationTurn(undefined, opening);
        else setCallState("IDLE");
    }, [session.id, runConversationTurn]);

    const handleTextSubmit = useCallback(() => {
        const text = typedText.trim();
        if (!text || callState !== "IDLE") return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        setTypedText("");
        runConversationTurn(text);
    }, [typedText, callState, runConversationTurn]);

    // 輸入框左側的"重回"鍵：不傳送新內容，直接讓對方基於當前上下文重新回覆一次
    const handleRegenerate = useCallback(() => {
        if (callState !== "IDLE") return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        runConversationTurn();
    }, [callState, runConversationTurn]);

    // 按住說話（非 iOS）：按下錄音，鬆開轉寫後走對話輪
    const holdInput = useHoldToTalk({
        characterId: session.contactId,
        canStart: () => stateRef.current === "IDLE",
        isActive: () => stateRef.current !== "ENDED",
        onRecordingStart: () => {
            setInterimText("");
            if (stateRef.current === "IDLE") setCallState("USER_SPEAKING");
        },
        onTranscribeStart: () => {
            if (stateRef.current === "USER_SPEAKING") setCallState("PROCESSING");
        },
        onTranscript: (text) => { if (stateRef.current !== "ENDED") void runConversationTurn(text); },
        onError: () => {
            if (stateRef.current === "USER_SPEAKING" || stateRef.current === "PROCESSING") {
                setCallState("IDLE");
            }
        },
    });

    // ── Hangup ──────────────────────────────────────

    const handleHangup = useCallback(() => {
        setCallState("ENDED");
        stateRef.current = "ENDED"; // 還在辨識、合成的馬上知道掛斷了
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
        stopCameraStream();
        if (window.speechSynthesis) window.speechSynthesis.cancel();

        const endMsg = pushChatMessage({
            sessionId: session.id, role: "user",
            content: `[我結束通話了視訊通話]`,
            mediaData: { callDuration: formatTime(callDuration) },
        });
        endMarkerWrittenRef.current = true;
        messagesRef.current = [...messagesRef.current, endMsg];
        setTimeout(() => onEnd(), 1500);
    }, [session.id, callDuration, onEnd, stopCameraStream]);

    // 通話音訊會話 + 解除安裝兜底：不經結束通話鍵退出時釋放識別與在途播放，
    // 防止識別自動重啟迴圈在後臺無限自我重啟、麥克風永不歸還（詳見 voice-call-screen）。
    useEffect(() => {
        setCallAudioSessionActive(true);
        return () => {
            const connecting = stateRef.current === "CONNECTING";
            stateRef.current = "ENDED";
            if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
            if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
            setCallAudioSessionActive(false);
            // 沒按掛斷就離開：補上結束記號，聊天裡才收得成一通（跟語音通話一樣）
            const last = messagesRef.current[messagesRef.current.length - 1];
            if (endMarkerWrittenRef.current || (last && isCallEndMarker(last.content))) return;
            endMarkerWrittenRef.current = true;
            const now = Date.now();
            const elapsed = callStartRef.current ? now - callStartRef.current - (pausedAtRef.current === null ? 0 : now - pausedAtRef.current) : 0;
            const seconds = Math.max(0, Math.floor(elapsed / 1000));
            const mediaData = { callDuration: `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`, callDropped: true };
            pushChatMessage({
                sessionId: session.id, role: "user",
                content: connecting ? "[我取消了視訊通話]" : "[我結束通話了視訊通話]",
                ...(connecting ? {} : { mediaData }),
            });
        };
    }, []);

    // ── Render ──────────────────────────────────────

    // 主畫面是自己的鏡頭或頭像時，天空看不到，字和按鈕照照片上的樣子
    const selfOnMain = pipSwapped && (cameraEnabled || !!userAvatarRef.current);

    // 使用者設了通話背景：放大的頭像縮成小圓，背景才看得到
    const face = session.videoBackground ? "call-initial-disc w-[150px] h-[150px] rounded-full object-cover" : "";

    if (minimized) {
        return (
            <button
                type="button"
                className="call-mini-window"
                data-call-art={bgImageResolved || character.avatar ? "own" : "sky"}
                style={{ backgroundImage: `url(${bgImageResolved || character.avatar || ""})` }}
                onClick={onRestore}
                aria-label={`返回與${character.name}的視訊通話`}
                title="點選返回通話"
            >
                <span className="call-mini-window-overlay" />
                <span className="call-mini-window-name">{character.name}</span>
            </button>
        );
    }

    return (
        <div
            ref={rootRef}
            className="absolute inset-0 z-[100] flex flex-col bg-black text-white overflow-hidden"
            data-call-art={photo ? "photo" : callSky && !selfOnMain ? "sky" : "own"}
            style={viewportBoxStyle}
        >
            {callSky && <CallSky />}
            <CallVolumeControl />

            {onMinimize && callState !== "ENDED" && (
                <button
                    type="button"
                    className="call-back-btn"
                    onClick={onMinimize}
                    aria-label="縮小通話"
                    title="縮小通話"
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M15 18l-6-6 6-6" />
                    </svg>
                </button>
            )}
            {/* Full-screen blurred background (character avatar) */}
            {bgImageResolved ? <CallPhoto url={bgImageResolved} /> : !callSky && <div
                className="videocall-bg-blur"
                style={{
                    backgroundImage: character.avatar
                        ? `url(${character.avatar})`
                        : "linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)",
                }}
            />}

            {/* Main center view (character avatar by default, swaps with self when clicked) */}
            <div className="call-initial-area absolute inset-0 flex items-center justify-center z-[1]">
                {pipSwapped ? (
                    cameraEnabled ? (
                        <video
                            autoPlay
                            playsInline
                            muted
                            ref={(el) => {
                                videoElRef.current = el;
                                if (el && cameraStreamRef.current && el.srcObject !== cameraStreamRef.current) {
                                    el.srcObject = cameraStreamRef.current;
                                    el.play().catch(() => {});
                                }
                            }}
                            className="w-full h-full object-cover"
                        />
                    ) : userAvatarRef.current ? (
                        <img src={userAvatarRef.current} alt={userNameRef.current} className={face || "w-full h-full object-cover"} />
                    ) : (
                        <div className="call-initial-disc w-[150px] h-[150px] rounded-full bg-[#333] flex items-center justify-center">
                            <span className="call-initial ts-60 text-[var(--c-icon)]">{userNameRef.current?.[0] || "?"}</span>
                        </div>
                    )
                ) : character.avatar ? (
                    <img
                        src={character.avatar}
                        alt={character.name}
                        className={`${face || "w-full h-full object-cover"}`}
                    />
                ) : (
                    <div className="call-initial-disc w-[150px] h-[150px] rounded-full bg-[#333] flex items-center justify-center">
                        <span className="call-initial ts-60 text-[var(--c-icon)]">{firstChar(character.name) || "?"}</span>
                    </div>
                )}
            </div>

            {/* PIP corner (self by default, character when swapped) — click to swap */}
            <button
                type="button"
                className="videocall-self-cam"
                onClick={() => setPipSwapped((v) => !v)}
                aria-label="切換大小畫面"
                title="點選切換大小畫面"
            >
                {pipSwapped ? (
                    character.avatar ? (
                        <img src={character.avatar} alt={character.name} className="w-full h-full object-cover" />
                    ) : (
                        <span className="ts-18 text-[var(--c-icon)]">{firstChar(character.name) || "?"}</span>
                    )
                ) : cameraEnabled ? (
                    <video
                        autoPlay
                        playsInline
                        muted
                        ref={(el) => { if (el && el !== videoElRef.current) { videoElRef.current = el; if (cameraStreamRef.current) { el.srcObject = cameraStreamRef.current; el.play().catch(() => {}); } } }}
                        className="w-full h-full object-cover"
                    />
                ) : userAvatarRef.current ? (
                    <img src={userAvatarRef.current} alt={userNameRef.current} className="w-full h-full object-cover" />
                ) : (
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                    </svg>
                )}
            </button>

            {/* Top info bar */}
            <div className="relative z-10 gcall-topbar gcall-topbar-video">
                <div className="gcall-topbar-title videocall-name">
                    {character.name}
                </div>
                <div
                    className="gcall-topbar-sub videocall-name"
                    {...(callState === "CONNECTING" || callState === "PROCESSING" ? { "data-anim": "" } : {})}
                >
                    {callState !== "CONNECTING" && callState !== "ENDED" ? `${formatTime(callDuration)} · ` : ""}
                    {stateLabel()}
                </div>
            </div>

            {/* Subtitle log — scrollable */}
            <div
                ref={subtitlesScrollRef}
                className="call-subtitles-log"
            >
                {!hasVoice && callState !== "CONNECTING" && callState !== "ENDED" && <div className="call-subtitle" data-role="assistant" role="note">{CALL_NO_VOICE_NOTE}</div>}
                {subtitles.map((sub) => (
                    <div
                        key={sub.id}
                        className="call-subtitle"
                        data-role={sub.role}
                    >
                        <BilingualTextBlock text={sub.text} mode="plain" className="call-subtitle-bilingual" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                    </div>
                ))}
                {interimText && callState === "USER_SPEAKING" && (
                    <div
                        className="call-subtitle"
                        data-interim=""
                    >
                        {interimText}
                    </div>
                )}
            </div>

            {cameraError && (
                <div className="videocall-toast" role="status" aria-live="polite">{cameraError}</div>
            )}

            {inputMode === "text" && callState !== "CONNECTING" && callState !== "ENDED" && (
                <form
                    className={`call-text-input-panel videocall-text-input-panel call-text-input-row${androidTextInputOnly ? " videocall-text-input-panel-android" : ""}`}
                    onSubmit={(e) => {
                        e.preventDefault();
                        handleTextSubmit();
                    }}
                >
                    <button
                        type="button"
                        onClick={handleRegenerate}
                        className="call-regenerate-btn"
                        disabled={callState !== "IDLE"}
                        aria-label="讓對方重新回覆"
                        title="讓對方重新回覆"
                    >
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M23 4v6h-6" />
                            <path d="M1 20v-6h6" />
                            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                        </svg>
                    </button>
                    <div className="call-text-input-shell">
                        <input
                            value={typedText}
                            onChange={e => setTypedText(e.target.value)}
                            className="call-text-input"
                            placeholder={callState === "IDLE" ? "輸入你想說的話..." : "稍等對方說完..."}
                            disabled={callState !== "IDLE"}
                        />
                        <button
                            type="submit"
                            className="call-text-send-btn"
                            disabled={!typedText.trim() || callState !== "IDLE"}
                            aria-label="傳送"
                        >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 19V5" />
                                <path d="M5 12l7-7 7 7" />
                            </svg>
                        </button>
                    </div>
                </form>
            )}

            {/* 按住說話提示/錯誤行 */}
            {holdToTalk && inputMode === "voice" && callState !== "CONNECTING" && callState !== "ENDED" && (
                <div className="call-hint text-center ts-12 opacity-80 px-5 relative z-[1]">
                    {holdInput.recState === "recording" ? "鬆開傳送"
                        : holdInput.recState === "transcribing" ? "辨識中…"
                        : holdInput.error || "按住麥克風說話"}
                </div>
            )}

            {/* Bottom controls */}
            <div className={callState !== "ENDED" && callState !== "CONNECTING" && !androidTextInputOnly ? "videocall-controls-gradient videocall-controls-grid" : "videocall-controls-gradient"}>
                {callState !== "ENDED" && callState !== "CONNECTING" ? androidTextInputOnly ? (
                    /* 安卓純文字模式：去掉的只有依賴語音識別的按鈕（麥克風靜音、語音/文字切換）；
                       攝像頭開關、切換前後攝像頭、揚聲器靜音在安卓完全可用，保留。 */
                    <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 26, width: "100%" }}>
                        <button
                            onClick={handleCameraToggle}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            {...(cameraEnabled ? { "data-checked": "" } : {})}
                            aria-label={cameraEnabled ? "關閉鏡頭" : "開啟鏡頭"}
                            title={cameraEnabled ? "鏡頭開啟" : "鏡頭關閉"}
                        >
                            {cameraEnabled ? (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M23 7l-7 5 7 5V7z" />
                                    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                </svg>
                            ) : (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="1" y1="1" x2="23" y2="23" />
                                    <path d="M16 16V8a2 2 0 0 0-2-2h-8" />
                                    <path d="M2 7v10a2 2 0 0 0 2 2h11" />
                                    <path d="M23 7l-7 5 7 5V7z" />
                                </svg>
                            )}
                        </button>
                        <button
                            onClick={handleHangup}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-danger"
                            aria-label="結束通話"
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                                <line x1="23" y1="1" x2="1" y2="23" />
                            </svg>
                        </button>
                        <button
                            onClick={handleSwitchFacing}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            disabled={!cameraEnabled}
                            aria-label="切換前後鏡頭"
                            title={cameraEnabled ? "切換前後鏡頭" : "需先開啟鏡頭"}
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M23 4v6h-6" />
                                <path d="M1 20v-6h6" />
                                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                            </svg>
                        </button>
                    </div>
                ) : (
                    <>
                        {/* Row 1: mic mute (按住說話模式下改為 Aa 切換) / mic interrupt / camera toggle */}
                        {holdToTalk ? (
                            <button
                                onClick={handleInputModeToggle}
                                className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                                aria-label={inputMode === "voice" ? "切換到文字輸入" : "切換到語音輸入"}
                            >
                                {inputMode === "voice" ? (
                                    <span className="ui-call-input-text-icon">Aa</span>
                                ) : (
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                        <line x1="12" y1="19" x2="12" y2="22" />
                                    </svg>
                                )}
                            </button>
                        ) : (
                            <button
                                onClick={() => setIsMuted(!isMuted)}
                                className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                                {...(isMuted ? { "data-checked": "" } : {})}
                                aria-label={isMuted ? "取消靜音麥克風" : "靜音麥克風"}
                                title={isMuted ? "麥克風已靜音" : "麥克風開啟"}
                            >
                                {isMuted ? (
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <line x1="1" y1="1" x2="23" y2="23" />
                                        <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                                        <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2c0 .76-.13 1.48-.35 2.15" />
                                        <line x1="12" y1="19" x2="12" y2="23" /><line x1="8" y1="23" x2="16" y2="23" />
                                    </svg>
                                ) : (
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                        <line x1="12" y1="19" x2="12" y2="22" />
                                    </svg>
                                )}
                            </button>
                        )}

                        <button
                            className="ui-call-mic"
                            {...(holdToTalk && inputMode === "voice" ? { style: { touchAction: "none" as const } } : {})}
                            data-state={
                                inputMode === "text" ? "text"
                                    : holdToTalk
                                        ? (holdInput.recState === "recording" ? "speaking" : callState === "IDLE" ? "idle" : "busy")
                                    : callState === "USER_SPEAKING" ? "speaking"
                                    : callState === "IDLE" ? (isMuted ? "idle-muted" : "idle")
                                    : "busy"
                            }
                            aria-label={
                                holdToTalk
                                    ? (inputMode === "text" ? "切換到語音輸入" : "按住說話")
                                    : androidTextInputOnly ? "文字輸入" : inputMode === "voice" ? "切換到文字輸入" : "切換到語音輸入"
                            }
                            title={
                                holdToTalk
                                    ? (inputMode === "text" ? "切換到語音輸入" : "按住說話")
                                    : androidTextInputOnly ? "安卓瀏覽器使用文字輸入" : inputMode === "voice" ? "切換到文字輸入" : "切換到語音輸入"
                            }
                            {...(holdToTalk && inputMode === "voice"
                                ? holdInput.pressHandlers
                                : { onClick: handleInputModeToggle })}
                        >
                            {inputMode === "text" ? (
                                <span className="ui-call-input-text-icon">Aa</span>
                            ) : (
                                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                    <line x1="12" y1="19" x2="12" y2="22" />
                                </svg>
                            )}
                        </button>

                        <button
                            onClick={handleCameraToggle}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            {...(cameraEnabled ? { "data-checked": "" } : {})}
                            aria-label={cameraEnabled ? "關閉鏡頭" : "開啟鏡頭"}
                            title={cameraEnabled ? "鏡頭開啟" : "鏡頭關閉"}
                        >
                            {cameraEnabled ? (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M23 7l-7 5 7 5V7z" />
                                    <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                </svg>
                            ) : (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="1" y1="1" x2="23" y2="23" />
                                    <path d="M16 16V8a2 2 0 0 0-2-2h-8" />
                                    <path d="M2 7v10a2 2 0 0 0 2 2h11" />
                                    <path d="M23 7l-7 5 7 5V7z" />
                                </svg>
                            )}
                        </button>

                        {/* Row 2: speaker mute / hangup / switch cam */}
                        <button
                            onClick={() => setIsSpeakerMuted((v) => !v)}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            {...(isSpeakerMuted ? { "data-checked": "" } : {})}
                            aria-label={isSpeakerMuted ? "取消揚聲器靜音" : "靜音揚聲器"}
                            title={isSpeakerMuted ? "揚聲器已靜音" : "揚聲器開啟"}
                        >
                            {isSpeakerMuted ? (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                    <line x1="23" y1="9" x2="17" y2="15" />
                                    <line x1="17" y1="9" x2="23" y2="15" />
                                </svg>
                            ) : (
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                                </svg>
                            )}
                        </button>

                        <button
                            onClick={handleHangup}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-danger"
                            aria-label="結束通話"
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                                <line x1="23" y1="1" x2="1" y2="23" />
                            </svg>
                        </button>

                        <button
                            onClick={handleSwitchFacing}
                            className="ui-call-btn ui-call-btn-sm ui-call-btn-muted"
                            disabled={!cameraEnabled}
                            aria-label="切換前後鏡頭"
                            title={cameraEnabled ? "切換前後鏡頭" : "需先開啟鏡頭"}
                        >
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M23 4v6h-6" />
                                <path d="M1 20v-6h6" />
                                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                            </svg>
                        </button>
                    </>
                ) : callState === "CONNECTING" && initiator === "character" ? (
                    /* Incoming call: accept + decline */
                    <>
                        <button
                            onClick={() => {
                                endMarkerWrittenRef.current = true;
                                answerCall(session.id); // 沒接：他準備好的那句丟掉
                                pushChatMessage({ sessionId: session.id, role: "user", content: `[我拒絕了視訊通話]` });
                                onEnd();
                            }}
                            className="ui-call-btn ui-call-btn-danger"
                        >
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                                <line x1="23" y1="1" x2="1" y2="23" />
                            </svg>
                        </button>
                        <button
                            onClick={handleAnswer}
                            className="ui-call-btn ui-call-btn-success"
                        >
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                            </svg>
                        </button>
                    </>
                ) : callState === "CONNECTING" ? (
                    /* User-initiated: show cancel only */
                    <button
                        onClick={() => {
                            endMarkerWrittenRef.current = true;
                            pushChatMessage({ sessionId: session.id, role: "user", content: `[我取消了視訊通話]` });
                            onEnd();
                        }}
                        className="ui-call-btn ui-call-btn-danger"
                    >
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                            <line x1="23" y1="1" x2="1" y2="23" />
                        </svg>
                    </button>
                ) : (
                    <div className="call-ended ts-14 opacity-70">通話已結束</div>
                )}
            </div>

            {!androidTextInputOnly && showSttWarning && (
                <CallSttWarningDialog
                    title="語音辨識提示"
                    message="沒有聽到可以辨識的語音。可能是目前的瀏覽器不支援語音辨識、麥克風權限沒有開啟，或麥克風沒有聲音。可以點中間的麥克風按鈕，改用文字輸入繼續通話。"
                    onClose={() => setShowSttWarning(false)}
                    onNeverShow={handleNeverShowSttWarning}
                />
            )}

        </div>
    );
}
