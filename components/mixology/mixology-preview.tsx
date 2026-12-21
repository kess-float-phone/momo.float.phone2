"use client";

// 獨家特調 · 材料預覽：那幾類"要眼見為實"的材料，編輯器與詳情頁共用同一套試穿——
// 小票喂示例資料渲染，裝飾套在樣例正文上，尾調進沙盒跑，濾網拿樣文試洗，
// 機括擺進一塊假的對局畫面裡，介面能拖能點、鉤子能當場跑一遍看它還回來什麼。

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, Copy, Play, X } from "lucide-react";
import { MixProseView, type MixProseDialogue } from "./prose-view";
import { MixRichText } from "./rich-text";
import { MixTicketFrame } from "./ticket-frame";
import { MixMechanismInline, MixMechanismPanel, sendMixDialogue } from "./mechanism-panel";
import { primeMixAudio } from "@/lib/mixology/audio-player";
import { scopeMixCss } from "@/lib/mixology/css-scope";
import { MIX_HOOK_LABELS, type MixHook } from "@/lib/mixology/mechanism-protocol";
import { disposeMixSandboxesForMaterial, runMixHook } from "@/lib/mixology/mechanism-runtime";
import { disposeMixTrusted, ensureMixTrusted, runMixTrustedHook, sendMixTrustedDialogue, type MixTrustedHost } from "@/lib/mixology/trusted-runtime";
import { MixTrustedSlot } from "./trusted-slot";
import { applyMixFilterRules } from "@/lib/mixology/prose";
import { MIX_CRAFT_PROMPTS } from "@/lib/mixology/crafting-guides";
import { MIX_KIND_LABELS, mixEncoreRenderHtml, type MixDialogueButton, type MixFilterRule, type MixMaterial, type MixMaterialKind, type MixPanelLayout, type MixState } from "@/lib/mixology/types";

/** 裝飾預覽用的樣例正文：覆蓋五種正文標記，方便作者一眼看全 */
const GARNISH_SAMPLE = [
    "【便利店 · 打烊前十分鐘】",
    "他把最後一排關東煮的竹籤碼齊，抬眼看見你還站在門口沒走。",
    "「傘帶了嗎。」不是問句，是陳述。*每次都這樣，明知故問。*",
    "外頭的雨把整條街敲得發亮，~只剩這一盞燈還醒著~。",
].join("\n");

export type MixPreviewTarget =
    | { kind: "ticket"; html: string; raw: string }
    | { kind: "garnish"; css: string }
    | { kind: "encore"; html: string; raw?: string }
    | { kind: "canvas"; html: string; cover?: string }
    | { kind: "filter"; rules: MixFilterRule[] }
    | { kind: "mechanism"; name: string; html: string; layout: MixPanelLayout; script: string; connectors?: string[]; dialogueButton?: MixDialogueButton; trusted?: boolean };

/**
 * 預覽內容本體：各類材料的"眼見為實"。
 * guide=false 是詳情頁（看別人的作品）：收掉「先去某個框裡寫」這類寫作指引——
 * 看的人手邊沒有編輯器，那些話只會讓人摸不著頭腦。
 */
