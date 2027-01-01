"use client";

import { HeaderAction } from "@/components/ui/header-action";
import type { CSSProperties } from "react";
import { useState, useEffect, useRef, useContext, useCallback, useMemo } from "react";
import { MoreHorizontal, Plus, BookOpen, Trash2, Upload, Download, AlertCircle, Maximize2, Replace, FolderInput, FolderPlus, Pencil, Check, RotateCcw, X, ChevronDown, ListChecks, ListOrdered } from "lucide-react";
import {
    loadWorldBooks,
    saveWorldBooks,
    createWorldBook,
    parseWorldBookFromJson,
    loadBindingConfig,
    UNSUPPORTED_IMPORT_FORMAT,
} from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import type { WorldBookConfig, WorldBookEntry } from "@/lib/settings-types";
import { DEFAULT_WORLD_BOOK_SCENES, WORLD_BOOK_SCENES, entryScenes, sanitizeWorldBookScenes, toggleScene } from "@/lib/worldbook-scenes";
import { SettingsContext } from "../phone-settings-app";
import { BottomSheet, ConfirmDialog, TextExpandModal } from "@/components/ui/modal";
import { SortSheet, applySortOrder } from "@/components/ui/sort-sheet";
import { SwipeActionRow, useSwipeActions } from "@/components/ui/swipe-actions";
import { useBatchImportUi } from "@/components/ui/batch-import-dialogs";
import {
    createConflictResolver,
    normalizeImportName,
    uniqueCopyName,
    yieldToUi,
    type BatchResultRow,
} from "@/lib/batch-import";
import { notifyMascotPageContext } from "@/lib/mascot-events";
import {
    WORLD_BOOK_GROUPS_CHANGED_EVENT,
    createWorldBookGroup,
    groupOfBook,
    isUngroupedClosed,
    loadWorldBookGroups,
    moveBooksToGroup,
    saveWorldBookGroups,
    setUngroupedClosed,
    type WorldBookGroup,
} from "@/lib/worldbook-groups";
import { dismissedUndo, dismissUndo } from "@/lib/dismissed-undo";
import { deleteWorldBooks, describeWorldBookBindings, loadWorldBookDeleteRecords, purgeWorldBookDeletes, WORLD_BOOK_DELETE_DAYS, restoreWorldBooks, type WorldBookDeleteRecord } from "@/lib/worldbook-delete-backup";
import { normalizeEntryImport, toSillyTavernWorldBook } from "@/lib/sillytavern-worldbook";
import { WorldBookDocxPreview } from "./worldbook-docx-preview";
import { characterBookMarks, worldBookPlaces } from "@/lib/binding-usage";
import { consumeCharacterDeepLink } from "@/lib/character-deeplink";
import { BindingUsageLine } from "./binding-usage-line";
import { scrollToSwipeItem, useListScroll } from "./use-list-scroll";
import {
    DOCX_MIME,
    draftsToWorldBookEntries,
    isDocxFile,
    isLegacyDocFile,
    parseDocxWorldBook,
    type DocxWorldBookDraft,
} from "@/lib/worldbook-docx";

const DELETE_BACKUP_FAILED = "備份存不進去，所以一本都沒有刪。請先清出一些空間再試。";

/** 開關：外框至少 44px 好點，裡面沿用全站的 ui-toggle 外觀。 */
function HitToggle({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            className="inline-flex min-h-[44px] min-w-[48px] shrink-0 items-center justify-center bg-transparent border-none p-0 cursor-pointer"
            onClick={(event) => { event.stopPropagation(); onChange(!checked); }}
            onKeyDown={(event) => event.stopPropagation()}
        >
            <span
                className="ui-toggle inline-block pointer-events-none"
                data-checked={checked ? "" : undefined}
                // 關閉時底色在頁面底上會看不見，補一層淡色
                style={checked ? undefined : { background: "color-mix(in srgb, var(--c-text) 16%, transparent)" }}
            >
                <span className="ui-toggle-knob" />
            </span>
        </button>
    );
}

const UNDO_PLACE = "worldbook";
const deletedLabel = (record: WorldBookDeleteRecord) => `${new Date(record.at).getMonth() + 1}/${new Date(record.at).getDate()} 刪了 ${record.books.length} 本世界書`;

