"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import type { Book } from "@/lib/reading-types";
import { BookCover, BookSpine, type WallSpot } from "./reading-book";
import { bookBuild, OPEN_BOOK_ART } from "./reading-book-art";
import { isNight } from "./reading-night";
import styles from "./reading-book.module.css";

/** 書脊在這一層裡的位置，和它當下照到的窗光 */
export type FlightRect = { left: number; top: number; width: number; height: number; spot: WallSpot };

const OPEN_MS = 700;
const CLOSE_MS = 600;

export function prefersStill(element: Element | null): boolean {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(element?.closest('[data-ui-motion="off"]'));
}

/** 書從架上抽出、轉正面、翻開，紙頁放大到滿版接內文；closing 就是倒著放。
 *  只動 transform／opacity。點一下直接到結尾；內文在底下照常載入，不等這裡。 */
export function BookFlight({ book, from, closing, tint, viewer, onDone }: {
    book: Book;
    /** 書脊在這一層裡的位置 */
    from: FlightRect;
    closing: boolean;
    /** 閱讀頁用自己的照片時，照片的平均顏色 */
    tint?: string;
    /** 內文那一層，負責淡入淡出 */
    viewer: () => HTMLElement | null;
    onDone: () => void;
}) {
    const rootRef = useRef<HTMLDivElement>(null);
    const cubeRef = useRef<HTMLDivElement>(null);
    const boardRef = useRef<HTMLDivElement>(null);
    const sideRef = useRef<HTMLDivElement>(null);
    const tintRef = useRef<HTMLSpanElement>(null);
    const animations = useRef<Animation[]>([]);
    const doneRef = useRef(onDone);
    doneRef.current = onDone;

    useLayoutEffect(() => {
        const root = rootRef.current, cube = cubeRef.current, board = boardRef.current, side = sideRef.current;
        if (!root || !cube || !board || !side) return;
        const { clientWidth: vw, clientHeight: vh } = root;
        const height = Math.min(vh * 0.46, vw * 0.88);
        const width = height * bookBuild(book.title).art.cover.ratio;
        const left = (vw - width) / 2, top = (vh - height) / 2;
        const scale = from.height / height;
        Object.assign(cube.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
        // 視點對準書脊，剛離架時只看得到書脊，不會露出封面擋到隔壁
        root.style.perspectiveOrigin = `${from.left + from.width / 2}px ${from.top + from.height / 2}px`;
        side.style.width = `${from.width / scale}px`;
        // 用架上的原尺寸畫再整塊放大，字和光影才會跟剛剛看到的一模一樣
        const face = side.firstElementChild as HTMLElement;
        Object.assign(face.style, { width: `${from.width}px`, height: `${from.height}px`, transform: `scale(${1 / scale})` });

        const x = from.left + from.width - left, y = from.top - top;
        const fill = Math.max(vw / width, vh / height) * 1.12; // 書口的皮邊推到畫面外
        const timing: KeyframeAnimationOptions = { duration: closing ? CLOSE_MS : OPEN_MS, direction: closing ? "reverse" : "normal", fill: "both" };
        const list = [
            cube.animate([
                { transform: `translate3d(${x}px,${y}px,0) scale(${scale}) rotateY(90deg)`, easing: "cubic-bezier(.2,.7,.4,1)" },
                { offset: 0.17, transform: `translate3d(${x}px,${y - 26}px,0) scale(${scale}) rotateY(90deg)`, easing: "cubic-bezier(.45,.05,.3,1)" },
                { offset: 0.45, transform: "translate3d(0,0,0) scale(1) rotateY(0deg)" },
                // 翻開時往右讓一點，左邊的封面才看得到
                { offset: 0.62, transform: `translate3d(${width * 0.2}px,0,0) scale(1) rotateY(0deg)`, easing: "cubic-bezier(.45,0,.4,1)" },
                { offset: 0.9, transform: `translate3d(${(vw - width * fill) / 2 - left}px,${(vh - height * fill) / 2 - top}px,0) scale(${fill}) rotateY(0deg)` },
                { transform: `translate3d(${(vw - width * fill) / 2 - left}px,${(vh - height * fill) / 2 - top}px,0) scale(${fill}) rotateY(0deg)` },
            ], timing),
            board.animate([
                { transform: "rotateY(0deg)" },
                { offset: 0.42, transform: "rotateY(0deg)", easing: "cubic-bezier(.45,.05,.5,.95)" },
                { offset: 0.86, transform: "rotateY(-172deg)" },
                { transform: "rotateY(-172deg)" },
            ], timing),
        ];
        // 離開架子就照不到那道窗影了
        // 夜晚沒有窗影，書脊留一點暗，不會突然變亮
        const rest = isNight() ? 0.42 : 0;
        side.querySelectorAll("[data-light]").forEach(light => list.push(light.animate([{ opacity: getComputedStyle(light).opacity }, { offset: 0.36, opacity: rest }, { opacity: rest }], timing)));
        // 紙頁放大時先轉成照片的顏色，深色照片前面才不會整面白一下
        const shade = tintRef.current;
        if (shade) list.push(shade.animate([{ opacity: 0 }, { offset: 0.58, opacity: 0 }, { offset: 0.84, opacity: 1 }, { opacity: 1 }], timing));
        const page = viewer();
        if (page) list.push(page.animate([{ opacity: 0 }, { offset: 0.84, opacity: 0 }, { opacity: 1 }], timing));
        animations.current = list;
        let live = true;
        // 分頁切到背景時動畫會停住，計時器照樣收尾
        const finish = () => { if (!live) return; live = false; doneRef.current(); };
        void Promise.all(list.map(item => item.finished)).then(finish, () => {});
        const timer = window.setTimeout(finish, Number(timing.duration) + 250);
        return () => {
            live = false;
            window.clearTimeout(timer);
            list.forEach(item => item.cancel());
        };
        // 一趟只算一次位置
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        <div ref={rootRef} className={styles.flight} style={{ "--open-book": `url("${OPEN_BOOK_ART}")` } as CSSProperties} aria-hidden="true" onClick={(event) => { event.stopPropagation(); animations.current.forEach(item => item.finish()); }}>
            <div ref={cubeRef} className={styles.cube}>
                <div className={styles.paper}>{tint && <span ref={tintRef} className={styles.tint} style={{ background: tint }} />}</div>
                <div ref={sideRef} className={styles.side}><div className={styles.face}><BookSpine book={book} spot={from.spot} /></div></div>
                <div ref={boardRef} className={styles.board}>
                    <div><BookCover book={book} /></div>
                    <div className={styles.lining} />
                </div>
            </div>
        </div>
    );
}
