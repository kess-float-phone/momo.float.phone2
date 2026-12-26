"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { loadRawFileBlob } from "@/lib/reading-storage";
import { splitBilingualText } from "@/lib/bilingual-text";
import { scrollElementWithinContainer } from "@/lib/dom-scroll";

import type { ReadingAnnotation, BookChapter } from "@/lib/reading-types";

type Props = {
    bookId: string;
    chapter?: BookChapter;
    annotations?: ReadingAnnotation[];
    bilingualTranslationEnabled?: boolean;
    collapseBilingualTranslation?: boolean;
    onTotalPages?: (n: number) => void;
    onCurrentPage?: (page: number) => void;
    jumpToPage?: number;
    onJumpComplete?: () => void;
    onCopyAnnotation?: (text: string) => void;
    onDeleteAnnotation?: (annotationId: string) => void;
    /** 頁面縮放率：1=按容器寬度原樣，>1 放大（如 1.5 一頁近似一屏） */
    zoom?: number;
    /** 當前頁前後各預渲染幾頁（懶載入粒度） */
    preloadRadius?: number;
    /** 是否預載入後續頁（閱讀時提前渲染視口之外的頁，滾動更平滑） */
    preloadEnabled?: boolean;
};

const PDFJS_VERSION = "3.11.174";
const PDFJS_CDN = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}`;
const PRELOAD_ROOT_MARGIN = "1800px 0px";
/** 渲染併發上限：預載入頁多時限制同時光柵化的頁數，避免一次把主執行緒塞滿導致卡頓 */
const MAX_CONCURRENT_RENDERS = 2;
let _pdfjsPromise: Promise<any> | null = null;

function loadPdfjs(): Promise<any> {
    if (_pdfjsPromise) return _pdfjsPromise;
    _pdfjsPromise = new Promise((resolve, reject) => {
        if ((window as any).pdfjsLib) { resolve((window as any).pdfjsLib); return; }
        const script = document.createElement("script");
        script.src = `${PDFJS_CDN}/pdf.min.js`;
        script.type = "text/javascript";
        script.onload = () => {
            const lib = (window as any).pdfjsLib;
            if (lib) {
                lib.GlobalWorkerOptions.workerSrc = `${PDFJS_CDN}/pdf.worker.min.js`;
                resolve(lib);
            } else reject(new Error("pdfjsLib not found"));
        };
        script.onerror = () => {
            // 沒載到就忘掉這次，下次打開 PDF 才會重抓
            _pdfjsPromise = null;
            script.remove();
            reject(new Error("閱讀元件沒下載到，請檢查網路後再試一次"));
        };
        document.head.appendChild(script);
    });
    return _pdfjsPromise;
}

export function PdfPageRenderer({
    bookId,
    chapter,
    annotations,
    bilingualTranslationEnabled = false,
    collapseBilingualTranslation = true,
    onTotalPages,
    onCurrentPage,
    jumpToPage,
    onJumpComplete,
    onCopyAnnotation,
    onDeleteAnnotation,
    zoom = 1,
    preloadRadius = 3,
    preloadEnabled = true,
}: Props) {
    const canvasContainerRef = useRef<HTMLDivElement>(null);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const pdfDocRef = useRef<any | null>(null);
    const observerRef = useRef<IntersectionObserver | null>(null);
    const renderSeqRef = useRef(0);
    /** 正在光柵化的頁數（併發限流用） */
    const activeRendersRef = useRef(0);
    const [error, setError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [loading, setLoading] = useState(true);
    const [docVersion, setDocVersion] = useState(0);
    /** 上一次完成渲染的 pdf 文件物件：換書（docVersion 變化）時舊 canvas 一律不復用，防止串書 */
    const renderedPdfRef = useRef<any | null>(null);
    const scaleRef = useRef(1);
    const [scale, setScale] = useState(1);
    const renderedPagesRef = useRef(new Set<number>());
    const renderingPagesRef = useRef(new Map<number, Promise<void>>());
    const reportedPageRef = useRef(0);
    const cleanupRef = useRef<(() => void) | null>(null);

    const pinchRef = useRef({
        startDist: 0,
        startScale: 1,
        screenX: 0,
        screenY: 0,
        contentX: 0,
        contentY: 0,
    });

    const getRenderMetrics = () => {
        const scrollParent = canvasContainerRef.current?.closest("[data-ui='body']") as HTMLElement | null;
        const cssWidth = wrapperRef.current?.clientWidth || scrollParent?.clientWidth || 350;
        // 頁面有效寬度 = 容器寬度 × 使用者縮放率（zoom 可調，放大後一頁接近一屏）
        const effectiveWidth = Math.max(1, cssWidth * zoom);
        // 渲染解析度封頂 2 倍：@3x 裝置上 3 倍 canvas 畫素量是 2 倍的 2.25 倍，
        // PDF.js 光柵化與 canvas 上傳都明顯變慢，是滾動卡頓的重要放大器；
        // 手機上 2x 已足夠清晰（4 倍畫素），降到 2x 渲染速度大幅提升。
        const renderDpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
        return { cssWidth, effectiveWidth, scrollParent, renderDpr };
    };

    /** 渲染完成版本號：渲染 effect 每完成一輪全量渲染 +1，驅動待處理的跳頁定位 */
    const [renderDone, setRenderDone] = useState(0);

    /**
     * 批註釘與頁面渲染解耦：頁面 canvas 渲染只依賴文件與渲染引數；
     * 文本層解析（chapter 變化）或批註增刪時，僅通過本函式區域性重建批註釘，
     * 不再觸發整本頁面重建（開自動批註/生成批註也不閃爍）。
     */
    const createAnnotationPin = useCallback((pageNum: number) => {
        if (!chapter?.paragraphPages || !annotations?.length) return [] as HTMLDivElement[];
        const elements: HTMLDivElement[] = [];
        for (const ann of annotations) {
            const pIdx = ann.paragraphIndex;
            if (pIdx < 0 || pIdx >= (chapter.paragraphPages?.length || 0)) continue;
            if (chapter.paragraphPages[pIdx] !== pageNum) continue;
            const yRatio = chapter.paragraphYPositions?.[pIdx] ?? 0.5;

            const annEl = document.createElement("div");
            annEl.className = "reading-ann-pin";
            annEl.style.top = `${yRatio * 100}%`;
            annEl.dataset.expanded = "false";
            annEl.dataset.noNav = "true";
            const tagEl = document.createElement("span");
            tagEl.className = "reading-ann-pin-tag";
            tagEl.textContent = `💬 ${ann.characterName}`;

            const bodyEl = document.createElement("div");
            bodyEl.className = "reading-ann-pin-body";

            const nameEl = document.createElement("span");
            nameEl.className = "reading-annotation-name";
            nameEl.textContent = ann.characterName;

            const textEl = document.createElement("div");
            textEl.className = "reading-annotation-text";

            const bilingual = bilingualTranslationEnabled ? splitBilingualText(ann.content) : null;
            if (!bilingual) {
                textEl.textContent = ann.content;
            } else {
                const originalEl = document.createElement("div");
                originalEl.textContent = bilingual.original;

                const toggleBtn = document.createElement("button");
                toggleBtn.type = "button";
                toggleBtn.className = "chat-bilingual-toggle reading-annotation-bilingual-toggle";
                toggleBtn.textContent = collapseBilingualTranslation ? "中文" : "收起中文";

                const translationEl = document.createElement("div");
                translationEl.className = "reading-annotation-translation";
                translationEl.textContent = bilingual.translated;
                translationEl.style.display = collapseBilingualTranslation ? "none" : "block";

                toggleBtn.onclick = (e) => {
                    e.stopPropagation();
                    const expanded = translationEl.style.display !== "none";
                    translationEl.style.display = expanded ? "none" : "block";
                    toggleBtn.textContent = expanded ? "中文" : "收起中文";
                };

                textEl.append(originalEl, toggleBtn, translationEl);
            }

            const menuEl = document.createElement("div");
            menuEl.className = "ctx-menu reading-annotation-menu";

            const copyBtn = document.createElement("button");
            copyBtn.className = "ctx-menu-btn";
            copyBtn.textContent = "複製";
            copyBtn.onclick = (e) => {
                e.stopPropagation();
                onCopyAnnotation?.(ann.content);
                menuEl.dataset.open = "false";
            };

            const deleteBtn = document.createElement("button");
            deleteBtn.className = "ctx-menu-btn ctx-menu-btn-danger";
            deleteBtn.textContent = "刪除";
            deleteBtn.onclick = (e) => {
                e.stopPropagation();
                onDeleteAnnotation?.(ann.id);
                menuEl.dataset.open = "false";
            };

            menuEl.dataset.open = "false";
            menuEl.append(copyBtn, deleteBtn);
            bodyEl.append(nameEl, textEl, menuEl);
            annEl.append(tagEl, bodyEl);

            let longPressTimer: number | null = null;
            let didLongPress = false;
            const clearLongPress = () => {
                if (longPressTimer !== null) {
                    window.clearTimeout(longPressTimer);
                    longPressTimer = null;
                }
            };
            const openMenu = () => {
                annEl.dataset.expanded = "true";
                menuEl.dataset.open = "true";
                didLongPress = true;
            };
            bodyEl.onpointerdown = (e) => {
                e.stopPropagation();
                clearLongPress();
                longPressTimer = window.setTimeout(openMenu, 500);
            };
            bodyEl.onpointerup = clearLongPress;
            bodyEl.onpointercancel = clearLongPress;
            bodyEl.onpointerleave = clearLongPress;
            annEl.onclick = (e) => {
                e.stopPropagation();
                clearLongPress();
                if (didLongPress) {
                    didLongPress = false;
                    return;
                }
                const isExpanded = annEl.dataset.expanded === "true";
                annEl.dataset.expanded = isExpanded ? "false" : "true";
                if (isExpanded) menuEl.dataset.open = "false";
            };
            elements.push(annEl);
        }
        return elements;
    }, [annotations, bilingualTranslationEnabled, chapter, collapseBilingualTranslation, onCopyAnnotation, onDeleteAnnotation]);

    // 懶載入頁可能在批註同步 effect 之後才完成渲染；始終從 ref 讀取最新的批註工廠，
    // 避免 canvas 替換佔位內容時把已經生成的批註釘永久丟掉。
    const annotationPinFactoryRef = useRef(createAnnotationPin);
    useEffect(() => {
        annotationPinFactoryRef.current = createAnnotationPin;
    }, [createAnnotationPin]);

    // Load PDF document once per book.
    useEffect(() => {
        let cancelled = false;
        (async () => {
            let objectUrl: string | null = null;
            try {
                setError(null);
                setLoading(true);
                pdfDocRef.current = null;
                observerRef.current?.disconnect();
                scaleRef.current = 1;
                setScale(1);

                const rawData = await loadRawFileBlob(bookId);
                if (cancelled) return;
                if (!rawData || rawData.size === 0) {
                    setError("PDF 檔案未找到或為空");
                    setLoading(false);
                    return;
                }
                const pdfjsLib = await loadPdfjs();
                objectUrl = URL.createObjectURL(rawData);
                const pdf = await pdfjsLib.getDocument({ url: objectUrl }).promise;
                URL.revokeObjectURL(objectUrl);
                objectUrl = null;
                if (cancelled) return;
                pdfDocRef.current = pdf;
                onTotalPages?.(pdf.numPages);
                setDocVersion((v) => v + 1);
            } catch (err) {
                if (!cancelled) setError(`PDF 載入失敗: ${err instanceof Error ? err.message : String(err)}`);
                if (!cancelled) setLoading(false);
            } finally {
                if (objectUrl) URL.revokeObjectURL(objectUrl);
            }
        })();
        return () => {
            cancelled = true;
            observerRef.current?.disconnect();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bookId, attempt]);

    // Re-render every page at the committed zoom level after the gesture ends.
    useEffect(() => {
        const pdf = pdfDocRef.current;
        const container = canvasContainerRef.current;
        if (!pdf || !container) return;

        let cancelled = false;
        const renderSeq = ++renderSeqRef.current;

        (async () => {
            try {
                // 記錄重建前正在看的頁：縮放率/預渲染設定變化導致重建後仍停留在該頁，避免跳位
                const prevReportedPage = reportedPageRef.current;
                observerRef.current?.disconnect();
                renderedPagesRef.current.clear();
                renderingPagesRef.current.clear();
                reportedPageRef.current = 0;

                const { effectiveWidth, scrollParent, renderDpr } = getRenderMetrics();
                const pageRoot = scrollParent || wrapperRef.current;
                const firstPage = await pdf.getPage(1);
                const firstViewport = firstPage.getViewport({ scale: 1 });
                const defaultCssHeight = effectiveWidth * (firstViewport.height / firstViewport.width);
                firstPage.cleanup?.();

                // 換書（pdf 物件變化）時舊 canvas 一律丟棄重渲；同書重建（縮放/預渲染設定變化）時儘量複用已渲染的 canvas，
                // 避免整本閃回米黃色佔位塊。
                const isNewPdf = renderedPdfRef.current !== pdf;
                if (isNewPdf) renderedPdfRef.current = pdf;
                const reusableCanvases = new Map<number, HTMLCanvasElement>();
                if (!isNewPdf) {
                    for (const child of Array.from(container.children)) {
                        const n = Number((child as HTMLElement).dataset.page);
                        const canvas = (child as HTMLElement).querySelector("canvas[data-page]") as HTMLCanvasElement | null;
                        if (n && canvas) reusableCanvases.set(n, canvas);
                    }
                }

                const fragment = document.createDocumentFragment();
                const pageWrappers = new Map<number, HTMLDivElement>();

                const renderRadius = Math.max(0, Math.min(8, Math.round(preloadRadius) || 0));
                const buildRenderOrder = (centerPage: number) => {
                    const ordered = [centerPage];
                    for (let offset = 1; offset <= renderRadius; offset += 1) {
                        ordered.push(centerPage + offset);
                        ordered.push(centerPage - offset);
                    }
                    return ordered.filter((pageNum, index, list) => pageNum >= 1 && pageNum <= pdf.numPages && list.indexOf(pageNum) === index);
                };

                const preloadNeighborhood = (centerPage: number) => {
                    if (!preloadEnabled) return; // 關閉預載入：只渲染進入視口的頁
                    for (const pageNum of buildRenderOrder(centerPage)) {
                        void renderPage(pageNum);
                    }
                };

                const renderPage = async (pageNum: number) => {
                    if (cancelled || renderSeq !== renderSeqRef.current) return;
                    if (renderedPagesRef.current.has(pageNum)) return;
                    const inFlight = renderingPagesRef.current.get(pageNum);
                    if (inFlight) {
                        await inFlight;
                        return;
                    }

                    const pageWrapper = pageWrappers.get(pageNum);
                    if (!pageWrapper) return;
                    const renderTask = (async () => {
                        // 併發限流：同時最多光柵化 MAX_CONCURRENT_RENDERS 頁，
                        // 預載入頁多時不把主執行緒一次性塞滿（輪詢等待，16ms 一拍）
                        while (activeRendersRef.current >= MAX_CONCURRENT_RENDERS) {
                            if (cancelled || renderSeq !== renderSeqRef.current) return;
                            await new Promise<void>((resolve) => setTimeout(resolve, 16));
                        }
                        activeRendersRef.current += 1;
                        try {
                        const page = await pdf.getPage(pageNum);
                        const viewport = page.getViewport({ scale: 1 });
                        const cssHeight = effectiveWidth * (viewport.height / viewport.width);
                        const bufferWidth = Math.round(effectiveWidth * renderDpr * scale);
                        const bufferHeight = Math.round(cssHeight * renderDpr * scale);
                        const renderScale = bufferWidth / viewport.width;
                        const scaledViewport = page.getViewport({ scale: renderScale });

                        const canvas = document.createElement("canvas");
                        canvas.width = bufferWidth;
                        canvas.height = bufferHeight;
                        canvas.style.width = `${effectiveWidth}px`;
                        canvas.style.height = `${cssHeight}px`;
                        canvas.style.display = "block";
                        canvas.dataset.page = String(pageNum);

                        const ctx = canvas.getContext("2d", { alpha: false });
                        if (!ctx) throw new Error("Canvas 2D context unavailable");
                        await page.render({ canvasContext: ctx, viewport: scaledViewport }).promise;
                        page.cleanup?.();

                        if (cancelled || renderSeq !== renderSeqRef.current) return;

                        renderedPagesRef.current.add(pageNum);
                        pageWrapper.style.height = `${cssHeight}px`;
                        pageWrapper.replaceChildren(canvas, ...annotationPinFactoryRef.current(pageNum));
                        } finally {
                            activeRendersRef.current -= 1;
                        }
                    })();

                    renderingPagesRef.current.set(pageNum, renderTask);
                    try {
                        await renderTask;
                    } finally {
                        renderingPagesRef.current.delete(pageNum);
                    }
                };

                for (let i = 1; i <= pdf.numPages; i++) {
                    const pageWrapper = document.createElement("div");
                    pageWrapper.style.position = "relative";
                    pageWrapper.style.width = `${effectiveWidth}px`;
                    pageWrapper.style.height = `${defaultCssHeight}px`;
                    pageWrapper.dataset.page = String(i);
                    // 注意：頁面容器不能標 data-no-nav，否則點選頁面喚不出沉浸選單
                    // （底部翻頁/批註/設定按鈕）。批註釘與「點選恢復原始大小」自身仍保留 noNav。

                    // 同書重建且縮放率未變：複用已渲染的 canvas，不閃回米黃佔位
                    const reused = reusableCanvases.get(i);
                    if (reused && Math.abs(parseFloat(reused.style.width || "0") - effectiveWidth) < 1) {
                        pageWrapper.style.height = reused.style.height || `${defaultCssHeight}px`;
                        pageWrapper.replaceChildren(reused, ...annotationPinFactoryRef.current(i));
                        renderedPagesRef.current.add(i);
                    } else {
                        const placeholder = document.createElement("div");
                        placeholder.style.width = "100%";
                        placeholder.style.height = "100%";
                        placeholder.style.borderRadius = "12px";
                        placeholder.style.background = "rgba(255, 252, 237, 0.5)";
                        pageWrapper.appendChild(placeholder);
                    }

                    pageWrappers.set(i, pageWrapper);
                    fragment.appendChild(pageWrapper);
                }

                container.replaceChildren(fragment);

                let currentPageFrame: number | null = null;
                const reportCurrentPage = () => {
                    if (!onCurrentPage || !pageRoot) return;

                    const rootRect = pageRoot.getBoundingClientRect();
                    let bestPage = 1;
                    let bestVisibleHeight = -1;
                    let bestDistance = Number.POSITIVE_INFINITY;

                    for (const [pageNum, pageWrapper] of pageWrappers.entries()) {
                        const rect = pageWrapper.getBoundingClientRect();
                        const visibleTop = Math.max(rect.top, rootRect.top);
                        const visibleBottom = Math.min(rect.bottom, rootRect.bottom);
                        const visibleHeight = Math.max(0, visibleBottom - visibleTop);
                        const distanceToTop = Math.abs(rect.top - rootRect.top);

                        if (
                            visibleHeight > bestVisibleHeight ||
                            (visibleHeight === bestVisibleHeight && distanceToTop < bestDistance)
                        ) {
                            bestPage = pageNum;
                            bestVisibleHeight = visibleHeight;
                            bestDistance = distanceToTop;
                        }
                    }

                    if (bestVisibleHeight < 0) return;
                    if (reportedPageRef.current === bestPage) return;
                    reportedPageRef.current = bestPage;
                    onCurrentPage(bestPage);
                };

                const scheduleCurrentPageReport = () => {
                    if (currentPageFrame !== null) cancelAnimationFrame(currentPageFrame);
                    currentPageFrame = requestAnimationFrame(() => {
                        currentPageFrame = null;
                        reportCurrentPage();
                    });
                };

                observerRef.current = new IntersectionObserver((entries) => {
                    for (const entry of entries) {
                        if (!entry.isIntersecting) continue;
                        const pageNum = Number((entry.target as HTMLElement).dataset.page);
                        if (!pageNum) continue;
                        void renderPage(pageNum);
                        preloadNeighborhood(pageNum);
                    }
                }, { root: scrollParent, threshold: 0.01, rootMargin: PRELOAD_ROOT_MARGIN });

                for (const child of Array.from(container.children)) {
                    observerRef.current.observe(child);
                }

                // 優先跳轉目標頁；沒有跳轉目標時停留在重建前正在讀的頁（縮放/預渲染設定調整後不跳位）
                const initialPage = Math.min(Math.max(jumpToPage || prevReportedPage || 1, 1), pdf.numPages);
                await renderPage(initialPage);
                preloadNeighborhood(initialPage);
                // 恢復進度：渲染完目標頁後把滾動容器滾到目標頁，確保開啟即停在上次讀的頁（而非開頭）
                if (jumpToPage) {
                    const targetEl = pageWrappers.get(initialPage);
                    const sc = canvasContainerRef.current?.closest("[data-ui='body']") as HTMLElement | null;
                    if (targetEl) {
                        scrollElementWithinContainer(sc || wrapperRef.current, targetEl, { block: "start" });
                        onJumpComplete?.();
                    }
                }
                scheduleCurrentPageReport();

                pageRoot?.addEventListener("scroll", scheduleCurrentPageReport, { passive: true });
                wrapperRef.current?.addEventListener("scroll", scheduleCurrentPageReport, { passive: true });
                window.addEventListener("resize", scheduleCurrentPageReport);

                if (!cancelled && renderSeq === renderSeqRef.current) {
                    setLoading(false);
                    // 通知批註釘同步 effect：整頁渲染完成，可以重放批註釘
                    setRenderDone((v) => v + 1);
                }

                return () => {
                    if (currentPageFrame !== null) cancelAnimationFrame(currentPageFrame);
                    pageRoot?.removeEventListener("scroll", scheduleCurrentPageReport);
                    wrapperRef.current?.removeEventListener("scroll", scheduleCurrentPageReport);
                    window.removeEventListener("resize", scheduleCurrentPageReport);
                };
            } catch (err) {
                if (!cancelled && renderSeq === renderSeqRef.current) {
                    setError(`PDF 渲染失敗: ${err instanceof Error ? err.message : String(err)}`);
                    setLoading(false);
                }
            }
        })().then((cleanup) => {
            if (typeof cleanup === "function") {
                if (cancelled) cleanup();
                else cleanupRef.current = cleanup;
            }
        });

        return () => {
            cancelled = true;
            observerRef.current?.disconnect();
            cleanupRef.current?.();
            cleanupRef.current = null;
        };
    // 渲染 effect 只依賴文件與渲染引數；chapter（文本層資料）/annotations（批註）變化不再觸發整本重建。
    }, [docVersion, onCurrentPage, onJumpComplete, preloadEnabled, preloadRadius, scale, zoom]);

    // 批註釘同步：文本層更新（chapter 變化）/批註增刪/雙語開關變化時，只重放批註釘，不重建頁面。
    // 與渲染 effect 解耦——渲染 effect 不再依賴 chapter/annotations，開自動批註/生成批註也不閃爍。
    useEffect(() => {
        const container = canvasContainerRef.current;
        if (!container) return;
        for (const child of Array.from(container.children)) {
            const pageNum = Number((child as HTMLElement).dataset.page);
            if (!pageNum || !child.querySelector("canvas[data-page]")) continue;
            child.querySelectorAll(".reading-ann-pin").forEach((pin) => pin.remove());
            const pins = createAnnotationPin(pageNum);
            if (pins.length) child.append(...pins);
        }
    }, [createAnnotationPin]);

    useEffect(() => {
        if (!jumpToPage || !canvasContainerRef.current || !wrapperRef.current) return;
        const target = canvasContainerRef.current.querySelector<HTMLElement>(`[data-page="${jumpToPage}"]`);
        if (!target) return;
        const scrollParent = canvasContainerRef.current.closest("[data-ui='body']") as HTMLElement | null;
        scrollElementWithinContainer(scrollParent || wrapperRef.current, target, { block: "start", behavior: "smooth" });
        onJumpComplete?.();
    }, [docVersion, jumpToPage, onJumpComplete, renderDone]);

    // Pinch-to-zoom
    useEffect(() => {
        const wrapper = wrapperRef.current;
        if (!wrapper) return;

        const getDist = (t: TouchList) => {
            const dx = t[0].clientX - t[1].clientX;
            const dy = t[0].clientY - t[1].clientY;
            return Math.sqrt(dx * dx + dy * dy);
        };

        const onTouchStart = (e: TouchEvent) => {
            if (e.touches.length !== 2) return;
            e.preventDefault();
            const dist = getDist(e.touches);
            const sx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
            const sy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
            const wRect = wrapper.getBoundingClientRect();
            pinchRef.current = {
                startDist: dist,
                startScale: scaleRef.current,
                screenX: sx,
                screenY: sy,
                contentX: (sx - wRect.left + wrapper.scrollLeft) / scaleRef.current,
                contentY: (sy - wRect.top + wrapper.scrollTop) / scaleRef.current,
            };
        };

        const onTouchMove = (e: TouchEvent) => {
            if (e.touches.length !== 2 || pinchRef.current.startDist === 0) return;
            e.preventDefault();
            const dist = getDist(e.touches);
            const newScale = Math.min(Math.max(pinchRef.current.startScale * (dist / pinchRef.current.startDist), 1), 4);
            scaleRef.current = newScale;

            const container = canvasContainerRef.current;
            if (container) {
                container.style.transform = `scale(${newScale})`;
                container.style.width = `${newScale * 100}%`;
            }

            const wRect = wrapper.getBoundingClientRect();
            wrapper.scrollLeft = pinchRef.current.contentX * newScale - (pinchRef.current.screenX - wRect.left);
            wrapper.scrollTop = pinchRef.current.contentY * newScale - (pinchRef.current.screenY - wRect.top);
        };

        const onTouchEnd = () => {
            pinchRef.current.startDist = 0;
            setScale((prev) => {
                const next = scaleRef.current;
                return Math.abs(prev - next) < 0.01 ? prev : next;
            });
        };

        wrapper.addEventListener("touchstart", onTouchStart, { passive: false });
        wrapper.addEventListener("touchmove", onTouchMove, { passive: false });
        wrapper.addEventListener("touchend", onTouchEnd);
        return () => {
            wrapper.removeEventListener("touchstart", onTouchStart);
            wrapper.removeEventListener("touchmove", onTouchMove);
            wrapper.removeEventListener("touchend", onTouchEnd);
        };
    }, []);

    return (
        <div ref={wrapperRef} className="w-full" style={{ overflow: "auto", WebkitOverflowScrolling: "touch" }}>
            {loading && (
                <div className="reading-loading-view">
                    <div className="reading-loading-mark" aria-hidden="true">
                        <span className="reading-loading-page reading-loading-page--back" />
                        <span className="reading-loading-page reading-loading-page--middle" />
                        <span className="reading-loading-page reading-loading-page--front" />
                    </div>
                    <div className="reading-loading-copy">
                        <span className="reading-loading-title">
                            正在開啟 PDF
                            <span className="reading-loading-dots" aria-hidden="true"><i /><i /><i /></span>
                        </span>
                        <span className="reading-loading-subtitle">正在準備頁面渲染</span>
                    </div>
                    <div className="reading-loading-lines" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                    </div>
                </div>
            )}
            {error && <div className="text-center ts-13 text-[var(--c-danger)] py-4">
                {error}
                <div className="pt-3"><button type="button" className="ui-btn ui-btn-outline" onClick={() => setAttempt((n) => n + 1)}>再試一次</button></div>
            </div>}
            <div
                ref={canvasContainerRef}
                className="flex flex-col gap-1"
                style={{
                    transform: `scale(${scale})`,
                    transformOrigin: "0 0",
                    width: `${scale * 100}%`,
                    willChange: "transform",
                }}
            />
            {!loading && !error && scale > 1 && (
                <div
                    className="text-center ts-11 text-[var(--c-icon)] py-2 opacity-50 cursor-pointer"
                    data-no-nav="true"
                    onClick={() => { scaleRef.current = 1; setScale(1); }}
                >
                    點選恢復原始大小
                </div>
            )}
        </div>
    );
}
