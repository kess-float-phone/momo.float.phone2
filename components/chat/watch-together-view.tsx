"use client";

// 一起看：貼影片連結，他陪你看、跟著字幕聊。和「共讀」（讀書）無關。
// 畫面開在私聊裡；下方小聊天條走同一個私聊（送出與回覆都交給 chat-room 的原路徑，這裡不另開引擎）。
// 只在畫面開著時才把「片名、播到哪、字幕」交給提示詞（lib/watch-together.ts 的即時狀態）。

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ImagePlus, Pause, Play, Send } from "lucide-react";
import type { ChatMessage } from "@/lib/chat-storage";
import { CallPhoto, CallSky, useCallSides } from "./call-sky";
import {
  buildWatchEmbedUrl,
  clearWatchSession,
  cuesAround,
  fmtWatchClock,
  loadWatchHistory,
  loadWatchSession,
  parseWatchUrl,
  patchWatchLive,
  recordWatchHistory,
  saveWatchSession,
  setWatchLive,
  watchCanonicalUrl,
  type WatchHistoryItem,
  type WatchInfoResponse,
  type WatchSession,
  type WatchTarget,
} from "@/lib/watch-together";

type Props = {
  chatSessionId: string;
  characterName: string;
  messages: ChatMessage[];
  isGenerating: boolean;
  /** 回傳 false 代表沒送出（例如他還在回） */
  onSendText: (text: string) => boolean;
  onSendImage: (dataUrl: string) => boolean;
  onClose: () => void;
};

const NO_CAPTION_HINT = "這支影片沒有字幕，他只知道片名和播到哪";
const SCREENSHOT_HINT = "網頁截不到影片畫面。想讓他看哪一幕，自己截圖後貼上或選圖傳給他。";

/** 縮到長邊 1280 的 JPEG，避免整張手機截圖塞進聊天紀錄。 */
async function fileToDataUrl(file: File): Promise<string> {
  const src = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("image"));
    el.src = src;
  });
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
  if (scale === 1 && file.size < 600_000) return src;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.82);
}

