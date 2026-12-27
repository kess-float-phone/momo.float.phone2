"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Brain, Filter, MoreHorizontal, Sparkles } from "lucide-react";
import { MemoryBankPage, type MemoryTab } from "./memory/memory-bank-page";
import { VnAssetPage } from "./vn/vn-asset-page";
import { loadCharacters } from "@/lib/character-storage";
import { loadMemoryEntries } from "@/lib/memory-storage";
import { PageShell } from "./ui/page-shell";
import { FeaturedCard, type FeaturedCardItem } from "./ui/card-grid";


export type ResourceSubPage = "main" | "memory" | "vn_assets";
type MemoryView = "list" | "detail" | "settings";

const RESOURCE_MENU: Omit<FeaturedCardItem, "onClick">[] = [
    {
        id: "memory",
        icon: Brain,
        label: "記憶庫",
        desc: "角色記憶檔案",
        iconColor: "var(--c-icon-active)",
    },
    {
        id: "vn_assets",
        icon: Sparkles,
        label: "漫卷資源",
        desc: "場景與角色立繪",
        iconColor: "var(--c-icon-active)",
    },
];

type RecentEntry = { id: string; characterId: string; name: string; content: string; date: string; tab: MemoryTab };

function RecentMemories({ onOpen }: { onOpen: (id: string, tab: MemoryTab) => void }) {
    const [items, setItems] = useState<RecentEntry[] | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let closed = false;
        async function readRecent() {
            // 只讀本機已存的記憶。逐位讀取，避免同時載入所有角色的向量。
            const recent: RecentEntry[] = [];
            for (const character of loadCharacters()) {
                if (closed) return;
                const entries = await loadMemoryEntries(character.id, { strict: true });
                for (const entry of entries.filter(e => e.type !== "cognition" && e.content.trim()).slice(-5)) {
                    recent.push({ id: entry.id, characterId: character.id, name: character.name, content: entry.content, date: entry.createdAt, tab: entry.type === "core" ? "core" : "long" });
                }
                recent.sort((a, b) => b.date.localeCompare(a.date));
                recent.length = Math.min(5, recent.length);
            }
            if (!closed) setItems(recent);
        }
        void readRecent().catch(() => { if (!closed) setFailed(true); });
        return () => { closed = true; };
    }, []);

    return (
        <section className="resource-recent">
            <h3 className="settings-menu-section-title">最近的記憶</h3>
            <div className="resource-glass">
                {failed ? <p>暫時讀不到記憶，請稍後再試。</p>
                    : !items ? <p role="status">正在讀取記憶…</p>
                    : !items.length ? <p>還沒有記憶。整理過的長期與核心記憶會出現在這裡。</p>
                    : items.map(item => (
                        <button key={item.id} type="button" onClick={() => onOpen(item.characterId, item.tab)}>
                            <strong>{item.name}</strong>
                            <time dateTime={item.date}>{new Date(item.date).toLocaleDateString("zh-TW")}</time>
                            <span>{item.content}</span>
                        </button>
                    ))}
            </div>
        </section>
    );
}