function MixPreviewBody({ target, guide = true }: { target: MixPreviewTarget; guide?: boolean }) {
    return (
        <>
        {target.kind === "ticket" ? (
            target.raw.trim() ? (
                <>
                    <div className="mix-detail-label">用「預覽示例資料」渲染的效果</div>
                    <div className="mix-ticket-wrap" style={{ marginTop: 8 }}>
                        <MixTicketFrame html={target.html} raw={target.raw} />
                    </div>
                </>
            ) : guide ? (
                <div className="mix-comment-empty">
                    先在「預覽示例資料」裡寫幾行示例，
                    <br />
                    這裡就能看到小票渲染成什麼樣。
                </div>
            ) : (
                <div className="mix-comment-empty">作者沒留預覽示例資料，這張小票要進對局才看得到效果。</div>
            )
        ) : null}

        {target.kind === "garnish" ? (
            <>
                <div className="mix-detail-label">套在樣例對局上的效果</div>
                {/* 試穿也走同一套收口，所見即對局裡的實際效果。舞臺帶標題欄與輸入欄——
                    外觀管的是整個對局畫面，只擺正文會讓人以為部件類不生效 */}
                <div className="mix-garnish-stage mix-garnish-scope">
                    <style>{scopeMixCss(target.css)}</style>
                    <div className="mix-game-header" style={{ marginTop: 0 }}>
                        <span className="mix-icon-btn" aria-hidden="true"><ChevronLeft size={18} /></span>
                        <div className="mix-game-title">試穿舞臺</div>
                        <span className="mix-icon-btn" aria-hidden="true"><Play size={14} /></span>
                    </div>
                    <MixProseView text={GARNISH_SAMPLE} />
                    <div className="mix-user-turn">
                        <div className="mix-user-bubble">我把傘遞過去，「一起走？」</div>
                    </div>
                    <div className="mix-game-inputbar" style={{ pointerEvents: "none" }}>
                        <div className="mix-game-input" style={{ opacity: 0.75 }}>傳送訊息…</div>
                        <span className="mix-send-btn"><Play size={14} /></span>
                    </div>
                </div>
                {guide ? <>
                <div className="mix-detail-label" style={{ marginTop: 14 }}>可用的官方類名</div>
                <div className="mix-detail-value" data-code="true">
                    {[
                        "── 正文語義類 ──",
                        ".mix-prose    正文容器（預設 14px / 行高 1.75）",
                        ".mix-para     普通段落（預設首行縮排 2em，不想縮寫 text-indent: 0）",
                        ".mix-scene    場景過場行（【】）",
                        ".mix-dialogue 對白（「」）",
                        ".mix-thought  心聲（* *）",
                        ".mix-accent   強調（~ ~）",
                        ".mix-narration 敘述",
                        "",
                        "── 介面部件類 ──",
                        ".mix-game        對局畫面根（body / html / :root 也等同於它）",
                        ".mix-game-bg     封面背景層",
                        ".mix-game-header 頂部標題欄（可換裝不可藏：返回按鈕在裡面）",
                        ".mix-game-title  標題文字",
                        ".mix-icon-btn    圖示按鈕（標題欄與輸入欄兩側）",
                        ".mix-game-scroll 對話滾動區",
                        ".mix-user-turn / .mix-user-bubble  玩家輪 / 玩家氣泡",
                        ".mix-assistant-turn 每輪 AI 回覆的容器",
                        ".mix-turn-act    訊息角落的複製/回溯/編輯小按鈕",
                        ".mix-game-inputbar 底部輸入欄",
                        ".mix-game-input  輸入框",
                        ".mix-send-btn    傳送按鈕",
                        ".mix-state-bar / .mix-state-chip  記住值狀態條 / 小晶片",
                        ".mix-ticket-wrap 狀態列卡片外框",
                        ".mix-encore-inline 小劇場容器",
                        ".mix-game-thinking 生成中指示",
                        "",
                        "樣式只在對局畫面內生效，改不到應用的其他頁面",
                    ].join("\n")}
                </div>
                </> : null}
            </>
        ) : null}

        {target.kind === "filter" ? <MixFilterStage rules={target.rules} /> : null}

        {target.kind === "canvas" ? (
            <>
                <div className="mix-detail-label">鋪在封面蒙版上的效果</div>
                <div
                    className="mix-canvas-stage"
                    style={target.cover ? { backgroundImage: `url(${target.cover})` } : undefined}
                >
                    <div className="mix-canvas-stage-body">
                        <MixRichText text={target.html} />
                    </div>
                </div>
            </>
        ) : null}

        {target.kind === "mechanism" ? <MixMechanismStage target={target} /> : null}

        {target.kind === "encore" ? (
            <>
                <div className="mix-detail-label">{target.raw?.trim() ? "用「預覽示例資料」渲染的效果" : "靜態小品的執行效果"}</div>
                <div style={{ marginTop: 8, borderRadius: 12, overflow: "hidden", background: "rgba(255,255,255,0.03)" }}>
                    <MixTicketFrame html={target.html} raw={target.raw ?? ""} />
                </div>
            </>
        ) : null}
        </>
    );
}


/** 濾網試洗的預設樣文：星號加長破折號，最常見的兩類清洗物件 */
const FILTER_SAMPLE = "**他頓了頓**——「嗯……今天也加班？」";

/**
 * 濾網試洗：貼一段樣文，即時看全部規則跑完的結果。
 * 與編輯器裡的「試跑」同口徑：不分模式、按順序全部跑一遍，寫錯的正則自動作廢。
 */
function MixFilterStage({ rules }: { rules: MixFilterRule[] }) {
    const [sample, setSample] = useState(FILTER_SAMPLE);
    const result = useMemo(
        () => applyMixFilterRules(applyMixFilterRules(sample, rules, "context"), rules, "display"),
        [sample, rules],
    );
    return (
        <>
            <div className="mix-detail-label">貼一段樣文，看規則跑完的結果</div>
            <textarea
                className="mix-textarea"
                style={{ minHeight: 72, marginTop: 8 }}
                value={sample}
                onChange={(e) => setSample(e.target.value)}
            />
            {sample ? <div className="mix-filter-result">{result || "（全部被清空了）"}</div> : null}
        </>
    );
}

