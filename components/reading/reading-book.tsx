"use client";

import type { CSSProperties } from "react";
import type { Book } from "@/lib/reading-types";
import { bookBuild, spineTitle, type Piece } from "./reading-book-art";
import styles from "./reading-book.module.css";

type BookLike = Pick<Book, "id" | "title">;

/** 一張有透明邊的圖，讓實體剛好填滿外框；shadow 是另一張只有影子的圖。 */
export function ArtPiece({ piece, shadow = false }: { piece: Piece; shadow?: boolean }) {
    return <>
        {shadow && <span className={styles.art} style={{ ...piece.frame, backgroundImage: `url("${piece.shadow}")` }} />}
        <span className={styles.art} data-solid="" style={{ ...piece.frame, backgroundImage: `url("${piece.src}")` }} />
    </>;
}

/** 書脊正面：書架上看到的、和動畫一開始看到的是同一個。 */
export function BookSpine({ book, shadow = false }: { book: BookLike; shadow?: boolean }) {
    const { art } = bookBuild(book.id);
    const { text, lines, slots } = spineTitle(book.title);
    return (
        <span className={styles.spine} aria-hidden="true" style={{ color: art.ink, "--tone": art.tone, "--slots": slots } as CSSProperties}>
            <ArtPiece piece={art.spine} shadow={shadow} />
            <span className={styles.spineBox}><span className={styles.spineTitle} data-lines={lines}>{text}</span></span>
        </span>
    );
}

export function BookCover({ book, shadow = false }: { book: BookLike; shadow?: boolean }) {
    const { art } = bookBuild(book.id);
    return (
        <span className={styles.cover} aria-hidden="true" style={{ color: art.ink, "--tone": art.tone } as CSSProperties}>
            <ArtPiece piece={art.cover} shadow={shadow} />
            <span className={styles.coverTitle}>{book.title}</span>
        </span>
    );
}
