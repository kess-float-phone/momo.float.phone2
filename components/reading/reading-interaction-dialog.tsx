"use client";

import { useState } from "react";
import { BookOpenText, LocateFixed, Minus, Plus, Repeat2, Rocket, RotateCcw, Settings } from "lucide-react";
import { ContentDialog } from "@/components/ui/modal";
import { Toggle } from "@/components/ui/form";
import {
    loadReadingInteractionConfig,
    saveReadingInteractionConfig,
    type ReadingInteractionConfig,
    type ReadingParagraphMode,
    type ReadingViewMode,
} from "@/lib/reading-storage";

const PARAGRAPH_MODE_OPTIONS: { value: ReadingParagraphMode; label: string; desc: string }[] = [
    { value: "auto", label: "自動", desc: "自動識別書的段落格式（推薦）" },
    { value: "blank", label: "空行", desc: "段落之間有空行（標準匯出格式）" },
    { value: "indent", label: "段首縮排", desc: "每段以全形空格縮排、無空行" },
    { value: "line", label: "每行一段", desc: "純回車換行分段落（無空行無縮排）" },
];

const TXT_ENCODING_OPTIONS: { value: NonNullable<ReadingInteractionConfig["txtEncoding"]>; label: string; desc: string }[] = [
    { value: "auto", label: "自動", desc: "自動識別檔案的編碼（推薦）" },
    { value: "utf-8", label: "UTF-8", desc: "現代標準編碼，多數檔案預設" },
    { value: "gb18030", label: "GB18030", desc: "中文國標全集（含 GBK/GB2312）" },
    { value: "gbk", label: "GBK", desc: "簡體中文常用編碼" },
    { value: "big5", label: "Big5", desc: "繁體中文常用編碼" },
    { value: "utf-16le", label: "UTF-16LE", desc: "Windows 記事本可存此編碼" },
    { value: "utf-16be", label: "UTF-16BE", desc: "大端 UTF-16" },
];

const VIEW_MODE_OPTIONS: { value: ReadingViewMode; label: string; desc: string }[] = [
    { value: "page", label: "翻頁", desc: "一屏一頁，左右點選/滑動翻頁" },
    { value: "scroll", label: "滾動", desc: "連續滾動閱讀，上下滑動翻讀" },
];

const RETRY_MIN = 0;
const RETRY_MAX = 5;

type Props = {
    onClose: () => void;
};

