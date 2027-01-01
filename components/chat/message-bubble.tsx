"use client";

import { Fragment, useState, useEffect, useCallback, useRef, useMemo, memo } from "react";
import { findCustomStickerByName, resolveCustomStickerUrl } from "@/lib/custom-sticker-storage";
import { isMediaStoreRef, loadMediaObjectUrl } from "@/lib/media-cache-storage";
import { isSentVideo } from "@/lib/video-clip";
import { getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import { senderNameNow } from "@/lib/group-sender-name";
import { claimRedPacket, declineRedPacket, settlePaymentRequest, settleTransfer } from "@/lib/chat-money";
import { ChatMessage, createOrGetSession, loadChatAppSettings, resolveMeetingInviteCardConfig } from "@/lib/chat-storage";
import { resolveContactCard } from "@/lib/contact-card";
import { loadCharacters } from "@/lib/character-storage";
import { CHAT_OPEN_SESSION_EVENT, dispatchOpenAddContact } from "@/lib/chat-notification-events";
import { ContactCardGenerateFlow } from "@/components/chat/contact-card-generate-flow";
import { MediaPreviewOverlay } from "@/components/chat/media-preview-overlay";
import { findStickerByName } from "@/lib/sticker-data";
import { StickerImage } from "./sticker-image";
import { splitBilingualText } from "@/lib/bilingual-text";
import { stripVoiceTone, voiceDelivery } from "@/lib/voice-tone";
import { isInvisibleOrWhitespaceOnly } from "@/lib/rich-message-parser";
import ReactMarkdown from "react-markdown";
import { plainBubbleLines } from "@/lib/plain-bubble-text";
import { isQuotedReference } from "@/lib/quoted-speech";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
// CommonMark 的 flanking 規則會讓 **「加粗」** 這類緊貼全形標點的寫法解析失敗
// （** 後跟標點時要求前面是空格/標點，中文裡前面通常是漢字），中文訊息大量中招。
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkBreaks from "remark-breaks";
import { createPortal } from "react-dom";
import { ArrowLeftRight, Gift, Blocks, CheckCircle2, ChevronRight, Clock, Maximize2, ReceiptText, XCircle } from "lucide-react";
import { isChatImageRegenerating, retryChatGeneratedImage } from "@/lib/generated-image-retry";
import { hasCharacterReferenceImage } from "@/lib/image-generation-service";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { RoomSheetPortal } from "./room-sheet";
import { VideoTile } from "./video-tile";
import { ScanPayCard } from "@/components/chat/scan-pay-card";
import { findChatSessionById } from "@/lib/chat-storage";
import { resolveSessionCurrency } from "@/lib/currency";
import { formatShoppingPaymentAmountForHistory, formatShoppingPaymentRequestHistory } from "@/lib/shopping-payment-request";
import { toCustomAppIconId } from "@/lib/custom-app-types";
import { ChatPluginSlot } from "@/components/chat/chat-plugin-slot";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { FloatInviteCard } from "@/components/chat/float-invite-card";
import { inviteBubbleText } from "@/lib/float-invites";
import { CHAT_PLUGIN_SLOTS_CHANGED_EVENT, getChatPluginRuntime } from "@/lib/chat-plugin-runtime";

interface MessageBubbleProps {
    msg: ChatMessage;
    onUpdate?: (updated: ChatMessage) => void;
    charName?: string;
    /** 群裡說這句的人現在的名字（訊息裡存的是當時的） */
    senderName?: string;
    userName?: string;
    onSystemMessage?: (text: string) => void;
    groupSize?: number;
    onShowDetail?: (msg: ChatMessage) => void;
    characterId?: string;
    onMusicPlay?: (title: string, artist?: string) => void;
    onActionSelect?: (text: string) => void;
    onMeetingInviteAction?: (msg: ChatMessage, action: "accept" | "decline") => void;
    displayContent?: string;
    defaultTranslationExpanded?: boolean;
}

/** 聊天外掛自定義訊息氣泡：把裸 DOM 容器交給註冊了該 kind 的外掛渲染 */
function PluginKindBubble({ msg, kind }: { msg: ChatMessage; kind: string }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [slotVersion, setSlotVersion] = useState(0);

    useEffect(() => {
        const bump = () => setSlotVersion(v => v + 1);
        window.addEventListener(CHAT_PLUGIN_SLOTS_CHANGED_EVENT, bump);
        return () => window.removeEventListener(CHAT_PLUGIN_SLOTS_CHANGED_EVENT, bump);
    }, []);

    const registration = getChatPluginRuntime().getMessageKindRenderer(kind);

    useEffect(() => {
        const el = containerRef.current;
        if (!el || !registration) return;
        let cleanup: (() => void) | void;
        try {
            cleanup = registration.renderer(el, msg);
        } catch { /* 渲染失敗按佔位處理 */ }
        return () => {
            try { if (typeof cleanup === "function") cleanup(); } catch { /* ignore */ }
            el.replaceChildren();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [registration, slotVersion, msg.id, msg.content, msg.mediaData]);

    if (!registration) {
        return (
            <div className="bubble bubble-text opacity-60">
                <span className="ts-12">[外掛訊息：{kind}]（對應外掛未啟用）</span>
            </div>
        );
    }
    return <div ref={containerRef} data-chat-plugin-kind={kind} />;
}

/**
 * Renders a message bubble based on its mediaType.
 * Falls back to ReactMarkdown for plain text messages.
 */
export const MessageBubble = memo(function MessageBubble({ msg, onUpdate, charName, senderName, userName, onSystemMessage, groupSize, onShowDetail, characterId, onMusicPlay, onActionSelect, onMeetingInviteAction, displayContent, defaultTranslationExpanded = false }: MessageBubbleProps) {
    switch (msg.mediaType) {
        case "red_packet":
            return <RedPacketBubble msg={msg} charName={charName} userName={userName} groupSize={groupSize} onShowDetail={onShowDetail} />;
        case "transfer":
            return <TransferBubble msg={msg} charName={charName} userName={userName} onShowDetail={onShowDetail} />;
        case "gift":
            return <GiftBubble msg={msg} />;
        case "contact_card":
            return <ContactCardBubble msg={msg} characterId={characterId} />;
        case "payment_request":
            return <PaymentRequestBubble msg={msg} charName={charName} senderName={senderName} userName={userName} onShowDetail={onShowDetail} />;
        case "app_card":
            return <AppCardBubble msg={msg} characterId={characterId} characterName={senderName || msg.senderName || charName} />;
        case "image":
            if (isMediaGone(msg)) return <MediaGoneCard msg={msg} />;
            return <ImageBubble msg={msg} onUpdate={onUpdate} characterId={characterId} />;
        case "location":
            return <LocationBubble msg={msg} />;
        case "poke":
            return <PokeBubble msg={msg} charName={charName} userName={userName} />;
        case "sticker":
            return <StickerBubble msg={msg} characterId={characterId} />;
        case "dice":
            return <DiceBubble msg={msg} />;
        case "quote":
            return <QuoteBubble msg={msg} displayContent={displayContent} defaultTranslationExpanded={defaultTranslationExpanded} />;
        case "music_share":
            return <MusicShareBubble msg={msg} onPlay={onMusicPlay} />;
        case "media_file":
            if (msg.mediaData?.videoCover || (msg.mediaData?.fileType === "video" && msg.mediaUrl)) return <VideoBubble msg={msg} />;
            return <MediaFileBubble msg={msg} onUpdate={onUpdate} characterId={characterId} />;
        case "xiaohongshu_note_share":
            return <XiaohongshuShareBubble msg={msg} />;
        case "audio":
            return <VoiceMessageBubble msg={msg} characterId={characterId} onUpdate={onUpdate} defaultTranslationExpanded={defaultTranslationExpanded} />;
        case "meeting_invite":
            return <MeetingInviteBubble msg={msg} charName={charName} onAction={onMeetingInviteAction} />;
        default: {
            // 聊天外掛自定義訊息型別：mediaType = "plugin:<kind>"，由註冊外掛渲染
            if (msg.mediaType?.startsWith("plugin:")) {
                return <PluginKindBubble msg={msg} kind={msg.mediaType.slice("plugin:".length)} />;
            }
            const textBubble = <TextBubble content={inviteBubbleText(displayContent ?? msg.content, msg.mediaData?.floatInviteId)} onActionSelect={onActionSelect} defaultTranslationExpanded={defaultTranslationExpanded} />;
            return (
                <>
                    {textBubble}
                    {msg.mediaData?.floatInviteId && <FloatInviteCard inviteId={msg.mediaData.floatInviteId} />}
                    <ChatPluginSlot name="message.footer" slotProps={{ sessionId: msg.sessionId, message: msg }} className="chat-plugin-message-footer" />
                </>
            );
        }
    }
}, (prev, next) => {
    // Skip function props (onUpdate, onSystemMessage, onShowDetail) — they're inline and always new
    if (prev.msg !== next.msg) {
        if (prev.msg.id !== next.msg.id) return false;
        if (prev.msg.content !== next.msg.content) return false;
        if (prev.msg.mediaType !== next.msg.mediaType) return false;
        if (prev.msg.isRetracted !== next.msg.isRetracted) return false;
        if (prev.msg.isTyping !== next.msg.isTyping) return false;
        if (prev.msg.mediaData?.status !== next.msg.mediaData?.status) return false;
        if (prev.msg.mediaData?.label !== next.msg.mediaData?.label) return false;
        // 引用的原訊息收回、編輯、刪除了：引用框的字跟著換
        if (prev.msg.mediaData?.quotePreview !== next.msg.mediaData?.quotePreview) return false;
        if (prev.msg.mediaData?.claimedBy?.length !== next.msg.mediaData?.claimedBy?.length) return false;
        if (prev.msg.mediaData?.appName !== next.msg.mediaData?.appName) return false;
        if (prev.msg.mediaData?.appCardTitle !== next.msg.mediaData?.appCardTitle) return false;
        if (prev.msg.mediaData?.appCardBody !== next.msg.mediaData?.appCardBody) return false;
        if (prev.msg.mediaData?.appCardLayout !== next.msg.mediaData?.appCardLayout) return false;
        if (prev.msg.mediaData?.imageGenerationPrompt !== next.msg.mediaData?.imageGenerationPrompt) return false;
        if (prev.msg.mediaData?.imageGenerationStatus !== next.msg.mediaData?.imageGenerationStatus) return false;
        if (prev.msg.mediaData?.imageGenerationError !== next.msg.mediaData?.imageGenerationError) return false;
        if (prev.msg.mediaData?.meetingInviteStatus !== next.msg.mediaData?.meetingInviteStatus) return false;
        if (prev.msg.mediaUrl !== next.msg.mediaUrl) return false;
        if (prev.msg.mediaData?.videoCover !== next.msg.mediaData?.videoCover) return false;
    }
    if (prev.charName !== next.charName) return false;
    if (prev.senderName !== next.senderName) return false;
    if (prev.userName !== next.userName) return false;
    if (prev.groupSize !== next.groupSize) return false;
    if (prev.characterId !== next.characterId) return false;
    if (prev.displayContent !== next.displayContent) return false;
    if (prev.defaultTranslationExpanded !== next.defaultTranslationExpanded) return false;
    return true;
});

function MeetingInviteBubble({
    msg,
    charName,
    onAction,
}: {
    msg: ChatMessage;
    charName?: string;
    onAction?: (msg: ChatMessage, action: "accept" | "decline") => void;
}) {
    const status = msg.mediaData?.meetingInviteStatus || "pending";
    const config = resolveMeetingInviteCardConfig(loadChatAppSettings());
    const inviter = msg.mediaData?.meetingInviteCharacterName || charName || "他";
    const title = msg.mediaData?.meetingInviteTitle || `${inviter}想邀請你見面，是否同意？`;
    const description = msg.mediaData?.meetingInviteDescription || "同意後會自動建立新的劇情分線，並從這次見面開始。";
    const acceptResponse = msg.mediaData?.meetingInviteAcceptResponse || "已同意，正在進入見面劇情";
    const declineResponse = msg.mediaData?.meetingInviteDeclineResponse || "已選擇不見面";
    const resolvedLabel = status === "accepted" ? acceptResponse : declineResponse;
    const storedRaw = msg.mediaData?.meetingInviteRaw?.trim();
    const raw = [
        storedRaw || [
            `邀請人=${inviter}`,
            `標題=${title}`,
            `說明=${description}`,
            `同意反應=${acceptResponse}`,
            `拒絕反應=${declineResponse}`,
        ].join("\n"),
        `狀態=${status}`,
    ].join("\n").replace(/^狀態\s*[=：:].*$/gm, "").replace(/\n{2,}/g, "\n").trim() + `\n狀態=${status}`;
    if (config.mode === "custom" && config.renderHtml.trim()) {
        return (
            <section className="meeting-invite-custom-card" style={{ width: 250, maxWidth: "72vw" }}>
                <CustomStatusFrame
                    html={config.renderHtml}
                    raw={raw}
                    kind="meeting"
                    title="邀請見面卡片"
                    onAction={(action) => onAction?.(msg, action)}
                />
            </section>
        );
    }
    return (
        <section className="meeting-invite-card" data-status={status}>
            <style>{`.meeting-invite-card{width:250px;max-width:72vw;padding:16px;border-radius:16px;background:linear-gradient(145deg,#fffaf2,#fff);border:1px solid rgba(160,120,76,.18);box-shadow:0 8px 24px rgba(82,58,34,.10);color:#47382d}.meeting-invite-eyebrow{font-size:11px;letter-spacing:.16em;opacity:.56;margin-bottom:8px}.meeting-invite-title{display:block;font-size:15px;line-height:1.45}.meeting-invite-desc{margin:7px 0 14px;font-size:12px;opacity:.65}.meeting-invite-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.meeting-invite-actions button{border-radius:10px;padding:9px 8px}.meeting-invite-decline{border:1px solid rgba(71,56,45,.16);background:rgba(255,255,255,.72);color:inherit}.meeting-invite-accept{border:0;background:#4b4038;color:#fff}.meeting-invite-result{padding-top:3px;font-size:12px;opacity:.72}`}</style>
            <div className="meeting-invite-eyebrow">OFFLINE INVITATION</div>
            <strong className="meeting-invite-title">{title}</strong>
            <p className="meeting-invite-desc">{description}</p>
            {status === "pending" ? (
                <div className="meeting-invite-actions">
                    <button type="button" className="meeting-invite-decline" onClick={() => onAction?.(msg, "decline")}>不同意（不要見面）</button>
                    <button type="button" className="meeting-invite-accept" onClick={() => onAction?.(msg, "accept")}>同意</button>
                </div>
            ) : (
                <div className="meeting-invite-result">{resolvedLabel}</div>
            )}
        </section>
    );
}

// ── Text Bubble (default) ─────────────────────────────

function extractStyles(text: string): { styles: string; body: string } {
    const styleBlocks: string[] = [];
    const body = text.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_, css) => {
        styleBlocks.push(css);
        return "";
    });
    return { styles: styleBlocks.join("\n"), body };
}

/** Split text into markdown segments and ```html blocks */
function splitChatContent(text: string): { type: "md" | "html"; content: string }[] {
    const segments: { type: "md" | "html"; content: string }[] = [];
    const rx = /```html\s*\n([\s\S]*?)```/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rx.exec(text)) !== null) {
        const before = text.slice(lastIndex, match.index).trim();
        if (before) segments.push({ type: "md", content: before });
        const html = match[1].trim();
        if (html) segments.push({ type: "html", content: html });
        lastIndex = match.index + match[0].length;
    }
    const remaining = text.slice(lastIndex).trim();
    if (remaining) segments.push({ type: "md", content: remaining });
    return segments;
}

