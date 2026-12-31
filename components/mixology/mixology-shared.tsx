"use client";

// 獨家特調 · 共享 UI 小件：材料卡 / 種類圖示 / 詳情欄位渲染。
// 酒櫃（本地）與酒單/大廳（官網）兩邊共用，保持一套視覺語言。

import { firstChar } from "@/lib/first-char";
import { useEffect, useState, type ReactNode } from "react";
import {
    BookOpen,
    CircleUserRound,
    Cog,
    Feather,
    Filter,
    Flame,
    GlassWater,
    Music4,
    ReceiptText,
    ScrollText,
    Sparkles,
    UserRound, ListChecks } from "lucide-react";
import type { MixCharacterCard, MixMaterial, MixMaterialKind } from "@/lib/mixology/types";
import { isMixCardFreeform } from "@/lib/mixology/card-freeform";
import { findMixConnector } from "@/lib/mixology/storage";
import { MIX_KIND_LABELS, MIX_PANEL_DEFAULT_LAYOUT, mixEncoreRenderHtml, mixKindHasCover, mixKindRunsActiveCode, mixPanelLayoutOf, mixPanelLayoutSummary, normalizeMixTags } from "@/lib/mixology/types";
import { applyMixMacros, MIX_DEFAULT_USER_NAME } from "@/lib/mixology/assembler";
import { MixPreviewInline } from "./mixology-preview";
import { MixRichText } from "./rich-text";

const KIND_ICONS: Record<MixMaterialKind, typeof UserRound> = {
    character: UserRound,
    persona: CircleUserRound,
    preface: ScrollText,
    base: BookOpen,
    flavor: Feather,
    glass: GlassWater,
    strength: Flame,
    ticket: ReceiptText,
    garnish: Sparkles,
    encore: Music4,
    checklist: ListChecks,
    filter: Filter,
    mechanism: Cog,
};

export function KindGlyph({ kind, size = 26 }: { kind: MixMaterialKind; size?: number }) {
    const Icon = KIND_ICONS[kind];
    return <Icon size={size} strokeWidth={1.6} />;
}

/**
 * 作者小頭像：沒有頭像就用名字首字的圓片。線上詳情、酒櫃詳情、創作者資料入口共用。
 * name 必須傳"旁邊實際顯示的那個名字"（自己沒起筆名就是「我」，別人沒署名就是「匿名調酒師」），
 * 圓片裡的字才不會和名字對不上。
 */
export function AuthorAvatar({ name, avatar, size = 32 }: { name?: string; avatar?: string; size?: number }) {
    const display = (name ?? "").trim() || "我";
    if (avatar) {
        // eslint-disable-next-line @next/next/no-img-element
        return <img className="mix-avatar" src={avatar} alt={display} style={{ width: size, height: size }} />;
    }
    return <span className="mix-avatar-fallback" style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}>{firstChar(display)}</span>;
}

