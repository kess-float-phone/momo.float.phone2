"use client";

// 獨家特調 · 正文渲染：按正文語義協議把 AI 原文渲染成帶官方語義類的段落。
// 裝飾材料的 CSS 只需要認這些類名就能上色：
//   .mix-prose 正文容器 / .mix-para 普通段 / .mix-scene 場景過場行
//   .mix-dialogue 對白 / .mix-thought 心聲 / .mix-accent 強調 / .mix-narration 敘述
//   .mix-say-btn 對白後面的機括按鈕（材料聲明瞭 dialogueButton 才有）
//   .mix-html-block 正文裡的 HTML 片段（沙盒框） / .mix-code 程式碼塊

import { useMemo, type ReactNode } from "react";
import { Bookmark, Heart, Languages, Play, Quote, Sparkles, Star, StickyNote, Volume2 } from "lucide-react";
import { parseMixProse, type MixProseParagraph } from "@/lib/mixology/prose";
import { MixRichText } from "./rich-text";

/**
 * 對白按鈕的內建向量圖示：材料的 icon 寫這些名字就畫成與特調同色系的線性圖示，
 * 不寫名字則當 emoji / 單字原樣顯示。
 */
const DIALOGUE_ICONS: Record<string, (size: number) => ReactNode> = {
    speaker: (size) => <Volume2 size={size} strokeWidth={2} />,
    play: (size) => <Play size={size} strokeWidth={2} />,
    translate: (size) => <Languages size={size} strokeWidth={2} />,
    note: (size) => <StickyNote size={size} strokeWidth={2} />,
    bookmark: (size) => <Bookmark size={size} strokeWidth={2} />,
    star: (size) => <Star size={size} strokeWidth={2} />,
    heart: (size) => <Heart size={size} strokeWidth={2} />,
    quote: (size) => <Quote size={size} strokeWidth={2} />,
    spark: (size) => <Sparkles size={size} strokeWidth={2} />,
};

export { MIX_DIALOGUE_ICON_NAMES } from "@/lib/mixology/types";

export function renderMixDialogueIcon(icon: string, size = 12): ReactNode {
    const named = DIALOGUE_ICONS[icon.trim().toLowerCase()];
    return named ? named(size) : icon;
}

/** 一件聲明瞭對白按鈕的機括：宿主替它在每句對白後畫一顆圖示 */
export type MixDialogueAction = { key: string; icon: string; title?: string };

export type MixProseDialogue = {
    actions: MixDialogueAction[];
    /** 各按鈕的狀態，鍵為 `${action.key}|${segmentId}` */
    states?: Record<string, string>;
    /** 這段正文的 id 字首（一般是輪次 id），拼進每句對白的 segmentId 裡，跨輪不重複 */
    idPrefix: string;
    onTap: (actionKey: string, segmentId: string, text: string) => void;
};

function renderParagraph(paragraph: MixProseParagraph, key: number, dialogue?: MixProseDialogue) {
    // HTML 片段：沙盒框就地渲染（與開場畫布、尾調同一個框）；程式碼塊：等寬顯示
    if (paragraph.type === "html") {
        return <div className="mix-html-block" key={key}><MixRichText text={paragraph.html} /></div>;
    }
    if (paragraph.type === "code") {
        return (
            <pre className="mix-code" data-lang={paragraph.lang || undefined} key={key}>
                <code>{paragraph.code}</code>
            </pre>
        );
    }
    if (paragraph.type === "scene") {
        return (
            <p className="mix-scene" key={key}>
                <span aria-hidden="true">— </span>
                {paragraph.text}
                <span aria-hidden="true"> —</span>
            </p>
        );
    }
    return (
        <p className="mix-para" key={key}>
            {paragraph.segments.map((segment, i) => {
                // 對白/心聲裡嵌著 ~強調~：外層類不變，強調以 .mix-accent 子 span 巢狀渲染
                const quoted = segment.type === "dialogue";
                const body = segment.inner ? (
                    <span className={`mix-${segment.type}`} key={i}>
                        {quoted ? "「" : null}
                        {segment.inner.map((run, j) =>
                            run.type === "accent"
                                ? <span className="mix-accent" key={j}>{run.text}</span>
                                : run.text,
                        )}
                        {quoted ? "」" : null}
                    </span>
                ) : (
                    <span className={`mix-${segment.type}`} key={i}>{segment.text}</span>
                );
                if (!quoted || !dialogue?.actions.length) return body;
                // 對白後面跟機括的按鈕：文字去掉「」遞給機括
                const segmentId = `${dialogue.idPrefix}${key}-${i}`;
                // 照畫面上看到的字遞出去，強調用的波浪號不要念出來
                const shown = segment.inner ? segment.inner.map((run) => run.text).join("") : segment.text;
                const said = shown.replace(/^「/, "").replace(/」$/, "");
                return (
                    <span key={i}>
                        {body}
                        {dialogue.actions.map((action) => (
                            <button
                                type="button"
                                className="mix-say-btn"
                                key={action.key}
                                title={action.title}
                                aria-label={action.title || "對白按鈕"}
                                data-state={dialogue.states?.[`${action.key}|${segmentId}`] || undefined}
                                onClick={() => dialogue.onTap(action.key, segmentId, said)}
                            >
                                {renderMixDialogueIcon(action.icon)}
                            </button>
                        ))}
                    </span>
                );
            })}
        </p>
    );
}

export function MixProseView({ text, dialogue, streaming }: { text: string; dialogue?: MixProseDialogue; streaming?: boolean }) {
    const paragraphs = useMemo(() => parseMixProse(text, { streaming }), [text, streaming]);
    return (
        <div className="mix-prose">
            {paragraphs.map((paragraph, i) => renderParagraph(paragraph, i, dialogue))}
        </div>
    );
}