export function WatchTogetherView({ chatSessionId, characterName, messages, isGenerating, onSendText, onSendImage, onClose }: Props) {
  const [session, setSession] = useState<WatchSession | null>(() => loadWatchSession(chatSessionId));
  // 有上次的場次先不直接開播，讓使用者選接著看或換片
  const [resumed, setResumed] = useState(false);
  const [target, setTarget] = useState<WatchTarget | null>(null);
  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState("");
  const [info, setInfo] = useState<WatchInfoResponse | null>(null);
  const [infoState, setInfoState] = useState<"idle" | "loading" | "done" | "failed">("idle");
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [history, setHistory] = useState<WatchHistoryItem[]>([]);
  const [calibrate, setCalibrate] = useState("");
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  // 聊天室是天空就接同一片天空，放了自己的背景圖就用那張圖；使用者自己改過聊天外觀就照舊（styles/chat-call-art.css）
  const rootRef = useRef<HTMLDivElement>(null);
  const [art, setArt] = useState<"sky" | "photo" | null>(null);
  useLayoutEffect(() => {
    const room = rootRef.current?.closest<HTMLElement>("[data-room-art]")?.dataset.roomArt;
    setArt(room === "photo" ? "photo" : room === "" ? "sky" : null);
  }, []);
  useCallSides(rootRef, !!art);
  const posRef = useRef(0);
  const playingRef = useRef(false);
  const titleRef = useRef("");

  useEffect(() => { setHistory(loadWatchHistory().slice(0, 5)); }, []);

  const startTarget = useCallback((t: WatchTarget, startSec = t.startSec) => {
    setTarget({ ...t, startSec });
    posRef.current = startSec;
    setPos(startSec);
    setPlaying(false);
    playingRef.current = false;
    setInfo(null);
    setInfoState("loading");
    const base: WatchSession = { ...t, startSec, title: "", url: watchCanonicalUrl(t), startedAt: Date.now(), lastPosition: startSec };
    setSession(base);
    saveWatchSession(chatSessionId, base);
  }, [chatSessionId]);

  // 取片名與字幕（走自家 /api/watch；失敗就只用片名與位置）
  useEffect(() => {
    if (!target) return;
    const ctrl = new AbortController();
    const q = new URLSearchParams({ platform: target.platform, id: target.id, page: String(target.page) });
    fetch(`/api/watch?${q}`, { signal: ctrl.signal })
      .then((r) => (r.ok ? (r.json() as Promise<WatchInfoResponse>) : Promise.reject(new Error("bad"))))
      .then((data) => {
        setInfo(data);
        setInfoState("done");
        titleRef.current = data.title;
        const next: WatchSession = { ...target, title: data.title, url: watchCanonicalUrl(target), startedAt: Date.now(), lastPosition: posRef.current };
        saveWatchSession(chatSessionId, next);
        recordWatchHistory({ platform: target.platform, id: target.id, title: data.title || "（未知片名）", url: next.url, at: Date.now() });
      })
      .catch(() => { if (!ctrl.signal.aborted) setInfoState("failed"); });
    return () => ctrl.abort();
  }, [target, chatSessionId]);

  const hasCaptions = !!info && info.cues.length > 0;
  const estimated = target?.platform === "bilibili";

  // 把即時狀態交給提示詞；畫面關掉就清掉
  useEffect(() => {
    if (!target) return;
    setWatchLive({
      chatSessionId,
      platform: target.platform,
      title: info?.title ?? "",
      cues: info?.cues ?? [],
      hasCaptions,
      position: posRef.current,
      playing: playingRef.current,
      reportedAt: Date.now(),
      estimated,
    });
    return () => setWatchLive(null);
  }, [target, info, hasCaptions, estimated, chatSessionId]);

  const report = useCallback((position: number, isPlaying: boolean) => {
    posRef.current = position;
    playingRef.current = isPlaying;
    patchWatchLive({ position, playing: isPlaying, reportedAt: Date.now() });
  }, []);

  // YouTube：IFrame API 的 postMessage 回報 currentTime 與播放狀態
  useEffect(() => {
    if (target?.platform !== "youtube") return;
    const onMessage = (e: MessageEvent) => {
      if (!/^https:\/\/www\.youtube(-nocookie)?\.com$/.test(e.origin)) return;
      if (e.source !== iframeRef.current?.contentWindow) return;
      let data: { event?: string; info?: { currentTime?: number; playerState?: number } } | null = null;
      try { data = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      const i = data?.info;
      if (data?.event !== "infoDelivery" || !i) return;
      const t = typeof i.currentTime === "number" ? i.currentTime : posRef.current;
      const isPlaying = typeof i.playerState === "number" ? i.playerState === 1 : playingRef.current;
      report(t, isPlaying);
    };
    window.addEventListener("message", onMessage);
    // 播放器載入完才聽得到；重送幾次直到有回報
    const hello = window.setInterval(() => {
      iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "https://www.youtube.com");
    }, 1500);
    return () => { window.removeEventListener("message", onMessage); window.clearInterval(hello); };
  }, [target, report]);

  // 每秒更新畫面上的時間；Bilibili 播放器不對外回報位置，這裡用「按下播放後經過的時間」估算
  useEffect(() => {
    if (!target) return;
    const t = window.setInterval(() => {
      if (target.platform === "bilibili" && playingRef.current) report(posRef.current + 1, true);
      setPos(posRef.current);
    }, 1000);
    return () => window.clearInterval(t);
  }, [target, report]);

  // 定時與離開時記下播到哪，下次接著看
  useEffect(() => {
    if (!target) return;
    const save = () => {
      const cur = loadWatchSession(chatSessionId);
      if (cur) saveWatchSession(chatSessionId, { ...cur, lastPosition: Math.floor(posRef.current) });
    };
    const t = window.setInterval(save, 15000);
    return () => { window.clearInterval(t); save(); };
  }, [target, chatSessionId]);

  const log = useMemo(() => {
    const out: ChatMessage[] = [];
    for (let i = messages.length - 1; i >= 0 && out.length < 8; i--) {
      const m = messages[i];
      if (m.role !== "user" && m.role !== "assistant") continue;
      if (m.isRetracted) continue;
      if (!m.content && m.mediaType !== "image") continue;
      out.push(m);
    }
    return out.reverse();
  }, [messages]);

  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [log]);

  const submitUrl = () => {
    const t = parseWatchUrl(url);
    if (!t) {
      setUrlError("認不得這個連結，請貼 YouTube 或 Bilibili 的影片網址（短網址 b23.tv 請先開啟再複製）");
      return;
    }
    setUrlError("");
    setUrl("");
    startTarget(t);
  };

  const send = () => {
    const text = draft.trim();
    if (!text) return;
    if (!onSendText(text)) { setNote("他還在回，等一下再送"); return; }
    setNote("");
    setDraft("");
  };

  const sendImageFile = async (file: File | null | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      if (!onSendImage(dataUrl)) setNote("他還在回，等一下再送");
      else setNote("");
    } catch {
      setNote("這張圖讀不出來");
    }
  };

  const endSession = () => {
    clearWatchSession(chatSessionId);
    setSession(null);
    setTarget(null);
    setInfo(null);
    setInfoState("idle");
    setResumed(false);
    setHistory(loadWatchHistory().slice(0, 5));
  };

  const togglePlay = () => {
    const next = !playingRef.current;
    report(posRef.current, next);
    setPlaying(next);
  };

  const applyCalibrate = () => {
    const m = calibrate.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/) ;
    if (!m) { setNote("校正格式像 03:12"); return; }
    const sec = Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    report(sec, playingRef.current);
    setPos(sec);
    setCalibrate("");
    setNote("");
  };

  const nearby = info && hasCaptions ? cuesAround(info.cues, pos, 1)[0] : undefined;
  const clock = fmtWatchClock(pos);
  const resumeSession = session && !target && !resumed ? session : null;

  return (
    <div ref={rootRef} className="watch-overlay" data-ui="watch-together" role="dialog" aria-label="一起看" {...(art ? { "data-call-art": art } : {})}>
      {art === "sky" ? <CallSky /> : art && <CallPhoto />}
      <header className="watch-header">
        <button type="button" className="page-back-btn" onClick={onClose} aria-label="先離開（片會記得播到哪）">
          <ChevronLeft size={24} strokeWidth={1.5} />
        </button>
        <span className="watch-title">{target ? (info?.title || "一起看") : "一起看"}</span>
        {target && (
          <button type="button" className="watch-btn" onClick={endSession}>結束</button>
        )}
      </header>

      {!target && (
        <div className="watch-start">
          <p className="watch-lead">貼影片連結，{characterName}陪你看、跟著字幕聊</p>
          <div className="watch-url-row">
            <input
              className="watch-input"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") submitUrl(); }}
              placeholder="貼上 YouTube 或 Bilibili 連結"
              inputMode="url"
              aria-label="影片連結"
            />
            <button type="button" className="watch-btn watch-btn-primary" onClick={submitUrl} disabled={!url.trim()}>開始</button>
          </div>
          {urlError && <p className="watch-error">{urlError}</p>}
          {resumeSession && (
            <button type="button" className="watch-card" onClick={() => { setResumed(true); startTarget(resumeSession, Math.floor(resumeSession.lastPosition || 0)); }}>
              <span className="watch-card-title">接著看：{resumeSession.title || "上次的影片"}</span>
              <span className="watch-card-sub">從 {fmtWatchClock(resumeSession.lastPosition || 0)} 開始</span>
            </button>
          )}
          {history.length > 0 && (
            <div className="watch-history">
              <div className="watch-history-label">最近看過</div>
              {history.map((h) => (
                <button key={`${h.platform}:${h.id}`} type="button" className="watch-card" onClick={() => { const t = parseWatchUrl(h.url); if (t) startTarget(t, 0); }}>
                  <span className="watch-card-title">{h.title}</span>
                  <span className="watch-card-sub">{h.platform === "youtube" ? "YouTube" : "Bilibili"}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {target && (
        <>
          <div className="watch-player">
            <iframe
              key={`${target.platform}:${target.id}:${target.page}:${target.startSec}`}
              ref={iframeRef}
              src={buildWatchEmbedUrl(target)}
              title="影片"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              onLoad={() => {
                if (target.platform === "youtube") iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "https://www.youtube.com");
              }}
            />
          </div>
          <div className="watch-status">
            <span className="watch-clock">{estimated ? "約 " : ""}{clock}</span>
            {estimated && (
              <>
                <button type="button" className="watch-btn" onClick={togglePlay} aria-label={playing ? "暫停計時" : "開始計時"}>
                  {playing ? <Pause size={13} /> : <Play size={13} />}<span>{playing ? "暫停計時" : "開始計時"}</span>
                </button>
                <input
                  className="watch-input watch-input-mini"
                  value={calibrate}
                  onChange={(e) => setCalibrate(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") applyCalibrate(); }}
                  placeholder="校正 03:12"
                  aria-label="校正播放時間"
                />
              </>
            )}
          </div>
          <div className="watch-caption-line" role="status">
            {infoState === "loading" && "正在抓字幕…"}
            {infoState === "failed" && "暫時抓不到影片資料，他只知道播到哪"}
            {infoState === "done" && !hasCaptions && NO_CAPTION_HINT}
            {infoState === "done" && hasCaptions && (nearby ? nearby[1] : "…")}
          </div>
          {estimated && <p className="watch-hint">這個播放器不告訴我們播到哪：按「開始計時」跟著影片走，位置不準時用校正。</p>}
        </>
      )}

      {target && (
        <div className="watch-chat">
          <div className="watch-log" ref={logRef}>
            {log.length === 0 && <div className="watch-log-empty">邊看邊跟{characterName}說說話</div>}
            {log.map((m) => (
              <div key={m.id} className={`watch-msg watch-msg-${m.role}`}>
                {m.mediaType === "image" ? (m.mediaUrl ? <img className="watch-msg-img" src={m.mediaUrl} alt="截圖" /> : "[圖片]") : m.content.slice(0, 300)}
              </div>
            ))}
            {isGenerating && <div className="watch-msg watch-msg-assistant watch-msg-typing">…</div>}
          </div>
          <p className="watch-hint">{SCREENSHOT_HINT}</p>
          {note && <p className="watch-error">{note}</p>}
          {/* 打字時按按鈕不搶走輸入框的焦點：一失焦底部留白會變回來，按鈕往上跳就按空了 */}
          <div className="watch-compose" onMouseDown={(e) => { if ((e.target as Element).closest("button")) e.preventDefault(); }}>
            <button type="button" className="watch-icon-btn" onClick={() => fileRef.current?.click()} aria-label="傳一張截圖給他">
              <ImagePlus size={20} strokeWidth={1.6} />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => { void sendImageFile(e.target.files?.[0]); e.target.value = ""; }}
            />
            <input
              className="watch-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) send(); }}
              onPaste={(e) => {
                const f = Array.from(e.clipboardData.files).find((x) => x.type.startsWith("image/"));
                if (f) { e.preventDefault(); void sendImageFile(f); }
              }}
              placeholder="跟他說說話，也可以貼上截圖"
              aria-label="聊天"
            />
            <button type="button" className="watch-icon-btn" onClick={send} disabled={!draft.trim()} aria-label="送出">
              <Send size={20} strokeWidth={1.6} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