/** 機括試擺用的假對局：正文與角色名都寫死，只是給面板一個真實比例的舞臺 */
const MECH_SAMPLE = [
    "【打烊後的吧檯】",
    "他把最後一隻杯子倒扣在架上，沒有回頭。",
    "「你今天話很少。」",
].join("\n");
const MECH_CHAR = "程既白";
const MECH_USER = "阿瀾";
/** 試跑鉤子時喂進去的示例文本 */
const MECH_SAY = "我把杯子推回去，「今天不想說話。」";
const MECH_REPLY = "【吧檯】\n他沒接話，只是把燈調暗了兩檔。\n「那就坐著。」";
/** 試擺用的假對局 id：與真對局的沙盒互不相干 */
const MECH_SESSION = "mixpreview";
const MECH_MATERIAL = "mixpreview-mech";

function short(value: string, max = 220): string {
    const text = value.replace(/\s+/g, " ").trim();
    return text.length > max ? text.slice(0, max) + "…" : text;
}

/**
 * 機括試擺。
 * 上半是一塊按對局畫面比例畫的舞臺，面板就按它自己寫的擺放落在上面——能拖、能點、
 * 介面調 mix.setStore / mix.say 都當真處理，作者看得見它到底落在哪、有多大。
 * 下半是鉤子試跑：喂一份示例資料進沙盒跑一遍，把還回來的東西原樣攤開。
 * 儲存是同一份——鉤子寫完介面立刻能看見，這正是機括兩半配合的樣子。
 */
