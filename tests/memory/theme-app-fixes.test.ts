// 主題畫面：晚回來的上傳、共用的圖、沒套用的顏色、鍵盤和輸入法、失敗時的提示。
import test from "node:test";
import assert from "node:assert/strict";
import { mount, tick, type Node } from "./helpers/mini-mount";
import * as themeTypes from "../../lib/theme-types";
import * as colorScheme from "../../lib/color-scheme";

/* eslint-disable @typescript-eslint/no-explicit-any */
const APP = "components/phone-theme-app.tsx";
const profile = (patch: object = {}) => themeTypes.normalizeThemeProfile(patch);
(globalThis as any).document = { querySelector: () => null, body: {}, cookie: "", createElement: () => ({ getContext: () => null }), documentElement: {}, addEventListener() { }, removeEventListener() { } };

(globalThis as any).window = { addEventListener() { }, removeEventListener() { }, clearTimeout() { }, setTimeout: () => 0 };
const config = { PAGE_1_DEFAULT: [] as string[], PAGE_2_DEFAULT: [], PAGE_3_DEFAULT: [], PAGE_4_DEFAULT: [], DOCK_DEFAULT: [], ICONS: {} };

// 一個頁面元件：草稿、存檔、刪檔、上傳都換成替身
function page(name: string, start: object, extra: Record<string, unknown> = {}) {
    let draft = profile(start);
    const deleted: string[] = [], notes: string[] = [];
    let release = (_id: string) => { };
    const render = mount(APP, name, {
        "@/lib/theme-types": themeTypes,
        "react-dom": { createPortal: (child: unknown) => child },
        "@/lib/theme-storage": {
            saveThemeAssetFromBlob: () => new Promise<string>(resolve => { release = resolve; }),
            deleteThemeAsset: async (id: string) => { deleted.push(id); },
            getThemeAssetMap: async () => ({}),
        },
        "@/lib/widget-storage": { loadDIYTemplates: () => [{ bgAssetId: "widget-bg" }] },
        "@/lib/theme-font": { fontDecision: () => "mode" },
        "@/lib/desktop-appearance": { numeric: () => 0 },
        "@/lib/desktop-config": { ICONS: { chat: { label: "甲" }, diary: { label: "乙" } }, PAGE_1_DEFAULT: ["chat", "diary"], PAGE_2_DEFAULT: [], PAGE_3_DEFAULT: [], PAGE_4_DEFAULT: [], DOCK_DEFAULT: [], migrateDesktopLabel: (s: string) => s },
        "@/lib/custom-app-storage": { loadInstalledCustomApps: () => [] },
    });
    const set = (next: any) => { draft = next; };
    const draw = () => render({ draft, getDraft: () => draft, onDraftChange: set, onApply: async (next: any) => set(next), onNotice: (t: string) => notes.push(t), ...extra });
    const file = () => draw().find(n => n.type === "input" && n.props.type === "file")!.props.onChange({ target: { files: [{ name: "a", size: 1 }], value: "" } });
    return { draw, set, file, deleted, notes, draft: () => draft, release: (id: string) => release(id) };
}
const cards = (nodes: Node[]) => nodes.filter(n => String(n.props.className ?? "").startsWith("wp-card") && n.props.role === "button");

test("TH21：上傳途中換了桌布，晚回來的圖只進桌布庫", async () => {
    const ui = page("WallpaperPage", { wallpaperAssetId: "one", wallpaperLibrary: ["one", "two"] });
    const done = ui.file();
    await cards(ui.draw())[1].props.onClick();
    ui.release("late");
    await done;
    assert.equal(ui.draft().wallpaperAssetId, "two");
    assert.deepEqual(ui.draft().wallpaperLibrary, ["one", "two", "late"]);

    const plain = ui.file();
    ui.release("new");
    await plain;
    assert.equal(ui.draft().wallpaperAssetId, "new");
});

