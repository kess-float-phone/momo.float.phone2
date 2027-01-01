"use client";

// 設定 › 主動功能：角色會自己做、會用到 API 的事，一次設好。每一項都是改原本的設定，原本的入口照樣能改。
import { useState, useSyncExternalStore } from "react";
import { AppWindow, AudioLines, BookOpen, Bell, Brain, CalendarDays, CalendarSync, ChevronDown, ChevronRight, ClipboardList, Cloud, Dices, HeartHandshake, HeartPulse, Hourglass, Timer, ImagePlus, Images, MailOpen, MapPin, MessageCircleMore, MessagesSquare, PauseCircle, PhoneIncoming, StickyNote, Waypoints, Wallet, type LucideIcon } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { ProactiveLogSheet } from "@/components/settings/proactive-log-sheet";
import { AllDays } from "@/components/settings/all-days";
import { DayRange } from "@/components/settings/day-range";
import { NumberField } from "@/components/settings/number-field";
import { RandomVisitFields } from "@/components/settings/random-visit-fields";
import { FollowUpSettingsFields, TimedMessageSettings } from "@/components/chat/user-profile-panel";
import { goAndComeBack } from "@/lib/mascot-events";
import { commonValue, isAutoApiPaused, listAutoApiFeatures, loadAutoMemory, saveAutoMemory, setAutoApiPaused, type AutoApiFeature, type AutoApiPerson } from "@/lib/auto-api";
import { whoList } from "@/lib/all-days";
import { orderCharacters } from "@/lib/character-view";
import { AUTO_API_CLOUD_EVENT, autoApiCloudPending } from "@/lib/auto-api-pause";
import { SettingRow } from "@/components/ui/setting-row";

const ICONS: Record<string, LucideIcon> = {
    invite: MapPin, letter: MailOpen, followup: MessageCircleMore, calls: PhoneIncoming, voice: AudioLines, reminder: Bell, said: Hourglass, random: Dices, aftertalk: MessagesSquare, care: HeartHandshake, company: Timer, cloud: Cloud,
    moments: Images, diary: BookOpen, schedule: CalendarDays, calendar: CalendarSync, wall: StickyNote, bridge: Waypoints, apps: AppWindow, mood: HeartPulse, photo: ImagePlus, wallet: Wallet,
};
const watchCloud = (changed: () => void) => { window.addEventListener(AUTO_API_CLOUD_EVENT, changed); return () => window.removeEventListener(AUTO_API_CLOUD_EVENT, changed); };
const GROUPS = [
    { id: "reach", title: "會主動找你" },
    { id: "life", title: "他自己的生活" },
    { id: "reply", title: "每次回覆之後" },
] as const;

/** 全部打開或全部關掉：打開只動關著的，開著的人照原本的 */
type Ask = { feature: AutoApiFeature; next: boolean; people: AutoApiPerson[]; /** 剛打開的人用的天數 */ days: number };

