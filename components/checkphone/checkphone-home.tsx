"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { Check, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { BottomSheet } from "@/components/ui";
import { PageShell } from "@/components/ui/page-shell";
import { splitBilingualText } from "@/lib/bilingual-text";
import { formatZonedPromptTimestamp, getSystemTimeZone, normalizeTimeZone } from "@/lib/character-time";
import type { Character } from "@/lib/character-types";
import type { CheckPhoneAppId, CheckPhoneChatPayload, CheckPhoneMessagesPayload, CheckPhoneTelegramPayload } from "@/lib/checkphone-config";
import { readPhoneSnapshotCache } from "@/lib/checkphone-storage";
import { CheckPhoneGlyph } from "./checkphone-glyph";

export type CheckPhoneDevice = {
  character: Character;
  unlocked: boolean;
  loading: boolean;
  apps: CheckPhoneAppId[];
  unread: CheckPhoneAppId[];
};

type LockNotice = { app: string; text: string; time: string };

/** 桌布平面（402×874）貼到手機照片螢幕上的透視；照片圖層寬 335.67，換圖才要重算 */
const SCREEN_POSE = "matrix3d(0.37445516,0.08435295,0,0.00001124,-0.1288457,0.33354059,0,-0.00013809,0,0,1,0,145.05176068,24.99786936,0,1)";
/** 照片圖層裡手機本體的上緣與高度 */
const PHONE_TOP = 26;
const PHONE_HEIGHT = 382;

/** 角色那邊的年月日與時分；沒設時區就跟著這台手機 */
export function zonedNow(character: Character, now: Date): { date: string; time: string } {
  const stamp = formatZonedPromptTimestamp(now, normalizeTimeZone(character.timeZone) ?? getSystemTimeZone());
  return { date: stamp.slice(0, 10), time: stamp.slice(11, 16) };
}

export const plain = (text = "") => (splitBilingualText(text)?.original ?? text).replace(/\s+/g, " ").trim();

/** 鎖屏通知：這支手機裡已經有的未讀訊息，取最近更新的那個 App 的第一則；沒有未讀就沒有通知 */
export function readLockNotice(device: CheckPhoneDevice): LockNotice | null {
  if (!device.unlocked) return null;
  const id = device.character.id;
  const found: (LockNotice & { at: string })[] = [];
  const add = (at: string, app: string, text: string | undefined, time: string | undefined) => {
    const body = plain(text ?? "");
    if (body) found.push({ at, app, text: body, time: /^\d{4}-\d\d-\d\dT/.test(time ?? "") ? formatZonedPromptTimestamp(new Date(time!), getSystemTimeZone()).slice(5, 10).replace("-", "/") : plain(time ?? "") });
  };
  const messages = readPhoneSnapshotCache<CheckPhoneMessagesPayload>(id, "messages");
  const thread = messages?.payload.threads?.find(item => item.unread);
  if (messages && thread) add(messages.updatedAt, "訊息", thread.preview || thread.messages?.at(-1)?.text, thread.timeLabel);

  // 聊天沒有逐則未讀，看的是「有新內容、還沒點開」
  const chat = device.unread.includes("chat") ? readPhoneSnapshotCache<CheckPhoneChatPayload>(id, "chat") : null;
  const talk = chat?.payload.conversations?.find(item => item.messages?.at(-1)?.direction === "incoming");
  if (chat && talk) add(chat.updatedAt, "聊天", talk.preview, talk.timeLabel);

  const telegram = readPhoneSnapshotCache<CheckPhoneTelegramPayload>(id, "telegram");
  const room = telegram?.payload.threads?.find(item => item.unreadCount > 0 && item.messages?.some(message => message.direction === "incoming"));
  const last = room?.messages.filter(message => message.direction === "incoming").at(-1);
  if (telegram && last) add(telegram.updatedAt, "Telegram", last.text, last.createdAt);

  return found.sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}

