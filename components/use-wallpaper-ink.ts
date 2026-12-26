"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { ThemeProfile } from "@/lib/theme-types";
import { parseAnyColor } from "@/lib/top-color";
import {
  chooseInks, cover, crop, glyphHalo, haloNeed, INKS, layPhoto, readWallpaper, renderScreen, soften, textHalo,
  type Box, type Ink, type InkUnit, type PhotoCopy, type Pixels, type Rgb,
} from "@/lib/wallpaper-ink";
import "./wallpaper-ink.css";

/** 小圖一格是幾個 CSS 像素 */
const CELL = 2;
/** 元件輔文字的顏色，比主文字難讀一點：白的是 night-desk.css 的 --c-home-sub，深的跟 wallpaper-ink.css 同一個 */
const SUB: Record<Ink, Rgb> = { light: [227, 231, 236], dark: [47, 56, 76] };
/** 天氣卡自己墊的底（styles/widgets.css 的 .wg-weather::before），會跟著字色換 */
const WEATHER_VEIL: Record<Ink, Rgb> = { light: [30, 45, 72], dark: [236, 246, 255] };
/** 底是同一種玻璃、字用「文字主色」的元件；自由元件有自己的底圖，不碰 */
const CARDS = ".wg-clock, .wg-calendar, .wg-weather, .wg-kaomoji, .wg-lovenote, .wg-mood-bubble, .wg-my-space, .wg-ios-menu, .wg-music, .wg-interview-magazine, .wg-sp-card, .wg-kw-music-player";
const MARKS = ["data-wallpaper-ink", "data-wallpaper-halo", "data-wallpaper-glyph", "data-wallpaper-glyph-halo", "data-wallpaper-text"];
const VARS = ["--wallpaper-halo", "--wallpaper-glyph-halo"];
/** 使用者自己定過的輔文字、點綴色：換成深字時照樣用他的 */
const KEEP = [["--c-home-sub", "--wallpaper-sub"], ["--glyph-sky", "--wallpaper-sky"], ["--glyph-apricot", "--wallpaper-apricot"]];

type Marks = Record<string, string | null>;
type Layer = Box & { pixels: Pixels };
type Part = { ink: "label" | "glyph" | "text"; element: HTMLElement; need: Record<Ink, number>; large?: boolean };
type Unit = InkUnit & { target: HTMLElement; parts: Part[] };