test("TH27：桌布卡用 Enter、空白鍵可以選；刪除鈕的按鍵不算", async () => {
    const ui = page("WallpaperPage", { wallpaperAssetId: "one", wallpaperLibrary: ["one", "two"] });
    const press = async (key: string, inner = false) => {
        const self = {};
        cards(ui.draw())[1].props.onKeyDown({ key, currentTarget: self, target: inner ? {} : self, preventDefault() { } });
        await tick();
    };
    await press("Enter", true);
    assert.equal(ui.draft().wallpaperAssetId, "one");
    await press("Enter");
    assert.equal(ui.draft().wallpaperAssetId, "two");
    await press(" ");
    assert.equal(ui.draft().wallpaperAssetId, null);
});

test("TH23／25：字型上傳回來時，以當下的文字設定為底", async () => {
    const ui = page("TextScalePage", {});
    const done = ui.file();
    ui.set(profile({ cssOverrides: { "--float-type-mode": "serif", "--status-island-visibility": "hidden" } }));
    ui.release("font-a");
    await done;
    assert.equal(ui.draft().fontAssetId, "font-a");
    assert.equal(ui.draft().cssOverrides["--float-type-mode"], "serif");
    assert.equal(ui.draft().cssOverrides["--status-island-visibility"], "hidden");
});

test("TH19：還原一個圖示，別的圖示還在用的圖不刪", async () => {
    const ui = page("IconSkinPage", { iconSkins: { chat: "shared", diary: "shared" } });
    const restore = async (label: string) => {
        ui.draw().find(n => n.props["aria-label"] === `更換${label}圖示`)!.props.onClick();
        ui.draw().find(n => n.props["aria-label"] === `還原${label}圖示`)!.props.onClick({ stopPropagation() { } });
        await ui.draw().find(n => n.props.title === "確定要還原這個圖示嗎？")!.props.onConfirm();
    };
    await restore("甲");
    assert.deepEqual([ui.draft().iconSkins.chat, ui.draft().iconSkins.diary, ui.deleted], [undefined, "shared", []]);
    await restore("乙");
    assert.deepEqual(ui.deleted, ["shared"]);
    // 自製元件的底圖還在用的那張也留著
    ui.set(profile({ iconSkins: { chat: "widget-bg" } }));
    await restore("甲");
    assert.deepEqual(ui.deleted, ["shared"]);
});

test("TH15／17：只有協定的網址、空白套用，都不蓋掉上傳的圖", async () => {
    const ui = page("IconSkinPage", { iconSkins: { chat: "mine" } });
    ui.draw().find(n => n.props["aria-label"] === "更換甲圖示")!.props.onClick();
    const apply = async (value: string) => {
        ui.draw().find(n => n.props["aria-label"] === "甲圖示 URL")!.props.onChange({ target: { value } });
        ui.draw().find(n => n.type === "button" && n.props.children === "套用 URL")!.props.onClick();
        await tick();
    };
    await apply("https://");
    await apply("");
    assert.equal(ui.draft().iconSkins.chat, "mine");
    assert.equal(ui.notes.length, 2);
    await apply("https://example.test/a.png");
    assert.equal(ui.draft().iconSkins.chat, "https://example.test/a.png");
});

test("TH09：存不進去時不說已套用", async () => {
    const ui = page("GlobalCSSPage", { globalCustomCSS: "p{}" }, { onApply: async () => { throw new Error("滿了"); } });
    await ui.draw().find(n => n.type === "button" && n.props.children === "套用")!.props.onClick();
    await tick();
    assert.equal(ui.notes.length, 1);
    assert.doesNotMatch(ui.notes[0], /已套用/);
});