function MixMechanismStage({ target }: { target: Extract<MixPreviewTarget, { kind: "mechanism" }> }) {
    /**
     * 舞臺按對局畫面的真實長寬比來畫。寫死一個比例的話，同一份百分比擺放在這裡和在
     * 對局裡落到的位置就不是一回事——「預覽和實際不一樣」多半出在這。
     */
    const shellRef = useRef<HTMLDivElement | null>(null);
    const [ratio, setRatio] = useState("9 / 19.5");
    useEffect(() => {
        const app = shellRef.current?.closest(".mixology-app") ?? (typeof document !== "undefined" ? document.querySelector(".mixology-app") : null);
        const rect = app?.getBoundingClientRect();
        if (rect?.width && rect.height) setRatio(`${Math.round(rect.width)} / ${Math.round(rect.height)}`);
    }, []);
    const [store, setStore] = useState<Record<string, string>>({});
    const [state, setState] = useState<MixState>({});
    const [box, setBox] = useState<Partial<MixPanelLayout> | null>(null);
    const [said, setSaid] = useState<string[]>([]);
    // 對白按鈕試點：聲明瞭 dialogueButton 的機括，示例正文裡每句對白後也畫按鈕，點了真遞進介面
    const [marks, setMarks] = useState<Record<string, string>>({});
    // 程式碼裡 mix.dialogueButton 登記的按鈕（材料上填的舊寫法也認）
    const [runtimeButton, setRuntimeButton] = useState<MixDialogueButton | null>(null);
    const handleDialogueButton = useCallback((_id: string, button: MixDialogueButton | null) => setRuntimeButton(button), []);
    const dialogue = useMemo<MixProseDialogue | undefined>(() => {
        const button = runtimeButton ?? target.dialogueButton;
        if (!button?.icon || !(target.html.trim() || (target.trusted && target.script.trim()))) return undefined;
        return {
            actions: [{ key: MECH_MATERIAL, icon: button.icon, title: button.title || target.name }],
            states: marks,
            idPrefix: "preview:",
            onTap: (_key, segmentId, text) => {
                primeMixAudio();
                if (target.trusted) sendMixTrustedDialogue(MECH_SESSION, MECH_MATERIAL, { id: segmentId, text, turnId: "preview" });
                else sendMixDialogue(MECH_MATERIAL, { id: segmentId, text, turnId: "preview" });
            },
        };
    }, [runtimeButton, target.dialogueButton, target.html, target.name, target.trusted, target.script, marks]);
    const [turn, setTurn] = useState(0);
    const [running, setRunning] = useState<MixHook | "">("");
    const [result, setResult] = useState<{ hook: MixHook; lines: string[] } | null>(null);

    // 程式碼改了就把舊沙盒收掉，否則跑的還是上一版
    useEffect(() => {
        disposeMixSandboxesForMaterial(MECH_MATERIAL);
        return () => disposeMixSandboxesForMaterial(MECH_MATERIAL);
    }, [target.script]);

    const layout = useMemo(() => ({ ...target.layout, ...(box ?? {}) }), [target.layout, box]);

    const fire = useCallback(async (hook: MixHook) => {
        if (!target.script.trim()) return;
        setRunning(hook);
        const payload = {
            hook,
            turnCount: turn,
            state,
            store,
            charName: MECH_CHAR,
            userName: MECH_USER,
            text: hook === "beforeSend" ? MECH_SAY : hook === "afterReply" ? MECH_REPLY : undefined,
            raw: hook === "rawReply" ? `[狀態列]\n好感度：61\n地點：吧檯\n[/狀態列]\n\n${MECH_REPLY}` : undefined,
            lastReply: hook === "beforeSend" ? MECH_REPLY : undefined,
            ticketRaw: hook === "afterReply" ? "好感度：61\n地點：吧檯" : undefined,
            encoreRaw: undefined,
        };
        const out = target.trusted
            ? await runMixTrustedHook(MECH_SESSION, MECH_MATERIAL, hook, payload)
            : await runMixHook(MECH_SESSION, MECH_MATERIAL, target.script, hook, payload);
        const lines: string[] = [];
        if (typeof out.text === "string") lines.push(`正文改寫\n${short(out.text, 400)}`);
        if (typeof out.raw === "string") lines.push(`原文改寫（剝塊前）\n${short(out.raw, 400)}`);
        if (typeof out.lastReply === "string") lines.push(`最近一條 assistant 改寫\n${short(out.lastReply, 400)}`);
        if (out.note) lines.push(`臨時提示 · ${out.note.length} 字\n${short(out.note, 600)}`);
        if (out.state) lines.push(`記住的值 · ${Object.entries(out.state).map(([k, v]) => `${k}=${v}`).join("、")}`);
        if (out.store) {
            lines.push(`儲存 · ${Object.entries(out.store).map(([k, v]) => `${k}（${v.length} 字）`).join("、") || "已清空"}`);
            setStore(out.store);
        }
        if (out.state) setState((prev) => ({ ...prev, ...out.state }));
        if (!lines.length) lines.push("沒有返回。");
        setResult({ hook, lines });
        setRunning("");
        if (hook === "afterReply") setTurn((n) => n + 1);
    }, [target.script, target.trusted, turn, state, store]);

    const trusted = target.trusted === true && target.script.trim().length > 0;
    const hasPanel = trusted || target.html.trim().length > 0;
    const headless = !trusted && target.layout.slot === "hidden";
    const [toasts, setToasts] = useState<string[]>([]);
    const pushToast = useCallback((text: string) => setToasts((prev) => [...prev.slice(-2), text]), []);

    // 信任模式：在假舞臺上真跑一遍程式碼——坑位掛到舞臺的正文與下方，鉤子按鈕直接調它登記的函式
    const stateRef = useRef(state); stateRef.current = state;
    const storeRef = useRef(store); storeRef.current = store;
    const trustedHost = useMemo<MixTrustedHost>(() => ({
        getState: () => stateRef.current,
        getStore: () => storeRef.current,
        setStore: (_id, next) => setStore(next),
        setState: (patch) => setState((prev) => ({ ...prev, ...patch })),
        say: (text) => setSaid((prev) => [...prev.slice(-2), text]),
        toast: pushToast,
        mark: (_id, id, st) => setMarks((prev) => { const key = `${MECH_MATERIAL}|${id}`; const next = { ...prev }; if (st) next[key] = st; else delete next[key]; return next; }),
        dialogueButton: (_id, button) => setRuntimeButton(button),
        call: async () => { throw new Error("試擺裡不調聯結器，進對局再試。"); },
        play: () => pushToast("試擺裡不播放音訊，進對局再試。"),
        stop: () => undefined,
        charName: () => MECH_CHAR,
        userName: () => MECH_USER,
    }), [pushToast]);
    useEffect(() => {
        if (!trusted) return;
        ensureMixTrusted(MECH_SESSION, {
            id: MECH_MATERIAL, kind: "mechanism", name: target.name || "機括", script: target.script,
            connectors: target.connectors, dialogueButton: target.dialogueButton, trusted: true,
            createdAt: 0, updatedAt: Date.now(),
        }, trustedHost);
        return () => disposeMixTrusted(MECH_SESSION);
    }, [trusted, target.script, target.name, target.connectors, target.dialogueButton, trustedHost]);

    return (
        <>
            {hasPanel ? (
            <>
            <div className="mix-detail-label">介面</div>
            <div className="mix-mech-stage" ref={shellRef} style={{ aspectRatio: ratio }}>
                <div className="mix-mech-bar">{MECH_CHAR}</div>
                <div className="mix-mech-prose" data-turn="preview">
                    <MixProseView text={MECH_SAMPLE} dialogue={dialogue} />
                    {trusted ? (
                        <>
                            <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="prose" turnId="preview" text={MECH_SAMPLE} index={0} state={state} store={store} charName={MECH_CHAR} userName={MECH_USER}
                                target={() => shellRef.current?.querySelector<HTMLElement>('[data-turn="preview"] .mix-prose') ?? null} />
                            <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="turn" turnId="preview" text={MECH_SAMPLE} index={0} state={state} store={store} charName={MECH_CHAR} userName={MECH_USER} />
                            <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="bottom" state={state} store={store} charName={MECH_CHAR} userName={MECH_USER} />
                        </>
                    ) : null}
                </div>
                <div className="mix-mech-input" />
                <div className="mix-panel-layer">
                    {trusted ? (
                        <MixTrustedSlot sessionId={MECH_SESSION} materialId={MECH_MATERIAL} slot="float" state={state} store={store} charName={MECH_CHAR} userName={MECH_USER} className="mix-trusted-float" />
                    ) : null}
                    {target.html.trim() && headless ? (
                        <div hidden aria-hidden="true">
                            <MixMechanismInline
                                materialId={MECH_MATERIAL}
                                name={target.name || "機括"}
                                html={target.html}
                                state={state}
                                store={store}
                                onStore={(_id, next) => setStore(next)}
                                onState={(patch) => setState((prev) => ({ ...prev, ...patch }))}
                                onSay={(text) => setSaid((prev) => [...prev.slice(-2), text])}
                                connectors={target.connectors}
                                onDialogueButton={handleDialogueButton}
                                onMark={(_id, id, st) => setMarks((prev) => {
                                    const key = `${MECH_MATERIAL}|${id}`;
                                    const next = { ...prev };
                                    if (st) next[key] = st; else delete next[key];
                                    return next;
                                })}
                                onToast={pushToast}
                            />
                        </div>
                    ) : null}
                    {target.html.trim() && !headless ? (
                        <MixMechanismPanel
                            materialId={MECH_MATERIAL}
                            name={target.name || "機括"}
                            layout={layout}
                            html={target.html}
                            state={state}
                            store={store}
                            onStore={(_id, next) => setStore(next)}
                            onState={(patch) => setState((prev) => ({ ...prev, ...patch }))}
                            onSay={(text) => setSaid((prev) => [...prev.slice(-2), text])}
                            onBox={(_id, next) => setBox(next)}
                            connectors={target.connectors}
                                onDialogueButton={handleDialogueButton}
                            onMark={(_id, id, state) => setMarks((prev) => {
                                const key = `${MECH_MATERIAL}|${id}`;
                                const next = { ...prev };
                                if (state) next[key] = state; else delete next[key];
                                return next;
                            })}
                            onToast={pushToast}
                        />
                    ) : null}
                </div>
            </div>
            {box ? (
                <div className="mix-mech-hint">
                    已拖動過 · <button type="button" className="mix-mech-reset" onClick={() => setBox(null)}>歸位</button>
                </div>
            ) : null}
            {headless ? <div className="mix-mech-hint">無介面機括：面板不畫，點示例對白後面的按鈕可試它的反應</div> : null}
            {trusted ? <div className="mix-mech-hint">信任模式：程式碼已在這塊舞臺上執行，坑位掛在示例正文上；聯結器與音訊要進對局才真調</div> : null}
            {toasts.length ? <div className="mix-mech-hint">機括提示：{toasts[toasts.length - 1]}</div> : null}
            </>
            ) : null}

            <div className="mix-detail-label" style={hasPanel ? { marginTop: 14 } : undefined}>鉤子 · 第 {turn} 輪</div>
            <div className="mix-dock-row">
                {(Object.keys(MIX_HOOK_LABELS) as MixHook[]).map((hook) => (
                    <button
                        type="button"
                        className="mix-dock-chip"
                        key={hook}
                        disabled={!target.script.trim() || Boolean(running)}
                        data-on={result?.hook === hook ? "true" : undefined}
                        onClick={() => void fire(hook)}
                    >
                        {running === hook ? "跑…" : MIX_HOOK_LABELS[hook]}
                    </button>
                ))}
                <button type="button" className="mix-dock-chip" onClick={() => { setStore({}); setState({}); setSaid([]); setTurn(0); setResult(null); }}>
                    重置
                </button>
            </div>
            {!target.script.trim() ? <div className="mix-mech-hint">沒寫鉤子邏輯。</div> : null}
            {result ? (
                <div className="mix-detail-value" data-code="true">
                    {result.lines.join("\n\n")}
                </div>
            ) : null}

            {Object.keys(store).length || Object.keys(state).length || said.length ? (
                <>
                    <div className="mix-detail-label" style={{ marginTop: 14 }}>現在的狀態</div>
                    <div className="mix-detail-value" data-code="true">
                        {[
                            `儲存 · ${Object.keys(store).length ? Object.entries(store).map(([k, v]) => `${k} = ${short(v, 90)}`).join("\n     ") : "空"}`,
                            `記住的值 · ${Object.keys(state).length ? Object.entries(state).map(([k, v]) => `${k}=${v}`).join("、") : "空"}`,
                            said.length ? `介面說過 · ${said.map((t) => short(t, 90)).join("\n     ")}` : "",
                        ].filter(Boolean).join("\n")}
                    </div>
                </>
            ) : null}
        </>
    );
}

