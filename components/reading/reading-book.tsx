"use client";

import type { CSSProperties } from "react";
import type { Book } from "@/lib/reading-types";
import { bookBuild, spineTitle, WALL_SIZE, WINDOW_LIGHT_ART, type Piece } from "./reading-book-art";
import styles from "./reading-book.module.css";

type BookLike = Pick<Book, "id" | "title">;

/** 這一塊在整面牆上的位置和大小（px），scale 是牆面底圖目前的縮放 */
export type WallSpot = { x: number; y: number; width: number; height: number; scale: number;
    /** 左邊那本有多高（px），在這本上擋出影子；0 是左邊沒有書 */
    neighbour?: number };

/** 一張有透明邊的圖，讓實體剛好填滿外框；shadow 是另一張只有影子的圖。
 *  給了 spot 就把窗光照同一個位置疊上去，只落在圖的形狀裡。 */
export function ArtPiece({ piece, shadow = false, spot, bright }: { piece: Piece; shadow?: boolean; spot?: WallSpot; bright?: number }) {
    const left = spot ? spot.x + parseFloat(piece.frame.left) / 100 * spot.width : 0;
    const top = spot ? spot.y + parseFloat(piece.frame.top) / 100 * spot.height : 0;
    return <>
        {shadow && <span className={styles.art} style={{ ...piece.frame, backgroundImage: `url("${piece.shadow}")` }} />}
        <span className={styles.art} data-solid="" style={{ ...piece.frame, backgroundImage: `url("${piece.src}")`, "--bright": bright } as CSSProperties} />
        {spot && <span className={styles.light} data-light="" style={{
            ...piece.frame,
            maskImage: `url("${piece.src}")`, WebkitMaskImage: `url("${piece.src}")`,
            backgroundImage: `url("${WINDOW_LIGHT_ART}")`,
            backgroundSize: `${WALL_SIZE.width * spot.scale}px ${WALL_SIZE.height * spot.scale}px`,
            backgroundPosition: `${-left}px ${-top}px`,
        }} />}
        {spot && Boolean(spot.neighbour) && <span className={styles.seam} data-light="" data-over={(spot.neighbour ?? 0) > spot.height ? "" : undefined}
            style={{ height: Math.min(spot.neighbour ?? 0, spot.height) }} />}
    </>;
}

/** 牆面底圖是 cover 置中：左右超出時要算進去 */
export function wallSpot(page: { width: number; height: number }, box: { left: number; top: number; width: number; height: number }, neighbour = 0): WallSpot {
    const scale = Math.max(page.width / WALL_SIZE.width, page.height / WALL_SIZE.height);
    return {
        x: box.left - (page.width - WALL_SIZE.width * scale) / 2,
        y: box.top - (page.height - WALL_SIZE.height * scale) / 2,
        width: box.width, height: box.height, scale, neighbour,
    };
}

/** 書脊正面：書架上看到的、和動畫一開始看到的是同一個。 */
export function BookSpine({ book, shadow = false, spot }: { book: BookLike; shadow?: boolean; spot?: WallSpot }) {
    const { art, thin } = bookBuild(book.title);
    const { text, lines, airy, slots } = spineTitle(book.title);
    return (
        <span className={styles.spine} aria-hidden="true" style={{ color: art.ink, "--tone": art.tone, "--slots": slots } as CSSProperties}>
            <ArtPiece piece={art.spine} shadow={shadow} spot={spot} bright={art.bright} />
            <span className={styles.spineBox}><span className={styles.spineTitle} data-lines={lines} data-airy={airy ? "" : undefined} data-thin={thin ? "" : undefined}>{text}</span></span>
        </span>
    );
}

export function BookCover({ book, shadow = false }: { book: BookLike; shadow?: boolean }) {
    const { art } = bookBuild(book.title);
    return (
        <span className={styles.cover} aria-hidden="true" style={{ color: art.ink, "--tone": art.tone } as CSSProperties}>
            <ArtPiece piece={art.cover} shadow={shadow} bright={art.bright} />
            <span className={styles.coverTitle}>{book.title}</span>
        </span>
    );
}