export function formatMixTime(ts: number): string {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * 卡面上的標籤：只佔一行，裝不下的用省略號收掉——完整標籤在詳情彈窗裡看。
 * 用行內 span 而不是 inline-block，text-overflow 才能在裁到一半的標籤上落省略號。
 */
function TagLine({ tags, className }: { tags?: string[]; className: string }) {
    // 規整一遍再渲染：匯入的 JSON 裡什麼都可能有，別讓髒資料把卡片渲染搞崩
    const list = normalizeMixTags(tags);
    if (!list.length) return null;
    return (
        <div className={className}>
            {list.map((tag) => (
                <span className="mix-tag" key={tag}>{tag}</span>
            ))}
        </div>
    );
}

/**
 * 詳情彈窗裡的完整標籤：換行攤開，不省略。
 * 不帶「標籤」小標題——標籤自己長得就像標籤，再加一行字反而多餘。
 */
export function MixTagList({ tags }: { tags?: string[] }) {
    const list = normalizeMixTags(tags);
    if (!list.length) return null;
    return (
        <div className="mix-detail-field">
            <div className="mix-tag-list">
                {list.map((tag) => (
                    <span className="mix-tag" key={tag}>{tag}</span>
                ))}
            </div>
        </div>
    );
}

/** 瀑布卡：本地酒櫃與線上酒單共用（stats 行只有在線卡傳） */
export function MatCard({
    kind,
    name,
    hook,
    tags,
    cover,
    preview,
    badge,
    author,
    stats,
    onClick,
}: {
    kind: MixMaterialKind;
    name: string;
    hook?: string;
    tags?: string[];
    cover?: string;
    /** 沒配封面時壓在佔位紋上的自動封面（材料自己的渲染縮樣）；渲染不出內容就露出佔位紋 */
    preview?: ReactNode;
    badge?: string;
    author?: string;
    stats?: string;
    onClick: () => void;
}) {
    // 封面載入不出來（雲端遺留的舊值、桶裡的物件沒了）就當沒有封面：
    // 退回自動縮樣或佔位圖示。不兜這一下的話，卡面會是一塊什麼都沒有的空白。
    const [coverBroken, setCoverBroken] = useState(false);
    useEffect(() => { setCoverBroken(false); }, [cover]);
    const shownCover = cover && !coverBroken ? cover : "";
    // 卡型只看種類，不看有沒有配圖——否則同一類裡配了圖的高、沒配圖的矮，
    // 雙列瀑布會參差。視覺類（角色卡/小票/裝飾/尾調）一律海報式（缺圖時用
    // 同尺寸的佔位面），純文本類（基底/文風/杯型/苦精）一律單列橫條。
    // 小票/尾調的靜態封面就是渲染縮樣（收起狀態原樣拍的那張）：卡片高度隨圖走、
    // 不裁不放大，和酒櫃即時縮樣長一個樣。角色卡等配圖封面仍走固定比例海報裁滿。
    const flowCover = Boolean(shownCover) && (kind === "ticket" || kind === "encore");
    const liveCover = !shownCover && Boolean(preview);
    // 縮樣卡（即時縮樣 / 渲染縮圖）的封面本身就是要看的內容，作者標籤不壓在上面，
    // 挪到下面文字區的名字上方；配圖海報仍壓在圖的左上角
    const authorInline = author && (flowCover || liveCover);
    if (mixKindHasCover(kind)) {
        return (
            <div className="mix-mat-card" data-kind={kind} data-poster="true" data-live={liveCover ? "true" : undefined} data-flow={flowCover ? "true" : undefined} onClick={onClick}>
                {shownCover ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="mix-mat-cover" src={shownCover} alt={name} onError={() => setCoverBroken(true)} />
                ) : preview ? (
                    // 自動封面走文件流：卡片高度=縮樣實際高度，不墊佔位紋（透明縮樣底下不透圖示）
                    <div className="mix-poster-flow" aria-hidden="true">{preview}</div>
                ) : (
                    <div className="mix-poster-blank">{kind === "character" ? firstChar(name) : <KindGlyph kind={kind} size={42} />}</div>
                )}
                {author && !authorInline ? <div className="mix-poster-author">@{author}</div> : null}
                {badge ? <div className="mix-poster-badge">{badge}</div> : null}
                <div className="mix-poster-veil">
                    {authorInline ? <div className="mix-poster-author" data-inline="true">@{author}</div> : null}
                    <div className="mix-poster-name">{name}</div>
                    {hook ? <div className="mix-poster-hook">{hook}</div> : null}
                    <TagLine tags={tags} className="mix-poster-tags" />
                    {stats ? <div className="mix-poster-stats">{stats}</div> : null}
                </div>
            </div>
        );
    }

    return (
        <div className="mix-mat-row" data-kind={kind} onClick={onClick}>
            <div className="mix-mat-row-glyph"><KindGlyph kind={kind} size={22} /></div>
            <div className="mix-mat-info">
                <div className="mix-mat-name">
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{name}</span>
                    {badge ? <span className="mix-mat-badge">{badge}</span> : null}
                    {/* 帶可執行邏輯的種類：點開之前就讓人看見 */}
                    {mixKindRunsActiveCode(kind) ? <span className="mix-mat-badge" data-tone="code">含可執行邏輯</span> : null}
                </div>
                {hook ? <div className="mix-mat-hook">{hook}</div> : null}
                <TagLine tags={tags} className="mix-mat-tags" />
                {author || stats ? (
                    <div className="mix-mat-author">{[author ? `@${author}` : null, stats].filter(Boolean).join(" · ")}</div>
                ) : null}
            </div>
        </div>
    );
}

