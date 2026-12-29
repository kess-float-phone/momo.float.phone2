"use client";

// 獨家特調 · 材料編輯器：八類材料的自建/編輯表單（底部彈層裡渲染）。
// Phase ③ 先給夠用的表單閉環，創作工坊階段再上專業編輯體驗。

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BookOpen, FileText, Plus, Trash2 } from "lucide-react";
import type {
    MixCardProfileMode,
    MixCharacterCard,
    MixFilterRule,
    MixMaterial,
    MixMaterialKind,
    MixTextMaterial,
    MixTicketVar,
} from "@/lib/mixology/types";
import { createMixId, formatMixTags, MIX_KIND_LABELS, MIX_PANEL_DEFAULT_LAYOUT, MIX_SECTION_TITLE_DEFAULTS, MIX_TAG_MAX, mixPanelLayoutOf, normalizeMixConnectorNames, parseMixTags, type MixSectionTitleKey } from "@/lib/mixology/types";
import { applyMixFilterRules } from "@/lib/mixology/prose";
import { createBuiltinChecklist } from "@/lib/mixology/builtin";
import {
    buildMixCardFreeformText,
    MIX_CARD_PROFILE_FALLBACK,
    MIX_CARD_PROFILE_FIELDS,
    MIX_CARD_WORLD_FALLBACK,
    MIX_CARD_WORLD_FIELDS,
    parseMixCardFreeformText,
} from "@/lib/mixology/card-freeform";
import { MixCraftSheet, MixPreviewInline, MixStructureSheet } from "./mixology-preview";
import { MixConfirm } from "./mixology-shared";

const OPENING_SEPARATOR = "\n---\n";

/** 每類材料點進來先說清楚：這是幹什麼的、寫完落在提示詞哪一段 */
const KIND_GUIDE: Record<MixMaterialKind, { what: string; where: string }> = {
    character: {
        what: "這裡寫角色資料：身份、外貌、性格、所處世界、與玩家的初始關係，以及開場白與示例對話。資料可以分框填，也可以切成一框式自己排 ## 小節。",
        where: "進入「角色資料」「世界與劇情」「示例對話」三段。",
    },
    persona: {
        what: "這裡寫使用者人設：{{user}} 是誰——身份、性格、外貌，以及與{{char}}之間那段關係裡你這一側的設定。",
        where: "進入「使用者資料」段；填了名字就替換全部 {{user}}。",
    },
    preface: {
        what: "這裡寫序言：整份提示詞的第一段話，宣告這是角色扮演、模型該以什麼姿態讀後面的內容。開場直接影響全域文風；建議保留一句「越靠後的要求優先順序越高」之類的優先順序宣告。",
        where: "進入提示詞最頂端（扮演總綱之前）；一局只用一件，不配則提示詞沒有這一段。",
    },
    base: {
        what: "這裡寫扮演總綱：如何入戲、能否代替玩家發言、是否允許衝突與負面情緒。約束態度，不涉及文筆。",
        where: "進入提示詞首段。",
    },
    flavor: {
        what: "這裡寫文風：句式長短、敘述視角、側重動作還是心理。僅約束寫法，不承載角色設定。",
        where: "進入「文風」段。",
    },
    glass: {
        what: "這裡寫正文輸出要求：每輪的段落數量、敘述節奏與收筆方式。正文標記規則（「」對白、* * 心聲、【】場景、~ ~ 強調）由系統內建在本段開頭，不必重複寫。",
        where: "接在內建的正文標記規則之後。",
    },
    strength: {
        what: "這裡寫最高優先順序要求：一到兩條最需要被貫徹的規則。因排在全部對話之後、生成之前，模型對其服從度最高；條目越多越互相稀釋。",
        where: "排在全部對話之後、生成之前，模型最難忽略。",
    },
    ticket: {
        what: "這裡寫狀態列：每輪附帶的一張資料卡，好感度、目前心情、隨身物品等由創作者自定。契約決定模型報告什麼，渲染程式碼決定卡片如何呈現。",
        where: "契約進提示詞；渲染程式碼只在介面執行。",
    },
    garnish: {
        what: "這裡寫介面樣式：正文配色、對白字型、氣泡形態，以 CSS 編寫。寫 body / html / :root 等同於「整個對局畫面」。",
        where: "不進提示詞，只改呈現，不佔上下文。",
    },
    encore: {
        what: "這裡寫小劇場：正文之外的加演，例如朋友圈貼文、一段監控錄影。契約決定 AI 何時寫什麼，渲染程式碼決定它長什麼樣；契約留空則為純靜態小品。",
        where: "契約進提示詞；渲染程式碼只在介面執行。",
    },
    checklist: {
        what: "這裡寫輸出格式檢查：系統提示詞最後一節的收尾核對清單，模型動筆前逐項核對本輪必須帶上什麼、禁止什麼。一行一條，寫得越具體越難被忽略。",
        where: "進入系統提示詞末尾「輸出格式檢查」段，緊挨對話歷史；與序言同規則，槽裡沒裝就沒有這一段（官方出廠件在槽位候選裡可選）。",
    },
    mechanism: {
        what: "一段在沙盒裡跑的邏輯，加一塊常駐在對局畫面上的介面。兩半共用同一份儲存，可以只寫一半。",
        where: "不進提示詞，跑在斷網的沙盒裡。",
    },
    filter: {
        what: "這裡寫濾網：一組正則替換規則，自動清洗 AI 正文裡的怪癖。每條可選「僅顯示」（只在渲染時替換，改規則對全部歷史立即生效）或「進上下文」（入庫前清洗，只對新回覆生效）。",
        where: "不進提示詞，只清洗正文。",
    },
};

/**
 * 作者要在框裡再分小標題時該用哪一級。
 * 應用自己佔了 # 與 ##（段標題與框標題），三級往下全留給作者。
 * 不進提示詞的幾種材料（外觀/機括/濾網）不顯示這行。
 */
const HEADING_NOTE = "要在框裡加小標題，用 ### 開頭（# 和 ## 已被應用佔用）。";
const HEADING_NOTE_KINDS: MixMaterialKind[] = ["character", "persona", "base", "flavor", "glass", "strength", "ticket", "encore", "checklist"];

/** 文本類材料（序言/基底/風味/杯型/苦精）的欄位名與示例 */
const TEXT_FIELD_COPY: Record<"preface" | "base" | "flavor" | "glass" | "strength" | "checklist", { label: string; placeholder: string }> = {
    preface: {
        label: "序言",
        placeholder: "例：\n這是一場沉浸式角色扮演，你要扮演的角色是{{char}}。下方依次給出扮演規則、角色資料與輸出要求，請全部遵守；越靠後的要求優先順序越高。\n（建議保留一句優先順序宣告，應用的段落排序依賴它。）",
    },
    base: {
        label: "扮演總綱",
        placeholder: "例：\n你將完全成為{{char}}，以第一視角活在故事裡。\n- 絕不跳出角色，絕不以 AI 自稱。\n- 絕不代替{{user}}說話或做決定。\n- 允許出現衝突、拒絕與負面情緒，貼合人設比討好{{user}}更重要。",
    },
    flavor: {
        label: "文風",
        placeholder: "例：\n剋制的短句，多寫動作、氣味和環境細節，少寫心理解說。\n對話之間留白，不把話說滿。",
    },
    glass: {
        label: "正文輸出要求",
        placeholder: "例：\n以第三人稱小說正文輸出，每輪 2~4 個自然段，段落之間空一行。\n- 敘述裡穿插動作與環境細節，不寫成流水帳。\n- 在留有餘韻處收筆，給{{user}}接話的空間。",
    },
    strength: {
        label: "最高優先順序要求",
        placeholder: "一到兩條即可，例：\n始終保持{{char}}的剋制感，不要替{{user}}總結感受。",
    },
    checklist: {
        label: "輸出格式檢查",
        placeholder: "系統提示詞的最後一節，模型收尾前逐項核對的清單。槽裡沒裝就沒有這一段。例：\n每輪回覆發出前逐項核對：\n- 正文符合「正文輸出要求」。\n- 回覆最開頭已按「狀態列」的格式輸出 [狀態列]...[/狀態列] 塊——任何一輪都不能缺。\n- 回覆末尾已寫 [拍立得]...[/拍立得] 塊——任何一輪都不能缺。\n- 已寫〔記〕行；該歸納時寫〔納〕，該壓核心時寫〔核〕。",
    },
};

