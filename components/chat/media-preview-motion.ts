/** 大圖從縮圖的位置展開、收回。只用 transform 和 opacity；減少動態時只淡入淡出。 */
const reduced = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
    || document.querySelector(".phone-shell")?.getAttribute("data-ui-motion") === "off";

const fromOrigin = (img: HTMLElement, origin: DOMRect) => {
    const to = img.getBoundingClientRect();
    if (!to.width || !origin.width) return null;
    const x = origin.left + origin.width / 2 - (to.left + to.width / 2);
    const y = origin.top + origin.height / 2 - (to.top + to.height / 2);
    return { transform: `translate(${x}px, ${y}px) scale(${origin.width / to.width})` };
};

export function openPreview(layer: HTMLElement, img: HTMLElement | null, origin: DOMRect | null) {
    layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 130, easing: "ease-out" });
    const start = img && origin && !reduced() ? fromOrigin(img, origin) : null;
    if (start) img?.animate([start, { transform: "none" }], { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" });
}

/** 收回時立刻放行點擊，不讓人等動畫 */
export function closePreview(layer: HTMLElement, img: HTMLElement | null, origin: DOMRect | null, done: () => void) {
    layer.style.pointerEvents = "none";
    layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: "ease-in", fill: "forwards" });
    const end = img && origin && !reduced() ? fromOrigin(img, origin) : null;
    if (end) img?.animate([{ transform: "none" }, end], { duration: 200, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" });
    return window.setTimeout(done, 190);
}