export function AutoApiPage({ opened = null, onOpened, onOpenPush, onOpenVoice }: { /** 去別頁再回來：剛才點開的還開著 */ opened?: string | null; onOpened?: (id: string | null) => void; onOpenPush?: () => void; onOpenVoice?: () => void } = {}) {
    const [features, setFeatures] = useState(listAutoApiFeatures);
    const [memory, setMemory] = useState(loadAutoMemory);
    const [paused, setPaused] = useState(isAutoApiPaused);
    const cloudPending = useSyncExternalStore(watchCloud, autoApiCloudPending, () => false);
    const [open, setOpenId] = useState<string | null>(opened);
    const setOpen = (id: string | null) => { setOpenId(id); onOpened?.(id); };
    const [ask, setAsk] = useState<Ask | null>(null);
    const [showLog, setShowLog] = useState(false);
    const refresh = () => setFeatures(listAutoApiFeatures());

    const apply = ({ feature, next, people, days }: Ask) => {
        if (feature.setPeople) feature.setPeople(people.map(person => person.id), next ? 1 : 0);
        else for (const person of people) feature.setPerson?.(person.id, next ? feature.days?.keep?.(person.id) ?? days : 0);
        setAsk(null);
        refresh();
    };
    /** 全部打開或關掉：先問清楚會改到誰 */
    const askAll = (feature: AutoApiFeature, next: boolean) => {
        const all = feature.people ?? [], people = all.filter(person => (person.value > 0) !== next);
        if (people.length) setAsk({ feature, next, people, days: commonValue(all) || (feature.days?.preset ?? 1) });
    };
    /** 天數：有記住的照各自的；沒記住的說清楚會變幾天 */
    const daysNote = ({ feature, next, days }: Ask) => !feature.days ? "" : feature.days.keep ? "天數照各自原本的。" : next ? `打開後至少隔 ${days} 天。` : `天數不會留著，再打開會從至少隔 ${feature.days.preset} 天開始。`;

    const goRow = (label: string, go: () => void) => (
        <button type="button" className="auto-api-line auto-api-go" onClick={go}><span>{label}</span><ChevronRight size={16} aria-hidden="true" /></button>
    );
    const row = (feature: AutoApiFeature) => {
        const Icon = ICONS[feature.id];
        const expanded = open === feature.id, stopped = paused && !feature.ignoresPause;
        const people = feature.people ?? [];
        // 上下限跟框用的是同一份；只在看得到格子時寫，放在清單最下面
        const dayLimit = (feature.days || feature.range) && people.some(person => person.value > 0) ? `每一位的天數可填 1 到 ${(feature.days ?? feature.range)!.max} 天` : "";
        // 開著的都缺：寫一次就好；只有幾位缺才寫在他那一行
        const inUse = people.filter(person => person.value > 0), checked = inUse.length && !feature.lacks?.always ? inUse : people, lacking = feature.lacks ? checked.filter(person => feature.lacks!.of(person.id)) : [];
        const allLack = lacking.length > 0 && lacking.length === checked.length;
        const lackLine = feature.lacks && lacking.length > 0 && <p className="auto-api-limit auto-api-lack">{feature.lacks.text}{onOpenVoice && <button type="button" className="ui-btn ui-btn-small" onClick={onOpenVoice}>{feature.lacks.action}</button>}</p>;
        const detail = people.length > 0 || feature.number || feature.body || feature.go;
        return (
            <div key={feature.id} className="auto-api-item" data-off={stopped || !feature.on ? "" : undefined}>
                <div className="menu-item settings-row auto-api-row">
                    <button type="button" className="auto-api-open" disabled={!detail} aria-expanded={detail ? expanded : undefined} onClick={() => setOpen(expanded ? null : feature.id)}>
                        <span className="settings-row-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.75} /></span>
                        <span className="settings-tools-menu-copy">
                            <span className="menu-label">{feature.name}</span>
                            <span className="menu-desc settings-tools-menu-desc">{feature.desc}</span>
                            <span className="menu-desc settings-tools-menu-desc auto-api-cost">{stopped ? "暫停中" : feature.cost}</span>
                        </span>
                        {!feature.toggle && <span className="settings-row-status">{feature.status}</span>}
                        {detail && <ChevronDown size={16} className="auto-api-chevron" data-open={expanded || undefined} aria-hidden="true" />}
                    </button>
                    {feature.toggle && <Toggle checked={feature.on} label={feature.name} onChange={next => { feature.toggle!(next); refresh(); }} />}
                </div>
                {expanded && (
                    <div className="auto-api-detail" data-body={feature.body}>
                        {feature.number && (
                            <div className="auto-api-line">
                                <span>{feature.number.label}</span>
                                <span className="auto-api-number"><NumberField integer value={feature.number.value} min={feature.number.min} max={feature.number.max} unit={feature.number.unit} onCommit={value => { feature.number!.set(value); refresh(); }} />{feature.number.unit}</span>
                            </div>
                        )}
                        {feature.number && <p className="auto-api-limit">可填 {feature.number.min} 到 {feature.number.max} {feature.number.unit}</p>}
                        {people.length > 1 && (
                            <div className="auto-api-line auto-api-all">
                                <span className="auto-api-name"><span>全部角色</span></span>
                                <span className="auto-api-value">
                                    <Toggle checked={people.every(person => person.value > 0)} label={`全部角色${feature.name}`} onChange={next => askAll(feature, next)} />
                                </span>
                            </div>
                        )}
                        {allLack && lackLine}
                        {people.length > 1 && (feature.range || feature.days) && inUse.length > 0 && (
                            <div className="auto-api-range">
                                {feature.range
                                    ? <AllDays name={feature.name} people={people.map(person => ({ id: person.id, name: person.name, days: feature.range!.of(person.id) }))} common={feature.range.common} limit={feature.range.max} onApply={(ids, days) => { feature.range!.set(ids, days); refresh(); }} />
                                    : <AllDays single name={feature.name} people={inUse.map(person => ({ id: person.id, name: person.name, days: { min: person.value, max: person.value } }))} common={{ min: commonValue(inUse), max: commonValue(inUse) }} limit={feature.days!.max} onApply={(ids, days) => { for (const id of ids) feature.setPerson?.(id, days.min); refresh(); }} />}
                            </div>
                        )}
                        {orderCharacters(people).map(person => (
                            <div key={person.id} className="auto-api-person"><div className="auto-api-line">
                                <span className="auto-api-name"><span title={person.name}>{person.name}</span>{feature.note?.(person.id) && <em>{feature.note(person.id)}</em>}</span>
                                <span className="auto-api-value">
                                    {feature.days && person.value > 0 && <span className="auto-api-number">至少隔<NumberField integer value={person.value} min={1} max={feature.days.max} unit="天" onCommit={value => { feature.setPerson?.(person.id, value); refresh(); }} />天</span>}
                                    <Toggle checked={person.value > 0} label={`${person.name}${feature.name}`} onChange={next => { feature.setPerson?.(person.id, next ? feature.days?.keep?.(person.id) ?? feature.days?.preset ?? 1 : 0); refresh(); }} />
                                </span>
                            </div>
                            {!allLack && lacking.includes(person) && (person.value > 0 || feature.lacks?.always) && lackLine}
                            {feature.range && person.value > 0 && <div className="auto-api-range"><DayRange value={feature.range.of(person.id)} limit={feature.range.max} onCommit={range => { feature.range!.set([person.id], range); refresh(); }} /></div>}
                            {feature.body === "visit" && person.value > 0 && <RandomVisitFields characterId={person.id} name={person.name} onChanged={refresh} />}
                            </div>
                        ))}
                        {dayLimit && <p className="auto-api-limit auto-api-foot">{dayLimit}</p>}
                        {feature.body === "visit" && <p className="auto-api-limit random-visit-note">有的日子不來，時段照你的時間。</p>}
                        {feature.body === "followup" && <div className="profile-settings-menu auto-api-embed"><FollowUpSettingsFields onChanged={refresh} /></div>}
                        {feature.body === "timed" && (
                            <div className="profile-settings-menu auto-api-embed">
                                <TimedMessageSettings paper embed onChanged={refresh} />
                                {onOpenPush && goRow("離線推送和安靜時段", onOpenPush)}
                            </div>
                        )}
                        {feature.go && goRow(feature.go.label, () => goAndComeBack(feature.go!.app, undefined, "autoApi"))}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="auto-api-page">
            <section className="settings-section auto-api-pause">
                <div className="menu-group settings-paper">
                    <SettingRow className="settings-row" icon={<span className="settings-row-icon" aria-hidden="true"><PauseCircle size={19} strokeWidth={1.75} /></span>} label="全部暫停" desc={paused ? "設定都還在，關掉就照原本的" : "先都停下來，原本的設定會留著"} note={<>{paused && cloudPending && <span className="menu-desc settings-tools-menu-desc auto-api-cost" role="status">雲端先排好的還沒撤掉，連上後會自動再撤</span>}</>} checked={paused} onChange={next => { setAutoApiPaused(next); setPaused(next); }} />
                </div>
            </section>
            {GROUPS.map(group => (
                <section key={group.id} className="settings-section">
                    <h3 className="settings-menu-section-title">{group.title}</h3>
                    <div className="menu-group settings-paper">{features.filter(feature => feature.group === group.id).map(row)}</div>
                </section>
            ))}
            <section className="settings-section">
                <h3 className="settings-menu-section-title">記憶</h3>
                <div className="menu-group settings-paper">
                    <SettingRow className="settings-row" icon={<span className="settings-row-icon" aria-hidden="true"><Brain size={19} strokeWidth={1.75} /></span>} label="自動整理記憶" desc="關了記不住新的事，不隨暫停停" note={<span className="menu-desc settings-tools-menu-desc auto-api-cost">{memory.on ? `每滿 ${memory.every} 則用 1 次，偶爾多幾次` : "目前不會用"}</span>} checked={memory.on} onChange={next => { saveAutoMemory(next); setMemory(loadAutoMemory()); }} />
                </div>
            </section>
            <section className="settings-section">
                <h3 className="settings-menu-section-title">紀錄</h3>
                <div className="menu-group settings-paper">
                    <SettingRow className="settings-row" icon={<span className="settings-row-icon" aria-hidden="true"><ClipboardList size={19} strokeWidth={1.75} /></span>} label="最近的主動訊息" desc="通知跳了卻找不到訊息，看這裡" onClick={() => setShowLog(true)} />
                </div>
            </section>
            {showLog && <ProactiveLogSheet onClose={() => setShowLog(false)} />}
            {ask && (
                <ConfirmDialog
                    title={ask.next ? "全部打開？" : "全部關掉？"}
                    message={`「${ask.feature.name}」會${ask.next ? "打開" : "關掉"} ${whoList(ask.people)}。${daysNote(ask)}`}
                    confirmLabel={ask.next ? "全部打開" : "全部關掉"}
                    onConfirm={() => apply(ask)}
                    onCancel={() => setAsk(null)}
                />
            )}
        </div>
    );
}
