"use client";

import { startTransition, useState, useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { hydrateReadingStorage } from "@/lib/reading-storage";
import { ReadingShelf } from "./reading-shelf";
import { ReadingViewer } from "./reading-viewer";
import { BookFlight, prefersStill, type FlightRect } from "./reading-book-flight";
import { PanelExit } from "./reading-panel-exit";
import { toneOf } from "@/lib/own-ink";
import { useReadingPhoto } from "./reading-photo";
import { wallSpot } from "./reading-book";
import bookStyles from "./reading-book.module.css";
import shelfStyles from "./reading-shelf.module.css";
import chromeStyles from "./reading-chrome.module.css";
import type { Book } from "@/lib/reading-types";
import {
    DEFAULT_READING_APPEARANCE,
    isDefaultReadingTextColor,
    loadReadingAppearance,
    loadReadingBackground,
    loadReadingCustomFont,
    resolveReadingFontFamily,
    saveReadingAppearance,
    saveReadingBackground,
    saveReadingCustomFont,
    type ReadingAppearance,
} from "@/lib/reading-appearance";

type Props = { onClose: () => void };

export default function ReadingApp({ onClose }: Props) {
    const [ready, setReady] = useState(false);
    const [activeBook, setActiveBook] = useState<Book | null>(null);
    const [appearance, setAppearance] = useState<ReadingAppearance>(DEFAULT_READING_APPEARANCE);
    const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);
    const [customFontFamily, setCustomFontFamily] = useState<string | undefined>(undefined);
    /** 書正在下架或放回 */
    const [flight, setFlight] = useState<{ book: Book; from: FlightRect; closing: boolean } | null>(null);
    const rootRef = useRef<HTMLDivElement>(null);
    const shelfRef = useRef<HTMLDivElement>(null);
    const viewerRef = useRef<HTMLDivElement>(null);
    const fadeRef = useRef(false);
    // Keep track of the last opened book so viewer stays mounted
    const lastBookRef = useRef<Book | null>(null);
    const backgroundUrlRef = useRef<string | null>(null);
    const customFontUrlRef = useRef<string | null>(null);
    if (activeBook) lastBookRef.current = activeBook;

    const updateBackgroundUrl = (nextUrl: string | null) => {
        if (backgroundUrlRef.current && backgroundUrlRef.current !== nextUrl) {
            URL.revokeObjectURL(backgroundUrlRef.current);
        }
        backgroundUrlRef.current = nextUrl;
        setBackgroundUrl(nextUrl);
    };

    const loadCustomFontFace = async (blob: Blob | null) => {
        if (customFontUrlRef.current) {
            URL.revokeObjectURL(customFontUrlRef.current);
            customFontUrlRef.current = null;
        }
        setCustomFontFamily(undefined);
        if (!blob) return;

        const url = URL.createObjectURL(blob);
        customFontUrlRef.current = url;
        const familyName = `AIVirtualPhoneReadingFont_${Date.now()}`;

        try {
            const face = new FontFace(familyName, `url("${url}")`);
            await face.load();
            document.fonts.add(face);
            setCustomFontFamily(`"${familyName}"`);
        } catch {
            setCustomFontFamily(undefined);
        }
    };

    useEffect(() => {
        hydrateReadingStorage().then(() => setReady(true));
        setAppearance(loadReadingAppearance());
        void loadReadingBackground().then((blob) => {
            updateBackgroundUrl(blob ? URL.createObjectURL(blob) : null);
        });
        void loadReadingCustomFont().then((blob) => {
            void loadCustomFontFace(blob);
        });
        return () => {
            if (backgroundUrlRef.current) URL.revokeObjectURL(backgroundUrlRef.current);
            if (customFontUrlRef.current) URL.revokeObjectURL(customFontUrlRef.current);
        };
    }, []);

    // 減少動態時不飛書，只淡入
    useLayoutEffect(() => {
        if (!fadeRef.current) return;
        fadeRef.current = false;
        // 淡入淡出時書架留在底下，兩層中間才不會透出後面的底色
        const timing = { duration: 180, easing: "ease-out" };
        shelfRef.current?.animate([{ visibility: "visible" }, { visibility: "visible" }], timing);
        viewerRef.current?.animate([{ visibility: "visible", zIndex: 150 }, { visibility: "visible", zIndex: 150 }], timing);
        viewerRef.current?.animate(activeBook ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], timing);
    }, [activeBook]);

    const handleSaveAppearance = async (
        nextAppearance: ReadingAppearance,
        options: { backgroundFile: File | null; clearBackground: boolean; customFontFile: File | null; clearCustomFont: boolean },
    ) => {
        const normalized = saveReadingAppearance(nextAppearance);
        setAppearance(normalized);

        if (options.clearBackground) {
            await saveReadingBackground(null);
            updateBackgroundUrl(null);
            return;
        }

        if (options.backgroundFile) {
            await saveReadingBackground(options.backgroundFile);
            updateBackgroundUrl(URL.createObjectURL(options.backgroundFile));
        }

        if (options.clearCustomFont) {
            await saveReadingCustomFont(null);
            await loadCustomFontFace(null);
            return;
        }

        if (options.customFontFile) {
            await saveReadingCustomFont(options.customFontFile);
            await loadCustomFontFace(options.customFontFile);
        }
    };

    const defaultInk = isDefaultReadingTextColor(appearance.textColor);
    const photo = useReadingPhoto(backgroundUrl, rootRef, ready);
    // 選過文字顏色就照使用者的，圖也不加玻璃，只在字後面墊一圈暈
    const pagePhoto = defaultInk ? photo : null;
    const ownInkHalo = photo && !defaultInk ? {
        "--own-ink-halo": toneOf(appearance.textColor) === "light" ? "rgb(8 10 14 / .8)" : "rgb(255 255 255 / .8)",
        "--reading-bg-image": `url("${backgroundUrl}")`,
    } as CSSProperties : undefined;
    const appearanceStyle = {
        ["--reading-font-family" as "--reading-font-family"]: resolveReadingFontFamily(appearance.fontFamily, customFontFamily),
        ["--reading-font-size" as "--reading-font-size"]: `${appearance.fontSize}px`,
        // 沒選過顏色就不寫死，交給 .reading-default-ink 依深淺決定
        ...(defaultInk ? {} : { ["--reading-text-color" as "--reading-text-color"]: appearance.textColor }),
        ["--reading-line-height" as "--reading-line-height"]: String(appearance.lineHeight),
        ["--reading-writing-mode" as "--reading-writing-mode"]: appearance.writingMode === "vertical" ? "vertical-rl" : "horizontal-tb",
    } as CSSProperties;
    /** 書脊在這個 App 裡的位置；不在架上（搜尋濾掉、已刪）就回 null */
    const findSpine = (bookId: string): FlightRect | null => {
        const root = rootRef.current;
        const spine = shelfRef.current?.querySelector<HTMLElement>(`[data-book="${CSS.escape(bookId)}"]`);
        if (!root || !spine) return null;
        const tier = spine.closest<HTMLElement>("[data-shelf-page]");
        const row = spine.closest<HTMLElement>("[data-shelf-row]");
        if (tier && row) row.scrollLeft = tier.offsetLeft;
        const base = root.getBoundingClientRect(), box = spine.getBoundingClientRect();
        const zoom = base.width / root.clientWidth || 1;
        const rect = { left: (box.left - base.left) / zoom, top: (box.top - base.top) / zoom, width: box.width / zoom, height: box.height / zoom };
        return { ...rect, spot: wallSpot({ width: root.clientWidth, height: root.clientHeight }, rect) };
    };
    const openBook = (book: Book) => {
        if (flight || activeBook) return;
        const from = prefersStill(rootRef.current) ? null : findSpine(book.id);
        if (!from) {
            fadeRef.current = true;
            setActiveBook(book);
            return;
        }
        // 先讓書動起來，下一格才開始載入內文，點下去不會頓
        setFlight({ book, from, closing: false });
        requestAnimationFrame(() => requestAnimationFrame(() => startTransition(() => setActiveBook(book))));
    };
    const closeBook = () => {
        if (flight || !activeBook) return;
        const from = prefersStill(rootRef.current) ? null : findSpine(activeBook.id);
        if (from) setFlight({ book: activeBook, from, closing: true });
        else fadeRef.current = true;
        setActiveBook(null);
    };

    if (!ready) return <div className={`reading-app-surface absolute inset-0 z-[100] flex items-center justify-center ${shelfStyles.shelf}`} role="status"><span className={shelfStyles.loading}>載入中…</span></div>;

    return (
        <div ref={rootRef} className={`absolute inset-0 ${chromeStyles.chrome}${defaultInk ? " reading-default-ink" : ""}`} style={appearanceStyle}>
            <div ref={shelfRef} className={bookStyles.layer} data-away={activeBook && !flight ? "" : undefined}>
                <ReadingShelf
                    active={!activeBook}
                    takenId={flight?.book.id ?? activeBook?.id}
                    onOpenBook={openBook}
                    onClose={onClose}
                    appearance={appearance}
                    backgroundUrl={backgroundUrl}
                    onSaveAppearance={handleSaveAppearance}
                />
            </div>
            {/* 自己選的背景圖只給這一層，書架永遠是原本的牆 */}
            <div ref={viewerRef} className={`${bookStyles.layer}${backgroundUrl ? " reading-on-image" : ""}`} data-away={activeBook || flight ? undefined : ""} data-flight={flight ? "" : undefined} data-photo-ink={pagePhoto?.tone} data-own-ink={ownInkHalo ? "" : undefined} data-vertical={appearance.writingMode === "vertical" ? "" : undefined} style={pagePhoto?.page ?? ownInkHalo} aria-hidden={!activeBook}>
                {lastBookRef.current && (
                    <ReadingViewer book={lastBookRef.current} onBack={closeBook} writingMode={appearance.writingMode} />
                )}
            </div>
            <PanelExit root={rootRef} />
            {flight && (
                <BookFlight key={`${flight.book.id}-${flight.closing}`} book={flight.book} from={flight.from} closing={flight.closing} tint={defaultInk ? photo?.pageMean : photo?.mean}
                    viewer={() => viewerRef.current} onDone={() => { if (!flight.closing) setActiveBook(flight.book); setFlight(null); }} />
            )}
        </div>
    );
}