export function normalizeTextBubbleContent(content: string): string {
    const cleaned = content
        .replace(/\[音樂(?:分享)?(?:[：:][^\]]*)?\]/g, "")
        .replace(/\[[^\]]+拍了拍[^\]]+\]/g, "")
        .replace(/\[[^\]]*?(?:獲取指令|獲取工具)[:：][^\]]*\]/g, "")
        .replace(/\[[^\]]*?(?:執行動作|工具呼叫)[:：][^\]]*?[（(][\s\S]*?[)）]\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    // 只剩零寬字元/BOM 等不可見內容時按空處理，否則會渲染出一個空氣泡
    //（也讓歷史髒資料在顯示層直接被隱藏）
    return isInvisibleOrWhitespaceOnly(cleaned) ? "" : cleaned;
}

export function isStandaloneHtmlPreviewContent(content: string): boolean {
    const cleaned = normalizeTextBubbleContent(content);
    if (!cleaned) return false;

    const strippedCodeBlocks = cleaned.replace(/```[\s\S]*?```/g, "").replace(/`[^`]+`/g, "");
    if (/^\s*</.test(strippedCodeBlocks)
        && /<script\b[\s\S]*?<\/script>/i.test(strippedCodeBlocks)
        && /<style\b[\s\S]*?<\/style>/i.test(strippedCodeBlocks)) {
        return true;
    }

    const segments = splitChatContent(cleaned);
    return segments.length === 1 && segments[0].type === "html";
}

/** Full-screen iframe modal for interactive HTML content */
function HtmlFullscreenModal({ html, onClose, onActionSelect }: { html: string; onClose: () => void; onActionSelect?: (text: string) => void }) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

    useEffect(() => {
        setPortalTarget(document.querySelector<HTMLElement>(".phone-shell"));
    }, []);

    const srcDoc = useMemo(() => {
        // Inject: action communication only — let AI's HTML render as-is
        const inject = `<script>(function(){
            document.addEventListener("click",function(e){
                var t=e.target.closest("[data-action]");
                if(t){e.preventDefault();window.parent.postMessage({type:"_chat_action",text:t.getAttribute("data-action")},"*");return}
                var target=e.target;
                var interactive=target.closest("a,button,input,textarea,select,summary,label,[role='button']");
                var rect=target.getBoundingClientRect&&target.getBoundingClientRect();
                var backdrop=rect&&rect.width>=window.innerWidth*0.9&&rect.height>=window.innerHeight*0.9;
                if(!interactive&&(target===document.body||target===document.documentElement||backdrop)){
                    window.parent.postMessage({type:"_chat_close"},"*");
                }
            },true);
        })();<\/script>`;
        let h = html;
        if (h.includes("</body>")) h = h.replace("</body>", inject + "</body>");
        else h = h + inject;
        return h;
    }, [html]);

    useEffect(() => {
        const handler = (e: MessageEvent) => {
            if (!e.data || typeof e.data !== "object") return;
            if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
            if (e.data.type === "_chat_action" && typeof e.data.text === "string") {
                onActionSelect?.(e.data.text);
            }
            if (e.data.type === "_chat_close") {
                onClose();
            }
        };
        window.addEventListener("message", handler);
        return () => window.removeEventListener("message", handler);
    }, [onActionSelect, onClose]);

    if (!portalTarget) return null;

    return createPortal(
        <div className="chat-html-overlay" onClick={onClose}>
            <iframe
                ref={iframeRef}
                srcDoc={srcDoc}
                onClick={(e) => e.stopPropagation()}
            />
        </div>,
        portalTarget
    );
}

function buildChatHtmlDocument(html: string, inline = false): string {
    const action = `document.addEventListener("click",function(e){
                var t=e.target.closest("[data-action]");
                if(t){e.preventDefault();window.parent.postMessage({type:"_chat_action",text:t.getAttribute("data-action")},"*")}
            },true);`;
    // 只量 body，絕不摻 documentElement.scrollHeight：後者至少等於 iframe 視口高，
    // 而視口高就是父層剛設下去的 iframe 高度——量到的是自己，於是高度只漲不縮，
    // 內容收起後卡片底下會留一大片空白。body 的高度是內容撐出來的，可漲可縮。
    const resize = inline ? `
            var n=0;
            var send=function(){
                if(n>=12)return;
                n++;
                var b=document.body;
                if(!b)return;
                var h=Math.max(Math.ceil(b.getBoundingClientRect().height),b.scrollHeight||0,80);
                window.parent.postMessage({type:"_chat_inline_html_resize",h:h,w:Math.max(b.scrollWidth||0,document.documentElement.scrollWidth||0)},"*");
            };
            window.addEventListener("load",send);
            if(window.ResizeObserver&&document.body){new ResizeObserver(function(){n=0;send();}).observe(document.body);}
            document.addEventListener("toggle",function(){n=0;setTimeout(send,50);},true);
            setTimeout(send,300);
            setTimeout(send,1200);
            setTimeout(send,2500);` : "";
    const inject = `<script>(function(){${action}${resize}})();<\/script>`;
    if (html.includes("</body>")) return html.replace("</body>", inject + "</body>");
    return html + inject;
}

type ChatHtmlFrameVariant = "default" | "offline";

function ChatHtmlInlineFrame({
    html,
    onActionSelect,
    variant = "default",
}: {
    html: string;
    onActionSelect?: (text: string) => void;
    variant?: ChatHtmlFrameVariant;
}) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(240);
    // 自己寫死寬度、比泡泡寬的卡片：照原寬排好再等比縮進來（只量一次，免得寬度互相追著跑）
    const [fit, setFit] = useState<{ width: number; scale: number } | null>(null);
    const fitChecked = useRef(false);
    const [expanded, setExpanded] = useState(false);
    const allowFullscreen = variant !== "offline";
    const srcDoc = useMemo(() => buildChatHtmlDocument(html, true), [html]);

    useEffect(() => {
        setHeight(240);
        setFit(null);
        fitChecked.current = false;
    }, [srcDoc]);

    useEffect(() => {
        const handler = (e: MessageEvent) => {
            if (!e.data || typeof e.data !== "object") return;
            if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
            if (e.data.type === "_chat_inline_html_resize" && typeof e.data.h === "number") {
                setHeight(Math.max(80, Math.ceil(e.data.h)));
                const frame = iframeRef.current;
                if (frame?.closest(".chat-bubble-html-preview") && frame.clientWidth && !fitChecked.current) {
                    fitChecked.current = true;
                    const width = Math.min(Number(e.data.w) || 0, 960);
                    if (width > frame.clientWidth + 4) setFit({ width, scale: frame.clientWidth / width });
                }
            }
            if (e.data.type === "_chat_action" && typeof e.data.text === "string") {
                onActionSelect?.(e.data.text);
            }
        };
        window.addEventListener("message", handler);
        return () => window.removeEventListener("message", handler);
    }, [onActionSelect]);

    return (
        <div className="chat-html-inline" data-chat-html-inline="" data-variant={variant}
            style={fit ? { height: `min(${Math.round(height * fit.scale)}px, 36vh, 340px)` } : undefined}>
            <iframe
                ref={iframeRef}
                className="chat-html-inline-frame"
                srcDoc={srcDoc}
                title="AI 生成互動內容"
                style={fit
                    ? { height, width: fit.width, maxWidth: "none", maxHeight: `calc(min(36vh, 340px) / ${fit.scale})`, transform: `scale(${fit.scale})`, transformOrigin: "0 0" }
                    : { height }}
            />
            {allowFullscreen ? (
                <button
                    type="button"
                    className="chat-html-inline-expand"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        e.stopPropagation();
                        setExpanded(true);
                    }}
                    aria-label="全螢幕檢視"
                    title="全螢幕檢視"
                >
                    <Maximize2 size={14} aria-hidden="true" />
                </button>
            ) : null}
            {allowFullscreen && expanded && (
                <HtmlFullscreenModal
                    html={html}
                    onClose={() => setExpanded(false)}
                    onActionSelect={onActionSelect}
                />
            )}
        </div>
    );
}

/** Inline renderer for ```html blocks, with a fullscreen escape hatch. */
function HtmlPreviewCard({
    html,
    onActionSelect,
    htmlFrameVariant,
}: {
    html: string;
    onActionSelect?: (text: string) => void;
    htmlFrameVariant?: ChatHtmlFrameVariant;
}) {
    return <ChatHtmlInlineFrame html={html} onActionSelect={onActionSelect} variant={htmlFrameVariant} />;
}

function mapMarkdownOutsideCode(text: string, mapper: (segment: string) => string): string {
    const parts = text.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
    return parts.map(part => part.startsWith("`") ? part : mapper(part)).join("");
}

/**
 * 瀏覽器無法直接開啟的支付類 scheme（微信 Native 掃碼付、支付寶等）。
 * 命中後在氣泡裡渲染 ScanPayCard（二維碼 + 在錢包中開啟 + 複製），並從正文裡剝掉這串。
 */
const PAY_SCHEME_RE = /(?:weixin|wechat|alipays|alipay):\/\/[^\s<>"'`)\]，。！？、；]+/gi;

function extractPaySchemeUrls(text: string): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of text.matchAll(PAY_SCHEME_RE)) {
        if (!seen.has(m[0])) { seen.add(m[0]); out.push(m[0]); }
    }
    return out;
}

function stripPaySchemeUrls(text: string): string {
    // 連同包裹的反引號（行內程式碼）一起剝掉，避免殘留 ``
    return text
        .replace(/`*\s*(?:weixin|wechat|alipays|alipay):\/\/[^\s<>"'`)\]，。！？、；]+\s*`*/gi, "")
        .replace(/[ \t]{2,}/g, " ");
}

/**
 * 臺詞包裹：渲染前把引號內的對話包進 <q> 標籤，
 * 讓自定義 CSS 可以用 `q { ... }` 單獨給臺詞上樣式。
 * - 只處理程式碼塊/行內程式碼之外的文本
 * - 跳過 HTML 標籤內部，避免命中屬性裡的引號
 * - 支援中文彎引號 “…”、直角引號 「…」、英文直引號 "…"（同一行內成對才包）
 * - 預設無視覺變化（chat.css 已關掉 q 的瀏覽器預設引號），僅當用戶 CSS 寫了 q {} 才生效
 */
function wrapQuotedDialogue(text: string): string {
    // 敘述裡引用的詞不包
    const wrap = (quote: string, _inner: string, offset: number, source: string) =>
        isQuotedReference(source, offset, offset + quote.length) ? quote : `<q>${quote}</q>`;
    return mapMarkdownOutsideCode(text, segment =>
        segment.split(/(<[^>]*>)/g).map(part => {
            if (part.startsWith("<")) return part;
            return part
                .replace(/“([^”\n]+)”/g, wrap)
                .replace(/「([^」\n]+)」/g, wrap)
                .replace(/"([^"\n]+)"/g, wrap);
        }).join(""),
    );
}

/** 行首的 >_<、>< 是表情，不是引言：不處理的話會少一個 > */
function keepFaceArrows(text: string): string {
    return text.replace(/^>(?=[^\s>]{0,3}<(?![a-z/]))/gim, "\\>");
}

function linkifyBareUrls(text: string): string {
    return mapMarkdownOutsideCode(text, segment => {
        const normalized = segment.replace(
            /https?:\/\/[^\s<>"'`]+(?:\s*[?&]\s*[^\s<>"'`]+)*/g,
            match => match.replace(/\s+/g, ""),
        );
        return normalized.replace(/https?:\/\/[^\s<>"'`()[\]]+/g, (url, offset, source) => {
            const prev = source[offset - 1];
            if (prev === "[" || prev === "(" || prev === "<" || prev === "=" || prev === "\"" || prev === "'") return url;

            const trailing = url.match(/[),.;!?，。！？、]+$/)?.[0] || "";
            const href = trailing ? url.slice(0, -trailing.length) : url;
            return `[${href}](${href})${trailing}`;
        });
    });
}

