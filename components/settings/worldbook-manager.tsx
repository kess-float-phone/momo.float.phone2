"use client";

import { useState, useEffect, useRef, useContext, useCallback } from "react";
import { Plus, BookOpen, Trash2, Upload, Download, AlertCircle, Maximize2, Replace, FolderPlus, Pencil, Check, CheckSquare, RotateCcw, X } from "lucide-react";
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
import { DEFAULT_WORLD_BOOK_SCENES, WORLD_BOOK_SCENES, entryScenes, sanitizeWorldBookScenes } from "@/lib/worldbook-scenes";
import { SettingsContext } from "../phone-settings-app";
import { BottomSheet, ConfirmDialog, TextExpandModal } from "@/components/ui/modal";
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
    loadWorldBookGroups,
    saveWorldBookGroups,
    type WorldBookGroup,
} from "@/lib/worldbook-groups";
import { deleteWorldBooks, describeWorldBookBindings, loadWorldBookDeleteRecords, restoreWorldBooks, type WorldBookDeleteRecord } from "@/lib/worldbook-delete-backup";
import { toSillyTavernWorldBook } from "@/lib/sillytavern-worldbook";
import { WorldBookDocxPreview } from "./worldbook-docx-preview";
import {
    DOCX_MIME,
    draftsToWorldBookEntries,
    isDocxFile,
    isLegacyDocFile,
    parseDocxWorldBook,
    type DocxWorldBookDraft,
} from "@/lib/worldbook-docx";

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
    const [groupSheet, setGroupSheet] = useState<{ mode: "new" | "rename"; id?: string; name: string; assignBookId?: string } | null>(null);
    const [confirmDeleteGroup, setConfirmDeleteGroup] = useState<WorldBookGroup | null>(null);

    // 多選刪除：選取中點卡片只會勾選，不會打開書
    const [selectMode, setSelectMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
    const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
    const [batchBusy, setBatchBusy] = useState(false);
    const [lastDelete, setLastDelete] = useState<WorldBookDeleteRecord | null>(() => loadWorldBookDeleteRecords().at(-1) ?? null);
    const [undoHidden, setUndoHidden] = useState(false);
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
    // Word 世界書：解析完排隊，一份一份給她預覽、確認後才存
    const [docxQueue, setDocxQueue] = useState<{ fileName: string; draft: DocxWorldBookDraft }[]>([]);
    const batchUi = useBatchImportUi("世界書");

    const { setSubpageTitle, setOverrideBack, setSubpageRightAction } = useContext(SettingsContext);

    // Initial load
    useEffect(() => {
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

    const submitGroupSheet = () => {
        if (!groupSheet) return;
        const name = groupSheet.name.trim();
        if (!name) return;
        if (groupSheet.mode === "rename" && groupSheet.id) {
            persistGroups(groups.map(g => g.id === groupSheet.id ? { ...g, name } : g));
        } else {
            const group = createWorldBookGroup(name);
            persistGroups([...groups, group]);
            if (groupSheet.assignBookId) {
                const bookId = groupSheet.assignBookId;
                persist(books.map(b => b.id === bookId ? { ...b, groupId: group.id, updatedAt: Date.now() } : b));
            }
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

    useEffect(() => {
        const scrollParent = wbContainerRef.current?.closest(".page-body");
        if (scrollParent) scrollParent.scrollTop = 0;
    }, [viewMode, activeBookId]);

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
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-[22px] border border-black/10 bg-white px-4 text-xs font-bold text-gray-800 shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Upload size={15} strokeWidth={1.8} />
                    <span>匯入世界書</span>
                </button>
                <button
                    type="button"
                    onClick={addBook}
                    className="inline-flex h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-[22px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                >
                    <Plus size={15} strokeWidth={1.8} />
                    <span>新建世界書</span>
                </button>
            </div>
        );
        return () => setSubpageRightAction("worldbook", null);
    }, [addBook, selectMode, setSubpageRightAction, viewMode]);

    const updateBook = (id: string, updates: Partial<WorldBookConfig>) => {
        persist(books.map(b => b.id === id ? { ...b, ...updates, updatedAt: Date.now() } : b));
    };

    const removeBook = (id: string) => {
        const remaining = books.filter(b => b.id !== id);
        persist(remaining);
        setViewMode("list");
        if (remaining.length > 0) {
            setActiveBookId(remaining[0].id);
        } else {
            setActiveBookId("");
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
            setUndoHidden(false);
            exitSelectMode();
        } catch {
            setImportError("備份存不進去，所以一本都沒有刪。請先清出一些空間再試。");
        } finally {
            setBatchBusy(false);
        }
    };

    const handleRestore = () => {
        if (!lastDelete) return;
        const { books: next } = restoreWorldBooks(lastDelete.id);
        setBooks(next);
        if (!activeBookId) setActiveBookId(next[0]?.id ?? "");
        setLastDelete(loadWorldBookDeleteRecords().at(-1) ?? null);
        // 更早的刪除不會自己跳出來，免得誤按
        setUndoHidden(true);
    };

    const batchDeleteMessage = () => {
        const picked = books.filter(book => selectedIds.has(book.id));
        const lines = picked.map(book => {
            const places = describeWorldBookBindings(book.id);
            const group = groupOfBook(book, groups);
            const notes = [places.length ? `正掛在：${places.join("、")}` : "", group ? `分組：${group.name}` : ""].filter(Boolean);
            return `・${book.name || "未命名"}${notes.length ? `（${notes.join("；")}）` : ""}`;
        });
        return `${lines.join("\n")}\n\n刪除後可以按「復原刪除」放回來，內容、分組、開關和掛的地方都會回來。只留最近 3 次。`;
    };

    // 批次匯入：逐檔處理、檔間讓出主執行緒；全部處理完只寫入一次。
    // 同名只問一次（可勾選「套用到全部」）。覆蓋保留原本的 id，角色綁定不會斷。
    const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const picked = Array.from(e.target.files ?? []);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (picked.length === 0 || importingRef.current) return;
        const docxFiles = picked.filter(isDocxFile);
        const legacyDoc = picked.filter(f => !isDocxFile(f) && isLegacyDocFile(f));
        const files = picked.filter(f => !isDocxFile(f) && !isLegacyDocFile(f));
        if (docxFiles.length > 0 || legacyDoc.length > 0) {
            const parsed: { fileName: string; draft: DocxWorldBookDraft }[] = [];
            const failed: string[] = legacyDoc.map(f => `${f.name}：舊版 .doc 讀不了，請在 Word 或 WPS 另存成 .docx`);
            for (const f of docxFiles) {
                try {
                    const draft = await parseDocxWorldBook(await f.arrayBuffer(), f.name);
                    if (draft.entries.length === 0) failed.push(`${f.name}：檔案裡沒有讀到文字`);
                    else parsed.push({ fileName: f.name, draft });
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
                        rows.push({ file: file.name, outcome: "fail", reason: "格式不正確" });
                        continue;
                    }
                    const key = normalizeImportName(parsed.name);
                    const dupIdx = list.findIndex(b => normalizeImportName(b.name) === key);
                    if (dupIdx < 0) {
                        list.push(parsed);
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
                            description: parsed.description || old.description,
                            updatedAt: Date.now(),
                        };
                        touchedIds.push(old.id);
                        rows.push({ file: file.name, outcome: "overwrite", name: parsed.name });
                    } else {
                        const copyName = uniqueCopyName(parsed.name, list.map(b => b.name));
                        const copy = { ...parsed, name: copyName };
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
        const book = { ...createWorldBook(name), entries: draftsToWorldBookEntries(draft.entries) };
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
        return {
            uid: fallbackUid,
            key,
            content: typeof obj.content === "string" ? obj.content : "",
            comment: typeof obj.comment === "string" ? obj.comment : "",
            use_regex: !!obj.use_regex,
            disable: !!obj.disable,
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
            ...(typeof obj.keySecondary === "string" && obj.keySecondary.trim() ? { keySecondary: obj.keySecondary } : {}),
            ...(obj.keySecondaryRegex === true ? { keySecondaryRegex: true } : {}),
            ...(typeof obj.keyLogic === "number" && [0, 1, 2, 3].includes(obj.keyLogic) ? { keyLogic: obj.keyLogic } : {}),
            ...(typeof obj.scanDepth === "number" && obj.scanDepth > 0 ? { scanDepth: Math.min(100, Math.round(obj.scanDepth)) } : {}),
            ...(obj.caseSensitive === true ? { caseSensitive: true } : {}),
            ...(obj.matchWholeWords === true ? { matchWholeWords: true } : {}),
            ...(typeof obj.excludeRecursion === "boolean" ? { excludeRecursion: obj.excludeRecursion } : {}),
            ...(typeof obj.preventRecursion === "boolean" ? { preventRecursion: obj.preventRecursion } : {}),
            ...(sanitizeWorldBookScenes(obj.scenes) ? { scenes: sanitizeWorldBookScenes(obj.scenes) } : {}),
        };
    };

    const appendImportedEntries = (book: WorldBookConfig, raws: unknown[]) => {
        const base = Date.now();
        const appended = raws
            .map((raw, i) => sanitizeEntryImport(raw, `wb-entry-${base + i}`))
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
        const sanitized = sanitizeEntryImport(raw, targetUid);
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
                        <span className="truncate text-[calc(14.4px*var(--app-text-scale,1))] font-bold leading-tight text-[var(--c-text-title)]">{book.name}</span>
                    </div>
                    <span className="menu-desc truncate">{book.description || `${book.entries?.length || 0} 個條目`}</span>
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

    const ungroupedBooks = books.filter(b => !groupOfBook(b, groups));

    if (!isLoaded) return null;

    return (
        <div ref={wbContainerRef} className="flex flex-col gap-5 h-full">
            <input type="file" accept={`.json,application/json,.docx,${DOCX_MIME},.doc`} multiple className="hidden" ref={fileInputRef} onChange={handleImport} />
            {batchUi.dialogs}
            <input type="file" accept=".json" className="hidden" ref={entryFileInputRef} onChange={handleEntryImportFile} />
            {viewMode === "list" ? (
                <>
                    <div className="flex items-center justify-between">
                        <h2 className="m-0 mx-2 ts-28 font-bold italic leading-none text-[var(--c-text-title)]">世界書</h2>
                        {books.length > 0 && !selectMode && (
                            <div className="flex items-center gap-2">
                                <button type="button" className="mem-select-btn" onClick={() => setSelectMode(true)}>
                                    <CheckSquare size={15} strokeWidth={1.8} /> 多選
                                </button>
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-outline min-h-[44px] !py-2"
                                    onClick={() => setGroupSheet({ mode: "new", name: "" })}
                                >
                                    <FolderPlus size={15} /> 新增分組
                                </button>
                            </div>
                        )}
                    </div>
                    {lastDelete && !undoHidden && !selectMode && (
                        <div className="mem-undo-bar !mt-0" role="status">
                            <span className="mem-undo-text">{`${new Date(lastDelete.at).getMonth() + 1}/${new Date(lastDelete.at).getDate()} 刪了 ${lastDelete.books.length} 本世界書`}</span>
                            <button type="button" className="mem-select-btn" onClick={handleRestore}>
                                <RotateCcw size={14} strokeWidth={1.8} />
                                <span>復原刪除</span>
                            </button>
                            <button type="button" className="mem-undo-close" aria-label="收起" onClick={() => setUndoHidden(true)}>
                                <X size={16} />
                            </button>
                        </div>
                    )}

                    {books.length === 0 ? (
                        <div className="ui-empty mt-2">
                            <div className="ui-icon-circle">
                                <BookOpen size={24} />
                            </div>
                            <span className="menu-label font-semibold">沒有世界書</span>
                            <span className="menu-desc text-center max-w-[240px] !mt-0">
                                世界書用於為 AI 提供長期記憶和背景知識，當觸發特定詞彙時自動插入設定。也支援匯入 SillyTavern 世界書。
                            </span>
                            <button onClick={addBook} className="ui-btn ui-btn-primary mt-2">
                                <Plus size={16} /> 新建世界書
                            </button>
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
                                                    disabled={selectMode}
                                                    aria-label={`重新命名分組 ${group.name}`}
                                                    onClick={() => setGroupSheet({ mode: "rename", id: group.id, name: group.name })}
                                                >
                                                    <span className="truncate ts-15 font-bold text-[var(--c-text-title)]">{group.name}</span>
                                                    <span className="menu-desc ts-12 shrink-0">{group.enabled ? `${inGroup.length} 本` : "整組已關"}</span>
                                                    {selectMode ? null : <Pencil size={13} className="shrink-0 opacity-40" />}
                                                </button>
                                                {selectMode ? selectGroupButton(inGroup) : <>
                                                <HitToggle
                                                    checked={group.enabled}
                                                    label={`${group.name} 整組開關`}
                                                    onChange={(on) => persistGroups(groups.map(g => g.id === group.id ? { ...g, enabled: on } : g))}
                                                />
                                                <button
                                                    type="button"
                                                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center bg-transparent border-none p-0 cursor-pointer text-[var(--c-text-sub)]"
                                                    aria-label={`刪除分組 ${group.name}`}
                                                    onClick={() => setConfirmDeleteGroup(group)}
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                                </>}
                                            </div>
                                            {inGroup.length === 0
                                                ? <span className="menu-desc ts-12 mx-2">還沒有世界書，到書裡的「分組」選這組</span>
                                                : renderBookGrid(inGroup)}
                                        </section>
                                    );
                                })}
                                {ungroupedBooks.length > 0 && (
                                    <section className="flex flex-col gap-2">
                                        <div className="flex min-h-[44px] items-center gap-1.5 mx-1">
                                            <span className="ts-15 font-bold text-[var(--c-text-title)]">未分組</span>
                                            <span className="menu-desc ts-12 flex-1">{ungroupedBooks.length} 本</span>
                                            {selectMode ? selectGroupButton(ungroupedBooks) : null}
                                        </div>
                                        {renderBookGrid(ungroupedBooks)}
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
                            <button type="button" className="mem-select-btn is-danger" disabled={selectedIds.size === 0 || batchBusy} onClick={() => setConfirmBatchDelete(true)}>
                                <Trash2 size={15} strokeWidth={1.8} /> 刪除
                            </button>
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
                                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-[22px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95"
                                >
                                    <Download size={15} strokeWidth={1.8} />
                                    <span>匯出世界書</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleExportSillyTavern(activeBook)}
                                    className="ui-btn ui-btn-outline min-h-[44px] !px-3 !py-2"
                                >
                                    <Download size={15} strokeWidth={1.8} />
                                    <span>酒館格式</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTarget({ type: 'book', id: activeBook.id })}
                                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-[22px] border border-black/10 bg-white px-4 text-xs font-bold text-[var(--c-danger)] shadow-sm transition-all hover:bg-gray-50 hover:shadow-md active:scale-95"
                                >
                                    <Trash2 size={15} strokeWidth={1.8} />
                                    <span>刪除世界書</span>
                                </button>
                            </div>

                            <h2 className="mx-2 mb-0 mt-2 ts-20 font-bold leading-none text-[var(--c-text-title)]">世界書資訊</h2>
                            <div className="ui-entry-card" style={{ cursor: "default" }}>
                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 font-semibold ml-1">世界書名稱</label>
                                    <input
                                        type="text"
                                        value={activeBook.name}
                                        onChange={(e) => updateBook(activeBook.id, { name: e.target.value })}
                                        placeholder="世界書名稱..."
                                        className="ui-input font-medium"
                                    />
                                </div>

                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 font-semibold ml-1">簡介描述</label>
                                    <textarea
                                        value={activeBook.description || ""}
                                        onChange={(e) => updateBook(activeBook.id, { description: e.target.value })}
                                        placeholder="簡介描述..."
                                        rows={2}
                                        className="ui-textarea resize-none"
                                    />
                                </div>

                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 font-semibold ml-1" htmlFor="wb-group-select">分組</label>
                                    <select
                                        id="wb-group-select"
                                        className="ui-select min-h-[44px]"
                                        value={groupOfBook(activeBook, groups)?.id ?? ""}
                                        onChange={(e) => {
                                            const value = e.target.value;
                                            if (value === "__new__") {
                                                setGroupSheet({ mode: "new", name: "", assignBookId: activeBook.id });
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
                                        <span className="menu-label ts-13 font-semibold">整本啟用</span>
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

                            {/* Entries Section */}
                            <div className="flex flex-col gap-4 mt-2">
                            <h2 className="mx-2 mb-0 mt-2 ts-20 font-bold leading-none text-[var(--c-text-title)]">Worldbook Entries ({activeBook.entries?.length || 0})</h2>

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
                                                            <span className="menu-label font-semibold break-all ts-15">
                                                                {entry.comment || "(未設定名稱)"}
                                                            </span>
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className="ui-tag" data-variant="muted">
                                                                    {entry.key || "(無觸發詞)"}
                                                                </span>
                                                                {entry.constant && <span className="ui-status-tag" data-variant="warning">常駐啟用</span>}
                                                                {entry.use_regex && !entry.constant && <span className="ui-status-tag" data-variant="action">正則觸發</span>}
                                                                {!entry.constant && !entry.use_regex && <span className="ui-status-tag" data-variant="success">關鍵詞觸發</span>}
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
                                                            <div className="flex justify-between items-end">
                                                                <label className="menu-desc">觸發關鍵字 (Key)</label>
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
                                                        <div className="worldbook-entry-advanced grid grid-cols-2 gap-3">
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
                                                                    <label className="menu-desc">只看最近幾則訊息</label>
                                                                    <input
                                                                        type="number"
                                                                        min="1"
                                                                        max="100"
                                                                        value={entry.scanDepth ?? ""}
                                                                        onChange={(e) => { const n = parseInt(e.target.value); updateEntry(entry.uid, { scanDepth: n > 0 ? Math.min(100, n) : undefined }); }}
                                                                        placeholder="預設 6"
                                                                        className="ui-input ts-13"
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
                                                                        <input type="checkbox" checked={!!entry.excludeRecursion} onChange={(e) => updateEntry(entry.uid, { excludeRecursion: e.target.checked || undefined })} />
                                                                        不被其他條目觸發
                                                                    </label>
                                                                </div>
                                                            </div>
                                                        )}

                                                        {/* 用在哪些場合：場合不符的條目不掃描、不注入 */}
                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">用在哪些場合</label>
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
                                                                                const next = on ? current.filter(id => id !== scene.id) : [...current, scene.id];
                                                                                if (next.length === 0) return;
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
                                                        </div>

                                                        <div className="grid grid-cols-2 gap-3">
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">注入位置 (Position)</label>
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
                                                                <label className="menu-desc">注入深度 (Depth)</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.depth ?? 0}
                                                                    onChange={(e) => updateEntry(entry.uid, { depth: parseInt(e.target.value) || 0 })}
                                                                    min="0"
                                                                    disabled={entry.position !== 4}
                                                                    className="ui-input ts-13"
                                                                    style={{ opacity: entry.position !== 4 ? 0.5 : 1 }}
                                                                />
                                                            </div>

                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">權重優先順序 (Order)</label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.insertion_order ?? 50}
                                                                    onChange={(e) => updateEntry(entry.uid, { insertion_order: parseInt(e.target.value) || 0 })}
                                                                    className="ui-input ts-13"
                                                                />
                                                            </div>
                                                            <div className="flex flex-col gap-1">
                                                                <label className="menu-desc">訊息角色 (Role)</label>
                                                                <select
                                                                    value={entry.role ?? 0}
                                                                    onChange={(e) => updateEntry(entry.uid, { role: parseInt(e.target.value) || 0 })}
                                                                    className="ui-select ts-13"
                                                                >
                                                                    <option value={0}>System</option>
                                                                    <option value={1}>User</option>
                                                                    <option value={2}>Assistant</option>
                                                                </select>
                                                            </div>
                                                            <div className="col-span-full flex items-center gap-3">
                                                                <span className="menu-desc !mt-0 shrink-0">觸發機率 (Probability)</span>
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={!!entry.useProbability} onChange={e => updateEntry(entry.uid, { useProbability: e.target.checked })} />
                                                                    啟用
                                                                </label>
                                                                <input
                                                                    type="number"
                                                                    value={entry.probability ?? 100}
                                                                    onChange={(e) => updateEntry(entry.uid, { probability: parseInt(e.target.value) || 0 })}
                                                                    min="0" max="100"
                                                                    disabled={!entry.useProbability}
                                                                    className="ui-input ts-13 ml-auto w-[88px]"
                                                                    style={{ opacity: !entry.useProbability ? 0.5 : 1 }}
                                                                />
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">備註 (Comment)</label>
                                                            <input
                                                                type="text"
                                                                value={entry.comment}
                                                                onChange={(e) => updateEntry(entry.uid, { comment: e.target.value })}
                                                                placeholder="描述設定的作用..."
                                                                className="ui-input ts-13"
                                                            />
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">設定內容 (Content)</label>
                                                            <div className="relative">
                                                                <textarea
                                                                    value={entry.content}
                                                                    onChange={(e) => updateEntry(entry.uid, { content: e.target.value })}
                                                                    placeholder="當觸發關鍵字時，會被作為背景資訊輸入給AI的內容..."
                                                                    rows={6}
                                                                    className="ui-textarea ts-13"
                                                                />
                                                                <button onClick={() => setExpandUid(entry.uid)} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                        </div>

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
                                className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-[22px] bg-black px-4 text-xs font-bold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-95 focus:outline-none"
                            >
                                <Plus size={15} strokeWidth={1.8} />
                                新增條目
                            </button>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* Delete Confirmation Dialog */}
            {confirmBatchDelete && (
                <ConfirmDialog
                    title={`刪除 ${selectedIds.size} 本世界書？`}
                    message={batchDeleteMessage()}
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
                    message={confirmDeleteTarget.type === 'book' ? "刪除世界書後無法恢復。是否繼續？" : "刪除條目後無法恢復。是否繼續？"}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        if (confirmDeleteTarget.type === 'book') {
                            removeBook(confirmDeleteTarget.id);
                        } else {
                            removeEntry(confirmDeleteTarget.id);
                        }
                        setConfirmDeleteTarget(null);
                    }}
                    onCancel={() => setConfirmDeleteTarget(null)}
                />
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
                            className="ui-btn ui-btn-primary w-full min-h-[44px]"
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
                    variant="danger"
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
                        placeholder="當觸發關鍵字時，會被作為背景資訊輸入給AI的內容..."
                        className="ts-13"
                        onClose={() => setExpandUid(null)}
                    />
                );
            })()}
        </div>
    );
}
