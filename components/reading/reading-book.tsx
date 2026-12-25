"use client";

import type { ReactNode } from "react";
import type { Book } from "@/lib/reading-types";
import styles from "./reading-shelf.module.css";

const CLOTHS = ["pine", "mist", "sea", "ink", "sage", "stone"] as const;
const MARKS = ["waves", "hills", "star", "moon", "sprig"] as const;

/** 同一個書名永遠是同一塊布、同一個燙金圖案（起始值挑過，分布平均就好）。 */
export function bookLook(title: string) {
    let hash = 28155;
    for (const char of title.trim()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619) >>> 0;
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507) >>> 0;
    hash = (hash ^ (hash >>> 13)) >>> 0;
    return { cloth: CLOTHS[hash % CLOTHS.length], mark: MARKS[(hash >>> 7) % MARKS.length], build: (hash >>> 12) % 3 };
}

const MARK_ART: Record<(typeof MARKS)[number], ReactNode> = {
    waves: <svg viewBox="0 0 104 16"><path d="M1 11C18 10 25 1 42 2s25 12 40 11 14-7 21-7M8 15c15 0 24-7 36-6s20 7 33 6 19-8 26-9" /></svg>,
    hills: <svg viewBox="0 0 100 42" preserveAspectRatio="none"><path d="M0 16c24-1 36 6 55-5S82 2 100 5M0 24c22-1 40 9 66 4s22-3 34 1M0 40c25 0 36-6 52-11" /></svg>,
    star: <svg viewBox="0 0 32 32"><path d="M16 1c.6 10 1.4 13.5 2 14s4 1 13 1c-9 .6-12.5 .8-13 1.4S16.6 21 16 31c-.6-10-1-13-1.5-13.6S10 16.6 1 16c9-.2 12.9-.4 13.5-1S15.4 11 16 1Z" fill="currentColor" stroke="none" /><path d="m11 11 2.5 2.5M21 11l-2.5 2.5M11 21l2.5-2.5M21 21l-2.5-2.5" /></svg>,
    moon: <svg viewBox="0 0 32 32"><path d="M21 4a12.5 12.5 0 1 0 6.5 18A11 11 0 0 1 21 4Z" /><path d="M26.5 8v4M24.5 10h4" /></svg>,
    sprig: <svg viewBox="0 0 32 44"><path d="M16 43C15 30 15 16 17 2M16 34c-6 0-9-3-10-8 6 0 9 3 10 8ZM16 27c6 0 9-3 10-8-6 0-9 3-10 8ZM16 20c-5 0-8-3-8-7 5 0 7 3 8 7ZM17 13c4 0 6-3 6-6-4 0-6 3-6 6Z" /></svg>,
};

/** 一本布面書：布紋、書脊、燙金書名、緞帶。書名長就縮一級字，太長才收掉圖案。 */
export function ClothBook({ book, size }: { book: Pick<Book, "title">; size: "lg" | "md" | "sm" | "xs" }) {
    const { cloth, mark } = bookLook(book.title);
    // 半形字約佔半格
    const length = [...book.title].reduce((sum, char) => sum + (char.charCodeAt(0) < 256 ? 0.55 : 1), 0);
    const room = size === "lg" ? 12 : size === "md" ? 8 : 6;
    return (
        <span className={styles.volume} data-cloth={cloth} data-size={size} aria-hidden="true">
            <span className={styles.cover}>
                <span className={styles.foil} data-length={length > room * 1.8 ? "long" : length > room * 0.7 ? "medium" : "short"}>{book.title}</span>
                {size !== "xs" && length <= room && <span className={styles.mark} data-mark={mark}>{MARK_ART[mark]}</span>}
            </span>
            <span className={styles.ribbon} />
        </span>
    );
}