export function LockMark({ open, className = "" }: { open: boolean; className?: string }) {
  return (
    <svg className={`cph-lock ${className}`} viewBox="0 0 38 30" fill="none" aria-hidden="true">
      <rect x="1" y="12" width="22" height="17" rx="3.2" fill="currentColor" />
      <path className="cph-lock-shackle" d={open ? "M19.5 12V7.6a6.6 6.6 0 0 1 13.2 0V12" : "M5.4 12V8.6a6.6 6.6 0 0 1 13.2 0V12"} stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
}

export function CharacterFace({ character, className = "" }: { character: Character; className?: string }) {
  return (
    <span className={`cph-face ${className}`}>
      {character.avatar
        ? <img src={character.avatar} alt="" />
        : <span aria-hidden="true">{Array.from(character.name || "？")[0]}</span>}
    </span>
  );
}

function DeviceScreen({ device, now }: { device: CheckPhoneDevice | null; now: Date | null }) {
  const notice = device ? readLockNotice(device) : null;
  const time = !now ? "" : device ? zonedNow(device.character, now).time : formatZonedPromptTimestamp(now, getSystemTimeZone()).slice(11, 16);
  return (
    <div className="cph-screen" style={{ transform: SCREEN_POSE }}>
      <LockMark open={!!device?.unlocked} />
      <time className="cph-time">{time}</time>
      {notice && (
        <div className="cph-notice">
          <CheckPhoneGlyph appId={notice.app === "Telegram" ? "telegram" : "chat"} size={33} strokeWidth={1.35} />
          <b>{notice.app}</b>
          <span className="cph-notice-time">{notice.time}</span>
          <p>{notice.text}</p>
        </div>
      )}
      <i className="cph-homebar" />
    </div>
  );
}

export function CheckPhoneHome({ devices, index, onIndex, onEnter, onBack, onHistory, resting, children }: {
  devices: CheckPhoneDevice[];
  index: number;
  onIndex: (index: number) => void;
  /** from：手機桌面從照片裡的螢幕位置放大到滿版的起點 */
  onEnter: (characterId: string, from: string) => void;
  onBack: () => void;
  onHistory: () => void;
  /** 已經進到手機裡：這一頁只留著當放大時的背景 */
  resting: boolean;
  children?: ReactNode;
}) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      setNow(new Date());
      timer = window.setTimeout(tick, 60_050 - (Date.now() % 60_000));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, []);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  // 高螢幕多出的高度分給照片和上下留白。時鐘、通知和開機過場共用這個縮放值。
  const [fit, setFit] = useState({ k: 1, top: 0 });
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const { clientWidth: w, clientHeight: h } = stage;
      if (!w || !h) return;
      const k = Math.max(0.1, Math.min(w / 361, h / 500, (h - 40) / PHONE_HEIGHT));
      setFit({ k, top: Math.max(10, (h - PHONE_HEIGHT * k) * 0.46) - PHONE_TOP * k });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const [picking, setPicking] = useState(false);
  const [leaving, setLeaving] = useState<{ device: CheckPhoneDevice; dir: 1 | -1; id: number } | null>(null);
  const count = devices.length;
  const device = devices[index] ?? null;

  function show(next: number, dir: 1 | -1) {
    const target = (next + count) % count;
    if (!device || target === index) return;
    setLeaving({ device, dir, id: Date.now() });
    onIndex(target);
  }

  function enter() {
    const root = rootRef.current;
    const layer = layerRef.current;
    if (!root || !layer || !device || resting) return;
    const page = root.getBoundingClientRect();
    const box = layer.getBoundingClientRect();
    const from = new DOMMatrix()
      .translateSelf(box.left - page.left, box.top - page.top)
      .scaleSelf(box.width / 335.67)
      .multiplySelf(new DOMMatrix(SCREEN_POSE))
      .scaleSelf(402 / page.width, 874 / page.height);
    onEnter(device.character.id, from.toString());
  }

  // 手指左右滑手機換角色
  const drag = useRef<{ x: number; y: number; dx: number } | null>(null);
  const slide = (dx: number | null) => {
    if (!layerRef.current) return;
    layerRef.current.style.transition = dx === null ? "" : "none";
    layerRef.current.style.translate = dx === null ? "" : `${dx * 0.55}px`;
  };
  const onTouchStart = (event: TouchEvent) => {
    drag.current = count > 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY, dx: 0 } : null;
  };
  const onTouchMove = (event: TouchEvent) => {
    if (!drag.current) return;
    const dx = event.touches[0].clientX - drag.current.x;
    if (!drag.current.dx && Math.abs(dx) < Math.abs(event.touches[0].clientY - drag.current.y)) return;
    drag.current.dx = dx;
    slide(dx);
  };
  const onTouchEnd = () => {
    const dx = drag.current?.dx ?? 0;
    drag.current = null;
    slide(null);
    if (Math.abs(dx) > 48) show(index + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  };

  const unlocked = devices.filter(item => item.unlocked).length;
  const updated = devices.filter(item => item.unread.length > 0).length;
  const pose = { left: "50%", top: fit.top, "--cph-k": fit.k } as React.CSSProperties;

  return (
    <div className="cph" ref={rootRef} data-resting={resting ? "" : undefined} inert={resting}>
      <ArtBackdrop src="/art/checkphone/scene.webp" darkSrc="/art/checkphone/scene-dark.webp" tone="#e3e7f0" />
      <PageShell
        title="查手機"
        onBack={onBack}
        className="cph-page"
        rightAction={(
          <button type="button" className="cph-history" aria-label="查手機記錄" onClick={onHistory}>
            <Clock3 size={18} strokeWidth={1.15} /><span>記錄</span>
          </button>
        )}
      >
        <div className="cph-stage" ref={stageRef} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={onTouchEnd}>
          {leaving && (
            <div key={leaving.id} className="cph-device" style={pose} aria-hidden="true">
              <div className="cph-swap" data-out={leaving.dir > 0 ? "next" : "prev"} onAnimationEnd={() => setLeaving(null)}>
                <DeviceScreen device={leaving.device} now={now} />
              </div>
            </div>
          )}
          <div className="cph-device" style={pose} ref={layerRef} onClick={device ? enter : undefined}>
            <div key={device?.character.id ?? "none"} className="cph-swap" data-in={leaving ? (leaving.dir > 0 ? "next" : "prev") : undefined}>
              <DeviceScreen device={device} now={now} />
            </div>
          </div>
          {count > 1 && (
            <>
              <button type="button" className="cph-arrow" data-side="prev" aria-label="上一位角色" onClick={() => show(index - 1, -1)}><ChevronLeft size={24} strokeWidth={1.2} /></button>
              <button type="button" className="cph-arrow" data-side="next" aria-label="下一位角色" onClick={() => show(index + 1, 1)}><ChevronRight size={24} strokeWidth={1.2} /></button>
            </>
          )}
        </div>

        {device ? (
          <div className="cph-who">
            <div key={device.character.id} className="cph-who-main">
              <CharacterFace character={device.character} />
              <div>
                <strong>{device.character.name || "沒有名字"}</strong>
                <DeviceStatus device={device} />
              </div>
            </div>
            <button type="button" className="cph-enter" onClick={enter}>查看手機<ChevronRight size={17} strokeWidth={1.2} /></button>
          </div>
        ) : (
          <div className="cph-who">
            <div className="cph-who-main"><div><strong>還沒有角色</strong><span className="cph-status">先到「角色」建一位</span></div></div>
            <button type="button" className="cph-enter" onClick={() => window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "characters" } }))}>前往角色<ChevronRight size={17} strokeWidth={1.2} /></button>
          </div>
        )}
        {device && (
          <button type="button" className="cph-switch" onClick={() => setPicking(true)}>
            <span>切換角色</span><span>共 {count} 位</span><ChevronRight size={17} strokeWidth={1.2} />
          </button>
        )}
        {children}
      </PageShell>

      {picking && (
        <div className="cph-picker">
          <BottomSheet title="切換角色" onClose={() => setPicking(false)}>
            <p className="cph-picker-sum">共 {count} 位，{unlocked} 位已解鎖{updated > 0 && `，${updated} 位有新內容`}</p>
            {devices.map((item, position) => (
              <button
                key={item.character.id}
                type="button"
                className="cph-pick"
                aria-current={position === index ? "true" : undefined}
                onClick={() => {
                  setPicking(false);
                  show(position, position > index ? 1 : -1);
                }}
              >
                <CharacterFace character={item.character} />
                <span className="cph-pick-text">
                  <strong>{item.character.name || "沒有名字"}</strong>
                  <DeviceStatus device={item} />
                  {item.character.wechatID && <small>微訊號 {item.character.wechatID}</small>}
                </span>
                {item.apps.length > 0 && (
                  <span className="cph-pick-apps">
                    <span aria-hidden="true">{item.apps.slice(0, 5).map(appId => <CheckPhoneGlyph key={appId} appId={appId} size={14} strokeWidth={1.3} />)}</span>
                    <small>{item.apps.length} 個應用</small>
                  </span>
                )}
                {position === index && <Check size={17} strokeWidth={1.3} aria-hidden="true" />}
              </button>
            ))}
          </BottomSheet>
        </div>
      )}
    </div>
  );
}

function DeviceStatus({ device }: { device: CheckPhoneDevice }) {
  return (
    <span className="cph-status" data-open={device.unlocked ? "" : undefined}>
      <i aria-hidden="true" />
      {device.loading ? "正在取得畫面" : device.unlocked ? "已解鎖" : "未解鎖"}
      {device.unread.length > 0 && `，${device.unread.length} 個有新內容`}
    </span>
  );
}
