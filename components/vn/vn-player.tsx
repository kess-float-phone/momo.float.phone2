"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Send, Archive, MapPin, ListOrdered, Plus, Trash2, ChevronRight, Loader2, AlertCircle, X } from "lucide-react";
import { BackIcon, HideIcon, MoreIcon, PauseIcon, PlayIcon, ReplayIcon, ReviewIcon, ShowIcon, VnAvatar, VnFadeLayers, VoiceIcon, breakVnLine, readVnTones, type VnTones } from "./vn-ui";
import { BilingualTextBlock } from "@/components/chat/message-bubble";
import { ConfirmDialog } from "@/components/ui/modal";
import { RewriteReason } from "@/components/ui/rewrite-reason";
import { beginVnReply, claimVnReply, endVnReply, holdVnWriting, isAwaitingVnReply, useVnReplyRunning } from "@/lib/vn-reply-tracker";
import { explainRequestFailure } from "@/lib/usage-log";
import { usePageDraft } from "@/lib/use-page-draft";
import { steadyTap } from "@/lib/steady-tap";
import { joinVnEdit, splitVnEdit } from "@/lib/vn-edit";
import { loadCharacters } from "@/lib/character-storage";
import {
  createOrGetVnSession,
  getVnStorageVersion,
  isVnChapterGone,
  subscribeVnStorage,
  loadVnHistory,
  loadVnMessages,
  loadVnMessagesForChapter,
  loadVnMessagesFrom,
  pushVnMessage,
  updateChapterStartMessageId,
  archiveChapter,
  deleteVnMessage,
  deleteVnMessagesFrom,
  editVnMessage,
  updateVnMessageFrameAudio,
  updateChapterBeats,
  setActiveBeatIndex,
  loadVnConfig,
} from "@/lib/vn-storage";
import type { VnFrameAudio, VnMessage } from "@/lib/vn-types";
import { findVnChapter } from "@/lib/vn-chapter";
import { generateVnCompletion } from "@/lib/vn-engine";
import { parseVnResponse, packageUserInput, packageMultiActions } from "@/lib/vn-parser";
import { resolveVnAssetMap, loadVnScenes, findVnScene, getVnSceneLayout, getVnSpriteLayout } from "@/lib/vn-asset-storage";
import { isVnBuiltinUrl } from "@/lib/vn-builtin-scenes";
import { resolveUserIdentity } from "@/lib/settings-storage";
import type { VnFrame, VnOptions, VnBeat, VnParsedResponse } from "@/lib/vn-types";
import { splitBilingualText } from "@/lib/bilingual-text";
import { userPronouns } from "@/lib/user-pronouns";
import { frameVoiceEmotion } from "@/lib/voice-emotion";
import { playAudioBlobViaMediaElement, resolveVoiceConfig, synthesizeSpeech, unlockAudioPlayback } from "@/lib/tts-service";

interface VnPlayerProps {
  characterId: string;
  chapterIndex: number;
  onClose: () => void;
  onChapterEnd: () => void;
  vnTheme?: string;
}

type AssetLoadStatus = "ready" | "failed";

/** 聲音記在第幾幕；舊訊息的分幕可能跟當時不同，先照唸的那句對，免得再合成一次 */
function frameVoiceAudio(frame: VnFrame, message: VnMessage, index: number): VnFrameAudio | undefined {
  if (!frame.speaker || !message.frameAudio) return undefined;
  const lines = [frame.text.trim(), splitBilingualText(frame.text)?.original.trim()];
  const fits = (audio?: VnFrameAudio) => Boolean(audio && lines.includes(audio.synthesizedFromText));
  const own = message.frameAudio[index];
  return fits(own) ? own : Object.values(message.frameAudio).find(fits);
}

function tagFramesWithMessage(frames: VnFrame[], message: VnMessage): VnFrame[] {
  return frames.map((frame, index) => ({
    ...frame,
    sourceMessageId: message.id,
    sourceFrameIndex: index,
    sourceRole: message.role,
    sourceCreatedAt: message.createdAt,
    voiceAudio: frameVoiceAudio(frame, message, index),
  }));
}

function buildFramesFromMessages(messages: VnMessage[]): { frames: VnFrame[]; lastOptions: VnOptions | null } {
  const frames: VnFrame[] = [];
  let lastOptions: VnOptions | null = null;
  for (const message of messages) {
    const parsed = parseVnResponse(message.rawContent);
    frames.push(...tagFramesWithMessage(parsed.frames, message));
    // 後面已經有使用者寫的：那組選項回答過了
    if (message.role === "assistant") lastOptions = parsed.options;
    else if (message.role === "user") lastOptions = null;
  }
  return { frames, lastOptions };
}

/** 播到最後應該停在哪個場景、哪張立繪 */
function latestLook(frames: VnFrame[]): { bg: string; sprite: string } {
  let bg = "";
  let sprite = "";
  for (let i = frames.length - 1; i >= 0 && !(bg && sprite); i--) {
    bg ||= frames[i].bg ?? "";
    sprite ||= frames[i].sprite ?? "";
  }
  return { bg, sprite };
}

