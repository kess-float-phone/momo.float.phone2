"use client";

// 獨家特調 · 對局畫面：角色封面打底 + 三段蒙版，AI 正文無氣泡全寬、
// 玩家右側氣泡、小票全寬卡；全程無任何標籤徽章，保沉浸。
// 裝飾材料的 CSS 以 <style> 注入本畫面容器（認 .mix-* 官方語義類）。

import { firstChar } from "@/lib/first-char";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, Copy, History, MessageSquareWarning, MoreHorizontal, Pencil, Plus, RotateCcw, Send, Sun, WandSparkles, X } from "lucide-react";
import { continueMix, editMixTurn, generateMixReply, canReplayMixFrom, MIX_STORE_SNAPSHOT_TURNS, mixTurnRawText, recordMixPanelStore, refreshMixOpening, regenerateMixTail, rerollMixReply, rerunMixFilters, runMixEditSync, runMixSessionEnd, truncateMixAfterTurn, type MixReplyResult } from "@/lib/mixology/engine";
import { usePageDraft } from "@/lib/use-page-draft";
import { steadyTap } from "@/lib/steady-tap";
import { beginGenerationRun } from "@/lib/generation-runs";
import { createMixPanelSayState, decideMixPanelSay, hasRecentUserActivation, resetMixPanelSayState, type MixPanelSayState } from "@/lib/mixology/panel-say-guard";
import { findMixConnector, getMixMaterial, getMixSession, isMixBuiltinId, listMixPickables, MIX_CABINET_UPDATED_EVENT, resolveMixRecipeMaterials, saveMixMaterial, saveMixSession } from "@/lib/mixology/storage";
import { applyMixMacros, MIX_DEFAULT_USER_NAME } from "@/lib/mixology/assembler";
import { buildMixConditionContext, pickActiveMixMaterials } from "@/lib/mixology/state";
import { scopeMixCss } from "@/lib/mixology/css-scope";
import { MIX_KIND_LABELS, MIX_SLOT_ORDER, mixEncoreRenderHtml, mixPanelLayoutOf, mixPanelSlotOf, mixSlotEntries, mixTurnEncoreBlocks, mixTurnTicketBlocks, type MixCharacterCard, type MixFilterRule, type MixMaterial, type MixMaterialKind, type MixMechanismMaterial, type MixPanelLayout, type MixSession, type MixSlotEntry, type MixState, type MixTicketMaterial, type MixTurn, type MixDialogueButton } from "@/lib/mixology/types";
import { applyMixFilterRules, mixStreamText } from "@/lib/mixology/prose";
import { MixProseView } from "./prose-view";
import { MixRichText } from "./rich-text";
import { KindGlyph, MixConfirm } from "./mixology-shared";
import { RewriteReason } from "@/components/ui/rewrite-reason";
import { MixTicketFrame } from "./ticket-frame";
import { audioToBlob, MixMechanismInline, MixMechanismPanel, sendMixDialogue } from "./mechanism-panel";
import { MixTrustedSlot } from "./trusted-slot";
import { disposeMixTrustedForMaterial, ensureMixTrusted, sendMixTrustedDialogue, type MixTrustedHost } from "@/lib/mixology/trusted-runtime";
import { normalizeMixConnectorParams, runMixConnector, takeMixConnectorQuota } from "@/lib/mixology/connectors";
import { playMixAudio, primeMixAudio, stopMixAudio } from "@/lib/mixology/audio-player";

import type { MixProseDialogue } from "./prose-view";
import { MixSlotEditor } from "./slot-editor";
import { MixMaterialEditor } from "./mixology-editor";
import { disposeMixSandboxesForMaterial } from "@/lib/mixology/mechanism-runtime";

/** 當前真正掛著的對局：嚴格模式的重複掛載靠它區分「真退出」與「假解除安裝」 */
const liveMixGames = new Set<string>();

type GameProps = {
    sessionId: string;
    onBack: () => void;
    onToast: (message: string) => void;
    /** 有沒有還在寫：寫完前離開，上層先把這個畫面藏著，不拆掉 */
    onBusyChange?: (sessionId: string, busy: boolean) => void;
};

/** 一輪裡要渲染的一塊（狀態列/小劇場）：皮 + 這一輪的原文 */
type TurnFrame = { key: string; html: string; raw: string };

/**
 * 舊輪次懶載入：進對局只渲染最近這麼多條（一條 = 一句使用者發言或一輪 AI 回覆），
 * 更早的收起來，頂上一顆「檢視更早」按鈕按批展開。
 * 每輪 AI 回覆的狀態列/小劇場都是帶指令碼的沙盒 iframe，幾十輪全掛著是手機上記憶體超限閃退的主因。
 */
const MIX_INITIAL_TURNS = 12;
const MIX_LOAD_MORE_TURNS = 12;
/** 回溯把輪次砍短後至少還露著幾條（不足就把收起數往回讓） */
const MIX_MIN_VISIBLE_TURNS = 4;

function AssistantTurn({ turn, ticketFrames, encoreFrames, filterRules, state, dialogue }: { turn: MixTurn; ticketFrames: TurnFrame[]; encoreFrames: TurnFrame[]; filterRules?: MixFilterRule[]; state?: MixState; dialogue?: MixProseDialogue }) {
    // 展示順序：狀態列在正文前、小劇場在正文後（與模型的輸出順序一致，無需重排）；
    // 一輪多塊時依次上下排開，各塊各自的皮各渲染各的
    // 濾網「僅顯示」模式在這裡生效：儲存不動，渲染前替換，歷史訊息也即時生效
    const shownText = applyMixFilterRules(turn.text, filterRules, "display");
    return (
        <>
            {ticketFrames.map((frame) => (
                <div className="mix-ticket-wrap" key={frame.key}>
                    <MixTicketFrame html={frame.html} raw={frame.raw} state={state} />
                </div>
            ))}
            {shownText ? <MixProseView text={shownText} dialogue={dialogue} /> : null}
            {encoreFrames.map((frame) => (
                <div className="mix-encore-turn" key={frame.key}>
                    <MixTicketFrame html={frame.html} raw={frame.raw} state={state} />
                </div>
            ))}
        </>
    );
}

/** 每條訊息下方的操作行：複製 / 回溯到這裡 / 編輯 */
function TurnActions({
    align,
    disabled,
    canRewind,
    onCopy,
    onRewind,
    onEdit,
    onWhy,
}: {
    align: "left" | "right";
    disabled: boolean;
    canRewind: boolean;
    onCopy: () => void;
    onRewind: () => void;
    onEdit: () => void;
    /** 說哪裡不對再重說：只有最後一條回覆有 */
    onWhy?: () => void;
}) {
    return (
        <div className="mix-turn-actions" data-align={align}>
            <button type="button" className="mix-turn-act" onClick={onCopy} disabled={disabled} aria-label="複製"><Copy size={13} /></button>
            {canRewind ? (
                <button type="button" className="mix-turn-act" onClick={onRewind} disabled={disabled} aria-label="回溯到這裡"><History size={13} /></button>
            ) : null}
            <button type="button" className="mix-turn-act" onClick={onEdit} disabled={disabled} aria-label="編輯"><Pencil size={13} /></button>
            {onWhy ? (
                <button type="button" className="mix-turn-act" onClick={onWhy} disabled={disabled} aria-label="說哪裡不對" title="說哪裡不對"><MessageSquareWarning size={13} /></button>
            ) : null}
        </div>
    );
}

/**
 * 記住的值：頂欄下的一條橫條，點開看全部。
 * 沒有任何值時整條不存在——沒配小票的對局介面不變。
 */
