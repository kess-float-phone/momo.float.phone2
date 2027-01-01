"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { ChevronLeft, RefreshCw, Trash2, Wand2, X } from "lucide-react";
import type { Character } from "@/lib/character-types";
import { loadCharacters } from "@/lib/character-storage";
import { visibleIdIn } from "@/lib/character-view";
import { assertCharacterHere, isCharacterGone } from "@/lib/gone";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { RewriteReason } from "@/components/ui/rewrite-reason";
import type { DwellingLayout, DwellingRoom, DwellingFurniture, DwellingFurnitureItem } from "@/lib/dwelling-storage";
import {
    loadDwellingLayout,
    saveDwellingLayout,
    clearDwellingData,
    replaceDwellingData,
    dwellingItemKey as itemKey,
    saveItemHtml,
    loadAllItemHtmlForChar,
    loadDwellingImageEnabled,
    saveDwellingImageEnabled,
    collectRoomImageRefs,
} from "@/lib/dwelling-storage";
import { generateDwellingLayout, generateItemHtml, type DwellingRefreshMode } from "@/lib/dwelling-engine";
import { readableItemPage } from "@/lib/dwelling-item-page";
import { regenerateDwellingSafely } from "@/lib/dwelling-regenerate";
import { pinyin } from "pinyin-pro";
import { getDwellingImageAvailability, generateDwellingRoomImage, cancelDwellingRoomImage } from "@/lib/dwelling-image";
import { deleteMediaRef, loadMediaObjectUrl } from "@/lib/media-cache-storage";
import { RoomView, type DwellingRoomImageStatus } from "./room-view";
import { StoryHtmlRenderer } from "@/components/ui/story-html-renderer";
import { APP_PLAIN_DESCRIPTIONS } from "@/lib/desktop-config";

/** 以前存下、寫到一半看不了的探索內容當成還沒探索，可以再試；存檔不動 */
function readableItems(cache: Record<string, string>): Record<string, string> {
    return Object.fromEntries(Object.entries(cache).flatMap(([key, raw]) => {
        const html = readableItemPage(raw);
        return html ? [[key, html]] : [];
    }));
}

type DwellingAppProps = {
    onClose: () => void;
    visible?: boolean;
    onIdle?: () => void;
};

type CharState = {
    layout: DwellingLayout | null;
    isGenerating: boolean;
    error: string | null;
    /** 不是生成失敗時的標題 */
    errorTitle?: string;
    loaded: boolean;
    /** 刪掉或整間重建一次就加一：之前送出、晚回來的探索看到不一樣就丟掉 */
    version: number;
    /** 正在刪或正在整間換掉：等它有結果再存別的，才不會把舊的存回去 */
    swapping: Promise<void> | null;
    itemHtmlCache: Record<string, string>;
    loadingItemKeys: Set<string>;
    lastItemError: string | null;
    /** 重新整理時寫的「哪裡不對」：沒寫成時還在；只放記憶體，不存 */
    rewriteReason: string;
    /** roomId → 生圖失敗原因（存在時不再自動重試，需手動重試） */
    imageErrors: Record<string, string>;
    /** 正在生圖的 roomId 集合 */
    generatingImageRooms: Set<string>;
};

type ItemDetail = {
    roomId: string;
    roomName: string;
    furnitureId: string;
    furnitureLabel: string;
    furnitureIcon: string;
    itemId: string;
    itemName: string;
    itemPreview: string;
    html: string;
};

const charStates = new Map<string, CharState>();
/** 正開著的畫面怎麼重畫：回桌面時畫面會拆掉，之前送出的生成晚回來，要通知的是重開後的那一個 */
const redraws = new Set<() => void>();

function getCharState(charId: string): CharState {
    let s = charStates.get(charId);
    if (!s) { s = { layout: null, isGenerating: false, error: null, loaded: false, version: 0, swapping: null, itemHtmlCache: {}, loadingItemKeys: new Set(), lastItemError: null, rewriteReason: "", imageErrors: {}, generatingImageRooms: new Set() }; charStates.set(charId, s); }
    return s;
}

