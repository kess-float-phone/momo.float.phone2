"use client";

import { useState, useRef, useEffect, useLayoutEffect } from "react";
import styles from "./reading-shelf.module.css";
import { Bookmark, ChevronRight, Ellipsis, Palette, Plus, Search, Settings, Trash2, X } from "lucide-react";
import { ShelfShade, type ShadeBlock } from "./reading-shelf-shade";
import { PageShell } from "@/components/ui/page-shell";
import { BottomSheet } from "@/components/ui/modal";
import { ArtPiece, BookCover, BookSpine, wallSpot } from "./reading-book";
import { prefersStill } from "./reading-book-flight";
import { useNight } from "./reading-night";
import { arrangeBooks, bookBuild, BOOKEND_ART, OPEN_BOOK_ART, tallestBook } from "./reading-book-art";
import { loadBooks, addBook, countBookNotes, deleteBook, saveChapters, loadProgress, saveRawFile } from "@/lib/reading-storage";
import { decodeTxtArrayBuffer, parseTxtContent, parseEpubFile, NO_TEXT_IN_BOOK, PDF_PAGES_PER_CHAPTER, type ParsedBook } from "@/lib/reading-parser";
import { loadReadingInteractionConfig } from "@/lib/reading-storage";
import type { Book, BookChapter } from "@/lib/reading-types";
import type { ReadingAppearance } from "@/lib/reading-appearance";
import { ReadingAppearanceDialog } from "./reading-appearance-dialog";
import { ReadingInteractionDialog } from "./reading-interaction-dialog";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";