const isWhite = (value: string) => {
  const color = parseAnyColor(value);
  return !color || color.every((channel, at) => channel === (at < 3 ? 255 : 1));
};
const blurOf = (value: string | undefined) => Number(/blur\(\D*([\d.]+)px/.exec(value ?? "")?.[1] ?? 0);
const set = (element: HTMLElement, name: string, value: string | null) => {
  if (value === null) element.removeAttribute(name);
  else if (element.getAttribute(name) !== value) element.setAttribute(name, value);
};
const setVar = (element: HTMLElement, name: string, value: string | null) => {
  if (value === null) element.style.removeProperty(name);
  else if (element.style.getPropertyValue(name) !== value) element.style.setProperty(name, value);
};
const unmark = (element: HTMLElement) => {
  for (const name of MARKS) element.removeAttribute(name);
  for (const name of VARS) element.style.removeProperty(name);
};

/** 一輪計算：量位置、疊上每一層玻璃、選顏色。先全部讀完才寫，不會來回重排 */
function paint(shell: HTMLElement, screen: Pixels, theme: ThemeProfile, vars: Record<string, string>, dockSkin: PhotoCopy | null) {
  const css = theme.globalCustomCSS || "";
  const shellStyle = getComputedStyle(shell);
  // 使用者（主題色、裝扮、自訂 CSS 或美化包）自己定過的顏色就照他的
  const written = (name: string) => Boolean(vars[name]) || new RegExp(`${name}\\s*:`).test(css);
  const own = (name: string) => written(name) || !isWhite(shellStyle.getPropertyValue(name));
  const ownLabel = own("--c-home-label");
  const ownText = own("--c-home-text");
  const ownGlyph = own("--c-desktop-icon");
  const ownShadow = written("--home-label-shadow");
  const kept = KEEP.map(([name, copy]) => [copy, written(name) ? shellStyle.getPropertyValue(name).trim() || null : null] as const);

  // offsetLeft 不受縮放、抖動、翻頁的位移影響
  const spots = new Map<HTMLElement, { x: number; y: number }>();
  const spot = (element: HTMLElement): { x: number; y: number } => {
    let at = spots.get(element);
    if (!at) {
      at = { x: element.offsetLeft, y: element.offsetTop };
      const parent = element.offsetParent;
      if (parent instanceof HTMLElement && parent !== shell && shell.contains(parent)) {
        const base = spot(parent);
        at = { x: at.x + base.x + parent.clientLeft, y: at.y + base.y + parent.clientTop };
      }
      spots.set(element, at);
    }
    return at;
  };
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (element: Element) => styles.get(element) ?? styles.set(element, getComputedStyle(element)).get(element)!;
  const boxOf = (element: HTMLElement): Box => {
    const { x, y } = spot(element);
    // 每一頁都當成正停在畫面上來算
    const page = element.closest<HTMLElement>(".icon-grid, .folder-page");
    const shift = page && page !== element && page.parentElement ? spot(page).x - spot(page.parentElement).x : 0;
    return { x: x - shift, y, width: element.offsetWidth, height: element.offsetHeight };
  };
  const cut = (layer: Layer, box: Box) => crop(layer.pixels, {
    x: (box.x - layer.x) / CELL, y: (box.y - layer.y) / CELL, width: box.width / CELL, height: box.height / CELL,
  });
  const base: Layer = { x: 0, y: 0, width: shell.clientWidth, height: shell.clientHeight, pixels: screen };
  const layers = new Map<Element, Layer>();
  /** 這個元素畫完自己的底之後，看起來的樣子 */
  const surface = (element: HTMLElement | null): Layer => {
    if (!element || element === shell || !shell.contains(element)) return base;
    const ready = layers.get(element);
    if (ready) return ready;
    let layer = surface(element.parentElement);
    const style = styleOf(element);
    const color = parseAnyColor(style.backgroundColor);
    const dock = element.classList.contains("dock");
    // 滑動時玻璃會先關掉模糊，那時改看設定值
    const blur = blurOf(style.getPropertyValue("backdrop-filter") || style.getPropertyValue("-webkit-backdrop-filter"))
      || (shell.dataset.glassBusy === "1" && color && color[3] > 0 ? blurOf(shell.style.getPropertyValue(dock ? "--dock-filter" : "--widget-filter")) : 0);
    if (blur > 0 || (color && color[3] > 0) || (dock && dockSkin)) {
      const box = boxOf(element);
      let pixels = soften(cut(layer, box), blur / CELL);
      if (color) pixels = cover(pixels, [color[0], color[1], color[2]], color[3]);
      if (dock && dockSkin && shell.dataset.dockEffect !== "transparent") pixels = layPhoto(pixels, dockSkin, Number(shellStyle.getPropertyValue("--dock-skin-opacity")) || 1);
      layer = { ...box, pixels };
    }
    layers.set(element, layer);
    return layer;
  };
  const needs = (pixels: Pixels, sub?: boolean): Record<Ink, number> => ({
    light: haloNeed(pixels, "light", sub ? SUB.light : INKS.light),
    dark: haloNeed(pixels, "dark", sub ? SUB.dark : INKS.dark),
  });

  const marks = new Map<HTMLElement, { marks: Marks; vars: Marks }>();
  const range = document.createRange();
  const textPart = (element: HTMLElement, ink: Part["ink"], large?: boolean): Part => {
    const box = boxOf(element);
    // 名稱比格子短很多，只看有字的那一段
    range.selectNodeContents(element);
    const width = Math.min(box.width, (range.getBoundingClientRect().width || box.width) + 4);
    return { ink, element, large, need: needs(cut(surface(element.parentElement), { ...box, x: box.x + (box.width - width) / 2, width })) };
  };
  const glyphParts = (item: HTMLElement): Part[] => {
    if (ownGlyph) return [];
    const plate = item.querySelector<HTMLElement>(".icon-glyph-box:not(.icon-glyph-box-skin)");
    const glyph = plate?.querySelector(".icon-glyph:not(.icon-glyph-hidden), .folder-mini-glyph");
    if (!plate || !glyph) return [];
    const style = styleOf(plate);
    // 有底板（純色、玻璃或自訂 CSS 給的底）就照原樣
    if ((parseAnyColor(style.backgroundColor)?.[3] ?? 0) > 0 || style.backgroundImage !== "none") return [];
    const box = boxOf(plate);
    const folder = plate.classList.contains("folder-glyph-box");
    const size = folder ? box.width : Math.min(box.width, glyph.clientWidth || 32);
    const height = Math.min(box.height, size);
    const edge = 2;
    // 無底板的圖案貼著框的下緣
    const y = folder ? box.y : box.y + box.height - height;
    return [{ ink: "glyph", element: plate, need: needs(cut(surface(item), { x: box.x + (box.width - size) / 2 - edge, y: y - edge, width: size + edge * 2, height: height + edge * 2 })) }];
  };
  const itemUnit = (item: HTMLElement): Unit | null => {
    const label = item.querySelector<HTMLElement>(".icon-label");
    return unitOf(item, [...glyphParts(item), ...label && !ownLabel ? [textPart(label, "label")] : []]);
  };
  const unitOf = (target: HTMLElement, parts: Part[]): Unit | null => parts.length ? {
    target, parts, row: String(Math.round(boxOf(target).y / 12)),
    need: { light: Math.max(...parts.map(part => part.need.light)), dark: Math.max(...parts.map(part => part.need.dark)) },
  } : null;

  const settle = (units: (Unit | null)[]) => {
    const list = units.filter(unit => unit !== null);
    const inks = chooseInks(list);
    // 同一個時鐘的時間和日期不分兩種顏色
    const byTarget = new Map<HTMLElement, { unit: Unit; ink: Ink }[]>();
    list.forEach((unit, at) => byTarget.set(unit.target, [...byTarget.get(unit.target) ?? [], { unit, ink: inks[at] }]));
    for (const [target, group] of byTarget) {
      const parts = group.flatMap(({ unit }) => unit.parts);
      const total = (ink: Ink) => parts.reduce((sum, part) => sum + part.need[ink], 0);
      const ink = group.every(entry => entry.ink === group[0].ink) ? group[0].ink : total("dark") < total("light") ? "dark" : "light";
      for (const part of parts) {
        const need = part.need[ink];
        // 本來的白字就夠清楚：完全照原樣
        if (ink === "light" && need <= 0) continue;
        const host = part.ink === "text" && part.element !== target ? part.element : target;
        for (const element of new Set([target, host])) if (!marks.has(element)) marks.set(element, { marks: {}, vars: {} });
        const at = marks.get(host)!;
        if (part.ink === "glyph") {
          at.marks["data-wallpaper-glyph"] = ink;
          if (need > 0) {
            at.marks["data-wallpaper-glyph-halo"] = "";
            at.vars["--wallpaper-glyph-halo"] = glyphHalo(ink, need);
          }
          continue;
        }
        marks.get(target)!.marks[part.ink === "text" ? "data-wallpaper-text" : "data-wallpaper-ink"] = ink;
        if (part.ink === "text" || !ownShadow) {
          at.marks["data-wallpaper-halo"] = "";
          at.vars["--wallpaper-halo"] = textHalo(ink, need, part.large);
        }
      }
    }
  };

  const all = (root: ParentNode, selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
  for (const grid of all(shell, ".icon-grid")) {
    const units = all(grid, ".icon-item").sort((a, b) => spot(a).x - spot(b).x).map(itemUnit);
    const cards: Unit[] = [];
    if (!ownText) for (const wrap of all(grid, ".widget-wrap")) {
      const clock = wrap.querySelector(".wg-large-time");
      if (clock) {
        // 大時鐘直接壓在桌布上，跟圖示一起看
        for (const line of clock.children) units.push(unitOf(wrap, [textPart(line as HTMLElement, "text", line.classList.contains("wg-lt-time"))]));
        continue;
      }
      const card = wrap.querySelector<HTMLElement>(CARDS);
      if (!card) continue;
      const box = boxOf(card);
      const weather = card.classList.contains("wg-weather") && shell.dataset.widgetEffect !== "transparent";
      const need = { light: 0, dark: 0 };
      // 卡片分六塊看，角落的小字才不會被整張平均掉
      for (let tile = 0; tile < 6; tile++) {
        const pixels = cut(surface(card), { x: box.x + tile % 2 * box.width / 2, y: box.y + Math.floor(tile / 2) * box.height / 3, width: box.width / 2, height: box.height / 3 });
        const part = weather
          ? { light: haloNeed(cover(pixels, WEATHER_VEIL.light, 0.15), "light"), dark: haloNeed(cover(pixels, WEATHER_VEIL.dark, 0.2), "dark") }
          : needs(pixels, true);
        need.light = Math.max(need.light, part.light);
        need.dark = Math.max(need.dark, part.dark);
      }
      const unit = unitOf(wrap, [{ ink: "text", element: wrap, need }]);
      if (unit) cards.push(unit);
    }
    settle(units);
    for (const card of cards) settle([card]);
  }
  settle(all(shell, ".dock > .dock-item").map(itemUnit));
  if (!ownLabel) for (const dots of all(shell, ".page-controls, .folder-dots")) settle([unitOf(dots, [{ ink: "label", element: dots, need: needs(cut(surface(dots), boxOf(dots))) }])]);
  const name = shell.querySelector<HTMLElement>(".folder-name-input");
  settle([
    ...name && !ownLabel ? [unitOf(name, [{ ink: "label", element: name, need: needs(cut(surface(name.parentElement), boxOf(name))) }])] : [],
    ...all(shell, ".folder-app").map(itemUnit),
  ]);

  for (const element of all(shell, MARKS.map(mark => `[${mark}]`).join())) if (!marks.has(element)) unmark(element);
  for (const [copy, value] of kept) setVar(shell, copy, value);
  for (const [element, next] of marks) {
    for (const mark of MARKS) set(element, mark, next.marks[mark] ?? null);
    for (const name of VARS) setVar(element, name, next.vars[name] ?? null);
  }
  // 自訂 CSS 直接寫了名稱或圖案的顏色：字影是配我們選的顏色算的，拿掉
  const mismatch = [...marks].filter(([element, next]) => {
    const ink = (next.marks["data-wallpaper-ink"] ?? next.marks["data-wallpaper-text"]) as Ink | undefined;
    const sample = next.marks["data-wallpaper-text"] ? element.querySelector(".widget-glass") : element.matches("input") ? element : element.querySelector(".icon-label");
    const color = ink && sample && parseAnyColor(getComputedStyle(sample).color);
    return color && INKS[ink].some((channel, at) => Math.abs(channel - color[at]) > 1);
  });
  for (const [element] of mismatch) for (const mark of ["data-wallpaper-ink", "data-wallpaper-halo", "data-wallpaper-text"]) element.removeAttribute(mark);
}

/**
 * 換成自己的照片後，桌面的名稱、線條圖示、時鐘日期看照片該處的明暗選深字或淺字。
 * 沒換桌布時什麼都不做。照片縮小讀一次就留著，滑動翻頁時不會跑。
 * @param watch 排列、元件、資料夾這些一變就要重算的東西
 */
export function useWallpaperInk(shellRef: RefObject<HTMLElement | null>, url: string | null, theme: ThemeProfile, vars: Record<string, string>, dockSkinUrl: string | null, watch: unknown[]) {
  const latest = useRef<() => void>(() => {});
  const cache = useRef<{ url: string; photo: PhotoCopy; key: string; screen: Pixels | null } | null>(null);
  const painted = useRef(0);
  const skin = useRef<{ url: string; photo: PhotoCopy | null } | null>(null);
  const { wallpaperOpacity: opacity, wallpaperScale: scale, wallpaperX: x, wallpaperY: y, wallpaperBlur: blur } = theme;

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    let stopped = false;
    let timer = 0;
    if (!url) {
      cache.current = null;
      latest.current = () => {};
      for (const [, copy] of KEEP) shell.style.removeProperty(copy);
      for (const element of shell.querySelectorAll<HTMLElement>(MARKS.map(mark => `[${mark}]`).join())) unmark(element);
      return;
    }
    const run = () => {
      const kept = cache.current;
      if (stopped || kept?.url !== url || !shell.clientWidth || !shell.querySelector(".icon-grid")) return;
      const fit = { opacity, scale, x, y, blur };
      const key = [shell.clientWidth, shell.clientHeight, opacity, scale, x, y, blur].join();
      if (kept.key !== key) {
        kept.key = key;
        kept.screen = renderScreen(kept.photo, { width: shell.clientWidth, height: shell.clientHeight }, fit, CELL);
      }
      painted.current = performance.now();
      if (kept.screen) paint(shell, kept.screen, theme, vars, skin.current?.url === dockSkinUrl ? skin.current?.photo ?? null : null);
    };
    latest.current = run;
    // 拖圖示時排列會連續變好幾次，停下來再算
    if (cache.current?.url === url) {
      if (performance.now() - painted.current > 200) run();
      else timer = window.setTimeout(run, 200);
    } else void readWallpaper(url).then(photo => {
      if (stopped || !photo) return;
      cache.current = { url, photo, key: "", screen: null };
      run();
    });
    if (dockSkinUrl && skin.current?.url !== dockSkinUrl) void readWallpaper(dockSkinUrl).then(photo => {
      if (stopped) return;
      skin.current = { url: dockSkinUrl, photo };
      run();
    });
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shellRef, url, opacity, scale, x, y, blur, theme.globalCustomCSS, vars, dockSkinUrl, ...watch]);

  const active = Boolean(url);
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || !active) return;
    const again = () => latest.current();
    const resized = new ResizeObserver(again);
    resized.observe(shell);
    const themed = new MutationObserver(again);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-float-theme", "data-float-dark"] });
    return () => {
      resized.disconnect();
      themed.disconnect();
    };
  }, [shellRef, active]);
}