// 主題色頁要能「離開」，所以自己做一個會記清除函式的 React 替身
function palette(start: object) {
    const slots: any[] = [], leaving: Array<() => void> = [];
    let cursor = 0, draft = profile(start);
    const react = {
        useState: (initial: any) => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v: any) => { slots[i] = v; }]; },
        useRef: (current: any) => slots[cursor++] ??= { current },
        useEffect: () => { },
        // 只記「離開這一頁」要跑的清除（依賴是空陣列的那個）
        useLayoutEffect: (fn: any, deps: unknown[]) => { if (deps.length) return; const i = cursor++; if (!(i in slots)) { slots[i] = true; leaving.push(fn()); } },
    };
    const render = mount(APP, "PalettePresetPage", { react, "@/lib/theme-types": themeTypes, "@/lib/desktop-config": config });
    const notes: string[] = [];
    const draw = () => { cursor = 0; return render({ draft, onDraftChange: (n: any) => { draft = n; }, onApply: async (n: any) => { draft = n; }, onNotice: (t: string) => notes.push(t) }); };
    const change = (value: string) => {
        if (!draw().some(n => n.props.type === "color")) draw().find(n => typeof n.props.onClick === "function" && String(n.props.className).includes("cursor-pointer"))!.props.onClick();
        draw().find(n => n.props.type === "color")!.props.onChange({ target: { value } });
    };
    return { draw, change, notes, leave: () => { draw(); leaving.splice(0).forEach(f => f()); }, color: () => draft.cssOverrides["--c-header-bg"] };
}

test("TH13：改了顏色沒按套用就離開，改回原本的", () => {
    const ui = palette({ cssOverrides: { "--c-header-bg": "#111111" } });
    ui.change("#222222");
    ui.change("#333333");
    ui.leave();
    assert.equal(ui.color(), "#111111");
    assert.equal(ui.notes.length, 1);
});

test("TH13：按過套用的顏色，離開後保留", async () => {
    const ui = palette({ cssOverrides: { "--c-header-bg": "#111111" } });
    ui.change("#222222");
    await ui.draw().find(n => n.type === "button" && String(n.props.className).includes("ui-btn-primary"))!.props.onClick();
    ui.leave();
    assert.equal(ui.color(), "#222222");
    assert.deepEqual(ui.notes, ["主題色已套用"]);
});

test("TH03：輸入法選字的 Enter 不會存預設", () => {
    let saved = 0;
    const render = mount(APP, "PhoneThemeApp", {
        "@/lib/theme-types": themeTypes,
        "react-dom": { createPortal: (child: unknown) => child },
        "@/lib/theme-preset-storage": { readThemePresets: () => [], saveThemePreset: () => { saved++; return { name: "甲" }; } },
        "@/lib/desktop-config": config,
        "@/lib/desktop-appearance": { surfaceSettings: () => ({ material: "a" }), MATERIALS: {}, GLYPHS: {} },
    });
    (globalThis as any).sessionStorage = { getItem: () => null };
    const draw = () => render({ draft: profile(), widgets: [], pageIcons: {}, iconSkins: {}, onNotice() { }, onDraftChange() { }, onPreviewChange() { } });
    draw().find(n => String(n.props.className).includes("card-featured"))!.props.onClick();
    const enter = (isComposing: boolean, keyCode: number) => draw().find(n => n.props.placeholder === "輸入預設名稱")!.props.onKeyDown({ key: "Enter", keyCode, nativeEvent: { isComposing } });
    enter(true, 229);
    enter(false, 229);
    assert.equal(saved, 0);
    enter(false, 13);
    assert.equal(saved, 1);
});

test("TH05：別的分頁改成跟隨手機，按鈕跟著換", () => {
    const listeners: Record<string, () => void> = {};
    let stored = "light";
    (globalThis as any).window = { localStorage: { getItem: () => stored }, addEventListener: (type: string, f: () => void) => { listeners[type] = f; }, removeEventListener() { } };
    (globalThis as any).MutationObserver = class { observe() { } disconnect() { } };
    (globalThis as any).document.documentElement = { getAttribute: () => null };
    const render = mount("components/color-scheme-picker.tsx", "ColorSchemePicker", { "@/lib/color-scheme": colorScheme });
    const pressed = () => render({ onNotice() { } }).find(n => n.type === "button" && n.props.children === "跟隨手機")!.props["aria-pressed"];
    assert.equal(pressed(), false);
    stored = "auto";
    listeners.storage();
    assert.equal(pressed(), true);
});