const MARKDOWN_COMPONENTS = {
    p: ({ node, className, ...props }: any) => (
        <div
            className={["chat-markdown-paragraph", className].filter(Boolean).join(" ")}
            {...props}
        />
    ),
    li: ({ node, ...props }: any) => <li {...props} />,
    blockquote: ({ node, ...props }: any) => <blockquote {...props} />,
    table: ({ node, ...props }: any) => (
        <div className="chat-markdown-table-wrap">
            <table {...props} />
        </div>
    ),
    a: ({ node, ...props }: any) => <a className="chat-markdown-link" target="_blank" rel="noreferrer" {...props} />,
    user: ({ node, ...props }: any) => <span className="rm-user" {...props} />,
    prologue: ({ node, ...props }: any) => <div className="rm-prologue" {...props} />,
    profile: ({ node, ...props }: any) => <div className="rm-profile" {...props} />,
    branches: ({ node, ...props }: any) => <div className="rm-branches" {...props} />,
    content: ({ node, ...props }: any) => <div className="rm-content" {...props} />
} as any;

function MarkdownTextContent({
    content,
    onActionSelect,
    htmlFrameVariant,
}: {
    content: string;
    onActionSelect?: (text: string) => void;
    htmlFrameVariant?: ChatHtmlFrameVariant;
}) {
    const containerRef = useRef<HTMLDivElement>(null);

    // Action delegate for data-action clicks in inline HTML
    useEffect(() => {
        if (!onActionSelect) return;
        const el = containerRef.current;
        if (!el) return;
        const handler = (e: MouseEvent) => {
            const target = (e.target as HTMLElement).closest("[data-action]");
            if (target) {
                e.preventDefault();
                e.stopPropagation();
                const action = target.getAttribute("data-action");
                if (action) onActionSelect(action);
            }
        };
        el.addEventListener("click", handler, true);
        return () => el.removeEventListener("click", handler, true);
    }, [onActionSelect]);

    // Strip [音樂:xxx] and tool tags, collapse newlines
    const cleaned = normalizeTextBubbleContent(content);
    if (!cleaned) return null;

    // 支付類 scheme（微信掃碼付 / 支付寶等）→ 渲染成支付卡片，從正文剝離原始串
    const payUrls = extractPaySchemeUrls(cleaned);

    // Auto-detect rich HTML (with <script> + <style>) that wasn't wrapped in ```html
    const strippedCodeBlocks = cleaned.replace(/```[\s\S]*?```/g, "").replace(/`[^`]+`/g, "");
    if (/^\s*</.test(strippedCodeBlocks)
        && /<script\b[\s\S]*?<\/script>/i.test(strippedCodeBlocks)
        && /<style\b[\s\S]*?<\/style>/i.test(strippedCodeBlocks)) {
        return <HtmlPreviewCard html={cleaned} onActionSelect={onActionSelect} htmlFrameVariant={htmlFrameVariant} />;
    }

    // FIRST: split out ```html blocks (before extractStyles, so HTML block styles aren't leaked)
    const segments = splitChatContent(cleaned);
    const hasHtmlBlocks = segments.some(s => s.type === "html");

    if (!hasHtmlBlocks) {
        // Simple path: pure markdown — extract styles only from non-html content
        const { styles, body } = extractStyles(cleaned);
        const mdCleaned = wrapQuotedDialogue(linkifyBareUrls(keepFaceArrows(stripPaySchemeUrls(body.trim()))));
        if (!mdCleaned && !styles && payUrls.length === 0) return null;
        const plainLines = plainBubbleLines(mdCleaned);
        return (
            <div className="chat-markdown hide-scrollbar break-words" ref={containerRef}>
                {styles && <style dangerouslySetInnerHTML={{ __html: styles }} />}
                {mdCleaned && (plainLines ? (
                    <div className="chat-markdown-paragraph">
                        {plainLines.map((line, i) => <Fragment key={i}>{i > 0 && <><br />{"\n"}</>}{line}</Fragment>)}
                    </div>
                ) : (
                    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks, remarkCjkFriendly]} rehypePlugins={[rehypeRaw]} components={MARKDOWN_COMPONENTS}>
                        {mdCleaned}
                    </ReactMarkdown>
                ))}
                {payUrls.map((u, i) => <ScanPayCard key={`pay-${i}`} url={u} />)}
            </div>
        );
    }

    // Mixed path: markdown + html blocks
    return (
        <div className="chat-markdown hide-scrollbar break-words" ref={containerRef}>
            {segments.map((seg, i) => {
                if (seg.type === "html") {
                    return <HtmlPreviewCard key={`html-${i}`} html={seg.content} onActionSelect={onActionSelect} htmlFrameVariant={htmlFrameVariant} />;
                }
                // Extract styles only from markdown segments (not from html blocks)
                const { styles, body } = extractStyles(seg.content);
                const mdContent = wrapQuotedDialogue(linkifyBareUrls(keepFaceArrows(stripPaySchemeUrls(body.trim()))));
                return (
                    <div key={`md-${i}`}>
                        {styles && <style dangerouslySetInnerHTML={{ __html: styles }} />}
                        {mdContent && (
                            <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks, remarkCjkFriendly]} rehypePlugins={[rehypeRaw]} components={MARKDOWN_COMPONENTS}>
                                {mdContent}
                            </ReactMarkdown>
                        )}
                    </div>
                );
            })}
            {payUrls.map((u, i) => <ScanPayCard key={`pay-${i}`} url={u} />)}
        </div>
    );
}

function PlainTextContent({ content, className }: { content: string; className?: string }) {
    return (
        <div
            className={className ?? ""}
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", wordBreak: "break-word", maxWidth: "100%" }}
        >
            {content}
        </div>
    );
}

export const BilingualTextBlock = memo(function BilingualTextBlock({
    text,
    onActionSelect,
    mode = "markdown",
    className,
    defaultExpanded = false,
    htmlFrameVariant,
}: {
    text: string;
    onActionSelect?: (text: string) => void;
    mode?: "markdown" | "plain";
    className?: string;
    defaultExpanded?: boolean;
    htmlFrameVariant?: ChatHtmlFrameVariant;
}) {
    const bilingual = splitBilingualText(text);
    const [expanded, setExpanded] = useState(defaultExpanded);
    useEffect(() => {
        setExpanded(defaultExpanded);
    }, [text, defaultExpanded]);
    const renderContent = (content: string, extraClass?: string) => {
        if (mode === "plain") return <PlainTextContent content={content} className={extraClass} />;
        return (
            <div className={extraClass}>
                <MarkdownTextContent content={content} onActionSelect={onActionSelect} htmlFrameVariant={htmlFrameVariant} />
            </div>
        );
    };

    if (!bilingual) {
        return renderContent(text, className);
    }

    return (
        <div className={`chat-bilingual-block ${className ?? ""}`.trim()}>
            <div className="chat-bilingual-section">
                {renderContent(bilingual.original, "chat-bilingual-content")}
            </div>
            <button
                type="button"
                className="chat-bilingual-toggle"
                onClick={(e) => {
                    e.stopPropagation();
                    setExpanded(v => !v);
                }}
                aria-expanded={expanded}
            >
                {expanded ? "收起中文" : "中文"}
            </button>
            {expanded && (
                <>
                    <div className="chat-bilingual-divider" />
                    <div className="chat-bilingual-section chat-bilingual-section-translation">
                        {renderContent(bilingual.translated, "chat-bilingual-content")}
                    </div>
                </>
            )}
        </div>
    );
});

function TextBubble({ content, onActionSelect, defaultTranslationExpanded = false }: { content: string; onActionSelect?: (text: string) => void; defaultTranslationExpanded?: boolean }) {
    return <BilingualTextBlock text={content} onActionSelect={onActionSelect} mode="markdown" defaultExpanded={defaultTranslationExpanded} />;
}

// ── Red Packet ─────────────────────────────

/** 紅包、轉帳、代付的幣別符號：私聊照對方角色所在地，群聊照使用者；沒設是 $。只換符號，不換算。 */
function useMoneySymbol(sessionId: string): string {
    return useMemo(() => resolveSessionCurrency(findChatSessionById(sessionId)).symbol, [sessionId]);
}

// Interactive room cards open the existing detail sheet. Non-interactive
// embeds (such as the reading companion) keep their original markup.
function TransactionCard({ kind, icon, title, status, tone, progress, children, onOpen }: {
    kind: "red-packet" | "transfer" | "payment-request";
    icon: React.ReactNode;
    title: string;
    status: string;
    tone: "pending" | "complete" | "declined";
    progress?: { claimed: number; total: number };
    children: React.ReactNode;
    onOpen: () => void;
}) {
    const StatusIcon = tone === "complete" ? CheckCircle2 : tone === "declined" ? XCircle : Clock;
    const pendingPacket = kind === "red-packet" && tone === "pending";
    const bgClass = tone === "declined" ? "bg-declined-gradient" : tone === "complete"
        ? "bg-opened-gradient" : pendingPacket ? "bg-redpacket-gradient" : "bg-transfer-gradient";
    return (
        <button
            type="button"
            className={`chat-transaction chat-${kind}-card${pendingPacket ? " red-packet-pulse" : ""}`}
            data-tone={tone}
            onClick={onOpen}
        >
            <span className="chat-transaction-head">
                <span className="chat-transaction-icon" aria-hidden="true">{icon}</span>
                {title}
                <ChevronRight size={16} aria-hidden="true" />
            </span>
            <span className={`chat-${kind}-body chat-transaction-body ${bgClass}`}>{children}</span>
            <span className="ui-media-footer" data-status={tone === "declined" ? "declined" : undefined}>
                <span className="chat-transaction-status"><StatusIcon size={14} aria-hidden="true" />{status}</span>
                {progress && <span>· {progress.claimed}/{progress.total}已領取</span>}
            </span>
            {progress && (
                <progress aria-label="紅包領取進度" max={progress.total} value={progress.claimed} />
            )}
        </button>
    );
}

function RedPacketBubble({ msg, charName, userName, groupSize, onShowDetail }: {
    msg: ChatMessage; charName?: string; userName?: string; groupSize?: number;
    onShowDetail?: (msg: ChatMessage) => void;
}) {
    const money = useMoneySymbol(msg.sessionId);
    const d = msg.mediaData;
    const isDeclined = d?.status === "declined";
    const claimedBy = d?.claimedBy || [];
    const claimedAmounts = d?.claimedAmounts || {};
    const totalRecipients = d?.count || 1;
    const allClaimed = d?.status === "opened" || claimedBy.length >= totalRecipients;
    const isDone = allClaimed || isDeclined;
    const userShare = userName ? claimedAmounts[userName] : undefined;

    const openDetail = () => onShowDetail?.(msg);
    if (onShowDetail) {
        return (
            <TransactionCard
                kind="red-packet"
                icon={<Gift size={18} />}
                title="紅包"
                status={isDeclined ? "已退回" : allClaimed ? "已領完" : claimedBy.length ? "領取中" : "待領取"}
                tone={isDeclined ? "declined" : isDone ? "complete" : "pending"}
                progress={totalRecipients > 1 ? { claimed: claimedBy.length, total: totalRecipients } : undefined}
                onOpen={openDetail}
            >
                {userShare != null && <strong className="chat-transaction-amount">{money}{userShare.toFixed(2)}</strong>}
                <strong className="chat-packet-wish">{d?.label || "恭喜發財，大吉大利"}</strong>
            </TransactionCard>
        );
    }

    const bgClass = isDeclined
        ? "bg-declined-gradient"
        : isDone ? "bg-opened-gradient" : "bg-redpacket-gradient";

    return (
        <div
            className={`chat-red-packet-card w-[240px] rounded-xl overflow-hidden cursor-pointer ${!isDone ? "red-packet-pulse" : ""}`}
            onClick={openDetail}
        >
            <div className={`chat-red-packet-body p-4 flex items-center gap-3 min-h-[70px] ${bgClass}`}>
                <div className="ts-32 shrink-0"><Gift size={24} /></div>
                <div className="flex-1 min-w-0">
                    <div className="text-white ts-15 font-medium">
                        {d?.label || "恭喜發財，大吉大利"}
                    </div>
                    {userShare != null && (
                        <div className="ts-20 font-bold mt-1 ui-text-white-85">{money}{userShare.toFixed(2)}</div>
                    )}
                    {isDeclined && <div className="ts-12 mt-1 ui-text-white-70">已退回</div>}
                </div>
            </div>
            <div className="ui-media-footer px-4 py-1.5 ts-11" {...(isDeclined ? { "data-status": "declined" } : {})}>
                <span>紅包</span>
                {totalRecipients > 1 && claimedBy.length > 0 && (
                    <span className="ml-1 opacity-70">· {claimedBy.length}/{totalRecipients}已領取</span>
                )}
            </div>
        </div>
    );
}

// ── Transfer ─────────────────────────────

function TransferBubble({ msg, charName, userName, onShowDetail }: {
    msg: ChatMessage; charName?: string; userName?: string;
    onShowDetail?: (msg: ChatMessage) => void;
}) {
    const money = useMoneySymbol(msg.sessionId);
    const d = msg.mediaData;
    const isReceived = d?.status === "received";
    const isDeclined = d?.status === "declined";

    const openDetail = () => onShowDetail?.(msg);
    if (onShowDetail) {
        return (
            <TransactionCard
                kind="transfer"
                icon={<ArrowLeftRight size={18} />}
                title="轉帳"
                status={isReceived ? "已收款" : isDeclined ? "已退回" : "待收款"}
                tone={isDeclined ? "declined" : isReceived ? "complete" : "pending"}
                onOpen={openDetail}
            >
                <strong className="chat-transaction-amount">{money}{amountText(d?.amount)}</strong>
                <span>{d?.label || "轉帳"}</span>
                {d?.recipientName && <span>轉給 {d.recipientName}</span>}
            </TransactionCard>
        );
    }

    const bgClass = isDeclined
        ? "bg-declined-gradient"
        : isReceived ? "bg-opened-gradient" : "bg-transfer-gradient";

    return (
        <div
            className="chat-transfer-card w-[240px] rounded-xl overflow-hidden cursor-pointer"
            onClick={openDetail}
        >
            <div className={`chat-transfer-body p-4 flex items-center gap-3 ${bgClass}`}>
                <div className="ts-28 shrink-0"><ArrowLeftRight size={24} /></div>
                <div className="flex-1">
                    <div className="text-white ts-24 font-bold">{money}{amountText(d?.amount)}</div>
                    <div className="ts-13 mt-0.5 ui-text-white-85">{d?.label || "轉帳"}</div>
                </div>
            </div>
            {d?.recipientName && (
                <div className={`px-4 py-1 ts-12 ui-text-white-70 ${bgClass}`}>轉給 {d.recipientName}</div>
            )}
            <div
                className="ui-media-footer px-4 py-2 ts-12 flex justify-between items-center"
                {...(isDeclined ? { "data-status": "declined" } : {})}
            >
                <span>轉帳</span>
                {isReceived && <span>已收款</span>}
                {isDeclined && <span>已退回</span>}
            </div>
        </div>
    );
}

