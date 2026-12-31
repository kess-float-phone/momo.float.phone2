"use client";

import { firstChar } from "@/lib/first-char";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { ChatSession, ChatMessage, loadChatMessages, pushChatMessage, getLatestCharacterStateValues, resolveChatUserAvatar } from "@/lib/chat-storage";
import { getStatusRegionConfig, isCustomStatusRegionActive } from "@/lib/chat-status-region";
import { answerCall } from "@/lib/char-calls";
import { generateGroupChatCompletion } from "@/lib/group-chat-engine";
import { parseAIResponse } from "@/lib/rich-message-parser";
import { CALL_NO_SPEECH_NOTICE } from "@/lib/hidden-blocks";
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
import { useCallKeyboardOffsetStyle } from "./use-call-keyboard-offset";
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
    senderName?: string;
    senderCharacterId?: string;
};

function stripBilingualForSpeech(text: string): string {
    return text
        .split("\n")
        .map(line => splitBilingualText(line)?.original || line)
        .join("\n");
}

type GroupCallScreenProps = {
    type: "voice" | "video";
    session: ChatSession;
    characters: Character[];
    onEnd: (declined?: boolean) => void;
    initiator?: "user" | "character";
    initiatorName?: string; // 發起通話的角色名（initiator="character" 時使用）
};

// ── Component ───────────────────────────────────────