function StateBar({ state }: { state: MixState }) {
    const [open, setOpen] = useState(false);
    const items = Object.entries(state);
    if (!items.length) return null;
    return (
        <div className="mix-state-bar" data-open={open ? "true" : undefined}>
            <button type="button" className="mix-state-strip" onClick={() => setOpen((v) => !v)}>
                {items.slice(0, 3).map(([name, value]) => (
                    <span className="mix-state-chip" key={name}>
                        <i>{name}</i>
                        <b>{String(value)}</b>
                    </span>
                ))}
                {items.length > 3 ? <span className="mix-state-more">+{items.length - 3}</span> : null}
            </button>
            {open ? (
                <div className="mix-state-panel">
                    {items.map(([name, value]) => (
                        <div className="mix-state-row" key={name}>
                            <span>{name}</span>
                            <b>{String(value)}</b>
                        </div>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

export function MixologyGame({ sessionId, onBack, onToast, onBusyChange }: GameProps) {
    const [session, setSession] = useState<MixSession | null>(() => getMixSession(sessionId));
    // 回吧檯再進來，打到一半的字還在
    const [input, setInput] = usePageDraft<string>(`mix:${sessionId}`, "");
    /** 字多就跟著長高，最高到樣式裡的上限，再多才在框裡捲 */
    const inputRef = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
        const box = inputRef.current;
        if (!box) return;
        box.style.height = "auto";
        box.style.height = `${box.scrollHeight + 2}px`;
    }, [input]);
    const [busy, setBusy] = useState(false);
    /**
     * 正在寫的那一段。模型每吐一小段就回調一次，一個 token 重渲染一次太浪費，
     * 所以先攢在 ref 裡，按幀合批推給介面。
     */
    const [live, setLive] = useState("");
    const liveRef = useRef("");
    const liveFrameRef = useRef(0);
    const busyRef = useRef(false);
    /** 上一次送的是不是「重說」：沒寫成時「再試一次」要再重說，不是往下接 */
    const lastWasRerollRef = useRef(false);
    const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
    /**
     * 編輯彈層的鍵盤適配（iOS）：彈層高、輸入框更高，鍵盤一齣 WebKit 會滾動整頁
     * 去追游標，把彈層標題頂出螢幕（偶發，取決於游標位置與時序）。兩手處理：
     * ① 給遮罩墊 padding-bottom = 鍵盤高度，彈層整體抬到鍵盤上方（78% 上限
     *    按剩餘高度算，整個彈層都在可視區裡，iOS 就沒有追游標的理由）；
     * ② 頁面還是被蹭走的話（visualViewport 偏移/window 滾動），立刻拉回。
     */
    const editMaskRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
        if (!editing || typeof window === "undefined") return;
        const vv = window.visualViewport;
        let raf = 0;
        const sync = () => {
            raf = 0;
            const inset = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
            const mask = editMaskRef.current;
            if (mask) mask.style.paddingBottom = inset > 40 ? `${inset}px` : "";
            if (window.scrollY || (vv && vv.offsetTop > 1)) window.scrollTo(0, 0);
        };
        const request = () => { if (!raf) raf = requestAnimationFrame(sync); };
        sync();
        vv?.addEventListener("resize", request);
        vv?.addEventListener("scroll", request);
        window.addEventListener("scroll", request);
        return () => {
            if (raf) cancelAnimationFrame(raf);
            vv?.removeEventListener("resize", request);
            vv?.removeEventListener("scroll", request);
            window.removeEventListener("scroll", request);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 只關心開/關，別在每次敲字時重掛監聽
    }, [Boolean(editing)]);
    const [confirm, setConfirm] = useState<{ type: "rewind" | "edit"; turnId: string } | { type: "refilter" } | { type: "leave-editor" } | { type: "why"; turnId: string } | null>(null);
    /** 重說時寫的「哪裡不對」：照那條記著，沒寫成時還在；只放記憶體，不存 */
    const rewriteDraftRef = useRef<{ turnId: string; reason: string } | null>(null);
    const [rewriteReason, setRewriteReason] = useState("");
    const [recipeOpen, setRecipeOpen] = useState(false);
    /** 局內的疊層編輯：排序 / 生效條件 / 移除，和吧檯同一套編輯器 */
    const [slotEdit, setSlotEdit] = useState<MixMaterialKind | null>(null);
    const [slotPick, setSlotPick] = useState<MixMaterialKind | null>(null);
    /**
     * 局內材料編輯器：複用酒櫃的建立彈窗（MixMaterialEditor），覺得哪裡不對味
     * 不用退出對局回酒櫃改。slot 有值 = 從某格的「+」新建，儲存後順手放進那一格。
     */
    const [matEditor, setMatEditor] = useState<{ kind: MixMaterialKind; initial?: MixMaterial; slot?: MixMaterialKind } | null>(null);
    /** 編輯器裡打過字沒有：打過就先問再關 */
    const matTouchedRef = useRef(false);
    useEffect(() => { matTouchedRef.current = false; }, [matEditor]);
    const closeMatEditor = () => { if (matTouchedRef.current) setConfirm({ type: "leave-editor" }); else setMatEditor(null); };
    const [wheelIndex, setWheelIndex] = useState(0);
    /**
     * 酒櫃外部變更計數：小卷（吉祥物工具）改完材料會廣播這個事件，對局裡的
     * 畫布/小票/裝飾都是渲染時從酒櫃現取的，靠它促使下面兩個 useMemo 重取——
     * 否則開著的對局要退出重進才能看到小卷剛寫的開場畫布。
     */
    const [cabinetTick, setCabinetTick] = useState(0);
    useEffect(() => {
        const bump = () => setCabinetTick((t) => t + 1);
        window.addEventListener(MIX_CABINET_UPDATED_EVENT, bump);
        return () => window.removeEventListener(MIX_CABINET_UPDATED_EVENT, bump);
    }, []);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    /** 沒寫出來的原因：留在對話底下，不像提示一下就消失 */
    const [failure, setFailure] = useState("");
    const wheelRef = useRef<HTMLDivElement | null>(null);
    /**
     * 滾動落點：還沒開口的局停在扉頁頂上（開場畫布要從頭看），聊過的局停在最新一條上。
     * free = 使用者自己翻過了，別再拽他。
     */
    const stickRef = useRef<"top" | "bottom" | "free">("bottom");
    /**
     * 懶載入：收起的更早輪次數（從頭數）。記"收起幾條"而不是"露出幾條"：
     * 回溯把後面的輪次砍掉時，收起的那些不會因此從頂上冒出來把畫面往下推——
     * 使用者正停在被回溯的那一輪上，iOS 沒有 scroll anchoring，頂上一長就跳走了。
     */
    const [hiddenTurnCount, setHiddenTurnCount] = useState(0);
    /**
     * 展開更早的輪次後，把原來最上面那條釘在螢幕上原來的位置：新插進來的輪次裡
     * 小票/小劇場 iframe 是非同步報高的，頭一兩秒內容會連著長高几次，每次報高都按錨點重落一次，
     * iOS Safari 沒有 scroll anchoring，不這麼做就會被推得亂跳。
     */
    const loadMoreAnchorRef = useRef<{ turnId: string; top: number; until: number } | null>(null);

    const handleWheelScroll = useCallback(() => {
        const el = wheelRef.current;
        if (!el) return;
        const center = el.scrollLeft + el.clientWidth / 2;
        let best = 0;
        let bestDist = Infinity;
        Array.from(el.children).forEach((child, i) => {
            const c = child as HTMLElement;
            const mid = c.offsetLeft + c.offsetWidth / 2;
            const dist = Math.abs(mid - center);
            if (dist < bestDist) { bestDist = dist; best = i; }
        });
        setWheelIndex(best);
    }, []);

    // 封面 / 小票渲染程式碼 / 裝飾 CSS：按方案槽位從酒櫃現取
    const assets = useMemo(() => {
        if (!session) return { cover: "", tickets: [] as { id: string; html: string }[], garnishCss: "", aiEncores: [] as { id: string; html: string }[], encoreStatics: [] as { id: string; html: string }[], canvasHtml: "", filterRules: undefined as MixFilterRule[] | undefined };
        // 渲染側同樣吃生效條件：夜裡才生效的裝飾、到點才演的小劇場，靠的就是這一步
        const { entries } = resolveMixRecipeMaterials(session.recipe);
        const active = pickActiveMixMaterials(entries, buildMixConditionContext(session));
        const character = active.character?.[0] ?? null;
        // 小票/尾調是多塊並行：條件命中的全部在場，每件各自成塊各渲染各的
        const tickets = (active.ticket ?? [])
            .filter((m): m is MixTicketMaterial => m.kind === "ticket")
            .map((m) => ({ id: m.id, html: m.renderHtml?.trim() ?? "" }))
            .filter((t) => t.html);
        const encoreMats = (active.encore ?? []).filter((m) => m.kind === "encore");
        // 寫了契約 = AI 小劇場（按輪渲染）；沒寫契約 = 靜態小品（掛在對話末尾）
        const aiEncores: { id: string; html: string }[] = [];
        const encoreStatics: { id: string; html: string }[] = [];
        for (const m of encoreMats) {
            if (m.kind !== "encore") continue;
            const html = mixEncoreRenderHtml(m).trim();
            if (!html) continue;
            (m.contract?.trim() ? aiEncores : encoreStatics).push({ id: m.id, html });
        }
        // 裝飾與濾網是累加型：條件命中的幾件按順序疊加 / 串聯
        const garnishCss = (active.garnish ?? [])
            .map((m) => (m.kind === "garnish" ? m.css?.trim() ?? "" : ""))
            .filter(Boolean)
            .join("\n\n");
        const filterRules = (active.filter ?? []).flatMap((m) => (m.kind === "filter" ? m.rules ?? [] : []));
        return {
            cover: character?.cover ?? "",
            tickets,
            garnishCss,
            filterRules: filterRules.length ? filterRules : undefined,
            aiEncores,
            encoreStatics,
            // 開場畫布：對局裡作為故事扉頁躺在滾動區最頂上，往上翻可見
            // 開場畫布：作者會在裡面寫 {{user}} / {{char}}，而畫布是原樣進 iframe 的，
            // 不經過提示詞裝配，所以在這裡替換掉，否則玩家看到的是字面的「{{user}}」
            canvasHtml: character?.kind === "character"
                ? applyMixMacros(
                    (character as MixCharacterCard).canvas?.trim() ?? "",
                    session.charName,
                    session.userName || MIX_DEFAULT_USER_NAME,
                    session.state,
                    { escapeHtml: true },
                )
                : "",
        };
    }, [session, cabinetTick]);

    /**
     * 條件命中、且寫了介面的機括：這些是要常駐在對局畫面上的介面。
     * 不設數量上限——每件一個 iframe，多開吃記憶體是玩家自己的選擇，
     * 真糊滿螢幕還有「一鍵收起」的逃生口。
     * 擺放取材料自己寫的那份；玩家在這一局裡拖動過的，以拖過的為準。
     */
    /** 這一局生效的全部機括（沙盒的與信任模式的都在） */
    const activeMechanisms = useMemo(() => {
        if (!session) return [] as MixMechanismMaterial[];
        const { entries } = resolveMixRecipeMaterials(session.recipe);
        const active = pickActiveMixMaterials(entries, buildMixConditionContext(session));
        return (active.mechanism ?? []).filter((m): m is MixMechanismMaterial => m.kind === "mechanism");
    }, [session, cabinetTick]); // eslint-disable-line react-hooks/exhaustive-deps
    /** 信任模式的機括：程式碼直接在頁面裡跑，坑位由 MixTrustedSlot 掛 */
    const trustedMechanisms = useMemo(() => activeMechanisms.filter((m) => m.trusted && m.script?.trim()), [activeMechanisms]);
    const panels = useMemo(() => {
        if (!session) return [] as { material: MixMechanismMaterial; layout: MixPanelLayout }[];
        return activeMechanisms
            .filter((m) => !m.trusted && Boolean(m.panelHtml?.trim()))
            .map((material) => {
                const base = mixPanelLayoutOf(material);
                if (!base) return null;
                const moved = session.panelBox?.[material.id];
                return { material, layout: moved ? { ...base, ...moved } : base };
            })
            .filter((item): item is { material: MixMechanismMaterial; layout: MixPanelLayout } => item !== null);
    }, [session, activeMechanisms]);

    // 機括聲明瞭聯結器而本機沒配：進局時提醒一次（同一局只提一次），
    // 免得玩家點了半天按鈕才在沙盒裡看到一條報錯
    const missingWarnedRef = useRef("");
    useEffect(() => {
        const missing = activeMechanisms.flatMap((material) =>
            (material.connectors ?? []).filter((name) => !findMixConnector(name)).map((name) => ({ material: material.name, name })));
        if (!missing.length) return;
        const key = missing.map((m) => `${m.material}:${m.name}`).join("|");
        if (missingWarnedRef.current === key) return;
        missingWarnedRef.current = key;
        const first = missing[0];
        onToast(`機括「${first.material}」需要聯結器「${first.name}」，到酒櫃的「聯結器」裡建立一個再來。`);
    }, [activeMechanisms, onToast]);

    /**
     * 按掛點分組：float 走懸浮層（老形態），header/inputbar-* 由宿主畫按鈕開合，
     * flow-* 作為內嵌卡進滾動流。按鈕與容器都是宿主畫的，沙盒只管格子裡的內容。
     */
    const slotGroups = useMemo(() => {
        const groups = {
            float: [] as typeof panels,
            header: [] as typeof panels,
            "inputbar-left": [] as typeof panels,
            "inputbar-right": [] as typeof panels,
            "flow-top": [] as typeof panels,
            "flow-bottom": [] as typeof panels,
            hidden: [] as typeof panels,
        };
        for (const item of panels) groups[mixPanelSlotOf(item.layout)].push(item);
        return groups;
    }, [panels]);

    /**
     * 回傳輪數：預設不限（全部歷史都發給模型），玩家在修改方案彈窗裡調了才裁。
     * 只裁請求內容，儲存與介面回放完整；隨對局儲存。
     */
    const [histOpen, setHistOpen] = useState(false);
    const setHistoryLimit = useCallback((limit: number | undefined) => {
        const current = getMixSession(sessionId);
        if (!current) return;
        const next: MixSession = { ...current };
        if (limit && limit > 0) next.historyLimit = Math.floor(limit);
        else delete next.historyLimit;
        saveMixSession(next);
        setSession(getMixSession(sessionId));
    }, [sessionId]);

    /** 按鈕位面板的開合，按局記憶；關著的不渲染（要留住的狀態放機括儲存桶） */
    const dockOpen = session?.panelOpen ?? {};
    const toggleDock = useCallback((materialId: string) => {
        const current = getMixSession(sessionId);
        if (!current) return;
        const next = { ...(current.panelOpen ?? {}) };
        next[materialId] = !next[materialId];
        saveMixSession({ ...current, panelOpen: next });
        setSession(getMixSession(sessionId));
    }, [sessionId]);

    /**
     * 對白按鈕：聲明瞭 dialogueButton 的機括，宿主替它在每句「對白」後畫一顆圖示。
     * 點選把這句話遞進它的介面（sendMixDialogue），介面用 mix.mark 回報狀態改圖示。
     * 按鈕位（header/inputbar-*）的面板關著時收不到，先替玩家開啟再遞。
     */
    // 程式碼裡登記的對白按鈕（mix.dialogueButton）：materialId → 圖示/提示。進局先拿上一次記住的，
    // 程式碼跑起來重新登記後覆蓋；按鈕位面板關著程式碼沒跑時，靠記住的那份先把按鈕畫出來
    const [runtimeButtons, setRuntimeButtons] = useState<Record<string, MixDialogueButton>>(() => ({ ...(getMixSession(sessionId)?.dialogueButtons ?? {}) }));
    const handleDialogueButton = useCallback((materialId: string, button: MixDialogueButton | null) => {
        setRuntimeButtons((prev) => {
            const same = button ? prev[materialId]?.icon === button.icon && (prev[materialId]?.title ?? "") === (button.title ?? "") : !prev[materialId];
            if (same) return prev;
            const next = { ...prev };
            if (button) next[materialId] = button; else delete next[materialId];
            const current = getMixSession(sessionId);
            if (current) saveMixSession({ ...current, dialogueButtons: Object.keys(next).length ? next : undefined });
            return next;
        });
    }, [sessionId]);
    const dialogueActions = useMemo(
        () => activeMechanisms
            .map((material) => ({ material, button: runtimeButtons[material.id] ?? material.dialogueButton }))
            .filter(({ material, button }) => button?.icon && (material.trusted ? material.script?.trim() : material.panelHtml?.trim()))
            .map(({ material, button }) => ({ key: material.id, icon: button!.icon, title: button!.title || material.name })),
        [activeMechanisms, runtimeButtons],
    );
    const [dialogueStates, setDialogueStates] = useState<Record<string, string>>({});
    const handlePanelMark = useCallback((materialId: string, id: string, state: string) => {
        setDialogueStates((prev) => {
            const key = `${materialId}|${id}`;
            if ((prev[key] || "") === state) return prev;
            const next = { ...prev };
            if (state) next[key] = state;
            else delete next[key];
            return next;
        });
    }, []);
    const handleDialogueTap = useCallback((materialId: string, segmentId: string, text: string, turnId: string) => {
        // 這次點選是宿主拿到的唯一手勢：趁現在把播放元素解鎖，機括稍後 mix.play 才放得出聲（iOS）
        primeMixAudio();
        if (trustedMechanisms.some((m) => m.id === materialId)) {
            sendMixTrustedDialogue(sessionId, materialId, { id: segmentId, text, turnId });
            return;
        }
        const item = panels.find(({ material }) => material.id === materialId);
        if (!item) return;
        const slot = mixPanelSlotOf(item.layout);
        if ((slot === "header" || slot === "inputbar-left" || slot === "inputbar-right") && !(getMixSession(sessionId)?.panelOpen?.[materialId])) {
            toggleDock(materialId);
        }
        sendMixDialogue(materialId, { id: segmentId, text, turnId }, sessionId);
    }, [panels, trustedMechanisms, sessionId, toggleDock]);
    const dialogueFor = useCallback((turnId: string): MixProseDialogue | undefined => {
        if (!dialogueActions.length) return undefined;
        return {
            actions: dialogueActions,
            states: dialogueStates,
            idPrefix: `${turnId}:`,
            onTap: (key, segmentId, text) => handleDialogueTap(key, segmentId, text, turnId),
        };
    }, [dialogueActions, dialogueStates, handleDialogueTap]);

    /**
     * 機括介面的逃生口。擺放完全交給創作者之後，理論上存在"一塊麵板糊滿整個螢幕、
     * 連輸入框都點不到"的材料——不靠限制排版來防，靠這裡一鍵收掉、一鍵歸位。
     */
    const [panelsHidden, setPanelsHidden] = useState(false);

    /** 把這一局裡拖過的擺放全部丟掉，退回材料自己寫的那份 */
    const resetPanelBoxes = useCallback(() => {
        const current = getMixSession(sessionId);
        if (!current?.panelBox) return;
        const next = { ...current };
        delete next.panelBox;
        saveMixSession(next);
        setSession(getMixSession(sessionId));
    }, [sessionId]);

    /** 玩家把面板拖過/拉過之後記在這一局裡，不回寫材料 */
    const handlePanelBox = useCallback((materialId: string, box: { x: number; y: number; w: number; h: number }) => {
        const current = getMixSession(sessionId);
        if (!current) return;
        const previous = current.panelBox?.[materialId];
        if (previous && previous.x === box.x && previous.y === box.y && previous.w === box.w && previous.h === box.h) return;
        saveMixSession({ ...current, panelBox: { ...(current.panelBox ?? {}), [materialId]: { ...(previous ?? {}), ...box } } });
        setSession(getMixSession(sessionId));
    }, [sessionId]);

    /** 介面寫自己的儲存 */
    const handlePanelStore = useCallback((materialId: string, store: Record<string, string>) => {
        const current = getMixSession(sessionId);
        if (!current) return;
        // 手改記在當前這一輪上：日後編輯早先某輪重畫時，走到這裡會再蓋一次
        saveMixSession(recordMixPanelStore(current, materialId, store));
        setSession(getMixSession(sessionId));
    }, [sessionId]);

    /** 介面寫記住的值 */
    const handlePanelState = useCallback((patch: Record<string, string | number>) => {
        const current = getMixSession(sessionId);
        if (!current) return;
        saveMixSession({ ...current, state: { ...(current.state ?? {}), ...patch } });
        setSession(getMixSession(sessionId));
    }, [sessionId]);

    /**
     * 把記住的值掛成對局根節點上的 CSS 變數，裝飾裡可以直接用：
     *   .mix-game { background: hsl(calc(var(--mix-state-好感度) * 2) 40% 12%); }
     * 變數名裡的空白和引號會被換成下劃線，避免拼出非法的自定義屬性名。
     */
    const stateCssVars = useMemo(() => {
        const vars: Record<string, string> = {};
        for (const [name, value] of Object.entries(session?.state ?? {})) {
            const safe = name.trim().replace(/[\s"'\\;:{}()]/g, "_");
            if (safe) vars[`--mix-state-${safe}`] = String(value);
        }
        return vars as CSSProperties;
    }, [session?.state]);

    /** 上一次 scroll 事件時的位置：撒手判定靠它識別滾動方向 */
    const lastTopRef = useRef(0);

    /** 按當前落點滾一次 */
    const applyStick = useCallback(() => {
        const el = scrollRef.current;
        if (!el || stickRef.current === "free") return;
        el.scrollTop = stickRef.current === "top" ? 0 : el.scrollHeight;
        lastTopRef.current = el.scrollTop;
    }, []);

    /**
     * 進對局定一次落點：沒人開過口的局停在扉頁頂上（開場畫布要從頭看），聊過的停在最新一條上。
     * 只認 sessionId——定完就撒手，後面翻頁（free）和發言（bottom）都能改它，這裡不再回頭覆蓋。
     * 以前這個 effect 還掛著 busy 和 turns.length：一發言 busy 先翻 true，而使用者那一輪要等
     * 落杯前鉤子跑完才落庫，這一拍讀到的還是「沒人開過口」，於是把人拽回了扉頁頂上。
     *
     * 用 useLayoutEffect 在首幀繪製前就把落點釘好，配合入場幕布（entering）：
     * 滾動區裡的小票/小劇場/畫布 iframe 都是非同步量高的，頭幾百毫秒內容會連著長高几次，
     * 當著使用者的面就是「點進去閃好幾下」。幕布期間不可見、每次報高都在幕後重新落位，
     * 揭幕那一刻已經停在正確位置。
     */
    const [entering, setEntering] = useState(true);
    useLayoutEffect(() => {
        setEntering(true);
        loadMoreAnchorRef.current = null;
        const entered = getMixSession(sessionId);
        setHiddenTurnCount(Math.max(0, (entered?.turns.length ?? 0) - MIX_INITIAL_TURNS));
        stickRef.current = (entered?.turns ?? []).some((turn) => turn.role === "user") ? "bottom" : "top";
        applyStick();
        const timer = window.setTimeout(() => {
            applyStick();
            setEntering(false);
        }, 400);
        return () => window.clearTimeout(timer);
    }, [sessionId, applyStick]);

    /** 內容長高了（新一輪到達、生成態切換、流式又寫出一段）按當前落點再落一次 */
    useEffect(() => {
        applyStick();
    }, [session?.turns.length, busy, live, applyStick]);

    /**
     * 滾動區裡的沙盒 iframe——開場畫布、每輪的小票與小劇場、末尾的靜態小品——高度都是
     * 裡面量好再 postMessage 報上來的：掛載那一刻它們只有幾十畫素，等報上真實高度，
     * 下面的內容整體被推下去。Chrome 有 scroll anchoring 會自己補償，iOS Safari 沒有，
     * 滾動位置原地不動，於是就停在中間——既不貼頂也不貼底。
     *
     * 這裡直接聽兩種畫布的高度訊息，比給每個元件掛 onHeight 穩：
     * 一是小票/小劇場那幾個框本來就沒有回撥，二是 RichFrame 的 onHeight 是在 setHeight
     * 之後同步調的，那一刻新高度還沒提交進 DOM，落點會按舊的 scrollHeight 算，等於白落。
     * 隔兩幀再落，確保 React 提交完、瀏覽器也重新佈局過。
     */
    const restoreLoadMoreAnchor = useCallback((): boolean => {
        const anchor = loadMoreAnchorRef.current;
        const el = scrollRef.current;
        if (!anchor || !el) return false;
        if (Date.now() > anchor.until) { loadMoreAnchorRef.current = null; return false; }
        const target = el.querySelector<HTMLElement>(`[data-turn-id="${anchor.turnId}"]`);
        if (!target) return false;
        const now = target.getBoundingClientRect().top - el.getBoundingClientRect().top;
        el.scrollTop += now - anchor.top;
        lastTopRef.current = el.scrollTop;
        return true;
    }, []);

    useEffect(() => {
        const onFrameResize = (event: MessageEvent) => {
            const data = event.data as Record<string, unknown> | null;
            if (!data || data.type !== "resize") return;
            if (data.source !== "mix-rich-frame" && data.source !== "mix-ticket-frame") return;
            requestAnimationFrame(() => requestAnimationFrame(() => { if (!restoreLoadMoreAnchor()) applyStick(); }));
        };
        window.addEventListener("message", onFrameResize);
        return () => window.removeEventListener("message", onFrameResize);
    }, [applyStick, restoreLoadMoreAnchor]);

    /** 展開更早的一批：先記下最上面那條在螢幕上的位置，展開後釘回去；同時撒手，不再跟底 */
    const loadMoreTurns = useCallback(() => {
        const el = scrollRef.current;
        const first = el?.querySelector<HTMLElement>("[data-turn-id]");
        if (el && first) {
            loadMoreAnchorRef.current = {
                turnId: first.dataset.turnId ?? "",
                top: first.getBoundingClientRect().top - el.getBoundingClientRect().top,
                until: Date.now() + 2500,
            };
        }
        stickRef.current = "free";
        setHiddenTurnCount((count) => Math.max(0, count - MIX_LOAD_MORE_TURNS));
    }, []);
    useLayoutEffect(() => { restoreLoadMoreAnchor(); }, [hiddenTurnCount, restoreLoadMoreAnchor]);

    /**
     * 輪數變了跟著修正收起數：
     * · 變少（回溯/撤回）：只保證還露著幾條，不多露——不然頂上冒出舊輪次把畫面推下去；
     * · 變多（新一輪到了）且正貼著底：把頂上多出來的收掉，常駐的 iframe 數量不隨長局增長。
     */
    const turnCount = session?.turns.length ?? 0;
    useLayoutEffect(() => {
        setHiddenTurnCount((hidden) => {
            const maxHidden = Math.max(0, turnCount - MIX_MIN_VISIBLE_TURNS);
            if (hidden > maxHidden) return maxHidden;
            if (stickRef.current === "bottom") return Math.max(hidden, turnCount - MIX_INITIAL_TURNS);
            return hidden;
        });
    }, [turnCount]);

    /**
     * 使用者自己翻頁了就撒手，別在畫布撐高時把他拽回去。
     * 「翻頁」只認真實手勢（滾輪/觸控/按壓），不認 scroll 事件本身——
     * iframe 報高會讓 scrollHeight 在釘底之後又變大，等 scroll 回撥執行時
     * gapBottom 已經是新長出來的那截，按距離判定會把這誤當成使用者翻走，
     * 從此不再跟底，人就停在半路。沒有手勢的偏離一律視為內容重排，立刻拉回。
     */
    const gestureAtRef = useRef(0);
    const markGesture = useCallback(() => { gestureAtRef.current = Date.now(); }, []);
    const handleScroll = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        const prevTop = lastTopRef.current;
        lastTopRef.current = el.scrollTop;
        if (stickRef.current === "free") return;
        const gapTop = el.scrollTop;
        const gapBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        const stuck = stickRef.current === "top" ? gapTop <= 8 : gapBottom <= 8;
        if (stuck) return;
        // 使用者意圖兩條通路缺一不可：
        // ① 手勢（滾輪/觸控/按壓，1.6s 覆蓋慣性尾巴）——但手指落在小票/小劇場/畫布的
        //    iframe 上時觸控事件被沙盒吃掉、不冒泡，外層什麼都收不到；
        // ② 方向啟發兜住 ① 的盲區：貼底時 scrollTop 變小（在往上挪）、貼頂時變大，
        //    只有使用者滾動才會朝"背離錨點"的方向動——內容重排只會把落點甩遠，不會反向。
        const movedAway = stickRef.current === "bottom"
            ? el.scrollTop < prevTop - 1
            : el.scrollTop > prevTop + 1;
        if (movedAway || Date.now() - gestureAtRef.current < 1600) stickRef.current = "free";
        else applyStick();
    }, [applyStick]);

    useEffect(() => {
        onBusyChange?.(sessionId, busy);
        // 這時不會自動重新整理
        return busy ? beginGenerationRun(`mix:${sessionId}`) : undefined;
    }, [busy, sessionId, onBusyChange]);

    // 進對局：還沒開口的局用當前角色卡重取開場白。
    // 開場白是建局時寫死進 turns[0] 的一條訊息，作者改完卡回來本來看不到新的那句；
    // 已經聊過的局不動（refreshMixOpening 自己判），那是真實歷史。
    useEffect(() => {
        const res = refreshMixOpening(sessionId);
        if (res?.changed) {
            setSession(res.session);
            onToast("開場白已更新為角色卡最新的一版。");
        }
    }, [sessionId, onToast]);

    // 退出對局：跑一次收攤鉤子並收掉這一局的全部沙盒，別讓它們掛在頁面上。
    // 延後一拍再判：開發期的嚴格模式會「掛載 → 立刻解除安裝 → 再掛載」，
    // 直接在清理函數里收攤會在剛進對局時就把這一局收掉。
    useEffect(() => {
        liveMixGames.add(sessionId);
        return () => {
            liveMixGames.delete(sessionId);
            window.setTimeout(() => {
                if (!liveMixGames.has(sessionId)) void runMixSessionEnd(sessionId);
            }, 0);
        };
    }, [sessionId]);

    /**
     * 介面以玩家身份發一句話：走的是和輸入框一模一樣的路徑，不是特權通道。
     * 宣告放在「對局不存在」的提前返回之前——Hook 的呼叫順序不能隨渲染變；
     * 真正的實現在下面掛到 sayRef 上，傳給介面的這個函式身份始終不變。
     */
    const sayRef = useRef<(text: string) => void>(() => {});
    const panelSayRef = useRef<MixPanelSayState>(createMixPanelSayState());
    const handlePanelSay = useCallback((text: string) => { sayRef.current(text); }, []);

    /**
     * 信任模式機括的宿主能力：與沙盒面板同一套語義（儲存、記住的值、發言、聯結器、播放、
     * 對白按鈕狀態、提示），只是直接以函式遞給頁面裡跑的程式碼。
     */
    const trustedHost = useMemo<MixTrustedHost>(() => ({
        getState: () => getMixSession(sessionId)?.state ?? {},
        getStore: (materialId) => getMixSession(sessionId)?.mechanismStore?.[materialId] ?? {},
        setStore: (materialId, store) => handlePanelStore(materialId, store),
        setState: (patch) => handlePanelState(patch),
        say: (text) => { const t = text.trim().slice(0, 2000); if (t) handlePanelSay(t); },
        toast: (text) => { const t = text.trim().slice(0, 120); if (t) onToast(t); },
        mark: (materialId, id, state) => handlePanelMark(materialId, id, state),
        dialogueButton: (materialId, button) => handleDialogueButton(materialId, button),
        call: async (materialId, name, params) => {
            const material = getMixMaterial(materialId);
            const declared = material?.kind === "mechanism" ? material.connectors ?? [] : [];
            const key = name.trim().toLowerCase();
            if (!declared.includes(key)) throw new Error(`這件機括沒有宣告聯結器「${key}」。`);
            const connector = findMixConnector(key);
            if (!connector) { const err = new Error(`本機還沒有叫「${key}」的聯結器，到酒櫃的「聯結器」裡建立一個。`); (err as Error & { missing?: boolean }).missing = true; throw err; }
            const normalized = normalizeMixConnectorParams(params);
            if ("err" in normalized) throw new Error(normalized.err);
            if (!takeMixConnectorQuota(materialId)) throw new Error("呼叫太頻繁：每件機括每分鐘最多 30 次。");
            const result = await runMixConnector(connector, normalized.params);
            if (!result.ok) throw new Error(result.error);
            return { status: result.status, data: result.data };
        },
        play: (materialId, id, audio, type) => {
            const blob = audioToBlob(audio, type);
            if (!blob) { onToast("機括遞上來的音訊格式不對（要 data: URL、ArrayBuffer 或 Blob，24MB 以內）。"); return; }
            playMixAudio(blob, {
                onStart: () => { if (id) handlePanelMark(materialId, id, "playing"); },
                onEnd: () => { if (id) handlePanelMark(materialId, id, ""); },
                onError: (message) => { if (id) handlePanelMark(materialId, id, ""); onToast(message); },
            });
        },
        stop: () => stopMixAudio(),
        charName: () => getMixSession(sessionId)?.charName ?? "",
        userName: () => getMixSession(sessionId)?.userName || MIX_DEFAULT_USER_NAME,
    }), [sessionId, handlePanelStore, handlePanelState, handlePanelSay, handlePanelMark, onToast, handleDialogueButton]);

    // 進對局建例項（材料改過會重建），離開時收掉
    useEffect(() => {
        for (const material of trustedMechanisms) ensureMixTrusted(sessionId, material, trustedHost);
    }, [sessionId, trustedMechanisms, trustedHost]);

    /** 給坑位元件的公共引數 */
    const trustedBase = session
        ? { state: session.state ?? {}, charName: session.charName, userName: session.userName || MIX_DEFAULT_USER_NAME }
        : null;


    if (!session) {
        return (
            <div className="mix-game">
                <div className="mix-game-header">
                    <button type="button" className="mix-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={27} strokeWidth={1.3} /></button>
                    <div className="mix-game-title">對局不存在</div>
                    <span style={{ width: 32 }} />
                </div>
            </div>
        );
    }

    const run = async (action: (signal: AbortSignal, commit: () => void, onDelta: (chunk: string) => void) => Promise<MixReplyResult>, options?: { replaceLast?: boolean }) => {
        // busy 要等畫面更新才變；連點兩下靠 ref 擋，不會多送一次
        if (busy || busyRef.current) return;
        const controller = new AbortController();
        abortRef.current = controller;
        lastWasRerollRef.current = options?.replaceLast === true;
        setFailure("");
        setBusy(true);
        busyRef.current = true;
        liveRef.current = "";
        setLive("");
        const commit = () => setSession(getMixSession(sessionId));
        // 重說：寫成之前存檔裡還是原本那條，畫面先收起來
        const commitStart = () => {
            const stored = getMixSession(sessionId);
            setSession(stored && options?.replaceLast ? { ...stored, turns: stored.turns.slice(0, -1) } : stored);
        };
        const onDelta = (chunk: string) => {
            liveRef.current += chunk;
            if (liveFrameRef.current) return;
            liveFrameRef.current = window.requestAnimationFrame(() => {
                liveFrameRef.current = 0;
                setLive(liveRef.current);
            });
        };
        try {
            const pending = action(controller.signal, commit, onDelta);
            // 回溯那幾條在第一個 await 之前就落庫了，立刻回讀讓介面先變；
            // 傳送那條的落庫晚於這一拍（落杯前鉤子是非同步的），由引擎回撥 commit 補上
            commitStart();
            const result = await pending;
            commit();
            if (result.partial) onToast("收到一半斷線，已經收到的先留著；按「繼續」可以接下去（會再算一次）");
            return true;
        } catch (error) {
            commit();
            console.warn("[Mixology] 這一輪沒寫出來:", error);
            // 不是中文的多半是程式錯誤，不拿給她看
            const message = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : "出了點問題，再試一次。";
            if (!controller.signal.aborted) setFailure(message);
            return false;
        } finally {
            if (liveFrameRef.current) {
                window.cancelAnimationFrame(liveFrameRef.current);
                liveFrameRef.current = 0;
            }
            liveRef.current = "";
            setLive("");
            busyRef.current = false;
            setBusy(false);
        }
    };

    const handleSend = () => {
        const text = input.trim();
        if (!text) return;
        setInput("");
        // 一開口就把落點釘到底：使用者那一輪要等落杯前鉤子跑完才落庫，
        // 這中間介面還是「沒人開過口」的樣子，不釘住就會被拽回扉頁頂上
        stickRef.current = "bottom";
        panelSayRef.current = resetMixPanelSayState();
        const before = session.turns.length;
        void run((signal, commit, onDelta) => generateMixReply(sessionId, text, signal, commit, onDelta)).then((done) => {
            // 還沒存進對局就失敗：寫的字放回輸入框
            if (done === false && (getMixSession(sessionId)?.turns.length ?? 0) <= before) setInput((current) => current || text);
        });
    };

    const rerollLast = (reason = "") => {
        void run((signal, _commit, onDelta) => rerollMixReply(sessionId, signal, onDelta, reason), { replaceLast: true });
    };

    /** 使用者自己按才送；她那句已經在對局裡，不會多一句 */
    const retryReply = () => {
        stickRef.current = "bottom";
        const last = getMixSession(sessionId)?.turns.at(-1);
        if (lastWasRerollRef.current && last?.role === "assistant") {
            rerollLast(rewriteDraftRef.current?.turnId === last.id ? rewriteDraftRef.current.reason : "");
            return;
        }
        void run((signal, _commit, onDelta) => last?.role === "user"
            ? regenerateMixTail(sessionId, signal, onDelta)
            : continueMix(sessionId, signal, onDelta));
    };

    sayRef.current = (text: string) => {
        const decision = decideMixPanelSay(panelSayRef.current, {
            busy: busyRef.current,
            userActivated: hasRecentUserActivation(),
        });
        panelSayRef.current = decision.next;
        if (!decision.allow) {
            if (decision.reason === "auto-limit") onToast("介面連續自動發言，已暫停；請自己回一句。");
            return;
        }
        stickRef.current = "bottom";
        void run((signal, commit, onDelta) => generateMixReply(sessionId, text, signal, commit, onDelta));
    };

    const copyTurn = (turn: MixTurn) => {
        const done = () => onToast("已複製");
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(turn.text).then(done, () => onToast("複製失敗"));
            return;
        }
        const ta = document.createElement("textarea");
        ta.value = turn.text;
        document.body.appendChild(ta);
        ta.select();
        try { if (document.execCommand("copy")) done(); else onToast("複製失敗"); } catch { onToast("複製失敗"); }
        document.body.removeChild(ta);
    };

    const laterCount = (turnId: string) => {
        const idx = session.turns.findIndex((t) => t.id === turnId);
        return idx < 0 ? 0 : session.turns.length - idx - 1;
    };

    /**
     * 回溯到某一輪時機括能退到什麼程度：
     * exact = 那一輪留著快照，精確退回；oldest = 比保留視窗還早，只能退到現存最早的那份；
     * none = 一份快照都沒有（更新前的老對局），機括不動。
     * 後兩種要在彈窗裡說明白，別讓玩家以為機括也跟著回到了當時。
     */
    const mechanismRewindKind = (turnId: string): "exact" | "oldest" | "none" => {
        const idx = session.turns.findIndex((t) => t.id === turnId);
        if (idx < 0) return "exact";
        if (session.turns.slice(0, idx + 1).some((t) => t.mechanismStore)) return "exact";
        return session.turns.some((t) => t.mechanismStore) ? "oldest" : "none";
    };

    /** 本局有沒有機括：沒有就別拿這段說明打擾玩家 */
    const hasMechanism = () => mixSlotEntries(session.recipe.slots, "mechanism")
        .some((e) => getMixMaterial(e.materialId)?.kind === "mechanism");

    const mechanismRewindHint = (turnId: string) => {
        if (!hasMechanism()) return null;
        const kind = mechanismRewindKind(turnId);
        if (kind === "exact") return null;
        return (
            <>
                <br />
                {kind === "oldest"
                    ? `機括存檔僅保留最近 ${MIX_STORE_SNAPSHOT_TURNS} 輪，此輪已超出，機括資料將回退至現存最早的存檔。`
                    : "此輪無機括存檔，機括資料不會回退。"}
            </>
        );
    };

    /**
     * 儲存這一條編輯會不會連帶刪掉後文。
     * 玩家發言：後面的回覆是衝著舊發言寫的，要刪掉重新生成。
     * 角色回覆：後面每一輪都能按原文重畫時一條不刪；重畫不了才截斷
     *（它們的記住的值與機括儲存都是從這一輪累積算出來的，重算不了就只能作廢）。
     */
    const editWillTruncate = (turnId: string) => {
        const idx = session.turns.findIndex((t) => t.id === turnId);
        if (idx < 0 || idx === session.turns.length - 1) return false;
        if (session.turns[idx].role === "user") return true;
        return !canReplayMixFrom(session, idx);
    };

    const doRewind = (turnId: string) => {
        try {
            truncateMixAfterTurn(sessionId, turnId);
            setSession(getMixSession(sessionId));
        } catch (error) {
            onToast(error instanceof Error ? error.message : "回溯失敗");
        }
    };

    const saveEdit = () => {
        if (!editing) return;
        const target = session.turns.find((t) => t.id === editing.id);
        try {
            editMixTurn(sessionId, editing.id, editing.draft);
            setSession(getMixSession(sessionId));
        } catch (error) {
            // 存不進去（空白、那一條剛被收回）就把編輯框連同打好的字留著
            setSession(getMixSession(sessionId));
            onToast(error instanceof Error ? error.message : "儲存失敗");
            return;
        }
        setEditing(null);
        // 編輯的是玩家發言：直接續生成新回覆；編輯角色回覆則到此為止
        if (target?.role === "user") {
            void run((signal, _commit, onDelta) => regenerateMixTail(sessionId, signal, onDelta));
            return;
        }
        // 編輯的是角色回覆且本局帶鉤子機括：把新原文交給機括重新收數，不問、不彈窗。
        // 機括的標記行只有它自己的鉤子認得，不重跑就會留在正文裡裸奔；而"要不要重跑"
        // 從來不是玩家該決定的事——編輯完就該是編輯後的樣子。
        // 回滾基準由引擎自己找（前一輪的快照），這裡不做判斷。
        if (target?.role === "assistant") doEditSync(editing.id);
    };

    const doEditSync = (turnId: string) => {
        void runMixEditSync(sessionId, turnId).then((mode) => {
            setSession(getMixSession(sessionId));
            // 追加要說一聲：這一輪太舊、快照已不在，機括那兒會被記成兩筆
            onToast(mode === "replayed" ? "已按編輯後的內容重跑這一輪及之後各輪。"
                : mode === "appended" ? "已重跑這一輪（這一輪太舊，重畫不了後文，已截斷）。"
                : "重跑失敗，這一輪沒有變化。");
        });
    };

    /**
     * 換料：改本局方案快照的槽位，下一輪裝配時生效。
     * 生效條件仍然只在吧檯改方案時設定，這裡只管加進去和拿出來。
     */
    /**
     * 換裝前給歷史輪蓋戳。小票/小劇場是「每輪存原文 + 渲染程式碼現取」，局中換件後
     * 新程式碼解析不了舊格式的原文——所以在換裝這一刻，把還沒蓋過戳的舊輪標上
     * 現役件的 id，並把它的渲染皮快照進對局檔案（retiredRender）。此後這些輪
     * 永遠按當時的皮回放，舊件從酒櫃刪掉也不受影響；新輪不蓋戳、跟當前件走。
     * 原地編輯材料不經過這裡，「同一件改版全域換皮」的特性保留。
     */
    const stampRetiringSkin = (base: MixSession, kind: "ticket" | "encore"): MixSession => {
        const { entries } = resolveMixRecipeMaterials(base.recipe);
        const active = pickActiveMixMaterials(entries, buildMixConditionContext(base));
        const mats = (active[kind] ?? []).filter((m) => m.kind === kind);
        if (!mats.length) return base;
        // 老格式的輪（單塊無歸屬、沒蓋過戳）這一刻蓋上第一件的戳；多塊格式的輪塊自帶歸屬，不用戳
        const first = mats[0];
        let touched = false;
        const turns = base.turns.map((t) => {
            if (t.role !== "assistant") return t;
            if (kind === "ticket") {
                if (t.ticketRaws?.length || !t.ticketRaw || t.ticketId) return t;
                touched = true;
                return { ...t, ticketId: first.id };
            }
            if (t.encoreRaws?.length || !t.encoreRaw || t.encoreId) return t;
            touched = true;
            return { ...t, encoreId: first.id };
        });
        // 只快照真被歷史輪引用的件的皮——誰退役誰的舊輪都得有皮可回放，沒被引用的不佔檔案
        const referenced = new Set<string>();
        for (const t of turns) {
            if (t.role !== "assistant") continue;
            const blocks = kind === "ticket" ? mixTurnTicketBlocks(t) : mixTurnEncoreBlocks(t);
            for (const block of blocks) {
                if (block.id) referenced.add(block.id);
            }
        }
        const retired: Record<string, string> = { ...base.retiredRender };
        let snapped = false;
        for (const mat of mats) {
            if (!referenced.has(mat.id)) continue;
            const html = kind === "ticket"
                ? (mat.kind === "ticket" ? mat.renderHtml?.trim() ?? "" : "")
                : (mat.kind === "encore" && mat.contract?.trim() ? mixEncoreRenderHtml(mat).trim() : "");
            if (!html) continue;
            retired[mat.id] = html;
            snapped = true;
        }
        if (!touched && !snapped) return base;
        return { ...base, turns: touched ? turns : base.turns, retiredRender: snapped ? retired : base.retiredRender };
    };

    /** 寫回槽位；next 為空就把這一格清掉 */
    const writeSlot = (kind: MixMaterialKind, next: MixSlotEntry[]) => {
        // 寫回前重讀：畫面上的 session 可能落後於引擎剛寫進去的回覆
        const stored = getMixSession(sessionId) ?? session;
        const base = kind === "ticket" || kind === "encore" ? stampRetiringSkin(stored, kind) : stored;
        const slots = { ...base.recipe.slots };
        if (next.length) slots[kind] = next;
        else delete slots[kind];
        const updated: MixSession = { ...base, recipe: { ...base.recipe, slots }, updatedAt: Date.now() };
        saveMixSession(updated);
        setSession(getMixSession(sessionId));
    };

    /** 局內換材料：和吧檯一樣是「加進去 / 拿出來」，不是整格替換，免得一點就把疊好的幾件壓成一件 */
    const toggleSlotItem = (kind: MixMaterialKind, materialId: string) => {
        const entries = mixSlotEntries(session.recipe.slots, kind);
        const at = entries.findIndex((e) => e.materialId === materialId);
        if (at >= 0) {
            writeSlot(kind, entries.filter((_, i) => i !== at));
            onToast("已移出，下一輪生效。");
            return;
        }
        // 追加在末尾：疊放是按順序依次生效的，新加的排在已有的後面
        writeSlot(kind, [...entries, { materialId }]);
        onToast("已加入，下一輪生效。");
    };

    const clearSlot = (kind: MixMaterialKind) => {
        writeSlot(kind, []);
        setSlotPick(null);
        onToast("已清空這一格，下一輪生效。");
    };

    // 本局小票裡勾了「記住」的項：疊層編輯器裡變數條件的可選項。
    // 每次渲染現算——小票就幾件，比為它多背一個 memo 依賴划算
    const slotVarNames: string[] = [];
    for (const entry of mixSlotEntries(session.recipe.slots, "ticket")) {
        const mat = getMixMaterial(entry.materialId);
        if (mat?.kind !== "ticket") continue;
        for (const item of mat.vars ?? []) {
            const name = item.name.trim();
            if (name && !slotVarNames.includes(name)) slotVarNames.push(name);
        }
    }

    /**
     * 按塊取皮：塊的供稿材料還在場就用它現在的皮（原地改版全域換皮的特性保留）；
     * 不在場了優先用對局檔案裡的退役快照，檔案缺失（老資料）再找酒櫃裡同 id 的
     * 材料，都沒有才退回這一格現役第一件的皮。沒歸屬的塊直接用第一件。
     */
    const blockSkin = (
        kind: "ticket" | "encore",
        id: string | undefined,
        actives: { id: string; html: string }[],
    ): string | undefined => {
        const fallback = actives[0]?.html;
        if (!id) return fallback;
        const live = actives.find((a) => a.id === id);
        if (live) return live.html;
        const archived = session.retiredRender?.[id];
        if (archived) return archived;
        const mat = getMixMaterial(id);
        if (kind === "ticket" && mat?.kind === "ticket") {
            // 材料還在但明說沒皮（契約型無渲染）：這塊不上屏，不硬套別件的皮
            return mat.renderHtml?.trim() ? mat.renderHtml : undefined;
        }
        if (kind === "encore" && mat?.kind === "encore") {
            const html = mixEncoreRenderHtml(mat).trim();
            return html || undefined;
        }
        // 材料已刪又沒快照的老輪：退回第一件的皮，至少有得看
        return fallback;
    };
    const turnTicketFrames = (turn: MixTurn): TurnFrame[] =>
        mixTurnTicketBlocks(turn)
            .map((block, i) => ({ key: `t${i}`, html: blockSkin("ticket", block.id, assets.tickets) ?? "", raw: block.raw }))
            .filter((f) => f.html && f.raw);
    const turnEncoreFrames = (turn: MixTurn): TurnFrame[] =>
        mixTurnEncoreBlocks(turn)
            .map((block, i) => ({ key: `e${i}`, html: blockSkin("encore", block.id, assets.aiEncores) ?? "", raw: block.raw }))
            .filter((f) => f.html && f.raw);

    const lastTurn = session.turns[session.turns.length - 1];
    const rewriteCard = confirm?.type === "why" ? getMixMaterial(mixSlotEntries(session.recipe.slots, "character")[0]?.materialId ?? "") : null;
    const canReroll = !busy && lastTurn?.role === "assistant" && session.turns.length > 1;

    /** 背景觀感微調：蒙版提亮（0=原樣，100=無蒙版）與封面模糊，按局儲存 */
    const [bgTuneOpen, setBgTuneOpen] = useState(false);
    const bgTune = session.bgTune ?? { mask: 0, blur: 0 };
    const setBgTune = (next: { mask: number; blur: number }) => {
        const updated: MixSession = { ...(getMixSession(sessionId) ?? session), bgTune: next };
        saveMixSession(updated);
        setSession(updated);
    };
    // 外觀 CSS 與機括介面是照深底寫的：這種局走夜裡的窗景
    const mechanismInUse = mixSlotEntries(session.recipe.slots, "mechanism").length > 0;
    const bgStyle: CSSProperties & Record<string, string> = {
        ...(assets.cover ? { backgroundImage: `url(${assets.cover})` } : {}),
        "--mix-bg-mask": String(Math.max(0, 1 - bgTune.mask / 100)),
        // 負亮度 = 蒙版全開之外再壓一層勻黑（-40 → 0.4），比預設三段蒙版更暗
        "--mix-bg-dim": String(Math.max(0, -bgTune.mask) / 100),
        "--mix-bg-blur": `${bgTune.blur}px`,
    };

    return (
        <div className="mix-game mix-garnish-scope" style={stateCssVars} data-scene={assets.garnishCss || mechanismInUse ? "night" : undefined}>
            {/* 裝飾是可分享材料裡唯一直接進主文件的程式碼，注入前先收口到本畫面 */}
            {assets.garnishCss ? <style>{scopeMixCss(assets.garnishCss)}</style> : null}
            <div className="mix-game-bg" data-bg={assets.cover ? "cover" : assets.garnishCss ? undefined : "window"} style={bgStyle} />
            <div className="mix-game-header">
                <button type="button" className="mix-icon-btn" onClick={onBack} aria-label="返回"><ChevronLeft size={20} /></button>
                <div className="mix-game-title">{session.charName}</div>
                {slotGroups.header.map(({ material, layout }) => (
                    <button
                        key={material.id}
                        type="button"
                        className="mix-icon-btn mix-slot-btn"
                        data-on={dockOpen[material.id] ? "true" : undefined}
                        onClick={() => toggleDock(material.id)}
                        aria-label={material.name}
                        title={material.name}
                    >
                        {layout.icon || "◈"}
                    </button>
                ))}
                <button type="button" className="mix-icon-btn" onClick={() => setBgTuneOpen((v) => !v)} aria-label="背景觀感" title="背景觀感">
                    <Sun size={19} />
                </button>
                <button type="button" className="mix-icon-btn" onClick={() => setRecipeOpen(true)} disabled={busy} aria-label="修改方案" title="修改方案">
                    <MoreHorizontal size={20} />
                </button>
            </div>
            {bgTuneOpen ? (
                <>
                    <div className="mix-bgtune-mask" onClick={() => setBgTuneOpen(false)} />
                    <div className="mix-bgtune">
                        <label className="mix-bgtune-row">
                            <span>背景清晰</span>
                            <input
                                type="range"
                                min={-40}
                                max={100}
                                step={1}
                                value={bgTune.mask}
                                onChange={(e) => setBgTune({ ...bgTune, mask: Number(e.target.value) })}
                            />
                        </label>
                        <label className="mix-bgtune-row">
                            <span>背景模糊</span>
                            <input
                                type="range"
                                min={0}
                                max={20}
                                step={1}
                                value={bgTune.blur}
                                onChange={(e) => setBgTune({ ...bgTune, blur: Number(e.target.value) })}
                            />
                        </label>
                        <button type="button" className="mix-bgtune-reset" onClick={() => setBgTune({ mask: 0, blur: 0 })}>恢復預設</button>
                    </div>
                </>
            ) : null}
            <StateBar state={session.state ?? {}} />
            {!panelsHidden && slotGroups.header.some(({ material }) => dockOpen[material.id]) ? (
                <div className="mix-dock-drop" data-from="header">
                    {slotGroups.header.filter(({ material }) => dockOpen[material.id]).map(({ material, layout }) => (
                        <MixMechanismInline
                            key={material.id}
                            sessionId={sessionId}
                            materialId={material.id}
                            name={material.name}
                            html={material.panelHtml ?? ""}
                            state={session.state ?? {}}
                            store={session.mechanismStore?.[material.id] ?? {}}
                            plateDefault={layout.plate !== false}
                            onStore={handlePanelStore}
                            onState={handlePanelState}
                            onSay={handlePanelSay}
                            connectors={material.connectors}
                            onMark={handlePanelMark}
                            onDialogueButton={handleDialogueButton}
                            onToast={onToast}
                        />
                    ))}
                </div>
            ) : null}
            <div
                className="mix-game-scroll"
                ref={scrollRef}
                data-entering={entering ? "true" : undefined}
                onScroll={handleScroll}
                onWheel={markGesture}
                onTouchStart={markGesture}
                onTouchMove={markGesture}
                onPointerDown={markGesture}
            >
                {assets.canvasHtml ? (
                    <div className="mix-game-canvas">
                        <MixRichText text={assets.canvasHtml} />
                    </div>
                ) : null}
                {slotGroups["flow-top"].map(({ material, layout }) => (
                    <div className="mix-flow-panel" data-at="top" key={material.id}>
                        <MixMechanismInline
                            sessionId={sessionId}
                            materialId={material.id}
                            name={material.name}
                            html={material.panelHtml ?? ""}
                            state={session.state ?? {}}
                            store={session.mechanismStore?.[material.id] ?? {}}
                            plateDefault={layout.plate !== false}
                            onStore={handlePanelStore}
                            onState={handlePanelState}
                            onSay={handlePanelSay}
                            connectors={material.connectors}
                            onMark={handlePanelMark}
                            onDialogueButton={handleDialogueButton}
                            onToast={onToast}
                        />
                    </div>
                ))}
                {hiddenTurnCount > 0 ? (
                    <button type="button" className="mix-load-more" onClick={loadMoreTurns}>
                        檢視更早的 {Math.min(MIX_LOAD_MORE_TURNS, hiddenTurnCount)} 條 · 還有 {hiddenTurnCount} 條
                    </button>
                ) : null}
                {session.turns.slice(hiddenTurnCount).map((turn, offset) => {
                    const idx = hiddenTurnCount + offset;
                    const isLast = idx === session.turns.length - 1;
                    const actions = (
                        <TurnActions
                            align={turn.role === "user" ? "right" : "left"}
                            disabled={busy}
                            canRewind={!isLast}
                            onCopy={() => copyTurn(turn)}
                            onRewind={() => setConfirm({ type: "rewind", turnId: turn.id })}
                            onEdit={() => setEditing({ id: turn.id, draft: mixTurnRawText(turn) })}
                            onWhy={isLast && turn.role === "assistant" && session.turns.length > 1 ? () => {
                                setRewriteReason(rewriteDraftRef.current?.turnId === turn.id ? rewriteDraftRef.current.reason : "");
                                setConfirm({ type: "why", turnId: turn.id });
                            } : undefined}
                            key={`act-${turn.id}`}
                        />
                    );
                    return turn.role === "user" ? (
                        <div className="mix-user-turn" data-with-actions="true" data-turn-id={turn.id} key={turn.id}>
                            <div className="mix-user-bubble">{turn.text}</div>
                            {actions}
                        </div>
                    ) : (
                        <div className="mix-assistant-turn" key={turn.id} data-turn={turn.id} data-turn-id={turn.id}>
                            <AssistantTurn turn={turn} ticketFrames={turnTicketFrames(turn)} encoreFrames={turnEncoreFrames(turn)} filterRules={assets.filterRules} state={turn.state} dialogue={dialogueFor(turn.id)} />
                            {/* 信任模式機括的坑位：prose 拿這一輪的正文容器本身，turn 在正文下方給一塊 */}
                            {trustedBase ? trustedMechanisms.map((material) => {
                                const shownText = applyMixFilterRules(turn.text, assets.filterRules, "display");
                                const store = session.mechanismStore?.[material.id] ?? {};
                                return (
                                    <div key={material.id} className="mix-trusted-turn">
                                        <MixTrustedSlot sessionId={sessionId} materialId={material.id} slot="prose" turnId={turn.id} text={shownText} index={idx} store={store} {...trustedBase}
                                            target={() => document.querySelector<HTMLElement>(`.mix-game [data-turn="${turn.id}"] .mix-prose`)} />
                                        <MixTrustedSlot sessionId={sessionId} materialId={material.id} slot="turn" turnId={turn.id} text={shownText} index={idx} store={store} {...trustedBase} />
                                    </div>
                                );
                            }) : null}
                            {actions}
                        </div>
                    );
                })}
                {busy ? (() => {
                    // 流式過程中同樣過一遍「僅顯示」濾網，寫出來的樣子和落庫後一致
                    const shown = applyMixFilterRules(mixStreamText(live), assets.filterRules, "display");
                    return shown ? (
                        <div className="mix-live-turn">
                            <MixProseView text={shown} streaming />
                        </div>
                    ) : (
                        <div className="mix-game-thinking" aria-label="生成中">
                            <span /><span /><span />
                        </div>
                    );
                })() : null}
                {!busy && (failure || lastTurn?.role === "user") ? (
                    <div className="mix-turn-failed" role="alert">
                        <p>{failure ? `沒寫出來：${failure}` : "這句還沒有回應。"}</p>
                        <button type="button" className="mix-pill-btn" onClick={retryReply}>再試一次</button>
                    </div>
                ) : null}
                {trustedBase ? trustedMechanisms.map((material) => (
                    <MixTrustedSlot key={`b-${material.id}`} sessionId={sessionId} materialId={material.id} slot="bottom" store={session.mechanismStore?.[material.id] ?? {}} {...trustedBase} className="mix-trusted-slot mix-flow-panel" />
                )) : null}
                {slotGroups["flow-bottom"].map(({ material, layout }) => (
                    <div className="mix-flow-panel" data-at="bottom" key={material.id}>
                        <MixMechanismInline
                            sessionId={sessionId}
                            materialId={material.id}
                            name={material.name}
                            html={material.panelHtml ?? ""}
                            state={session.state ?? {}}
                            store={session.mechanismStore?.[material.id] ?? {}}
                            plateDefault={layout.plate !== false}
                            onStore={handlePanelStore}
                            onState={handlePanelState}
                            onSay={handlePanelSay}
                            connectors={material.connectors}
                            onMark={handlePanelMark}
                            onDialogueButton={handleDialogueButton}
                            onToast={onToast}
                        />
                    </div>
                ))}
                {assets.encoreStatics.map((item) => (
                    <div className="mix-encore-inline" key={item.id}>
                        <MixRichText text={item.html} />
                    </div>
                ))}
            </div>
            {/* 無介面的機括：沙盒照常掛著、照常收對白事件，只是什麼都不畫 */}
            {slotGroups.hidden.length ? (
                <div hidden aria-hidden="true">
                    {slotGroups.hidden.map(({ material }) => (
                        <MixMechanismInline
                            key={material.id}
                            sessionId={sessionId}
                            materialId={material.id}
                            name={material.name}
                            html={material.panelHtml ?? ""}
                            state={session.state ?? {}}
                            store={session.mechanismStore?.[material.id] ?? {}}
                            onStore={handlePanelStore}
                            onState={handlePanelState}
                            onSay={handlePanelSay}
                            connectors={material.connectors}
                            onMark={handlePanelMark}
                            onDialogueButton={handleDialogueButton}
                            onToast={onToast}
                        />
                    ))}
                </div>
            ) : null}
            {trustedBase && trustedMechanisms.length && !panelsHidden ? (
                <div className="mix-panel-layer" data-trusted="true">
                    {trustedMechanisms.map((material) => (
                        <MixTrustedSlot key={`f-${material.id}`} sessionId={sessionId} materialId={material.id} slot="float" store={session.mechanismStore?.[material.id] ?? {}} {...trustedBase} className="mix-trusted-float" />
                    ))}
                </div>
            ) : null}
            {slotGroups.float.length && !panelsHidden ? (
                <div className="mix-panel-layer">
                    {slotGroups.float.map(({ material, layout }) => (
                        <MixMechanismPanel
                            key={material.id}
                            sessionId={sessionId}
                            materialId={material.id}
                            name={material.name}
                            layout={layout}
                            html={material.panelHtml ?? ""}
                            state={session.state ?? {}}
                            store={session.mechanismStore?.[material.id] ?? {}}
                            onStore={handlePanelStore}
                            onState={handlePanelState}
                            onSay={handlePanelSay}
                            connectors={material.connectors}
                            onMark={handlePanelMark}
                            onDialogueButton={handleDialogueButton}
                            onToast={onToast}
                            onBox={handlePanelBox}
                        />
                    ))}
                </div>
            ) : null}
            {!panelsHidden && [...slotGroups["inputbar-left"], ...slotGroups["inputbar-right"]].some(({ material }) => dockOpen[material.id]) ? (
                <div className="mix-dock-drop" data-from="input">
                    {[...slotGroups["inputbar-left"], ...slotGroups["inputbar-right"]].filter(({ material }) => dockOpen[material.id]).map(({ material, layout }) => (
                        <MixMechanismInline
                            key={material.id}
                            sessionId={sessionId}
                            materialId={material.id}
                            name={material.name}
                            html={material.panelHtml ?? ""}
                            state={session.state ?? {}}
                            store={session.mechanismStore?.[material.id] ?? {}}
                            plateDefault={layout.plate !== false}
                            onStore={handlePanelStore}
                            onState={handlePanelState}
                            onSay={handlePanelSay}
                            connectors={material.connectors}
                            onMark={handlePanelMark}
                            onDialogueButton={handleDialogueButton}
                            onToast={onToast}
                        />
                    ))}
                </div>
            ) : null}
            <div className="mix-game-inputbar" {...steadyTap}>
                {slotGroups["inputbar-left"].map(({ material, layout }) => (
                    <button
                        key={material.id}
                        type="button"
                        className="mix-icon-btn mix-slot-btn"
                        data-on={dockOpen[material.id] ? "true" : undefined}
                        onClick={() => toggleDock(material.id)}
                        aria-label={material.name}
                        title={material.name}
                    >
                        {layout.icon || "◈"}
                    </button>
                ))}
                <button
                    type="button"
                    className="mix-icon-btn"
                    onClick={() => { rewriteDraftRef.current = null; rerollLast(); }}
                    disabled={!canReroll}
                    aria-label="重說"
                    title="重說"
                >
                    <RotateCcw size={18} />
                </button>
                <textarea
                    ref={inputRef}
                    className="mix-game-input"
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                        // 組字中的 Enter 是選字，不是送出
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                            e.preventDefault();
                            handleSend();
                        }
                    }}
                    placeholder={busy ? "調製中…" : "說點什麼…"}
                    disabled={busy}
                />
                <button
                    type="button"
                    className="mix-icon-btn"
                    onClick={() => void run((signal, _commit, onDelta) => continueMix(sessionId, signal, onDelta))}
                    disabled={busy}
                    aria-label="繼續生成"
                    title="繼續生成"
                >
                    <WandSparkles size={18} />
                </button>
                {slotGroups["inputbar-right"].map(({ material, layout }) => (
                    <button
                        key={material.id}
                        type="button"
                        className="mix-icon-btn mix-slot-btn"
                        data-on={dockOpen[material.id] ? "true" : undefined}
                        onClick={() => toggleDock(material.id)}
                        aria-label={material.name}
                        title={material.name}
                    >
                        {layout.icon || "◈"}
                    </button>
                ))}
                <button type="button" className="mix-send-btn" onClick={handleSend} disabled={busy || !input.trim()} aria-label="傳送">
                    <Send size={16} />
                </button>
            </div>

            {/* 修改方案：換本局的槽位材料 */}
            {recipeOpen ? (
                <div className="mix-sheet-mask" onClick={() => setRecipeOpen(false)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">修改方案</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setRecipeOpen(false)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-struct-note">只改這一局，下一輪生成時生效，已寫出的內容不變；不影響吧檯裡儲存的方案。</div>
                            <div className="mix-panel-ops">
                                {panels.length ? (
                                    <>
                                        <button type="button" className="mix-dock-chip" data-on={panelsHidden ? "true" : undefined} onClick={() => setPanelsHidden((v) => !v)}>
                                            {panelsHidden ? "顯示機括介面" : "收起機括介面"}
                                        </button>
                                        <button type="button" className="mix-dock-chip" onClick={() => { resetPanelBoxes(); onToast("機括介面已歸位。"); }}>
                                            介面歸位
                                        </button>
                                    </>
                                ) : null}
                                <button
                                    type="button"
                                    className="mix-dock-chip"
                                    data-on={session.historyLimit || histOpen ? "true" : undefined}
                                    onClick={() => setHistOpen((v) => !v)}
                                >
                                    {session.historyLimit ? `回傳近 ${session.historyLimit} 輪` : "回傳全部歷史"}
                                </button>
                                {mixSlotEntries(session.recipe.slots, "filter").length ? (
                                    <button type="button" className="mix-dock-chip" disabled={busy} onClick={() => setConfirm({ type: "refilter" })}>
                                        對歷史重跑濾網
                                    </button>
                                ) : null}
                            </div>
                            {histOpen ? (
                                <div className="mix-histlimit">
                                    <span>回傳輪數</span>
                                    <input
                                        type="range"
                                        min={2}
                                        max={60}
                                        step={1}
                                        value={session.historyLimit ?? 60}
                                        onChange={(e) => setHistoryLimit(Number(e.target.value))}
                                    />
                                    <b>{session.historyLimit ?? "不限"}</b>
                                    <button type="button" className="mix-dock-chip" onClick={() => setHistoryLimit(undefined)}>不限</button>
                                </div>
                            ) : null}
                            <div className="mix-bar-hint">左右滑動切換槽位 · 點選槽位整理材料、順序與生效條件</div>
                            <div className="mix-wheel" ref={wheelRef} onScroll={handleWheelScroll}>
                                {MIX_SLOT_ORDER.map((kind) => {
                                    const stack = mixSlotEntries(session.recipe.slots, kind);
                                    const mat = stack[0] ? getMixMaterial(stack[0].materialId) : null;
                                    const extra = stack.length - 1;
                                    const locked = kind === "character";
                                    // 角色卡本局不可換，但原地編輯放行（與酒櫃同一條准入線：
                                    // 官方出廠件、匯入的別人的卡不給改）。引擎每輪從酒櫃即時取卡，
                                    // 改完下一輪生效，「同一件改版全域換皮」照舊
                                    const charEditable = locked && mat ? !isMixBuiltinId(mat.id) && !mat.imported : false;
                                    return (
                                        <div
                                            className="mix-slot"
                                            data-filled={mat ? "true" : undefined}
                                            data-locked={locked && !charEditable ? "true" : undefined}
                                            key={kind}
                                            onClick={() => {
                                                if (!locked) { setSlotEdit(kind); return; }
                                                if (charEditable && mat) setMatEditor({ kind: "character", initial: mat });
                                                else if (mat) onToast("官方出廠件和匯入的別人的角色卡不能編輯。");
                                            }}
                                        >
                                            <div className="mix-slot-kind">
                                                <b>{MIX_KIND_LABELS[kind]}</b>
                                                {locked ? <i>{charEditable ? "不可換 · 點選編輯" : "本局不可換"}</i> : <i>可留空</i>}
                                            </div>
                                            <div className="mix-slot-body">
                                                {mat ? (
                                                    <>
                                                        {mat.cover ? (
                                                            // eslint-disable-next-line @next/next/no-img-element
                                                            <img className="mix-slot-cover" src={mat.cover} alt={mat.name} />
                                                        ) : (
                                                            <div className="mix-slot-glyph">{kind === "character" ? firstChar(session.charName) : <KindGlyph kind={kind} size={34} />}</div>
                                                        )}
                                                        <div className="mix-slot-name">{mat.name}{extra > 0 ? ` +${extra}` : ""}</div>
                                                        {mat.hook ? <div className="mix-slot-hook">{mat.hook}</div> : null}
                                                    </>
                                                ) : locked ? (
                                                    <>
                                                        <div className="mix-slot-glyph">{kind === "character" ? firstChar(session.charName) : <KindGlyph kind={kind} size={34} />}</div>
                                                        <div className="mix-slot-name">{session.charName}</div>
                                                    </>
                                                ) : (
                                                    <>
                                                        <div className="mix-slot-plus"><Plus size={26} /></div>
                                                        <div className="mix-slot-empty-text">從酒櫃裡挑一件{MIX_KIND_LABELS[kind]}</div>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="mix-wheel-dots">
                                {MIX_SLOT_ORDER.map((kind, i) => (
                                    <span className="mix-wheel-dot" data-active={i === wheelIndex ? "true" : undefined} key={kind} />
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 局內疊層編輯：與吧檯同一套（排序 / 生效條件 / 移除），改動即存、下一輪生效 */}
            {slotEdit ? (
                <MixSlotEditor
                    kind={slotEdit}
                    entries={mixSlotEntries(session.recipe.slots, slotEdit)}
                    resolve={(id) => getMixMaterial(id)}
                    varNames={slotVarNames}
                    onChange={(next) => writeSlot(slotEdit, next)}
                    onPickMore={() => setSlotPick(slotEdit)}
                    onEdit={(material) => setMatEditor({ kind: material.kind, initial: material })}
                    onCreate={() => setMatEditor({ kind: slotEdit, slot: slotEdit })}
                    onClose={() => setSlotEdit(null)}
                />
            ) : null}

            {slotPick ? (
                <div className="mix-sheet-mask" onClick={() => setSlotPick(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">
                                {MIX_KIND_LABELS[slotPick]} · 已放 {mixSlotEntries(session.recipe.slots, slotPick).length} 件
                            </div>
                            <button type="button" className="mix-icon-btn" onClick={() => setMatEditor({ kind: slotPick, slot: slotPick })} aria-label={`自建一件${MIX_KIND_LABELS[slotPick]}`} title={`自建一件${MIX_KIND_LABELS[slotPick]}`}><Plus size={18} /></button>
                            <button type="button" className="mix-icon-btn" onClick={() => setSlotPick(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-bar-hint">點一下加入或移出 · 疊了多件按從上到下的順序依次生效</div>
                            <div className="mix-mat-list">
                                {mixSlotEntries(session.recipe.slots, slotPick).length ? (
                                    <div className="mix-mat-row" onClick={() => clearSlot(slotPick)}>
                                        <div className="mix-mat-row-glyph"><X size={18} /></div>
                                        <div className="mix-mat-info">
                                            <div className="mix-mat-name"><span>不用這味 · 清空槽位</span></div>
                                        </div>
                                    </div>
                                ) : null}
                                {listMixPickables(slotPick).map((m) => (
                                    <div className="mix-mat-row" data-kind={m.kind} onClick={() => toggleSlotItem(slotPick, m.id)} key={m.id}>
                                        <div className="mix-mat-row-glyph"><KindGlyph kind={m.kind} size={22} /></div>
                                        <div className="mix-mat-info">
                                            <div className="mix-mat-name">
                                                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{m.name}</span>
                                                {(() => {
                                                    const at = mixSlotEntries(session.recipe.slots, slotPick).findIndex((e: MixSlotEntry) => e.materialId === m.id);
                                                    // 疊了多件時標出它排第幾，順序就是生效順序
                                                    return at >= 0 ? <span className="mix-mat-badge">已放{mixSlotEntries(session.recipe.slots, slotPick).length > 1 ? ` · 第 ${at + 1} 件` : ""}</span> : null;
                                                })()}
                                            </div>
                                            {m.hook ? <div className="mix-mat-hook">{m.hook}</div> : null}
                                        </div>
                                        {/* 與酒櫃同一條准入線：官方出廠件、從酒材頁拿來的別人的材料都不給編輯 */}
                                        {!isMixBuiltinId(m.id) && !m.imported ? (
                                            <button
                                                type="button"
                                                className="mix-icon-btn"
                                                style={{ flex: "0 0 auto", alignSelf: "center" }}
                                                onClick={(e) => { e.stopPropagation(); setMatEditor({ kind: m.kind, initial: m }); }}
                                                aria-label="編輯"
                                            >
                                                <Pencil size={15} />
                                            </button>
                                        ) : null}
                                    </div>
                                ))}
                                {listMixPickables(slotPick).length === 0 ? (
                                    <div className="mix-comment-empty">酒櫃裡還沒有{MIX_KIND_LABELS[slotPick]}——點右上角的「+」現場自建一件。</div>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 局內材料編輯/新建：複用酒櫃的建立彈窗。儲存邏輯與酒櫃同款——
                保留雲端釋出關聯、機括改完收掉舊沙盒；從「+」新建的順手放進那一格 */}
            {matEditor ? (
                <div className="mix-sheet-mask">
                    <div className="mix-sheet" style={{ maxHeight: "92%" }} onClick={(e) => e.stopPropagation()} onInput={() => { matTouchedRef.current = true; }}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">{matEditor.initial ? "編輯" : "自建"}{MIX_KIND_LABELS[matEditor.kind]}</div>
                            <button type="button" className="mix-icon-btn" onClick={closeMatEditor} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <MixMaterialEditor
                                key={matEditor.initial?.id ?? "new"}
                                kind={matEditor.kind}
                                initial={matEditor.initial}
                                onSave={(material) => {
                                    // 編輯器不經手釋出記賬欄位，儲存時從原件帶回來，別把雲端關聯弄丟
                                    saveMixMaterial(matEditor.initial?.publishedId
                                        ? { ...material, publishedId: matEditor.initial.publishedId, publishedAt: matEditor.initial.publishedAt }
                                        : material);
                                    // 機括改完，正在跑的沙盒裡還是老程式碼——收掉，下次呼叫重建
                                    if (material.kind === "mechanism") { disposeMixSandboxesForMaterial(material.id); disposeMixTrustedForMaterial(material.id); }
                                    if (matEditor.slot && !matEditor.initial) {
                                        // 從「+」現場新建的就是為這一格建的：儲存即入格，排在已有的後面
                                        writeSlot(matEditor.slot, [...mixSlotEntries(session.recipe.slots, matEditor.slot), { materialId: material.id }]);
                                        onToast(`「${material.name}」已入櫃並放進本局，下一輪生效。`);
                                    } else {
                                        if (material.kind === "character" && material.id === mixSlotEntries(session.recipe.slots, "character")[0]?.materialId) {
                                            // 改的是本局這張角色卡：charName 快照要對齊——生成時的
                                            // meta 與機括鉤子讀的都是快照，不是酒櫃裡的即時卡；
                                            // 還沒開口的局順手把開場白換成新版（refreshMixOpening 自己判）
                                            const fresh = getMixSession(sessionId);
                                            const nextName = material.charName?.trim() || material.name;
                                            if (fresh && nextName && nextName !== fresh.charName) saveMixSession({ ...fresh, charName: nextName });
                                            refreshMixOpening(sessionId);
                                        }
                                        setSession(getMixSession(sessionId));
                                        onToast(`「${material.name}」已更新，下一輪生效。`);
                                    }
                                    setMatEditor(null);
                                }}
                                onCancel={closeMatEditor}
                            />
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 編輯訊息：大彈窗，assistant 輪編輯的是含格式塊的原始輸出 */}
            {editing ? (() => {
                const editingTurn = session.turns.find((t) => t.id === editing.id);
                return (
                    <div className="mix-sheet-mask" data-kb-own="" ref={editMaskRef} onClick={() => {
                        // 改過就不收，免得手滑點到旁邊整段白改；要放棄按「取消」
                        if (editingTurn && editing.draft === mixTurnRawText(editingTurn)) setEditing(null);
                    }}>
                        <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                            <div className="mix-sheet-head">
                                <div className="mix-sheet-title">編輯訊息</div>
                                <button type="button" className="mix-icon-btn" onClick={() => setEditing(null)} aria-label="關閉"><X size={18} /></button>
                            </div>
                            <div className="mix-sheet-body">
                                {editingTurn?.role === "assistant" ? (
                                    <div className="mix-struct-note">
                                        這裡是這一輪的<b>原始輸出</b>——[狀態列]/[小劇場] 塊也在裡面。
                                        模型輸出掉了格式可以在這兒手動修，儲存後會重新解析渲染。
                                    </div>
                                ) : null}
                                <textarea
                                    className="mix-textarea mix-edit-large"
                                    value={editing.draft}
                                    onChange={(e) => setEditing({ id: editing.id, draft: e.target.value })}
                                />
                                <div className="mix-turn-edit-actions">
                                    <button type="button" className="mix-pill-btn" data-tone="ghost" onClick={() => setEditing(null)}>取消</button>
                                    <button
                                        type="button"
                                        className="mix-pill-btn"
                                        onClick={() => {
                                            if (editWillTruncate(editing.id)) setConfirm({ type: "edit", turnId: editing.id });
                                            else saveEdit();
                                        }}
                                    >
                                        儲存{editingTurn?.role === "user" ? "並重新生成" : ""}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })() : null}

            {confirm?.type === "leave-editor" ? (
                <MixConfirm
                    title="還沒存，要離開嗎？"
                    body="剛才填的內容會不見。"
                    confirmText="不存了"
                    tone="danger"
                    onCancel={() => setConfirm(null)}
                    onConfirm={() => { setConfirm(null); setMatEditor(null); }}
                />
            ) : confirm?.type === "refilter" ? (
                <MixConfirm
                    title="對歷史重跑濾網？"
                    body={<>把本局每一條 AI 正文按目前生效的「進上下文」規則再洗一遍，存的和發回模型的歷史都會改。<br />「僅顯示」規則本來就對全部歷史即時生效，不在此列。原始輸出會保留，之後編輯看到的仍是模型原話。</>}
                    confirmText="重跑"
                    onCancel={() => setConfirm(null)}
                    onConfirm={() => {
                        setConfirm(null);
                        try {
                            const result = rerunMixFilters(sessionId);
                            setSession(getMixSession(sessionId));
                            if (!result.rules) onToast("目前方案裡沒有「進上下文」的濾網規則，歷史沒有改動。");
                            else if (!result.changed) onToast(`按 ${result.rules} 條規則重跑了 ${result.total} 則回覆，沒有需要改的。`);
                            else onToast(`按 ${result.rules} 條規則重跑了 ${result.total} 則回覆，${result.changed} 則有改動。`);
                        } catch (error) {
                            onToast(error instanceof Error ? error.message : "重跑失敗");
                        }
                    }}
                />
            ) : confirm?.type === "why" ? (
                <MixConfirm
                    title="重說這一條？"
                    body="沒寫成就放回原本的。"
                    confirmText="重說"
                    onCancel={() => setConfirm(null)}
                    onConfirm={() => {
                        const reason = rewriteReason.trim();
                        rewriteDraftRef.current = reason ? { turnId: confirm.turnId, reason } : null;
                        setConfirm(null);
                        rerollLast(reason);
                    }}
                >
                    <RewriteReason value={rewriteReason} onChange={setRewriteReason} persona={rewriteCard?.kind === "character" ? rewriteCard.baseInfo : undefined} />
                </MixConfirm>
            ) : confirm ? (
                <MixConfirm
                    title={confirm.type === "rewind" ? "回溯到這條訊息？" : "儲存修改？"}
                    body={confirm.type === "rewind"
                        ? <>這條訊息之後的 {laterCount(confirm.turnId)} 條內容將被刪除。{mechanismRewindHint(confirm.turnId)}</>
                        : `儲存後，這條訊息之後的 ${laterCount(confirm.turnId)} 條內容將被刪除${session.turns.find((t) => t.id === confirm.turnId)?.role === "user" ? "，並重新生成回覆" : ""}。`}
                    confirmText={confirm.type === "rewind" ? "回溯" : "儲存"}
                    tone="danger"
                    onCancel={() => setConfirm(null)}
                    onConfirm={() => {
                        const target = confirm;
                        setConfirm(null);
                        if (target.type === "rewind") doRewind(target.turnId);
                        else saveEdit();
                    }}
                />
            ) : null}

        </div>
    );
}