/** 閱讀互動設定：匯入段落劃分 / 閱讀模式 / 自動批註失敗靜默重試次數 */
export function ReadingInteractionDialog({ onClose }: Props) {
    const [config, setConfig] = useState<ReadingInteractionConfig>(() => loadReadingInteractionConfig());
    const [saving, setSaving] = useState(false);
    const [floatReset, setFloatReset] = useState(false);

    const handleSave = () => {
        setSaving(true);
        saveReadingInteractionConfig(config);
        setSaving(false);
        // 閱讀器保持掛載，通過事件讓它在下次顯示時同步新配置
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("reading-interaction-config-changed"));
        }
        onClose();
    };

    const setRetry = (delta: number) => {
        setConfig((prev) => ({
            ...prev,
            annotationRetryCount: Math.max(RETRY_MIN, Math.min(RETRY_MAX, prev.annotationRetryCount + delta)),
        }));
    };

    return (
        <ContentDialog
            title="閱讀設定"
            confirmLabel={saving ? "儲存中..." : "儲存"}
            cancelLabel="取消"
            onConfirm={handleSave}
            onCancel={onClose}
        >
            <div className="reading-settings-grid">
                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Settings size={15} />
                        <span>匯入段落劃分</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>匯入 TXT 小說時如何劃分段落。選錯可在匯入後重新匯入生效。</span>
                    </p>
                    <div className="reading-option-grid">
                        {PARAGRAPH_MODE_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`reading-option-card ${config.paragraphMode === opt.value ? "is-active" : ""}`}
                                onClick={() => setConfig((prev) => ({ ...prev, paragraphMode: opt.value }))}
                            >
                                <span className="reading-option-card-label">{opt.label}</span>
                                <span className="reading-option-card-desc">{opt.desc}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Settings size={15} />
                        <span>匯入 TXT 編碼</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>匯入 TXT 小說時按哪種編碼解析。自動識別一般夠用；個別 TXT 自動識別出錯導致亂碼時，可手動指定其真實編碼後重新匯入。</span>
                    </p>
                    <div className="reading-option-grid">
                        {TXT_ENCODING_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`reading-option-card ${config.txtEncoding === opt.value ? "is-active" : ""}`}
                                onClick={() => setConfig((prev) => ({ ...prev, txtEncoding: opt.value }))}
                            >
                                <span className="reading-option-card-label">{opt.label}</span>
                                <span className="reading-option-card-desc">{opt.desc}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <BookOpenText size={15} />
                        <span>閱讀模式</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>切換後重新開啟書籍生效。</span>
                    </p>
                    <div className="reading-option-grid reading-option-grid--two">
                        {VIEW_MODE_OPTIONS.map((opt) => (
                            <button
                                key={opt.value}
                                type="button"
                                className={`reading-option-card ${config.readingMode === opt.value ? "is-active" : ""}`}
                                onClick={() => setConfig((prev) => ({ ...prev, readingMode: opt.value }))}
                            >
                                <span className="reading-option-card-label">{opt.label}</span>
                                <span className="reading-option-card-desc">{opt.desc}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Repeat2 size={15} />
                        <span>自動批註失敗重試</span>
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>生成失敗時靜默重試的次數，全部失敗後才提示錯誤。</span>
                    </p>
                    <div className="reading-retry-row">
                        <button
                            type="button"
                            className="reading-retry-btn"
                            onClick={() => setRetry(-1)}
                            disabled={config.annotationRetryCount <= RETRY_MIN}
                            aria-label="減少重試次數"
                        >
                            <Minus size={15} strokeWidth={2} />
                        </button>
                        <span className="reading-retry-value">
                            {config.annotationRetryCount}
                            <em>次</em>
                        </span>
                        <button
                            type="button"
                            className="reading-retry-btn"
                            onClick={() => setRetry(1)}
                            disabled={config.annotationRetryCount >= RETRY_MAX}
                            aria-label="增加重試次數"
                        >
                            <Plus size={15} strokeWidth={2} />
                        </button>
                    </div>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Rocket size={15} />
                        <span>批註預生成</span>
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">
                            TXT 預批註
                        </span>
                        <Toggle
                            checked={config.autoAnnotatePrefetch === true}
                            onChange={(next) => setConfig((prev) => ({ ...prev, autoAnnotatePrefetch: next }))}
                        />
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">
                            PDF 預批註
                        </span>
                        <Toggle
                            checked={config.autoAnnotatePrefetchPdf === true}
                            onChange={(next) => setConfig((prev) => ({ ...prev, autoAnnotatePrefetchPdf: next }))}
                        />
                    </div>
                    {(config.autoAnnotatePrefetch || config.autoAnnotatePrefetchPdf) && (
                        <>
                            <div className="reading-settings-inline-note">
                                <span>讀到目前批的多少時預生成下一批</span>
                                <span>{Math.round((config.annotationPrefetchThreshold ?? 2 / 3) * 100)}%</span>
                            </div>
                            <input
                                type="range"
                                className="w-full my-1"
                                min={0.05}
                                max={0.95}
                                step={0.05}
                                value={config.annotationPrefetchThreshold ?? 2 / 3}
                                onChange={(e) => setConfig((prev) => ({ ...prev, annotationPrefetchThreshold: Number(e.target.value) }))}
                            />
                            <p className="reading-settings-inline-note">
                                <span>百分比越低，越早開始預生成下一批——設得很低（如 5%）時，剛開始讀目前批，下一批批註就已經在生成/已生成，閱讀不等待。預設 2/3。</span>
                            </p>
                        </>
                    )}
                    <p className="reading-settings-inline-note">
                        <span>TXT 預批註按段落分批，PDF 預批註按頁分批，批次大小與自動批註一致（可在批註對話方塊裡調整）。利用讀上一批批註的時間生成下一批，不會重複批註。</span>
                    </p>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <LocateFixed size={15} />
                        <span>懸浮聊天窗</span>
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">
                            展開時自動滾動到最新訊息
                        </span>
                        <Toggle
                            checked={config.chatAutoScrollOnOpen !== false}
                            onChange={(next) => setConfig((prev) => ({ ...prev, chatAutoScrollOnOpen: next }))}
                        />
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>開啟討論視窗時自動滾到最新訊息；開啟後你可自由上下滑動打斷，不會被拉回。</span>
                    </p>
                    <p className="reading-settings-inline-note">
                        <span>懸浮球/懸浮條被拖到螢幕外、無法互動時，點此恢復到預設位置。</span>
                    </p>
                    <button
                        type="button"
                        className="reading-reset-float-btn"
                        onClick={() => {
                            // 還沒開過書時沒有懸浮球在聽，存的位置要自己清掉
                            localStorage.removeItem("reading-chat-float-pos-v1");
                            window.dispatchEvent(new CustomEvent("reading-chat-float-reset"));
                            setFloatReset(true);
                        }}
                    >
                        <RotateCcw size={15} strokeWidth={2} />
                        {floatReset ? "已回到預設位置" : "重置懸浮球位置"}
                    </button>
                </section>

                <section className="reading-settings-group">
                    <div className="reading-settings-heading">
                        <Settings size={15} />
                        <span>PDF 渲染</span>
                    </div>
                    <div className="reading-settings-toggle-row">
                        <span className="reading-settings-toggle-label">預載入後續頁</span>
                        <Toggle
                            checked={config.pdfPreloadEnabled !== false}
                            onChange={(next) => setConfig((prev) => ({ ...prev, pdfPreloadEnabled: next }))}
                        />
                    </div>
                    <p className="reading-settings-inline-note">
                        <span>開啟後閱讀 PDF 時會提前渲染目前頁之後的頁面，滾動更平滑；關閉則只渲染螢幕內的頁。</span>
                    </p>
                    <div className="reading-settings-inline-note">
                        <span>頁面縮放率</span>
                        <span>{Math.round((config.pdfZoom ?? 1) * 100)}%</span>
                    </div>
                    <input
                        type="range"
                        className="w-full my-1"
                        min={0.5}
                        max={2}
                        step={0.05}
                        value={config.pdfZoom ?? 1}
                        onChange={(e) => setConfig((prev) => ({ ...prev, pdfZoom: Number(e.target.value) }))}
                    />
                    <div className="reading-settings-inline-note">
                        <span>一次渲染頁數（目前頁前後各幾頁）</span>
                        <span>{config.pdfPreloadRadius ?? 3} 頁</span>
                    </div>
                    <input
                        type="range"
                        className="w-full my-1"
                        min={1}
                        max={8}
                        step={1}
                        value={config.pdfPreloadRadius ?? 3}
                        onChange={(e) => setConfig((prev) => ({ ...prev, pdfPreloadRadius: Number(e.target.value) }))}
                    />
                    <p className="reading-settings-inline-note">
                        <span>提示：一次渲染頁數過少時，滑動到未渲染的頁會反覆渲染，造成閃爍卡頓；調大並開啟預載入可緩解。縮放率調大後一頁更接近一屏。</span>
                    </p>
                </section>
            </div>
        </ContentDialog>
    );
}