/** 取一個能代表"內容變了"的鍵：用來給重新整理做去抖，避免每敲一個字就重建沙盒 */
function previewKey(target: MixPreviewTarget): string {
    switch (target.kind) {
        case "ticket": return `t${target.html}${target.raw}`;
        case "garnish": return `g${target.css}`;
        case "encore": return `e${target.html}${target.raw ?? ""}`;
        case "canvas": return `c${target.html}${target.cover ?? ""}`;
        case "filter": return `f${JSON.stringify(target.rules)}`;
        case "mechanism": return `m${target.html}${target.script}${JSON.stringify(target.layout)}${(target.connectors ?? []).join(",")}${JSON.stringify(target.dialogueButton ?? null)}`;
    }
}

/**
 * 就地展開的預覽：按鈕點一下在下面直接鋪開，不再彈窗。
 * 彈窗蓋在整頁上，作者一邊改一邊看時得反覆開關，還容易根本沒注意到它彈出來了。
 */
export function MixPreviewInline({
    label,
    target,
    disabled,
    guide,
}: {
    label: string;
    target: MixPreviewTarget;
    disabled?: boolean;
    /** false = 詳情頁語境：預覽裡不出現"先去某個框裡寫"這類編輯器指引 */
    guide?: boolean;
}) {
    const [open, setOpen] = useState(false);
    // 展開後是一直看得見的，若每次按鍵都重建 srcDoc，iframe 會不停閃。
    // 停手 400ms 再跟上：既是活的預覽，也不閃。
    const [shown, setShown] = useState<MixPreviewTarget | null>(null);
    const latest = useRef(target);
    latest.current = target;
    const panelRef = useRef<HTMLDivElement | null>(null);
    const key = previewKey(target);

    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => setShown(latest.current), 400);
        return () => window.clearTimeout(timer);
    }, [open, key]);

    // 按鈕可能正好在視口最下緣，展開的東西在螢幕外——那又變成"沒注意到"了
    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => {
            panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 60);
        return () => window.clearTimeout(timer);
    }, [open]);

    // 內容被清空時收起，免得留一塊空面板
    useEffect(() => {
        if (disabled && open) setOpen(false);
    }, [disabled, open]);

    return (
        <div className="mix-preview-inline">
            <button
                type="button"
                className="mix-pill-btn"
                data-open={open ? "true" : undefined}
                aria-expanded={open}
                onClick={() => {
                    if (!open) setShown(latest.current);
                    setOpen((prev) => !prev);
                }}
                disabled={disabled}
            >
                <Play size={13} style={{ verticalAlign: "-2px" }} /> {label}
                <ChevronDown size={13} className="mix-preview-caret" style={{ verticalAlign: "-2px" }} />
            </button>
            {open && shown ? (
                <div className="mix-preview-panel" ref={panelRef}>
                    <MixPreviewBody target={shown} guide={guide} />
                </div>
            ) : null}
        </div>
    );
}