export function GroupCallScreen({ type, session, characters, onEnd, initiator = "user", initiatorName }: GroupCallScreenProps) {
    // 同 voice-call-screen：iOS 保留 Web Speech 擴音 + Web Audio 播放；
    // 其餘裝置改按住說話 + 雲端轉寫，播放走媒體元素。沒配識別時回落舊行為。
    const iosDeviceRef = useRef(isIOSDevice());
    const iosDevice = iosDeviceRef.current;
    const holdToTalkRef = useRef(
        !iosDeviceRef.current && isCallRecordingSupported() && resolveCloudSttConfig() !== null,
    );
    const holdToTalk = holdToTalkRef.current;
    const androidTextInputOnlyRef = useRef(isAndroidBrowser() && !holdToTalkRef.current);
    const androidTextInputOnly = androidTextInputOnlyRef.current;
    const playCallAudio = iosDevice ? playAudioBlob : playAudioBlobViaMediaElement;
    const keyboardOffsetStyle = useCallKeyboardOffsetStyle();
    const [callState, setCallState] = useState<CallState>("CONNECTING");
    const hasConnectedRef = useRef(false);
    const [callDuration, setCallDuration] = useState(0);
    const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([]);
    const [interimText, setInterimText] = useState("");
    const [isMuted, setIsMuted] = useState(false);
    const [inputMode, setInputMode] = useState<"voice" | "text">(() => androidTextInputOnly ? "text" : "voice");
    const [typedText, setTypedText] = useState("");
    // Track who is currently speaking (for video mode highlight)
    const [speakingCharId, setSpeakingCharId] = useState<string | null>(null);

    const sttRef = useRef<STTSession | null>(null);
    const audioAbortRef = useRef<(() => void) | null>(null);
    // 稍後才跑的（重新聆聽）要看當下的開關，不能看當時記住的
    const micOffRef = useRef(false);
    micOffRef.current = isMuted || inputMode !== "voice";
    /** 這通電話的結束紀錄寫過了 */
    const endedRef = useRef(false);
    const timerRef = useRef<NodeJS.Timeout | null>(null);
    const callStartRef = useRef<number>(0);
    const stateRef = useRef<string>("CONNECTING");
    const interimTextRef = useRef<string>("");
    const subtitleScrollRef = useRef<HTMLDivElement>(null);
    // 天空和淡玻璃（styles/chat-call-art.css）；自己設了通話背景就用那張圖
    const rootRef = useRef<HTMLDivElement>(null);
    useCallSides(rootRef);
    const messagesRef = useRef<ChatMessage[]>([]);
    const userNameRef = useRef<string>("你");
    const userAvatarRef = useRef<string | null>(null);

    const isVideo = type === "video";
    const callTypeLabel = isVideo ? "視訊通話" : "語音通話";

    // Pause WeChat keep-alive while the call holds the mic/audio; restore on exit.
    useEffect(() => {
        suspendKeepAliveForCall();
        return () => { resumeKeepAliveAfterCall(); };
    }, []);

    // ── Resolve per-participant video backgrounds from IndexedDB ──
    const [resolvedBgs, setResolvedBgs] = useState<Record<string, string>>({});
    useEffect(() => {
        const bgMap = session.groupVideoBackgrounds;
        if (!bgMap || Object.keys(bgMap).length === 0) { setResolvedBgs({}); return; }
        let cancelled = false;
        (async () => {
            const { getChatImageFromIndexedDB } = await import("@/lib/chat-asset-storage");
            const result: Record<string, string> = {};
            await Promise.all(Object.entries(bgMap).map(async ([key, val]) => {
                if (!val) return;
                if (val.startsWith("data:") || val.startsWith("http")) { result[key] = val; return; }
                const url = await getChatImageFromIndexedDB(val);
                if (url) result[key] = url;
            }));
            if (!cancelled) setResolvedBgs(result);
        })();
        return () => { cancelled = true; };
    }, [session.groupVideoBackgrounds]);

    // ── Resolve single voice background ──
    const [voiceBgResolved, setVoiceBgResolved] = useState<string | null>(null);
    usePhotoTone(rootRef, isVideo ? null : voiceBgResolved, CALL_PHOTO);
    useEffect(() => {
        if (!session.voiceBackground) { setVoiceBgResolved(null); return; }
        if (session.voiceBackground.startsWith("data:") || session.voiceBackground.startsWith("http")) {
            setVoiceBgResolved(session.voiceBackground); return;
        }
        import("@/lib/chat-asset-storage").then(({ getChatImageFromIndexedDB }) => {
            getChatImageFromIndexedDB(session.voiceBackground!).then(url => { if (url) setVoiceBgResolved(url); });
        });
    }, [session.voiceBackground]);

    // Keep refs in sync
    useEffect(() => { stateRef.current = callState; }, [callState]);

    // 來電等待接聽：迴圈振動（開關在聊天主頁，iOS 網頁不支援自動無效果）
    // + 來電/致電鈴聲與結束通話音（角色專屬提示音優先，其餘在"全域聊天資訊 → 提示音"）
    useCallScreenSounds({ initiator, callState, session });
    useEffect(() => {
        if (initiator !== "character" || callState !== "CONNECTING") return;
        const stop = startIncomingCallVibration();
        return stop;
    }, [initiator, callState]);
    useEffect(() => { interimTextRef.current = interimText; }, [interimText]);

    // Scroll subtitles to bottom
    useEffect(() => {
        if (subtitleScrollRef.current) {
            subtitleScrollRef.current.scrollTop = subtitleScrollRef.current.scrollHeight;
        }
    }, [subtitles, interimText]);

    // ── Call timer ───────────────────────────────────
    useEffect(() => {
        if (callState === "CONNECTING" || callState === "ENDED") return;
        if (!callStartRef.current) callStartRef.current = Date.now();
        timerRef.current = setInterval(() => {
            setCallDuration(Math.floor((Date.now() - callStartRef.current) / 1000));
        }, 1000);
        return () => { if (timerRef.current) clearInterval(timerRef.current); };
    }, [callState]);

    // ── Init ─────────────────────────────────────────
    useEffect(() => {
        cancelFollowUp(session.id);
        const ui = resolveUserIdentity(undefined, "group_chat");
        userNameRef.current = ui?.name || "你";
        userAvatarRef.current = resolveChatUserAvatar(session, ui?.avatarUrl) || null;
        messagesRef.current = loadChatMessages(session.id);

        const lastMsg = messagesRef.current[messagesRef.current.length - 1];
        const initRole = initiator === "character" ? "assistant" : "user";
        const callMsg = `[我向群聊發起了${callTypeLabel}]`;
        if (lastMsg?.content !== callMsg) {
            const initCharId = initiator === "character" ? characters.find(c => c.name === initiatorName)?.id : undefined;
            const sysMsg = pushChatMessage({
                sessionId: session.id, role: initRole, content: callMsg,
                ...(initCharId ? { senderCharacterId: initCharId, senderName: initiatorName } : {}),
            });
            messagesRef.current = [...messagesRef.current, sysMsg];
        }

        let connectTimer: NodeJS.Timeout | undefined;
        if (initiator !== "character") {
            connectTimer = setTimeout(() => setCallState("IDLE"), 3000);
        }
        return () => {
            if (connectTimer) clearTimeout(connectTimer);
            if (timerRef.current) clearInterval(timerRef.current);
            answerCall(session.id); // 還沒接就離開：那位準備好的那句丟掉
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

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

    /** 只要有一位設了語音就會有聲音；一位都沒有才提醒 */
    const hasVoice = useMemo(() => characters.some(char => Boolean(resolveVoiceConfig(char.id))), [characters]);
    const stateLabel = (): string => {
        switch (callState) {
            case "CONNECTING": return initiator === "character" ? "來電..." : "正在呼叫...";
            case "IDLE": return isMuted && !holdToTalk ? "已靜音" : (holdToTalk && inputMode === "voice" ? "按住麥克風說話" : callIdleLabel({ spoken: subtitles.length > 0, typing: inputMode === "text", normal: "通話中" }));
            case "USER_SPEAKING": return holdToTalk ? "鬆開傳送" : "正在聆聽...";
            case "PROCESSING": return holdToTalk && holdInput.recState === "transcribing" ? "辨識中..." : "對方正在思考...";
            case "AI_SPEAKING": return "對方正在說話...";
            case "ENDED": return "通話已結束";
        }
    };

    // ── Conversation turn ────────────────────────────
    /** opening：成員撥來、她接起來時那位先說的那句，跟撥電話同一次回覆寫好的，不再打 API */
    const runConversationTurn = useCallback(async (userText?: string, opening?: { characterId: string; characterName: string; responseText: string }) => {
        if (stateRef.current === "ENDED") return; // 掛斷後才轉寫好的，不送
        if (userText) {
            const userMsg = pushChatMessage({
                sessionId: session.id, role: "user", content: userText,
            });
            messagesRef.current = [...messagesRef.current, userMsg];
            setSubtitles(prev => [...prev, { id: userMsg.id, role: "user", text: userText }]);
        }

        setCallState("PROCESSING");
        setInterimText("");

        try {
            const results = opening ? [opening] : await generateGroupChatCompletion(session, messagesRef.current, undefined, {
                appTags: ["group_chat", isVideo ? "video" : "voice"],
                disableTools: true,
            });
            if (stateRef.current === "ENDED") return;

            let spoke = false;
            for (const r of results) {
                if (stateRef.current === "ENDED") return;

                const { parts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(
                    r.responseText,
                    getLatestCharacterStateValues(r.characterId),
                );
                const textParts = parts.filter(p => !p.mediaType && p.content.trim());
                const displayText = textParts.map(p => p.content).join("\n");
                const speechText = stripBilingualForSpeech(displayText);

                if (!displayText && !(statusPanel || innerMonologue)) continue;

                const aiMsg = pushChatMessage({
                    sessionId: session.id, role: "assistant",
                    content: displayText,
                    statusPanel: statusPanel || undefined,
                    // 自定義狀態列渲染戳：不蓋的話 custom 模式下 [狀態列] 原文按 markdown 渲染
                    statusRegionMode: statusPanel && isCustomStatusRegionActive(getStatusRegionConfig(session.id, false))
                        ? ("custom" as const)
                        : undefined,
                    innerMonologue: innerMonologue || undefined,
                    stateValues: stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues,
                    senderCharacterId: r.characterId,
                    senderName: r.characterName,
                });
                messagesRef.current = [...messagesRef.current, aiMsg];
                if (!displayText) continue; // 只有心裡的想法：不出空白字幕
                spoke = true;

                setSubtitles(prev => [...prev, {
                    id: aiMsg.id, role: "assistant",
                    text: displayText,
                    senderName: r.characterName,
                    senderCharacterId: r.characterId,
                }]);

                // TTS with this character's own voice config
                setCallState("AI_SPEAKING");
                setSpeakingCharId(r.characterId);
                const voiceConfig = resolveVoiceConfig(r.characterId);
                if (voiceConfig && speechText.trim()) {
                    try {
                        // 語音世界書讓他標的停頓、嘆氣：字幕裡已經拿掉，唸的時候才放回去
                        const tone = toneFor(session.id, displayText);
                        const say = voiceDelivery(speechText, tone && stripBilingualForSpeech(tone), voiceConfig);
                        const audioBlob = await synthesizeSpeech(say.text, voiceConfig, { emotion: say.emotion, speed: say.speed });
                        if (stateRef.current === "ENDED") return;
                        if (audioBlob) {
                            const { promise, abort } = playCallAudio(audioBlob);
                            audioAbortRef.current = abort;
                            await promise;
                            audioAbortRef.current = null;
                        }
                    } catch (e) {
                        console.warn("[GroupCall] TTS failed:", e);
                    }
                }
                setSpeakingCharId(null);
            }

            if (stateRef.current !== "ENDED") {
                if (!spoke && !opening) setSubtitles(prev => [...prev, { id: `none-${Date.now()}`, role: "assistant", text: CALL_NO_SPEECH_NOTICE }]);
                setCallState("IDLE");
            }
        } catch (error: any) {
            console.error("[GroupCall] Error:", error);
            if (stateRef.current !== "ENDED") {
                setSubtitles(prev => [...prev, {
                    id: `err-${Date.now()}`, role: "assistant",
                    text: `⚠️ ${error?.message || "傳送失敗"}`,
                }]);
                setCallState("IDLE");
            }
        }
    }, [isVideo, session, playCallAudio]);

    // ── Auto-listen ──────────────────────────────────
    const startListening = useCallback(() => {
        if (holdToTalk) return; // 按住說話模式不用 Web Speech 自動監聽
        if (androidTextInputOnly) {
            setInputMode("text");
            return;
        }
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        setInterimText("");
        interimTextRef.current = "";

        const stt = createSTTSession({
            onInterim: (text) => {
                setInterimText(text);
                interimTextRef.current = text;
                if (stateRef.current === "IDLE") setCallState("USER_SPEAKING");
            },
            onFinal: (text) => {
                sttRef.current = null;
                if (text.trim()) runConversationTurn(text.trim());
                else { setInterimText(""); setCallState("IDLE"); }
            },
            onError: (error) => {
                console.warn("[GroupCall] STT error:", error);
                sttRef.current = null;
                setInterimText("");
                if (stateRef.current === "USER_SPEAKING" || stateRef.current === "IDLE") setCallState("IDLE");
            },
            onNoSpeech: () => {
                sttRef.current = null;
                if (stateRef.current === "IDLE" || stateRef.current === "USER_SPEAKING") {
                    setTimeout(() => { if (stateRef.current === "IDLE" && !micOffRef.current) startListening(); }, 300);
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
    }, [androidTextInputOnly, holdToTalk, runConversationTurn, characters]);

    useEffect(() => {
        if (holdToTalk) return; // 按住說話模式無自動監聽
        if (inputMode === "text" && sttRef.current) {
            sttRef.current.abort();
            sttRef.current = null;
            setInterimText("");
        }
        if (!androidTextInputOnly && inputMode === "voice" && callState === "IDLE" && !isMuted) {
            const timer = setTimeout(() => {
                if (stateRef.current === "IDLE") startListening();
            }, 500);
            return () => clearTimeout(timer);
        }
        if (isMuted && sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
    }, [androidTextInputOnly, holdToTalk, callState, isMuted, inputMode, startListening]);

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

    /** 接起來：撥來的那位有寫第一句就由他先開口；沒寫、認不出是誰，照舊等她說 */
    const handleAnswer = () => {
        const responseText = answerCall(session.id), caller = characters.find(item => item.name === initiatorName);
        if (responseText && caller) void runConversationTurn(undefined, { characterId: caller.id, characterName: caller.name, responseText });
        else setCallState("IDLE");
    };

    const handleTextSubmit = useCallback(() => {
        const text = typedText.trim();
        if (!text || callState !== "IDLE") return;
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        setTypedText("");
        runConversationTurn(text);
    }, [typedText, callState, runConversationTurn]);

    // 按住說話（非 iOS）：按下錄音，鬆開轉寫後走對話輪。群聊無單角色繫結，
    // 識別配置取第一個可用的 OpenAI 相容語音配置。
    const holdInput = useHoldToTalk({
        canStart: () => stateRef.current === "IDLE",
        onRecordingStart: () => {
            setInterimText("");
            if (stateRef.current === "IDLE") setCallState("USER_SPEAKING");
        },
        onTranscribeStart: () => {
            if (stateRef.current === "USER_SPEAKING") setCallState("PROCESSING");
        },
        onTranscript: (text) => { void runConversationTurn(text); },
        onError: (message) => {
            if (stateRef.current === "ENDED") return;
            setSubtitles(prev => [...prev, { id: `stt-err-${Date.now()}`, role: "assistant", text: `⚠️ ${message}` }]);
            if (stateRef.current === "USER_SPEAKING" || stateRef.current === "PROCESSING") {
                setCallState("IDLE");
            }
        },
    });

    // ── Hangup ──────────────────────────────────────
    /** 結束紀錄一通只寫一次 */
    const noteEnd = (seconds: number, dropped = false) => {
        if (endedRef.current) return;
        endedRef.current = true;
        pushChatMessage({
            sessionId: session.id, role: "user",
            content: `[我結束通話了群${callTypeLabel}](時長 ${formatTime(seconds)})`,
            ...(dropped ? { mediaData: { callDropped: true } } : {}),
        });
    };

    const handleHangup = useCallback(() => {
        if (endedRef.current) return;
        stateRef.current = "ENDED";
        setCallState("ENDED");
        if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
        if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
        if (window.speechSynthesis) window.speechSynthesis.cancel();

        noteEnd(callDuration);

        setTimeout(() => onEnd(), 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.id, callDuration, onEnd, callTypeLabel]);

    // 通話音訊會話 + 解除安裝兜底：不經結束通話鍵退出時釋放識別與在途播放，
    // 防止識別自動重啟迴圈在後臺無限自我重啟、麥克風永不歸還（詳見 voice-call-screen）。
    useEffect(() => {
        setCallAudioSessionActive(true);
        return () => {
            stateRef.current = "ENDED";
            if (sttRef.current) { sttRef.current.abort(); sttRef.current = null; }
            if (audioAbortRef.current) { audioAbortRef.current(); audioAbortRef.current = null; }
            setCallAudioSessionActive(false);
            // 接通後沒按掛斷就離開（返回、切走）：補上結束紀錄
            if (hasConnectedRef.current) noteEnd(callStartRef.current ? Math.floor((Date.now() - callStartRef.current) / 1000) : 0, true);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Control buttons (shared between voice and video) ──
    const renderTextInputPanel = (floating = false) => {
        if (inputMode !== "text" || callState === "CONNECTING" || callState === "ENDED") return null;
        return (
            <form
                className={`call-text-input-panel ${floating ? "videocall-text-input-panel gcall-video-text-input-panel" : "voicecall-text-input-panel gcall-text-input-panel"}`}
                onSubmit={(e) => {
                    e.preventDefault();
                    handleTextSubmit();
                }}
            >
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
        );
    };

    const renderControls = () => {
        if (callState !== "ENDED" && callState !== "CONNECTING") {
            if (holdToTalk) {
                return (
                    <>
                        {/* 輸入方式切換（按住說話模式不需要持續開麥，靜音位改放 Aa 切換） */}
                        <button
                            onClick={handleInputModeToggle}
                            className={`ui-call-btn ${isVideo ? "ui-call-btn-sm" : ""} ui-call-btn-muted`}
                            aria-label={inputMode === "voice" ? "切換到文字輸入" : "切換到語音輸入"}
                        >
                            {inputMode === "voice" ? (
                                <span className="ui-call-input-text-icon">Aa</span>
                            ) : (
                                <svg width={isVideo ? 22 : 24} height={isVideo ? 22 : 24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                    <line x1="12" y1="19" x2="12" y2="22" />
                                </svg>
                            )}
                        </button>

                        {/* 按住說話主按鈕（文字模式下點按切回語音） */}
                        <button
                            className={`ui-call-mic ${isVideo ? "" : "ui-call-mic-lg"}`}
                            style={{ touchAction: "none" }}
                            data-state={
                                inputMode === "text" ? "text"
                                    : holdInput.recState === "recording" ? "speaking"
                                    : callState === "IDLE" ? "idle"
                                    : "busy"
                            }
                            aria-label={inputMode === "text" ? "切換到語音輸入" : "按住說話"}
                            title={inputMode === "text" ? "切換到語音輸入" : "按住說話"}
                            {...(inputMode === "voice" ? holdInput.pressHandlers : { onClick: handleInputModeToggle })}
                        >
                            {inputMode === "text" ? (
                                <span className="ui-call-input-text-icon">Aa</span>
                            ) : (
                                <svg width={isVideo ? 28 : 32} height={isVideo ? 28 : 32} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                    <line x1="12" y1="19" x2="12" y2="22" />
                                </svg>
                            )}
                        </button>

                        <button onClick={handleHangup} className={`ui-call-btn ${isVideo ? "ui-call-btn-sm" : ""} ui-call-btn-danger`} aria-label="結束通話">
                            <svg width={isVideo ? 22 : 24} height={isVideo ? 22 : 24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                                <line x1="23" y1="1" x2="1" y2="23" />
                            </svg>
                        </button>
                    </>
                );
            }
            if (androidTextInputOnly) {
                return (
                    <button onClick={handleHangup} className={`ui-call-btn ${isVideo ? "ui-call-btn-sm" : ""} ui-call-btn-danger`} aria-label="結束通話">
                        <svg width={isVideo ? 22 : 24} height={isVideo ? 22 : 24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                            <line x1="23" y1="1" x2="1" y2="23" />
                        </svg>
                    </button>
                );
            }

            return (
                <>
                    <button
                        onClick={() => setIsMuted(!isMuted)}
                        className={`ui-call-btn ${isVideo ? "ui-call-btn-sm" : ""} ui-call-btn-muted`}
                        {...(isMuted ? { "data-checked": "" } : {})}
                    >
                        {isMuted ? (
                            <svg width={isVideo ? 22 : 24} height={isVideo ? 22 : 24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="1" y1="1" x2="23" y2="23" />
                                <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                                <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2c0 .76-.13 1.48-.35 2.15" />
                                <line x1="12" y1="19" x2="12" y2="23" /><line x1="8" y1="23" x2="16" y2="23" />
                            </svg>
                        ) : (
                            <svg width={isVideo ? 22 : 24} height={isVideo ? 22 : 24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                <line x1="12" y1="19" x2="12" y2="22" />
                            </svg>
                        )}
                    </button>

                    <button
                        onClick={handleInputModeToggle}
                        className={`ui-call-mic ${isVideo ? "" : "ui-call-mic-lg"}`}
                        data-state={
                            inputMode === "text" ? "text"
                                : callState === "USER_SPEAKING" ? "speaking"
                                : callState === "IDLE" ? (isMuted ? "idle-muted" : "idle")
                                : "busy"
                        }
                        aria-label={androidTextInputOnly ? "文字輸入" : inputMode === "voice" ? "切換到文字輸入" : "切換到語音輸入"}
                        title={androidTextInputOnly ? "安卓瀏覽器使用文字輸入" : inputMode === "voice" ? "切換到文字輸入" : "切換到語音輸入"}
                    >
                        {inputMode === "text" ? (
                            <span className="ui-call-input-text-icon">Aa</span>
                        ) : (
                            <svg width={isVideo ? 28 : 32} height={isVideo ? 28 : 32} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                                <line x1="12" y1="19" x2="12" y2="22" />
                            </svg>
                        )}
                    </button>

                    <button onClick={handleHangup} className={`ui-call-btn ${isVideo ? "ui-call-btn-sm" : ""} ui-call-btn-danger`}>
                        <svg width={isVideo ? 22 : 24} height={isVideo ? 22 : 24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                            <line x1="23" y1="1" x2="1" y2="23" />
                        </svg>
                    </button>
                </>
            );
        }
        if (callState === "CONNECTING" && initiator === "character") {
            return (
                <>
                    <button
                        onClick={() => {
                            answerCall(session.id); // 沒接：那位準備好的那句丟掉
                            pushChatMessage({
                                sessionId: session.id, role: "user",
                                content: `[我拒絕了群${callTypeLabel}]`,
                            });
                            onEnd(true);
                        }}
                        className="ui-call-btn ui-call-btn-danger"
                    >
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                            <line x1="23" y1="1" x2="1" y2="23" />
                        </svg>
                    </button>
                    <button onClick={handleAnswer} className="ui-call-btn ui-call-btn-success">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                        </svg>
                    </button>
                </>
            );
        }
        if (callState === "CONNECTING") {
            return (
                <button
                    onClick={() => {
                        pushChatMessage({
                            sessionId: session.id, role: "user",
                            content: `[我取消了群${callTypeLabel}]`,
                        });
                        onEnd();
                    }}
                    className="ui-call-btn ui-call-btn-danger"
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
                        <line x1="23" y1="1" x2="1" y2="23" />
                    </svg>
                </button>
            );
        }
        return <div className="call-ended ts-14 opacity-70">通話已結束</div>;
    };

    // ── VIDEO MODE RENDER ───────────────────────────
    if (isVideo) {
        // Grid: participants + self-cam — auto layout to fit screen
        const totalSlots = characters.length + 1; // +1 for self
        // Decide columns: 1 col for ≤2, 2 cols for ≤6, 3 cols for more
        const cols = totalSlots <= 2 ? 1 : totalSlots <= 6 ? 2 : 3;

        return (
            <div ref={rootRef} className="gcall-video-root voicecall-controls call-keyboard-shift" data-call-art="sky" style={keyboardOffsetStyle}>
                <CallSky />
                <CallVolumeControl />
                {/* Video grid */}
                <div
                    className="flex-1 min-h-0 grid gap-[2px] overflow-hidden"
                    data-cols={cols}
                >
                    {/* Each character's video tile */}
                    {characters.map(char => {
                        const isSpeaking = speakingCharId === char.id;
                        const tileBg = resolvedBgs[char.id];
                        return (
                            <div key={char.id} className="gcall-video-tile"
                                style={tileBg ? { backgroundImage: `url(${tileBg})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
                            >
                                {!tileBg && (char.avatar ? (
                                    <img
                                        src={char.avatar}
                                        alt={char.name}
                                        className={`w-full h-full object-cover transition-opacity duration-300 ${callState === "CONNECTING" ? "gcall-video-avatar-dim" : "gcall-video-avatar-bright"}`}
                                    />
                                ) : (
                                    <div className="gcall-video-tile-fallback">
                                        <span className="gcall-tile-initial ts-40 opacity-60">{firstChar(char.name) || "?"}</span>
                                    </div>
                                ))}
                                <div className="gcall-video-tile-name videocall-name">{char.name}</div>
                                {isSpeaking && <div className="gcall-video-speaking-ring" />}
                            </div>
                        );
                    })}

                    {/* Self-cam tile */}
                    <div className="gcall-video-tile-self"
                        style={resolvedBgs["self"] ? { backgroundImage: `url(${resolvedBgs["self"]})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
                    >
                        {!resolvedBgs["self"] && (userAvatarRef.current ? (
                            <img
                                src={userAvatarRef.current}
                                alt={userNameRef.current}
                                className="w-full h-full object-cover"
                            />
                        ) : (
                            <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.5}>
                                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                <circle cx="12" cy="7" r="4" />
                            </svg>
                        ))}
                        <div className="gcall-video-tile-name videocall-name">{userNameRef.current}</div>
                    </div>
                </div>

                {/* Top info overlay */}
                <div className="absolute top-0 left-0 right-0 z-10 gcall-topbar gcall-topbar-video">
                    <div className="gcall-topbar-title videocall-name">
                        群{callTypeLabel} ({characters.length + 1}人)
                    </div>
                    <div
                        className="gcall-topbar-sub videocall-name"
                        {...(callState === "CONNECTING" || callState === "PROCESSING" ? { "data-anim": "" } : {})}
                    >
                        {callState !== "CONNECTING" && callState !== "ENDED" ? `${formatTime(callDuration)} · ` : ""}
                        {stateLabel()}
                    </div>
                </div>

                {/* Subtitle overlay at bottom */}
                <div className="call-subtitles-log call-subtitles-log-video" ref={subtitleScrollRef}>
                    {!hasVoice && callState !== "CONNECTING" && callState !== "ENDED" && <div className="call-subtitle" data-role="assistant" role="note">{CALL_NO_VOICE_NOTE}</div>}
                    {subtitles.map((sub) => (
                        <div
                            key={sub.id}
                            className="call-subtitle"
                            data-role={sub.role}
                        >
                            {sub.senderName && <div className="call-subtitle-sender">{sub.senderName}</div>}
                            <BilingualTextBlock text={sub.text} mode="plain" className="call-subtitle-bilingual" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                        </div>
                    ))}
                    {interimText && callState === "USER_SPEAKING" && (
                        <div className="call-subtitle" data-interim="">{interimText}</div>
                    )}
                </div>

                {renderTextInputPanel(true)}

                {/* Bottom controls with gradient */}
                <div className="videocall-controls-gradient">
                    {renderControls()}
                </div>
            </div>
        );
    }

    // ── VOICE MODE RENDER ───────────────────────────
    return (
        <div ref={rootRef} className="gcall-root call-bg-default call-keyboard-shift"
            data-call-art={voiceBgResolved ? "photo" : session.voiceBackground ? "own" : "sky"}
            {...(inputMode === "text" && callState !== "CONNECTING" && callState !== "ENDED" ? { "data-text-input": "" } : {})}
            style={keyboardOffsetStyle}
        >
            {voiceBgResolved ? <CallPhoto url={voiceBgResolved} /> : !session.voiceBackground && <CallSky />}
            <div className="call-overlay" />

            <CallVolumeControl />

            <div className="gcall-body voicecall-controls">
                {/* Top bar */}
                <div className="gcall-topbar">
                    <div className="gcall-topbar-title">群語音通話 ({characters.length + 1}人)</div>
                    <div
                        className="gcall-topbar-sub"
                        {...(callState === "CONNECTING" || callState === "PROCESSING" ? { "data-anim": "" } : {})}
                    >
                        {callState !== "CONNECTING" && callState !== "ENDED" ? `${formatTime(callDuration)} · ` : ""}
                        {stateLabel()}
                    </div>
                </div>

                {/* Participant grid */}
                <div className="gcall-grid">
                    {characters.map(char => {
                        const isSpeaking = speakingCharId === char.id;
                        return (
                            <div key={char.id} className="gcall-tile" {...(isSpeaking ? { "data-speaking": "" } : {})}>
                                <div className="gcall-tile-avatar">
                                    {char.avatar ? (
                                        <img src={char.avatar} alt={char.name} />
                                    ) : (
                                        <span className="gcall-tile-initial">{firstChar(char.name) || "?"}</span>
                                    )}
                                </div>
                                <div className="gcall-tile-name">{char.name}</div>
                                <div className="gcall-wave-bars">
                                    <div className="gcall-wave-bar" />
                                    <div className="gcall-wave-bar" />
                                    <div className="gcall-wave-bar" />
                                </div>
                            </div>
                        );
                    })}

                    {/* User self tile */}
                    <div
                        className="gcall-tile"
                        {...(callState === "USER_SPEAKING" ? { "data-speaking": "" } : {})}
                    >
                        <div className="gcall-tile-avatar">
                            {userAvatarRef.current ? (
                                <img src={userAvatarRef.current} alt={userNameRef.current} />
                            ) : (
                                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.5}>
                                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                                    <circle cx="12" cy="7" r="4" />
                                </svg>
                            )}
                        </div>
                        <div className="gcall-tile-name">{userNameRef.current}</div>
                        <div className="gcall-wave-bars">
                            <div className="gcall-wave-bar" />
                            <div className="gcall-wave-bar" />
                            <div className="gcall-wave-bar" />
                        </div>
                    </div>
                </div>

                {/* Subtitle overlay */}
                <div className="gcall-subtitle-overlay" ref={subtitleScrollRef}>
                    <div className="gcall-subtitle-spacer" aria-hidden="true" />
                    {!hasVoice && callState !== "CONNECTING" && callState !== "ENDED" && <div className="call-subtitle" data-role="assistant" role="note">{CALL_NO_VOICE_NOTE}</div>}
                    {subtitles.map((sub) => (
                        <div key={sub.id} className="gcall-subtitle-bubble" data-role={sub.role}>
                            {sub.senderName && <div className="gcall-subtitle-sender">{sub.senderName}</div>}
                            <BilingualTextBlock text={sub.text} mode="plain" className="call-subtitle-bilingual" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                        </div>
                    ))}
                    {interimText && callState === "USER_SPEAKING" && (
                        <div className="gcall-subtitle-bubble" data-interim="">{interimText}</div>
                    )}
                </div>

                {renderTextInputPanel(false)}

                {/* Controls bar */}
                <div className="gcall-controls-bar">
                    {renderControls()}
                </div>
            </div>

            {/* Connecting ring animation */}
            {callState === "CONNECTING" && (
                <div className="gcall-connecting-ring">
                    <div className="gcall-ring-circle" />
                    <div className="gcall-ring-circle gcall-ring-circle-delay" />
                </div>
            )}
        </div>
    );
}