// ── Payment Request ─────────────────────────────

function PaymentRequestBubble({ msg, charName, senderName, userName, onShowDetail }: {
    msg: ChatMessage; charName?: string; senderName?: string; userName?: string;
    onShowDetail?: (msg: ChatMessage) => void;
}) {
    const money = useMoneySymbol(msg.sessionId);
    const d = msg.mediaData;
    const status = d?.status;
    const isPaid = status === "paid";
    const isDeclined = status === "declined";
    const requester = msg.role === "user" ? (userName || "你") : (senderName || msg.senderName || charName || "對方");
    const amount = typeof d?.amount === "number" ? amountText(d.amount) : d?.paymentRequestAmountLabel || "0.00";
    const itemsText = d?.paymentRequestItemsText || (d?.paymentRequestItems || [])
        .map(item => `${item.title}/${item.detail}/${item.priceLabel}/${item.quantityLabel}`)
        .join("; ");
    const statusText = isPaid ? "已代付" : isDeclined ? "已拒絕" : "待代付";

    const openDetail = () => onShowDetail?.(msg);
    if (onShowDetail) {
        const isCanceled = status === "canceled";
        return (
            <TransactionCard
                kind="payment-request"
                icon={<ReceiptText size={17} />}
                title="代付請求"
                status={isCanceled ? "已取消" : statusText}
                tone={isDeclined || isCanceled ? "declined" : isPaid ? "complete" : "pending"}
                onOpen={openDetail}
            >
                <strong className="chat-transaction-amount">{money}{amount}</strong>
                <span>{requester}發起代付請求</span>
                <span>{itemsText || "商品訂單"}</span>
            </TransactionCard>
        );
    }

    return (
        <div
            className="chat-payment-request-card w-[248px] rounded-xl overflow-hidden cursor-pointer"
            onClick={openDetail}
        >
            <div className={`chat-payment-request-body p-4 flex items-start gap-3 ${isDeclined ? "bg-declined-gradient" : isPaid ? "bg-opened-gradient" : "bg-transfer-gradient"}`}>
                <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center shrink-0 text-white">
                    <ReceiptText size={22} strokeWidth={2.2} />
                </div>
                <div className="flex-1 min-w-0">
                    <div className="text-white ts-12 ui-text-white-85">{requester}發起代付請求</div>
                    <div className="text-white ts-24 font-bold mt-1">{money}{amount}</div>
                    <div className="ts-12 mt-1 ui-text-white-85 line-clamp-2">{itemsText || "商品訂單"}</div>
                </div>
            </div>
            <div
                className="ui-media-footer px-4 py-2 ts-12 flex justify-between items-center"
                {...(isDeclined ? { "data-status": "declined" } : {})}
            >
                <span>代付請求</span>
                <span>{statusText}</span>
            </div>
        </div>
    );
}

// ── Custom App Card ─────────────────────────────