type Props = {
    /** 正在讀書時書架藏在後面；回來時重讀進度 */
    active: boolean;
    /** 拿下來的那本，架上先空著 */
    takenId?: string;
    onOpenBook: (book: Book) => void;
    onClose: () => void;
    appearance: ReadingAppearance;
    /** 閱讀頁的背景圖，只給外觀設定預覽；書架不用它 */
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

    if (detail.includes(NO_TEXT_IN_BOOK)) return { summary: `${NO_TEXT_IN_BOOK}，沒有放上書架。` };

    if (lower.includes("notfounderror") || lower.includes("object store")) {
        return {
            summary: `匯入失敗，階段：${stage}。本機閱讀資料庫結構異常，重新整理頁面後重試即可自動修復。`,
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
            summary: `匯入失敗，階段：${stage}。瀏覽器本機資料庫寫入失敗。`,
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

/** 每本書左右各往外多借幾 px 才好點：只跟比自己寬的鄰居借，借到兩邊差不多寬就停，最旁邊的可以往外借空牆。 */
function touchZones(widths: number[], room: number): Array<[number, number]> {
    const COMFORT = 44, OUTSIDE = Math.max(0, Math.min(16, room));
    const reach = widths.map((): [number, number] => [0, 0]);
    const zone = [...widths];
    // 每一邊最多借走鄰居三成寬，鄰居的正中間一定點得到它自己
    const spare = (i: number, side: 0 | 1) => {
        const other = side ? i + 1 : i - 1;
        if (other < 0 || other >= widths.length) return OUTSIDE - reach[i][side];
        return widths[other] <= widths[i] ? 0 : Math.min((zone[other] - zone[i]) / 2, widths[other] * 0.3 - reach[i][side]);
    };
    for (let round = 0; round < 40; round++) {
        for (let i = 0; i < widths.length; i++) {
            const side = spare(i, 0) >= spare(i, 1) ? 0 : 1;
            const take = Math.min(COMFORT - zone[i], spare(i, side), 1);
            if (take <= 0.1) continue;
            const other = side ? i + 1 : i - 1;
            reach[i][side] += take;
            zone[i] += take;
            if (other >= 0 && other < widths.length) zone[other] -= take;
        }
    }
    return reach.map(([left, right]) => [Math.round(left), Math.round(right)]);
}

/** 長按開了書籍資料，手指放開那一下會落在彈窗的遮罩上，不擋掉就馬上又關掉 */
function swallowReleaseClick() {
    const stop = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
    const done = () => window.setTimeout(() => window.removeEventListener("click", stop, true), 80);
    window.addEventListener("click", stop, true);
    window.addEventListener("pointerup", done, { once: true, capture: true });
    window.addEventListener("pointercancel", done, { once: true, capture: true });
}

export function ReadingShelf({ active, takenId, onOpenBook: openBook, onClose, appearance, backgroundUrl, onSaveAppearance }: Props) {
    const night = useNight();
    const [books, setBooks] = useState<Book[]>([]);
    const [progressMap, setProgressMap] = useState<Record<string, {
        chapterIndex: number;
        total: number;
        hasProgress: boolean;
        /** 進度沒讀到，不是沒看過 */
        failed?: boolean;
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
    const [progressReady, setProgressReady] = useState(false);
    const [managing, setManaging] = useState(false);
    const [infoId, setInfoId] = useState<string | null>(null);
    const [shelfSize, setShelfSize] = useState({ width: 0, height: 0, room: 0, bookRoom: 0, top: 0 });
    const [shelfPage, setShelfPage] = useState(0);
    const rowRef = useRef<HTMLDivElement>(null);
    const rulerRef = useRef<HTMLSpanElement>(null);
    const pressRef = useRef<{ timer: number; x: number; y: number; held: boolean } | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const deletingRef = useRef(false);

    useLayoutEffect(() => {
        const row = rowRef.current;
        if (!row) return;
        const page = row.closest<HTMLElement>("[data-shelf-wall]");
        if (!page) return;
        const measure = () => {
            const zoom = page.getBoundingClientRect().width / page.clientWidth || 1;
            const top = (row.getBoundingClientRect().top - page.getBoundingClientRect().top) / zoom;
            const next = { width: row.clientWidth, height: page.clientHeight, room: row.clientHeight - 6, bookRoom: rulerRef.current?.offsetHeight ?? 0, top };
            setShelfSize(prev => prev.width === next.width && prev.height === next.height && prev.room === next.room && prev.bookRoom === next.bookRoom && prev.top === next.top ? prev : next);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(row);
        observer.observe(page);
        return () => observer.disconnect();
    }, []);

    const onOpenBook = (book: Book) => {
        setInfoId(null);
        setManaging(false);
        openBook(book);
    };

    const persistImportDiagnostic = (payload: ImportDiagnostic | null) => {
        if (typeof window === "undefined") return;
        if (!payload) {
            kvRemove(IMPORT_DIAG_KEY);
            return;
        }
        kvSet(IMPORT_DIAG_KEY, JSON.stringify(payload));
    };

    useEffect(() => {
        if (!active) return;
        let stale = false;
        const allBooks = loadBooks();
        setBooks(allBooks);
        (async () => {
            const map: typeof progressMap = {};
            for (const b of allBooks) {
                let failed = false;
                const p = await loadProgress(b.id).catch(() => { failed = true; return null; });
                map[b.id] = {
                    chapterIndex: p?.chapterIndex ?? 0,
                    total: b.totalChapters,
                    hasProgress: !!p,
                    failed,
                    lastReadAt: p?.lastReadAt,
                    fraction: p?.progressFraction,
                    current: p?.progressCurrent,
                    pageTotal: p?.progressTotal,
                    scope: p?.progressScope,
                };
            }
            // 讀書回來又讀了一次，先前那次慢到的不算
            if (stale) return;
            setProgressMap(map);
            setProgressReady(true);
        })();
        return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active]);

    useEffect(() => {
        if (typeof window === "undefined") return;
        try {
            const raw = kvGet(IMPORT_DIAG_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw) as ImportDiagnostic;
            if (!saved?.stage || !saved?.updatedAt) return;

            const timeLabel = new Date(saved.updatedAt).toLocaleString("zh-TW");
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

    const keyword = search.trim().toLowerCase();
    const filteredBooks = keyword
        ? books.filter(b => b.title.toLowerCase().includes(keyword) || b.author?.toLowerCase().includes(keyword))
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
            let parsed: ParsedBook & { totalPages?: number };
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

            if (format !== "pdf" && !parsed.chapters.some(chapter => chapter.paragraphs.some(text => text.trim()))) throw new Error(NO_TEXT_IN_BOOK);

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
            // 內容沒存成就把書目一起拿掉，不留一本打不開的
            await saveChapters(bookId, chapters).catch(async (saveErr) => {
                await deleteBook(bookId).catch(() => {});
                setBooks(loadBooks());
                throw saveErr;
            });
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
        if (deletingRef.current) return;
        const count = await countBookNotes(bookId).catch(() => null);
        const along = count ? [count.marks ? `自己的 ${count.marks} 則書籤、劃線和批註` : "", count.notes ? `角色寫的 ${count.notes} 則批註` : ""].filter(Boolean) : ["自己的書籤、劃線和批註", "角色寫的批註"];
        if (deletingRef.current || !confirm(along.length ? `確定刪除這本書嗎？\n${along.join("、")}會一起刪掉，無法復原。` : "確定刪除這本書嗎？")) return;
        deletingRef.current = true;
        try {
            await deleteBook(bookId);
        } catch (err) {
            if (!(err instanceof Error && err.name === "RawFileLeftError")) {
                alert("這本書沒有刪掉，再試一次");
                return;
            }
            alert("書刪掉了，但 PDF 原始檔案還留在手機裡。到設定的「儲存空間佔用」清理「閱讀原始檔案」就會清掉。");
        } finally {
            deletingRef.current = false;
        }
        const rest = loadBooks();
        setBooks(rest);
        setInfoId(null);
        if (rest.length === 0) setManaging(false);
    };

    const recent = search.trim() ? undefined : books.reduce<Book | undefined>((latest, book) => {
        const time = progressMap[book.id]?.lastReadAt;
        if (!time || !Number.isFinite(Date.parse(time))) return latest;
        return !latest || Date.parse(time) > Date.parse(progressMap[latest.id].lastReadAt ?? "") ? book : latest;
    }, undefined);
    const shelfBooks = arrangeBooks(filteredBooks);

    const searching = Boolean(search.trim());
    const infoBook = infoId ? books.find(book => book.id === infoId) : undefined;

    const readState = (book: Book) => {
        const prog = progressMap[book.id];
        if (!prog?.hasProgress) return null;
        const fallbackFraction = prog.total > 0 ? Math.min(1, Math.max(0, (prog.chapterIndex + 1) / prog.total)) : 0;
        const pct = Math.round(Math.min(1, Math.max(0, prog.fraction ?? fallbackFraction)) * 100);
        const chapter = Math.max(1, prog.chapterIndex + 1);
        const meta = prog.scope === "book" && prog.current && prog.pageTotal
            ? `${prog.current}/${prog.pageTotal}`
            : prog.current && prog.pageTotal
                ? `第 ${chapter} 章 · ${prog.current}/${prog.pageTotal}`
                : `第 ${chapter}/${Math.max(1, prog.total)} 章`;
        return { pct, meta, short: prog.scope !== "book" && !prog.current ? `第 ${chapter} 章` : meta };
    };

    // 一次滑一整層，書不會被左右切掉；最後一層靠著書擋
    const tallest = tallestBook(shelfSize.width, Math.min(shelfSize.room, shelfSize.bookRoom));
    const SIDE = 18;
    const sizes = new Map(shelfBooks.map(book => {
        const { tall, ratio } = bookBuild(book.title);
        const height = Math.round(tallest * tall);
        return [book.id, { height, width: Math.round(height * ratio) }] as const;
    }));
    const widthOf = (page: Book[]) => page.reduce((sum, book) => sum + (sizes.get(book.id)?.width ?? 0), 0);
    const pages: Book[][] = [];
    let used = 0;
    for (const book of tallest > 0 ? shelfBooks : []) {
        const width = sizes.get(book.id)?.width ?? 0;
        if (!pages.length || used + width > shelfSize.width - SIDE * 2) { pages.push([]); used = 0; }
        pages[pages.length - 1].push(book);
        used += width;
    }
    const bookend = { height: Math.round(tallest * 0.36), width: Math.round(tallest * 0.36 * BOOKEND_ART.ratio) };
    // 夜晚的設計圖沒有書擋，書自己站在正中間
    const showBookend = !night && pages.length > 0 && used + bookend.width <= shelfSize.width - SIDE * 2;
    const spotAt = (left: number, size: { width: number; height: number }) =>
        wallSpot(shelfSize, { left, top: shelfSize.top + shelfSize.room - size.height, ...size });

    // 放進新書：新的從上面放下來、其他讓位；拿掉一本：其他靠攏。翻頁、搜尋、重進都不播
    const places = new Map<string, number>();
    pages.forEach((page, index) => {
        let left = index * shelfSize.width + (shelfSize.width - widthOf(page) - (showBookend && index === pages.length - 1 ? bookend.width : 0)) / 2;
        for (const book of page) { places.set(book.id, left); left += sizes.get(book.id)?.width ?? 0; }
    });
    const placesRef = useRef<{ books: Book[]; places: Map<string, number> } | null>(null);
    useLayoutEffect(() => {
        const before = placesRef.current;
        const row = rowRef.current;
        if (!progressReady || searching || !row) return;
        placesRef.current = { books, places };
        if (!before || before.books === books || !active || prefersStill(row)) return;
        const added = books.filter(book => !before.places.has(book.id));
        const gone = before.places.size + added.length - books.length;
        if (added.length + gone !== 1) return;
        if (added[0]) {
            const tier = row.querySelector<HTMLElement>(`[data-book="${CSS.escape(added[0].id)}"]`)?.closest<HTMLElement>("[data-shelf-page]");
            if (tier) row.scrollLeft = tier.offsetLeft;
        }
        row.querySelectorAll<HTMLElement>("[data-book]").forEach(element => {
            const id = element.dataset.book ?? "";
            const now = places.get(id) ?? 0, was = before.places.get(id);
            if (was === undefined) {
                element.animate([{ opacity: 0, transform: "translateY(-54px)" }, { offset: 0.35, opacity: 1 }, { transform: "none" }], { duration: 460, delay: 140, easing: "cubic-bezier(.3,.7,.3,1)", fill: "backwards" });
            } else if (Math.abs(was - now) > 0.5 && Math.abs(was - now) < shelfSize.width) {
                element.animate([{ transform: `translateX(${was - now}px)` }, { transform: "none" }], { duration: 340, easing: "cubic-bezier(.215,.61,.355,1)" });
            }
        });
    // 只看藏書有沒有增減
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [books, progressReady, searching, shelfSize.width]);

    // 眼前這層的封面和翻開的書先抓好，點下去才不會先看到色塊
    const covers = [...new Set((pages[shelfPage] ?? []).map(book => bookBuild(book.title).art.cover.src))].join(" ");
    useEffect(() => {
        if (!covers) return;
        const timer = window.setTimeout(() => [OPEN_BOOK_ART, ...covers.split(" ")].forEach(src => { new Image().src = src; }), 300);
        return () => window.clearTimeout(timer);
    }, [covers]);

    const releasePress = () => { if (pressRef.current) window.clearTimeout(pressRef.current.timer); };
    const bookButton = (book: Book, left: number, reach: [number, number]) => {
        const state = readState(book);
        const size = sizes.get(book.id) ?? { width: 0, height: 0 };
        return (
            <button key={book.id} type="button" className={styles.book} data-book={book.id} data-taken={book.id === takenId ? "" : undefined}
                style={{ ...size, zIndex: Math.max(1, 99 - size.width), "--reach-left": reach[0], "--reach-right": reach[1] } as React.CSSProperties}
                aria-label={managing ? `整理《${book.title}》` : `閱讀《${book.title}》${state ? `，已讀 ${state.pct}%` : ""}`}
                onPointerDown={(e) => {
                    releasePress();
                    const press = { timer: 0, x: e.clientX, y: e.clientY, held: false };
                    press.timer = window.setTimeout(() => { press.held = true; swallowReleaseClick(); setInfoId(book.id); }, 480);
                    pressRef.current = press;
                }}
                onPointerMove={(e) => { const press = pressRef.current; if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 8) releasePress(); }}
                onPointerUp={releasePress}
                onPointerCancel={releasePress}
                onPointerLeave={releasePress}
                onContextMenu={(e) => { e.preventDefault(); releasePress(); if (pressRef.current) pressRef.current.held = true; setInfoId(book.id); }}
                onClick={(e) => {
                    // 長按已經打開書籍資料，放開手不要再開書；鍵盤觸發（detail 0）不受影響
                    if (e.detail > 0 && pressRef.current?.held) return;
                    if (managing) setInfoId(book.id); else onOpenBook(book);
                }}>
                <BookSpine book={book} spot={spotAt(left, size)} />
                {managing && <span className={styles.badge} aria-hidden="true"><Ellipsis size={15} /></span>}
            </button>
        );
    };
    const progressBar = (pct: number) => (
        <span className={styles.progress}>
            <span className={styles.track} role="progressbar" aria-label="閱讀進度" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ transform: `scaleX(${pct / 100})` }} />
            </span>
            <span>{pct}%</span>
        </span>
    );
    const recentState = recent ? readState(recent) : null;
    const infoState = infoBook ? readState(infoBook) : null;

    return (
        <div className={`reading-app-surface absolute inset-0 z-[100] ${styles.shelf}`}>
            <div className={styles.page} data-shelf-wall=""><span ref={rulerRef} className={styles.ruler} aria-hidden="true" /><PageShell
                title="書架"
                onBack={onClose}
                rightAction={<span className={styles.actions}>
                    <button type="button" onClick={() => setShowInteractionDialog(true)} aria-label="閱讀設定"><Settings size={21} strokeWidth={1.6} /></button>
                    <button type="button" onClick={() => setShowAppearanceDialog(true)} aria-label="閱讀外觀"><Palette size={21} strokeWidth={1.6} /></button>
                    <button type="button" aria-label="匯入書籍" disabled={importing} onClick={() => fileRef.current?.click()}><Plus size={23} strokeWidth={1.5} /></button>
                </span>}
            >
                <input ref={fileRef} type="file" accept=".txt,.epub,.pdf" onChange={handleFileUpload} className="hidden" disabled={importing} />

                <label className={styles.search}>
                    <Search size={17} strokeWidth={1.3} aria-hidden="true" />
                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="搜尋書籍" aria-label="搜尋書籍" />
                </label>

                <section className={styles.stage} aria-label="書架">
                    <div ref={rowRef} className={styles.row} data-shelf-row="" onScroll={(e) => setShelfPage(Math.round(e.currentTarget.scrollLeft / Math.max(1, e.currentTarget.clientWidth)))}>
                        {progressReady && pages.map((page, index) => {
                            const withBookend = showBookend && index === pages.length - 1;
                            let left = (shelfSize.width - widthOf(page) - (withBookend ? bookend.width : 0)) / 2;
                            const reaches = touchZones(page.map(book => sizes.get(book.id)?.width ?? 0), left);
                            let edge = left;
                            const blocks: ShadeBlock[] = page.map(book => {
                                const size = sizes.get(book.id) ?? { width: 0, height: 0 };
                                const block = { id: book.id, left: edge, ...size, away: book.id === takenId };
                                edge += size.width;
                                return block;
                            });
                            if (withBookend) blocks.push({ id: "bookend", left: edge, width: bookend.width, height: bookend.height, away: false, round: true });
                            return (
                            <div key={index} className={styles.tier} data-shelf-page="">
                                <ShelfShade night={night} blocks={blocks} width={shelfSize.width} height={shelfSize.room} />
                                {page.map((book, i) => { const at = left; left += sizes.get(book.id)?.width ?? 0; return bookButton(book, at, reaches[i]); })}
                                {withBookend && (
                                    <span className={styles.bookend} style={bookend} aria-hidden="true"><ArtPiece piece={BOOKEND_ART} spot={spotAt(left, bookend)} /></span>
                                )}
                            </div>
                            );
                        })}
                    </div>
                    {pages.length > 1 && <span className={styles.dots} aria-hidden="true">{pages.map((page, index) => <i key={page[0].id} data-on={index === Math.min(shelfPage, pages.length - 1) ? "" : undefined} />)}</span>}
                </section>

                {progressReady && (
                    <div className={styles.below}>
                        {searching && <h2 className={styles.label}>{shelfBooks.length > 0 ? `搜尋結果 · ${shelfBooks.length}` : "沒有符合的書籍"}</h2>}
                        {recent && recentState && (
                            <section className={styles.recent}>
                                <h2><Bookmark size={17} strokeWidth={1.3} />最近閱讀</h2>
                                <div className={styles.recentBody}>
                                    <div>
                                        <strong>{recent.title}</strong>
                                        <span>{recentState.short}</span>
                                        {progressBar(recentState.pct)}
                                    </div>
                                    <button type="button" className={styles.pill} onClick={() => onOpenBook(recent)}><span>繼續閱讀<ChevronRight size={14} strokeWidth={1.2} /></span></button>
                                </div>
                            </section>
                        )}
                        <div className={styles.tools}>
                            <button type="button" disabled={importing} onClick={() => fileRef.current?.click()}><Plus size={19} strokeWidth={1.25} />{books.length === 0 ? "放第一本書" : "匯入書籍"}</button>
                            {books.length > 0 && <button type="button" className={styles.manage} aria-pressed={managing} onClick={() => setManaging(on => !on)}>{managing ? "完成" : "整理"}</button>}
                        </div>
                        {books.length > 0 && <p className={styles.count}>共 {books.length} 本書籍</p>}
                    </div>
                )}
            </PageShell></div>

            {importing && <div role="status" className={styles.importing}>{importStatus ?? "正在匯入…"}</div>}

            {importError && (
                <div className="modal-overlay" data-ui="modal" onClick={dismissImportError}>
                    <div className={`modal-dialog ${styles.importError}`} data-ui="modal-dialog" role="alertdialog" aria-label="匯入失敗" onClick={(e) => e.stopPropagation()}>
                        <button type="button" className={styles.importClose} onClick={dismissImportError} aria-label="關閉"><X size={18} strokeWidth={1.6} /></button>
                        <small>IMPORT ERROR</small>
                        <h3 className="modal-title">匯入失敗</h3>
                        <p>{importError.summary}</p>
                        {importError.detail && <pre>{importError.detail}</pre>}
                        <button type="button" className="ui-btn ui-btn-primary" onClick={dismissImportError}>知道了</button>
                    </div>
                </div>
            )}

            {infoBook && (
                <BottomSheet title="書籍資料" onClose={() => setInfoId(null)}>
                    <div className={styles.info}>
                        <div className={styles.infoCover} style={{ aspectRatio: bookBuild(infoBook.title).art.cover.ratio }}><BookCover book={infoBook} shadow /></div>
                        <div>
                            <strong>{infoBook.title}</strong>
                            {infoBook.author && <span>{infoBook.author}</span>}
                            <span>{infoBook.format.toUpperCase()} · {infoBook.totalChapters} 章</span>
                            <span>{infoState ? infoState.meta : progressMap[infoBook.id]?.failed ? "進度暫時讀不到" : "未開始閱讀"}</span>
                            {infoState && progressBar(infoState.pct)}
                        </div>
                    </div>
                    <div className={styles.infoActions}>
                        <button type="button" className="ui-btn ui-btn-danger" aria-label={`刪除《${infoBook.title}》`} onClick={() => void handleDelete(infoBook.id)}><Trash2 size={16} strokeWidth={1.6} />刪除</button>
                        <button type="button" className="ui-btn ui-btn-primary" onClick={() => onOpenBook(infoBook)}>{infoState || progressMap[infoBook.id]?.failed ? "繼續閱讀" : "開始閱讀"}</button>
                    </div>
                </BottomSheet>
            )}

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
