"use client";

// 打字速度：聊天設定（全部角色）和聊天資訊（單獨改這個聊天）共用的一塊。算法在 lib/typing-speed.ts。

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Gauge, Keyboard, MessageSquare, Timer } from "lucide-react";
import { isSessionStreamingEnabled, loadChatAppSettings, saveChatAppSettings, type ChatSession } from "@/lib/chat-storage";
import { flushReveal } from "@/lib/reveal-queue";
import { TYPING_RANGES, estimateSeconds, normalizeTypingSpeed, planTyping, type TypingPace, type TypingSpeedName, type TypingSpeedSettings } from "@/lib/typing-speed";
import { SettingRow } from "@/components/ui/setting-row";

const SPEEDS: [TypingSpeedName, string][] = [["fast", "快"], ["natural", "自然"], ["slow", "慢"], ["custom", "自己調"]];
const SLIDERS: [keyof TypingPace, string][] = [["perChar", "每個字"], ["gap", "兩則之間停多久"], ["max", "一則最多等多久"]];
const PREVIEW = ["到家了", "今天的車等了好久才來", "……算了，明天再說"];
const SAVE_DELAY_MS = 200;

function TypingPreview({ speed }: { speed: TypingPace }) {
    const [count, setCount] = useState(PREVIEW.length);
    const [typing, setTyping] = useState(false);
    const [playing, setPlaying] = useState(false);
    const run = useRef(0);
    useEffect(() => () => { run.current += 1; }, []);
    const play = async () => {
        const mine = ++run.current;
        setPlaying(true);
        setCount(0);
        for (const [index, content] of PREVIEW.entries()) {
            for (const step of planTyping({ content }, speed, { random: 0.5 })) {
                setTyping(step.typing);
                await new Promise(resolve => setTimeout(resolve, step.ms));
                if (run.current !== mine) return;
            }
            setCount(index + 1);
        }
        setTyping(false);
        setPlaying(false);
    };
    return (
        <div className="menu-item typing-speed-preview">
            <div className="typing-speed-preview-head">
                <span className="menu-desc" aria-live="polite">{typing ? <>正在輸入<span className="chat-typing-dots"><i /><i /><i /></span></> : "預覽"}</span>
                <button type="button" className="ui-btn ui-btn-outline" onClick={() => void play()}>{playing ? "重來" : "試試看"}</button>
            </div>
            <div className="typing-speed-lines">
                {PREVIEW.map((line, index) => <span key={line} data-shown={index < count ? "" : undefined}>{line}</span>)}
            </div>
        </div>
    );
}

function TypingSpeedFields({ value, onChange, toggleIcon, speedIcon, paceIcon }: {
    value: TypingSpeedSettings | undefined;
    onChange: (next: TypingSpeedSettings) => void;
    toggleIcon: ReactNode;
    speedIcon: ReactNode;
    paceIcon: ReactNode;
}) {
    const [draft, setDraft] = useState(() => normalizeTypingSpeed(value));
    // 拉桿一路拖過去不必每一格都存：停下來才存，離開時也存
    const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(null);
    useEffect(() => () => {
        if (!pending.current) return;
        clearTimeout(pending.current.timer);
        pending.current.save();
    }, []);
    const change = (patch: TypingSpeedSettings) => {
        const next = normalizeTypingSpeed({ ...draft, ...patch });
        setDraft(next);
        if (pending.current) clearTimeout(pending.current.timer);
        const save = () => { pending.current = null; onChange(next); };
        pending.current = { save, timer: setTimeout(save, SAVE_DELAY_MS) };
    };
    return (
        <>
            <SettingRow icon={speedIcon} label="模擬真實打字速度" desc="打開後，他打幾個字就等多久" checked={draft.simulate} onChange={checked => change({ simulate: checked })} />
            {!draft.simulate && <SettingRow icon={toggleIcon} label="一次全部出來" desc="關著就一則一則來" checked={draft.allAtOnce} onChange={checked => change({ allAtOnce: checked })} />}
            {draft.simulate && <>
                <div className="menu-item menu-item-stacked">
                    {paceIcon}
                    <div className="menu-label-group">
                        <span className="menu-label">速度</span>
                        <span className="menu-desc">10 個字的訊息大約等 {estimateSeconds(10, draft)} 秒</span>
                    </div>
                    <div className="menu-right">
                        <div className="chat-sound-mode" role="group" aria-label="打字速度">
                            {SPEEDS.map(([name, label]) => (
                                <button key={name} type="button" className={draft.speed === name ? "is-active" : ""} aria-pressed={draft.speed === name}
                                    // 換成自己調：從現在這個速度開始調
                                    onClick={() => change({ speed: name })}>{label}</button>
                            ))}
                        </div>
                    </div>
                </div>
                {draft.speed === "custom" && SLIDERS.map(([key, label]) => {
                    const range = TYPING_RANGES[key];
                    return (
                        <div key={key} className="menu-item mem-range-item">
                            <div className="typing-speed-preview-head">
                                <span className="menu-label">{label}</span>
                                <span className="ui-slider-value">{Number(draft[key].toFixed(2))} 秒</span>
                            </div>
                            <input type="range" className="ui-slider mem-range-slider" aria-label={label} min={range.min} max={range.max} step={range.step}
                                value={draft[key]} onChange={event => change({ [key]: Number(event.target.value) })} />
                            <div className="mem-range-ends"><span>{range.min} 秒</span><span>{range.max} 秒</span></div>
                        </div>
                    );
                })}
                <TypingPreview speed={draft} />
            </>}
        </>
    );
}