// ── 提示詞結構速查 ──
// 讓作者知道自己寫的東西最終落在提示詞的哪一段、和別的材料怎麼排隊。

const STRUCTURE_ROWS: { section: string; from: string; kind?: string }[] = [
    { section: "（開場說明）", from: "序言材料（一局一件），宣告這是角色扮演、越靠後優先順序越高；沒配則沒有這一段（官方出廠件在槽位候選裡可選）", kind: "preface" },
    { section: "# 扮演總綱", from: "基底（疊多件時每件一個 ##，標題取材料名）", kind: "base" },
    { section: "# 角色資料", from: "角色卡。分框填寫時每個框一個 ##：角色名 / 基礎資訊 / 性格 / 外貌 / 背景；一框式時 ## 角色名 + 「角色資料」框的原文", kind: "character" },
    { section: "# 使用者資料", from: "面具，每個框一個 ##：名字 / 使用者人設（寫了才有這一段）", kind: "persona" },
    { section: "# 世界與劇情", from: "角色卡。分框填寫時每個框一個 ##：世界觀 / 對{{user}}的初始認知 / 關係與身份 / 目前劇情 / 附加設定；一框式時是「世界與劇情」框的原文", kind: "character" },
    { section: "# 文風", from: "風味（疊多件時每件一個 ##，標題取材料名）", kind: "flavor" },
    { section: "# 正文輸出要求", from: "兩個 ##：內建的正文標記規則（在前）+ 杯型內容（在後）", kind: "glass" },
    { section: "# 狀態列", from: "格式說明在前，小票的「輸出契約」是一個 ##，殼為 [狀態列]...[/狀態列]", kind: "ticket" },
    { section: "# 小劇場", from: "格式說明在前，尾調的「輸出契約」是一個 ##，殼為 [小劇場]...[/小劇場]", kind: "encore" },
    { section: "# 示例對話", from: "角色卡：示例對話", kind: "character" },
    { section: "# 輸出格式檢查", from: "核對材料（疊多件按順序拼）；沒裝則沒有這一段（官方出廠件在槽位候選裡可選）", kind: "checklist" },
];

