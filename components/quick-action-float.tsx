"use client";

import { chatApiConfigs, withNonChatNote } from "@/lib/chat-api-configs";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type CSSProperties } from "react";
import { BookOpen, Check, ChevronDown, Code2, SlidersHorizontal, UserRound, X } from "lucide-react";
import { CHAT_APP_SETTINGS_UPDATED_EVENT, loadChatAppSettings } from "@/lib/chat-storage";
import {
    DEFAULT_FLOAT_BALL_STYLE,
    FLOAT_BALL_OPACITY_VALUES,
    FLOAT_BALL_STYLE_UPDATED_EVENT,
    loadFloatBallStyle,
    readableForeground,
    type FloatBallStyle,
} from "@/lib/float-ball-style";
import {
    getFloatingDockState,
    subscribeFloatingDockState,
    expandFloatingDock,
    collapseFloatingDock,
    setFloatingDockAnchor,
    setActiveFloatingTool,
    clampFloatingDockAnchor,
} from "@/lib/floating-dock-store";
import {
    getCharacterBinding,
    loadApiConfigs,
    loadBindingConfig,
    loadWorldBooks,
    saveBindingConfig,
    setCharacterBinding,
} from "@/lib/settings-storage";
import type { ApiConfig, BindingConfig, BindingSlot, WorldBookConfig } from "@/lib/settings-types";
import { loadCharacters } from "@/lib/character-storage";
import { CHARACTER_VIEW_UPDATED_EVENT, orderCharacters } from "@/lib/character-view";
import { readThemeProfile } from "@/lib/theme-storage";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import type { Character } from "@/lib/character-types";
import { WORLD_BOOK_GROUPS_CHANGED_EVENT, groupOfBook, loadWorldBookGroups, type WorldBookGroup } from "@/lib/worldbook-groups";
import { ConfirmDialog } from "@/components/ui/modal";

type QuickScope = "global" | "character";
type FloatingPosition = { left: number; top: number };
type TuckState = { side: "left" | "right"; x: number };
const IDLE_TUCK_DELAY_MS = 4000;
type PopoverPosition = { left: number; top: number };
type FloatingDragState = {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    left: number;
    top: number;
    maxLeft: number;
    maxTop: number;
    moved: boolean;
};

const EMPTY_BINDING_CONFIG: BindingConfig = { globalDefaults: {}, characterBindings: [] };

function clampFloatingPosition(value: number, max: number): number {
    return Math.min(Math.max(12, value), max);
}

/** 找不到就回空字串：那個 API 已經刪了，送出時會直接報錯，不會改用別個 */
function apiName(items: ApiConfig[], id?: string): string {
    const api = items.find(item => item.id === id);
    return api ? api.name || api.defaultModel || api.provider : "";
}

/** 掛著的書還在幾本。刪掉的書編號會留在綁定裡（復原刪除要用），這裡只是不算進去 */
function countHung(books: WorldBookConfig[], ids: readonly string[]): number {
    return books.filter(book => ids.includes(book.id)).length;
}

/** 跟世界書頁同一個順序：各分組照存的順序，沒分組的放最後；沒有書的組不列 */
function bookSections(books: WorldBookConfig[], groups: WorldBookGroup[]) {
    return [
        ...groups.map(group => ({ id: group.id, name: group.name, off: !group.enabled, books: books.filter(book => groupOfBook(book, groups)?.id === group.id) })),
        { id: "", name: "未分組", off: false, books: books.filter(book => !groupOfBook(book, groups)) },
    ].filter(section => section.books.length > 0);
}

function getStatusSafeTop(element: HTMLElement): number {
    const raw = window.getComputedStyle(element).getPropertyValue("--safe-area-top");
    const safeAreaTop = Number.parseFloat(raw);
    return Math.max(72, (Number.isFinite(safeAreaTop) ? safeAreaTop : 48) + 18);
}

/** 使用者自己定過這幾個顏色沒有；沒有的話深色在每個 App 裡都用跟桌面同一套透灰 */
export function hasOwnColors(): boolean {
    const theme = readThemeProfile();
    return ["--c-panel", "--c-text-title", "--c-text", "--c-icon-active"].some(name =>
        Boolean(theme.cssOverrides?.[name]) || new RegExp(`${name}\\s*:`).test(theme.globalCustomCSS || ""));
}

