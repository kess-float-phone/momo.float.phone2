// lib/reading-types.ts — Type definitions for the Reading (閱讀) feature.

import type { ReadingSpot } from "./reading-spot";

export type Book = {
    id: string;
    title: string;
    author?: string;
    format: "txt" | "epub" | "pdf";
    totalChapters: number;
    createdAt: string;
};

/** EPUB 註腳/註釋：錨點在某段落的字元位置，點選彈浮窗顯示 text */
export type ChapterFootnote = {
    paragraphIndex: number;
    /** 錨點在該段落文字中的字元 offset（註釋標記應插入的位置） */
    offset: number;
    /** 顯示標籤，如 "1"、"[1]"、"注1" */
    label: string;
    text: string;
};

export type BookChapter = {
    id: string;
    bookId: string;
    index: number;
    title: string;
    paragraphs: string[];
    /** EPUB only: 註腳/註釋對應關係 */
    footnotes?: ChapterFootnote[];
    /** PDF only: synthetic page chunk start (1-based) */
    pageStart?: number;
    /** PDF only: synthetic page chunk end (1-based) */
    pageEnd?: number;
    /** PDF only: page number (1-based) for each paragraph */
    paragraphPages?: number[];
    /** PDF only: vertical position (0-1 ratio) within page for each paragraph */
    paragraphYPositions?: number[];
};

export type ReadingProgress = {
    bookId: string;
    chapterIndex: number;
    scrollPosition: number;
    companionCharacterId?: string;
    progressFraction?: number;
    progressCurrent?: number;
    progressTotal?: number;
    progressScope?: "book" | "chapter";
    /** 儲存進度時的閱讀模式；滾動模式下 scrollPosition 存的是章節內滾動比例(0-1) */
    readingMode?: "page" | "scroll";
    /** 豎排的比例是在批註紙條跟著內容高低之後存的；沒有這個的是舊排法，開書時換算 */
    shortSlips?: boolean;
    /** 讀到哪一段的哪個字；換過字的大小、行距、直橫排後照這個找回原處。舊進度沒有 */
    spot?: ReadingSpot;
    /** 每一章讀到第幾段（從 0 起）；角色寫在後面的批註先遮著。舊進度沒有，照現在的位置算 */
    read?: Record<number, number>;
    lastReadAt: string;
};

export type ReadingAnnotation = {
    id: string;
    bookId: string;
    chapterIndex: number;
    paragraphIndex: number;
    characterId: string;
    characterName: string;
    content: string;
    createdAt: string;
    /** 單獨陪讀時寫的，那次看得到兩個人私下的事：只有她和寫的這位看得到，別的角色、給大家看的批註都讀不到 */
    private?: true;
};

/** 她自己的劃線、批註、書籤 */
export type ReadingMark = {
    id: string;
    bookId: string;
    kind: "text" | "bookmark";
    chapterIndex: number;
    paragraphIndex: number;
    /** 段落裡第幾個字到第幾個字（不含）；書籤只用 start */
    start: number;
    end: number;
    /** 當時那段原文，用來核對位置；書籤存那段開頭幾個字 */
    quote: string;
    /** 劃線的顏色；只寫批註、沒有劃線就沒有 */
    color?: ReadingMarkColor;
    /** 她寫的批註；只有劃線就沒有 */
    content?: string;
    /** PDF 書籤夾在第幾頁（從 1 起） */
    pdfPage?: number;
    createdAt: string;
    updatedAt?: string;
};
export type ReadingMarkColor = "apricot" | "sage" | "sky" | "rose";

/** 她刪過角色批註的段落：自動批註不再補寫 */
export type ReadingNoteSkip = { id: string; bookId: string; chapterIndex: number; paragraphIndex: number; at: string };