/** 確認彈窗：分享/刪除/下架這類不可撤銷或對外的操作統一走它 */
export function MixConfirm({
    title,
    body,
    confirmText = "確定",
    tone,
    children,
    onConfirm,
    onCancel,
}: {
    title: string;
    body?: ReactNode;
    /** 說明下面要填的東西 */
    children?: ReactNode;
    confirmText?: string;
    tone?: "danger";
    onConfirm: () => void;
    onCancel: () => void;
}) {
    return (
        <div className="mix-confirm-mask" onClick={onCancel}>
            <div className={children ? "mix-confirm rewrite-host" : "mix-confirm"} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
                <div className="mix-confirm-title">{title}</div>
                {body ? <div className="mix-confirm-body">{body}</div> : null}
                {children}
                <div className="mix-confirm-actions">
                    <button type="button" className="mix-confirm-btn" onClick={onCancel}>取消</button>
                    <button type="button" className="mix-confirm-btn" data-tone={tone ?? "primary"} onClick={onConfirm}>{confirmText}</button>
                </div>
            </div>
        </div>
    );
}

/**
 * 是否封存：只有「從酒單/大廳拿來的別人的角色卡」需要藏正文。
 * 基底、文風、輸出格式這些是技法，互相看得見對社群更好，一律照常展示。
 */
export function isSealedMaterial(material: { kind: string; imported?: boolean }): boolean {
    return Boolean(material.imported) && material.kind === "character";
}

/**
 * 別人的角色卡：設定正文不攤開，只留作者寫給讀者看的那兩欄
 *（與應用市場、遊戲大廳同規矩）。
 */
export function SealedNote({ hook, canvas, charName }: { hook?: string; canvas?: string; charName?: string }) {
    if (canvas?.trim()) {
        // 詳情頁沒有對局，{{user}} 沒有名字可用，退回預設的「你」
        const filled = applyMixMacros(canvas, charName ?? "", MIX_DEFAULT_USER_NAME, undefined, { escapeHtml: true });
        return <div className="mix-canvas-block"><MixRichText text={filled} /></div>;
    }
    return <DetailField label="一句話介紹" value={hook} />;
}

export function DetailField({ label, value, code }: { label: string; value?: string; code?: boolean }) {
    if (!value?.trim()) return null;
    return (
        <div className="mix-detail-field">
            <div className="mix-detail-label">{label}</div>
            <div className="mix-detail-value" data-code={code ? "true" : undefined}>{value}</div>
        </div>
    );
}

