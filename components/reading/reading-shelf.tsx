"use client";

import { useState, useRef, useEffect } from "react";
import styles from "./reading-shelf.module.css";
import { Bookmark, ChevronLeft, Palette, Plus, Settings } from "lucide-react";
import { loadBooks, addBook, deleteBook, saveChapters, loadProgress, saveRawFile } from "@/lib/reading-storage";
import { decodeTxtArrayBuffer, parseTxtContent, parseEpubFile, PDF_PAGES_PER_CHAPTER } from "@/lib/reading-parser";
import { loadReadingInteractionConfig } from "@/lib/reading-storage";
import type { Book, BookChapter } from "@/lib/reading-types";
import type { ReadingAppearance } from "@/lib/reading-appearance";
import { ReadingAppearanceDialog } from "./reading-appearance-dialog";
import { ReadingInteractionDialog } from "./reading-interaction-dialog";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";

type Props = {
    onOpenBook: (book: Book) => void;
    onClose: () => void;
    appearance: ReadingAppearance;
    backgroundUrl: string | null;
    onSaveAppearance: (
        appearance: ReadingAppearance,
        options: { backgroundFile: File | null; clearBackground: boolean; customFontFile: File | null; clearCustomFont: boolean }
    ) => Promise<void>;
};

const IMPORT_DIAG_KEY = "reading-import-diagnostic-v1";

type ImportDiagnostic = {
    status: "running" | "failed";
    stage: string;
    fileName: string;
    fileSize: number;
    format?: Book["format"];
    detail?: string;
    updatedAt: string;
};

function buildImportError(stage: string, err: unknown, format?: Book["format"]): { summary: string; detail?: string } {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const lower = detail.toLowerCase();

    if (lower.includes("notfounderror") || lower.includes("object store")) {
        return {
            summary: `匯入失敗，階段：${stage}。本地閱讀資料庫結構異常，重新整理頁面後重試即可自動修復。`,
            detail,
        };
    }

    if (lower.includes("quotaexceeded")) {
        return {
            summary: `匯入失敗，階段：${stage}。目前瀏覽器可用儲存空間不足，原始檔案沒能儲存成功。`,
            detail,
        };
    }

    if (lower.includes("database") || lower.includes("indexeddb") || lower.includes("idbdatabase")) {
        return {
            summary: `匯入失敗，階段：${stage}。瀏覽器本地資料庫寫入失敗。`,
            detail,
        };
    }

    if (lower.includes("out of memory") || lower.includes("memory") || lower.includes("allocation") || lower.includes("unable to allocate")) {
        return {
            summary: `匯入失敗，階段：${stage}。目前手機記憶體不足，這份${format === "pdf" ? " PDF " : ""}檔案對瀏覽器來說太大了。`,
            detail,
        };
    }

    if (lower.includes("abort") || lower.includes("interrupted")) {
        return {
            summary: `匯入失敗，階段：${stage}。瀏覽器中斷了這次檔案處理，手機上常見於切後台、記憶體緊張或系統回收。`,
            detail,
        };
    }

    if (lower.includes("failed to load pdf.js") || lower.includes("pdf")) {
        return {
            summary: `匯入失敗，階段：${stage}。PDF 引擎沒能完成這份檔案的讀取。`,
            detail,
        };
    }

    return {
        summary: `匯入失敗，階段：${stage}。`,
        detail,
    };
}

