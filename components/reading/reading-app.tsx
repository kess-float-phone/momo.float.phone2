"use client";

import { useState, useEffect, useRef, type CSSProperties } from "react";
import { hydrateReadingStorage } from "@/lib/reading-storage";
import { ReadingShelf } from "./reading-shelf";
import { ReadingViewer } from "./reading-viewer";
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
    const appearanceStyle = {
        ["--reading-font-family" as "--reading-font-family"]: resolveReadingFontFamily(appearance.fontFamily, customFontFamily),
        ["--reading-font-size" as "--reading-font-size"]: `${appearance.fontSize}px`,
        // 沒選過顏色就不寫死，交給 .reading-default-ink 依深淺決定
        ...(defaultInk ? {} : { ["--reading-text-color" as "--reading-text-color"]: appearance.textColor }),
        ["--reading-line-height" as "--reading-line-height"]: String(appearance.lineHeight),
        ["--reading-bg-image" as "--reading-bg-image"]: backgroundUrl ? `url("${backgroundUrl}")` : "none",
        ["--reading-writing-mode" as "--reading-writing-mode"]: appearance.writingMode === "vertical" ? "vertical-rl" : "horizontal-tb",
    } as CSSProperties;
    const hiddenViewerStyle = {
        position: "absolute",
        inset: 0,
        visibility: "hidden",
        pointerEvents: "none",
    } as CSSProperties;

    if (!ready) return <div className={`reading-app-surface absolute inset-0 z-[100] flex items-center justify-center ${shelfStyles.shelf}`} role="status"><span className={shelfStyles.loading}>載入中…</span></div>;

    return (
        <div className={`absolute inset-0 ${chromeStyles.chrome}${defaultInk ? " reading-default-ink" : ""}${backgroundUrl ? " reading-on-image" : ""}`} style={appearanceStyle}>
            {!activeBook && (
                <ReadingShelf
                    onOpenBook={setActiveBook}
                    onClose={onClose}
                    appearance={appearance}
                    backgroundUrl={backgroundUrl}
                    onSaveAppearance={handleSaveAppearance}
                />
            )}
            {lastBookRef.current && (
                <div className={activeBook ? "reading-book-open" : undefined} style={activeBook ? undefined : hiddenViewerStyle} aria-hidden={!activeBook}>
                    <ReadingViewer book={lastBookRef.current} onBack={() => setActiveBook(null)} writingMode={appearance.writingMode} />
                </div>
            )}
        </div>
    );
}