function getFrameVoiceKey(frame: VnFrame | null | undefined): string | null {
  if (!frame?.sourceMessageId || frame.sourceFrameIndex == null) return null;
  return `${frame.sourceMessageId}:${frame.sourceFrameIndex}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("音訊轉換失敗"));
    reader.readAsDataURL(blob);
  });
}

type VnPendingAction = { type: "dialogue" | "narration" | "scene_switch"; text: string };
const NO_PENDING_ACTIONS: VnPendingAction[] = [];

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const response = await fetch(dataUrl);
  return response.blob();
}

export function VnPlayer({ characterId, chapterIndex, onClose, onChapterEnd, vnTheme }: VnPlayerProps) {
  const [allFrames, setAllFrames] = useState<VnFrame[]>([]);
  const [frameIdx, setFrameIdx] = useState(0);
  const [displayedText, setDisplayedText] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [currentScene, setCurrentScene] = useState("");
  const [currentSprite, setCurrentSprite] = useState("");
  const [hideDialogue, setHideDialogue] = useState(false);
  const [autoMode, setAutoMode] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [waitingForInput, setWaitingForInput] = useState(false);
  const [currentOptions, setCurrentOptions] = useState<VnOptions | null>(null);
  useSyncExternalStore(subscribeVnStorage, getVnStorageVersion, getVnStorageVersion);
  const session = createOrGetVnSession(characterId);
  // 回章節頁再進來，打到一半的字和排好還沒送的句子都還在；刪掉重開的是新的一篇，不會接到舊草稿
  const draftKey = `vn:${session.id}:${chapterIndex}`;
  const [inputText, setInputText] = usePageDraft<string>(draftKey, "");
  const [inputMode, setInputMode] = useState<"dialogue" | "narration">("dialogue");
  const [pendingActions, setPendingActions] = usePageDraft(`${draftKey}:pending`, NO_PENDING_ACTIONS);
  const [replyFailure, setReplyFailure] = useState<{ reason: string; retryMsgId?: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ kind: "message" | "from" | "retry" | "beat"; id: string; count: number; ids?: string[]; changed?: boolean } | null>(null);
  /** 重試時寫的「哪裡不對」：照那段記著，沒重寫成時還在；只放記憶體，不存 */
  const rewriteDraftsRef = useRef(new Map<string, string>());
  const [rewriteReason, setRewriteReason] = useState("");
  /** 重寫好了，但等的時候原本那段被改過：問過才換掉 */
  const [pendingReplace, setPendingReplace] = useState<{ result: VnParsedResponse; removed: VnMessage[] } | null>(null);
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [showScenePicker, setShowScenePicker] = useState(false);
  const [showReplayConfirm, setShowReplayConfirm] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [replayFrames, setReplayFrames] = useState<VnFrame[]>([]);
  const [replayIdx, setReplayIdx] = useState(0);
  // 場景和立繪可以同名，圖分開放
  const [sceneAssets, setSceneAssets] = useState<Record<string, string>>({});
  const [spriteAssets, setSpriteAssets] = useState<Record<string, string>>({});
  const [assetLoadStatus, setAssetLoadStatus] = useState<Record<string, AssetLoadStatus>>({});
  const [renderedScene, setRenderedScene] = useState("");
  const [assetsReady, setAssetsReady] = useState(false);
  const [showBeatsPanel, setShowBeatsPanel] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  /** 標題列和底部那兩塊場景是亮是暗（量不到就照主題） */
  const [tones, setTones] = useState<VnTones | null>(null);
  const [bilingualTranslationEnabled, setBilingualTranslationEnabled] = useState(() => loadVnConfig("bilingualTranslationEnabled") !== "0");
  const [collapseBilingualTranslation, setCollapseBilingualTranslation] = useState(() => loadVnConfig("collapseBilingualTranslation") !== "0");
  const [editingBeatTitle, setEditingBeatTitle] = useState("");
  const [editingBeatDesc, setEditingBeatDesc] = useState("");
  const [, forceUpdate] = useState(0);
  const [ctxMenuMsgId, setCtxMenuMsgId] = useState<string | null>(null);
  const [ctxMenuY, setCtxMenuY] = useState(0);
  const [ctxMenuX, setCtxMenuX] = useState(0);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  /** 逐幕的字；認不出 <scene> 格式的訊息只有一格，直接改原文 */
  const [editingTexts, setEditingTexts] = useState<string[]>([]);
  const [voiceAutoEnabled, setVoiceAutoEnabled] = useState(false);
  const [voiceBusyKey, setVoiceBusyKey] = useState<string | null>(null);
  const [voicePlayingKey, setVoicePlayingKey] = useState<string | null>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const typingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const isGeneratingRef = useRef(false);
  const mountedRef = useRef(true);
  const imageLoadingRef = useRef<Set<string>>(new Set());
  const voiceEnabledAtRef = useRef(Number.POSITIVE_INFINITY);
  const autoVoicePlayedKeysRef = useRef<Set<string>>(new Set());
  const currentVoiceFrameKeyRef = useRef<string | null>(null);
  const activeVoicePlaybackRef = useRef<{ key: string; abort: () => void } | null>(null);
  const frame = allFrames[frameIdx] || null;
  const defaultTranslationExpanded = collapseBilingualTranslation ? false : true;

  const currentChapter = findVnChapter(session, chapterIndex);
  const chapterGone = !currentChapter;
  // 這一章在別的分頁刪掉了：回章節列表
  useEffect(() => { if (chapterGone) onClose(); }, [chapterGone, onClose]);
  const isArchived = currentChapter?.archived ?? false;
  const replyKey = `${session.id}:${chapterIndex}`;
  const isGenerating = useVnReplyRunning(replyKey);
  /** 這次的回應是不是這個畫面自己送的（離開再進來的不是） */
  const ownReplyRef = useRef(false);

  const character = useMemo(() => loadCharacters().find((c) => c.id === characterId), [characterId]);
  const characterName = character?.name || "角色";
  const userIdentity = useMemo(() => resolveUserIdentity(characterId, "vn"), [characterId]);
  const userName = userIdentity?.name ?? "我";
  const availableScenes = useMemo(() => loadVnScenes(characterId), [characterId]);
  const getTypingSourceText = useCallback((nextFrame: VnFrame | null | undefined) => {
    if (!nextFrame?.speaker || !bilingualTranslationEnabled) return nextFrame?.text || "";
    return splitBilingualText(nextFrame.text)?.original || nextFrame.text;
  }, [bilingualTranslationEnabled]);

  const applyFrameAudioToState = useCallback((messageId: string, frameIndex: number, audio: VnFrameAudio) => {
    const patch = (targetFrame: VnFrame) => (
      targetFrame.sourceMessageId === messageId && targetFrame.sourceFrameIndex === frameIndex
        ? { ...targetFrame, voiceAudio: audio }
        : targetFrame
    );
    setAllFrames((prev) => prev.map(patch));
    setReplayFrames((prev) => prev.map(patch));
  }, []);

  const playVoiceBlob = useCallback(async (key: string, blob: Blob, onBlocked?: () => void) => {
    activeVoicePlaybackRef.current?.abort();
    // Media-element path: VN auto-voice plays with no user gesture nearby, where
    // resuming a suspended AudioContext is often rejected (notably on Android
    // unless a keep-alive audio happened to hold the session open).
    const playback = playAudioBlobViaMediaElement(blob, onBlocked);
    activeVoicePlaybackRef.current = { key, abort: playback.abort };
    setVoicePlayingKey(key);
    try {
      await playback.promise;
    } finally {
      if (activeVoicePlaybackRef.current?.key === key) activeVoicePlaybackRef.current = null;
      setVoicePlayingKey((current) => current === key ? null : current);
    }
  }, []);

  const synthesizeFrameVoice = useCallback(async (
    targetFrame: VnFrame,
    options?: { play?: boolean; alertOnMissingConfig?: boolean; auto?: boolean },
  ) => {
    const key = getFrameVoiceKey(targetFrame);
    // 無 speaker = 旁白幀，只讀不配音
    if (!key || !targetFrame.speaker || targetFrame.sourceRole !== "assistant" || !targetFrame.text.trim()) return;
    const messageId = targetFrame.sourceMessageId;
    const frameIndex = targetFrame.sourceFrameIndex;
    if (!messageId || frameIndex == null) return;

    const speechText = getTypingSourceText(targetFrame).trim();
    if (!speechText) return;

    // 合成要等一陣子：離開、換幕、關掉自動語音之後才好的，只存不播
    const enabledAt = voiceEnabledAtRef.current;
    const stillWanted = () => mountedRef.current && currentVoiceFrameKeyRef.current === key
      && (!options?.auto || voiceEnabledAtRef.current === enabledAt);
    const onBlocked = options?.auto ? undefined : () => alert("瀏覽器擋下了播放，請再按一次播放語音。");

    const cached = targetFrame.voiceAudio;
    if (cached?.audioDataUrl && cached.synthesizedFromText === speechText) {
      if (options?.play) {
        const blob = await dataUrlToBlob(cached.audioDataUrl);
        if (stillWanted()) await playVoiceBlob(key, blob, onBlocked);
      }
      return;
    }

    const voiceConfig = resolveVoiceConfig(characterId, "vn");
    if (!voiceConfig || !voiceConfig.enableTTS) {
      if (options?.alertOnMissingConfig) {
        alert("請先到「設定 → 綁定」替漫卷選好語音 API 並啟用。");
      }
      return;
    }

    setVoiceBusyKey(key);
    try {
      const emotion = frameVoiceEmotion(isReplaying ? replayFrames : allFrames, targetFrame, userPronouns(userIdentity?.gender).third);
      const blob = await synthesizeSpeech(speechText, voiceConfig, { emotion });
      if (!blob) {
        if (options?.alertOnMissingConfig) alert("語音合成失敗：這個語音服務沒有回傳聲音，請到「設定 → 綁定」換一個語音 API。");
        return;
      }
      const audioDataUrl = await blobToDataUrl(blob);
      const audio: VnFrameAudio = {
        audioDataUrl,
        synthesizedFromText: speechText,
        updatedAt: new Date().toISOString(),
      };
      updateVnMessageFrameAudio(messageId, frameIndex, audio);
      applyFrameAudioToState(messageId, frameIndex, audio);
      if (options?.play && stillWanted()) await playVoiceBlob(key, blob, onBlocked);
    } catch (error) {
      console.warn("[VN] voice synthesis failed:", error);
      if (options?.alertOnMissingConfig) {
        const msg = error instanceof Error ? error.message : String(error || "未知錯誤");
        alert(`語音合成失敗: ${msg}`);
      }
    } finally {
      setVoiceBusyKey((current) => current === key ? null : current);
    }
  }, [allFrames, applyFrameAudioToState, characterId, getTypingSourceText, isReplaying, playVoiceBlob, replayFrames, userIdentity]);

  const handleVoiceToggle = useCallback(() => {
    unlockAudioPlayback();
    setVoiceAutoEnabled((enabled) => {
      const next = !enabled;
      if (next) {
        voiceEnabledAtRef.current = Date.now();
        autoVoicePlayedKeysRef.current.clear();
      } else {
        voiceEnabledAtRef.current = Number.POSITIVE_INFINITY;
        activeVoicePlaybackRef.current?.abort();
        activeVoicePlaybackRef.current = null;
        setVoicePlayingKey(null);
      }
      return next;
    });
  }, []);

  // ── Load existing messages and build frames ──
  useLayoutEffect(() => {
    setAssetsReady(false);
    const messages = loadVnMessagesForChapter(session.id, chapterIndex);
    const { frames, lastOptions } = buildFramesFromMessages(messages);
    setAllFrames(frames);
    if (frames.length > 0) {
      // Find last frame with text (skip empty scene-switch frames)
      let displayIdx = frames.length - 1;
      while (displayIdx > 0 && !frames[displayIdx].text) displayIdx--;

      setFrameIdx(displayIdx);
      setDisplayedText(frames[displayIdx].text);

      const { bg, sprite } = latestLook(frames);
      if (bg) setCurrentScene(bg);
      if (sprite) setCurrentSprite(sprite);

      // Show last text frame in dialogue box; user clicks to advance into input mode
      setWaitingForInput(false);
      setCurrentOptions(lastOptions);
    } else {
      setWaitingForInput(true);
    }

    // Resolve assets
    const allBgs = new Set<string>();
    const allSprites = new Set<string>();
    for (const f of frames) {
      if (f.bg) allBgs.add(f.bg);
      if (f.sprite) allSprites.add(f.sprite);
    }
    for (const scene of availableScenes) {
      if (scene.name) allBgs.add(scene.name);
    }
    if (allBgs.size === 0 && allSprites.size === 0) setAssetsReady(true);
    let cancelled = false;
    Promise.all([
      resolveVnAssetMap([...allBgs], "scene", characterId),
      resolveVnAssetMap([...allSprites], "sprite", characterId),
    ]).then(([sceneMap, spriteMap]) => {
      if (cancelled) return;
      setSceneAssets((prev) => ({ ...prev, ...sceneMap }));
      setSpriteAssets((prev) => ({ ...prev, ...spriteMap }));
      setAssetsReady(true);
    }).catch((err) => {
      console.warn("[VN] asset load failed:", err);
      if (!cancelled) setAssetsReady(true);
    });
    return () => { cancelled = true; };
  }, [session.id, chapterIndex, availableScenes, characterId]);

  // ── Resolve asset name to CSS background ──
  const resolveSceneBg = useCallback((name: string | undefined, useImage = true): React.CSSProperties => {
    if (!name) return {};
    if (sceneAssets[name] && useImage) {
      return {
        backgroundImage: `url(${sceneAssets[name]})`,
        backgroundSize: "cover",
        backgroundRepeat: "no-repeat",
      };
    }
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
    const h = 150 + (hash >>> 0) % 70;
    return { backgroundImage: `linear-gradient(180deg, hsl(${h} var(--vn-empty-top)), hsl(${h} var(--vn-empty-bottom)))` };
  }, [sceneAssets]);

  const resolveSpriteBg = useCallback((name: string | undefined): React.CSSProperties => {
    if (!name) return {};
    if (spriteAssets[name]) return { backgroundImage: `url(${spriteAssets[name]})` };
    return {};
  }, [spriteAssets]);

  // ── Typewriter ──
  const stopTyping = useCallback(() => {
    if (typingRef.current) clearTimeout(typingRef.current);
    typingRef.current = null;
    setIsTyping(false);
  }, []);

  const startTyping = useCallback((text: string) => {
    stopTyping();
    if (!mountedRef.current) return;
    setDisplayedText("");
    setIsTyping(true);
    // 一次一個完整的字，表情符號不切半
    const chars = Array.from(text);
    let i = 0;
    const tick = () => {
      if (i < chars.length) {
        setDisplayedText(chars.slice(0, i + 1).join(""));
        i++;
        typingRef.current = setTimeout(tick, 40);
      } else {
        setIsTyping(false);
      }
    };
    tick();
  }, [stopTyping]);

  const skipTyping = useCallback(() => {
    if (typingRef.current) clearTimeout(typingRef.current);
    typingRef.current = null;
    if (frame) {
      setDisplayedText(frame.text);
      setIsTyping(false);
    }
  }, [frame]);

  // ── Frame Navigation ──
  const goToFrame = useCallback((idx: number) => {
    if (idx >= allFrames.length) {
      // If generating, stay on last frame (don't show input)
      if (!isArchived && !isGeneratingRef.current) setWaitingForInput(true);
      return;
    }
    const next = allFrames[idx];
    // 歸檔章後面只剩切景：換完景就停在最後一句
    if (isArchived && !next.text && !allFrames.slice(idx).some((f) => f.text)) {
      const { bg, sprite } = latestLook(allFrames.slice(idx));
      if (bg) setCurrentScene(bg);
      if (sprite) setCurrentSprite(sprite);
      return;
    }
    if (next.bg && next.bg !== currentScene) {
      setCurrentScene(next.bg);
    }
    if (next.sprite && next.sprite !== currentSprite) {
      setCurrentSprite(next.sprite);
    }
    setFrameIdx(idx);
    // Skip empty frames (shouldn't normally appear)
    if (!next.text) {
      if (idx + 1 < allFrames.length) {
        // Process next frame on next tick to avoid stack overflow
        requestAnimationFrame(() => goToFrame(idx + 1));
      } else {
        setWaitingForInput(true);
      }
      return;
    }
    startTyping(getTypingSourceText(next));
  }, [allFrames, currentScene, currentSprite, startTyping, isArchived, getTypingSourceText]);

  const advance = useCallback(() => {
    if (showArchiveConfirm || waitingForInput) return;
    if (isTyping) {
      skipTyping();
    } else {
      goToFrame(frameIdx + 1);
    }
  }, [isTyping, skipTyping, goToFrame, frameIdx, showArchiveConfirm, waitingForInput]);

  // ── Replay advance ──
  const replayFrame = isReplaying ? replayFrames[replayIdx] : null;

  const advanceReplay = useCallback(() => {
    if (!isReplaying) return;
    if (isTyping) {
      if (typingRef.current) clearTimeout(typingRef.current);
      typingRef.current = null;
      setDisplayedText(getTypingSourceText(replayFrames[replayIdx]));
      setIsTyping(false);
      return;
    }
    // Find next frame with text
    let nextIdx = replayIdx + 1;
    while (nextIdx < replayFrames.length && !replayFrames[nextIdx].text) {
      const f = replayFrames[nextIdx];
      if (f.bg) setCurrentScene(f.bg);
      if (f.sprite) setCurrentSprite(f.sprite);
      nextIdx++;
    }
    if (nextIdx >= replayFrames.length) {
      // Replay done — exit, restore normal state
      setIsReplaying(false);
      setReplayFrames([]);
      setReplayIdx(0);
      // Restore to last text frame of allFrames
      let lastIdx = allFrames.length - 1;
      while (lastIdx > 0 && !allFrames[lastIdx].text) lastIdx--;
      setFrameIdx(lastIdx);
      setDisplayedText(getTypingSourceText(allFrames[lastIdx]));
      const { bg, sprite } = latestLook(allFrames);
      if (bg) setCurrentScene(bg);
      if (sprite) setCurrentSprite(sprite);
      setWaitingForInput(false);
      return;
    }
    const next = replayFrames[nextIdx];
    if (next.bg) setCurrentScene(next.bg);
    if (next.sprite) setCurrentSprite(next.sprite);
    setReplayIdx(nextIdx);
    startTyping(getTypingSourceText(next));
  }, [isReplaying, replayFrames, replayIdx, isTyping, allFrames, startTyping, getTypingSourceText]);

  // Track mounted state for async image decode callbacks.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      imageLoadingRef.current.clear();
      if (typingRef.current) clearTimeout(typingRef.current);
      activeVoicePlaybackRef.current?.abort();
      activeVoicePlaybackRef.current = null;
    };
  }, []);

  useEffect(() => {
    currentVoiceFrameKeyRef.current = getFrameVoiceKey(isReplaying ? replayFrames[replayIdx] : frame);
  }, [frame, isReplaying, replayFrames, replayIdx]);

  useEffect(() => {
    if (!voiceAutoEnabled || isReplaying || waitingForInput || !frame) return;
    const key = getFrameVoiceKey(frame);
    if (!key || frame.sourceRole !== "assistant" || !frame.text.trim()) return;
    const createdAt = new Date(frame.sourceCreatedAt || "").getTime();
    if (!Number.isFinite(createdAt) || createdAt < voiceEnabledAtRef.current) return;
    if (autoVoicePlayedKeysRef.current.has(key)) return;
    autoVoicePlayedKeysRef.current.add(key);
    void synthesizeFrameVoice(frame, { play: true, auto: true });
  }, [
    frame,
    frameIdx,
    isReplaying,
    synthesizeFrameVoice,
    voiceAutoEnabled,
    waitingForInput,
  ]);

  // Preload images when assetMap updates, then reveal scenes only after decode.
  // 內建場景的大圖要下載，只載這一章用到的和現在切到的。
  useEffect(() => {
    const usedScenes = new Set(allFrames.map((f) => f.bg));
    usedScenes.add(currentScene);
    for (const [name, url] of [...Object.entries(sceneAssets), ...Object.entries(spriteAssets)]) {
      if (isVnBuiltinUrl(url) && !usedScenes.has(name)) continue;
      if (!url || assetLoadStatus[url] || imageLoadingRef.current.has(url)) continue;
      imageLoadingRef.current.add(url);
      const img = new Image();
      const mark = (status: AssetLoadStatus) => {
        imageLoadingRef.current.delete(url);
        if (!mountedRef.current) return;
        setAssetLoadStatus((prev) => prev[url] ? prev : { ...prev, [url]: status });
      };
      img.onload = () => {
        if (typeof img.decode === "function") {
          img.decode().then(() => mark("ready")).catch(() => mark("ready"));
        } else {
          mark("ready");
        }
      };
      img.onerror = () => mark("failed");
      img.src = url;
    }
  }, [sceneAssets, spriteAssets, assetLoadStatus, allFrames, currentScene]);

  const currentSceneUrl = currentScene ? sceneAssets[currentScene] : "";
  const currentSceneAssetStatus = currentSceneUrl ? assetLoadStatus[currentSceneUrl] : undefined;
  const currentSceneHasUploadedAsset = currentScene ? Boolean(findVnScene(availableScenes, currentScene)) : false;

  useEffect(() => {
    if (!currentScene) {
      setRenderedScene("");
      return;
    }

    if (currentSceneUrl) {
      if (currentSceneAssetStatus === "ready" || currentSceneAssetStatus === "failed") {
        setRenderedScene(currentScene);
      }
      return;
    }

    if (!currentSceneHasUploadedAsset || assetsReady) {
      setRenderedScene(currentScene);
    }
  }, [assetsReady, currentScene, currentSceneAssetStatus, currentSceneHasUploadedAsset, currentSceneUrl]);

  // Keep ref in sync
  useEffect(() => { isGeneratingRef.current = isGenerating; }, [isGenerating]);

  // ── Auto Mode ──
  useEffect(() => {
    // 正在看別的東西（回顧、隱藏、各種面板與確認）時不往下走
    const paused = showArchiveConfirm || showReplayConfirm || historyOpen || hideDialogue || showMenu || showBeatsPanel || showScenePicker;
    if (autoMode && !isTyping && !paused && !waitingForInput) {
      autoRef.current = setTimeout(() => advance(), 2000);
    }
    return () => { if (autoRef.current) clearTimeout(autoRef.current); };
  }, [autoMode, isTyping, showArchiveConfirm, showReplayConfirm, historyOpen, hideDialogue, showMenu, showBeatsPanel, showScenePicker, waitingForInput, advance]);

  // ── 送出去寫回應 ──
  /** 輪到這一次送出才做事；run 拿到的 release 由它負責放開 */
  const withReplyTurn = useCallback((run: (release: () => void) => Promise<void>): Promise<void> => {
    const claim = claimVnReply(replyKey);
    if (!claim) return Promise.resolve();
    if (typeof claim === "function") return run(claim);
    return claim.then((release) => (release ? run(release) : undefined));
  }, [replyKey]);

  /** 存下回應並開始播。存好之後圖片讀不到只是少張圖，不能說成沒寫出來（再試會多生成一次） */
  const commitReply = useCallback(async (result: VnParsedResponse, baseFrames: VnFrame[], removed: VnMessage[]) => {
    removed.forEach((m) => deleteVnMessage(m.id));

    // Save AI response
    const aiMsg = pushVnMessage({
      sessionId: session.id,
      role: "assistant",
      rawContent: result.rawText,
      chapterIndex,
    });

    // Update start message ID if needed
    updateChapterStartMessageId(session.id, chapterIndex, aiMsg.id);
    // 等回應時就歸檔了：章末要跟著指到這一則
    if (findVnChapter(createOrGetVnSession(characterId), chapterIndex)?.archived) archiveChapter(session.id, chapterIndex);

    // Add AI frames
    const aiFrames = tagFramesWithMessage(result.frames, aiMsg);
    setAllFrames([...baseFrames, ...aiFrames]);
    setCurrentOptions(result.options);

    // Resolve any new assets
    const newBgs = new Set<string>();
    const newSprites = new Set<string>();
    for (const f of aiFrames) {
      if (f.bg && !sceneAssets[f.bg]) newBgs.add(f.bg);
      if (f.sprite && !spriteAssets[f.sprite]) newSprites.add(f.sprite);
    }
    if (newBgs.size > 0 || newSprites.size > 0) {
      try {
        const [sceneMap, spriteMap] = await Promise.all([
          resolveVnAssetMap([...newBgs], "scene", characterId),
          resolveVnAssetMap([...newSprites], "sprite", characterId),
        ]);
        setSceneAssets((prev) => ({ ...prev, ...sceneMap }));
        setSpriteAssets((prev) => ({ ...prev, ...spriteMap }));
      } catch (err) {
        console.warn("[VN] asset load failed:", err);
      }
    }

    // 開頭只切景的幕直接套上，從第一句有字的開始播
    const first = aiFrames.findIndex((f) => f.text);
    const { bg, sprite } = latestLook(first < 0 ? aiFrames : aiFrames.slice(0, first + 1));
    if (bg) setCurrentScene(bg);
    if (sprite) setCurrentSprite(sprite);
    if (first >= 0) {
      setFrameIdx(baseFrames.length + first);
      startTyping(getTypingSourceText(aiFrames[first]));
    } else {
      setWaitingForInput(true);
    }
  }, [sceneAssets, spriteAssets, characterId, chapterIndex, session.id, startTyping, getTypingSourceText]);

  /** 使用者那句已經存好才呼叫；失敗只留訊息和「再試一次」，再試不會重存那句，也不會自動重送 */
  const requestReply = useCallback(async (baseFrames: VnFrame[], release: () => void, retry?: { msgId: string; removed: VnMessage[]; reason: string }) => {
    if (!beginVnReply(replyKey)) { release(); return; }
    ownReplyRef.current = true;
    setReplyFailure(null);
    setWaitingForInput(false);
    setCurrentOptions(null);
    // 重寫：原本那幾段先不刪，寫成了才換掉（寫到一半被關掉也還在）
    const replaced = new Set(retry?.removed.map((m) => m.id));
    const history = () => loadVnHistory(session.id, chapterIndex).filter((m) => !replaced.has(m.id));
    // 這次在回哪一則：送出前先記下，等的時候被刪掉就不存
    const asked = history().at(-1);
    const dropped = () => {
      const ids = new Set(loadVnMessages(session.id).map((m) => m.id));
      return Boolean((asked && !ids.has(asked.id)) || (retry && !ids.has(retry.msgId)));
    };
    const releaseWriting = await holdVnWriting(session.id);
    try {
      // 還沒送出就刪掉了：不用呼叫
      if (dropped()) { rebuildFrames(); return; }
      // Get all messages in session (cross-chapter context)
      const result = await generateVnCompletion(characterId, history(), retry?.reason ? { reason: retry.reason, rejected: retry.removed[0]?.rawContent ?? "" } : undefined);
      if (retry) rewriteDraftsRef.current.delete(retry.msgId);
      if (isVnChapterGone(session.id, chapterIndex)) return;
      if (dropped()) { rebuildFrames(); return; }
      const now = new Map(loadVnMessages(session.id).map((m) => [m.id, m.rawContent]));
      if (retry?.removed.some((m) => now.has(m.id) && now.get(m.id) !== m.rawContent)) {
        rebuildFrames();
        setPendingReplace({ result, removed: retry.removed });
        return;
      }
      await commitReply(result, baseFrames, retry?.removed ?? []);
    } catch (err) {
      console.error("VN generation error:", err);
      if (retry) {
        // 沒重寫成：原本那幾段還在
        rebuildFrames();
      } else if (baseFrames.length === 0) {
        setWaitingForInput(true);
      }
      setHideDialogue(false);
      setReplyFailure({ reason: explainRequestFailure(err), retryMsgId: retry?.msgId });
    } finally {
      releaseWriting();
      release();
      endVnReply(replyKey);
    }
  }, [characterId, chapterIndex, session.id, replyKey, commitReply]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Submit user input ──
  const handleSubmit = useCallback(async (text: string, type: "dialogue" | "narration" | "choice") => {
    if (!text.trim() || isGenerating || isArchived) return;
    await withReplyTurn(async (release) => {
    if (isVnChapterGone(session.id, chapterIndex)) { release(); return; }

    // Package and save user message
    const packaged = packageUserInput(text.trim(), type, { speaker: userName });
    const userMsg = pushVnMessage({
      sessionId: session.id,
      role: "user",
      rawContent: packaged,
      chapterIndex,
    });

    // Update start message ID if this is the first message
    updateChapterStartMessageId(session.id, chapterIndex, userMsg.id);

    // Parse user's frames and add to display
    const userParsed = parseVnResponse(packaged);
    const userFrames = tagFramesWithMessage(userParsed.frames, userMsg);
    const newFrames = [...allFrames, ...userFrames];
    setAllFrames(newFrames);

    // Show user's last frame in dialogue box while generating
    if (userFrames.length > 0) {
      const lastUserFrameIdx = newFrames.length - 1;
      setFrameIdx(lastUserFrameIdx);
      const f = newFrames[lastUserFrameIdx];
      if (f.bg) setCurrentScene(f.bg);
      if (f.sprite) setCurrentSprite(f.sprite);
      stopTyping();
      setDisplayedText(getTypingSourceText(f));
    }

    await requestReply(newFrames, release);
    });
  }, [allFrames, chapterIndex, isGenerating, isArchived, session.id, withReplyTurn, requestReply, stopTyping, getTypingSourceText, userName]);

  // Add text to pending
  const handleTextSubmit = useCallback(() => {
    if (!inputText.trim()) return;
    setPendingActions((prev) => [...prev, { type: inputMode, text: inputText.trim() }]);
    setInputText("");
  }, [inputText, inputMode, setInputText, setPendingActions]);

  // Choice sends immediately (no accumulation)
  const handleChoiceSelect = useCallback((choice: string) => {
    handleSubmit(choice, "choice");
  }, [handleSubmit]);

  // Scene switch: visual transition + add to pending
  const handleSceneSwitch = useCallback((sceneName: string) => {
    setShowScenePicker(false);
    if (!sceneAssets[sceneName]) {
      void resolveVnAssetMap([sceneName], "scene", characterId).then((sceneMap) => {
        if (Object.keys(sceneMap).length > 0) {
          setSceneAssets((prev) => ({ ...prev, ...sceneMap }));
        }
      });
    }
    if (sceneName !== currentScene) {
      setCurrentScene(sceneName);
    }
    setPendingActions((prev) => [...prev, { type: "scene_switch" as const, text: sceneName }]);
  }, [sceneAssets, characterId, currentScene, setPendingActions]);

  // Remove a pending action
  const handleRemovePending = useCallback((index: number) => {
    setPendingActions((prev) => prev.filter((_, i) => i !== index));
    // 拿掉的是切景：畫面換回前一個場景
    if (pendingActions[index]?.type !== "scene_switch") return;
    const earlier = pendingActions.filter((a, i) => i !== index && a.type === "scene_switch").at(-1);
    setCurrentScene(earlier?.text ?? latestLook(allFrames).bg);
  }, [pendingActions, allFrames, setPendingActions]);

  // Send all pending actions as one message
  const handleSendAll = useCallback(async () => {
    if (pendingActions.length === 0 || isGenerating || isArchived) return;
    await withReplyTurn(async (release) => {
    if (isVnChapterGone(session.id, chapterIndex)) { release(); return; }
    const packaged = packageMultiActions(pendingActions, userName);
    // 只拿掉送出去的這幾句（等別的分頁時可能又排了新的）
    setPendingActions((prev) => prev.filter((a) => !pendingActions.includes(a)));
    // Reuse handleSubmit-like logic but with pre-packaged content
    const userMsg = pushVnMessage({
      sessionId: session.id,
      role: "user",
      rawContent: packaged,
      chapterIndex,
    });
    updateChapterStartMessageId(session.id, chapterIndex, userMsg.id);

    const userParsed = parseVnResponse(packaged);
    const userTextFrames = tagFramesWithMessage(userParsed.frames, userMsg).filter((f) => f.text);
    const newFrames = [...allFrames, ...userTextFrames];
    setAllFrames(newFrames);

    // Play user frames from first, then hold on last
    if (userTextFrames.length > 0) {
      const firstIdx = allFrames.length;
      setFrameIdx(firstIdx);
      const f = userTextFrames[0];
      if (f.bg) setCurrentScene(f.bg);
      if (f.sprite) setCurrentSprite(f.sprite);
      if (userTextFrames.length === 1) {
        // Single frame — show statically
        stopTyping();
        setDisplayedText(getTypingSourceText(f));
      } else {
        startTyping(getTypingSourceText(f));
      }
    }

    await requestReply(newFrames, release);
    });
  }, [pendingActions, userName, isGenerating, isArchived, allFrames, chapterIndex, session.id, withReplyTurn, requestReply, startTyping, stopTyping, getTypingSourceText]);

  // ── History message actions ──
  /** 寫完回應才重畫時，手上的排隊清單可能是舊的 */
  const pendingRef = useRef(pendingActions);
  pendingRef.current = pendingActions;
  const rebuildFrames = useCallback((hidden?: Set<string>) => {
    const msgs = loadVnMessagesForChapter(session.id, chapterIndex).filter((m) => !hidden?.has(m.id));
    const { frames, lastOptions } = buildFramesFromMessages(msgs);
    setAllFrames(frames);
    setReplyFailure(null);
    setCurrentOptions(lastOptions);
    stopTyping();
    // 刪掉的場景和人物不留在畫面上；排著還沒送的切景照舊
    const look = latestLook(frames);
    setCurrentScene(pendingRef.current.filter((a) => a.type === "scene_switch").at(-1)?.text ?? look.bg);
    setCurrentSprite(look.sprite);
    if (frames.length > 0) {
      let idx = frames.length - 1;
      while (idx > 0 && !frames[idx].text) idx--;
      setFrameIdx(idx);
      setDisplayedText(getTypingSourceText(frames[idx]));
      setWaitingForInput(false);
    } else {
      setWaitingForInput(true);
    }
    return { frames, lastOptions };
  }, [session.id, chapterIndex, stopTyping, getTypingSourceText]);

  // 寫到一半離開又回來：那次寫完時換上新內容
  const wasGeneratingRef = useRef(isGenerating);
  useEffect(() => {
    const finished = wasGeneratingRef.current && !isGenerating;
    wasGeneratingRef.current = isGenerating;
    if (!finished) return;
    if (!ownReplyRef.current) rebuildFrames();
    ownReplyRef.current = false;
  }, [isGenerating, rebuildFrames]);

  const handleMsgDelete = useCallback((msgId: string) => {
    deleteVnMessage(msgId);
    setCtxMenuMsgId(null);
    rebuildFrames();
  }, [rebuildFrames]);

  const handleMsgDeleteFrom = useCallback((msgId: string) => {
    deleteVnMessagesFrom(session.id, msgId);
    setCtxMenuMsgId(null);
    rebuildFrames();
  }, [session.id, rebuildFrames]);

  const handleMsgEditStart = useCallback((msg: VnMessage) => {
    setEditingMsgId(msg.id);
    const parts = splitVnEdit(msg.rawContent);
    setEditingTexts(parts.length ? parts.map((part) => part.text) : [msg.rawContent]);
    setCtxMenuMsgId(null);
  }, []);

  const closeMsgEdit = () => { setEditingMsgId(null); setEditingTexts([]); };

  const handleMsgEditSave = () => {
    // 全部清空不儲存，編輯框留著
    if (!editingTexts.some((text) => text.trim())) return;
    const msg = historyMessages.find((m) => m.id === editingMsgId);
    if (msg) {
      editVnMessage(msg.id, splitVnEdit(msg.rawContent).length ? joinVnEdit(msg.rawContent, editingTexts) : editingTexts[0].trim());
      rebuildFrames();
    }
    closeMsgEdit();
  };

  const handleMsgRetry = useCallback((msgId: string, reason = "") => {
    const msgs = loadVnMessagesForChapter(session.id, chapterIndex);
    const msgIdx = msgs.findIndex((m) => m.id === msgId);
    if (isGenerating || msgIdx === -1 || msgs[msgIdx].role !== "assistant") return;
    setCtxMenuMsgId(null);
    setHistoryOpen(false);
    void withReplyTurn((release) => {
      const removed = loadVnMessagesFrom(session.id, msgId);
      return requestReply(rebuildFrames(new Set(removed.map((m) => m.id))).frames, release, { msgId, removed, reason });
    });
  }, [session.id, chapterIndex, isGenerating, rebuildFrames, withReplyTurn, requestReply]);

  const confirmPendingReplace = () => {
    if (!pendingReplace) return;
    const { result, removed } = pendingReplace;
    setPendingReplace(null);
    if (isVnChapterGone(session.id, chapterIndex)) return;
    void commitReply(result, rebuildFrames(new Set(removed.map((m) => m.id))).frames, removed);
  };

  /** 會刪掉東西的先問；重試最後一段不會動到別段，直接重寫 */
  const askMsgAction = (kind: "message" | "from" | "retry", msgId: string, /** 選了「說哪裡不對」：只重寫最後一段也開視窗 */ why = false) => {
    setCtxMenuMsgId(null);
    const ids = kind === "message" ? [msgId] : loadVnMessagesFrom(session.id, msgId).map((m) => m.id);
    if (kind === "retry" && ids.length <= 1 && !why) { handleMsgRetry(msgId); return; }
    setRewriteReason(kind === "retry" ? rewriteDraftsRef.current.get(msgId) ?? "" : "");
    setPendingDelete({ kind, id: msgId, count: ids.length, ids });
  };

  const confirmPendingDelete = () => {
    if (!pendingDelete) return;
    const { kind, id, ids } = pendingDelete, reason = rewriteReason.trim();
    // 視窗開著時又多了內容：不跟著刪，照新的則數再問一次
    if (kind === "from" || kind === "retry") {
      const now = loadVnMessagesFrom(session.id, id).map((m) => m.id);
      if (now.some((item) => !ids?.includes(item))) {
        setPendingDelete({ kind, id, count: now.length, ids: now, changed: true });
        return;
      }
    }
    setPendingDelete(null);
    if (kind === "message") handleMsgDelete(id);
    else if (kind === "from") handleMsgDeleteFrom(id);
    else if (kind === "retry") {
      if (reason) rewriteDraftsRef.current.set(id, reason); else rewriteDraftsRef.current.delete(id);
      handleMsgRetry(id, reason);
    }
    else handleDeleteBeat(id);
  };

  const longPressYRef = useRef(0);
  const longPressXRef = useRef(0);
  const vnShellRef = useRef<HTMLDivElement>(null);
  const handleMsgLongPressStart = useCallback((msgId: string, x: number, y: number) => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
    longPressXRef.current = x;
    longPressYRef.current = y;
    longPressTimer.current = setTimeout(() => { setCtxMenuMsgId(msgId); setCtxMenuX(longPressXRef.current); setCtxMenuY(longPressYRef.current); longPressTimer.current = null; }, 500);
  }, []);

  const handleMsgLongPressEnd = useCallback(() => {
    if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
  }, []);

  // ── Beats ──
  const beats = currentChapter?.beats ?? [];
  const activeBeatIdx = currentChapter?.activeBeatIndex ?? 0;

  const handleAddBeat = useCallback(() => {
    if (!editingBeatTitle.trim()) return;
    const beat: VnBeat = {
      id: `beat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: editingBeatTitle.trim(),
      description: editingBeatDesc.trim() || undefined,
    };
    const newBeats = [...beats, beat];
    updateChapterBeats(session.id, chapterIndex, newBeats);
    setEditingBeatTitle("");
    setEditingBeatDesc("");
    forceUpdate((n) => n + 1);
  }, [editingBeatTitle, editingBeatDesc, beats, session.id, chapterIndex]);

  const handleDeleteBeat = useCallback((beatId: string) => {
    const newBeats = beats.filter((b) => b.id !== beatId);
    updateChapterBeats(session.id, chapterIndex, newBeats);
    // 刪掉前面的節點時，選中的還是原來那一個
    const at = beats.findIndex((b) => b.id === beatId);
    const next = Math.max(0, Math.min(at >= 0 && at < activeBeatIdx ? activeBeatIdx - 1 : activeBeatIdx, newBeats.length - 1));
    if (next !== activeBeatIdx) setActiveBeatIndex(session.id, chapterIndex, next);
    forceUpdate((n) => n + 1);
  }, [beats, session.id, chapterIndex, activeBeatIdx]);

  const handleSetActiveBeat = useCallback((idx: number) => {
    setActiveBeatIndex(session.id, chapterIndex, idx);
    forceUpdate((n) => n + 1);
  }, [session.id, chapterIndex]);

  // ── Derived ──
  const history = allFrames.slice(0, frameIdx + 1);
  const historyMessages = useMemo(() => loadVnMessagesForChapter(session.id, chapterIndex), [session.id, chapterIndex, allFrames, isGenerating]); // re-derive when frames change
  const isNarration = !frame?.speaker;
  const awaitingReply = isAwaitingVnReply(historyMessages) && !allFrames.slice(frameIdx + 1).some((f) => f.text);
  const replyNotice = !isGenerating && !isArchived && !isReplaying && (replyFailure || awaitingReply) ? (
    <div className="vn-reply-failed" role="alert" onClick={(e) => e.stopPropagation()}>
      <p>{replyFailure ? `這次沒寫出來：${replyFailure.reason}` : "這句還沒有回應。"}</p>
      <p>{replyFailure?.retryMsgId ? "原本那段還在。" : "你寫的已經留著，再試不會重複送出。"}</p>
      <button type="button" className="vn-option-btn" onClick={() => {
        const failedId = replyFailure?.retryMsgId, reason = failedId && rewriteDraftsRef.current.get(failedId);
        if (failedId && reason) handleMsgRetry(failedId, reason);
        else if (failedId) askMsgAction("retry", failedId);
        else void withReplyTurn((release) => requestReply(allFrames, release));
      }}>再試一次</button>
    </div>
  ) : null;
  const renderedSceneUrl = renderedScene ? sceneAssets[renderedScene] : "";
  const canUseRenderedSceneImage = renderedSceneUrl ? assetLoadStatus[renderedSceneUrl] === "ready" : true;
  const sceneStyle = resolveSceneBg(renderedScene, canUseRenderedSceneImage);
  const spriteStyle = resolveSpriteBg(currentSprite);
  const sceneVisualReady = !currentScene || Boolean(renderedScene);
  const sceneLayout = renderedScene ? getVnSceneLayout(renderedScene, characterId) : {};
  const spriteLayout = currentSprite ? getVnSpriteLayout(currentSprite, characterId) : {};
  /** 有真的立繪圖才算有；名稱對不到圖時照沒有立繪的樣子（台詞旁放頭像） */
  const spriteUrl = currentSprite ? spriteAssets[currentSprite] ?? "" : "";
  const toneSceneUrl = renderedSceneUrl && canUseRenderedSceneImage ? renderedSceneUrl : "";
  const toneKey = JSON.stringify([sceneLayout, spriteLayout]);
  useEffect(() => {
    if (!toneSceneUrl) { setTones(null); return; }
    let cancelled = false;
    const box = vnShellRef.current;
    const [scene, sprite] = JSON.parse(toneKey);
    readVnTones(toneSceneUrl, scene, spriteUrl, sprite, box?.clientWidth || 402, box?.clientHeight || 874)
      .then((next) => { if (!cancelled) setTones(next); })
      .catch(() => { if (!cancelled) setTones(null); });
    return () => { cancelled = true; };
  }, [toneSceneUrl, spriteUrl, toneKey]);
  const placeName = currentScene ? findVnScene(availableScenes, currentScene)?.name ?? currentScene : "";
  const renderName = (name: string, role?: VnMessage["role"]) => {
    // 角色和使用者可能同名：先看這句是誰送出的
    const avatar = role !== "user" && name === characterName ? character?.avatar : name === userName ? userIdentity?.avatarUrl : undefined;
    return <div className="vn-name">{!spriteUrl && <VnAvatar src={avatar || undefined} name={name} />}{name}</div>;
  };
  const showLine = (text: string, target: VnFrame) => {
    const full = getTypingSourceText(target);
    return target.speaker && full === target.text ? breakVnLine(text, full) : text;
  };
  const currentDialogueText = frame?.speaker ? (isTyping ? displayedText : frame.text) : displayedText;
  const replayDialogueText = replayFrame?.speaker ? (isTyping ? displayedText : replayFrame.text) : displayedText;
  const renderFrameVoiceButton = (targetFrame: VnFrame | null | undefined) => {
    const key = getFrameVoiceKey(targetFrame);
    // 旁白幀（無 speaker）不提供配音按鈕
    if (!targetFrame || !key || !targetFrame.speaker || targetFrame.sourceRole !== "assistant" || !targetFrame.text.trim()) return null;
    const speechText = getTypingSourceText(targetFrame).trim();
    const hasCurrentAudio = Boolean(
      targetFrame.voiceAudio?.audioDataUrl &&
      targetFrame.voiceAudio.synthesizedFromText === speechText,
    );
    const busy = voiceBusyKey === key;
    const playing = voicePlayingKey === key;
    return (
      <button
        type="button"
        className="vn-frame-voice-btn"
        data-ready={hasCurrentAudio ? "true" : undefined}
        data-playing={playing ? "true" : undefined}
        aria-label={hasCurrentAudio ? "播放語音" : "合成語音"}
        title={hasCurrentAudio ? "播放語音" : "合成語音"}
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation();
          unlockAudioPlayback();
          void synthesizeFrameVoice(targetFrame, { play: true, alertOnMissingConfig: true });
        }}
      >
        {busy ? <Loader2 className="vn-frame-voice-spin" size={15} strokeWidth={1.2} /> : <VoiceIcon />}
      </button>
    );
  };

  return (
    <div className="vn-shell" ref={vnShellRef} data-vn-theme={vnTheme || "default"} data-top={tones?.top} data-bottom={tones?.bottom} onClick={() => {
      if (showMenu || historyOpen || showArchiveConfirm || showReplayConfirm || showScenePicker || showBeatsPanel) return;
      if (isReplaying) { advanceReplay(); return; }
      if (waitingForInput && !isArchived) { setWaitingForInput(false); return; }
      if (!hideDialogue) advance();
    }}>
      <div className="motion-curtain" data-way="sides" aria-hidden="true" />
      {/* ── Scene Background（原樣顯示，不壓暗） ── */}
      <VnFadeLayers
        className="vn-scene"
        layerKey={renderedScene ? `${renderedScene}|${toneSceneUrl ? 1 : 0}` : ""}
        style={{ ...sceneStyle,
          backgroundPosition: "center center",
          transform: `translate(${(sceneLayout.x ?? 50) - 50}%, ${(sceneLayout.y ?? 50) - 50}%) scale(${(sceneLayout.scale ?? 100) / 100})`,
        }}
      />
      {currentScene && !sceneVisualReady && (
        <div className="vn-scene-loading" aria-hidden="true">
          <span>場景載入中</span>
        </div>
      )}

      {/* ── Character Sprite ── */}
      <VnFadeLayers
        className="vn-sprite"
        layerKey={sceneVisualReady ? spriteUrl && currentSprite : ""}
        hold={520}
        style={{ ...spriteStyle,
          transform: `translate(${(spriteLayout.x ?? 50) - 50}%, ${(spriteLayout.y ?? 100) - 100}%) scale(${(spriteLayout.scale ?? 100) / 100})`,
        }}
      />

      {/* ── Top Bar ── */}
      {tones && <div className="vn-top-mist" aria-hidden="true" style={{ opacity: tones.mist }} />}
      <div className="vn-topbar" onClick={(e) => e.stopPropagation()}>
        <div className="vn-topbar-safe-area" />
        <div className="vn-topbar-content">
          <button type="button" className="vn-topbar-btn" onClick={onClose} aria-label="返回"><BackIcon /></button>
          <div className="vn-title">漫卷</div>
          <button type="button" className="vn-topbar-btn" onClick={() => setShowMenu((open) => !open)} aria-label="更多" aria-expanded={showMenu}><MoreIcon /></button>
        </div>
        <p className="vn-place" style={{ "--vn-busy": tones?.mist ?? 0 } as CSSProperties}>{currentChapter?.title}{placeName && <><span aria-hidden="true">・</span>{placeName}</>}</p>
      </div>
      {showMenu && (
        <div className="vn-menu-layer" onClick={(e) => { e.stopPropagation(); setShowMenu(false); }}>
          <div className="vn-menu">
            {(waitingForInput || isReplaying) && (
              <button type="button" onClick={() => setHistoryOpen(true)} title="回顧"><ReviewIcon />回顧</button>
            )}
            {!isArchived && <button type="button" onClick={() => setShowBeatsPanel(true)} title="情節控制"><ListOrdered size={16} strokeWidth={1.2} />情節控制</button>}
            {!isArchived && <button type="button" onClick={() => setShowScenePicker(true)} title="切換場景"><MapPin size={16} strokeWidth={1.2} />切換場景</button>}
            <button type="button" onClick={(e) => { e.stopPropagation(); handleVoiceToggle(); }} title={voiceAutoEnabled ? "關閉語音" : "開啟語音"}
              aria-pressed={voiceAutoEnabled} aria-label={voiceAutoEnabled ? "關閉漫卷語音" : "開啟漫卷語音"}>
              <VoiceIcon />自動語音<small>{voiceAutoEnabled ? "開" : "關"}</small>
            </button>
            {!isArchived && <button type="button" onClick={() => setShowArchiveConfirm(true)} title="歸檔章節"><Archive size={16} strokeWidth={1.2} />歸檔章節</button>}
          </div>
        </div>
      )}

      {/* ── Dialogue Box: replay / playing / input ── */}
      {!showArchiveConfirm && !showReplayConfirm && assetsReady && sceneVisualReady && (isReplaying ? replayFrame : (frame || (waitingForInput && !isArchived) || isGenerating)) && (
        <div
          className={`vn-dialogue ${hideDialogue && !waitingForInput && !isReplaying ? "vn-dialogue-hidden" : ""}`}
          data-input={!isReplaying && waitingForInput ? "true" : undefined}
        >
          <div className="vn-dialogue-inner" onMouseDown={steadyTap.onMouseDown} onClick={(e) => { steadyTap.onClick(e); if (waitingForInput && !isReplaying) e.stopPropagation(); }}>
            {/* ── Replay mode ── */}
            {isReplaying && replayFrame && (
              <>
                {renderFrameVoiceButton(replayFrame)}
                {replayFrame.speaker && renderName(replayFrame.speaker, replayFrame.sourceRole)}
                <div className={`vn-text ${!replayFrame.speaker ? "vn-text-narration" : ""}`}>
                  {replayFrame.speaker && bilingualTranslationEnabled ? (
                    <BilingualTextBlock text={showLine(replayDialogueText, replayFrame)} mode="plain" defaultExpanded={defaultTranslationExpanded} />
                  ) : (
                    showLine(replayDialogueText, replayFrame)
                  )}
                </div>
                {!isTyping && (
                  <div className="vn-advance" data-next="true" aria-hidden="true" />
                )}
              </>
            )}

            {/* ── Normal playing mode ── */}
            {!isReplaying && !waitingForInput && frame && (
              <>
                {renderFrameVoiceButton(frame)}
                {frame.speaker && renderName(frame.speaker, frame.sourceRole)}
                <div className={`vn-text ${isNarration ? "vn-text-narration" : ""}`}>
                  {frame.speaker && bilingualTranslationEnabled ? (
                    <BilingualTextBlock text={showLine(currentDialogueText, frame)} mode="plain" defaultExpanded={defaultTranslationExpanded} />
                  ) : (
                    showLine(currentDialogueText, frame)
                  )}
                </div>
                {replyNotice}
                {!isTyping && !isGenerating && (
                  <div className="vn-advance" data-next="true" aria-hidden="true" />
                )}
                {isGenerating && (
                  <div className="vn-advance" data-writing="true" role="status">寫作中…</div>
                )}
              </>
            )}

            {/* 只送了切景、還沒有任何一句可顯示 */}
            {!isReplaying && !waitingForInput && !frame && isGenerating && (
              <div className="vn-advance" data-writing="true" role="status">寫作中…</div>
            )}

            {/* ── Input mode ── */}
            {!isReplaying && waitingForInput && !isGenerating && !isArchived && (
              <>
                {renderName(userName, "user")}
                {replyNotice}

                {/* Choices from AI */}
                {currentOptions && currentOptions.choices.length > 0 && pendingActions.length === 0 && (
                  <div className="vn-options">
                    {currentOptions.choices.map((choice, i) => (
                      <button key={i} className="vn-option-btn" onClick={() => handleChoiceSelect(choice)}>
                        {choice}
                      </button>
                    ))}
                  </div>
                )}

                {/* Pending actions list */}
                {pendingActions.length > 0 && (
                  <div className="vn-pending">
                    {pendingActions.map((a, i) => (
                      <div key={i} className="vn-pending-item" data-type={a.type}>
                        <span className="vn-pending-tag">
                          {a.type === "dialogue" ? "對話" : a.type === "narration" ? "旁白" : "場景"}
                        </span>
                        <span className="vn-pending-text">{a.text}</span>
                        <button className="vn-pending-del" aria-label="移除" onClick={() => handleRemovePending(i)}><X size={15} strokeWidth={1.2} /></button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Mode toggle + text input */}
                <div className="vn-input-mode">
                  <button
                    className="vn-mode-btn"
                    data-active={inputMode === "dialogue" ? "true" : undefined}
                    onClick={() => setInputMode("dialogue")}
                  >
                    <span>對話</span>
                  </button>
                  <button
                    className="vn-mode-btn"
                    data-active={inputMode === "narration" ? "true" : undefined}
                    onClick={() => setInputMode("narration")}
                  >
                    <span>旁白</span>
                  </button>
                </div>
                <div className="vn-input-row">
                  <textarea
                    ref={inputRef}
                    className="vn-input-field"
                    placeholder={inputMode === "dialogue" ? "說些什麼…" : "描述一個動作或場景…"}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={(e) => {}}
                    rows={1}
                  />
                  <button className="vn-send-btn" disabled={!inputText.trim()} onClick={handleTextSubmit} title="新增" aria-label="新增">
                    <Plus size={19} strokeWidth={1.2} />
                  </button>
                  <button
                    className="vn-send-btn"
                    disabled={pendingActions.length === 0}
                    onClick={handleSendAll}
                    title="傳送"
                    aria-label="傳送"
                  >
                    <Send size={18} strokeWidth={1.2} />
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Control Bar ── */}
      {!showArchiveConfirm && !waitingForInput && !isReplaying && (
        <div className="vn-controls" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="vn-ctrl-btn" onClick={() => setHistoryOpen(true)} title="回顧"><ReviewIcon /><span>回顧</span></button>
          <button type="button" className="vn-ctrl-btn" onClick={() => setAutoMode(!autoMode)} data-active={autoMode ? "true" : undefined} aria-pressed={autoMode} title="自動">
            {autoMode ? <PauseIcon /> : <PlayIcon />}<span>自動</span>
          </button>
          <button type="button" className="vn-ctrl-btn" onClick={() => setHideDialogue(!hideDialogue)} data-active={hideDialogue ? "true" : undefined} aria-pressed={hideDialogue} title="隱藏">
            {hideDialogue ? <ShowIcon /> : <HideIcon />}<span>隱藏</span>
          </button>
          <button type="button" className="vn-ctrl-btn" onClick={() => setShowReplayConfirm(true)} title="回放"><ReplayIcon /><span>回放</span></button>
        </div>
      )}

      {/* ── History Panel (message-level) ── */}
      {historyOpen && (
        <div className="vn-history-overlay" onClick={() => { setHistoryOpen(false); setCtxMenuMsgId(null); }}>
          <div className="vn-history-panel" onClick={(e) => { e.stopPropagation(); setCtxMenuMsgId(null); }}>
            <button className="vn-history-close" aria-label="關閉" onClick={() => setHistoryOpen(false)}>
              <ArrowRight size={20} strokeWidth={1.2} />
            </button>
            <div className="vn-panel-title">回顧</div>
            {historyMessages.map((msg) => {
              // Parse for display preview
              const parsed = parseVnResponse(msg.rawContent);
              const frames = parsed.frames.filter((f) => f.text);
              // 使用者的舊訊息照當時寫的名字署名，換身分後不改
              const roleLabel = msg.role === "user" ? frames.find((f) => f.speaker)?.speaker ?? userName : msg.role === "assistant" ? characterName : "系統";

              return (
                <div
                  key={msg.id}
                  className="vn-history-msg"
                  data-role={msg.role}
                  onPointerDown={(e) => handleMsgLongPressStart(msg.id, e.clientX, e.clientY)}
                  onPointerUp={handleMsgLongPressEnd}
                  onPointerLeave={handleMsgLongPressEnd}
                  onContextMenu={(e) => { e.preventDefault(); setCtxMenuX(e.clientX); setCtxMenuY(e.clientY); setCtxMenuMsgId(msg.id); }}
                >
                  <div className="vn-history-msg-role">{roleLabel}</div>
                  {editingMsgId === msg.id ? (
                    <div className="vn-history-msg-edit">
                      {editingTexts.map((text, i) => {
                        const speaker = splitVnEdit(msg.rawContent)[i]?.speaker;
                        return (
                          <label key={i}>
                            {speaker && <span className="vn-hmsg-speaker">{speaker}</span>}
                            <textarea
                              autoFocus={i === 0}
                              aria-label={speaker ? `${speaker}說的話` : "旁白"}
                              rows={Math.min(8, Math.max(2, Math.ceil(text.length / 14)))}
                              value={text}
                              onChange={(e) => { const value = e.target.value; setEditingTexts((prev) => prev.map((item, k) => (k === i ? value : item))); }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); handleMsgEditSave(); }
                                if (e.key === "Escape") closeMsgEdit();
                              }}
                            />
                          </label>
                        );
                      })}
                      <div className="vn-history-msg-edit-actions">
                        <button className="vn-history-msg-edit-btn" onClick={closeMsgEdit}>取消</button>
                        <button className="vn-history-msg-edit-btn" data-save="true" disabled={!editingTexts.some((text) => text.trim())} onClick={handleMsgEditSave}>儲存</button>
                      </div>
                    </div>
                  ) : (
                    <div className="vn-history-msg-text">
                      {frames.length > 0 ? frames.map((f, fi) => (
                        <div key={fi} className={f.speaker ? "vn-hmsg-dialogue" : "vn-hmsg-narration"}>
                          {f.speaker && f.speaker !== roleLabel && <span className="vn-hmsg-speaker">{f.speaker}</span>}
                          {f.speaker && bilingualTranslationEnabled ? (
                            <div className="vn-hmsg-bilingual">
                              <BilingualTextBlock text={f.text} mode="plain" defaultExpanded={defaultTranslationExpanded} />
                            </div>
                          ) : (
                            <span>{f.text}</span>
                          )}
                        </div>
                      )) : msg.rawContent.slice(0, 100)}
                    </div>
                  )}
                  {ctxMenuMsgId === msg.id && editingMsgId !== msg.id && (() => {
                    const menu = (
                      <div className="vn-ctx-menu" style={{ left: `clamp(var(--vn-menu-half), ${ctxMenuX}px, calc(100vw - var(--vn-menu-half)))`, top: `min(${ctxMenuY}px, calc(100dvh - 140px))`, transform: "translateX(-50%)" }} onClick={(e) => e.stopPropagation()}>
                        <button className="vn-ctx-btn" onClick={() => handleMsgEditStart(msg)}>編輯</button>
                        {msg.role === "assistant" && (
                          <button className="vn-ctx-btn vn-ctx-btn-danger" onClick={() => askMsgAction("retry", msg.id)}>重試</button>
                        )}
                        {msg.role === "assistant" && (
                          <button className="vn-ctx-btn vn-ctx-btn-danger" onClick={() => askMsgAction("retry", msg.id, true)}>說哪裡不對</button>
                        )}
                        <button className="vn-ctx-btn vn-ctx-btn-danger" onClick={() => askMsgAction("message", msg.id)}>刪除</button>
                        <button className="vn-ctx-btn vn-ctx-btn-danger" onClick={() => askMsgAction("from", msg.id)}>刪除以下</button>
                      </div>
                    );
                    return vnShellRef.current ? createPortal(menu, vnShellRef.current) : menu;
                  })()}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Scene Picker Panel ── */}
      {showScenePicker && (
        <div className="vn-history-overlay" onClick={() => setShowScenePicker(false)}>
          <div className="vn-scene-picker" onClick={(e) => e.stopPropagation()}>
            <button className="vn-history-close" aria-label="關閉" onClick={() => setShowScenePicker(false)}>
              <ArrowRight size={20} strokeWidth={1.2} />
            </button>
            <div className="vn-scene-picker-title">切換場景</div>
            {availableScenes.length === 0 ? (
              <div className="vn-scene-picker-empty">暫無場景，請在資源庫中新增</div>
            ) : (
              availableScenes.map((scene) => (
                <button
                  key={scene.id}
                  className="vn-scene-picker-item"
                  data-active={findVnScene(availableScenes, currentScene)?.id === scene.id ? "true" : undefined}
                  onClick={() => handleSceneSwitch(scene.name)}
                >
                  <div className="vn-scene-picker-dot" />
                  <span className="vn-scene-picker-name">{scene.name}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* ── Beats Panel ── */}
      {showBeatsPanel && (
        <div className="vn-history-overlay" onClick={() => setShowBeatsPanel(false)}>
          <div className="vn-beats-panel" onClick={(e) => e.stopPropagation()}>
            <button className="vn-history-close" aria-label="關閉" onClick={() => setShowBeatsPanel(false)}>
              <ArrowRight size={20} strokeWidth={1.2} />
            </button>
            <div className="vn-beats-title">情節控制</div>
            {beats.length > 0 && (
              <div className="vn-beat-progress">
                {beats.filter((_, i) => i < activeBeatIdx).length}/{beats.length} 已完成
              </div>
            )}

            {/* Beat list */}
            {beats.map((beat, i) => (
              <div
                key={beat.id}
                className="vn-beat-item"
                data-active={i === activeBeatIdx ? "true" : undefined}
                data-done={i < activeBeatIdx ? "true" : undefined}
                onClick={() => handleSetActiveBeat(i)}
              >
                <div className="vn-beat-marker">
                  {i < activeBeatIdx ? "✓" : i === activeBeatIdx ? <ChevronRight size={12} strokeWidth={1.3} /> : i + 1}
                </div>
                <div className="vn-beat-body">
                  <div className="vn-beat-name">{beat.title}</div>
                  {beat.description && <div className="vn-beat-desc">{beat.description}</div>}
                </div>
                <button className="vn-beat-del" aria-label="刪除節點" onClick={(e) => { e.stopPropagation(); setPendingDelete({ kind: "beat", id: beat.id, count: 1 }); }}>
                  <Trash2 size={16} strokeWidth={1.2} />
                </button>
              </div>
            ))}

            {/* Add new beat */}
            <div className="vn-beat-add">
              <input
                className="vn-beat-input"
                placeholder="節點名稱"
                value={editingBeatTitle}
                onChange={(e) => setEditingBeatTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) handleAddBeat(); }}
              />
              <input
                className="vn-beat-input"
                placeholder="描述（可選）"
                value={editingBeatDesc}
                onChange={(e) => setEditingBeatDesc(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) handleAddBeat(); }}
              />
              <button className="vn-beat-add-btn" onClick={handleAddBeat} disabled={!editingBeatTitle.trim()}>
                <Plus size={15} strokeWidth={1.2} /> 新增節點
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Delete Confirm ── */}
      {pendingDelete && (
        <div onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog
            dialogClassName={pendingDelete.kind === "retry" ? "rewrite-dialog" : undefined}
            title={{ message: "刪除這則？", from: "刪除這則和之後的內容？", retry: "重寫這段？", beat: "刪除這個節點？" }[pendingDelete.kind]}
            message={{
              message: "這則內容會被刪除，無法復原。",
              from: `${pendingDelete.changed ? "內容剛有變動。" : ""}共 ${pendingDelete.count} 則會被刪除，無法復原。`,
              retry: pendingDelete.count <= 1 ? "沒寫成就放回原本的。" : `${pendingDelete.changed ? "內容剛有變動。" : ""}這段和之後的內容共 ${pendingDelete.count} 則會被刪除再重寫，寫成後無法復原。`,
              beat: "節點的名稱和描述會被刪除，無法復原。",
            }[pendingDelete.kind]}
            icon={pendingDelete.kind === "retry" && pendingDelete.count <= 1 ? undefined : AlertCircle}
            variant={pendingDelete.kind === "retry" && pendingDelete.count <= 1 ? "default" : "danger"}
            confirmLabel={pendingDelete.kind !== "retry" ? "刪除" : pendingDelete.count <= 1 ? "重寫" : "刪除並重寫"}
            onConfirm={confirmPendingDelete}
            onCancel={() => setPendingDelete(null)}
          >
            {pendingDelete.kind === "retry" && <RewriteReason value={rewriteReason} onChange={setRewriteReason} persona={character?.persona} />}
          </ConfirmDialog>
        </div>
      )}

      {pendingReplace && (
        <div onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog
            title="換成新寫的？"
            message="等回應的時候，原本那段改過了。換掉的話，改過的內容和之後的內容會被刪除，無法復原。"
            icon={AlertCircle}
            variant="danger"
            confirmLabel="換成新寫的"
            cancelLabel="留著改過的"
            onConfirm={confirmPendingReplace}
            onCancel={() => setPendingReplace(null)}
          />
        </div>
      )}

      {/* ── Archive Confirm Screen ── */}
      {showArchiveConfirm && (
        <div className="vn-end" onClick={(e) => e.stopPropagation()}>
          <div className="vn-end-card" role="alertdialog" aria-label="歸檔章節">
            <div className="vn-end-line" />
            <div className="vn-end-text">
              {isArchiving ? "歸檔中…" : "是否決定完結該章節並歸檔？"}
            </div>
            <div className="vn-end-line" />
            {!isArchiving && (
              <div className="vn-end-actions">
                <button type="button" className="vn-end-btn" onClick={() => setShowArchiveConfirm(false)}>
                  返回
                </button>
                <button
                  type="button"
                  className="vn-end-btn"
                  data-primary="true"
                  onClick={async () => {
                    setIsArchiving(true);
                    archiveChapter(session.id, chapterIndex);
                    // Small delay so the user sees the archiving state
                    await new Promise((r) => setTimeout(r, 600));
                    if (!mountedRef.current) return;
                    setIsArchiving(false);
                    setShowArchiveConfirm(false);
                    onChapterEnd();
                  }}
                >
                  確認
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Replay Confirm Screen ── */}
      {showReplayConfirm && (
        <div className="vn-end" onClick={(e) => e.stopPropagation()}>
          <div className="vn-end-card" role="alertdialog" aria-label="章節回放">
          <div className="vn-end-line" />
          <div className="vn-end-text">是否確認章節回放？</div>
          <div className="vn-end-line" />
          <div className="vn-end-actions">
            <button className="vn-end-btn" onClick={() => setShowReplayConfirm(false)}>
              返回
            </button>
            <button
              className="vn-end-btn"
              data-primary="true"
              onClick={() => {
                setShowReplayConfirm(false);
                setAutoMode(false);
                setWaitingForInput(false);
                // Build replay frames from chapter messages
                const msgs = loadVnMessagesForChapter(session.id, chapterIndex);
                const { frames } = buildFramesFromMessages(msgs);
                // 只切景的幕也留著，回放到那裡照樣換景
                const start = frames.findIndex((f) => f.text);
                if (start < 0) {
                  setShowReplayConfirm(false);
                  return;
                }
                setReplayFrames(frames);
                setReplayIdx(start);
                setIsReplaying(true);
                // 從開頭的景開始，不沿用結尾的
                const look = latestLook(frames.slice(0, start + 1));
                setCurrentScene(look.bg);
                setCurrentSprite(look.sprite);
                startTyping(getTypingSourceText(frames[start]));
              }}
            >
              確認
            </button>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