export function QuickActionFloat() {
    const [enabled, setEnabled] = useState(false);
    const [open, setOpen] = useState(false);
    const [scope, setScope] = useState<QuickScope>("global");
    const [selectedCharId, setSelectedCharId] = useState("");
    const [config, setConfig] = useState<BindingConfig>(EMPTY_BINDING_CONFIG);
    const [apiConfigs, setApiConfigs] = useState<ApiConfig[]>([]);
    const [worldBooks, setWorldBooks] = useState<WorldBookConfig[]>([]);
    const [bookGroups, setBookGroups] = useState<WorldBookGroup[]>([]);
    const [openGroupIds, setOpenGroupIds] = useState<string[]>([]);
    const [apiListOpen, setApiListOpen] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);
    const [characters, setCharacters] = useState<Character[]>([]);
    const [floatingPosition, setFloatingPosition] = useState<FloatingPosition | null>(null);
    const [popoverPosition, setPopoverPosition] = useState<PopoverPosition | null>(null);
    const [draggingFloatingButton, setDraggingFloatingButton] = useState(false);
    const [floatingDockEnabled, setFloatingDockEnabled] = useState(false);
    const [promptViewerEnabled, setPromptViewerEnabled] = useState(false);
    const [ballStyle, setBallStyle] = useState<FloatBallStyle>(DEFAULT_FLOAT_BALL_STYLE);
    const [tuck, setTuck] = useState<TuckState | null>(null);
    const [idleTick, setIdleTick] = useState(0);
    const dockState = useSyncExternalStore(subscribeFloatingDockState, getFloatingDockState, getFloatingDockState);
    const layerRef = useRef<HTMLDivElement | null>(null);
    const floatingButtonRef = useRef<HTMLButtonElement | null>(null);
    const floatingDragRef = useRef<FloatingDragState | null>(null);
    const suppressFloatingClickRef = useRef(false);

    const handleClose = useCallback(() => {
        setOpen(false);
        setConfirmClear(false);
        if (floatingDockEnabled) {
            collapseFloatingDock();
        }
    }, [floatingDockEnabled]);

    const bumpIdle = useCallback(() => setIdleTick(tick => tick + 1), []);

    useEffect(() => {
        const sync = () => setBallStyle(loadFloatBallStyle());
        sync();
        window.addEventListener(FLOAT_BALL_STYLE_UPDATED_EVENT, sync);
        return () => window.removeEventListener(FLOAT_BALL_STYLE_UPDATED_EVENT, sync);
    }, []);

    // 閒置 4 秒自動貼邊藏半顆；只用一個 setTimeout，任何互動（idleTick 變動）都會重設。貼邊收攏模式有自己的停靠機制，這裡不介入。
    useEffect(() => {
        if (!enabled || open || draggingFloatingButton || floatingDockEnabled) {
            setTuck(null);
            return;
        }
        const timer = setTimeout(() => {
            const button = floatingButtonRef.current;
            const parent = button?.offsetParent instanceof HTMLElement ? button.offsetParent : null;
            if (!button || !parent) return;
            const parentWidth = parent.clientWidth;
            const size = button.offsetWidth;
            const center = button.offsetLeft + size / 2;
            const side = center < parentWidth / 2 ? "left" : "right";
            setTuck({ side, x: side === "left" ? -center : parentWidth - center });
        }, IDLE_TUCK_DELAY_MS);
        return () => clearTimeout(timer);
    }, [enabled, open, draggingFloatingButton, floatingDockEnabled, idleTick]);

    const reloadData = useCallback(() => {
        const nextCharacters = orderCharacters(loadCharacters());
        setConfig(loadBindingConfig());
        setApiConfigs(loadApiConfigs());
        setWorldBooks(loadWorldBooks());
        setBookGroups(loadWorldBookGroups());
        setCharacters(nextCharacters);
        setSelectedCharId(prev => {
            if (prev && nextCharacters.some(character => character.id === prev)) return prev;
            return pickDefaultCharacterId(nextCharacters);
        });
    }, []);

    useEffect(() => {
        const syncEnabled = (event?: Event) => {
            const detail = (event as CustomEvent | undefined)?.detail;
            const settings = loadChatAppSettings();
            const nextEnabled = typeof detail?.quickActionEnabled === "boolean"
                ? detail.quickActionEnabled
                : settings.quickActionEnabled === true;
            setEnabled(nextEnabled);
            setPromptViewerEnabled(typeof detail?.promptViewerEnabled === "boolean" ? detail.promptViewerEnabled : settings.promptViewerEnabled === true);
            setFloatingDockEnabled(typeof detail?.floatingDockEnabled === "boolean" ? detail.floatingDockEnabled : settings.floatingDockEnabled === true);
            if (!nextEnabled) setOpen(false);
        };
        syncEnabled();
        window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnabled);
        return () => window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnabled);
    }, []);

    useEffect(() => {
        if (!enabled) return;
        reloadData();
        const handleBindingsUpdated = () => reloadData();
        const handleFocus = () => reloadData();
        window.addEventListener("settings-bindings-updated", handleBindingsUpdated);
        window.addEventListener("focus", handleFocus);
        window.addEventListener(CHARACTER_VIEW_UPDATED_EVENT, reloadData);
        window.addEventListener(WORLD_BOOK_GROUPS_CHANGED_EVENT, reloadData);
        return () => {
            window.removeEventListener("settings-bindings-updated", handleBindingsUpdated);
            window.removeEventListener("focus", handleFocus);
            window.removeEventListener(CHARACTER_VIEW_UPDATED_EVENT, reloadData);
            window.removeEventListener(WORLD_BOOK_GROUPS_CHANGED_EVENT, reloadData);
        };
    }, [enabled, reloadData]);

    useEffect(() => {
        if (!open) return;
        const handlePointerDown = (event: PointerEvent) => {
            if (!layerRef.current?.contains(event.target as Node)) {
                handleClose();
            }
        };
        document.addEventListener("pointerdown", handlePointerDown);
        return () => document.removeEventListener("pointerdown", handlePointerDown);
    }, [open, handleClose]);

    useEffect(() => {
        if (!floatingDockEnabled || !dockState.isExpanded || open) return;
        const handleOutside = (e: PointerEvent) => {
            const target = e.target as HTMLElement | null;
            if (!target?.closest(".prompt-viewer-float-button")) {
                collapseFloatingDock();
            }
        };
        const timer = setTimeout(() => {
            document.addEventListener("pointerdown", handleOutside);
        }, 60);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("pointerdown", handleOutside);
        };
    }, [floatingDockEnabled, dockState.isExpanded, open]);

    // 貼邊座標是按畫素持久化的，換了視口尺寸要先夾回螢幕內，否則球可能落在螢幕外碰不到
    useLayoutEffect(() => {
        if (!floatingDockEnabled) return;
        const layer = layerRef.current;
        if (!layer) return;
        const apply = () => {
            const rect = layer.getBoundingClientRect();
            clampFloatingDockAnchor(rect.width, rect.height);
        };
        apply();
        window.addEventListener("resize", apply);
        return () => window.removeEventListener("resize", apply);
    }, [floatingDockEnabled, enabled]);

    useLayoutEffect(() => {
        const layer = layerRef.current;
        const button = floatingButtonRef.current;
        if (!open || !layer || !button) {
            setPopoverPosition(null);
            return;
        }
        const rect = layer.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        const posAnchor = (draggingFloatingButton && floatingPosition)
            ? floatingPosition
            : (dockState.anchorPosition)
                ? dockState.anchorPosition
                : (floatingPosition ?? {
                    left: buttonRect.left - rect.left,
                    top: buttonRect.top - rect.top,
                });
        const width = Math.min(344, rect.width - 32);
        const statusSafeTop = getStatusSafeTop(layer);
        const estimatedHeight = Math.min(520, Math.max(240, rect.height - statusSafeTop - 12));
        const left = posAnchor.left - width - 8;
        const top = posAnchor.top - estimatedHeight - 8;
        const maxTop = Math.max(statusSafeTop, rect.height - estimatedHeight - 12);
        setPopoverPosition({
            left: Math.min(Math.max(12, left), Math.max(12, rect.width - width - 12)),
            top: Math.min(Math.max(statusSafeTop, top), maxTop),
        });
    }, [open, floatingPosition, dockState.anchorPosition, draggingFloatingButton]);

    const currentSlot: BindingSlot = useMemo(() => {
        if (scope === "global") return config.globalDefaults || {};
        if (!selectedCharId) return {};
        return getCharacterBinding(config, selectedCharId).defaults;
    }, [config, scope, selectedCharId]);

    const selectedCharacter = useMemo(
        () => characters.find(character => character.id === selectedCharId) || null,
        [characters, selectedCharId]
    );
    const selectedWorldBookIds = currentSlot.worldBookIds || [];
    const sections = useMemo(() => bookSections(worldBooks, bookGroups), [worldBooks, bookGroups]);
    // 跟 resolveBinding 同一個規則：自己有綁（就算書都刪了）就不讀全域的；加掛的兩邊都讀
    const globalBookIds = config.globalDefaults.worldBookIds || [];
    const ownBookCount = countHung(worldBooks, selectedWorldBookIds);
    const addsToGlobal = scope === "character" && currentSlot.worldBookMode === "append";
    const inheritsBooks = scope === "character" && (selectedWorldBookIds.length === 0 || (addsToGlobal && ownBookCount === 0));
    const effectiveBookCount = countHung(worldBooks, inheritsBooks ? globalBookIds : addsToGlobal ? [...globalBookIds, ...selectedWorldBookIds] : selectedWorldBookIds);

    const persistConfig = useCallback((next: BindingConfig) => {
        setConfig(next);
        saveBindingConfig(next);
    }, []);

    const updateApiConfig = useCallback((apiConfigId: string | undefined) => {
        if (scope === "global") {
            persistConfig({ ...config, globalDefaults: { ...config.globalDefaults, apiConfigId: apiConfigId || undefined } });
            return;
        }
        if (!selectedCharId) return;
        const binding = getCharacterBinding(config, selectedCharId);
        persistConfig(setCharacterBinding(config, {
            ...binding,
            defaults: { ...binding.defaults, apiConfigId: apiConfigId || undefined },
        }));
    }, [config, persistConfig, scope, selectedCharId]);

    const updateWorldBooks = useCallback((worldBookIds: string[]) => {
        const nextIds = worldBookIds.length > 0 ? worldBookIds : undefined;
        if (scope === "global") {
            persistConfig({ ...config, globalDefaults: { ...config.globalDefaults, worldBookIds: nextIds } });
            return;
        }
        if (!selectedCharId) return;
        const binding = getCharacterBinding(config, selectedCharId);
        persistConfig(setCharacterBinding(config, {
            ...binding,
            defaults: { ...binding.defaults, worldBookIds: nextIds },
        }));
    }, [config, persistConfig, scope, selectedCharId]);

    const toggleWorldBook = useCallback((worldBookId: string) => {
        const next = selectedWorldBookIds.includes(worldBookId)
            ? selectedWorldBookIds.filter(id => id !== worldBookId)
            : [...selectedWorldBookIds, worldBookId];
        updateWorldBooks(next);
    }, [selectedWorldBookIds, updateWorldBooks]);

    function getFloatingButtonBounds(button: HTMLButtonElement, currentPos: FloatingPosition | null) {
        const parent = button.offsetParent instanceof HTMLElement ? button.offsetParent : null;
        const parentRect = parent?.getBoundingClientRect() ?? {
            left: 0,
            top: 0,
            width: window.innerWidth,
            height: window.innerHeight,
        };
        // 始終使用未變換的純淨佈局座標：優先使用 state 中的位置，若初始未拖拽則取 offsetLeft / offsetTop（不受 CSS transform 影響）
        const left = currentPos ? currentPos.left : button.offsetLeft;
        const top = currentPos ? currentPos.top : button.offsetTop;
        return {
            left,
            top,
            maxLeft: Math.max(12, parentRect.width - button.offsetWidth - 12),
            maxTop: Math.max(12, parentRect.height - button.offsetHeight - 12),
            parentWidth: parentRect.width,
            parentHeight: parentRect.height,
        };
    }

    function handleFloatingPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
        const isDual = floatingDockEnabled && promptViewerEnabled && enabled;
        const isQuickPrimary = !isDual || dockState.primaryTool === "quick-action";
        if (dockState.isExpanded || (isDual && !isQuickPrimary)) {
            // 展開挑選模式、或並非當前停靠的主球時，不接受拖拽
            return;
        }
        event.stopPropagation();
        bumpIdle();
        const button = event.currentTarget;
        const anchor = isDual ? dockState.anchorPosition : null;
        const bounds = getFloatingButtonBounds(button, (isDual && anchor) ? anchor : floatingPosition);
        // 手指拖完不會補點擊，上一次拖曳留下的「忽略下一次點擊」要在新的一次按下時清掉
        suppressFloatingClickRef.current = false;
        floatingDragRef.current = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            left: bounds.left,
            top: bounds.top,
            maxLeft: bounds.maxLeft,
            maxTop: bounds.maxTop,
            moved: false,
        };
        // 不在 pointerDown 立即 setDraggingFloatingButton(true)，避免普通點選時瞬間取消 is-docked 產生動畫抖動
        button.setPointerCapture(event.pointerId);
    }

    function handleFloatingPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
        const drag = floatingDragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const deltaX = event.clientX - drag.startClientX;
        const deltaY = event.clientY - drag.startClientY;
        if (!drag.moved) {
            // 超過 3px 移動閾值才判定為拖拽，杜絕手指/滑鼠微小震顫把貼邊位移寫入 floatingPosition
            if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
                drag.moved = true;
                setTuck(null);
                setDraggingFloatingButton(true);
            } else {
                return;
            }
        }
        setFloatingPosition({
            left: clampFloatingPosition(drag.left + deltaX, drag.maxLeft),
            top: clampFloatingPosition(drag.top + deltaY, drag.maxTop),
        });
    }

    function handleFloatingPointerEnd(event: ReactPointerEvent<HTMLButtonElement>) {
        const drag = floatingDragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        event.stopPropagation();
        if (drag.moved) {
            suppressFloatingClickRef.current = true;
            if (floatingDockEnabled) {
                // Auto-snap to closest edge (left or right)
                const bounds = getFloatingButtonBounds(event.currentTarget, floatingPosition);
                const midX = bounds.parentWidth / 2;
                const currentX = drag.left + (event.clientX - drag.startClientX);
                const currentTop = drag.top + (event.clientY - drag.startClientY);
                const isLeft = currentX < midX;
                const snappedLeft = isLeft ? 18 : Math.max(18, bounds.parentWidth - event.currentTarget.offsetWidth - 18);
                const snappedTop = clampFloatingPosition(currentTop, bounds.maxTop);
                const newPos = { left: snappedLeft, top: snappedTop };
                setFloatingPosition(newPos);
                setFloatingDockAnchor({ ...newPos, dockSide: isLeft ? "left" : "right" });
                if (!open) {
                    collapseFloatingDock();
                }
            }
        }

        floatingDragRef.current = null;
        setDraggingFloatingButton(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
    }

    function handleFloatingButtonClick(event: ReactMouseEvent<HTMLButtonElement>) {
        event.stopPropagation();
        if (suppressFloatingClickRef.current) {
            suppressFloatingClickRef.current = false;
            return;
        }

        // 藏邊的球：第一下只滑出來（不開面板），第二下才開，避免藏著時誤觸
        if (tuck) {
            setTuck(null);
            bumpIdle();
            return;
        }
        bumpIdle();

        // If already open, clicking it collapses back to dock
        if (open) {
            handleClose();
            return;
        }

        if (floatingDockEnabled) {
            const isDual = promptViewerEnabled && enabled;
            const isQuickPrimary = !isDual || dockState.primaryTool === "quick-action";
            // Dual-ball mode: if currently docked as primary and not expanded, clicking expands both balls!
            if (isDual && isQuickPrimary && dockState.isDocked && !dockState.isExpanded) {
                expandFloatingDock();
                return;
            }
            setActiveFloatingTool("quick-action");
        }

        reloadData();
        setOpenGroupIds([]);
        setApiListOpen(false);
        setOpen(true);
    }

    // 聊天室開著時，球若壓到底部輸入列就暫時往上讓開（不改記住的位置）；離開聊天室自動回原位。
    const [inputLift, setInputLift] = useState(0);
    useVisibleInterval(() => {
        const ball = layerRef.current?.querySelector<HTMLElement>(".float-ball");
        const bars = Array.from(document.querySelectorAll<HTMLElement>(".chat-input-bar"));
        const bar = bars.find(el => el.getClientRects().length > 0 && el.getBoundingClientRect().height > 0);
        if (!ball || !bar || open || draggingFloatingButton) { setInputLift(v => (v && !draggingFloatingButton ? 0 : v)); return; }
        const r = ball.getBoundingClientRect();
        const baseBottom = r.bottom + inputLift;
        const barTop = bar.getBoundingClientRect().top;
        const next = baseBottom > barTop - 8 ? Math.round(baseBottom - (barTop - 8)) : 0;
        setInputLift(v => (Math.abs(v - next) > 2 ? next : v));
    }, 700, enabled);

    if (!enabled) return null;

    const characterDisabled = scope === "character" && characters.length === 0;
    const globalApiId = config.globalDefaults.apiConfigId;
    /** 誤選到向量的那組照樣顯示，後面寫明不能聊天 */
    const apiLabel = (id?: string) => {
        const name = apiName(apiConfigs, id);
        return name && withNonChatNote(name, apiConfigs.find(api => api.id === id), config);
    };
    const pickableApis = chatApiConfigs(apiConfigs, config, currentSlot.apiConfigId);
    const inheritApiLabel = scope === "global"
        ? "未設定"
        : globalApiId
            ? `繼承全域：${apiLabel(globalApiId) || "API 已刪，請重選"}`
            : "繼承全域";
    const currentApiLabel = currentSlot.apiConfigId
        ? apiLabel(currentSlot.apiConfigId) || "原本選的 API 已經刪了，請重選"
        : inheritApiLabel;
    const bookCountLabel = effectiveBookCount > 0 ? `已掛 ${effectiveBookCount} 本` : "沒有掛世界書";
    const extraBookCount = addsToGlobal && !inheritsBooks ? effectiveBookCount - ownBookCount : 0;
    const worldBookLabel = inheritsBooks ? `繼承全域：${bookCountLabel}` : extraBookCount > 0 ? `${bookCountLabel}（全域 ${extraBookCount} 本）` : bookCountLabel;
    const pickApi = (id: string | undefined) => { updateApiConfig(id); setApiListOpen(false); };
    const popoverStyle: CSSProperties | undefined = popoverPosition
        ? { left: popoverPosition.left, top: popoverPosition.top }
        : undefined;

    const isDual = floatingDockEnabled && promptViewerEnabled && enabled;
    const isQuickPrimary = !isDual || dockState.primaryTool === "quick-action";
    const isPromptViewerActive = floatingDockEnabled && promptViewerEnabled && dockState.activeTool === "prompt-viewer";

    const isHiddenBehind = isDual && !isQuickPrimary && !open && !dockState.isExpanded;
    const isDocked = floatingDockEnabled && !open && (
        isQuickPrimary ? (dockState.isDocked && !draggingFloatingButton) : false
    );
    const isOpen = open;
    const isExpanded = floatingDockEnabled && !open && dockState.isExpanded;
    const isPaired = isDual && !isQuickPrimary && !open && dockState.isExpanded;
    const dockSide = dockState.dockSide;
    const anchor = isDual ? dockState.anchorPosition : null;

    const buttonClass = [
        "prompt-viewer-float-button",
        "quick-action-float-button",
        "float-ball",
        isHiddenBehind ? "is-hidden-behind" : "",
        isDocked ? "is-docked" : "",
        isOpen ? "is-open" : "",
        isExpanded ? "is-expanded" : "",
        isPaired ? "is-paired" : "",
    ].filter(Boolean).join(" ");

    let buttonStyle: CSSProperties | undefined;
    if (draggingFloatingButton && floatingPosition) {
        buttonStyle = { left: floatingPosition.left, top: floatingPosition.top };
    } else if (isDual && anchor) {
        buttonStyle = { left: anchor.left, top: anchor.top };
    } else if (floatingPosition) {
        buttonStyle = { left: floatingPosition.left, top: floatingPosition.top };
    } else if (isDual) {
        buttonStyle = { bottom: 148, right: 18 };
    }
    const ballVars: Record<string, string> = {
        "--float-ball-idle-opacity": String(FLOAT_BALL_OPACITY_VALUES[ballStyle.opacity]),
    };
    if (ballStyle.color) {
        ballVars["--float-ball-bg"] = ballStyle.color;
        ballVars["--float-ball-fg"] = readableForeground(ballStyle.color);
    }
    const isTucked = !!tuck && !open && !draggingFloatingButton && !floatingDockEnabled;
    if (isTucked && tuck) ballVars["--float-ball-tuck-x"] = `${tuck.x}px`;
    if (inputLift > 0 && !draggingFloatingButton && !open) ballVars["--float-ball-lift"] = `${inputLift}px`;
    buttonStyle = { ...buttonStyle, ...(ballVars as CSSProperties) };
    if (isPromptViewerActive) {
        buttonStyle = { ...buttonStyle, display: "none" };
    }

    return (
        <div className="quick-action-layer" ref={layerRef}>
            <button
                ref={floatingButtonRef}
                type="button"
                className={buttonClass}
                aria-label="開啟快捷操作"
                data-positioned={(isDual ? !!anchor : !!floatingPosition) ? "" : undefined}
                data-dragging={draggingFloatingButton ? "" : undefined}
                data-tucked={isTucked ? tuck?.side : undefined}
                data-has-image={ballStyle.image ? "" : undefined}
                onPointerEnter={bumpIdle}
                data-dock-side={floatingDockEnabled ? dockSide : undefined}
                onPointerDown={handleFloatingPointerDown}
                onPointerMove={handleFloatingPointerMove}
                onPointerUp={handleFloatingPointerEnd}
                onPointerCancel={handleFloatingPointerEnd}
                onClick={handleFloatingButtonClick}
                style={buttonStyle}
            >
                {ballStyle.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="float-ball-image" src={ballStyle.image} alt="" draggable={false} />
                ) : (
                    <SlidersHorizontal size={24} strokeWidth={1.9} />
                )}
            </button>

            {open ? (
                <div
                    className="quick-action-popover"
                    data-own-colors={hasOwnColors() ? "" : undefined}
                    data-positioned={popoverPosition ? "" : undefined}
                    style={popoverStyle}
                    role="dialog"
                    aria-label="快捷操作"
                    onClick={event => event.stopPropagation()}
                >
                    <div className="quick-action-header">
                        <div className="quick-action-title">
                            <span className="quick-action-title-icon"><SlidersHorizontal size={18} /></span>
                            <div>
                                <h3>快捷操作</h3>
                                <p>{scope === "global" ? "全域預設" : selectedCharacter?.name || "角色預設"}</p>
                            </div>
                        </div>
                        <button type="button" className="quick-action-icon-btn" onClick={handleClose} aria-label="關閉快捷操作">
                            <X size={18} />
                        </button>
                    </div>

                    <div className="quick-action-body">
                        <div className="quick-action-tabs" role="tablist" aria-label="綁定範圍">
                            <button
                                type="button"
                                data-active={scope === "global"}
                                onClick={() => { setScope("global"); setApiListOpen(false); }}
                            >
                                全域
                            </button>
                            <button
                                type="button"
                                data-active={scope === "character"}
                                onClick={() => { setScope("character"); setApiListOpen(false); }}
                            >
                                角色
                            </button>
                        </div>

                        {scope === "character" ? (
                            <label className="quick-action-select-wrap">
                                <span><UserRound size={16} />角色</span>
                                <div className="quick-action-select-shell">
                                    <select
                                        value={selectedCharId}
                                        onChange={event => setSelectedCharId(event.target.value)}
                                        disabled={characters.length === 0}
                                    >
                                        {characters.length === 0 ? (
                                            <option value="">暫無角色</option>
                                        ) : characters.map(character => (
                                            <option key={character.id} value={character.id}>{character.name}</option>
                                        ))}
                                    </select>
                                    <ChevronDown size={16} />
                                </div>
                            </label>
                        ) : null}

                        <section className="quick-action-section" data-disabled={characterDisabled ? "" : undefined}>
                            <div className="quick-action-select-wrap">
                                <span><Code2 size={16} />API</span>
                                <button
                                    type="button"
                                    className="quick-action-select-shell"
                                    aria-label={`API：${currentApiLabel}`}
                                    aria-expanded={apiListOpen}
                                    disabled={characterDisabled}
                                    onClick={() => setApiListOpen(value => !value)}
                                >
                                    <span>{currentApiLabel}</span>
                                    <ChevronDown size={16} />
                                </button>
                            </div>
                            {apiListOpen ? (
                                <div className="quick-action-option-list">
                                    <button
                                        type="button"
                                        className="quick-action-option"
                                        data-selected={!currentSlot.apiConfigId}
                                        disabled={characterDisabled}
                                        onClick={() => pickApi(undefined)}
                                    >
                                        <span>{inheritApiLabel}</span>
                                        {!currentSlot.apiConfigId ? <Check size={15} /> : null}
                                    </button>
                                    {pickableApis.length === 0 ? (
                                        <div className="quick-action-empty">暫無 API 設定</div>
                                    ) : pickableApis.map(api => (
                                        <button
                                            type="button"
                                            key={api.id}
                                            className="quick-action-option"
                                            data-selected={currentSlot.apiConfigId === api.id}
                                            disabled={characterDisabled}
                                            onClick={() => pickApi(api.id)}
                                        >
                                            <span>{apiLabel(api.id)}</span>
                                            {currentSlot.apiConfigId === api.id ? <Check size={15} /> : null}
                                        </button>
                                    ))}
                                </div>
                            ) : null}
                        </section>

                        <section className="quick-action-section" data-disabled={characterDisabled ? "" : undefined}>
                            <div className="quick-action-section-heading">
                                <span><BookOpen size={16} />世界書</span>
                                <button
                                    type="button"
                                    className="quick-action-clear-btn"
                                    disabled={characterDisabled || selectedWorldBookIds.length === 0}
                                    onClick={() => setConfirmClear(true)}
                                >
                                    清空
                                </button>
                            </div>
                            <div className="quick-action-option quick-action-inherit-option">
                                <span>{worldBookLabel}</span>
                            </div>
                            {sections.length === 0 ? (
                                <div className="quick-action-empty">暫無世界書</div>
                            ) : sections.map(section => {
                                const expanded = openGroupIds.includes(section.id);
                                const picked = countHung(section.books, selectedWorldBookIds);
                                return (
                                    <div key={section.id}>
                                        <button
                                            type="button"
                                            className="quick-action-option quick-action-group"
                                            aria-expanded={expanded}
                                            disabled={characterDisabled}
                                            onClick={() => setOpenGroupIds(ids => expanded ? ids.filter(id => id !== section.id) : [...ids, section.id])}
                                        >
                                            <span>{section.name}</span>
                                            <small>
                                                {section.off ? <span>這組已關閉，先到世界書打開</span> : null}
                                                <span>已選 {picked}／共 {section.books.length} 本</span>
                                            </small>
                                            <ChevronDown size={16} />
                                        </button>
                                        {expanded ? (
                                            <div className="quick-action-chip-grid">
                                                {section.books.map(book => {
                                                    const selected = selectedWorldBookIds.includes(book.id);
                                                    const off = section.off || book.enabled === false; // 關著的勾了也不會送出去
                                                    return (
                                                        <button
                                                            type="button"
                                                            key={book.id}
                                                            className="quick-action-chip"
                                                            data-selected={selected}
                                                            aria-pressed={selected}
                                                            disabled={characterDisabled || (off && !selected)}
                                                            onClick={() => toggleWorldBook(book.id)}
                                                        >
                                                            <span>{book.name}{off && !section.off ? "（已關閉）" : ""}</span>
                                                            {selected ? <Check size={14} /> : null}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        ) : null}
                                    </div>
                                );
                            })}
                        </section>
                    </div>
                </div>
            ) : null}

            {open && confirmClear ? (
                <ConfirmDialog
                    title="清空已選的世界書？"
                    message={scope === "global" ? "全域會變成沒有選世界書，書不會刪掉。" : "會改回繼承全域，書不會刪掉。"}
                    variant="danger"
                    confirmLabel="清空"
                    onConfirm={() => { setConfirmClear(false); updateWorldBooks([]); }}
                    onCancel={() => setConfirmClear(false)}
                />
            ) : null}
        </div>
    );
}