export function ReadingShelf({ onOpenBook, onClose, appearance, backgroundUrl, onSaveAppearance }: Props) {
    const [books, setBooks] = useState<Book[]>([]);
    const [progressMap, setProgressMap] = useState<Record<string, {
        chapterIndex: number;
        total: number;
        hasProgress: boolean;
        lastReadAt?: string;
        fraction?: number;
        current?: number;
        pageTotal?: number;
        scope?: "book" | "chapter";
    }>>({});
    const [importing, setImporting] = useState(false);
    const [importStatus, setImportStatus] = useState<string | null>(null);
    const [importError, setImportError] = useState<{ summary: string; detail?: string } | null>(null);
    const [search, setSearch] = useState("");
    const [showAppearanceDialog, setShowAppearanceDialog] = useState(false);
    const [showInteractionDialog, setShowInteractionDialog] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);

    const persistImportDiagnostic = (payload: ImportDiagnostic | null) => {
        if (typeof window === "undefined") return;
        if (!payload) {
            kvRemove(IMPORT_DIAG_KEY);
            return;
        }
        kvSet(IMPORT_DIAG_KEY, JSON.stringify(payload));
    };

    useEffect(() => {
        const allBooks = loadBooks();
        setBooks(allBooks);
        (async () => {
            const map: typeof progressMap = {};
            for (const b of allBooks) {
                const p = await loadProgress(b.id);
                map[b.id] = {
                    chapterIndex: p?.chapterIndex ?? 0,
                    total: b.totalChapters,
                    hasProgress: !!p,
                    lastReadAt: p?.lastReadAt,
                    fraction: p?.progressFraction,
                    current: p?.progressCurrent,
                    pageTotal: p?.progressTotal,
                    scope: p?.progressScope,
                };
            }
            setProgressMap(map);
        })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (typeof window === "undefined") return;
        try {
            const raw = kvGet(IMPORT_DIAG_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw) as ImportDiagnostic;
            if (!saved?.stage || !saved?.updatedAt) return;

            const timeLabel = new Date(saved.updatedAt).toLocaleString();
            const sizeLabel = saved.fileSize > 0 ? `，檔案大小約 ${(saved.fileSize / 1024 / 1024).toFixed(1)} MB` : "";
            const summary = saved.status === "running"
                ? `上次匯入在「${saved.stage}」階段中斷了。檔案：${saved.fileName}${sizeLabel}。時間：${timeLabel}。`
                : `上次匯入在「${saved.stage}」階段失敗。檔案：${saved.fileName}${sizeLabel}。時間：${timeLabel}。`;
            setImportError({ summary, detail: saved.detail });
        } catch {
            // Ignore broken diagnostics.
        }
    }, []);

    // Dismiss must also clear the persisted diagnostic — it's reloaded on every
    // mount, which is what made the old inline banner impossible to get rid of.
    const dismissImportError = () => {
        setImportError(null);
        persistImportDiagnostic(null);
    };

    const filteredBooks = search.trim()
        ? books.filter(b => b.title.toLowerCase().includes(search.toLowerCase()) || b.author?.toLowerCase().includes(search.toLowerCase()))
        : books;

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = "";
        setImporting(true);
        setImportError(null);
        setImportStatus("正在準備匯入…");
        let importStage = "準備匯入";
        const ext = file.name.split(".").pop()?.toLowerCase();
        const detectedFormat = ext === "pdf" ? "pdf" : ext === "epub" ? "epub" : "txt";
        persistImportDiagnostic({
            status: "running",
            stage: importStage,
            fileName: file.name,
            fileSize: file.size,
            format: detectedFormat,
            updatedAt: new Date().toISOString(),
        });

        try {
            let parsed;
            let format: Book["format"];
            let rawFile: Blob | null = null;

            if (ext === "txt") {
                importStage = "讀取 TXT 檔案";
                setImportStatus("正在讀取 TXT 檔案…");
                persistImportDiagnostic({
                    status: "running",
                    stage: importStage,
                    fileName: file.name,
                    fileSize: file.size,
                    format: "txt",
                    updatedAt: new Date().toISOString(),
                });
                const readingConfig = loadReadingInteractionConfig();
                const { text } = decodeTxtArrayBuffer(await file.arrayBuffer(), readingConfig.txtEncoding);
                parsed = parseTxtContent(text, file.name, readingConfig.paragraphMode);
                format = "txt";
            } else if (ext === "epub") {
                importStage = "讀取 EPUB 檔案";
                setImportStatus("正在讀取 EPUB 檔案…");
                persistImportDiagnostic({
                    status: "running",
                    stage: importStage,
                    fileName: file.name,
                    fileSize: file.size,
                    format: "epub",
                    updatedAt: new Date().toISOString(),
                });
                const buffer = await file.arrayBuffer();
                importStage = "解析 EPUB 內容";
                setImportStatus("正在解析 EPUB 內容…");
                persistImportDiagnostic({
                    status: "running",
                    stage: importStage,
                    fileName: file.name,
                    fileSize: file.size,
                    format: "epub",
                    updatedAt: new Date().toISOString(),
                });
                parsed = await parseEpubFile(buffer, file.name);
                format = "epub";
            } else if (ext === "pdf") {
                rawFile = file;
                importStage = "建立 PDF 匯入記錄";
                setImportStatus("正在建立 PDF 匯入記錄…");
                persistImportDiagnostic({
                    status: "running",
                    stage: importStage,
                    fileName: file.name,
                    fileSize: file.size,
                    format: "pdf",
                    updatedAt: new Date().toISOString(),
                });
                parsed = {
                    title: file.name.replace(/\.[^.]+$/, "") || "未命名",
                    chapters: [{ title: `第1-${PDF_PAGES_PER_CHAPTER}頁`, paragraphs: [] }],
                    totalPages: 0,
                };
                format = "pdf";
            } else {
                alert("不支援的格式，請上傳 TXT、EPUB 或 PDF 檔案");
                persistImportDiagnostic(null);
                return;
            }

            const bookId = `book_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const book: Book = {
                id: bookId,
                title: parsed.title,
                author: parsed.author,
                format,
                totalChapters: parsed.chapters.length,
                createdAt: new Date().toISOString(),
            };

            const chapters: BookChapter[] = parsed.chapters.map((ch, i) => {
                if (format === "pdf") {
                    const pageStart = i * PDF_PAGES_PER_CHAPTER + 1;
                    const totalPages = "totalPages" in parsed ? (parsed as { totalPages: number }).totalPages : pageStart + PDF_PAGES_PER_CHAPTER - 1;
                    const pageEnd = Math.min(pageStart + PDF_PAGES_PER_CHAPTER - 1, totalPages);
                    return {
                        id: `${bookId}_ch${i}`,
                        bookId,
                        index: i,
                        title: ch.title,
                        paragraphs: [],
                        pageStart,
                        pageEnd,
                    };
                }
                return { id: `${bookId}_ch${i}`, bookId, index: i, title: ch.title, paragraphs: ch.paragraphs, footnotes: ch.footnotes };
            });

            importStage = "寫入書架資料";
            setImportStatus("正在寫入書架資料…");
            persistImportDiagnostic({
                status: "running",
                stage: importStage,
                fileName: file.name,
                fileSize: file.size,
                format,
                updatedAt: new Date().toISOString(),
            });
            await addBook(book);
            await saveChapters(bookId, chapters);
            if (rawFile) {
                try {
                    importStage = format === "pdf" ? "儲存原始 PDF 檔案" : "儲存原始檔案";
                    setImportStatus(format === "pdf" ? "正在儲存原始 PDF 檔案…" : "正在儲存原始檔案…");
                    persistImportDiagnostic({
                        status: "running",
                        stage: importStage,
                        fileName: file.name,
                        fileSize: file.size,
                        format,
                        updatedAt: new Date().toISOString(),
                    });
                    await saveRawFile(bookId, rawFile);
                } catch (saveErr) {
                    await deleteBook(bookId).catch(() => {});
                    const built = buildImportError(importStage, saveErr, format);
                    setImportError(built);
                    persistImportDiagnostic({
                        status: "failed",
                        stage: importStage,
                        fileName: file.name,
                        fileSize: file.size,
                        format,
                        detail: built.detail || built.summary,
                        updatedAt: new Date().toISOString(),
                    });
                    return;
                }
            }
            setBooks(loadBooks());
            setProgressMap(prev => ({ ...prev, [bookId]: { chapterIndex: 0, total: chapters.length, hasProgress: false } }));
            setImportStatus(null);
            persistImportDiagnostic(null);
        } catch (err) {
            console.error("[Reading] Import failed:", err);
            const format = detectedFormat;
            const built = buildImportError(importStage, err, format);
            setImportError(built);
            persistImportDiagnostic({
                status: "failed",
                stage: importStage,
                fileName: file.name,
                fileSize: file.size,
                format,
                detail: built.detail || built.summary,
                updatedAt: new Date().toISOString(),
            });
        } finally {
            setImporting(false);
            setImportStatus(null);
        }
    };

    const handleDelete = async (bookId: string) => {
        if (!confirm("確定刪除這本書嗎？")) return;
        await deleteBook(bookId);
        setBooks(loadBooks());
    };

    const recent = search.trim() ? undefined : books.reduce<Book | undefined>((latest, book) => {
        const time = progressMap[book.id]?.lastReadAt;
        if (!time || !Number.isFinite(Date.parse(time))) return latest;
        return !latest || Date.parse(time) > Date.parse(progressMap[latest.id].lastReadAt ?? "") ? book : latest;
    }, undefined);
    const shelfBooks = recent ? [recent, ...filteredBooks.filter(book => book.id !== recent.id)] : filteredBooks;

    const formatBadge = (f: string) => f.toUpperCase();

    const coverGradients = ["linen", "mist", "graphite", "sage", "cream", "parchment"] as const;
    const coverLayouts = ["layout-1", "layout-2", "layout-3", "layout-4"] as const;

    return (
        <div className={`reading-app-surface absolute inset-0 z-[100] flex flex-col ${styles.shelf}`}>
            <header className="reading-shelf-header">
                <div className="reading-shelf-appbar">
                    <button className="reading-shelf-back" type="button" onClick={onClose} aria-label="返回">
                        <ChevronLeft size={22} strokeWidth={2.5} />
                    </button>
                    <div className="reading-shelf-title-stack">
                        <h1 className="reading-shelf-title">書架</h1>
                        <span className="reading-shelf-subtitle">共 {books.length} 本書</span>
                    </div>
                    <div className="reading-shelf-actions">
                        <button className="reading-shelf-action-btn" type="button" onClick={() => setShowInteractionDialog(true)} aria-label="閱讀設定">
                            <Settings size={16} strokeWidth={1.7} />
                        </button>
                        <button className="reading-shelf-action-btn" type="button" onClick={() => setShowAppearanceDialog(true)} aria-label="閱讀外觀">
                            <Palette size={16} strokeWidth={1.7} />
                        </button>
                        <button type="button" className="reading-shelf-action-btn reading-shelf-action-primary"
                            aria-label="匯入書籍" disabled={importing} onClick={() => fileRef.current?.click()}>
                            <Plus size={18} />
                        </button>
                        <input ref={fileRef} type="file" accept=".txt,.epub,.pdf" onChange={handleFileUpload} className="hidden" disabled={importing} />
                    </div>
                </div>
            </header>

            <div className="reading-shelf-body">
                <div className="px-4 pb-3">
                    <div className="reading-search-bar">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                        <input
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder={`搜尋 ${books.length} 本書`}
                            className="reading-search-input"
                        />
                    </div>
                </div>

                {importing && (
                    <div role="status" className="text-center ts-13 py-2" style={{ color: "var(--c-icon-active)" }}>
                        {importStatus ? `匯入中：${importStatus}` : "匯入中..."}
                    </div>
                )}
                {importError && (
                    <div className="modal-overlay" data-ui="modal" onClick={dismissImportError}>
                        <div className="reading-import-error-card reading-import-error-dialog" onClick={(e) => e.stopPropagation()}>
                            <button type="button" className="reading-import-error-close" onClick={dismissImportError} aria-label="關閉">✕</button>
                            <div className="reading-import-error-kicker">IMPORT ERROR</div>
                            <div className="ts-13 font-medium" style={{ color: "#2f261f" }}>匯入失敗</div>
                            <div className="ts-12 mt-1" style={{ color: "#7f7266" }}>{importError.summary}</div>
                            {importError.detail && (
                                <div className="ts-11 mt-2 break-all reading-import-error-detail" style={{ color: "#a39487" }}>{importError.detail}</div>
                            )}
                            <button type="button" className="reading-import-error-ok" onClick={dismissImportError}>知道了</button>
                        </div>
                    </div>
                )}

                {books.length === 0 ? (
                    <section className={styles.empty}>
                        <img src="/dusk-sky.webp" alt="" />
                        <div>
                            <h2>還沒有書籍</h2>
                            <button type="button" className="system-primary" disabled={importing} onClick={() => fileRef.current?.click()}>
                                匯入書籍
                            </button>
                        </div>
                    </section>
                ) : filteredBooks.length === 0 ? (
                    <div className="py-10 text-center ts-14">沒有匹配的書籍</div>
                ) : (
                    <div className="reading-book-list motion-stack">
                        {shelfBooks.map((book, index) => {
                            const prog = progressMap[book.id];
                            const fallbackFraction = prog?.hasProgress && prog.total > 0
                                ? Math.min(1, Math.max(0, (prog.chapterIndex + 1) / prog.total))
                                : 0;
                            const progressFraction = prog?.hasProgress
                                ? Math.min(1, Math.max(0, prog.fraction ?? fallbackFraction))
                                : 0;
                            const progressPct = Math.round(progressFraction * 100);
                            const progressMeta = !prog?.hasProgress
                                ? null
                                : prog.scope === "book" && prog.current && prog.pageTotal
                                    ? `${prog.current}/${prog.pageTotal}`
                                    : prog.current && prog.pageTotal
                                        ? `第${Math.max(1, prog.chapterIndex + 1)}章 · ${prog.current}/${prog.pageTotal}`
                                        : `第${Math.max(1, prog.chapterIndex + 1)}/${Math.max(1, prog.total)}章`;
                            const gradient = coverGradients[(book.title.codePointAt(0) ?? 0) % coverGradients.length];
                            const layout = coverLayouts[(book.title.length + (book.author?.length || 0)) % coverLayouts.length];
                            return (
                                <div key={book.id} className={styles.entry} data-recent={book === recent || undefined}>
                                    {book === recent && <h2 className={styles.label}><Bookmark size={15} fill="currentColor" />最近閱讀</h2>}
                                    {index === (recent ? 1 : 0) && (
                                        <h2 className={styles.label}>{search.trim() ? `搜尋結果 · ${shelfBooks.length}` : recent ? "其他藏書" : "全部藏書"}</h2>
                                    )}
                                    <div className="reading-list-item">
                                        <button type="button" className={styles.open} onClick={() => onOpenBook(book)}>
                                            <span className={`reading-list-cover reading-list-cover--${gradient} reading-list-cover--${layout}`}>
                                                <svg className={styles.landscape} viewBox="0 0 100 80" aria-hidden="true">
                                                    <circle cx="71" cy="29" r="14" fill="var(--ui-light)" opacity=".84" />
                                                    <path d="M0 47 27 22 61 46 100 31V80H0" fill="var(--ui-light)" opacity=".38" />
                                                    <path d="M0 54 38 67 72 42 100 55V80H0" fill="var(--ui-depth)" opacity=".32" />
                                                    <path d="M0 62Q29 53 66 68L100 61V80H0" fill="var(--ui-depth)" opacity=".38" />
                                                </svg>
                                                <span className="reading-list-cover-author">{book.author || ""}</span>
                                                <span className="reading-list-cover-title">{book.title}</span>
                                            </span>
                                            <span className="reading-list-info">
                                                <span className="reading-list-title">{book.title}</span>
                                                {book.author && <span className="reading-list-author">{book.author}</span>}
                                                <span className="reading-list-meta">
                                                    <span className="reading-list-badge">{formatBadge(book.format)}</span>
                                                    <span>{book.totalChapters}章</span>
                                                </span>
                                                <span className="reading-list-progress-row">
                                                    <span className="reading-list-progress-label">
                                                        {prog?.hasProgress ? `閱讀進度 ${progressPct}%` : "未開始閱讀"}
                                                    </span>
                                                    {progressMeta && (
                                                        <span className="reading-list-progress-meta">
                                                            {progressMeta}
                                                        </span>
                                                    )}
                                                </span>
                                                <span className="reading-list-progress-track" aria-hidden="true">
                                                    <span className="reading-list-progress-fill" style={{ width: `${prog?.hasProgress ? progressPct : 0}%` }} />
                                                </span>
                                            </span>
                                        </button>
                                        <button
                                            aria-label={`刪除《${book.title}》`}
                                            className="reading-list-delete"
                                            onClick={(e) => { e.stopPropagation(); handleDelete(book.id); }}
                                        >
                                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                                <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                                            </svg>
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                <div className="reading-shelf-footer">
                    共 {books.length} 本書籍
                </div>
            </div>

            {showAppearanceDialog && (
                <ReadingAppearanceDialog
                    appearance={appearance}
                    backgroundUrl={backgroundUrl}
                    onClose={() => setShowAppearanceDialog(false)}
                    onSave={onSaveAppearance}
                />
            )}

            {showInteractionDialog && (
                <ReadingInteractionDialog onClose={() => setShowInteractionDialog(false)} />
            )}
        </div>
    );
}