export function PhoneResourcesApp({ onClose, onNotice, initialPage, onBackFromVnAssets }: { onClose: () => void; onNotice?: (msg: string) => void; initialPage?: ResourceSubPage; onBackFromVnAssets?: () => void }) {
    const [currentPage, setCurrentPage] = useState<ResourceSubPage>(initialPage ?? "main");
    const [memoryView, setMemoryView] = useState<MemoryView>("list");
    const [prevMemoryView, setPrevMemoryView] = useState<MemoryView>("list");
    const [memoryCharId, setMemoryCharId] = useState<string>("");
    const [memoryCharName, setMemoryCharName] = useState<string>("");
    /** 從首頁「最近的記憶」直接進某位角色：返回要回首頁，不是沒去過的記憶庫清單 */
    const [memoryFromMain, setMemoryFromMain] = useState(false);
    const [memoryOpenTab, setMemoryOpenTab] = useState<MemoryTab>("short");
    const [memoryFilterOpen, setMemoryFilterOpen] = useState(false);
    const [memoryFilterState, setMemoryFilterState] = useState({ visible: false, activeCount: 0 });

    const handleMemoryFilterOpenChange = useCallback((open: boolean) => {
        setMemoryFilterOpen(open);
    }, []);

    const handleMemoryFilterStateChange = useCallback((state: { visible: boolean; activeCount: number }) => {
        setMemoryFilterState(state);
    }, []);

    useEffect(() => {
        if (initialPage) setCurrentPage(initialPage);
    }, [initialPage]);

    const memoryBackRef = useRef<(() => void) | null>(null);
    const handleBack = () => {
        if (currentPage === "memory" && memoryView === "detail" && memoryBackRef.current) { memoryBackRef.current(); return; }
        setMemoryFilterOpen(false);
        if (currentPage === "memory") {
            if (memoryView === "settings") {
                setMemoryView(prevMemoryView);
            } else if (memoryView === "detail" && !memoryFromMain) {
                setMemoryView("list");
            } else {
                setCurrentPage("main");
                setMemoryFromMain(false);
                setMemoryOpenTab("short");
                setMemoryView("list");
                setMemoryCharId("");
                setMemoryCharName("");
            }
        } else if (currentPage === "vn_assets") {
            if (onBackFromVnAssets) onBackFromVnAssets();
            else setCurrentPage("main");
        } else if (currentPage !== "main") {
            setCurrentPage("main");
        } else {
            onClose();
        }
    };

    const handleSelectChar = (charId: string) => {
        const chars = loadCharacters();
        const char = chars.find(c => c.id === charId);
        setMemoryCharId(charId);
        setMemoryCharName(char?.name ?? "");
        setMemoryView("detail");
    };

    const title = currentPage === "main" ? "資源庫"
        : currentPage === "memory"
            ? (memoryView === "settings" ? "記憶設定"
                : memoryView === "detail" ? (memoryCharName || "記憶詳情")
                    : "記憶庫")
            : currentPage === "vn_assets" ? "漫卷資源"
                : "資源庫";

    const showSettingsIcon = currentPage === "memory" && memoryView !== "settings";
    const showMemoryFilterIcon = currentPage === "memory" && memoryView === "detail" && memoryFilterState.visible;

    return (
        <PageShell
            title={title}
            onBack={handleBack}
            className={currentPage === "memory" && memoryView === "detail" ? "mem-detail" : currentPage === "vn_assets" ? "vna-host" : undefined}
            rightAction={showSettingsIcon ? (
                <div className="memory-header-actions">
                    {showMemoryFilterIcon ? (
                        <button
                            onClick={() => setMemoryFilterOpen(true)}
                            className="page-back-btn memory-header-filter-btn"
                            type="button"
                            aria-label="篩選記憶來源"
                            title="篩選記憶來源"
                        >
                            <Filter size={20} strokeWidth={1.6} />
                            {memoryFilterState.activeCount > 0 ? (
                                <span className="memory-header-filter-badge">{memoryFilterState.activeCount}</span>
                            ) : null}
                        </button>
                    ) : null}
                    <button
                        onClick={() => { setMemoryFilterOpen(false); setPrevMemoryView(memoryView); setMemoryView("settings"); }}
                        className="page-back-btn"
                        type="button"
                        aria-label="更多"
                    >
                        <MoreHorizontal size={22} strokeWidth={1.5} />
                    </button>
                </div>
            ) : undefined}
        >
            <div
                className="flex-1 relative"
                style={{
                    overflowY: currentPage === "memory" && memoryView === "detail" ? "hidden" : "auto"
                }}
            >
                {currentPage === "main" && (
                    <div className="page-menu resources-main-menu">
                        <div>
                            <h3 className="settings-menu-section-title">資源</h3>
                            <div className="resource-glass">
                                {RESOURCE_MENU.map((item) => (
                                    <FeaturedCard
                                        key={item.id}
                                        item={{
                                            ...item,
                                            onClick: () => setCurrentPage(item.id === "vn_assets" ? "vn_assets" : "memory"),
                                        }}
                                    />
                                ))}
                            </div>
                        </div>
                        <RecentMemories onOpen={(id, tab) => { handleSelectChar(id); setMemoryOpenTab(tab); setMemoryFromMain(true); setCurrentPage("memory"); }} />
                    </div>
                )}

                {currentPage === "vn_assets" && (
                    <VnAssetPage onNotice={onNotice} />
                )}

                {currentPage === "memory" && (
                    <MemoryBankPage
                        backRef={memoryBackRef}
                        view={memoryView}
                        selectedCharId={memoryCharId}
                        openTab={memoryOpenTab}
                        onSelectChar={handleSelectChar}
                        onNotice={onNotice}
                        filterOpen={memoryFilterOpen}
                        onFilterOpenChange={handleMemoryFilterOpenChange}
                        onFilterStateChange={handleMemoryFilterStateChange}
                    />
                )}
            </div>
        </PageShell>
    );
}