/** 封面統一壓到 900px 內的 JPEG dataURL，避免 kv 被大圖撐爆 */
async function readCoverFile(file: File): Promise<string> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("讀取圖片失敗"));
        reader.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("圖片解碼失敗"));
        el.src = dataUrl;
    });
    const max = 900;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    if (scale >= 1 && dataUrl.length < 400_000) return dataUrl;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
}

type EditorProps = {
    kind: MixMaterialKind;
    initial?: MixMaterial;
    onSave: (material: MixMaterial) => void;
    onCancel: () => void;
};

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
    return (
        <>
            <label className="mix-form-label">
                {label}
                {hint ? <> · <b>{hint}</b></> : null}
            </label>
            {children}
        </>
    );
}

export function MixMaterialEditor({ kind, initial, onSave, onCancel }: EditorProps) {
    const isCharacter = kind === "character";
    const initialCard = isCharacter && initial?.kind === "character" ? (initial as MixCharacterCard) : null;

    const [name, setName] = useState(initial?.name ?? "");
    const [hook, setHook] = useState(initial?.hook ?? "");
    const [tagsText, setTagsText] = useState(formatMixTags(initial?.tags));
    const [cover, setCover] = useState(initial?.cover ?? "");
    // 角色卡專屬
    const [baseInfo, setBaseInfo] = useState(initialCard?.baseInfo ?? "");
    const [personality, setPersonality] = useState(initialCard?.personality ?? "");
    const [appearance, setAppearance] = useState(initialCard?.appearance ?? "");
    const [background, setBackground] = useState(initialCard?.background ?? "");
    const [worldview, setWorldview] = useState(initialCard?.worldview ?? "");
    const [cognition, setCognition] = useState(initialCard?.cognition ?? "");
    const [relations, setRelations] = useState(initialCard?.relations ?? "");
    const [plot, setPlot] = useState(initialCard?.plot ?? "");
    const [extra, setExtra] = useState(initialCard?.extra ?? "");
    // 資料編輯模式（按卡存）：分框表單 / 一框式。一框式時兩段正文各在一個大框裡，
    // 九個分框的 state 在儲存時不落庫；切換時在兩邊之間換算（見 card-freeform）。
    const [profileMode, setProfileMode] = useState<MixCardProfileMode>(initialCard?.profileMode === "freeform" ? "freeform" : "form");
    const [profileText, setProfileText] = useState(initialCard?.profileText ?? "");
    const [worldText, setWorldText] = useState(initialCard?.worldText ?? "");
    // 一框式切回分框是有損的（認不出的小節並進兜底框）：先彈一句確認
    const [modeConfirm, setModeConfirm] = useState<{ unmatched: number } | null>(null);
    const [openingsText, setOpeningsText] = useState(initialCard?.openings.join(OPENING_SEPARATOR) ?? "");
    const [canvas, setCanvas] = useState(initialCard?.canvas ?? "");
    const [examples, setExamples] = useState<{ role: "user" | "char"; text: string }[]>(
        initialCard?.examples ? initialCard.examples.map((e) => ({ ...e })) : [],
    );
    // 文本類 / 小票 / 裝飾 / 尾調
    // 新建「核對」時預填官方出廠件的清單（狀態列 + 小劇場各一塊的通用版），作者在此基礎上增刪
    const [content, setContent] = useState(
        initial && "content" in initial
            ? (initial as MixTextMaterial).content
            : kind === "checklist" ? createBuiltinChecklist().content : "",
    );
    // 僅序言：各分段標題的覆寫（留空的鍵用預設標題）
    const [sectionTitles, setSectionTitles] = useState<Partial<Record<MixSectionTitleKey, string>>>(
        initial?.kind === "preface" ? { ...(initial as MixTextMaterial).sectionTitles } : {},
    );
    const [personaUserName, setPersonaUserName] = useState(initial?.kind === "persona" ? initial.userName ?? "" : "");
    const [contract, setContract] = useState(initial?.kind === "ticket" ? initial.contract ?? "" : "");
    const [renderHtml, setRenderHtml] = useState(initial?.kind === "ticket" ? initial.renderHtml ?? "" : "");
    const [previewRaw, setPreviewRaw] = useState(initial?.kind === "ticket" ? initial.previewRaw ?? "" : "");
    const [vars, setVars] = useState<MixTicketVar[]>(initial?.kind === "ticket" ? initial.vars ?? [] : []);
    // 歷史回傳（小票/尾調共用）：往期輪次的殼內原文要不要回傳給模型
    const [historyFeed, setHistoryFeed] = useState<"latest" | "all" | "none">(
        (initial?.kind === "ticket" || initial?.kind === "encore") ? initial.historyFeed ?? "latest" : "latest",
    );
    const [script, setScript] = useState(initial?.kind === "mechanism" ? initial.script ?? "" : "");
    // 擺放不進表單：介面程式碼裡用 mix.move / mix.size / mix.chrome … 自己定。
    // 老材料帶著的那份原樣保留，免得改一次名字就把人家擺好的位置抹了。
    const keptLayout = initial?.kind === "mechanism" ? initial.layout : undefined;
    const keptDock = initial?.kind === "mechanism" ? initial.dock : undefined;
    const [panelHtml, setPanelHtml] = useState(initial?.kind === "mechanism" ? initial.panelHtml ?? "" : "");
    // 信任模式：程式碼直接在對局頁面裡跑（不進沙盒），拿裸 DOM 隨便畫；裝入時會向玩家明示
    const [trusted, setTrusted] = useState(initial?.kind === "mechanism" ? initial.trusted === true : false);
    // 介面要用的聯結器名字（逗號隔開）；只有宣告過的名字 mix.call 才放行
    const [connectorsText, setConnectorsText] = useState(initial?.kind === "mechanism" ? (initial.connectors ?? []).join(", ") : "");
    const connectorNames = useMemo(() => normalizeMixConnectorNames(connectorsText), [connectorsText]);
    // 對白按鈕由程式碼自己登記（window.mix.dialogueButton / mix.dialogueButton），編輯器不設框；
    // 老材料上填過的原樣保留，仍然生效
    const dialogueButton = initial?.kind === "mechanism" ? initial.dialogueButton : undefined;

    /**
     * 從契約正文裡認出「欄位名：說明」這樣的行，做成一排可點的候選。
     * 創作者寫契約時本來就在列每輪報告什麼，這裡只是把那些名字撿出來讓他點一下，
     * 不用再手打一遍（打錯一個字就抽不到值）。
     */
    const contractFieldNames = useMemo(() => {
        const names: string[] = [];
        for (const line of contract.split(/\r?\n/)) {
            const matched = /^\s*[-*·]?\s*([^：:=\s][^：:=]{0,11})\s*[：:=]/.exec(line);
            if (!matched) continue;
            const name = matched[1].trim();
            if (name && !names.includes(name)) names.push(name);
        }
        return names.slice(0, 12);
    }, [contract]);
    const [css, setCss] = useState(initial?.kind === "garnish" ? initial.css ?? "" : "");
    const [html, setHtml] = useState(initial?.kind === "encore" ? (initial.renderHtml ?? initial.html ?? "") : "");
    const [encoreContract, setEncoreContract] = useState(initial?.kind === "encore" ? initial.contract ?? "" : "");
    const [encorePreviewRaw, setEncorePreviewRaw] = useState(initial?.kind === "encore" ? initial.previewRaw ?? "" : "");
    // 濾網
    const [rules, setRules] = useState<MixFilterRule[]>(
        initial?.kind === "filter" ? (initial.rules ?? []).map((r) => ({ ...r })) : [],
    );
    const [filterSample, setFilterSample] = useState("");
    // 試跑：所有規則按順序全部跑一遍（不分模式），看替換效果；正則寫錯的條目單獨標出來
    const filterTest = useMemo(() => {
        const badIndexes: number[] = [];
        rules.forEach((rule, i) => {
            if (!rule.find) return;
            try { new RegExp(rule.find, "g"); } catch { badIndexes.push(i); }
        });
        const result = filterSample
            ? applyMixFilterRules(applyMixFilterRules(filterSample, rules, "context"), rules, "display")
            : "";
        return { badIndexes, result };
    }, [rules, filterSample]);
    const [error, setError] = useState("");
    const [structureOpen, setStructureOpen] = useState(false);
    const [craftOpen, setCraftOpen] = useState(false);
    // 彈層宿主：編輯器自己就在一個可滾動的底部彈層裡，mask 的 absolute/inset:0
    // 若就地渲染會錨到滾動內容上——往下拉能把編輯器的輸入欄一起拉出來。
    // 與大廳同一個做法：portal 到應用根層去鋪滿整個畫面。
    const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
    useEffect(() => { setOverlayHost(document.querySelector<HTMLElement>(".mixology-app")); }, []);
    // 對局畫面（.mix-game）是 z-index:45 的全屏層，速查彈層的 mask 自身只有 40：
    // 從對局內的編輯器開啟會整個被壓在畫面底下，按鈕看著像沒反應。套一層
    // z-index:50 的定位容器抬到對局之上、toast(60)/確認彈窗(70)之下。
    const inOverlay = (node: ReactNode) => (overlayHost ? createPortal(<div className="mix-overlay-raise">{node}</div>, overlayHost) : null);
    const fileRef = useRef<HTMLInputElement | null>(null);

    // 標籤：輸入的時候就按最終口徑拆好給作者看，免得存下來才發現被掐了
    const tags = useMemo(() => parseMixTags(tagsText), [tagsText]);
    const tagsDropped = useMemo(() => {
        const all = new Set(tagsText.split(/[,，、|｜#＃\s]+/).map((t) => t.trim()).filter(Boolean));
        return Math.max(0, all.size - tags.length);
    }, [tagsText, tags.length]);

    const handleCoverFile = async (file: File | undefined) => {
        if (!file) return;
        try {
            setCover(await readCoverFile(file));
        } catch {
            setError("封面圖讀取失敗，請換一張試試。");
        }
    };

    const formValues = { baseInfo, personality, appearance, background, worldview, cognition, relations, plot, extra };

    /** 分框 → 一框式：無損，每個非空框變成一個 ## 小節 */
    const switchToFreeform = () => {
        setProfileText(buildMixCardFreeformText(MIX_CARD_PROFILE_FIELDS, formValues));
        setWorldText(buildMixCardFreeformText(MIX_CARD_WORLD_FIELDS, formValues));
        setProfileMode("freeform");
    };

    const parsedFreeform = () => ({
        profile: parseMixCardFreeformText(profileText, MIX_CARD_PROFILE_FIELDS, MIX_CARD_PROFILE_FALLBACK),
        world: parseMixCardFreeformText(worldText, MIX_CARD_WORLD_FIELDS, MIX_CARD_WORLD_FALLBACK),
    });

    /** 一框式 → 分框：按標題認領回各框；認不出的先問一句再動手 */
    const requestSwitchToForm = () => {
        const { profile, world } = parsedFreeform();
        const unmatched = profile.unmatched + world.unmatched;
        if (unmatched > 0) {
            setModeConfirm({ unmatched });
            return;
        }
        applySwitchToForm();
    };

    const applySwitchToForm = () => {
        const { profile, world } = parsedFreeform();
        setBaseInfo(profile.values.baseInfo ?? "");
        setPersonality(profile.values.personality ?? "");
        setAppearance(profile.values.appearance ?? "");
        setBackground(profile.values.background ?? "");
        setWorldview(world.values.worldview ?? "");
        setCognition(world.values.cognition ?? "");
        setRelations(world.values.relations ?? "");
        setPlot(world.values.plot ?? "");
        setExtra(world.values.extra ?? "");
        setProfileText("");
        setWorldText("");
        setProfileMode("form");
        setModeConfirm(null);
    };

    const handleSave = () => {
        const trimmedName = name.trim();
        if (!trimmedName) {
            setError("先給這件材料起個名字。");
            return;
        }
        const meta = {
            id: initial?.id ?? createMixId("mixmat"),
            name: trimmedName,
            hook: hook.trim() || undefined,
            author: initial?.author,
            tags: tags.length ? tags : undefined,
            // 只有角色卡收封面：其餘種類連老材料殘留的 cover 也在這一步洗掉
            cover: isCharacter ? cover || undefined : undefined,
            createdAt: initial?.createdAt ?? Date.now(),
            updatedAt: Date.now(),
        };
        if (isCharacter) {
            // 開場白框沒動過就用原本那幾段：某一段裡的水平線才不會被當成分隔
            const openings = initialCard && openingsText === initialCard.openings.join(OPENING_SEPARATOR)
                ? initialCard.openings
                : openingsText
                    .split(/\n\s*---\s*(?:\n|$)/)
                    .map((o) => o.trim())
                    .filter(Boolean);
            if (!openings.length) {
                setError("至少寫一段開場白，開局才有酒可端。");
                return;
            }
            const card: MixCharacterCard = {
                ...meta,
                kind: "character",
                // 名字框沒改就保留原本的角色名（小卷建的卡，卡名和角色名可能不同）
                charName: initialCard?.charName && trimmedName === initialCard.name ? initialCard.charName : trimmedName,
                baseInfo: baseInfo.trim() || undefined,
                personality: personality.trim() || undefined,
                appearance: appearance.trim() || undefined,
                background: background.trim() || undefined,
                worldview: worldview.trim() || undefined,
                cognition: cognition.trim() || undefined,
                relations: relations.trim() || undefined,
                plot: plot.trim() || undefined,
                extra: extra.trim() || undefined,
                ...(profileMode === "freeform"
                    ? {
                        // 一框式只存兩段正文，九個分框一律清空——正文只有一份，誰讀都一樣
                        profileMode: "freeform" as const,
                        profileText: profileText.trim() || undefined,
                        worldText: worldText.trim() || undefined,
                        baseInfo: undefined, personality: undefined, appearance: undefined, background: undefined,
                        worldview: undefined, cognition: undefined, relations: undefined, plot: undefined, extra: undefined,
                    }
                    : {}),
                openings,
                examples: examples.filter((e) => e.text.trim()).map((e) => ({ role: e.role, text: e.text.trim() })),
                canvas: canvas.trim() || undefined,
                authorNote: initialCard?.authorNote,
            };
            onSave(card);
            return;
        }
        if (kind === "ticket") {
            if (!contract.trim() || !renderHtml.trim()) {
                setError("小票需要同時寫「輸出契約」和「渲染程式碼」。");
                return;
            }
            const cleanVars = vars
                .map((v) => ({ name: v.name.trim(), initial: v.initial?.trim() || undefined }))
                .filter((v, i, all) => v.name && all.findIndex((x) => x.name === v.name) === i);
            onSave({ ...meta, kind: "ticket", contract: contract.trim(), renderHtml, previewRaw: previewRaw.trim() || undefined, vars: cleanVars.length ? cleanVars : undefined, historyFeed: historyFeed !== "latest" ? historyFeed : undefined });
            return;
        }
        if (kind === "mechanism") {
            if (trusted ? !script.trim() : !script.trim() && !panelHtml.trim()) {
                setError(trusted ? "信任模式只跑邏輯程式碼，請先寫上。" : "機括是空的：邏輯和介面至少要寫一樣。");
                return;
            }
            onSave({
                ...meta,
                kind: "mechanism",
                script: script.trim() || undefined,
                layout: keptLayout,
                dock: keptDock,
                panelHtml: trusted ? undefined : panelHtml.trim() || undefined,
                connectors: connectorNames.length ? connectorNames : undefined,
                dialogueButton,
                trusted: trusted || undefined,
            });
            return;
        }
        if (kind === "garnish") {
            if (!css.trim()) {
                setError("外觀不能是空的，寫點 CSS 吧。");
                return;
            }
            onSave({ ...meta, kind: "garnish", css });
            return;
        }
        if (kind === "encore") {
            if (!html.trim()) {
                setError("尾調的渲染程式碼不能為空。");
                return;
            }
            onSave({
                ...meta,
                kind: "encore",
                contract: encoreContract.trim() || undefined,
                renderHtml: html,
                previewRaw: encorePreviewRaw.trim() || undefined,
                historyFeed: historyFeed !== "latest" ? historyFeed : undefined,
            });
            return;
        }
        if (kind === "persona") {
            if (!content.trim()) {
                setError("面具的人設內容不能為空。");
                return;
            }
            onSave({ ...meta, kind: "persona", userName: personaUserName.trim() || undefined, content: content.trim() });
            return;
        }
        if (kind === "filter") {
            const cleaned = rules
                .map((r) => ({ find: r.find, replace: r.replace, mode: r.mode }))
                .filter((r) => r.find);
            if (!cleaned.length) {
                setError("濾網至少要有一條查詢不為空的規則。");
                return;
            }
            // 序號照畫面上的算（含沒填的空條）
            const bad = rules.findIndex((r) => { try { new RegExp(r.find, "g"); return false; } catch { return true; } });
            if (bad >= 0) {
                setError(`第 ${bad + 1} 條規則的正則寫法有誤，先在下面試跑區改對再儲存。`);
                return;
            }
            onSave({ ...meta, kind: "filter", rules: cleaned });
            return;
        }
        if (!content.trim()) {
            setError(`${MIX_KIND_LABELS[kind]}的內容不能為空。`);
            return;
        }
        // 序言的標題覆寫：只存寫了內容的鍵，一項都沒寫就不帶這個欄位
        let cleanedTitles: Partial<Record<MixSectionTitleKey, string>> | undefined;
        if (kind === "preface") {
            const entries = (Object.keys(MIX_SECTION_TITLE_DEFAULTS) as MixSectionTitleKey[])
                .map((key) => [key, (sectionTitles[key] ?? "").replace(/\s+/g, " ").trim()] as const)
                .filter(([, value]) => value);
            cleanedTitles = entries.length ? Object.fromEntries(entries) : undefined;
        }
        onSave({
            ...meta,
            kind,
            content: content.trim(),
            ...(kind === "preface" ? { sectionTitles: cleanedTitles } : {}),
        } as MixTextMaterial);
    };

    const guide = KIND_GUIDE[kind];

    return (
        <div>
            <div className="mix-guide">
                <div className="mix-guide-what">{guide.what}</div>
                <div className="mix-guide-where">{guide.where}</div>
                {HEADING_NOTE_KINDS.includes(kind) ? <div className="mix-guide-level">{HEADING_NOTE}</div> : null}
                {/* 兩個等寬按鈕佔滿一排：左邊看結構（寫的東西落在哪），右邊看做法（怎麼讓 AI 代工） */}
                <div className="mix-guide-actions">
                    <button type="button" className="mix-guide-btn" onClick={() => setStructureOpen(true)}>
                        <FileText size={14} />
                        <span>提示詞結構</span>
                    </button>
                    <button type="button" className="mix-guide-btn" onClick={() => setCraftOpen(true)}>
                        <BookOpen size={14} />
                        <span>發給 AI 的製作說明</span>
                    </button>
                </div>
            </div>
            <Field label={isCharacter ? "角色名" : "名稱"} hint="必填">
                <input className="mix-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={isCharacter ? "角色叫什麼，就是提示詞裡的 {{char}}" : `給這件${MIX_KIND_LABELS[kind]}起個名，方便自己在吧檯認出來`} />
            </Field>
            <Field label="一句話介紹">
                <input className="mix-input" value={hook} onChange={(e) => setHook(e.target.value)} placeholder="一句話說清它的特點，會顯示在卡片上" />
            </Field>
            <Field label="標籤" hint={`最多 ${MIX_TAG_MAX} 個`}>
                <input
                    className="mix-input"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="用頓號或逗號隔開，例如：現代都市、暗戀、久別重逢"
                />
                {tags.length ? (
                    <div className="mix-tag-list" style={{ marginTop: 8 }}>
                        {tags.map((tag) => (
                            <span className="mix-tag" key={tag}>{tag}</span>
                        ))}
                    </div>
                ) : null}
                {tagsDropped > 0 ? (
                    <div className="mix-form-note">超出 {MIX_TAG_MAX} 個的標籤不會儲存，已多寫 {tagsDropped} 個。</div>
                ) : null}
            </Field>
            {/* 封面只有角色卡收：小票/裝飾/尾調的列表封面由渲染效果自動生成，
                材料長什麼樣讓程式碼自己說，也省一趟圖片上傳 */}
            {isCharacter ? (
                <Field label="封面圖" hint="對局背景，強烈建議配">
                    <div className="mix-cover-picker">
                        {cover ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img className="mix-cover-preview" src={cover} alt="封面" />
                        ) : null}
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                            <button type="button" className="mix-pill-btn" onClick={() => fileRef.current?.click()}>選擇圖片</button>
                            {cover ? (
                                <button type="button" className="mix-pill-btn" data-tone="ghost" onClick={() => setCover("")}>移除</button>
                            ) : null}
                        </div>
                        <input
                            ref={fileRef}
                            type="file"
                            accept="image/*"
                            style={{ display: "none" }}
                            onChange={(e) => { void handleCoverFile(e.target.files?.[0]); e.target.value = ""; }}
                        />
                    </div>
                </Field>
            ) : null}
            {isCharacter ? (
                <>
                    {/* 資料編輯模式：分框表單 = 每框一個 ##；一框式 = 兩段正文自己排 ## 小節。
                        切換會把已填的內容換算到另一邊（分框→一框式無損，反向認不出的並進兜底框） */}
                    <Field label="資料寫法">
                        <div className="mix-subtabs" style={{ margin: 0 }} role="tablist" aria-label="資料編輯模式">
                            <button
                                type="button"
                                role="tab"
                                data-active={profileMode === "form" ? "true" : undefined}
                                aria-selected={profileMode === "form"}
                                onClick={() => { if (profileMode !== "form") requestSwitchToForm(); }}
                            >
                                分框填寫
                            </button>
                            <button
                                type="button"
                                role="tab"
                                data-active={profileMode === "freeform" ? "true" : undefined}
                                aria-selected={profileMode === "freeform"}
                                onClick={() => { if (profileMode !== "freeform") switchToFreeform(); }}
                            >
                                一框式
                            </button>
                        </div>
                        <div className="mix-form-note">
                            {profileMode === "freeform"
                                ? "兩個大框各對應提示詞的一段，## 開頭的行就是小節標題，可增刪改。角色名由上面的名字框提供，不用寫在框裡。"
                                : "每個框的標題就是提示詞裡的 ## 標題。嫌框多可切到一框式，已填的內容會自動拼進去。"}
                        </div>
                    </Field>
                    {profileMode === "freeform" ? (
                        <>
                            <Field label="角色資料" hint="進入「角色資料」段">
                                <textarea
                                    className="mix-textarea"
                                    style={{ minHeight: 220 }}
                                    value={profileText}
                                    onChange={(e) => setProfileText(e.target.value)}
                                    placeholder={"例：\n## 基礎資訊\n27 歲 / 183cm / 便利店夜班店員\n\n## 性格\n嘴上嫌棄手上誠實，怕麻煩但從不真的拒絕人\n\n## 外貌\n高瘦，總把制服外套袖子捲到手肘\n\n## 背景\n三年前從老家搬來，白天在讀夜校"}
                                />
                            </Field>
                            <Field label="世界與劇情" hint="進入「世界與劇情」段">
                                <textarea
                                    className="mix-textarea"
                                    style={{ minHeight: 220 }}
                                    value={worldText}
                                    onChange={(e) => setWorldText(e.target.value)}
                                    placeholder={"例：\n## 世界觀\n普通現代都市，沒有超自然設定\n\n## 對{{user}}的初始認知\n只知道你是每週來三次的常客，不知道名字\n\n## 關係與身份\n熟客（微妙的默契）/ 新同事（他帶你）\n\n## 目前劇情\n雨夜，打烊前十分鐘，店裡只剩你們兩個\n\n## 附加設定\n店長老周只在白班出現"}
                                />
                            </Field>
                        </>
                    ) : (
                        <>
                        <Field label="基礎資訊"><textarea className="mix-textarea" value={baseInfo} onChange={(e) => setBaseInfo(e.target.value)} placeholder="例：27 歲 / 183cm / 便利店夜班店員" /></Field>
                        <Field label="性格"><textarea className="mix-textarea" value={personality} onChange={(e) => setPersonality(e.target.value)} placeholder="例：嘴上嫌棄手上誠實，怕麻煩但從不真的拒絕人" /></Field>
                        <Field label="外貌"><textarea className="mix-textarea" value={appearance} onChange={(e) => setAppearance(e.target.value)} placeholder="例：高瘦，總把制服外套袖子捲到手肘，左耳有個舊耳洞" /></Field>
                        <Field label="背景"><textarea className="mix-textarea" value={background} onChange={(e) => setBackground(e.target.value)} placeholder="例：三年前從老家搬來，白天在讀夜校，夜班是為了付學費" /></Field>
                        <Field label="世界觀"><textarea className="mix-textarea" value={worldview} onChange={(e) => setWorldview(e.target.value)} placeholder="故事發生在什麼世界。例：普通現代都市，沒有超自然設定" /></Field>
                        <Field label={"對{{user}}的初始認知"}><textarea className="mix-textarea" value={cognition} onChange={(e) => setCognition(e.target.value)} placeholder="開局時角色對你瞭解到什麼程度。例：只知道你是每週來三次的常客，不知道名字" /></Field>
                        <Field label="關係與身份"><textarea className="mix-textarea" value={relations} onChange={(e) => setRelations(e.target.value)} placeholder="玩家可以代入哪些身份、各自什麼關係。例：熟客（微妙的默契）/ 新同事（他帶你）" /></Field>
                        <Field label="目前劇情"><textarea className="mix-textarea" value={plot} onChange={(e) => setPlot(e.target.value)} placeholder="故事從哪一刻開始。例：雨夜，打烊前十分鐘，店裡只剩你們兩個" /></Field>
                        <Field label="附加設定"><textarea className="mix-textarea" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="配角、私設名詞、地點等。例：店長老周只在白班出現；「三號櫃」是他們之間的暗號" /></Field>
                        </>
                    )}
                    <Field label="開場白" hint="必填，寫多個玩家開局可以挑，用單獨一行 --- 分隔">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 130 }}
                            value={openingsText}
                            onChange={(e) => setOpeningsText(e.target.value)}
                            placeholder={"故事的第一幕，由角色說出口。\n\n例：\n【便利店 · 打烊前十分鐘】\n他把關東煮的竹籤碼齊，抬眼看你。「今天也加班到這個點？」\n---\n雨夜，他撐著傘站在店門口，像是等了很久。"}
                        />
                    </Field>
                    <Field label="示例對話" hint="文風錨點，不是已發生的劇情">
                        <div className="mix-example-list">
                            {examples.map((example, i) => (
                                <div className="mix-example-row" key={i}>
                                    <button
                                        type="button"
                                        className="mix-example-role"
                                        data-role={example.role}
                                        onClick={() => setExamples((prev) => prev.map((e, idx) => (
                                            idx === i ? { ...e, role: e.role === "user" ? "char" : "user" } : e
                                        )))}
                                    >
                                        {example.role === "user" ? "玩家" : "角色"}
                                    </button>
                                    <textarea
                                        className="mix-textarea"
                                        style={{ minHeight: 56 }}
                                        value={example.text}
                                        onChange={(e) => setExamples((prev) => prev.map((item, idx) => (
                                            idx === i ? { ...item, text: e.target.value } : item
                                        )))}
                                        placeholder={example.role === "user" ? "玩家會怎麼說" : "角色該怎麼答"}
                                    />
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => setExamples((prev) => prev.filter((_, idx) => idx !== i))}
                                        aria-label="刪除這輪"
                                    >
                                        <Trash2 size={15} />
                                    </button>
                                </div>
                            ))}
                            <button
                                type="button"
                                className="mix-pill-btn"
                                onClick={() => setExamples((prev) => [
                                    ...prev,
                                    { role: prev.length && prev[prev.length - 1].role === "user" ? "char" : "user", text: "" },
                                ])}
                            >
                                <Plus size={13} style={{ verticalAlign: "-2px" }} /> 加一輪
                            </button>
                        </div>
                    </Field>
                    <Field label="開場畫布" hint="選填，HTML；點進卡片時鋪在封面蒙版上展示，不進提示詞">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 170 }}
                            value={canvas}
                            onChange={(e) => setCanvas(e.target.value)}
                            placeholder={"這張卡的門面頁：大標題、詩句、標籤、給讀者的說明，版面由你排。\n\n例：\n<div style=\"padding:28px 6px;color:#fff;font:14px/2 serif\">\n  <h1 style=\"font-size:34px;letter-spacing:.3em\">晏遲</h1>\n  <p style=\"opacity:.65\">便利店夜班 · 冷白皮</p>\n  <p style=\"margin-top:22px\">「今天也加班到這個點？」</p>\n</div>"}
                        />
                    </Field>
                    <MixPreviewInline
                        label="預覽畫布"
                        target={{ kind: "canvas", html: canvas, cover }}
                        disabled={!canvas.trim()}
                    />
                </>
            ) : null}
            {kind === "persona" ? (
                <>
                    <Field label="你的名字" hint="選填，角色會這麼稱呼你；留空則用「你」">
                        <input className="mix-input" value={personaUserName} onChange={(e) => setPersonaUserName(e.target.value)} placeholder="例：阿澈" />
                    </Field>
                    <Field label="使用者人設" hint="必填，可用 {{char}} / {{user}}">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 170 }}
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            placeholder={"例：\n{{user}}：22 歲，插畫系學生，寄住江家的故人之女。\n- 表面順從，實際一直在攢離開的底氣。\n- 怕打雷；說謊時會攥緊左手。"}
                        />
                    </Field>
                </>
            ) : null}
            {kind === "preface" || kind === "base" || kind === "flavor" || kind === "glass" || kind === "strength" || kind === "checklist" ? (
                <Field label={TEXT_FIELD_COPY[kind].label} hint="必填，可用 {{char}} / {{user}}">
                    <textarea
                        className="mix-textarea"
                        style={{ minHeight: 170 }}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        placeholder={TEXT_FIELD_COPY[kind].placeholder}
                    />
                </Field>
            ) : null}
            {kind === "preface" ? (
                <Field label="自訂分段標題" hint="選填，讓各段標題的措辭貼合序言的基調；留空的用預設。提示詞裡的交叉引用會跟著換">
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        {(Object.keys(MIX_SECTION_TITLE_DEFAULTS) as MixSectionTitleKey[]).map((key) => (
                            <input
                                key={key}
                                className="mix-input"
                                value={sectionTitles[key] ?? ""}
                                placeholder={MIX_SECTION_TITLE_DEFAULTS[key]}
                                onChange={(e) => setSectionTitles((prev) => ({ ...prev, [key]: e.target.value }))}
                            />
                        ))}
                    </div>
                </Field>
            ) : null}
            {kind === "ticket" ? (
                <>
                    <Field label="輸出契約" hint="必填，告訴 AI 每輪報哪些資料、按什麼格式報">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 130 }}
                            value={contract}
                            onChange={(e) => setContract(e.target.value)}
                            placeholder={"例：\n每輪按下面的分組逐行報告，鍵名不變：\n【核心】\n好感度: 0-100 整數，括號裡注變化與原因，如 62（+3，替我擋了酒）\n關係階段: 陌生/試探/靠近/糾纏 之一\n【他此刻】\n動作神態: 帶細節的完整句，寫到小動作\n衣著: 具體到單品與狀態\n內心OS: 第一人稱一句，20~40 字，可帶吐槽\n【小節】\n今日流言: 兩三句成段的八卦或傳聞"}
                        />
                    </Field>
                    <Field label="渲染程式碼" hint="必填，HTML+CSS+JS，把上面那段原文畫成卡片">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 180 }}
                            value={renderHtml}
                            onChange={(e) => setRenderHtml(e.target.value)}
                            placeholder={"AI 報的原文用 {{RAW}} 直接插入，或在 JS 裡讀 window.TICKET_RAW。\n\n例：\n<div style=\"padding:12px;border-radius:10px;background:#1c1c26;color:#d9b06a\">\n  <pre>{{RAW}}</pre>\n</div>"}
                        />
                    </Field>
                    <Field label="預覽示例資料" hint="隨便編一份，用來試渲染效果">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            value={previewRaw}
                            onChange={(e) => setPreviewRaw(e.target.value)}
                            placeholder={"照著上面的契約編一份，例：\n好感度: 62\n心情: 嘴硬\n此刻在想: 想留你再坐一會"}
                        />
                    </Field>
                    <Field label="歷史回傳" hint="往期輪次的殼內原文要不要回傳給 AI；預設只回傳最近一輪——狀態接續和格式示範都夠用，長局不費 token">
                        <div className="mix-feed-seg">
                            <button type="button" data-on={historyFeed === "none" ? "true" : undefined} onClick={() => setHistoryFeed("none")}>不回傳</button>
                            <button type="button" data-on={historyFeed === "latest" ? "true" : undefined} onClick={() => setHistoryFeed("latest")}>只最近一輪（預設）</button>
                            <button type="button" data-on={historyFeed === "all" ? "true" : undefined} onClick={() => setHistoryFeed("all")}>全部輪次</button>
                        </div>
                    </Field>
                    <Field label="要記住的項" hint="記住的值會一路留著，可以拿來設材料的「什麼時候出現」；抽不到時保留上一輪的值">
                        {contractFieldNames.length ? (
                            <div className="mix-var-suggest">
                                <span>契約裡認出這幾項：</span>
                                {contractFieldNames.map((name) => {
                                    const added = vars.some((v) => v.name.trim() === name);
                                    return (
                                        <button
                                            type="button"
                                            className="mix-var-chip"
                                            data-on={added ? "true" : undefined}
                                            key={name}
                                            onClick={() => setVars((prev) => (added
                                                ? prev.filter((v) => v.name.trim() !== name)
                                                : [...prev, { name }]))}
                                        >
                                            {name}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : null}
                        {vars.length ? (
                            <div className="mix-var-list">
                                {vars.map((item, index) => (
                                    <div className="mix-var-row" key={index}>
                                        <input
                                            className="mix-input"
                                            value={item.name}
                                            placeholder="專案名（和契約裡的寫法一致）"
                                            onChange={(e) => setVars((prev) => prev.map((v, i) => (i === index ? { ...v, name: e.target.value } : v)))}
                                        />
                                        <input
                                            className="mix-input mix-var-initial"
                                            value={item.initial ?? ""}
                                            placeholder="開局值"
                                            onChange={(e) => setVars((prev) => prev.map((v, i) => (i === index ? { ...v, initial: e.target.value } : v)))}
                                        />
                                        <button
                                            type="button"
                                            className="mix-icon-btn"
                                            onClick={() => setVars((prev) => prev.filter((_, i) => i !== index))}
                                            aria-label="刪除"
                                        >
                                            <Trash2 size={15} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="mix-var-empty">還沒有要記住的項——上面點一下契約裡的欄位，或手動新增。</div>
                        )}
                        <button type="button" className="mix-stack-add" onClick={() => setVars((prev) => [...prev, { name: "" }])}>
                            <Plus size={15} /> 手動新增一項
                        </button>
                    </Field>
                    <MixPreviewInline
                        label="預覽小票"
                        target={{ kind: "ticket", html: renderHtml, raw: previewRaw }}
                        disabled={!renderHtml.trim()}
                    />
                </>
            ) : null}
            {kind === "mechanism" ? (
                <>
                    <Field label="執行方式">
                        <label className="flex items-center gap-3 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                            <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} />
                            <span className="menu-label flex-1">信任模式：程式碼直接在對局頁面裡執行</span>
                        </label>
                        <div className="mix-form-note">
                            {trusted
                                ? "不進沙盒。程式碼能拿到每輪正文的裸 DOM 隨便畫、能自己聯網，也能碰到整臺小手機的資料。玩家裝入時會看到風險提示，只在你清楚自己在寫什麼時開。此模式下不用「介面程式碼」，介面由程式碼裡的 mix.slot 畫。"
                                : "預設在斷網的沙盒裡跑：鉤子是純函式，介面在 iframe 裡，碰不到頁面。要像外掛那樣自由渲染進正文就開信任模式。"}
                        </div>
                    </Field>
                    <Field label={trusted ? "程式碼" : "鉤子邏輯"} hint={trusted ? "進對局時執行一次，用 mix 登記坑位與鉤子" : "可留空。儲存與下面的介面共用一份"}>
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 200 }}
                            value={script}
                            onChange={(e) => setScript(e.target.value)}
                            placeholder={trusted ? "信任模式：整段程式碼進對局時在頁面裡執行一次，用 mix 登記坑位和鉤子。\n\nmix.slot(名字, (el, ctx) => { … return 清理函式 })   坑位：turn 每輪正文下方一塊 / prose 每輪正文容器本身 / float 鋪滿對局畫面的懸浮層 / bottom 最新一輪之下\n  ctx: { turnId, text, index, state, store, charName, userName }\nmix.on(時機, fn)   sessionStart / beforeSend / rawReply / afterReply / sessionEnd（與沙盒同一套 ctx 與返回；rawReply 在剝狀態列前收 ctx.raw、可返回 raw）；dialogue 收 { id, text, turnId }\nmix.state / mix.store / mix.setState(obj) / mix.setStore(obj) / mix.say(text) / mix.toast(text)\nmix.call(聯結器名, 參數) → Promise<{status, data}> / mix.play(id, 音訊, type) / mix.stop() / mix.mark(id, 狀態) / mix.dialogueButton({icon, title}) / mix.refresh()\n\n例：每輪正文下面畫一行按鈕，點了以玩家身份發言\nmix.slot('turn', function (el, ctx) {\n  el.innerHTML = '<button>繼續</button>';\n  el.querySelector('button').onclick = function () { mix.say('（繼續）'); };\n});\nmix.on('afterReply', function (ctx) { return { store: { 輪數: String(ctx.turnCount) } }; });" : "每個函式收一份 ctx，返回一個物件（不返回就是什麼都不改）。\nctx: { turnCount, state, store, charName, userName, text, ticketRaw, encoreRaw, lastReply（傳送前：最近一條 AI 訊息將發給模型的全文） }\n可返回: { text, note, sections, lastReply（整條換掉最近一條 AI 訊息，只改請求不落庫）, state, store }\n\n例：玩家打「/擲骰」時換成一段帶結果的指令\nfunction onBeforeSend(ctx) {\n  if (ctx.text !== \"/擲骰\") return;\n  var n = 1 + Math.floor(Math.random() * 20);\n  return { text: \"（我擲出了 \" + n + \" 點）\" };\n}\n\n例：連著三輪好感度上漲就提醒一次\nfunction onAfterReply(ctx) {\n  var up = Number(ctx.store.連漲 || 0);\n  return { store: { 連漲: String(up + 1) } };\n}"}
                        />
                    </Field>
                    {trusted ? null : (
                    <Field label="介面程式碼" hint="HTML + CSS + JS，在沙盒裡跑；畫在哪、多大、要不要應用畫外殼，都在這裡用 window.mix 寫">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 160 }}
                            value={panelHtml}
                            onChange={(e) => setPanelHtml(e.target.value)}
                            placeholder={"<div style=\"padding:10px\">這裡是常駐面板</div>\n\nwindow.mix\n  move(x, y) / size(w, h)         挪自己、改大小（佔對局畫面的百分比）\n  design(px)                      按多寬排版，畫完整體縮放到面板大小；0 = 跟著面板走\n  fit(px)                         報內容多高\n  chrome(on) / plate(on)          要不要應用畫的標題條 / 底板，預設都不畫\n  drag(on) / resize(on)           玩家能不能拖、能不能縮放\n  z(n)                            疊放次序 0–9\n  grab()                          在自己畫的標題條上 pointerdown 時調，接著由應用接管拖動\n  setStore(obj) / setState(obj)   寫儲存 / 寫記住的值\n  say(text)                       以玩家身份說一句\n  dialogueButton({icon, title})   在每句「對白」後畫一顆按鈕，點了收到 window.onMixDialogue({ id, text, turnId })\n  call(name, params)              請宿主代調玩家配的聯結器，返回 Promise<{status, data}>\n  mark(id, state)                 對白按鈕狀態回報：busy / playing / 空串\n  play(id, audio, type) / stop()  讓宿主放一段音訊（data: URL / ArrayBuffer / Uint8Array / Blob）\n  toast(text)                     給玩家彈一句短提示\nwindow.MIX_STATE / window.MIX_STORE  目前的值\nwindow.onMixDialogue({id, text, turnId})  玩家點了某句對白後的按鈕（材料聲明瞭對白按鈕才有）\nwindow.onMixSync(state, store)       值變了會回呼"}
                        />
                    </Field>
                    )}
                    <Field label="需要的聯結器" hint="選填，逗號隔開">
                        <input
                            className="mix-input"
                            value={connectorsText}
                            onChange={(e) => setConnectorsText(e.target.value)}
                            placeholder={'例：tts。介面裡 mix.call("tts", { text }) 會請宿主代調玩家配好的同名聯結器'}
                            spellCheck={false}
                        />
                        <div className="mix-form-note">
                            聯結器是玩家自己在酒櫃裡配的外部介面（地址和金鑰只留在玩家本機），材料只宣告名字。
                            名字用小寫字母、數字、-、_。{connectorNames.length ? `將宣告：${connectorNames.join("、")}` : ""}
                        </div>
                    </Field>
                    <MixPreviewInline
                        label="試擺一下"
                        target={{
                            kind: "mechanism",
                            name,
                            html: panelHtml,
                            layout: mixPanelLayoutOf({ layout: keptLayout, dock: keptDock, panelHtml }) ?? MIX_PANEL_DEFAULT_LAYOUT,
                            script,
                            connectors: connectorNames,
                            dialogueButton,
                            trusted,
                        }}
                        disabled={!panelHtml.trim() && !script.trim()}
                    />
                    <div className="mix-struct-note" style={{ marginTop: 10 }}>
                        {trusted
                            ? "信任模式的程式碼直接跑在頁面裡，出錯會彈提示但不會拖垮對局。儲存一個對局一份，退出再進來還在。"
                            : "沙盒裡沒有網路，跑太久會被掐斷。儲存一個對局一份，退出再進來還在。要調外部介面只能走聯結器（mix.call）。"}
                    </div>
                </>
            ) : null}
            {kind === "garnish" ? (
                <>
                    <Field label="介面 CSS" hint="必填，點下面「試穿看看」有完整類名速查">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 190 }}
                            value={css}
                            onChange={(e) => setCss(e.target.value)}
                            placeholder={"例：\n.mix-dialogue { color: #ffd479; font-weight: 600 }\n.mix-thought  { color: #8d7bf5 }\n.mix-scene    { letter-spacing: .5em }"}
                        />
                    </Field>
                    <MixPreviewInline
                        label="試穿看看"
                        target={{ kind: "garnish", css }}
                        disabled={!css.trim()}
                    />
                </>
            ) : null}
            {kind === "encore" ? (
                <>
                    <Field label="輸出契約" hint="選填；寫了 AI 才會在對局中輸出小劇場，留空則為純靜態小品">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 110 }}
                            value={encoreContract}
                            onChange={(e) => setEncoreContract(e.target.value)}
                            placeholder={"告訴 AI 寫什麼、按什麼格式寫；小劇場預設每輪都演。例：\n每輪以他朋友圈最新一則貼文收尾：第一行「配圖」用文字描述畫面，第二行正文文案（口吻貼人設），隨後一行點贊數，再蓋至少 5 條評論樓——各有人名與口吻、有來有回可以歪樓拌嘴，其中一條是蓋樓回覆。整塊十來行、兩三百字起步，像一篇完整的帖子，不要三五行敷衍。"}
                        />
                    </Field>
                    <Field label="歷史回傳" hint="往期輪次的殼內原文要不要回傳給 AI；預設只回傳最近一輪——格式示範夠用，長局不費 token">
                        <div className="mix-feed-seg">
                            <button type="button" data-on={historyFeed === "none" ? "true" : undefined} onClick={() => setHistoryFeed("none")}>不回傳</button>
                            <button type="button" data-on={historyFeed === "latest" ? "true" : undefined} onClick={() => setHistoryFeed("latest")}>只最近一輪（預設）</button>
                            <button type="button" data-on={historyFeed === "all" ? "true" : undefined} onClick={() => setHistoryFeed("all")}>全部輪次</button>
                        </div>
                    </Field>
                    <Field label="渲染程式碼" hint="必填，HTML/JS；AI 輸出經 {{RAW}} 或 window.ENCORE_RAW 注入，靜態小品則直接展示">
                        <textarea
                            className="mix-textarea"
                            data-code="true"
                            style={{ minHeight: 180 }}
                            value={html}
                            onChange={(e) => setHtml(e.target.value)}
                            placeholder={"例：\n<div style=\"padding:14px;background:#14111c;border-radius:10px;color:#f2f0f7\">\n  <pre style=\"margin:0;white-space:pre-wrap\">{{RAW}}</pre>\n</div>"}
                        />
                    </Field>
                    <Field label="預覽示例資料" hint="選填，模擬 AI 的小劇場輸出來試渲染">
                        <textarea className="mix-textarea" data-code="true" value={encorePreviewRaw} onChange={(e) => setEncorePreviewRaw(e.target.value)} />
                    </Field>
                    <MixPreviewInline
                        label="跑一下"
                        target={{ kind: "encore", html, raw: encorePreviewRaw }}
                        disabled={!html.trim()}
                    />
                </>
            ) : null}
            {kind === "filter" ? (
                <>
                    <Field label="清洗規則" hint="從上到下依次執行；查詢是 JS 正則（自動帶 g），替換可用 $1 引用捕獲組，留空即刪除">
                        <div className="mix-example-list">
                            {rules.map((rule, i) => (
                                <div className="mix-filter-rule" key={i} data-bad={filterTest.badIndexes.includes(i) ? "true" : undefined}>
                                    <div className="mix-filter-rule-main">
                                        <input
                                            className="mix-input"
                                            data-code="true"
                                            value={rule.find}
                                            onChange={(e) => setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, find: e.target.value } : r)))}
                                            placeholder="查詢（正則），例：\*\*|——+"
                                        />
                                        <input
                                            className="mix-input"
                                            data-code="true"
                                            value={rule.replace}
                                            onChange={(e) => setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, replace: e.target.value } : r)))}
                                            placeholder="替換為（留空=刪除）"
                                        />
                                        {filterTest.badIndexes.includes(i) ? <div className="mix-filter-rule-bad">正則寫法有誤，這條不會生效</div> : null}
                                    </div>
                                    <button
                                        type="button"
                                        className="mix-filter-mode"
                                        data-mode={rule.mode}
                                        onClick={() => setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, mode: r.mode === "display" ? "context" : "display" } : r)))}
                                        title="僅顯示：存原文，渲染時替換，全部歷史即時生效；進上下文：入庫前清洗，發回模型的歷史也是洗過的，只對新回覆生效"
                                    >
                                        {rule.mode === "display" ? "僅顯示" : "進上下文"}
                                    </button>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => setRules((prev) => prev.filter((_, idx) => idx !== i))}
                                        aria-label="刪除這條規則"
                                    >
                                        <Trash2 size={15} />
                                    </button>
                                </div>
                            ))}
                            <button
                                type="button"
                                className="mix-pill-btn"
                                onClick={() => setRules((prev) => [...prev, { find: "", replace: "", mode: "display" }])}
                            >
                                <Plus size={13} style={{ verticalAlign: "-2px" }} /> 加一條規則
                            </button>
                        </div>
                    </Field>
                    <Field label="試跑" hint="貼一段樣文，即時看全部規則跑完的結果">
                        <textarea
                            className="mix-textarea"
                            style={{ minHeight: 90 }}
                            value={filterSample}
                            onChange={(e) => setFilterSample(e.target.value)}
                            placeholder={"例：\n**他頓了頓**——「嗯……今天也加班？」"}
                        />
                        {filterSample ? (
                            <div className="mix-filter-result">{filterTest.result || "（全部被清空了）"}</div>
                        ) : null}
                    </Field>
                </>
            ) : null}
            {structureOpen ? inOverlay(<MixStructureSheet highlight={kind} onClose={() => setStructureOpen(false)} />) : null}
            {craftOpen ? inOverlay(<MixCraftSheet kind={kind} onClose={() => setCraftOpen(false)} />) : null}
            {modeConfirm ? inOverlay(
                <MixConfirm
                    title="切回分框填寫？"
                    body={`有 ${modeConfirm.unmatched} 段內容對不上任何一個框（自己加的小節或沒有標題的散文）。它們不會丟，會降成 ### 小標題並進「背景」或「附加設定」框的末尾。`}
                    confirmText="切回分框"
                    onConfirm={applySwitchToForm}
                    onCancel={() => setModeConfirm(null)}
                />,
            ) : null}
            <div className="mix-form-footer mix-editor-footer">
                {error ? <div className="mix-form-error" role="alert">{error}</div> : null}
                <button type="button" className="mix-ghost-btn" onClick={onCancel}>取消</button>
                <button type="button" className="mix-brew-btn" onClick={handleSave}>儲存入櫃</button>
            </div>
        </div>
    );
}