/** 刪除、整間重建：做的時候擋住其他存檔；成功才換版本 */
async function swapHouse(cs: CharState, work: () => Promise<void>): Promise<void> {
    const run = work().then(() => {
        cs.version += 1;
        cs.loadingItemKeys = new Set();
    });
    const settled = run.catch(() => undefined);
    cs.swapping = settled;
    try { await run; } finally { if (cs.swapping === settled) cs.swapping = null; }
}

/** mediaRef → object URL（會話級快取，圖不多，不主動 revoke） */
const roomImageUrls = new Map<string, string>();

/** 角色名 → 大寫拼音（chip 下行幽靈字） */
const charEnCache = new Map<string, string>();
function charChipEn(name: string): string {
    let en = charEnCache.get(name);
    if (en === undefined) {
        try { en = pinyin(name, { toneType: "none" }).toUpperCase(); } catch { en = ""; }
        charEnCache.set(name, en);
    }
    return en;
}

export function DwellingApp({ onClose, visible, onIdle }: DwellingAppProps) {
    const [allCharacters, setCharacters] = useState<Character[]>([]);
    const characters = useVisibleCharacters("dwelling", allCharacters);
    const [activeCharId, setActiveCharId] = useState<string | null>(null);
    const [activeRoomIdx, setActiveRoomIdx] = useState(0);
    const [, forceUpdate] = useState(0);
    const rerender = () => redraws.forEach(redraw => redraw());
    useEffect(() => {
        const redraw = () => forceUpdate(n => n + 1);
        redraws.add(redraw);
        return () => { redraws.delete(redraw); };
    }, []);
    /** 要刪誰的房間：按下時就記住，中途換了人也不會刪錯 */
    const [deleteCharId, setDeleteCharId] = useState<string | null>(null);
    const [showRefreshConfirm, setShowRefreshConfirm] = useState(false);
    const [itemDetail, setItemDetail] = useState<ItemDetail | null>(null);
    const [imageEnabled, setImageEnabled] = useState(true);
    const [imageConfigured, setImageConfigured] = useState(false);
    /** 生成完那一刻有沒有開著，要看最新的，不是送出時的 */
    const idleRef = useRef({ visible, onIdle });
    idleRef.current = { visible, onIdle };
    const releaseIfHidden = () => { if (!idleRef.current.visible) idleRef.current.onIdle?.(); };
    const activeCharIdRef = useRef<string | null>(null);
    const activeRoomIdxRef = useRef(0);
    /** 最近一次按的是哪一件：晚回來的別件不搶畫面 */
    const lastPickRef = useRef("");

    useEffect(() => {
        setImageEnabled(loadDwellingImageEnabled());
        setImageConfigured(getDwellingImageAvailability().configured);
    }, []);

    useEffect(() => {
        // 使用者可能中途去設定裡配置了生圖，回到棲所時重新判定
        if (visible) setImageConfigured(getDwellingImageAvailability().configured);
    }, [visible]);

    useEffect(() => {
        activeCharIdRef.current = activeCharId;
    }, [activeCharId]);

    useEffect(() => {
        activeRoomIdxRef.current = activeRoomIdx;
    }, [activeRoomIdx]);

    useEffect(() => {
        if (visible) {
            rerender();
        }
    }, [visible, activeCharId]);

    useEffect(() => {
        // 收起來的時候可能刪過、加過角色：每次打開都重讀名單
        if (visible === false) return;
        const chars = loadCharacters();
        setCharacters(chars);
        // Pre-load all characters' cached layouts + item HTML so ✓ shows immediately
        (async () => {
            for (const c of chars) {
                const cs = getCharState(c.id);
                if (cs.loaded) continue;
                // 沒讀到的不當成沒有房間，點到他時再讀一次
                const cached = await loadDwellingLayout(c.id).catch(() => undefined);
                // 讀的時候已經有新的房間：不蓋掉
                if (cached === undefined || cs.loaded) continue;
                cs.loaded = true;
                if (cached) {
                    cs.layout = cached.layout;
                    cs.itemHtmlCache = readableItems(loadAllItemHtmlForChar(c.id, cached.layout));
                }
            }
            rerender();
        })();
    }, [visible]);

    // 只有一位就直接看他；正在看的那位被隱藏了，換到下一位；刪掉了就不留在他的房間
    useEffect(() => {
        const now = activeCharIdRef.current;
        const here = now && allCharacters.some(c => c.id === now) ? now : null;
        const next = characters.length === 1 ? characters[0].id : (here && visibleIdIn("dwelling", here, allCharacters)) || null;
        if (next === now) return;
        setActiveCharId(next);
        setActiveRoomIdx(0);
        setItemDetail(null);
        // 開著的確認框問的是原本那位
        setDeleteCharId(null);
        setShowRefreshConfirm(false);
    }, [characters, allCharacters]);

    useEffect(() => {
        // 收起來時不動；再打開時還沒讀到的重讀一次
        if (!activeCharId || visible === false) return;
        const cs = getCharState(activeCharId);
        // 沒讀到的會重讀；其他的錯誤（例如收起來時生成失敗）等她看過才清
        if (cs.errorTitle === "讀取失敗") { cs.error = null; cs.errorTitle = undefined; }
        if (cs.loaded) { rerender(); return; }
        let cancelled = false;
        (async () => {
            try {
                const cached = await loadDwellingLayout(activeCharId);
                if (cancelled) return;
                if (!cs.loaded) {
                    cs.loaded = true;
                    if (cached) {
                        cs.layout = cached.layout;
                        cs.itemHtmlCache = readableItems(loadAllItemHtmlForChar(activeCharId, cached.layout));
                    }
                }
            } catch (err) {
                if (cancelled) return;
                cs.error = err instanceof Error ? err.message : "房間沒讀到";
                cs.errorTitle = "讀取失敗";
            }
            rerender();
        })();
        return () => { cancelled = true; };
    }, [activeCharId, visible]);

    const doGenerate = useCallback(async (charId: string, mode: DwellingRefreshMode = "full") => {
        const cs = getCharState(charId);
        if (cs.swapping) return;
        cs.isGenerating = true;
        cs.error = null;
        cs.errorTitle = undefined;
        rerender();

        // 先叫模型產生新佈局；存好新的才清掉舊的房子（含房間圖與物品詳情），失敗時舊資料原封不動。
        const result = await regenerateDwellingSafely({
            generate: () => generateDwellingLayout(charId, mode, cs.rewriteReason),
            commit: async (layout) => {
                assertCharacterHere(charId); // 等的時候角色刪掉了：不再替他長出一間房
                if (mode !== "full") { await saveDwellingLayout(charId, layout); return; }
                const oldRefs = collectRoomImageRefs(cs.layout);
                await swapHouse(cs, () => replaceDwellingData(charId, layout)).catch(err => {
                    console.warn("[Dwelling] replace failed:", err);
                    throw new Error(cs.layout ? "新的房間沒存成，原本的還在" : "新的房間沒存成");
                });
                for (const ref of oldRefs) void deleteMediaRef(ref);
                cs.imageErrors = {};
            },
        }).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : "生成失敗" }));
        cs.isGenerating = false;
        if (!result.ok) {
            cs.error = result.error;
            rerender();
            releaseIfHidden();
            return;
        }
        const newLayout = result.layout;
        cs.rewriteReason = "";
        cs.layout = newLayout;
        cs.loaded = true;
        // Items mode: clear HTML cache for items with new IDs (changed items)
        if (mode === "items") {
            const newKeys = new Set<string>();
            for (const room of newLayout.rooms) {
                for (const f of room.furniture) {
                    for (const item of f.items) {
                        newKeys.add(itemKey(room.id, item.id));
                    }
                }
            }
            // Remove HTML cache entries that no longer exist (removed/changed items)
            for (const key of Object.keys(cs.itemHtmlCache)) {
                if (!newKeys.has(key)) delete cs.itemHtmlCache[key];
            }
        } else {
            cs.itemHtmlCache = {};
            // 新房子的房間比較少：回到第一間
            if (activeCharIdRef.current === charId) setActiveRoomIdx(idx => idx < newLayout.rooms.length ? idx : 0);
        }
        rerender();
        releaseIfHidden();
    }, []);

    async function handleRefresh(mode: DwellingRefreshMode) {
        if (!activeCharId) return;
        const cs = getCharState(activeCharId);
        if (cs.isGenerating) return;
        setItemDetail(null);
        await doGenerate(activeCharId, mode);
    }

    async function handleDelete(charId: string) {
        const cs = getCharState(charId);
        if (cs.isGenerating || cs.swapping) return;
        try {
            await swapHouse(cs, () => clearDwellingData(charId));
        } catch (err) {
            console.warn("[Dwelling] delete failed:", err);
            cs.error = "房間還在，再試一次";
            cs.errorTitle = "沒有刪掉";
            rerender();
            return;
        }
        for (const ref of collectRoomImageRefs(cs.layout)) void deleteMediaRef(ref);
        cs.layout = null;
        cs.itemHtmlCache = {};
        cs.error = null;
        cs.imageErrors = {};
        setActiveRoomIdx(0);
        setItemDetail(null);
        rerender();
    }

    // ── 房間生圖 ──
    const handleGenerateRoomImage = useCallback(async (charId: string, roomId: string) => {
        const cs = getCharState(charId);
        const layout = cs.layout;
        if (!layout) return;
        const room = layout.rooms.find(r => r.id === roomId);
        if (!room) return;
        if (cs.generatingImageRooms.has(roomId)) return;

        const version = cs.version;
        cs.generatingImageRooms.add(roomId);
        delete cs.imageErrors[roomId];
        rerender();

        const { assetId, error } = await generateDwellingRoomImage(charId, room);
        const url = assetId ? await loadMediaObjectUrl(assetId) : null;
        // 正在刪或重建：等有結果
        while (cs.swapping) await cs.swapping;
        cs.generatingImageRooms.delete(roomId);

        // 生成期間佈局被重建/刪除：丟棄這張圖；只是移了標註、更新了物品，就放回現在這一間
        const now = cs.version === version && !isCharacterGone(charId) ? cs.layout?.rooms.find(r => r.id === roomId) : undefined;
        if (!now || !cs.layout) {
            if (assetId) void deleteMediaRef(assetId);
            rerender();
            return;
        }

        if (assetId) {
            const old = now.imageAssetId;
            now.imageAssetId = assetId;
            if (old && old !== assetId) void deleteMediaRef(old);
            if (url) roomImageUrls.set(assetId, url);
            await saveDwellingLayout(charId, cs.layout);
        } else {
            cs.imageErrors[roomId] = error || "生成失敗";
        }
        rerender();
    }, []);

    // 進入房間：已有圖則解析 URL；沒有圖且生圖可用則自動生成
    const csForImage = activeCharId ? getCharState(activeCharId) : null;
    const roomForImage = csForImage?.layout?.rooms[activeRoomIdx] ?? null;
    useEffect(() => {
        if (visible === false) return;
        if (!activeCharId || !csForImage?.layout || !roomForImage) return;
        const cs = csForImage;
        const room = roomForImage;

        if (room.imageAssetId) {
            const ref = room.imageAssetId;
            if (roomImageUrls.has(ref)) return;
            let cancelled = false;
            (async () => {
                const url = await loadMediaObjectUrl(ref);
                if (cancelled) return;
                if (url) {
                    roomImageUrls.set(ref, url);
                } else if (!cs.swapping && cs.layout && cs.layout.rooms.includes(room)) {
                    // 媒體已丟失：清掉引用，回氛圍底並允許重新生成
                    room.imageAssetId = undefined;
                    void saveDwellingLayout(activeCharId, cs.layout);
                }
                rerender();
            })();
            return () => { cancelled = true; };
        }

        if (imageEnabled && imageConfigured && !cs.generatingImageRooms.has(room.id) && !cs.imageErrors[room.id]) {
            void handleGenerateRoomImage(activeCharId, room.id);
        }
    }, [activeCharId, activeRoomIdx, imageEnabled, imageConfigured, visible, csForImage, roomForImage, handleGenerateRoomImage]);

    function openItemDetail(room: DwellingRoom, furniture: DwellingFurniture, item: DwellingFurnitureItem, html: string) {
        lastPickRef.current = itemKey(room.id, item.id);
        setItemDetail({
            roomId: room.id,
            roomName: room.name,
            furnitureId: furniture.id,
            furnitureLabel: furniture.label,
            furnitureIcon: furniture.icon,
            itemId: item.id,
            itemName: item.name,
            itemPreview: item.preview,
            html,
        });
    }

    // ── Explore single item (called from RoomView) ──
    async function handleExploreItem(charId: string, roomId: string, furniture: DwellingFurniture, item: DwellingFurnitureItem) {
        const cs = getCharState(charId);
        const room = cs.layout?.rooms.find(r => r.id === roomId);
        if (!room) return;

        const key = itemKey(roomId, item.id);
        if (cs.loadingItemKeys.has(key) || cs.swapping) return; // already loading
        const version = cs.version;
        cs.loadingItemKeys.add(key);
        lastPickRef.current = key;
        cs.lastItemError = null;
        rerender();

        const { html, error } = await generateItemHtml(charId, room.name, furniture.label, item.name, item.preview);

        // 等的時候房間刪掉或整間重建了：這是舊房子的東西，不存也不打開
        while (cs.swapping) await cs.swapping;
        if (cs.version !== version || isCharacterGone(charId)) { rerender(); return; }
        cs.loadingItemKeys.delete(key);
        // 等的時候物品換過了，這件已經不在：不存也不打開
        if (!cs.layout?.rooms.some(r => r.id === roomId && r.furniture.some(f => f.items.some(i => i.id === item.id)))) { rerender(); return; }
        if (html) {
            cs.itemHtmlCache[key] = html;
            void saveItemHtml(charId, roomId, item.id, html);
            const currentRoom = activeCharIdRef.current === charId ? cs.layout?.rooms[activeRoomIdxRef.current] : null;
            if (currentRoom?.id === roomId && lastPickRef.current === key) openItemDetail(room, furniture, item, html);
        }
        if (error) cs.lastItemError = error;
        rerender();
    }

    const cs = activeCharId ? getCharState(activeCharId) : null;
    const activeRoom = cs?.layout?.rooms[activeRoomIdx] ?? null;

    return (
        <div className="dwelling-app" data-haspicker={characters.length > 1 ? "true" : undefined}>
            <div className="dwelling-header">
                <button className="dw-back" onClick={onClose} aria-label="返回"><ChevronLeft size={18} /></button>
                <h1>棲 所<span className="dw-title-desc">{APP_PLAIN_DESCRIPTIONS.dwelling}</span></h1>
            </div>

            {characters.length > 1 && (
                <div className="dwelling-char-picker">
                    {characters.map(c => {
                        const s = getCharState(c.id);
                        return (
                            <button key={c.id} className="dwelling-char-chip"
                                data-active={activeCharId === c.id ? "true" : undefined}
                                aria-pressed={activeCharId === c.id}
                                onClick={() => { setActiveCharId(c.id); setActiveRoomIdx(0); setItemDetail(null); }}>
                                <span className="dw-chip-zh">{c.name}{s.isGenerating ? " …" : s.layout ? " ✓" : ""}</span>
                                {charChipEn(c.name) && <span className="dw-chip-en">{charChipEn(c.name)}</span>}
                            </button>
                        );
                    })}
                </div>
            )}

            {!activeCharId && characters.length > 1 && (
                <div className="dwelling-empty"><span>選擇一位角色，探索 ta 的棲所</span></div>
            )}
            {characters.length === 0 && (
                <div className="dwelling-empty"><span><NoOneHere hidden={allCharacters.length > 0}>還沒有角色，去建立一個吧</NoOneHere></span></div>
            )}
            {cs?.isGenerating && !cs.layout && (
                <div className="dwelling-loading"><div className="dwelling-spinner" /><span className="dwelling-loading-text">正在窺探房間…</span></div>
            )}
            {cs?.isGenerating && cs.layout && (
                <div className="dwelling-loading-bar"><span className="dwelling-spinner" style={{ width: 14, height: 14, borderWidth: 2 }} /><span>重新整理中…</span></div>
            )}
            {cs && (cs.error || cs.lastItemError) && (
                <div className="dw-confirm-overlay">
                    <div className="dw-confirm-shade" onClick={() => { cs.error = null; cs.lastItemError = null; rerender(); }} />
                    <div className="dw-confirm-card">
                        <div className="dw-confirm-title">{cs.error ? cs.errorTitle ?? "生成失敗" : "探索失敗"}</div>
                        <div className="dw-confirm-msg dw-error-msg">{cs.error || cs.lastItemError}</div>
                        <div className="dw-confirm-actions">
                            <button className="dw-confirm-btn" onClick={() => { cs.error = null; cs.lastItemError = null; rerender(); }}>知道了</button>
                        </div>
                    </div>
                </div>
            )}
            {activeCharId && cs?.loaded && !cs.layout && !cs.isGenerating && (
                <div className="dwelling-empty">
                    <span>還未生成 ta 的房間</span>
                    <button className="dwelling-generate-btn" onClick={() => doGenerate(activeCharId)}>
                        <Wand2 size={16} />生成房間
                    </button>
                </div>
            )}

            {cs?.layout && (
                <div className="dwelling-room-tabs">
                    {cs.layout.rooms.map((room, idx) => (
                        <button key={room.id} className="dwelling-room-tab"
                            data-active={activeRoomIdx === idx ? "true" : undefined}
                            onClick={() => { setActiveRoomIdx(idx); setItemDetail(null); }}>
                            {room.name}
                            {room.en && <span className="dw-tab-en">{room.en}</span>}
                        </button>
                    ))}
                    <div className="dw-tabs-actions">
                        <button className="dw-tab-action" onClick={() => setShowRefreshConfirm(true)} disabled={cs.isGenerating} title="重新生成">
                            <RefreshCw size={13} />
                        </button>
                        <button className="dw-tab-action dw-tab-action-danger" onClick={() => setDeleteCharId(activeCharId)} disabled={cs.isGenerating} title="刪除佈局">
                            <Trash2 size={13} />
                        </button>
                    </div>
                </div>
            )}

            {activeRoom && cs && (() => {
                const assetUrl = activeRoom.imageAssetId ? roomImageUrls.get(activeRoom.imageAssetId) ?? null : null;
                let imageStatus: DwellingRoomImageStatus = "ambient";
                if (cs.generatingImageRooms.has(activeRoom.id)) imageStatus = "generating";
                else if (imageEnabled && assetUrl) imageStatus = "ready";
                else if (imageEnabled && imageConfigured && cs.imageErrors[activeRoom.id]) imageStatus = "failed";
                return (
                    <RoomView
                        room={activeRoom}
                        itemHtmlCache={cs.itemHtmlCache}
                        loadingItemKeys={cs.loadingItemKeys}
                        lastItemError={cs.lastItemError}
                        onExploreItem={(furniture, item) => handleExploreItem(activeCharId!, activeRoom.id, furniture, item)}
                        onOpenItem={(furniture, item, html) => openItemDetail(activeRoom, furniture, item, html)}
                        onMoveMarker={(furnitureId, marker) => {
                            if (!activeCharId || !cs.layout || cs.swapping) return;
                            const roomIdx = cs.layout.rooms.indexOf(activeRoom);
                            if (roomIdx < 0) return;
                            // 不可變更新：房間物件換新引用，RoomView 才會立即重算標註佈局
                            cs.layout.rooms[roomIdx] = {
                                ...activeRoom,
                                furniture: activeRoom.furniture.map(f => f.id === furnitureId ? { ...f, marker } : f),
                            };
                            void saveDwellingLayout(activeCharId, cs.layout);
                            rerender();
                        }}
                        imageUrl={imageEnabled ? assetUrl : null}
                        imageStatus={imageStatus}
                        imageError={cs.imageErrors[activeRoom.id] ?? null}
                        imageEnabled={imageEnabled}
                        imageConfigured={imageConfigured}
                        onToggleImage={() => {
                            const next = !imageEnabled;
                            setImageEnabled(next);
                            saveDwellingImageEnabled(next);
                            // 重新開啟開關視為想再試一次：清掉失敗記錄，讓自動生成重新觸發
                            if (next) cs.imageErrors = {};
                        }}
                        onRetryImage={() => { if (activeCharId) void handleGenerateRoomImage(activeCharId, activeRoom.id); }}
                        onCancelImage={() => { if (activeCharId) cancelDwellingRoomImage(activeCharId, activeRoom.id); }}
                    />
                );
            })()}
            {itemDetail && (
                <div className="dwelling-detail-overlay" data-show="true">
                    <div className="dwelling-items-shade" onClick={() => setItemDetail(null)} />
                    <div className="dwelling-detail-card" role="dialog" aria-modal="true" aria-label={itemDetail.itemName}>
                        <div className="dwelling-items-header">
                            <div className="dwelling-detail-heading">
                                <div className="dwelling-detail-name">{itemDetail.itemName}</div>
                                <div className="dwelling-detail-location">{itemDetail.roomName} · {itemDetail.furnitureLabel}</div>
                            </div>
                            <button className="dwelling-items-close" onClick={() => setItemDetail(null)} aria-label="關閉">
                                <X size={13} />
                            </button>
                        </div>
                        <div className="dwelling-detail-preview">{itemDetail.itemPreview}</div>
                        <div className="dwelling-detail-html">
                            <StoryHtmlRenderer
                                content={itemDetail.html}
                                messageId={`dw-detail-${itemDetail.roomId}-${itemDetail.furnitureId}-${itemDetail.itemId}`}
                                htmlPageMode="contained"
                            />
                        </div>
                    </div>
                </div>
            )}
            {/* Refresh confirm dialog */}
            {showRefreshConfirm && cs && (
                <div className="dw-confirm-overlay">
                    <div className="dw-confirm-shade" onClick={() => setShowRefreshConfirm(false)} />
                    <div className="dw-confirm-card rewrite-host">
                        <div className="dw-confirm-title">重新整理房間</div>
                        <div className="dw-confirm-msg">選擇重新整理方式</div>
                        <RewriteReason value={cs.rewriteReason} onChange={reason => { cs.rewriteReason = reason; rerender(); }} persona={characters.find(c => c.id === activeCharId)?.persona} lengths={false} />
                        <div className="dw-confirm-actions-col">
                            <button className="dw-confirm-option" onClick={() => { setShowRefreshConfirm(false); handleRefresh("items"); }}>
                                <span className="dw-confirm-option-text">
                                    <strong>重新整理物品</strong>
                                    <small>保留房間和家具，只更新物品</small>
                                </span>
                            </button>
                            <button className="dw-confirm-option" onClick={() => { setShowRefreshConfirm(false); handleRefresh("full"); }}>
                                <span className="dw-confirm-option-text">
                                    <strong>完全重建</strong>
                                    <small>重新生成所有房間、家具和物品</small>
                                </span>
                            </button>
                            <button className="dw-confirm-btn dw-confirm-btn-cancel" style={{ marginTop: 4 }} onClick={() => setShowRefreshConfirm(false)}>取消</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Delete confirm dialog */}
            {deleteCharId && (
                <div className="dw-confirm-overlay">
                    <div className="dw-confirm-shade" onClick={() => setDeleteCharId(null)} />
                    <div className="dw-confirm-card">
                        <div className="dw-confirm-title">要離開這裡嗎？</div>
                        <div className="dw-confirm-msg">房間裡的一切都會消失不見哦<br />包括已經探索過的物品</div>
                        <div className="dw-confirm-actions">
                            <button className="dw-confirm-btn dw-confirm-btn-cancel" onClick={() => setDeleteCharId(null)}>再想想</button>
                            <button className="dw-confirm-btn dw-confirm-btn-danger" onClick={() => { setDeleteCharId(null); void handleDelete(deleteCharId); }}>揮手告別</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