export function MaterialDetail({ material }: { material: MixMaterial }) {
    if (material.kind === "character") {
        const card = material as MixCharacterCard;
        return (
            <>
                <DetailField label="一句話介紹" value={card.hook} />
                {isMixCardFreeform(card) ? (
                    // 一框式：兩段正文各一塊，作者自己排的 ## 小節原樣展示
                    <>
                        <DetailField label="角色資料" value={card.profileText} />
                        <DetailField label="世界與劇情" value={card.worldText} />
                    </>
                ) : (
                    <>
                        <DetailField label="基礎資訊" value={card.baseInfo} />
                        <DetailField label="性格" value={card.personality} />
                        <DetailField label="外貌" value={card.appearance} />
                        <DetailField label="背景" value={card.background} />
                        <DetailField label="世界觀" value={card.worldview} />
                        <DetailField label="初始認知" value={card.cognition} />
                        <DetailField label="關係與身份" value={card.relations} />
                        <DetailField label="目前劇情" value={card.plot} />
                        <DetailField label="附加設定" value={card.extra} />
                    </>
                )}
                <DetailField label="開場白" value={card.openings.map((o, i) => `${card.openings.length > 1 ? `〔${i + 1}〕` : ""}${o}`).join("\n\n")} />
            </>
        );
    }
    if (material.kind === "persona") {
        return (
            <>
                <DetailField label="一句話介紹" value={material.hook} />
                <DetailField label="你的名字" value={material.userName} />
                <DetailField label="使用者人設" value={material.content} />
            </>
        );
    }
    if (material.kind === "ticket") {
        return (
            <>
                <DetailField label="一句話介紹" value={material.hook} />
                {/* 詳情頁先看效果再看欄位：用作者留的示例資料就地渲染一遍 */}
                <MixPreviewInline
                    label="預覽小票"
                    guide={false}
                    target={{ kind: "ticket", html: material.renderHtml, raw: material.previewRaw ?? "" }}
                    disabled={!material.renderHtml?.trim()}
                />
                <DetailField label="輸出契約" value={material.contract} />
                <DetailField label="渲染程式碼" value={material.renderHtml} code />
            </>
        );
    }
    if (material.kind === "garnish") {
        return (
            <>
                <DetailField label="一句話介紹" value={material.hook} />
                <MixPreviewInline
                    label="試穿看看"
                    guide={false}
                    target={{ kind: "garnish", css: material.css }}
                    disabled={!material.css?.trim()}
                />
                <DetailField label="外觀 CSS" value={material.css} code />
            </>
        );
    }
    if (material.kind === "encore") {
        const encoreHtml = mixEncoreRenderHtml(material);
        return (
            <>
                <DetailField label="一句話介紹" value={material.hook} />
                <MixPreviewInline
                    label="跑一下"
                    guide={false}
                    target={{ kind: "encore", html: encoreHtml, raw: material.previewRaw }}
                    disabled={!encoreHtml.trim()}
                />
                <DetailField label="輸出契約" value={material.contract} />
                <DetailField label="渲染程式碼" value={encoreHtml} code />
            </>
        );
    }
    if (material.kind === "filter") {
        return (
            <>
                <DetailField label="一句話介紹" value={material.hook} />
                <MixPreviewInline
                    label="試跑規則"
                    guide={false}
                    target={{ kind: "filter", rules: material.rules ?? [] }}
                    disabled={!material.rules?.length}
                />
                <DetailField
                    label={`清洗規則 · ${material.rules?.length ?? 0} 條`}
                    value={(material.rules ?? [])
                        .map((r, i) => `${i + 1}.（${r.mode === "display" ? "僅顯示" : "進上下文"}）/${r.find}/ → ${r.replace || "（刪除）"}`)
                        .join("\n")}
                    code
                />
            </>
        );
    }
    if (material.kind === "mechanism") {
        const layout = mixPanelLayoutOf(material);
        return (
            <>
                <DetailField label="一句話介紹" value={material.hook} />
                {/* 試擺跑在與編輯器同一塊假對局舞臺上：介面能拖能點，鉤子能當場跑一遍 */}
                <MixPreviewInline
                    label="試擺一下"
                    guide={false}
                    target={{
                        kind: "mechanism",
                        name: material.name,
                        html: material.panelHtml ?? "",
                        layout: layout ?? MIX_PANEL_DEFAULT_LAYOUT,
                        script: material.script ?? "",
                        connectors: material.connectors,
                        dialogueButton: material.dialogueButton,
                        trusted: material.trusted,
                    }}
                    disabled={!material.panelHtml?.trim() && !material.script?.trim()}
                />
                {material.trusted ? (
                    <DetailField label="執行方式" value="信任模式：程式碼直接在對局頁面裡執行（不進沙盒），能畫進正文、能聯網、也能碰到本機資料。只在信任作者時裝。" />
                ) : null}
                {material.dialogueButton?.icon ? (
                    <DetailField label="對白按鈕" value={`${material.dialogueButton.icon}${material.dialogueButton.title ? `　${material.dialogueButton.title}` : ""}（每句對白後面一顆，點選遞進介面）`} />
                ) : null}
                {material.connectors?.length ? (
                    <DetailField
                        label="需要的聯結器"
                        value={material.connectors.map((name) => `${name}${findMixConnector(name) ? "（本機已配）" : "（本機未配，到酒櫃的「聯結器」裡建立）"}`).join("\n")}
                    />
                ) : null}
                <DetailField label="鉤子邏輯" value={material.script} code />
                {layout ? <DetailField label="介面擺放" value={mixPanelLayoutSummary(layout)} /> : null}
                <DetailField label="介面程式碼" value={material.panelHtml} code />
            </>
        );
    }
    return (
        <>
            <DetailField label="一句話介紹" value={material.hook} />
            <DetailField label={`${MIX_KIND_LABELS[material.kind]}內容`} value={material.content} />
        </>
    );
}