export function MixStructureSheet({ highlight, onClose }: { highlight?: string; onClose: () => void }) {
    return (
        <div className="mix-sheet-mask" onClick={onClose}>
            <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="mix-sheet-head">
                    <div className="mix-sheet-title">提示詞結構</div>
                    <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="關閉"><X size={18} /></button>
                </div>
                <div className="mix-sheet-body">
                    <div className="mix-struct-note">
                        <b>編輯器裡的框標題，就是提示詞裡的標題。</b>沒填的框整段消失；
                        文本里的 <code>{"{{char}}"}</code> / <code>{"{{user}}"}</code> 會換成角色名和你填的名字。
                        下方各段的 # 標題可在序言材料的「自定義分段標題」裡整套改寫（交叉引用跟著換），這裡展示的是預設標題。
                    </div>

                    <div className="mix-detail-label" style={{ marginTop: 14 }}>系統提示詞（對話歷史之前）</div>
                    <div className="mix-struct-list">
                        {STRUCTURE_ROWS.map((row) => (
                            <div className="mix-struct-row" data-on={highlight && row.kind === highlight ? "true" : undefined} key={row.section}>
                                <div className="mix-struct-section">{row.section}</div>
                                <div className="mix-struct-from">← {row.from}</div>
                            </div>
                        ))}
                    </div>

                    <div className="mix-struct-divider">［ 對話歷史 ］</div>

                    <div className="mix-struct-list">
                        <div className="mix-struct-row" data-on={highlight === "strength" ? "true" : undefined}>
                            <div className="mix-struct-section">【最高優先順序要求】</div>
                            <div className="mix-struct-from">← 苦精（唯一放在歷史之後的部分，離生成最近、最難被忘）</div>
                        </div>
                    </div>

                    <div className="mix-struct-divider">［ 本輪生成 ］</div>

                    <div className="mix-detail-label" style={{ marginTop: 16 }}>不進提示詞的部分</div>
                    <div className="mix-struct-note" data-on={highlight === "filter" ? "true" : undefined}>
                        <b>外觀</b>的 CSS、<b>小票與尾調</b>的渲染程式碼、<b>開場畫布</b>、<b>濾網</b>的規則都只在介面裡執行，
                        寫多長都不佔上下文。<b>開場白</b>作為對局的第一條角色訊息單獨送出，也不在系統提示詞裡。
                    </div>
                </div>
            </div>
        </div>
    );
}

// ── 製作說明 ──
// 每類材料一份寫好的委託詞：複製發給任意 AI，末尾補一句自己的想法，
// 拿回來的內容按【框名】逐段貼回編輯器。文案本體在 lib/mixology/crafting-guides.ts。