function AppCardBubble({ msg, characterId, characterName }: { msg: ChatMessage; characterId?: string; characterName?: string }) {
    const d = msg.mediaData;
    const appName = d?.appName || "APP";
    const layout = normalizeAppCardLayout(d?.appCardLayout);
    const title = layout.title || d?.appCardTitle || d?.label || appName;
    const subtitle = layout.subtitle;
    const body = d?.appDirectiveId
        ? (layout.body || d?.appCardBody || "")
        : (layout.body || d?.appCardBody || d?.appCardSummary || msg.content);
    const toneClass = d?.appCardTone ? ` tone-${String(d.appCardTone).replace(/[^a-z0-9_-]/gi, "")}` : "";
    const cardOpenDisabled = layout.openDisabled || (layout.actions.length > 0 && layout.actions.every(action => action.disabled));
    const style = {
        ...(layout.accentColor ? { "--chat-app-card-accent": layout.accentColor } : {}),
        ...(layout.background ? { "--chat-app-card-bg": layout.background } : {}),
    } as React.CSSProperties;
    const openApp = () => {
        if (cardOpenDisabled) return;
        if (!d?.appId || typeof window === "undefined") return;
        window.dispatchEvent(new CustomEvent("open-app", {
            detail: {
                appId: toCustomAppIconId(d.appId),
                launchContext: {
                    source: d.appDirectiveId ? "chat_directive" : "chat_card",
                    messageId: msg.id,
                    sessionId: msg.sessionId,
                    characterId,
                    characterName,
                    appId: d.appId,
                    appName: d.appName,
                    directiveId: d.appDirectiveId,
                    directiveLabel: d.appDirectiveLabel,
                    directiveArgs: d.appDirectiveArgs,
                    directiveRaw: d.appDirectiveRaw,
                    sceneId: d.appSceneId,
                    sceneTag: d.appSceneTag,
                    appTags: d.appTags,
                    historyText: d.appHistoryText || msg.content,
                    historyRole: d.appHistoryRole,
                    summary: d.appCardSummary || msg.content,
                },
            },
        }));
    };

    if (layout.html) {
        return (
            <div className={`chat-app-custom-card${toneClass}`} data-disabled={cardOpenDisabled || undefined} style={style} onClick={openApp}>
                <iframe
                    title={title}
                    className="chat-app-custom-card-frame"
                    sandbox=""
                    style={{ height: layout.height }}
                    srcDoc={buildAppCardSrcDoc(layout.html)}
                />
            </div>
        );
    }

    return (
        <div className={`chat-app-card${toneClass}`} data-disabled={cardOpenDisabled || undefined} style={style} onClick={openApp}>
            <div className="chat-app-card-head">
                <span className="chat-app-card-icon" aria-hidden>
                    <Blocks size={18} strokeWidth={2} />
                </span>
                <span className="chat-app-card-name">{layout.appLabel || appName}</span>
                {layout.status ? <span className="chat-app-card-status">{layout.status}</span> : null}
            </div>
            {layout.image ? <img className="chat-app-card-image" src={layout.image} alt="" /> : null}
            <div className="chat-app-card-title">{title}</div>
            {subtitle ? <div className="chat-app-card-subtitle">{subtitle}</div> : null}
            {body ? <div className="chat-app-card-body">{body}</div> : null}
            {layout.sections.length > 0 ? (
                <div className="chat-app-card-sections">
                    {layout.sections.map((section, index) => (
                        <div className="chat-app-card-section" key={`${section.title || "section"}-${index}`}>
                            {section.title ? <div className="chat-app-card-section-title">{section.title}</div> : null}
                            {section.text ? <div className="chat-app-card-section-text">{section.text}</div> : null}
                            {section.rows.length > 0 ? (
                                <div className="chat-app-card-rows">
                                    {section.rows.map((row, rowIndex) => (
                                        <div className="chat-app-card-row" key={`${row.label}-${rowIndex}`}>
                                            <span>{row.label}</span>
                                            <strong>{row.value}</strong>
                                        </div>
                                    ))}
                                </div>
                            ) : null}
                            {section.chips.length > 0 ? (
                                <div className="chat-app-card-chips">
                                    {section.chips.map((chip, chipIndex) => <span key={`${chip}-${chipIndex}`}>{chip}</span>)}
                                </div>
                            ) : null}
                        </div>
                    ))}
                </div>
            ) : null}
            {layout.actions.length > 0 ? (
                <div className="chat-app-card-actions">
                    {layout.actions.map((action, index) => (
                        <button
                            type="button"
                            key={`${action.label}-${index}`}
                            data-style={action.style || "default"}
                            disabled={action.disabled || layout.openDisabled}
                            onClick={(event) => {
                                event.stopPropagation();
                                if (action.disabled) return;
                                openApp();
                            }}
                        >
                            {action.label}
                        </button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

type NormalizedAppCardLayout = {
    appLabel: string;
    title: string;
    subtitle: string;
    body: string;
    html: string;
    height: number;
    status: string;
    image: string;
    accentColor: string;
    background: string;
    openDisabled: boolean;
    sections: Array<{
        title: string;
        text: string;
        rows: Array<{ label: string; value: string }>;
        chips: string[];
    }>;
    actions: Array<{ label: string; style: string; disabled: boolean }>;
};

function cardRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function cardText(value: unknown, max = 240): string {
    return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

function cardTextArray(value: unknown, maxItems = 6): string[] {
    if (!Array.isArray(value)) return [];
    return value.map(item => cardText(item, 80)).filter(Boolean).slice(0, maxItems);
}

function cardNumber(value: unknown, fallback: number, min: number, max: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
}

function stripAppCardExecutableHtml(html: string): string {
    return html
        .replace(/<script\b[\s\S]*?<\/script>/gi, "")
        .replace(/\s+on[a-z]+\s*=\s*"[^"]*"/gi, "")
        .replace(/\s+on[a-z]+\s*=\s*'[^']*'/gi, "")
        .replace(/\s+on[a-z]+\s*=\s*[^\s>]+/gi, "");
}

function buildAppCardSrcDoc(html: string): string {
    const safeHtml = stripAppCardExecutableHtml(html);
    if (/<html[\s>]/i.test(safeHtml)) return safeHtml;
    return `<!doctype html>
<html lang="zh-TW">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <style>
    html,body{margin:0;padding:0;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}
    *{box-sizing:border-box;}
  </style>
</head>
<body>${safeHtml}</body>
</html>`;
}

function normalizeAppCardLayout(value: unknown): NormalizedAppCardLayout {
    const record = cardRecord(value);
    const sections = Array.isArray(record.sections) ? record.sections : [];
    const rows = Array.isArray(record.rows) ? [{ title: record.rowsTitle, rows: record.rows }] : [];
    const normalizedSections = [...sections, ...rows].map(item => {
        const section = cardRecord(item);
        const sectionRows = Array.isArray(section.rows) ? section.rows : [];
        return {
            title: cardText(section.title, 80),
            text: cardText(section.text ?? section.body, 500),
            rows: sectionRows.map(row => {
                const rowRecord = cardRecord(row);
                return {
                    label: cardText(rowRecord.label ?? rowRecord.name, 80),
                    value: cardText(rowRecord.value ?? rowRecord.text, 160),
                };
            }).filter(row => row.label || row.value).slice(0, 8),
            chips: cardTextArray(section.chips ?? section.tags),
        };
    }).filter(section => section.title || section.text || section.rows.length || section.chips.length).slice(0, 6);
    const actions = Array.isArray(record.actions) ? record.actions : [];
    return {
        appLabel: cardText(record.appLabel, 60),
        title: cardText(record.title, 100),
        subtitle: cardText(record.subtitle, 160),
        body: cardText(record.body ?? record.text, 1000),
        html: cardText(record.html, 20000),
        height: cardNumber(record.height ?? record.cardHeight, 220, 96, 520),
        status: cardText(record.status, 60),
        image: cardText(record.image ?? record.imageUrl, 2000),
        accentColor: cardText(record.accentColor, 40),
        background: cardText(record.background, 120),
        openDisabled: record.openDisabled === true || record.clickDisabled === true || record.disabled === true || record.clickable === false,
        sections: normalizedSections,
        actions: actions.map(item => {
            const action = cardRecord(item);
            return {
                label: cardText(action.label ?? action.text, 40),
                style: cardText(action.style, 30),
                disabled: action.disabled === true || action.enabled === false,
            };
        }).filter(action => action.label).slice(0, 3),
    };
}

// ── Contact card（推薦聯絡人名片） ─────────────────────────────
// 三態：已好友（角標，點選開會話）/ 已建檔未新增（點選跳新增頁）/
// 未建檔（點選進入現場生成檔案流程——AI 幻覺轉建檔）。
// 名字即時按推薦人同世界解析，建檔後所有同名舊名片自動可新增。

function ContactCardBubble({ msg, characterId }: { msg: ChatMessage; characterId?: string }) {
    const contactName = msg.mediaData?.contactCardName || msg.mediaData?.label || "";
    const [showGenerateFlow, setShowGenerateFlow] = useState(false);
    const [resolveTick, setResolveTick] = useState(0);

    const resolved = useMemo(
        () => (characterId && contactName ? resolveContactCard(characterId, contactName) : { character: null, isContact: false }),
        // resolveTick：建檔完成後強制重新解析
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [characterId, contactName, resolveTick],
    );
    const recommenderName = useMemo(
        () => loadCharacters().find(c => c.id === characterId)?.name || "對方",
        [characterId],
    );

    function handleClick(e: React.MouseEvent) {
        e.stopPropagation();
        if (!contactName) return;
        if (resolved.character && resolved.isContact) {
            // 已是好友：直接開啟與 TA 的會話
            const session = createOrGetSession(resolved.character.id);
            window.dispatchEvent(new CustomEvent(CHAT_OPEN_SESSION_EVENT, { detail: { sessionId: session.id } }));
            return;
        }
        if (resolved.character) {
            // 已建檔未新增：跳「新增朋友」頁並預載資料
            dispatchOpenAddContact(resolved.character.id);
            return;
        }
        if (characterId) setShowGenerateFlow(true);
    }

    return (
        <>
            <div className="chat-contact-card" onClick={handleClick} role="button">
                <div className="chat-contact-card-main">
                    <div className="chat-contact-card-avatar">
                        {resolved.character?.avatar
                            ? <img src={resolved.character.avatar} alt="" />
                            : <CharAvatarFallbackInline name={contactName} />}
                    </div>
                    <div className="chat-contact-card-info">
                        <div className="chat-contact-card-name">{contactName || "聯絡人"}</div>
                        <div className="chat-contact-card-sub">
                            {resolved.character
                                ? `帳號：${resolved.character.wechatID || resolved.character.id.slice(0, 10)}`
                                : "點選檢視"}
                        </div>
                    </div>
                    {resolved.isContact && <span className="chat-contact-card-badge">已新增</span>}
                </div>
                <div className="chat-contact-card-footer">個人名片</div>
            </div>
            {showGenerateFlow && characterId && (
                <RoomSheetPortal><ContactCardGenerateFlow
                    recommenderCharacterId={characterId}
                    recommenderName={recommenderName}
                    contactName={contactName}
                    sessionId={msg.sessionId}
                    messageId={msg.id}
                    onClose={() => setShowGenerateFlow(false)}
                    onCreated={() => setResolveTick(t => t + 1)}
                /></RoomSheetPortal>
            )}
        </>
    );
}

/** 無頭像時的首字佔位（名片專用，避免依賴其它氣泡的 fallback 元件） */
function CharAvatarFallbackInline({ name }: { name: string }) {
    return (
        <div className="chat-contact-card-avatar-fallback">
            {[...(name || "?")][0]}
        </div>
    );
}

// ── Gift ─────────────────────────────

function GiftBubble({ msg }: { msg: ChatMessage }) {
    const d = msg.mediaData;
    const title = d?.giftName || d?.label || "禮物";
    const recipient = d?.recipientName;
    const merchant = d?.giftMerchantLabel || "購物訂單";
    const serial = (d?.shoppingGiftId || d?.giftOrderId || msg.id || "gift")
        .replace(/[^a-z0-9]/gi, "")
        .slice(-6)
        .toUpperCase() || "GIFT01";
    const sentLabel = d?.giftSentAt
        ? new Date(d.giftSentAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
        : "";

    return (
        <div
            className="chat-gift-card w-[248px] rounded-none"
        >
            <div
                className="chat-gift-card-body relative min-h-[338px] px-5 py-5"
            >
                <div className="relative z-[1] min-h-[298px] flex flex-col">
                    <div className="chat-gift-card-header flex items-start justify-between gap-4">
                        <div className="min-w-0">
                            <div className="chat-gift-card-kicker ts-11 uppercase font-semibold tracking-normal text-[var(--c-icon)]">Gift Card</div>
                            <div className="chat-gift-card-source ts-12 text-[var(--c-text)] mt-1 truncate">{merchant}</div>
                        </div>
                        <div className="chat-gift-card-status ts-11 font-semibold px-2 py-1 shrink-0">
                            已送出
                        </div>
                    </div>

                    <div className="chat-gift-card-divider my-4 h-px" />

                    <div className="chat-gift-card-main min-h-[86px]">
                        <div className="min-w-0 flex-1">
                            <div className="chat-gift-card-label ts-10 uppercase font-semibold text-[var(--c-icon)]">Selected Gift</div>
                            <div className="chat-gift-card-title ts-24 font-semibold text-[var(--c-text-title)] leading-[1.12] break-words mt-1">
                                {title}
                            </div>
                        </div>
                    </div>

                    <div className="chat-gift-card-grid mt-5 grid grid-cols-2 gap-x-4 gap-y-3">
                        {recipient && (
                            <GiftInfoCell label="收禮人" value={recipient} strong />
                        )}
                        <GiftInfoCell label="編號" value={`G-${serial}`} />
                        <GiftInfoCell label="來源" value={merchant} />
                        <GiftInfoCell label="禮物值" value={d?.giftPriceLabel || "心意禮物"} />
                        {sentLabel && <GiftInfoCell label="送出" value={sentLabel} />}
                    </div>

                    <div className="flex-1" />

                    <div className="chat-gift-card-footer mt-5 pt-3 flex items-center justify-between gap-3">
                        <div className="ts-10 uppercase font-semibold text-[var(--c-icon)]">Gift Certificate</div>
                        <div className="chat-gift-card-brand ts-10 font-semibold text-[var(--c-icon)]">AI PHONE</div>
                    </div>
                </div>
            </div>
        </div>
    );
}

function GiftInfoCell({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
    return (
        <div className="chat-gift-card-cell min-w-0">
            <div className="chat-gift-card-cell-label ts-10 text-[var(--c-icon)]">{label}</div>
            <div className={`chat-gift-card-cell-value ts-12 mt-1 leading-snug truncate ${strong ? "font-semibold text-[var(--c-text-title)]" : "text-[var(--c-text)]"}`}>
                {value}
            </div>
        </div>
    );
}

// ── Image (placeholder) ─────────────────────────────

function GeneratedImagePromptDialog({
    value,
    onChange,
    onCancel,
    onConfirm,
    busy,
    error,
    useReferenceImage,
    onUseReferenceImageChange,
    hasReferenceImage,
}: {
    value: string;
    onChange: (value: string) => void;
    onCancel: () => void;
    onConfirm: () => void;
    busy: boolean;
    error?: string;
    useReferenceImage: boolean;
    onUseReferenceImageChange: (useRef: boolean) => void;
    hasReferenceImage: boolean;
}) {
    return (
        <div
            className="modal-overlay"
            data-ui="modal"
            onPointerDown={e => e.stopPropagation()}
            onPointerUp={e => e.stopPropagation()}
            onPointerCancel={e => e.stopPropagation()}
            onPointerMove={e => e.stopPropagation()}
            onContextMenu={e => e.stopPropagation()}
            onClick={e => {
                e.stopPropagation();
                onCancel();
            }}
        >
            <div className="modal-dialog chat-generated-image-prompt-dialog" data-ui="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header" data-ui="modal-header">
                    <h3 className="modal-title">重新生成圖片</h3>
                </div>
                <div className="modal-body chat-generated-image-prompt-body" data-ui="modal-body">
                    <textarea
                        className="ui-textarea chat-generated-image-prompt-textarea"
                        value={value}
                        onChange={e => onChange(e.target.value)}
                        placeholder="輸入圖片提示詞"
                        disabled={busy}
                    />
                    {hasReferenceImage ? (
                        <label className="chat-generated-image-prompt-check">
                            <input
                                type="checkbox"
                                checked={useReferenceImage}
                                disabled={busy}
                            onChange={e => onUseReferenceImageChange(e.target.checked)}
                            />
                            <span>使用角色參考圖（角色出鏡）</span>
                        </label>
                    ) : (
                        <div className="chat-generated-image-prompt-empty-hint">這個角色還沒設定參考圖</div>
                    )}
                    {error && <div className="chat-generated-image-retry-error">{error}</div>}
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button className="ui-btn ui-btn-ghost" onClick={onCancel}>取消</button>
                    <button
                        className="ui-btn ui-btn-action"
                        disabled={busy || !value.trim()}
                        onClick={onConfirm}
                    >
                        生成
                    </button>
                </div>
            </div>
        </div>
    );
}

function ImageBubble({
    msg,
    onUpdate,
    characterId,
}: {
    msg: ChatMessage;
    onUpdate?: (updated: ChatMessage) => void;
    characterId?: string;
}) {
    const d = msg.mediaData;
    const label = d?.label || "照片";
    const rawUrl = msg.mediaUrl || "";
    // 媒體維護壓縮後 mediaUrl 是 media-store:// 引用，直接當 <img src> 會裂圖，
    // 與 MediaFileBubble 相同：先解析為 object URL 再渲染。
    const [resolvedUrl, setResolvedUrl] = useState<string>(isMediaStoreRef(rawUrl) ? "" : rawUrl);
    const [refExpired, setRefExpired] = useState(false);
    const [showPromptEditor, setShowPromptEditor] = useState(false);
    const [promptDraft, setPromptDraft] = useState("");
    const [regenerating, setRegenerating] = useState(false);
    // retryError 只用於提示詞彈窗內的即時校驗；生成失敗改用一次性彈窗，不再掛紅字
    const [retryError, setRetryError] = useState("");
    const [failureNotice, setFailureNotice] = useState("");
    const isPending = regenerating || (!resolvedUrl && d?.imageGenerationStatus === "pending");
    const canRegenerate = Boolean(d?.label?.trim());
    const [showPreview, setShowPreview] = useState(false);

    const [hasRef, setHasRef] = useState(() => hasCharacterReferenceImage(characterId));
    const [useReferenceDraft, setUseReferenceDraft] = useState(d?.useReferenceImage === true);

    useEffect(() => {
        if (!isMediaStoreRef(rawUrl)) {
            setResolvedUrl(rawUrl);
            setRefExpired(false);
            return;
        }
        let revokeUrl = "";
        let left = false;
        loadMediaObjectUrl(rawUrl).then(objUrl => {
            // 還沒讀完就滑走了：讀到的這份直接放掉，不然每滑過一張就多佔一份記憶體
            if (left) { if (objUrl) URL.revokeObjectURL(objUrl); return; }
            if (objUrl) { setResolvedUrl(objUrl); setRefExpired(false); revokeUrl = objUrl; }
            else { setResolvedUrl(""); setRefExpired(true); } // 換成的那張找不到：不留著上一張
        }).catch(err => {
            console.warn("[ChatMedia] 讀取失敗，下次顯示再試：", err);
            if (!left) { setResolvedUrl(""); setRefExpired(true); }
        });
        return () => { left = true; if (revokeUrl) URL.revokeObjectURL(revokeUrl); };
    }, [rawUrl]);

    const openPromptEditor = useCallback(() => {
        const latestHasRef = hasCharacterReferenceImage(characterId, d?.label);
        setHasRef(latestHasRef);
        setPromptDraft(d?.label?.trim() || "");
        setUseReferenceDraft(latestHasRef && d?.useReferenceImage === true);
        setRetryError("");
        setShowPromptEditor(true);
    }, [characterId, d?.label, d?.useReferenceImage]);

    const handleRetry = useCallback(() => {
        const nextDescription = promptDraft.trim();
        if (!nextDescription) {
            setRetryError("提示詞不能為空");
            return;
        }
        const latestHasRef = hasCharacterReferenceImage(characterId, d?.label);
        setShowPromptEditor(false);
        setRegenerating(true);
        setRetryError("");
        retryChatGeneratedImage(msg, characterId, nextDescription, latestHasRef ? useReferenceDraft : undefined)
            .then(async (updated) => {
                if (updated?.mediaUrl) {
                    try {
                        const img = new Image();
                        img.src = updated.mediaUrl;
                        if ("decode" in img) await img.decode().catch(() => {});
                    } catch {
                        // ignore predecode error
                    }
                }
                onUpdate?.(updated);
            })
            .catch(error => {
                setFailureNotice(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                setRegenerating(false);
            });
    }, [characterId, d?.label, msg, onUpdate, promptDraft, useReferenceDraft]);

    // 預覽層與提示詞對話方塊：圖片正常/失敗佔位兩種形態共用（操作按鈕統一收在點開後的預覽層裡）
    const previewAndDialog = (
        <>
            {showPreview && (
                <MediaPreviewOverlay
                    imageUrl={resolvedUrl || undefined}
                    description={!resolvedUrl ? label : undefined}
                    saveFilename={resolvedUrl ? ensureExtension(label, "image") : undefined}
                    onRegenerate={canRegenerate ? () => { setShowPreview(false); openPromptEditor(); } : undefined}
                    regenerating={regenerating}
                    onClose={() => setShowPreview(false)}
                />
            )}
            {showPromptEditor && (
                <RoomSheetPortal><GeneratedImagePromptDialog
                    value={promptDraft}
                    onChange={setPromptDraft}
                    useReferenceImage={useReferenceDraft}
                    onUseReferenceImageChange={setUseReferenceDraft}
                    hasReferenceImage={hasRef}
                    onConfirm={handleRetry}
                    onCancel={() => setShowPromptEditor(false)}
                    busy={regenerating}
                    error={retryError}
                /></RoomSheetPortal>
            )}
            {failureNotice && (
                <GeneratedImageErrorDialog message={failureNotice} onClose={() => setFailureNotice("")} />
            )}
        </>
    );

    if (resolvedUrl) {
        return (
            <>
                <div
                    className="chat-photo-card chat-photo-card--image rounded-none"
                    style={{ cursor: "pointer" }}
                    onClick={e => { e.stopPropagation(); setShowPreview(true); }}
                >
                    <img
                        src={resolvedUrl}
                        alt={label}
                        className="chat-photo-card-image block max-w-[240px] max-h-[320px] w-auto h-auto"
                    />
                </div>
                {previewAndDialog}
            </>
        );
    }
    // media-store 引用解析中：佔個位，避免閃一下重試卡
    if (isMediaStoreRef(rawUrl) && !refExpired) {
        return <div className="chat-photo-card w-[180px] aspect-square rounded-none" />;
    }
    if (isPending) {
        return (
            <div className="chat-photo-card chat-photo-card--pending w-[180px] aspect-square rounded-none">
                <div className="chat-photo-card-pending-inner">
                    <div className="chat-photo-card-loader" aria-hidden="true">
                        <span className="chat-photo-card-loader-orbit" />
                        <span className="chat-photo-card-loader-core" />
                    </div>
                    <div className="chat-photo-card-pending-text">圖片接收中...</div>
                </div>
            </div>
        );
    }
    return (
        <div className="chat-generated-image-retry-stack">
            <div
                className="chat-photo-card w-[180px] aspect-square rounded-none"
                style={{ cursor: "pointer" }}
                onClick={e => { e.stopPropagation(); setShowPreview(true); }}
            >
                <div className="chat-photo-card-placeholder w-full h-full flex items-center justify-center px-5">
                    <div className="chat-photo-card-text">{label}</div>
                </div>
            </div>
            {previewAndDialog}
        </div>
    );
}

// ── Location ─────────────────────────────

function LocationBubble({ msg }: { msg: ChatMessage }) {
    const d = msg.mediaData;
    return (
        <div
            className="chat-location-card w-[220px] rounded-xl overflow-hidden"
        >
            <div
                className="chat-location-map w-full h-[100px] flex items-center justify-center relative ui-map-gradient"
            >
                {/* Grid pattern for map feel */}
                <div
                    className="absolute inset-0 opacity-15 ui-map-grid"
                />
                <div className="ts-36 relative z-[1]">📍</div>
            </div>
            <div className="chat-location-label px-3 py-2.5 bg-[var(--c-input)] flex items-center gap-2">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--c-success)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                    <circle cx="12" cy="10" r="3" />
                </svg>
                <span className="ts-13 text-[var(--c-text)] font-medium">
                    {d?.label || "位置"}
                </span>
            </div>
        </div>
    );
}

// ── Poke ─────────────────────────────

// 骰子點位：3x3 宮格（0-8）中每個點數要點亮的格子
const DICE_BUBBLE_PIPS: Record<number, number[]> = {
    1: [4],
    2: [0, 8],
    3: [0, 4, 8],
    4: [0, 2, 6, 8],
    5: [0, 2, 4, 6, 8],
    6: [0, 2, 3, 5, 6, 8],
};

// 讓指定點數朝向螢幕所需的立方體末態旋轉（配合各面的擺放變換）
const DICE_BUBBLE_ORIENTATIONS: Record<number, [number, number]> = {
    1: [0, 0],
    2: [-90, 0],
    3: [0, -90],
    4: [0, 90],
    5: [90, 0],
    6: [0, 180],
};

/** 骰子訊息：3D 實骰。新訊息立方體翻滾約 1.4 秒後定格在擲出的點數；歷史訊息直接定格 */
function DiceBubble({ msg }: { msg: ChatMessage }) {
    const face = Math.min(6, Math.max(1, Math.round(Number(msg.mediaData?.diceFace)) || 1));
    // 掛載瞬間判定一次：只有剛發出的訊息播翻滾動畫
    const age = Date.now() - new Date(msg.createdAt).getTime();
    const rollingRef = useRef(age > -1000 && age < 6000);
    const [rx, ry] = DICE_BUBBLE_ORIENTATIONS[face];

    return (
        <div className="dice-bubble3d" aria-label={`骰子 ${face} 點`}>
            <div className="dice-bubble3d-tilt">
                <div
                    className="dice-bubble3d-cube"
                    {...(rollingRef.current ? { "data-rolling": "" } : {})}
                    style={{ "--dice-rx": `${rx}deg`, "--dice-ry": `${ry}deg` } as React.CSSProperties}
                >
                    {[1, 2, 3, 4, 5, 6].map(f => (
                        <span key={f} className="dice-bubble3d-face" data-face={f}>
                            {Array.from({ length: 9 }, (_, cell) => (
                                <span
                                    key={cell}
                                    className="dice-bubble3d-pip"
                                    {...(DICE_BUBBLE_PIPS[f].includes(cell) ? { "data-on": "" } : {})}
                                />
                            ))}
                        </span>
                    ))}
                </div>
            </div>
        </div>
    );
}

function PokeBubble({ msg, charName, userName }: { msg: ChatMessage; charName?: string; userName?: string }) {
    // Prefer mediaData fields (group chat aware), fallback to old role-based logic
    const sender = msg.mediaData?.pokeSender || (msg.role === "user" ? (userName || "你") : (charName || "對方"));
    const target = msg.mediaData?.pokeTarget || (msg.role === "user" ? (charName || "對方") : (userName || "你"));
    // Replace user's own name with "你" for display
    const displaySender = sender === userName ? "你" : sender;
    const displayTarget = target === userName ? "你" : target;
    return (
        <div
            className="chat-sys-msg ts-12 mx-auto text-center"
        >
            {displaySender} 拍了拍 {displayTarget}
        </div>
    );
}

// ── Sticker ─────────────────────────────

// In-memory cache: assetId/name → resolved URL (survives re-renders, cleared on page reload)
const _stickerUrlCache = new Map<string, string>();

/** Pre-populate sticker cache for a character. Call before rendering messages. */
export async function prewarmStickerCache(characterId: string): Promise<void> {
    const { resolveCustomStickerMap } = await import("@/lib/custom-sticker-storage");
    const map = await resolveCustomStickerMap(characterId);
    for (const [name, url] of Object.entries(map)) {
        _stickerUrlCache.set(`${characterId}:${name}`, url);
    }
}

function StickerBubble({ msg, characterId }: { msg: ChatMessage; characterId?: string }) {
    const d = msg.mediaData;
    const label = d?.label || "";

    // Check pre-resolved URL or memory cache first
    const cacheKey = `${characterId || ""}:${label}`;
    const cachedUrl = d?.stickerUrl || _stickerUrlCache.get(cacheKey);
    // 記著是哪一張的：同一則換成別的貼圖時，不能還搭著上一張的圖
    const [resolved, setResolved] = useState<{ key: string; url: string } | null>(null);
    const resolvedUrl = resolved?.key === cacheKey ? resolved.url : cachedUrl || null;
    const setResolvedUrl = (url: string) => setResolved({ key: cacheKey, url });

    useEffect(() => {
        if (resolvedUrl || d?.stickerUrl || !label || !characterId) return;
        const custom = findCustomStickerByName(characterId, label);
        if (!custom) return;
        if (custom.externalUrl) {
            _stickerUrlCache.set(cacheKey, custom.externalUrl);
            setResolvedUrl(custom.externalUrl);
            return;
        }
        if (!custom.assetId) return;
        // Check cache
        const cached = _stickerUrlCache.get(cacheKey);
        if (cached) { setResolvedUrl(cached); return; }
        // Only hit IndexedDB once, then cache
        let cancelled = false;
        resolveCustomStickerUrl(custom.assetId).then(url => {
            if (!cancelled && url) {
                _stickerUrlCache.set(cacheKey, url);
                setResolvedUrl(url);
            }
        });
        return () => { cancelled = true; };
    }, [label, characterId, d?.stickerUrl]);

    const imgUrl = d?.stickerUrl || resolvedUrl;
    if (imgUrl) {
        return <StickerImage key={imgUrl} url={imgUrl} label={label || "表情包"} />;
    }
    // 2. Fallback: look up emoji from built-in sticker data
    const matched = label ? findStickerByName(label) : undefined;
    if (matched?.emoji) {
        return (
            <div className="chat-sticker chat-sticker-emoji sticker-bounce px-4 py-3 ts-48 text-center leading-none">
                {matched.emoji}
            </div>
        );
    }
    // 3. No match — show label as styled tag
    return (
        <div className="chat-sticker chat-sticker-fallback px-4 py-2 ts-14 text-[var(--c-text)] bg-black/5 rounded-lg text-center">
            [{label || "表情包"}]
        </div>
    );
}

// ── Quote ─────────────────────────────

function QuoteBubble({ msg, displayContent, defaultTranslationExpanded = false }: { msg: ChatMessage; displayContent?: string; defaultTranslationExpanded?: boolean }) {
    const d = msg.mediaData;
    return (
        <div className="chat-quote-message max-w-full">
            {d?.quotePreview && (
                <div className="chat-quote-preview bg-black/[0.06] border-l-[3px] border-l-black/15 px-2.5 py-1.5 ts-12 text-[var(--c-icon)] mb-1.5 rounded-r-[6px] truncate max-w-full">
                    {d.quotePreview}
                </div>
            )}
            {msg.content && <TextBubble content={displayContent ?? msg.content} defaultTranslationExpanded={defaultTranslationExpanded} />}
        </div>
    );
}


/** 卡片上的金額：跟錢包一樣進位到分，看到多少就是扣多少 */
const amountText = (amount?: number) => amount == null ? undefined : formatShoppingPaymentAmountForHistory(amount);

// ── Media Detail Modal (red packet / transfer) ─────────────────────────────

interface MediaDetailModalProps {
    msg: ChatMessage;
    userName: string;
    groupSize?: number;
    /** 發的人以外有幾個人能領（群紅包退回時用） */
    eligible?: number;
    onAccept: (updatedMsg: ChatMessage, sysText: string, actionType: string) => void;
    onClose: () => void;
}

export function MediaDetailModal({ msg, userName, eligible, onAccept, onClose }: MediaDetailModalProps) {
    const money = useMoneySymbol(msg.sessionId);
    const d = msg.mediaData;
    const isRedPacket = msg.mediaType === "red_packet";
    const isTransfer = msg.mediaType === "transfer";
    const isPaymentRequest = msg.mediaType === "payment_request";
    const [paymentError, setPaymentError] = useState("");
    if (!isRedPacket && !isTransfer && !isPaymentRequest) return null;

    const isFromUser = msg.role === "user";
    const senderDisplay = isFromUser ? userName : ((d?.senderName === msg.senderName ? undefined : d?.senderName) || senderNameNow(msg) || "對方");

    // ── Red packet state ──
    const claimedBy = d?.claimedBy || [];
    const claimedAmounts = d?.claimedAmounts || {};
    const totalRecipients = d?.count || 1;
    const allClaimed = d?.status === "opened" || claimedBy.length >= totalRecipients;
    const alreadyClaimed = claimedBy.includes(userName);
    const userShare = claimedAmounts[userName];
    const isDeclined = d?.status === "declined";
    const isReceived = d?.status === "received";
    const isPaid = d?.status === "paid";

    // ── Transfer state ──
    const isRecipient = !d?.recipientName || d.recipientName === userName;
    const transferDone = isReceived || isDeclined;
    const paymentDone = isPaid || isDeclined || d?.status === "canceled";

    // Can user act?
    const canClaimRedPacket = isRedPacket && !isFromUser && !allClaimed && !isDeclined && !alreadyClaimed && !msg.isRetracted && !d?.declinedBy?.includes(userName);
    const canActTransfer = isTransfer && !isFromUser && !transferDone && isRecipient && !msg.isRetracted;
    const canActPaymentRequest = isPaymentRequest && !isFromUser && !paymentDone;

    // 已經被處理過（另一邊剛退回、收回）就只關掉，不再動錢
    const handleRedPacketAccept = () => {
        const change = claimRedPacket(msg, userName, eligible, undefined, "user");
        if (!change) { onClose(); return; }
        onAccept({ ...msg, mediaData: change.data }, `${userName}領取了${senderDisplay}的紅包，金額:${change.share}元`, "accept_red_packet");
    };

    const handleRedPacketDecline = () => {
        const change = declineRedPacket(msg, userName, eligible, "user");
        if (!change) { onClose(); return; }
        onAccept({ ...msg, mediaData: change.data }, `${userName}退回了${senderDisplay}的紅包`, "decline_red_packet");
    };

    const settle = (accept: boolean) => {
        const change = settleTransfer(msg, accept);
        if (!change) { onClose(); return; }
        onAccept({ ...msg, mediaData: change.data }, `${userName}${accept ? "領取" : "拒收"}了${senderDisplay}的轉帳`, accept ? "accept_transfer" : "decline_transfer");
    };
    const handleTransferAccept = () => settle(true);
    const handleTransferDecline = () => settle(false);

    const settlePayment = (accept: boolean) => {
        const change = settlePaymentRequest(msg, accept, userName, formatShoppingPaymentRequestHistory({
            amount: d?.amount,
            amountLabel: d?.paymentRequestAmountLabel,
            items: d?.paymentRequestItems,
            itemsText: d?.paymentRequestItemsText,
        }));
        if (!change) { onClose(); return; }
        if ("error" in change) { setPaymentError(change.error); return; }
        onAccept({ ...msg, mediaData: change.data }, `${userName}${accept ? "接受" : "拒絕"}了${senderDisplay}的代付請求`, accept ? "accept_payment_request" : "decline_payment_request");
    };
    const handlePaymentRequestAccept = () => settlePayment(true);
    const handlePaymentRequestDecline = () => settlePayment(false);

    // Gradient class
    const gradientClass = isRedPacket ? "bg-redpacket-gradient" : isTransfer ? "bg-transfer-gradient" : "bg-transfer-gradient";

    // Status label
    let statusText = "";
    if (isRedPacket) {
        if (isDeclined) statusText = "已退回";
        else if (alreadyClaimed && userShare != null) statusText = `你領取了 ${money}${userShare.toFixed(2)}`;
        else if (d?.declinedBy?.includes(userName)) statusText = "你退回了這個紅包";
        else if (allClaimed) statusText = "紅包已領完";
        else if (isFromUser) statusText = "你發出的紅包";
    } else {
        if (isTransfer) {
            if (isReceived) statusText = "已收款";
            else if (isDeclined) statusText = "已退回";
            else if (isFromUser) statusText = "你發出的轉帳";
            else if (!isRecipient) statusText = `轉給 ${d?.recipientName}`;
        } else if (isPaymentRequest) {
            if (isPaid) statusText = "已代付";
            else if (isDeclined) statusText = "已拒絕";
            else if (d?.status === "canceled") statusText = "已取消";
            else if (isFromUser) statusText = "你發出的代付請求";
        }
    }

    const paymentItemsText = d?.paymentRequestItemsText || (d?.paymentRequestItems || [])
        .map(item => `${item.title}/${item.detail}/${item.priceLabel}/${item.quantityLabel}`)
        .join("; ");
    const modalAmountText = typeof d?.amount === "number" && Number.isFinite(d.amount)
        ? amountText(d.amount)
        : String(d?.paymentRequestAmountLabel || "0.00");

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="media-modal" onClick={(e) => e.stopPropagation()}>
                {/* Header with gradient */}
                <div className={`media-modal-header ${gradientClass}`}>
                    <div className="media-modal-emoji">{isRedPacket ? <Gift size={28} /> : isTransfer ? <ArrowLeftRight size={28} /> : <ReceiptText size={28} />}</div>
                    <div className="media-modal-amount">{money}{modalAmountText}</div>
                    <div className="media-modal-label">
                        {isRedPacket ? (d?.label || "恭喜發財，大吉大利") : isTransfer ? (d?.label || "轉帳") : "代付請求"}
                    </div>
                    <div className="media-modal-sub">來自 {senderDisplay}</div>
                    {isTransfer && d?.recipientName && (
                        <div className="media-modal-sub">轉給 {d.recipientName}</div>
                    )}
                    {isRedPacket && totalRecipients > 1 && (
                        <div className="media-modal-sub">共{totalRecipients}個 · 拼手氣紅包 · {claimedBy.length}/{totalRecipients}已領取</div>
                    )}
                </div>

                {/* Body */}
                <div className="media-modal-body">
                    {isPaymentRequest && paymentItemsText ? (
                        <div className="media-modal-list">
                            <div className="media-modal-list-row" style={{ alignItems: "flex-start", gap: 12 }}>
                                <span style={{ whiteSpace: "normal", lineHeight: 1.5 }}>{paymentItemsText}</span>
                            </div>
                        </div>
                    ) : null}
                    {paymentError ? <div className="media-modal-status" style={{ color: "#b91c1c" }}>{paymentError}</div> : null}

                    {/* Claimed list for red packet */}
                    {isRedPacket && claimedBy.length > 0 && (
                        <div className="media-modal-list">
                            {claimedBy.map((name) => (
                                <div key={name} className="media-modal-list-row">
                                    <span>{name}</span>
                                    <span className="media-modal-list-amt">{money}{(claimedAmounts[name] ?? 0).toFixed(2)}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Action buttons or status */}
                    {canClaimRedPacket ? (
                        <div className="media-modal-actions">
                            <button onClick={handleRedPacketAccept} className="ui-btn ui-btn-redpacket">領取</button>
                            <button onClick={handleRedPacketDecline} className="ui-btn ui-btn-outline">退回</button>
                        </div>
                    ) : canActTransfer ? (
                        <div className="media-modal-actions">
                            <button onClick={handleTransferAccept} className="ui-btn ui-btn-transfer">收款</button>
                            <button onClick={handleTransferDecline} className="ui-btn ui-btn-outline">退回</button>
                        </div>
                    ) : canActPaymentRequest ? (
                        <div className="media-modal-actions">
                            <button onClick={handlePaymentRequestAccept} className="ui-btn ui-btn-transfer">幫TA代付</button>
                            <button onClick={handlePaymentRequestDecline} className="ui-btn ui-btn-outline">拒絕</button>
                        </div>
                    ) : statusText ? (
                        <div className="media-modal-status">{statusText}</div>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

// ── Music Share Bubble ──────────────────────────

// ── Media File Bubble ────────────────────────────────

export function MediaImageWithPreview({
    url,
    title,
    filename,
    onError,
    onRegenerate,
    regenerating,
    expand,
}: {
    url: string;
    title: string;
    filename?: string;
    /** 大圖從縮圖位置展開（朋友圈用） */
    expand?: boolean;
    onError?: () => void;
    onRegenerate?: () => void;
    regenerating?: boolean;
}) {
    const [preview, setPreview] = useState(false);
    const [origin, setOrigin] = useState<DOMRect | null>(null);
    const saveName = filename || title;
    return (
        <>
            <div className="chat-media-file-wrap">
                <div className="chat-media-file-card chat-media-file-image" onClick={(e) => { e.stopPropagation(); if (expand) setOrigin(e.currentTarget.querySelector("img")?.getBoundingClientRect() ?? null); setPreview(true); }}>
                    {title && <div className="chat-media-file-title">{title}</div>}
                    <img src={url} alt={title} style={{ cursor: "pointer" }} onError={onError} />
                </div>
            </div>
            {preview && (
                <MediaPreviewOverlay
                    imageUrl={url}
                    saveFilename={ensureExtension(saveName, "image")}
                    onRegenerate={onRegenerate ? () => { setPreview(false); onRegenerate(); } : undefined}
                    regenerating={regenerating}
                    origin={expand ? origin : undefined}
                    onClose={() => setPreview(false)}
                />
            )}
        </>
    );
}

function MediaSaveButton({ url, filename }: { url: string; filename: string }) {
    return (
        <button
            className="chat-media-file-save"
            aria-label="儲存檔案"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={async (e) => {
                e.stopPropagation();
                e.preventDefault();
                const { downloadUrl } = await import("@/lib/download-utils");
                await downloadUrl(url, filename);
            }}
        >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
        </button>
    );
}

const DEFAULT_EXT: Record<string, string> = { audio: ".mp3", image: ".png", video: ".mp4", file: ".bin" };

function ensureExtension(name: string, fileType: string): string {
    if (!name) return `file${DEFAULT_EXT[fileType] || ""}`;
    if (/\.\w{2,5}$/.test(name)) return name;
    return `${name}${DEFAULT_EXT[fileType] || ""}`;
}

/** 影片：她傳的有封面；角色、工具傳來的沒有，拿影片第一個畫面當封面。封面也讀不到就只剩一行字 */
function VideoBubble({ msg }: { msg: ChatMessage }) {
    const d = msg.mediaData;
    const film = msg.mediaUrl || "";
    const picture = d?.videoCover || film;
    const [url, setUrl] = useState(isMediaStoreRef(picture) ? "" : picture);
    const [lost, setLost] = useState("");
    useEffect(() => {
        if (!isMediaStoreRef(picture)) { setUrl(picture); return; }
        let made = "";
        let left = false;
        loadMediaObjectUrl(picture).then(next => {
            if (left) { if (next) URL.revokeObjectURL(next); return; }
            if (next) { made = next; setUrl(next); setLost(""); } else setLost("影片讀不到了");
        }).catch(() => { if (!left) setLost("讀不出來，重開聊天室再試"); });
        return () => { left = true; if (made) URL.revokeObjectURL(made); };
    }, [picture]);
    if (!url) {
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title" style={{ opacity: 0.5 }}>{lost || "載入中..."}</span>
            </div>
        );
    }
    return (
        <>
            <VideoTile
                cover={d?.videoCover ? url : undefined}
                still={d?.videoCover ? undefined : url}
                seconds={d?.fileDuration}
                live={d?.videoLive}
                coverOnly={d?.videoCoverOnly}
                cleaned={!film && !d?.videoCoverOnly}
                saveFilename={videoSaveName(msg)}
                loadVideo={d?.videoCoverOnly || !film ? undefined : async () => (isMediaStoreRef(film) ? loadMediaObjectUrl(film) : film)}
            />
            {d?.videoCover && msg.content.trim() && <div className="chat-video-note">{msg.content}</div>}
        </>
    );
}

/** 畫面上不顯示檔名，只在存到手機時用 */
function videoSaveName(msg: ChatMessage): string {
    return ensureExtension(msg.mediaData?.fileName?.trim() || "影片", "video");
}

/** 長按選單的「儲存」；影片檔不在了回 false */
export async function saveVideoMessage(msg: ChatMessage): Promise<boolean> {
    const ref = msg.mediaUrl || "";
    const url = isMediaStoreRef(ref) ? await loadMediaObjectUrl(ref).catch(() => null) : ref;
    if (!url) return false;
    const { downloadUrl } = await import("@/lib/download-utils");
    try { await downloadUrl(url, videoSaveName(msg)); } finally { if (url !== ref) URL.revokeObjectURL(url); }
    return true;
}

/** 檔案清掉或刪掉了、訊息還在 */
const isMediaGone = (msg: ChatMessage): boolean => !msg.mediaUrl && Boolean(msg.mediaData?.mediaCleanedAt);

function MediaGoneCard({ msg }: { msg: ChatMessage }) {
    // 她傳影片時寫的話是她說的，檔案刪了也留著
    const note = isSentVideo(msg) ? msg.content.trim() : "";
    const isImage = msg.mediaType === "image";
    const title = isImage ? "" : msg.mediaData?.fileName || msg.content || "";
    const what = isImage || msg.mediaData?.fileType === "image" ? "照片" : msg.mediaData?.fileType === "video" ? "影片" : "檔案";
    return (
        <>
            <div className="chat-media-file-card chat-media-file-generic is-gone">
                <span className="chat-media-file-title max-w-full">
                    {msg.mediaData?.mediaDeletedAt ? `${what}已刪除` : title ? `${title} · 已清掉` : `${what}已清掉`}
                </span>
                {!msg.mediaData?.mediaDeletedAt && <span className="chat-media-gone-why">為省空間清掉，聊天文字還在</span>}
            </div>
            {note && <div className="chat-video-note">{note}</div>}
        </>
    );
}


function MediaFileBubble({
    msg,
    onUpdate,
    characterId,
}: {
    msg: ChatMessage;
    onUpdate?: (updated: ChatMessage) => void;
    characterId?: string;
}) {
    const rawUrl = msg.mediaUrl || "";
    const fileType = msg.mediaData?.fileType || "file";
    const title = msg.mediaData?.fileName || msg.content || "";
    const [resolvedUrl, setResolvedUrl] = useState<string>(isMediaStoreRef(rawUrl) ? "" : rawUrl);
    const [expired, setExpired] = useState(false);
    /** 讀的時候出錯：檔案可能還在，重開聊天室會再試 */
    const [unreadable, setUnreadable] = useState(false);
    const audioRef = useRef<HTMLAudioElement>(null);
    const [playing, setPlaying] = useState(false);
    const [progress, setProgress] = useState(0);
    const [duration, setDuration] = useState(0);
    const [showImagePromptEditor, setShowImagePromptEditor] = useState(false);
    const [imagePromptDraft, setImagePromptDraft] = useState("");
    const [imageRegenerating, setImageRegenerating] = useState(false);
    // 同 ImageBubble：彈窗內校驗用 imageRetryError，生成失敗走一次性彈窗
    const [imageRetryError, setImageRetryError] = useState("");
    const [imageFailureNotice, setImageFailureNotice] = useState("");

    useEffect(() => {
        if (!isMediaStoreRef(rawUrl)) {
            // Plain URLs (e.g. the fresh data URL written by image regeneration)
            // must re-sync when the message's mediaUrl changes — resolvedUrl is
            // only initialized at mount, which left the old image on screen
            // until the chat app was reopened.
            setResolvedUrl(rawUrl);
            setExpired(false);
            setUnreadable(false);
            return;
        }
        let revokeUrl = "";
        let left = false;
        loadMediaObjectUrl(rawUrl).then(objUrl => {
            // 還沒讀完就滑走了：讀到的這份直接放掉，不然每滑過一張就多佔一份記憶體
            if (left) { if (objUrl) URL.revokeObjectURL(objUrl); return; }
            if (objUrl) { setResolvedUrl(objUrl); setExpired(false); setUnreadable(false); revokeUrl = objUrl; }
            else setExpired(true);
        }).catch(err => {
            console.warn("[ChatMedia] 讀取失敗，下次顯示再試：", err);
            if (!left) setUnreadable(true);
        });
        return () => { left = true; if (revokeUrl) URL.revokeObjectURL(revokeUrl); };
    }, [rawUrl]);

    const togglePlay = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();
        const audio = audioRef.current;
        if (!audio) return;
        if (playing) { audio.pause(); } else { audio.play(); }
    }, [playing]);

    const handleTimeUpdate = useCallback(() => {
        const audio = audioRef.current;
        if (!audio || !audio.duration) return;
        setProgress(audio.currentTime / audio.duration);
    }, []);

    const [hasRef, setHasRef] = useState(() => hasCharacterReferenceImage(characterId));
    const [imageUseReferenceDraft, setImageUseReferenceDraft] = useState(msg.mediaData?.useReferenceImage === true);

    const openImagePromptEditor = useCallback(() => {
        const latestHasRef = hasCharacterReferenceImage(characterId, msg.mediaData?.label);
        setHasRef(latestHasRef);
        setImagePromptDraft(msg.mediaData?.label?.trim() || "");
        setImageUseReferenceDraft(latestHasRef && msg.mediaData?.useReferenceImage === true);
        setImageRetryError("");
        setShowImagePromptEditor(true);
    }, [characterId, msg.mediaData?.label, msg.mediaData?.useReferenceImage]);

    const handleRegenerateImage = useCallback(() => {
        const nextDescription = imagePromptDraft.trim();
        if (!nextDescription) {
            setImageRetryError("提示詞不能為空");
            return;
        }
        const latestHasRef = hasCharacterReferenceImage(characterId, msg.mediaData?.label);
        setShowImagePromptEditor(false);
        setImageRegenerating(true);
        setImageRetryError("");
        retryChatGeneratedImage(msg, characterId, nextDescription, latestHasRef ? imageUseReferenceDraft : undefined)
            .then(async (updated) => {
                if (updated?.mediaUrl) {
                    try {
                        const img = new Image();
                        img.src = updated.mediaUrl;
                        if ("decode" in img) await img.decode().catch(() => {});
                    } catch {
                        // ignore predecode error
                    }
                }
                onUpdate?.(updated);
            })
            .catch(error => {
                setImageFailureNotice(error instanceof Error ? error.message : String(error));
            })
            .finally(() => {
                setImageRegenerating(false);
            });
    }, [characterId, imagePromptDraft, imageUseReferenceDraft, msg, onUpdate]);

    const handleSeek = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
        e.stopPropagation();
        const audio = audioRef.current;
        if (!audio || !audio.duration) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        audio.currentTime = ratio * audio.duration;
    }, []);

    const url = resolvedUrl;

    if (expired) {
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title" style={{ opacity: 0.5 }}>檔案已過期</span>
            </div>
        );
    }

    // 儲存空間清理會置空 mediaUrl 並打上 mediaCleanedAt：佔位說明而不是一張點不動的檔案卡。
    if (isMediaGone(msg)) return <MediaGoneCard msg={msg} />;

    if (!url && isMediaStoreRef(rawUrl)) {
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title" style={{ opacity: 0.5 }}>{unreadable ? "讀不出來，重開聊天室再試" : "載入中..."}</span>
            </div>
        );
    }

    if (fileType === "image" && !url) {
        const fallbackTitle = msg.mediaData?.label?.trim() || title || "圖片";
        return (
            <div className="chat-media-file-card chat-media-file-generic">
                <span className="chat-media-file-title">{fallbackTitle}</span>
            </div>
        );
    }

    const formatTime = (s: number) => {
        const m = Math.floor(s / 60);
        const sec = Math.floor(s % 60);
        return `${m}:${sec.toString().padStart(2, "0")}`;
    };

    if (fileType === "audio" && url) {
        return (
            <div className="chat-media-file-wrap">
                <div className="chat-media-file-card chat-media-file-audio">
                    <audio
                        ref={audioRef}
                        src={url}
                        preload="metadata"
                        onPlay={() => setPlaying(true)}
                        onPause={() => setPlaying(false)}
                        onEnded={() => { setPlaying(false); setProgress(0); }}
                        onTimeUpdate={handleTimeUpdate}
                        onLoadedMetadata={() => { if (audioRef.current) setDuration(audioRef.current.duration); }}
                    />
                    <div className="chat-media-file-header">
                        <button className="chat-media-file-play" onClick={togglePlay}>
                            {playing ? (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
                            ) : (
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                            )}
                        </button>
                        <div className="chat-media-file-info">
                            <div className="chat-media-file-title">{title}</div>
                            <div className="chat-media-file-time">
                                {duration > 0 ? `${formatTime(progress * duration)} / ${formatTime(duration)}` : "載入中..."}
                            </div>
                        </div>
                    </div>
                    <div className="chat-media-file-progress" onClick={handleSeek}>
                        <div className="chat-media-file-progress-fill" style={{ width: `${progress * 100}%` }} />
                    </div>
                </div>
                <MediaSaveButton url={url} filename={ensureExtension(title, "audio")} />
            </div>
        );
    }

    if (fileType === "image" && url) {
        const displayTitle = msg.mediaData?.imageGenerationPrompt ? "" : title;
        // 重試把狀態落庫為 pending（見 generated-image-retry.ts），角標據此顯示——
        // 比元件內的 imageRegenerating 可靠：滾遠了解除安裝再回來，角標還在。
        // 只看這次打開 App 真的還在跑的：上次跑到一半就關掉的，不會一直轉
        const imageRegenPending = imageRegenerating || isChatImageRegenerating(msg.id);
        const canRegenerateImage = Boolean(msg.mediaData?.label?.trim());
        return (
            <div className="chat-generated-image-retry-stack">
                <div className="chat-generated-image-regen-wrap">
                    <MediaImageWithPreview
                        url={url}
                        title={displayTitle}
                        filename={title}
                        onRegenerate={canRegenerateImage ? openImagePromptEditor : undefined}
                        regenerating={imageRegenerating}
                    />
                    {imageRegenPending && (
                        <div className="chat-generated-image-regen-badge" aria-hidden="true">
                            <span className="chat-generated-image-regen-spinner" />
                            生成中
                        </div>
                    )}
                </div>
                {showImagePromptEditor && (
                    <RoomSheetPortal><GeneratedImagePromptDialog
                        value={imagePromptDraft}
                        onChange={setImagePromptDraft}
                        useReferenceImage={imageUseReferenceDraft}
                        onUseReferenceImageChange={setImageUseReferenceDraft}
                        hasReferenceImage={hasRef}
                        onConfirm={handleRegenerateImage}
                        onCancel={() => setShowImagePromptEditor(false)}
                        busy={imageRegenerating}
                        error={imageRetryError}
                    /></RoomSheetPortal>
                )}
                {imageFailureNotice && (
                    <GeneratedImageErrorDialog
                        message={imageFailureNotice}
                        onClose={() => setImageFailureNotice("")}
                    />
                )}
            </div>
        );
    }

    return (
        <div className="chat-media-file-wrap">
            <div className="chat-media-file-card chat-media-file-generic" onClick={(e) => {
                e.stopPropagation();
                if (!url) return;
                // 與右側儲存按鈕同路：iOS 走系統分享卡，其餘平臺常規下載（window.open 在 iOS 上會跳瀏覽器）
                void (async () => {
                    const { downloadUrl } = await import("@/lib/download-utils");
                    await downloadUrl(url, ensureExtension(title, "file"));
                })();
            }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><path d="M14 2v6h6" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" />
                </svg>
                <span className="chat-media-file-title">{title}</span>
            </div>
            {url && <MediaSaveButton url={url} filename={ensureExtension(title, "file")} />}
        </div>
    );
}

function MusicShareBubble({ msg, onPlay }: { msg: ChatMessage; onPlay?: (title: string, artist?: string) => void }) {
    const title = msg.mediaData?.musicTitle || "未知歌曲";
    const artist = msg.mediaData?.musicArtist || "";
    return (
        <div
            className="chat-music-share-card"
            style={{ cursor: "pointer" }}
            onClick={(e) => { e.stopPropagation(); onPlay?.(title, artist || undefined); }}
        >
            <div className="chat-music-share-body">
                <div className="chat-music-share-cover">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-music-accent, #7c9a92)" strokeWidth="1.2">
                        <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
                    </svg>
                </div>
                <div className="chat-music-share-info">
                    <div className="chat-music-share-title">{title}</div>
                    {artist && <div className="chat-music-share-artist">{artist}</div>}
                </div>
            </div>
            <div className="chat-music-share-footer">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                <span>音樂</span>
            </div>
        </div>
    );
}

// ── Xiaohongshu Share Bubble ──────────────────────────

function XiaohongshuShareBubble({ msg }: { msg: ChatMessage }) {
    const data = msg.mediaData;
    const title = data?.xiaohongshuTitle || "小紅書貼文";
    const author = data?.xiaohongshuAuthor || "小紅書使用者";
    const body = data?.xiaohongshuBody || "";
    const description = data?.xiaohongshuDescription || "";
    const tags = data?.xiaohongshuTags || [];
    const coverIcon = data?.xiaohongshuCoverIcon || (data?.xiaohongshuNoteType === "video" ? "▶" : "小");
    const [imageUrl, setImageUrl] = useState<string>("");

    useEffect(() => {
        let cancelled = false;
        const assetId = data?.xiaohongshuImageAssetId;
        if (!assetId) {
            setImageUrl("");
            return;
        }
        getChatImageFromIndexedDB(assetId)
            .then((url) => {
                if (!cancelled) setImageUrl(url || "");
            })
            .catch(() => {
                if (!cancelled) setImageUrl("");
            });
        return () => {
            cancelled = true;
        };
    }, [data?.xiaohongshuImageAssetId]);

    return (
        <div className="chat-xhs-share-card">
            <div className="chat-xhs-share-head">
                <span className="chat-xhs-share-mark">RED</span>
                <span>{data?.xiaohongshuNoteType === "video" ? "影片貼文" : "小紅書貼文"}</span>
            </div>
            <div className="chat-xhs-share-body">
                <div className={`chat-xhs-share-cover chat-xhs-share-cover--${data?.xiaohongshuTone || "blush"}`}>
                    {imageUrl ? <img src={imageUrl} alt="" /> : <span>{coverIcon}</span>}
                </div>
                <div className="chat-xhs-share-info">
                    <div className="chat-xhs-share-title">{title}</div>
                    <div className="chat-xhs-share-author">{author}</div>
                    <div className="chat-xhs-share-desc">{description || body}</div>
                </div>
            </div>
            {tags.length > 0 ? (
                <div className="chat-xhs-share-tags">
                    {tags.slice(0, 3).map(tag => <span key={tag}>#{tag}</span>)}
                </div>
            ) : null}
        </div>
    );
}

// ── Voice Message ───────────────────────────────

// 模組級在途表：同一條訊息全域只允許一個合成請求。元件重渲染/解除安裝重掛都
// 複用同一個 Promise——之前"掛載即合成 + 取消競態"會把同一條語音反覆送去
// 計費還留下點不動的死氣泡（使用者實報），點選觸發 + 全域去重從根上斷掉。
const _voiceSynthInFlight = new Map<string, Promise<string>>();

/** 每則最後一次要合成的是哪句：合成到一半改了字，舊的那句不能存回去蓋掉新的 */
const _voiceLatestText = new Map<string, string>();

function synthesizeVoiceForMessage(msgId: string, characterId: string, speechText: string, tone?: string): Promise<string> {
    const key = `${msgId}\n${speechText}`;
    _voiceLatestText.set(msgId, speechText);
    const existing = _voiceSynthInFlight.get(key);
    if (existing) return existing;
    const task = (async () => {
        const { resolveVoiceConfig, synthesizeSpeech } = await import("@/lib/tts-service");
        const vc = resolveVoiceConfig(characterId);
        if (!vc) throw new Error("還沒設定語音 API");
        // 他沒標怎麼唸就跟電話一樣不指定情緒：MiniMax 會照文字自己選（見 lib/voice-emotion.ts）
        const say = voiceDelivery(speechText, tone && (splitBilingualText(tone)?.original || tone), vc);
        const blob = await synthesizeSpeech(say.text, vc, { emotion: say.emotion, speed: say.speed });
        if (!blob) throw new Error("合成失敗");
        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = () => reject(new Error("音訊編碼失敗"));
            reader.readAsDataURL(blob);
        });
        // 直接落庫（不依賴會話快取）——合成一次的音訊永久儲存，絕不重複計費
        const { persistMessageVoiceAudio } = await import("@/lib/chat-storage");
        if (_voiceLatestText.get(msgId) === speechText) await persistMessageVoiceAudio(msgId, dataUrl, speechText);
        return dataUrl;
    })();
    _voiceSynthInFlight.set(key, task);
    task.catch(() => {}).then(() => { _voiceSynthInFlight.delete(key); });
    return task;
}

function VoiceMessageBubble({ msg, characterId, onUpdate, defaultTranslationExpanded = false }: { msg: ChatMessage; characterId?: string; onUpdate?: (m: ChatMessage) => void; defaultTranslationExpanded?: boolean }) {
    const [playing, setPlaying] = useState(false);
    const [synthesizing, setSynthesizing] = useState(false);
    const [synthFailed, setSynthFailed] = useState(false);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const mountedRef = useRef(true);
    useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
    const text = msg.mediaData?.label || "語音訊息";
    const bilingual = splitBilingualText(text);
    const speechText = bilingual?.original || text;
    const synthesizedFromText = msg.mediaData?.synthesizedFromText;
    // 只有文字改過才重做；以前合成時用的情緒（synthesizedEmotion）不比，舊的照放，不多扣額度
    // 舊語音的字裡夾著 (sighs) 這種標記、現在拿掉了，也不算改過
    const needsResynthesis = msg.role !== "user" && synthesizedFromText !== speechText && stripVoiceTone(synthesizedFromText ?? "") !== speechText;
    const duration = msg.mediaData?.voiceDuration || Math.max(2, Math.ceil(speechText.length / 4));

    const playSrc = (src: string) => {
        // 必須用 <audio> 元素:iOS 靜音撥鍵會掐掉 Web Audio 的輸出(表現為全線
        // 無聲),媒體元素不受影響。元素屬於宿主頁面,鎖屏媒體卡片指向站點本身,
        // 點了只會回到 App;播完清 src 讓卡片立即撤下。
        const audio = new Audio(src);
        audioRef.current = audio;
        setPlaying(true);
        const finalize = () => {
            if (audioRef.current === audio) audioRef.current = null;
            try { audio.pause(); audio.removeAttribute("src"); audio.load(); } catch { /* ignore */ }
            setPlaying(false);
        };
        audio.onended = finalize;
        audio.onerror = finalize;
        audio.play().catch(finalize);
    };

    // 點選才合成（不再掛載即合成）：已有音訊直接播；沒有就現場合成一次，
    // 合成結果已在任務內落庫，之後任何時候點都是直接播放，不再消耗額度。
    const handlePlay = () => {
        if (synthesizing) return;
        if (playing && audioRef.current) {
            const active = audioRef.current;
            audioRef.current = null;
            try { active.pause(); active.removeAttribute("src"); active.load(); } catch { /* ignore */ }
            setPlaying(false);
            return;
        }
        if (msg.mediaUrl && !needsResynthesis) {
            playSrc(msg.mediaUrl);
            return;
        }
        if (msg.role === "user" || !characterId) {
            if (msg.mediaUrl) playSrc(msg.mediaUrl);
            return;
        }
        setSynthesizing(true);
        setSynthFailed(false);
        synthesizeVoiceForMessage(msg.id, characterId, speechText, msg.mediaData?.voiceTone)
            .then((dataUrl) => {
                if (onUpdate && _voiceLatestText.get(msg.id) === speechText) onUpdate({ ...msg, mediaUrl: dataUrl, mediaData: { ...msg.mediaData, synthesizedFromText: speechText } });
                if (!mountedRef.current) return;
                setSynthesizing(false);
                playSrc(dataUrl);
            })
            .catch(() => {
                if (!mountedRef.current) return;
                setSynthesizing(false);
                setSynthFailed(true);
            });
    };

    useEffect(() => () => { audioRef.current?.pause(); }, []);

    // Wave bars — slightly irregular heights so the idle state already looks intentional.
    const barCount = Math.min(Math.max(4, Math.round(duration / 2)), 9);
    const barHeights = Array.from({ length: barCount }, (_, i) => {
        const center = (barCount - 1) / 2;
        const dist = Math.abs(i - center);
        return Math.max(6, Math.round(15 - dist * 2.2));
    });

    return (
        <div className="voice-msg-bubble" onClick={handlePlay}>
            <div className="voice-msg-icon-shell">
                <div className="voice-msg-icon">
                {synthesizing ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" className="animate-spin" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" /></svg>
                ) : playing ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
                ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                )}
                </div>
            </div>
            <div className="voice-msg-bars" {...(playing ? { "data-playing": "" } : {})}>
                {barHeights.map((height, i) => (
                    <div
                        key={i}
                        className="voice-msg-bar"
                        style={{ height: `${height}px`, animationDelay: `${i * 0.08}s` }}
                    />
                ))}
            </div>
            <span className="voice-msg-dur">{synthFailed ? "合成失敗·點選重試" : `${duration}"`}</span>
        </div>
    );
}