/** 聊天設定裡，全部角色共用 */
export function GlobalTypingSpeed() {
    return (
        <div className="menu-group">
            <p className="menu-group-title">打字速度</p>
            <TypingSpeedFields
                value={loadChatAppSettings().typingSpeed}
                onChange={typingSpeed => saveChatAppSettings({ ...loadChatAppSettings(), typingSpeed })}
                toggleIcon={<MessageSquare size={20} className="text-[var(--c-icon)]" />}
                speedIcon={<Keyboard size={20} className="text-[var(--c-icon)]" />}
                paceIcon={<Gauge size={20} className="text-[var(--c-icon)]" />}
            />
            <p className="menu-desc typing-speed-note">聊天資訊裡可以單獨改某個聊天。開了「線上串流生成」的聊天會邊生成邊出現，不照這裡的速度。</p>
        </div>
    );
}

/** 聊天資訊裡，只改這個聊天 */
export function SessionTypingSpeed({ session, accent, onUpdate }: { session: ChatSession; accent: string; onUpdate: (updates: Partial<ChatSession>) => void }) {
    const [own, setOwn] = useState(session.typingSpeed);
    const separate = useRef(Boolean(session.typingSpeed));
    const icon = (Icon: typeof Timer) => <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}><Icon size={22} strokeWidth={1.75} /></span>;
    const update = (typingSpeed: TypingSpeedSettings | undefined) => {
        separate.current = Boolean(typingSpeed);
        setOwn(typingSpeed);
        onUpdate({ typingSpeed });
        // 正在一則則出現時改成一次全部出來：剩下的馬上出現
        if (normalizeTypingSpeed(typingSpeed ?? loadChatAppSettings().typingSpeed).allAtOnce) void flushReveal(session.id);
    };
    return (
        <div className="menu-group">
            <p className="menu-group-title">打字速度</p>
            <div className="menu-item">
                {icon(Timer)}
                <div className="menu-label-group">
                    <span className="menu-label">這個聊天的速度</span>
                    <span className="menu-desc">{own ? "只用在這個聊天" : "跟全部聊天一樣"}</span>
                </div>
                <div className="menu-right">
                    <div className="chat-sound-mode" role="group" aria-label="這個聊天的速度">
                        <button type="button" className={own ? "" : "is-active"} aria-pressed={!own} onClick={() => update(undefined)}>全域</button>
                        <button type="button" className={own ? "is-active" : ""} aria-pressed={Boolean(own)} onClick={() => { if (!own) update(normalizeTypingSpeed(loadChatAppSettings().typingSpeed)); }}>專屬</button>
                    </div>
                </div>
            </div>
            {own && <TypingSpeedFields value={own} onChange={next => { if (separate.current) update(next); /* 改回全域之後才存到的不算 */ }} toggleIcon={icon(MessageSquare)} speedIcon={icon(Keyboard)} paceIcon={icon(Gauge)} />}
            {isSessionStreamingEnabled(session, true) && <p className="menu-desc typing-speed-note">這個聊天開著「線上串流生成」，會邊生成邊出現，不照這裡的速度。</p>}
        </div>
    );
}