export function WorldBookManager({ isActive = true }: { isActive?: boolean } = {}) {
    const [books, setBooks] = useState<WorldBookConfig[]>([]);
    const [activeBookId, setActiveBookId] = useState<string>("");
    const [viewMode, setViewMode] = useState<"list" | "detail">("list");
    const [editingUid, setEditingUid] = useState<string | null>(null);
    const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<{ type: 'book' | 'entry', id: string } | null>(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [expandUid, setExpandUid] = useState<string | null>(null);
    const [importError, setImportError] = useState<string | null>(null);
    // 外層分組（整組開關）；書的分組與整本開關存在書上
    const [groups, setGroups] = useState<WorldBookGroup[]>(() => loadWorldBookGroups());
    const [groupSheet, setGroupSheet] = useState<{ mode: "new" | "rename"; id?: string; name: string; assignBookIds?: string[] } | null>(null);
    // 多選「移到分組」的選單；分組裡「加入世界書」的勾選單
    const [moveSheetOpen, setMoveSheetOpen] = useState(false);
    const [addSheet, setAddSheet] = useState<{ groupId: string; ids: ReadonlySet<string> } | null>(null);
    // 分組右邊「＋」的選單；調整順序（groupId 不給＝排分組，空字串＝排未分組的書）
    const [groupMenuId, setGroupMenuId] = useState<string | null>(null);
    const [sortSheet, setSortSheet] = useState<{ groupId?: string } | null>(null);
    const [ungroupedClosed, setUngroupedShut] = useState(isUngroupedClosed);
    const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<WorldBookGroup | null>(null);

    // 多選刪除：選取中點卡片只會勾選，不會打開書
    const [selectMode, setSelectMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
    const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
    const [batchBusy, setBatchBusy] = useState(false);
    const [lastDelete, setLastDelete] = useState<WorldBookDeleteRecord | null>(() => purgeWorldBookDeletes().at(-1) ?? null);
    // 按叉收起的是哪一次：記在這台裝置，重進也不再出現；之後又刪了新的才會再出現
    const [dismissedId, setDismissedId] = useState(() => dismissedUndo(UNDO_PLACE));
    const undoHidden = lastDelete?.id === dismissedId;
    const hideUndo = (id: string) => { dismissUndo(UNDO_PLACE, id); setDismissedId(id); };
    const exitSelectMode = useCallback(() => {
        setSelectMode(false);
        setSelectedIds(new Set());
    }, []);
    const toggleSelected = (ids: string[]) => setSelectedIds(prev => {
        const next = new Set(prev);
        const all = ids.every(id => next.has(id));
        for (const id of ids) if (all) next.delete(id); else next.add(id);
        return next;
    });

    const fileInputRef = useRef<HTMLInputElement>(null);
    const importingRef = useRef(false);
    /** 從哪個分組按的匯入：匯進來的直接放那一組 */
    const importGroupRef = useRef<string | undefined>(undefined);
    const pickImportFiles = (groupId?: string) => { importGroupRef.current = groupId; fileInputRef.current?.click(); };
    // Word 世界書：解析完排隊，一份一份給她預覽、確認後才存
    const [docxQueue, setDocxQueue] = useState<{ fileName: string; draft: DocxWorldBookDraft; groupId?: string }[]>([]);
    const batchUi = useBatchImportUi("世界書", {
        skip: "這本不匯入，原本的不變",
        copy: "兩本都留著，新的會多一個編號",
        overwrite: "內容換成新的，舊內容不會留；綁給誰不變",
    });

    const { setSubpageTitle, setOverrideBack, setSubpageRightAction } = useContext(SettingsContext);

    /** 從哪個角色的檔案進來的：列表上標出他在用的 */
    const [forCharacter, setForCharacter] = useState<string | null>(null);

    // Initial load
    useEffect(() => {
        const linked = consumeCharacterDeepLink("worldbook");
        if (linked) setForCharacter(linked);
        const loaded = loadWorldBooks();
        if (loaded.length > 0) {
            setBooks(loaded);
            setActiveBookId(loaded[0]?.id || "");
        }
        setIsLoaded(true);
    }, []);

    const persist = useCallback((newBooks: WorldBookConfig[]) => {
        setBooks(newBooks);
        saveWorldBooks(newBooks);
    }, []);

    useEffect(() => {
        const onGroups = () => setGroups(loadWorldBookGroups());
        window.addEventListener(WORLD_BOOK_GROUPS_CHANGED_EVENT, onGroups);
        return () => window.removeEventListener(WORLD_BOOK_GROUPS_CHANGED_EVENT, onGroups);
    }, []);

    const persistGroups = useCallback((next: WorldBookGroup[]) => {
        setGroups(next);
        saveWorldBookGroups(next);
    }, []);

    /** 只改書的分組；內容、書自己的開關、綁給誰都不變 */
    const moveBooks = (ids: Iterable<string>, group?: WorldBookGroup) => {
        const moving = new Set(ids);
        // 小助手剛填的內容還在等寫入：畫面上已經有了，這裡一起存，免得稍後舊的又蓋回來
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        pendingSaveRef.current = null;
        persist(moveBooksToGroup(books, moving, group?.id, group ? [...groups.filter(g => g.id !== group.id), group] : groups));
        if (viewMode === "list") {
            window.dispatchEvent(new CustomEvent("global-notice", {
                detail: `${moving.size} 本已移到${group ? `「${group.name}」` : "未分組"}${group?.enabled === false ? "，這組已關，先不會用到" : ""}`,
            }));
        }
        setMoveSheetOpen(false);
        setAddSheet(null);
        exitSelectMode();
    };

    const submitGroupSheet = () => {
        if (!groupSheet) return;
        const name = groupSheet.name.trim();
        if (!name) return;
        if (groupSheet.mode === "rename" && groupSheet.id) {
            persistGroups(groups.map(g => g.id === groupSheet.id ? { ...g, name } : g));
        } else {
            const group = createWorldBookGroup(name);
            persistGroups([...groups, group]);
            if (groupSheet.assignBookIds) moveBooks(groupSheet.assignBookIds, group);
        }
        setGroupSheet(null);
    };

    // 刪分組只拿掉分組本身，裡面的書回到未分組，不刪任何書
    const deleteGroup = (group: WorldBookGroup) => {
        persistGroups(groups.filter(g => g.id !== group.id));
        if (books.some(b => b.groupId === group.id)) {
            persist(books.map(b => {
                if (b.groupId !== group.id) return b;
                const { groupId: _drop, ...rest } = b;
                void _drop;
                return { ...rest, updatedAt: Date.now() };
            }));
        }
    };

    const wbContainerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (viewMode === "detail" && activeBookId) {
            setOverrideBack(() => () => setViewMode("list"));
            const target = books.find(b => b.id === activeBookId);
            setSubpageTitle(target?.name || "世界書詳情");
        } else if (selectMode) {
            setOverrideBack(() => exitSelectMode);
            setSubpageTitle(null);
        } else {
            setOverrideBack(null);
            setSubpageTitle(null);
        }
    }, [viewMode, activeBookId, books, selectMode, exitSelectMode, setOverrideBack, setSubpageTitle]);

    const forgetListScroll = useListScroll(wbContainerRef, viewMode === "list", activeBookId, isLoaded);

    // 「用在哪些場合」只剩一個又被點掉時，在那一條旁邊提示
    const [sceneHintUid, setSceneHintUid] = useState<string | null>(null);
    useEffect(() => setSceneHintUid(null), [editingUid]);

    // Refresh trigger — incremented when returning from binding page
    const [ctxRefreshKey, setCtxRefreshKey] = useState(0);
    useEffect(() => {
        const onRefresh = () => setCtxRefreshKey(k => k + 1);
        window.addEventListener("worldbook-refresh-context", onRefresh);
        return () => window.removeEventListener("worldbook-refresh-context", onRefresh);
    }, []);

    // Send mascot context when editing a worldbook (only when this tab is active)
    useEffect(() => {
        if (!isActive) return;
        if (viewMode === "detail" && activeBookId) {
            const book = books.find(b => b.id === activeBookId);
            if (!book) return;
            // Reverse-lookup: which characters have this worldbook bound?
            const bindingConfig = loadBindingConfig();
            const characters = loadCharacters();
            const boundNames: string[] = [];
            const boundCharProfiles: string[] = [];
            // Check global defaults
            if (bindingConfig.globalDefaults.worldBookIds?.includes(activeBookId)) {
                boundNames.push("全域預設");
            }
            // Check character bindings
            for (const cb of bindingConfig.characterBindings) {
                const hasIt = cb.defaults.worldBookIds?.includes(activeBookId)
                    || Object.values(cb.appOverrides).some(slot => slot?.worldBookIds?.includes(activeBookId));
                if (hasIt) {
                    const char = characters.find(c => c.id === cb.characterId);
                    if (char) {
                        boundNames.push(char.name);
                        const parts = [`【${char.name}】`];
                        if (char.persona) parts.push(char.persona);
                        if (char.personality) parts.push(`性格: ${char.personality}`);
                        boundCharProfiles.push(parts.join("\n"));
                    }
                }
            }
            // Build entry summaries and full content for context
            const fields: Record<string, string> = {
                worldbookName: book.name,
                worldbookDescription: book.description || "",
                boundCharacters: boundNames.length > 0 ? boundNames.join("、") : "未綁定",
            };
            if (boundCharProfiles.length > 0) {
                fields.characterProfiles = boundCharProfiles.join("\n\n");
            }
            for (const entry of book.entries) {
                // 「他還不知道」的不放進給小助手看的頁面內容
                if (entry.hiddenFromChar) continue;
                const prefix = `entry_${entry.uid}`;
                fields[`${prefix}_comment`] = entry.comment || "";
                fields[`${prefix}_key`] = entry.key;
                fields[`${prefix}_content`] = entry.content;
                fields[`${prefix}_constant`] = entry.constant ? "true" : "false";
                fields[`${prefix}_position`] = String(entry.position);
                fields[`${prefix}_disable`] = entry.disable ? "true" : "false";
            }
            notifyMascotPageContext({
                page: "worldbook",
                mode: "editing",
                label: `世界書 · ${book.name}`,
                fields,
            });
        } else if (viewMode === "list") {
            notifyMascotPageContext({
                page: "worldbook",
                mode: "viewing",
                label: "世界書列表",
                fields: {},
            });
        }
    }, [viewMode, activeBookId, books, ctxRefreshKey, isActive]);

    // Reset mascot context on unmount
    useEffect(() => {
        return () => {
            notifyMascotPageContext({ page: "desktop", mode: "idle", label: "桌面", fields: {} });
        };
    }, []);

    // Debounced save for mascot batch actions — avoids flooding IndexedDB
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingSaveRef = useRef<WorldBookConfig[] | null>(null);
    const debouncedSave = (next: WorldBookConfig[]) => {
        pendingSaveRef.current = next;
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            if (pendingSaveRef.current) saveWorldBooks(pendingSaveRef.current);
            pendingSaveRef.current = null;
            saveTimerRef.current = null;
        }, 300);
    };

    // Listen for mascot fill events — uses functional state update to handle rapid batched actions
    const activeBookIdRef = useRef(activeBookId);
    activeBookIdRef.current = activeBookId;

    useEffect(() => {
        const onFill = (e: Event) => {
            const { field, value, _batchId } = (e as CustomEvent).detail;
            const batchId = _batchId || "0";
            const bookId = activeBookIdRef.current;
            if (!bookId) return;

            setBooks(prev => {
                const bookIndex = prev.findIndex(b => b.id === bookId);
                if (bookIndex < 0) return prev;
                const book = prev[bookIndex];
                let updatedBook: WorldBookConfig | null = null;

                if (field === "worldbookName") {
                    updatedBook = { ...book, name: value, updatedAt: Date.now() };
                } else if (field === "worldbookDescription") {
                    updatedBook = { ...book, description: value, updatedAt: Date.now() };
                } else if (field.startsWith("entry_new_")) {
                    const match = field.match(/^entry_new_(\d+)_(\w+)$/);
                    if (match) {
                        const idx = parseInt(match[1], 10);
                        const subfield = match[2];
                        // Use a stable uid per batch+index — different batches never collide
                        const stableUid = `mascot_batch_${batchId}_${idx}`;
                        const entries = [...book.entries];
                        let entryIdx = entries.findIndex(e => e.uid === stableUid);
                        if (entryIdx < 0) {
                            entries.push({
                                uid: stableUid,
                                key: "", content: "", comment: "",
                                use_regex: false, disable: false, constant: false,
                                position: 0, insertion_order: 100, role: 0,
                            });
                            entryIdx = entries.length - 1;
                        }
                        const entry = { ...entries[entryIdx] };
                        if (subfield === "key") entry.key = value;
                        else if (subfield === "content") entry.content = value;
                        else if (subfield === "comment") entry.comment = value;
                        else if (subfield === "constant") entry.constant = value === "true";
                        else if (subfield === "position") entry.position = parseInt(value, 10) || 0;
                        entries[entryIdx] = entry;
                        updatedBook = { ...book, entries, updatedAt: Date.now() };
                    }
                } else if (field.startsWith("entry_") && field.includes("_")) {
                    // Modify existing entry: entry_{uid}_{subfield}
                    // Only changes the specified subfield, all other fields stay intact
                    const lastUnderscore = field.lastIndexOf("_");
                    const subfield = field.slice(lastUnderscore + 1);
                    const uid = field.slice("entry_".length, lastUnderscore);
                    const entryIdx = book.entries.findIndex(e => e.uid === uid);
                    if (entryIdx >= 0) {
                        const entries = [...book.entries];
                        const entry = { ...entries[entryIdx] };
                        if (subfield === "content") entry.content = value;
                        else if (subfield === "key") entry.key = value;
                        else if (subfield === "comment") entry.comment = value;
                        else if (subfield === "constant") entry.constant = value === "true";
                        else if (subfield === "position") entry.position = parseInt(value, 10) || 0;
                        else if (subfield === "disable") entry.disable = value === "true";
                        entries[entryIdx] = entry;
                        updatedBook = { ...book, entries, updatedAt: Date.now() };
                    }
                }

                if (!updatedBook) return prev;
                const next = [...prev];
                next[bookIndex] = updatedBook;
                debouncedSave(next);
                return next;
            });
        };
        window.addEventListener("mascot-fill-field", onFill);
        return () => window.removeEventListener("mascot-fill-field", onFill);
    }, []);

    // --- Book Level Operations ---
    const addBook = useCallback(() => {
        const newBook = createWorldBook("新世界書");
        persist([newBook, ...books]);
        setActiveBookId(newBook.id);
        setViewMode("detail");
    }, [books, persist]);

    useEffect(() => {
        if (viewMode !== "list" || selectMode) {
            setSubpageRightAction("worldbook", null);
            return;
        }
        setSubpageRightAction("worldbook",
            <HeaderAction label="新增或匯入" quick={books.length ? { label: "多選", onSelect: () => setSelectMode(true) } : undefined} items={[
                { label: "新增世界書", icon: Plus, onSelect: addBook },
                { label: "匯入世界書", icon: Upload, onSelect: () => pickImportFiles() },
                ...(books.length ? [{ label: "新增分組", icon: FolderPlus, onSelect: () => setGroupSheet({ mode: "new", name: "" }) }] : []),
                ...(groups.length > 1 ? [{ label: "調整分組順序", icon: ListOrdered, onSelect: () => setSortSheet({}) }] : []),
            ]} />
        );
        return () => setSubpageRightAction("worldbook", null);
    }, [addBook, books.length, groups.length, selectMode, setSubpageRightAction, viewMode]);

    const updateBook = (id: string, updates: Partial<WorldBookConfig>) => {
        persist(books.map(b => b.id === id ? { ...b, ...updates, updatedAt: Date.now() } : b));
    };

    // 內頁刪除：跟多選刪除走同一套，先備份、可復原
    const removeBook = async (id: string) => {
        if (batchBusy) return;
        setBatchBusy(true);
        // 小助手剛填的內容還在等寫入：先寫掉，備份才完整，刪掉的書也不會又被寫回來
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        if (pendingSaveRef.current) saveWorldBooks(pendingSaveRef.current);
        pendingSaveRef.current = null;
        try {
            const { remaining, record } = await deleteWorldBooks([id]);
            forgetListScroll(); // 回清單要看得到最上面的復原列
            setBooks(remaining);
            setViewMode("list");
            setActiveBookId(remaining[0]?.id ?? "");
            if (record) setLastDelete(record);
        } catch {
            setImportError(DELETE_BACKUP_FAILED);
        } finally {
            setBatchBusy(false);
        }
    };

    const handleBatchDelete = async () => {
        if (batchBusy) return;
        setConfirmBatchDelete(false);
        setBatchBusy(true);
        try {
            const { remaining, record } = await deleteWorldBooks([...selectedIds]);
            setBooks(remaining);
            if (selectedIds.has(activeBookId)) setActiveBookId(remaining[0]?.id ?? "");
            if (record) setLastDelete(record);
            exitSelectMode();
        } catch {
            setImportError(DELETE_BACKUP_FAILED);
        } finally {
            setBatchBusy(false);
        }
    };

    const handleRestore = () => {
        if (!lastDelete) return;
        const { books: next } = restoreWorldBooks(lastDelete.id);
        setBooks(next);
        if (!activeBookId) setActiveBookId(next[0]?.id ?? "");
        const older = loadWorldBookDeleteRecords().at(-1) ?? null;
        setLastDelete(older);
        // 更早的刪除不會自己跳出來，免得誤按
        if (older) hideUndo(older.id);
    };

    // 收起之後，多選裡（一本都不剩時在空白頁）還按得到
    const restoreButton = (
        <button type="button" className="mem-select-btn" onClick={() => { handleRestore(); exitSelectMode(); }}>
            <RotateCcw size={14} strokeWidth={1.8} />
            <span>復原刪除</span>
        </button>
    );

    const bookDeleteMessage = (ids: ReadonlySet<string>) => {
        const picked = books.filter(book => ids.has(book.id));
        const lines = picked.map(book => {
            const places = describeWorldBookBindings(book.id);
            const group = groupOfBook(book, groups);
            const notes = [places.length ? `正掛在：${places.join("、")}` : "", group ? `分組：${group.name}` : ""].filter(Boolean);
            return `・${book.name || "未命名"}${notes.length ? `（${notes.join("；")}）` : ""}`;
        });
        return `${lines.join("\n")}\n\n刪除後可以按「復原刪除」放回來，內容、分組、開關和掛的地方都會回來。備份留 ${WORLD_BOOK_DELETE_DAYS} 天、最近 3 次，之後會自動清掉。`;
    };

    // 批次匯入：逐檔處理、檔間讓出主執行緒；全部處理完只寫入一次。
    // 同名只問一次（可勾選「套用到全部」）。覆蓋保留原本的 id，角色綁定不會斷。
    const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const picked = Array.from(e.target.files ?? []);
        if (fileInputRef.current) fileInputRef.current.value = "";
        // 分組可能在選檔案的時候被刪了：照平常放未分組
        const groupId = groups.some(group => group.id === importGroupRef.current) ? importGroupRef.current : undefined;
        importGroupRef.current = undefined;
        const intoGroup = groupId ? { groupId } : {};
        if (picked.length === 0 || importingRef.current) return;
        const docxFiles = picked.filter(isDocxFile);
        const legacyDoc = picked.filter(f => !isDocxFile(f) && isLegacyDocFile(f));
        const files = picked.filter(f => !isDocxFile(f) && !isLegacyDocFile(f));
        if (docxFiles.length > 0 || legacyDoc.length > 0) {
            const parsed: { fileName: string; draft: DocxWorldBookDraft; groupId?: string }[] = [];
            const failed: string[] = legacyDoc.map(f => `${f.name}：舊版 .doc 讀不了，請在 Word 或 WPS 另存成 .docx`);
            for (const f of docxFiles) {
                try {
                    const draft = await parseDocxWorldBook(await f.arrayBuffer(), f.name);
                    if (draft.entries.length === 0) failed.push(`${f.name}：檔案裡沒有讀到文字`);
                    else parsed.push({ fileName: f.name, draft, ...intoGroup });
                } catch {
                    failed.push(`${f.name}：無法讀取，檔案可能損壞或不是 Word 檔`);
                }
            }
            if (parsed.length > 0) setDocxQueue(q => [...q, ...parsed]);
            if (failed.length > 0) setImportError(failed.join("；"));
            if (files.length === 0) return;
        }
        importingRef.current = true;
        batchUi.begin();
        const resolveConflict = createConflictResolver(batchUi.askConflict);
        const list = [...books];
        const touchedIds: string[] = [];
        const newIds = new Set<string>();
        const rows: BatchResultRow[] = [];
        try {
            for (let i = 0; i < files.length; i++) {
                const file = files[i];
                batchUi.setProgress({ done: i + 1, total: files.length });
                await yieldToUi();
                try {
                    const parsed = parseWorldBookFromJson(await file.text(), file.name.replace(/\.json$/i, ""));
                    if (!parsed) {
                        rows.push({ file: file.name, outcome: "fail", reason: "讀不懂這個檔案，要選世界書匯出的 .json" });
                        continue;
                    }
                    if (parsed.entries.length === 0) {
                        rows.push({ file: file.name, outcome: "fail", reason: "裡面沒有世界書條目，確認有沒有選錯檔案" });
                        continue;
                    }
                    const key = normalizeImportName(parsed.name);
                    const dupIdx = list.findIndex(b => normalizeImportName(b.name) === key);
                    if (dupIdx < 0) {
                        list.push({ ...parsed, ...intoGroup });
                        newIds.add(parsed.id);
                        touchedIds.push(parsed.id);
                        rows.push({ file: file.name, outcome: "success", name: parsed.name });
                        continue;
                    }
                    const choice = await resolveConflict({ fileName: file.name, itemName: parsed.name });
                    if (choice === "skip") {
                        rows.push({ file: file.name, outcome: "skip", name: parsed.name });
                    } else if (choice === "overwrite") {
                        const old = list[dupIdx];
                        list[dupIdx] = {
                            ...old,
                            ...parsed,
                            id: old.id,
                            createdAt: old.createdAt,
                            ...intoGroup,
                            description: parsed.description || old.description,
                            updatedAt: Date.now(),
                        };
                        touchedIds.push(old.id);
                        rows.push({ file: file.name, outcome: "overwrite", name: parsed.name });
                    } else {
                        const copyName = uniqueCopyName(parsed.name, list.map(b => b.name));
                        const copy = { ...parsed, name: copyName, ...intoGroup };
                        list.push(copy);
                        newIds.add(copy.id);
                        touchedIds.push(copy.id);
                        rows.push({ file: file.name, outcome: "copy", name: copyName });
                    }
                } catch (err) {
                    const unsupported = err instanceof Error && err.message === UNSUPPORTED_IMPORT_FORMAT;
                    rows.push({ file: file.name, outcome: "fail", reason: unsupported ? "不支援該世界書格式" : "無法讀取檔案" });
                }
            }
            if (touchedIds.length > 0) {
                persist([...list.filter(b => newIds.has(b.id)), ...list.filter(b => !newIds.has(b.id))]);
                setActiveBookId(touchedIds[0]);
            }
        } finally {
            batchUi.setProgress(null);
            importingRef.current = false;
            batchUi.setResults(rows);
        }
    };

    const confirmDocxImport = (draft: DocxWorldBookDraft) => {
        const name = books.some(b => normalizeImportName(b.name) === normalizeImportName(draft.name))
            ? uniqueCopyName(draft.name, books.map(b => b.name))
            : draft.name;
        const book = { ...createWorldBook(name), entries: draftsToWorldBookEntries(draft.entries), ...(groups.some(group => group.id === docxQueue[0]?.groupId) ? { groupId: docxQueue[0].groupId } : {}) };
        persist([book, ...books]);
        setActiveBookId(book.id);
        setDocxQueue(q => q.slice(1));
    };

    const handleExport = async (book: WorldBookConfig) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(book, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${book.name || "worldbook"}.json`);
    };

    // 酒館格式：Float 才有的欄位（使用場合等）放在條目的 extensions，匯回來不會掉
    const handleExportSillyTavern = async (book: WorldBookConfig) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(toSillyTavernWorldBook(book), null, 2)], { type: "application/json" });
        await downloadFile(blob, `${book.name || "worldbook"}（酒館）.json`);
    };

    // --- Entry Level Operations ---
    const activeBook = books.find(b => b.id === activeBookId);

    const visibleEntries = activeBook?.entries || [];

    // ── 條目左滑操作（微信式：左滑露出「新增/刪除」） ──
    const swipe = useSwipeActions();

    const makeNewEntry = (): WorldBookEntry => ({
        uid: `wb-entry-${Date.now()}`,
        key: "",
        content: "",
        comment: "",
        use_regex: false,
        disable: false,
        constant: false,
        position: 4,
        depth: 4,
        probability: 100,
        useProbability: false,
        role: 0,
        insertion_order: 50,
    });

    const addEntry = () => {
        if (!activeBook) return;
        const newEntry = makeNewEntry();
        updateBook(activeBook.id, { entries: [newEntry, ...(activeBook.entries || [])] });
        setEditingUid(newEntry.uid);
        // 新條目加在最上面：捲過去，免得以為沒反應
        window.setTimeout(() => scrollToSwipeItem(wbContainerRef.current, newEntry.uid), 80);
    };

    const insertEntryAfter = (afterUid: string) => {
        if (!activeBook) return;
        const newEntry = makeNewEntry();
        const entries = [...(activeBook.entries || [])];
        const idx = entries.findIndex(e => e.uid === afterUid);
        if (idx >= 0) entries.splice(idx + 1, 0, newEntry);
        else entries.push(newEntry);
        updateBook(activeBook.id, { entries });
        swipe.close();
        setEditingUid(newEntry.uid);
        window.setTimeout(() => {
            wbContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(newEntry.uid)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    // ── 條目級匯入/匯出（左滑「替換/匯出」+ 底部「新增條目」選單） ──
    const [addEntryMenuOpen, setAddEntryMenuOpen] = useState(false);
    const entryFileInputRef = useRef<HTMLInputElement>(null);
    const entryImportModeRef = useRef<{ mode: "append" } | { mode: "replace"; uid: string } | null>(null);

    const sanitizeEntryImport = (raw: unknown, fallbackUid: string): WorldBookEntry | null => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const obj = raw as Record<string, unknown>;
        if (typeof obj.content !== "string" && typeof obj.comment !== "string" && typeof obj.key !== "string" && !Array.isArray(obj.key)) return null;
        // 相容酒館世界書條目：key 可能是字串陣列
        const key = Array.isArray(obj.key)
            ? obj.key.filter((k): k is string => typeof k === "string").join(", ")
            : (typeof obj.key === "string" ? obj.key : "");
        // 酒館條目進來前已經整條轉過（normalizeEntryImport）；這裡仍認得停用、次要關鍵字和隱藏，不會悄悄放寬
        const ext = (obj.extensions && typeof obj.extensions === "object" ? obj.extensions : {}) as Record<string, unknown>;
        const stSecondary = Array.isArray(obj.keysecondary) && obj.selective !== false ? obj.keysecondary.join(",") : "";
        const keySecondary = typeof obj.keySecondary === "string" && obj.keySecondary.trim() ? obj.keySecondary : stSecondary;
        return {
            uid: fallbackUid,
            key,
            content: typeof obj.content === "string" ? obj.content : "",
            comment: typeof obj.comment === "string" ? obj.comment : "",
            use_regex: !!obj.use_regex,
            disable: !!obj.disable || obj.enabled === false,
            constant: !!obj.constant,
            position: typeof obj.position === "number" || typeof obj.position === "string"
                ? obj.position as WorldBookEntry["position"]
                : 4,
            depth: typeof obj.depth === "number" ? obj.depth : 4,
            probability: typeof obj.probability === "number" ? obj.probability : 100,
            useProbability: !!obj.useProbability,
            role: typeof obj.role === "number" ? obj.role : 0,
            insertion_order: typeof obj.insertion_order === "number" ? obj.insertion_order : 50,
            // 匯出時有帶的進階欄位也收回來，匯出再匯入不會掉
            ...(keySecondary ? { keySecondary } : {}),
            ...(obj.keySecondaryRegex === true ? { keySecondaryRegex: true } : {}),
            ...(typeof obj.keyLogic === "number" && [0, 1, 2, 3].includes(obj.keyLogic) ? { keyLogic: obj.keyLogic } : {}),
            ...(typeof obj.scanDepth === "number" && obj.scanDepth > 0 ? { scanDepth: Math.min(100, Math.round(obj.scanDepth)) } : {}),
            ...(obj.caseSensitive === true ? { caseSensitive: true } : {}),
            ...(obj.matchWholeWords === true ? { matchWholeWords: true } : {}),
            ...(typeof obj.excludeRecursion === "boolean" ? { excludeRecursion: obj.excludeRecursion } : {}),
            ...(typeof obj.preventRecursion === "boolean" ? { preventRecursion: obj.preventRecursion } : {}),
            ...(obj.chainEverywhere === true ? { chainEverywhere: true } : {}),
            ...((obj.hiddenFromChar ?? ext.float_hidden_from_char) === true ? { hiddenFromChar: true } : {}),
            ...(sanitizeWorldBookScenes(obj.scenes) ? { scenes: sanitizeWorldBookScenes(obj.scenes) } : {}),
        };
    };

    const appendImportedEntries = (book: WorldBookConfig, raws: unknown[]) => {
        const base = Date.now();
        const appended = raws
            .map((raw, i) => sanitizeEntryImport(normalizeEntryImport(raw, `wb-entry-${base + i}`), `wb-entry-${base + i}`))
            .filter((entry): entry is WorldBookEntry => !!entry);
        if (appended.length === 0) {
            setImportError("JSON 裡沒有可識別的條目內容。");
            return;
        }
        updateBook(book.id, { entries: [...(book.entries || []), ...appended] });
        if (appended.length === 1) setEditingUid(appended[0].uid);
        window.setTimeout(() => {
            wbContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(appended[0].uid)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    const replaceImportedEntry = (book: WorldBookConfig, targetUid: string, raw: unknown) => {
        const sanitized = sanitizeEntryImport(normalizeEntryImport(raw, targetUid), targetUid);
        if (!sanitized) {
            setImportError("JSON 裡沒有可識別的條目內容。");
            return;
        }
        // 保留原 uid，只替換內容
        const finalEntry = { ...sanitized, uid: targetUid };
        updateBook(book.id, { entries: (book.entries || []).map(e => e.uid === targetUid ? finalEntry : e) });
    };

    const exportEntry = async (entry: WorldBookEntry) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(entry, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${entry.comment || entry.key || "worldbook-entry"}.json`);
    };

    const handleEntryImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        const mode = entryImportModeRef.current;
        entryImportModeRef.current = null;
        if (entryFileInputRef.current) entryFileInputRef.current.value = "";
        if (!file || !mode) return;
        const reader = new FileReader();
        reader.onload = (event) => {
            const book = books.find(b => b.id === activeBookId);
            if (!book) return;
            try {
                const parsed = JSON.parse(event.target?.result as string);
                const items = Array.isArray(parsed) ? parsed : [parsed];
                if (mode.mode === "replace") replaceImportedEntry(book, mode.uid, items[0]);
                else appendImportedEntries(book, items);
            } catch {
                setImportError("無法解析條目檔案，格式不正確。");
            }
        };
        reader.readAsText(file);
    };

    const updateEntry = (uid: string, updates: Partial<WorldBookEntry>) => {
        if (!activeBook) return;
        const newEntries = activeBook.entries.map(e => e.uid === uid ? { ...e, ...updates } : e);
        updateBook(activeBook.id, { entries: newEntries });
    };

    const removeEntry = (uid: string) => {
        if (!activeBook) return;
        updateBook(activeBook.id, { entries: activeBook.entries.filter(e => e.uid !== uid) });
        if (editingUid === uid) setEditingUid(null);
    };

    const renderBookCard = (book: WorldBookConfig) => (
            <div
                key={book.id}
                className="ui-config-card min-w-0 cursor-pointer"
                data-wb-book={book.id}
                data-off={book.enabled === false || groupOfBook(book, groups)?.enabled === false ? "" : undefined}
                style={{ aspectRatio: "3 / 2", padding: "12px", justifyContent: "space-between", opacity: book.enabled === false || groupOfBook(book, groups)?.enabled === false ? 0.55 : 1 }}
                role="button"
                tabIndex={0}
                aria-label={`${selectMode ? "選取" : "編輯"} ${book.name || "世界書"}`}
                aria-pressed={selectMode ? selectedIds.has(book.id) : undefined}
                data-selected={selectMode && selectedIds.has(book.id) ? "true" : undefined}
                onClick={() => { if (selectMode) { toggleSelected([book.id]); return; } setActiveBookId(book.id); setViewMode("detail"); }}
                onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        if (selectMode) { toggleSelected([book.id]); return; }
                        setActiveBookId(book.id);
                        setViewMode("detail");
                    }
                }}
            >
                <div className="min-w-0 flex flex-col gap-1.5">
                    <div className="min-w-0 flex items-center gap-[6px]">
                        <BookOpen size={16} className="shrink-0" />
                        <span className="truncate text-[length:calc(var(--type-body)*var(--app-text-scale,1))] leading-tight text-[var(--c-text-title)]">{book.name}</span>
                    </div>
                    <span className="menu-desc truncate">{own?.marks.has(book.id) && <span className="text-[var(--c-text-title)]">{own.marks.get(book.id)}・</span>}{book.description || `${book.entries?.length || 0} 個條目`}</span>
                </div>
                <div className="flex items-center justify-between gap-1 -mb-2 -mr-1">
                    <span className="menu-desc ts-12">{book.enabled === false ? "整本已關" : `條目 ${book.entries?.length || 0}`}</span>
                    {selectMode ? (
                        <span className="wb-select-mark" data-on={selectedIds.has(book.id) ? "true" : undefined} aria-hidden="true">
                            {selectedIds.has(book.id) ? <Check size={14} strokeWidth={2.4} /> : null}
                        </span>
                    ) : (
                        <HitToggle
                            checked={book.enabled !== false}
                            label={`${book.name || "世界書"} 整本開關`}
                            onChange={(on) => updateBook(book.id, { enabled: on ? undefined : false })}
                        />
                    )}
                </div>
            </div>

    );

    const renderBookGrid = (list: WorldBookConfig[]) => (
        <div className="grid grid-cols-2 gap-3">
            {list.map(renderBookCard)}
        </div>
    );

    const selectGroupButton = (list: WorldBookConfig[]) => list.length === 0 ? null : (
        <button type="button" className="mem-select-btn shrink-0" onClick={() => toggleSelected(list.map(book => book.id))}>
            {list.every(book => selectedIds.has(book.id)) ? "全不選" : "全選這組"}
        </button>
    );

    /** 收起、展開一組；空字串是未分組 */
    const setCollapsed = (id: string, closed: boolean) => {
        if (!id) { setUngroupedShut(closed); setUngroupedClosed(closed); return; }
        if (Boolean(groups.find(group => group.id === id)?.collapsed) !== closed) persistGroups(groups.map(group => group.id === id ? { ...group, collapsed: closed } : group));
    };

    const menuGroup = groupMenuId ? groups.find(group => group.id === groupMenuId) : undefined;
    const booksIn = (id: string) => books.filter(book => (groupOfBook(book, groups)?.id ?? "") === id);
    const groupMenuItems = menuGroup ? [
        { label: "匯入世界書到這組", icon: Upload, run: () => { setCollapsed(menuGroup.id, false); pickImportFiles(menuGroup.id); } },
        ...(booksIn(menuGroup.id).length < books.length ? [{ label: "加入已經有的世界書", icon: FolderInput, run: () => setAddSheet({ groupId: menuGroup.id, ids: new Set<string>() }) }] : []),
        ...(booksIn(menuGroup.id).length > 1 ? [{ label: "調整這組的順序", icon: ListOrdered, run: () => setSortSheet({ groupId: menuGroup.id }) }] : []),
        { label: "重新命名", icon: Pencil, run: () => setGroupSheet({ mode: "rename", id: menuGroup.id, name: menuGroup.name }) },
        { label: "刪除這組", icon: Trash2, run: () => setConfirmDeleteGroup(menuGroup) },
    ] : [];

    const addTarget = addSheet ? groups.find(group => group.id === addSheet.groupId) : undefined;
    const ungroupedBooks = books.filter(b => !groupOfBook(b, groups));

    // 內頁「用在哪裡」：只在換書、切回來、套用規則有改時重算
    const [bindingRevision, setBindingRevision] = useState(0);
    useEffect(() => {
        const onBindings = () => setBindingRevision(n => n + 1);
        window.addEventListener("settings-bindings-updated", onBindings);
        return () => window.removeEventListener("settings-bindings-updated", onBindings);
    }, []);
    const usagePlaces = useMemo(
        () => (viewMode === "detail" && isActive && activeBookId ? worldBookPlaces(activeBookId) : []),
        [viewMode, isActive, activeBookId, bindingRevision],
    );

    const own = useMemo(
        () => (forCharacter ? characterBookMarks(forCharacter, new Set(books.map(book => book.id))) : null),
        [forCharacter, books, bindingRevision],
    );

    if (!isLoaded) return null;

    return (
        <div ref={wbContainerRef} className="flex flex-col gap-5 h-full">
            <input type="file" accept={`.json,application/json,.docx,${DOCX_MIME},.doc`} multiple className="hidden" ref={fileInputRef} onChange={handleImport} />
            {batchUi.dialogs}
            <input type="file" accept=".json" className="hidden" ref={entryFileInputRef} onChange={handleEntryImportFile} />
            {viewMode === "list" ? (
                <>
                    {own && books.length > 0 && <p className="menu-desc ts-12 mx-2 !mt-0">{own.note}</p>}
                    {/* 收起之後平常不出現，按「多選」時還在這裡 */}
                    {lastDelete && undoHidden === selectMode && (
                        <div className="mem-undo-bar wb-undo !mt-0" role="status">
                            <span className="mem-undo-text">{deletedLabel(lastDelete)}</span>
                            {restoreButton}
                            {!selectMode && <button type="button" className="mem-undo-close" aria-label="收起" onClick={() => hideUndo(lastDelete.id)}>
                                <X size={16} />
                            </button>}
                        </div>
                    )}

                    {books.length === 0 ? (
                        <div className="ui-empty mt-2">
                            <div className="ui-icon-circle">
                                <BookOpen size={24} />
                            </div>
                            <span className="menu-label">沒有世界書</span>
                            <span className="menu-desc text-center max-w-[240px] !mt-0">
                                世界書用於為 AI 提供長期記憶和背景知識，當觸發特定詞彙時自動插入設定。也支援匯入 SillyTavern 世界書。
                            </span>
                            <button onClick={addBook} className="ui-btn ui-btn-primary mt-2">
                                <Plus size={16} /> 新增世界書
                            </button>
                            {lastDelete && undoHidden && restoreButton}
                        </div>
                    ) : (
                        groups.length === 0 ? renderBookGrid(books) : (
                            <div className="flex flex-col gap-4">
                                {groups.map(group => {
                                    const inGroup = books.filter(b => b.groupId === group.id);
                                    return (
                                        <section key={group.id} className="flex flex-col gap-2" data-wb-group={group.id}>
                                            <div className="flex items-center gap-1 mx-1">
                                                <button
                                                    type="button"
                                                    style={{ opacity: group.enabled ? 1 : 0.6 }}
                                                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 bg-transparent border-none p-0 text-left cursor-pointer"
                                                    aria-expanded={!group.collapsed}
                                                    aria-label={`${group.collapsed ? "展開" : "收起"}分組 ${group.name}`}
                                                    onClick={() => setCollapsed(group.id, !group.collapsed)}
                                                >
                                                    <ChevronDown size={16} strokeWidth={1.6} className="wb-group-chevron" data-closed={group.collapsed ? "" : undefined} />
                                                    <span className="truncate ts-15 text-[var(--c-text-title)]">{group.name}</span>
                                                    <span className="menu-desc ts-12 shrink-0">{group.enabled ? `${inGroup.length} 本` : "整組已關"}</span>
                                                </button>
                                                {selectMode ? selectGroupButton(inGroup) : <>
                                                <button type="button" className="wb-group-tool" aria-label={`${group.name} 的選單`} onClick={() => setGroupMenuId(group.id)}><MoreHorizontal size={18} strokeWidth={1.6} /></button>
                                                {inGroup.length > 0 && <button type="button" className="wb-group-tool" data-pick="" aria-label={`多選 ${group.name}`} onClick={() => { setCollapsed(group.id, false); setSelectMode(true); }}><ListChecks size={17} strokeWidth={1.6} /></button>}
                                                <HitToggle
                                                    checked={group.enabled}
                                                    label={`${group.name} 整組開關`}
                                                    onChange={(on) => persistGroups(groups.map(g => g.id === group.id ? { ...g, enabled: on } : g))}
                                                />
                                                </>}
                                            </div>
                                            {group.collapsed ? null : inGroup.length === 0
                                                ? <span className="menu-desc ts-12 mx-2">還沒有世界書</span>
                                                : renderBookGrid(inGroup)}
                                        </section>
                                    );
                                })}
                                {ungroupedBooks.length > 0 && (
                                    <section className="flex flex-col gap-2">
                                        <div className="flex min-h-[44px] items-center gap-1 mx-1">
                                            <button
                                                type="button"
                                                className="flex min-h-[44px] min-w-0 flex-1 items-center gap-1.5 bg-transparent border-none p-0 text-left cursor-pointer"
                                                aria-expanded={!ungroupedClosed}
                                                aria-label={`${ungroupedClosed ? "展開" : "收起"}未分組`}
                                                onClick={() => setCollapsed("", !ungroupedClosed)}
                                            >
                                                <ChevronDown size={16} strokeWidth={1.6} className="wb-group-chevron" data-closed={ungroupedClosed ? "" : undefined} />
                                                <span className="ts-15 text-[var(--c-text-title)]">未分組</span>
                                                <span className="menu-desc ts-12 shrink-0">{ungroupedBooks.length} 本</span>
                                            </button>
                                            {selectMode ? selectGroupButton(ungroupedBooks) : <>
                                                {ungroupedBooks.length > 1 && <button type="button" className="wb-group-tool" aria-label="調整未分組的順序" onClick={() => setSortSheet({ groupId: "" })}><ListOrdered size={17} strokeWidth={1.6} /></button>}
                                                <button type="button" className="wb-group-tool" aria-label="多選 未分組" onClick={() => { setCollapsed("", false); setSelectMode(true); }}><ListChecks size={17} strokeWidth={1.6} /></button>
                                            </>}
                                        </div>
                                        {ungroupedClosed ? null : renderBookGrid(ungroupedBooks)}
                                    </section>
                                )}
                            </div>
                        )
                    )}
                    {selectMode && (
                        <div className="wb-select-bar" role="toolbar" aria-label="多選世界書">
                            <span className="mem-undo-text">已選 {selectedIds.size} 本</span>
                            <button type="button" className="mem-select-btn" onClick={() => toggleSelected(books.map(book => book.id))}>
                                {books.every(book => selectedIds.has(book.id)) ? "全不選" : "全選"}
                            </button>
                            <button type="button" className="mem-select-btn" onClick={exitSelectMode}>取消</button>
                            <div className="wb-select-actions">
                                <button type="button" className="mem-select-btn" disabled={selectedIds.size === 0 || batchBusy} onClick={() => setMoveSheetOpen(true)}>
                                    <FolderInput size={15} strokeWidth={1.8} /> 移到分組
                                </button>
                                <button type="button" className="mem-select-btn is-danger" disabled={selectedIds.size === 0 || batchBusy} onClick={() => setConfirmBatchDelete(true)}>
                                    <Trash2 size={15} strokeWidth={1.8} /> 刪除
                                </button>
                            </div>
                        </div>
                    )}
                </>
            ) : (
                <>
                    {/* Detail View — matches preset-manager layout */}
                    {activeBook && (
                        <div className="flex flex-col gap-4 pb-6">
                            <div className="flex justify-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleExport(activeBook)}
                                    className="settings-pill is-primary"
                                >
                                    <Download size={15} strokeWidth={1.8} />
                                    <span>匯出世界書</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleExportSillyTavern(activeBook)}
                                    className="settings-pill"
                                >
                                    <Download size={15} strokeWidth={1.8} />
                                    <span>酒館格式</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTarget({ type: 'book', id: activeBook.id })}
                                    className="settings-pill is-danger"
                                >
                                    <Trash2 size={15} strokeWidth={1.8} />
                                    <span>刪除世界書</span>
                                </button>
                            </div>

                            <BindingUsageLine places={usagePlaces} />

                            <section className="settings-section">
                            <h2 className="settings-menu-section-title">世界書資訊</h2>
                            <div className="ui-entry-card" style={{ cursor: "default" }}>
                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 ml-1">世界書名稱</label>
                                    <input
                                        type="text"
                                        value={activeBook.name}
                                        onChange={(e) => updateBook(activeBook.id, { name: e.target.value })}
                                        placeholder="世界書名稱…"
                                        className="ui-input"
                                    />
                                </div>

                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 ml-1">簡介描述</label>
                                    <textarea
                                        value={activeBook.description || ""}
                                        onChange={(e) => updateBook(activeBook.id, { description: e.target.value })}
                                        placeholder="簡介描述…"
                                        rows={2}
                                        className="ui-textarea resize-none"
                                    />
                                </div>

                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 ml-1" htmlFor="wb-group-select">分組</label>
                                    <select
                                        id="wb-group-select"
                                        className="ui-select min-h-[44px]"
                                        value={groupOfBook(activeBook, groups)?.id ?? ""}
                                        onChange={(e) => {
                                            const value = e.target.value;
                                            if (value === "__new__") {
                                                setGroupSheet({ mode: "new", name: "", assignBookIds: [activeBook.id] });
                                                return;
                                            }
                                            updateBook(activeBook.id, { groupId: value || undefined });
                                        }}
                                    >
                                        <option value="">未分組</option>
                                        {groups.map(g => <option key={g.id} value={g.id}>{g.name}{g.enabled ? "" : "（整組已關）"}</option>)}
                                        <option value="__new__">＋ 新增分組…</option>
                                    </select>
                                </div>

                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex flex-col min-w-0 ml-1">
                                        <span className="menu-label ts-13">整本啟用</span>
                                        <span className="menu-desc ts-12">
                                            {activeBook.enabled === false
                                                ? "已關，所有條目都不會送出"
                                                : groupOfBook(activeBook, groups)?.enabled === false
                                                    ? "所在分組已關，暫不送出"
                                                    : "開著時照各條目的開關"}
                                        </span>
                                    </div>
                                    <HitToggle
                                        checked={activeBook.enabled !== false}
                                        label="整本啟用"
                                        onChange={(on) => updateBook(activeBook.id, { enabled: on ? undefined : false })}
                                    />
                                </div>
                            </div>
                            </section>

                            {/* Entries Section */}
                            <section className="settings-section">
                            <h2 className="settings-menu-section-title">世界書條目（{activeBook.entries?.length || 0}）</h2>

                            {/* Entry Cards */}
                            <div className="flex flex-col gap-2">
                                {visibleEntries.length === 0 ? (
                                    <div className="menu-desc text-center mt-10 ts-14">
                                        沒找到相關的世界書條目
                                    </div>
                                ) : (
                                    visibleEntries.map(entry => {
                                        const isEditing = editingUid === entry.uid;

                                        return (
                                            <SwipeActionRow
                                                key={entry.uid}
                                                controller={swipe}
                                                id={entry.uid}
                                                disabled={isEditing}
                                                actions={
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="insert"
                                                            onClick={() => insertEntryAfter(entry.uid)}
                                                        >
                                                            <Plus size={18} strokeWidth={2} />
                                                            <span>新增</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="replace"
                                                            onClick={() => {
                                                                entryImportModeRef.current = { mode: "replace", uid: entry.uid };
                                                                entryFileInputRef.current?.click();
                                                                swipe.close();
                                                            }}
                                                        >
                                                            <Replace size={18} strokeWidth={2} />
                                                            <span>替換</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="export"
                                                            onClick={() => {
                                                                exportEntry(entry);
                                                                swipe.close();
                                                            }}
                                                        >
                                                            <Download size={18} strokeWidth={2} />
                                                            <span>匯出</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="delete"
                                                            onClick={() => {
                                                                setConfirmDeleteTarget({ type: 'entry', id: entry.uid });
                                                                swipe.close();
                                                            }}
                                                        >
                                                            <Trash2 size={18} strokeWidth={2} />
                                                            <span>刪除</span>
                                                        </button>
                                                    </>
                                                }
                                            >
                                            <div
                                                className="ui-entry-card"
                                                data-active={isEditing ? "true" : undefined}
                                                data-disabled={entry.disable && !isEditing ? "true" : undefined}
                                                style={{ gap: isEditing ? 12 : 0 }}
                                            >
                                                {/* Summary Row */}
                                                <div className="flex justify-between items-start">
                                                    <button
                                                        onClick={() => {
                                                            if (swipe.consumeClickSuppression()) return;
                                                            if (swipe.openId || swipe.swipingId) {
                                                                swipe.close();
                                                                return;
                                                            }
                                                            setEditingUid(isEditing ? null : entry.uid);
                                                        }}
                                                        className="flex gap-3 flex-1 bg-none border-none text-left cursor-pointer p-0"
                                                    >
                                                        <div className="mt-0.5 ui-entry-icon">
                                                            <BookOpen size={20} />
                                                        </div>
                                                        <div className="flex flex-col gap-1 flex-1">
                                                            <span className="menu-label break-all ts-15">
                                                                {entry.comment || "(未設定名稱)"}
                                                            </span>
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className="ui-tag" data-variant="muted">
                                                                    {entry.key || "(無觸發詞)"}
                                                                </span>
                                                                {entry.constant && <span className="ui-status-tag" data-variant="warning">常駐啟用</span>}
                                                                {entry.use_regex && !entry.constant && <span className="ui-status-tag" data-variant="action">正則觸發</span>}
                                                                {!entry.constant && !entry.use_regex && <span className="ui-status-tag" data-variant="success">關鍵字觸發</span>}
                                                                {entry.hiddenFromChar && <span className="ui-status-tag">他還不知道</span>}
                                                                {entry.disable && <span className="ui-status-tag">已停用</span>}
                                                            </div>
                                                        </div>
                                                    </button>

                                                    <div className="flex gap-3 ml-3 shrink-0 items-center">
                                                        <label
                                                            className="ui-mini-toggle"
                                                            onClick={(e) => e.stopPropagation()}
                                                            title={entry.disable ? "已停用 (點選啟用)" : "已啟用 (點選停用)"}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={!entry.disable}
                                                                onChange={(e) => updateEntry(entry.uid, { disable: !e.target.checked })}
                                                                className="ui-mini-toggle-track"
                                                            />
                                                            <div className="ui-mini-toggle-thumb" />
                                                        </label>
                                                    </div>
                                                </div>

                                                {/* Expanded Edit */}
                                                {isEditing && (
                                                    <div className="ui-entry-separator flex flex-col gap-3">
                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">條目名稱</label>
                                                            <input
                                                                type="text"
                                                                value={entry.comment}
                                                                onChange={(e) => updateEntry(entry.uid, { comment: e.target.value })}
                                                                placeholder="例如：角色的房間"
                                                                className="ui-input ts-14"
                                                            />
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <div className="flex justify-between items-end">
                                                                <label className="menu-desc">觸發關鍵字</label>
                                                                <div className="flex items-center gap-3">
                                                                    <label className="ui-checkbox-label">
                                                                        <input type="checkbox" checked={entry.constant} onChange={(e) => updateEntry(entry.uid, { constant: e.target.checked })} />
                                                                        常駐啟用
                                                                    </label>
                                                                    <label className="ui-checkbox-label" style={{ opacity: entry.constant ? 0.5 : 1 }}>
                                                                        <input type="checkbox" checked={entry.use_regex} onChange={(e) => updateEntry(entry.uid, { use_regex: e.target.checked })} disabled={entry.constant} />
                                                                        使用正則
                                                                    </label>
                                                                </div>
                                                            </div>
                                                            <input
                                                                type="text"
                                                                value={entry.key}
                                                                onChange={(e) => updateEntry(entry.uid, { key: e.target.value })}
                                                                placeholder={entry.constant ? "已全域常駐，此欄位無效" : (entry.use_regex ? "/正規表示式/i" : "例如: 魔法, 設定, 人物")}
                                                                disabled={entry.constant}
                                                                className="ui-input ts-14"
                                                                style={{ fontFamily: entry.use_regex && !entry.constant ? "monospace" : "inherit", opacity: entry.constant ? 0.5 : 1 }}
                                                            />
                                                        </div>

                                                        {/* 次要關鍵字、掃描範圍、大小寫與整字（酒館世界書匯入會帶進來，這裡可以看和改） */}
                                                        {!entry.constant && (
                                                        <div className="worldbook-entry-advanced grid grid-cols-2 items-end gap-3">
                                                                <div className="flex flex-col gap-1">
                                                                    <label className="menu-desc">次要條件</label>
                                                                    <select
                                                                        value={entry.keyLogic ?? 0}
                                                                        onChange={(e) => updateEntry(entry.uid, { keyLogic: parseInt(e.target.value) || 0 })}
                                                                        className="ui-select ts-13"
                                                                    >
                                                                        <option value={0}>還要含任一個</option>
                                                                        <option value={3}>還要全部都含</option>
                                                                        <option value={2}>不能含任何一個</option>
                                                                        <option value={1}>不能全部都含</option>
                                                                    </select>
                                                                </div>
                                                                <div className="flex flex-col gap-1">
                                                                    <label className="menu-desc">只看最近幾則<span className="whitespace-nowrap">（1～100）</span></label>
                                                                    <input
                                                                        type="number"
                                                                        min="1"
                                                                        max="100"
                                                                        value={entry.scanDepth ?? ""}
                                                                        onChange={(e) => { const n = parseInt(e.target.value); updateEntry(entry.uid, { scanDepth: n > 0 ? Math.min(100, n) : undefined }); }}
                                                                        placeholder="預設 6"
                                                                        className="ui-input ts-13 num-field num-beside"
                                                                        style={{ "--num-digits": 5 } as CSSProperties}
                                                                    />
                                                                </div>
                                                                <div className="col-span-full flex flex-col gap-1">
                                                                    <label className="menu-desc">次要關鍵字（選填，逗號分隔）</label>
                                                                    <input
                                                                        type="text"
                                                                        value={entry.keySecondary ?? ""}
                                                                        onChange={(e) => updateEntry(entry.uid, { keySecondary: e.target.value || undefined })}
                                                                        placeholder="沒填就只看主要關鍵字"
                                                                        className="ui-input ts-13"
                                                                    />
                                                                </div>
                                                                <div className="col-span-full flex items-center gap-4 flex-wrap">
                                                                    <label className="ui-checkbox-label">
                                                                        <input type="checkbox" checked={!!entry.caseSensitive} onChange={(e) => updateEntry(entry.uid, { caseSensitive: e.target.checked || undefined })} />
                                                                        英文分大小寫
                                                                    </label>
                                                                    <label className="ui-checkbox-label">
                                                                        <input type="checkbox" checked={!!entry.matchWholeWords} onChange={(e) => updateEntry(entry.uid, { matchWholeWords: e.target.checked || undefined })} />
                                                                        英文整個單字才算
                                                                    </label>
                                                                    <label className="ui-checkbox-label">
                                                                        <input type="checkbox" checked={entry.preventRecursion === false} onChange={(e) => updateEntry(entry.uid, { preventRecursion: e.target.checked ? false : undefined })} />
                                                                        內容可以觸發其他條目
                                                                    </label>
                                                                    <label className="ui-checkbox-label">
                                                                        <input type="checkbox" checked={!!entry.excludeRecursion} onChange={(e) => updateEntry(entry.uid, { excludeRecursion: e.target.checked || undefined, ...(e.target.checked ? { chainEverywhere: undefined } : {}) })} />
                                                                        不被其他條目觸發
                                                                    </label>
                                                                    <label className="ui-checkbox-label">
                                                                        <input type="checkbox" checked={!!entry.chainEverywhere} onChange={(e) => updateEntry(entry.uid, { chainEverywhere: e.target.checked || undefined, ...(e.target.checked ? { excludeRecursion: undefined } : {}) })} />
                                                                        每個地方都有效
                                                                    </label>
                                                                </div>
                                                                <span className="col-span-full menu-desc">每個地方都有效：私聊、群聊、日記也會由其他條目帶出這條，那一條要勾「內容可以觸發其他條目」。沒勾只在夢境、劇情、線下</span>
                                                            </div>
                                                        )}

                                                        {/* 用在哪些場合：場合不符的條目不掃描、不注入 */}
                                                        <div className="flex flex-col gap-1">
                                                            <div className="flex items-center gap-2">
                                                                <label className="menu-desc">用在哪些場合</label>
                                                                {sceneHintUid === entry.uid && <span className="menu-desc ts-12 !mt-0" role="status">至少留一個</span>}
                                                            </div>
                                                            <div className="worldbook-scene-grid">
                                                                {WORLD_BOOK_SCENES.map(scene => {
                                                                    const current = entryScenes(entry);
                                                                    const on = current.includes(scene.id);
                                                                    return (
                                                                        <button
                                                                            key={scene.id}
                                                                            type="button"
                                                                            className={`worldbook-scene-chip ts-13${on ? " is-on" : ""}`}
                                                                            aria-pressed={on}
                                                                            onClick={() => {
                                                                                const next = toggleScene(current, scene.id);
                                                                                if (next.length === 0) { setSceneHintUid(entry.uid); return; }
                                                                                setSceneHintUid(null);
                                                                                const ordered = WORLD_BOOK_SCENES.map(s => s.id).filter(id => next.includes(id));
                                                                                const isDefault = ordered.length === DEFAULT_WORLD_BOOK_SCENES.length && DEFAULT_WORLD_BOOK_SCENES.every(id => ordered.includes(id));
                                                                                updateEntry(entry.uid, { scenes: isDefault ? undefined : ordered });
                                                                            }}
                                                                        >
                                                                            {scene.label}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                            <span className="menu-desc">記憶與整理：整理長期記憶時一起參考這條（預設不帶）</span>
                                                            <span className="menu-desc">只限打字：私聊、群聊只在打字聊天時用，通話不送；線下只看有沒有勾「線下」</span>
                                                            <span className="menu-desc">只限語音：只在語音條和通話用；兩個「只限」都勾，打字和語音都會用</span>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="ui-checkbox-label">
                                                                <input type="checkbox" checked={!!entry.hiddenFromChar} onChange={(e) => updateEntry(entry.uid, { hiddenFromChar: e.target.checked || undefined })} />
                                                                他還不知道
                                                            </label>
                                                            <span className="menu-desc">勾著時這條完全不會給他，哪裡都一樣。取消就是揭露，之後照一般條目</span>
                                                        </div>

                                                        <div className="grid grid-cols-2 gap-3">
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">注入位置</label>
                                                                <select
                                                                    value={String(
                                                                        typeof entry.position === "string"
                                                                            ? (entry.position === "before_char" ? 0 : 1)
                                                                            : (entry.position === 0 || entry.position === 4 ? entry.position : entry.position == null ? 0 : 1)
                                                                    )}
                                                                    onChange={(e) => {
                                                                        const num = parseInt(e.target.value);
                                                                        updateEntry(entry.uid, { position: isNaN(num) ? 0 : num });
                                                                    }}
                                                                    className="ui-select ts-13"
                                                                >
                                                                    <option value="0">角色設定前</option>
                                                                    <option value="1">角色設定後</option>
                                                                    <option value="4">按深度插入</option>
                                                                </select>
                                                            </div>
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">注入深度</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.depth ?? 0}
                                                                    onChange={(e) => updateEntry(entry.uid, { depth: parseInt(e.target.value) || 0 })}
                                                                    min="0"
                                                                    disabled={entry.position !== 4}
                                                                    className="ui-input ts-13 num-field num-beside"
                                                                    style={{ opacity: entry.position !== 4 ? 0.5 : 1 }}
                                                                />
                                                            </div>

                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">權重優先順序</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.insertion_order ?? 50}
                                                                    onChange={(e) => updateEntry(entry.uid, { insertion_order: parseInt(e.target.value) || 0 })}
                                                                    className="ui-input ts-13 num-field num-beside"
                                                                />
                                                            </div>
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">訊息角色</label>
                                                                <select
                                                                    value={entry.role ?? 0}
                                                                    onChange={(e) => updateEntry(entry.uid, { role: parseInt(e.target.value) || 0 })}
                                                                    className="ui-select ts-13"
                                                                >
                                                                    <option value={0}>系統</option>
                                                                    <option value={1}>使用者</option>
                                                                    <option value={2}>助手</option>
                                                                </select>
                                                            </div>
                                                            <div className="col-span-full flex items-center gap-3">
                                                                <span className="menu-desc !mt-0 shrink-0">觸發機率（0～100）</span>
                                                                <label className="ui-checkbox-label whitespace-nowrap flex-none">
                                                                    <input type="checkbox" checked={!!entry.useProbability} onChange={e => updateEntry(entry.uid, { useProbability: e.target.checked })} />
                                                                    啟用
                                                                </label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.probability ?? 100}
                                                                    onChange={(e) => updateEntry(entry.uid, { probability: parseInt(e.target.value) || 0 })}
                                                                    min="0" max="100"
                                                                    disabled={!entry.useProbability}
                                                                    className="ui-input ts-13 num-field"
                                                                    style={{ opacity: !entry.useProbability ? 0.5 : 1 }}
                                                                />
                                                            </div>
                                                        </div>


                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">設定內容</label>
                                                            <div className="relative">
                                                                <textarea
                                                                    value={entry.content}
                                                                    onChange={(e) => updateEntry(entry.uid, { content: e.target.value })}
                                                                    placeholder="當觸發關鍵字時，會被作為背景資訊輸入給 AI 的內容…"
                                                                    rows={6}
                                                                    className="ui-textarea ts-13"
                                                                />
                                                                <button onClick={() => setExpandUid(entry.uid)} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                        </div>

                                                        <button type="button" className="settings-pill is-danger self-start" onClick={() => setConfirmDeleteTarget({ type: 'entry', id: entry.uid })}>
                                                            <Trash2 size={15} strokeWidth={1.8} />
                                                            <span>刪除條目</span>
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                            </SwipeActionRow>
                                        )
                                    })
                                )}
                            </div>

                            <button
                                type="button"
                                onClick={() => setAddEntryMenuOpen(true)}
                                className="settings-pill is-primary w-full"
                            >
                                <Plus size={15} strokeWidth={1.8} />
                                新增條目
                            </button>
                            </section>
                        </div>
                    )}
                </>
            )}

            {/* Delete Confirmation Dialog */}
            {confirmBatchDelete && (
                <ConfirmDialog
                    title={`刪除 ${selectedIds.size} 本世界書？`}
                    message={bookDeleteMessage(selectedIds)}
                    dialogClassName="wb-delete-dialog"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    onConfirm={() => void handleBatchDelete()}
                    onCancel={() => setConfirmBatchDelete(false)}
                />
            )}

            {confirmDeleteTarget && (
                <ConfirmDialog
                    title="確認刪除？"
                    message={confirmDeleteTarget.type === 'book' ? bookDeleteMessage(new Set([confirmDeleteTarget.id])) : "刪除條目後無法恢復。是否繼續？"}
                    dialogClassName={confirmDeleteTarget.type === 'book' ? "wb-delete-dialog" : undefined}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        if (confirmDeleteTarget.type === 'book') {
                            void removeBook(confirmDeleteTarget.id);
                        } else {
                            removeEntry(confirmDeleteTarget.id);
                        }
                        setConfirmDeleteTarget(null);
                    }}
                    onCancel={() => setConfirmDeleteTarget(null)}
                />
            )}

            {moveSheetOpen && (
                <BottomSheet title={`移動 ${selectedIds.size} 本到…`} onClose={() => setMoveSheetOpen(false)}>
                    <div className="binding-sheet-list">
                        {[undefined, ...groups].map(group => {
                            const here = [...selectedIds].every(id => groupOfBook(books.find(b => b.id === id) ?? {}, groups)?.id === group?.id);
                            return (
                                <button
                                    key={group?.id ?? ""}
                                    type="button"
                                    className="binding-sheet-option"
                                    data-selected={here}
                                    disabled={here}
                                    onClick={() => moveBooks(selectedIds, group)}
                                >
                                    <span className="binding-sheet-check">{here && <Check size={15} />}</span>
                                    <span className="binding-sheet-option-text">{group?.name ?? "未分組"}</span>
                                    {here ? <span className="menu-desc ts-12 shrink-0">目前在這裡</span>
                                        : group?.enabled === false && <span className="menu-desc ts-12 shrink-0">整組已關，移入會停用</span>}
                                </button>
                            );
                        })}
                        <button
                            type="button"
                            className="binding-sheet-option"
                            onClick={() => { setMoveSheetOpen(false); setGroupSheet({ mode: "new", name: "", assignBookIds: [...selectedIds] }); }}
                        >
                            <span className="binding-sheet-check"><FolderPlus size={15} /></span>
                            <span className="binding-sheet-option-text">新增分組</span>
                        </button>
                    </div>
                </BottomSheet>
            )}

            {menuGroup && (
                <BottomSheet title={menuGroup.name} onClose={() => setGroupMenuId(null)}>
                    <div className="binding-sheet-list">
                        {groupMenuItems.map(({ label, icon: Icon, run }) => (
                            // 先做事再關：選檔案要還在她點的同一瞬間
                            <button key={label} type="button" className="binding-sheet-option" onClick={() => { run(); setGroupMenuId(null); }}>
                                <Icon size={17} strokeWidth={1.6} className="shrink-0" />
                                <span className="binding-sheet-option-text">{label}</span>
                            </button>
                        ))}
                    </div>
                </BottomSheet>
            )}

            {sortSheet && (sortSheet.groupId === undefined ? (
                <SortSheet title="調整分組順序" items={groups.map(group => ({ id: group.id, name: group.name }))} onSort={ids => persistGroups(applySortOrder(groups, ids))} onClose={() => setSortSheet(null)} />
            ) : (
                <SortSheet title="調整世界書順序" items={booksIn(sortSheet.groupId).map(book => ({ id: book.id, name: book.name || "未命名" }))} onSort={ids => persist(applySortOrder(books, ids))} onClose={() => setSortSheet(null)} />
            ))}

            {addSheet && addTarget && (
                <BottomSheet title={`加入「${addTarget.name}」`} onClose={() => setAddSheet(null)}>
                    <div className="flex flex-col gap-3">
                        {!addTarget.enabled && <p className="menu-desc ts-12 !mt-0 mx-1">這組已關，加進來的書會跟著停用。</p>}
                        <div className="binding-sheet-list wb-add-list">
                            {books.filter(book => book.groupId !== addTarget.id).map(book => {
                                const on = addSheet.ids.has(book.id);
                                return (
                                    <button
                                        key={book.id}
                                        type="button"
                                        className="binding-sheet-option"
                                        data-selected={on}
                                        aria-pressed={on}
                                        onClick={() => {
                                            const ids = new Set(addSheet.ids);
                                            if (on) ids.delete(book.id); else ids.add(book.id);
                                            setAddSheet({ ...addSheet, ids });
                                        }}
                                    >
                                        <span className="wb-select-mark !m-0 shrink-0" data-on={on ? "true" : undefined} aria-hidden="true">{on && <Check size={14} strokeWidth={2.4} />}</span>
                                        <span className="binding-sheet-option-text">{book.name}</span>
                                        <span className="menu-desc ts-12 truncate max-w-[45%]">{groupOfBook(book, groups)?.name ?? "未分組"}</span>
                                    </button>
                                );
                            })}
                        </div>
                        <button
                            type="button"
                            className="ui-btn ui-btn-primary w-full"
                            disabled={addSheet.ids.size === 0}
                            onClick={() => moveBooks(addSheet.ids, addTarget)}
                        >
                            {addSheet.ids.size === 0 ? "先勾要加入的書" : `加入 ${addSheet.ids.size} 本`}
                        </button>
                    </div>
                </BottomSheet>
            )}

            {groupSheet && (
                <BottomSheet
                    title={groupSheet.mode === "rename" ? "重新命名分組" : "新增分組"}
                    onClose={() => setGroupSheet(null)}
                >
                    <div className="flex flex-col gap-3">
                        <input
                            type="text"
                            autoFocus
                            value={groupSheet.name}
                            maxLength={40}
                            onChange={(e) => setGroupSheet({ ...groupSheet, name: e.target.value })}
                            onKeyDown={(e) => { if (e.key === "Enter") submitGroupSheet(); }}
                            placeholder="分組名稱，例：奇幻世界"
                            className="ui-input"
                            aria-label="分組名稱"
                        />
                        <button
                            type="button"
                            className="ui-btn ui-btn-primary w-full"
                            disabled={!groupSheet.name.trim()}
                            onClick={submitGroupSheet}
                        >
                            儲存
                        </button>
                    </div>
                </BottomSheet>
            )}

            {confirmDeleteGroup && (
                <ConfirmDialog
                    title={`刪除分組「${confirmDeleteGroup.name}」？`}
                    message="裡面的世界書不會刪除，會移到未分組。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除分組"
                    cancelLabel="取消"
                    onConfirm={() => {
                        deleteGroup(confirmDeleteGroup);
                        setConfirmDeleteGroup(null);
                    }}
                    onCancel={() => setConfirmDeleteGroup(null)}
                />
            )}

            {docxQueue.length > 0 && (
                <WorldBookDocxPreview
                    key={docxQueue[0].fileName + docxQueue.length}
                    fileName={docxQueue[0].fileName}
                    initial={docxQueue[0].draft}
                    onCancel={() => setDocxQueue(q => q.slice(1))}
                    onConfirm={confirmDocxImport}
                />
            )}

            {importError && (
                <ConfirmDialog
                    title="匯入失敗"
                    message={importError}
                    icon={AlertCircle}
                    variant="action"
                    confirmLabel="知道了"
                    cancelLabel=""
                    onConfirm={() => setImportError(null)}
                    onCancel={() => setImportError(null)}
                />
            )}

            {addEntryMenuOpen && activeBook && (
                <BottomSheet title="新增條目" onClose={() => setAddEntryMenuOpen(false)}>
                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            className="ui-btn ui-btn-primary w-full"
                            onClick={() => {
                                setAddEntryMenuOpen(false);
                                addEntry();
                            }}
                        >
                            <Plus size={16} /> 直接建立
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline w-full"
                            onClick={() => {
                                setAddEntryMenuOpen(false);
                                entryImportModeRef.current = { mode: "append" };
                                entryFileInputRef.current?.click();
                            }}
                        >
                            <Upload size={16} /> 從 JSON 檔案匯入
                        </button>
                    </div>
                </BottomSheet>
            )}

            {expandUid && (() => {
                const entry = activeBook?.entries?.find(e => e.uid === expandUid);
                if (!entry) return null;
                return (
                    <TextExpandModal
                        title={entry.comment || "編輯設定內容"}
                        value={entry.content}
                        onChange={(v) => updateEntry(entry.uid, { content: v })}
                        placeholder="當觸發關鍵字時，會被作為背景資訊輸入給 AI 的內容…"
                        className="ts-13"
                        onClose={() => setExpandUid(null)}
                    />
                );
            })()}
        </div>
    );
}