export function MixCraftSheet({ kind, onClose }: { kind: MixMaterialKind; onClose: () => void }) {
    const prompt = MIX_CRAFT_PROMPTS[kind];
    const [copied, setCopied] = useState(false);

    const copy = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(prompt);
        } catch {
            // 剪貼簿 API 不可用（舊核心 / 非安全上下文）：退回選區複製
            const box = document.createElement("textarea");
            box.value = prompt;
            box.style.position = "fixed";
            box.style.opacity = "0";
            document.body.appendChild(box);
            box.select();
            try { document.execCommand("copy"); } finally { box.remove(); }
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    }, [prompt]);

    return (
        <div className="mix-sheet-mask" onClick={onClose}>
            <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="mix-sheet-head">
                    <div className="mix-sheet-title">發給 AI 的製作說明 · {MIX_KIND_LABELS[kind]}</div>
                    <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="關閉"><X size={18} /></button>
                </div>
                <div className="mix-sheet-body">
                    <div className="mix-struct-note">
                        下面是一份寫好的<b>委託詞</b>：整段複製發給任意 AI（豆包、DeepSeek、ChatGPT 都行），
                        在末尾<b>【我的想法】</b>處補上你的點子，AI 就會按編輯器的框逐段產出內容，逐框貼回來即可。
                    </div>
                    <button type="button" className="mix-craft-copy" data-done={copied ? "true" : undefined} onClick={() => void copy()}>
                        {copied ? <Check size={14} /> : <Copy size={14} />}
                        {copied ? "已複製，去發給 AI 吧" : "複製委託詞"}
                    </button>
                    <div className="mix-craft-text">{prompt}</div>
                </div>
            </div>
        </div>
    );
}

/**
 * 半寬縮樣容器：內容按兩倍寬渲染再 scale(0.5)，視覺上等於手機全寬比例。
 * transform 不改佈局高度，這裡用 ResizeObserver 量內層實際高度、給外層
 * 一半——卡片高度就跟著渲染內容走，矮小票出矮卡，長裝飾出長卡。
 */
function HalfScale({ children }: { children: ReactNode }) {
    const innerRef = useRef<HTMLDivElement | null>(null);
    const [height, setHeight] = useState(120);
    useEffect(() => {
        const el = innerRef.current;
        if (!el || typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(() => setHeight(Math.max(60, Math.ceil(el.offsetHeight / 2))));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    return (
        <div style={{ position: "relative", height, overflow: "hidden" }}>
            <div ref={innerRef} style={{ position: "absolute", top: 0, left: 0, width: "200%", transform: "scale(0.5)", transformOrigin: "0 0" }}>
                {children}
            </div>
        </div>
    );
}

/**
 * 瀑布卡的自動封面：沒配封面的小票/裝飾/尾調，用自己的渲染效果縮樣當海報——
 * 這幾類材料"長什麼樣"本來就該由渲染程式碼說話，不必再讓作者傳一張圖。
 * 卡片高度跟隨縮樣實際高度（HalfScale 量高）；渲染不出來（缺示例資料、
 * 缺程式碼）時返回 null。角色卡除外：它的封面是人物立繪，畫布縮樣代替不了。
 */
/** 這件材料能不能渲染出自動封面：MatCard 據此決定走縮樣流還是佔位紋 */
export function mixMatHasAutoCover(material: MixMaterial): boolean {
    if (material.kind === "ticket") return Boolean(material.renderHtml?.trim() && material.previewRaw?.trim());
    if (material.kind === "encore") {
        if (!mixEncoreRenderHtml(material).trim()) return false;
        return !(material.contract?.trim() && !material.previewRaw?.trim());
    }
    if (material.kind === "garnish") return Boolean(material.css.trim());
    return false;
}

export function MixMatAutoCover({ material }: { material: MixMaterial }) {
    if (material.kind === "ticket") {
        const html = material.renderHtml?.trim() ?? "";
        const raw = material.previewRaw?.trim() ?? "";
        if (!html || !raw) return null;
        return <HalfScale><MixTicketFrame html={html} raw={raw} /></HalfScale>;
    }
    if (material.kind === "encore") {
        const html = mixEncoreRenderHtml(material).trim();
        if (!html) return null;
        const raw = material.previewRaw?.trim() ?? "";
        // AI 供稿型沒留示例資料就渲染不出內容，別擺一張空殼
        if (material.contract?.trim() && !raw) return null;
        return <HalfScale><MixTicketFrame html={html} raw={raw} /></HalfScale>;
    }
    if (material.kind === "garnish") {
        if (!material.css.trim()) return null;
        return (
            <HalfScale>
                <div className="mix-garnish-stage mix-garnish-scope" style={{ margin: 0, border: "none", borderRadius: 0 }}>
                    <style>{scopeMixCss(material.css)}</style>
                    <MixProseView text={GARNISH_SAMPLE} />
                </div>
            </HalfScale>
        );
    }
    return null;
}
