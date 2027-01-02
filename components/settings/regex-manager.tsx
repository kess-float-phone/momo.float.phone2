"use client";

import { HeaderAction } from "@/components/ui/header-action";
import { useState, useEffect, useRef, useContext, useCallback, useMemo } from "react";
import { Plus, Trash2, Download, Database, Play, Upload, ChevronLeft, AlertCircle, Maximize2, X, Replace, Copy, Check, ListOrdered } from "lucide-react";
import { Alert } from "@/components/ui/feedback";
import {
    loadRegexes,
    saveRegexes,
    createRegexGroup,
    parseRegexFromJson,
    UNSUPPORTED_IMPORT_FORMAT,
} from "@/lib/settings-storage";
import type { RegexConfig, RegexRule } from "@/lib/settings-types";
import { testRegexRule } from "@/lib/llm-prompt-assembler";
import { MacroEngine } from "@/lib/macro-engine";
import { areTagsEqual, getTagProfileId, getTagsLabel, type TagProfile } from "@/lib/content-tag-utils";
import { buildCustomAppTagGroups, flattenTagGroups } from "@/lib/custom-app-tag-profiles";
import { CUSTOM_APPS_UPDATED_EVENT, loadInstalledCustomApps } from "@/lib/custom-app-storage";
import type { InstalledCustomApp } from "@/lib/custom-app-types";
import { SettingsContext } from "../phone-settings-app";
import { LineListTextarea } from "./line-list-textarea";
import { BindingUsageLine } from "./binding-usage-line";
import { scrollToSwipeItem, useListScroll } from "./use-list-scroll";
import { parseTrimStrings } from "@/lib/line-list";
import { regexPlaces } from "@/lib/binding-usage";
import { BottomSheet, ConfirmDialog, TextExpandModal } from "@/components/ui/modal";
import { SortSheet, applySortOrder } from "@/components/ui/sort-sheet";
import { SwipeActionRow, useSwipeActions } from "@/components/ui/swipe-actions";
import { notifyMascotPageContext } from "@/lib/mascot-events";

/** 回傳有沒有真的複製到 */
async function copyTextToClipboard(text: string): Promise<boolean> {
    const fallbackCopy = () => {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        let copied = false;
        try { copied = document.execCommand("copy"); } catch { /* 下面回 false */ }
        document.body.removeChild(ta);
        return copied;
    };
    if (navigator.clipboard?.writeText) {
        return navigator.clipboard.writeText(text).then(() => true, fallbackCopy);
    }
    return fallbackCopy();
}

/** 複製「起效後的程式碼」（正則替換結果）的小按鈕：點選後短暫顯示「已複製」。 */
function CopyCodeButton({ text, className }: { text: string; className?: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <button
            type="button"
            className={className}
            disabled={!text}
            title={text ? "複製起效後的程式碼" : "無內容可複製"}
            onClick={(e) => {
                e.stopPropagation();
                void copyTextToClipboard(text).then(ok => {
                    if (!ok) { window.dispatchEvent(new CustomEvent("global-notice", { detail: "沒有複製成功，長按文字自己選取複製" })); return; }
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1200);
                });
            }}
            style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                border: "1px solid var(--c-panel-border)",
                background: "var(--c-card)",
                borderRadius: 8,
                padding: "2px 8px",
                cursor: text ? "pointer" : "not-allowed",
                color: "var(--c-icon)",
                opacity: text ? 1 : 0.4,
                flexShrink: 0,
            }}
        >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span className="ts-11">{copied ? "已複製" : "複製"}</span>
        </button>
    );
}

/** 從 ```html 圍欄裡提取真正的 HTML 文件（渲染預覽用）。 */
function extractHtmlForPreview(text: string): string {
    const m = text.match(/```html\s*\n([\s\S]*?)```/);
    return m ? m[1].trim() : text.trim();
}

/**
 * 渲染預覽 iframe：與聊天裡真正的 HTML 卡片同機制（iframe + 指令碼可執行 + 高度自適應）。
 * 之前的預覽用 dangerouslySetInnerHTML 直接把 HTML 塞進當前文件：
 * <style> 會生效、<script> 永不執行，導致帶指令碼的卡片只顯示空殼、文字全丟。
 */
function HtmlPreviewFrame({ html }: { html: string }) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState(360);
    const srcDoc = useMemo(() => {
        const action = `document.addEventListener("click",function(e){var t=e.target.closest("[data-action]");if(t){e.preventDefault();window.parent.postMessage({type:"_chat_action",text:t.getAttribute("data-action")},"*")}},true);`;
        const resize = `
            var n=0;
            var send=function(){
                if(n>=12)return;
                n++;
                var b=document.body;
                if(!b)return;
                var h=Math.max(Math.ceil(b.getBoundingClientRect().height),b.scrollHeight||0,80);
                window.parent.postMessage({type:"_chat_inline_html_resize",h:h},"*");
            };
            window.addEventListener("load",send);
            if(window.ResizeObserver&&document.body){new ResizeObserver(function(){n=0;send();}).observe(document.body);}
            document.addEventListener("toggle",function(){n=0;setTimeout(send,50);},true);
            setTimeout(send,300);
            setTimeout(send,1200);
            setTimeout(send,2500);`;
        const inject = `<script>(function(){${action}${resize}})();<\/script>`;
        let h = html;
        if (h.includes("</body>")) h = h.replace("</body>", inject + "</body>");
        else h = h + inject;
        return h;
    }, [html]);

    useEffect(() => {
        setHeight(360);
    }, [srcDoc]);

    useEffect(() => {
        const handler = (e: MessageEvent) => {
            if (!e.data || typeof e.data !== "object") return;
            if (iframeRef.current && e.source !== iframeRef.current.contentWindow) return;
            if (e.data.type === "_chat_inline_html_resize" && typeof e.data.h === "number") {
                setHeight(Math.max(80, Math.ceil(e.data.h)));
            }
        };
        window.addEventListener("message", handler);
        return () => window.removeEventListener("message", handler);
    }, []);

    return (
        <iframe
            ref={iframeRef}
            srcDoc={srcDoc}
            title="正則渲染預覽"
            // 與聊天卡片同規格的沙箱：指令碼可跑但跨源隔離——正則組可從別人處匯入，
            // 預覽內容不可信，不加 sandbox 會讓指令碼摸到主應用的 localStorage/IndexedDB
            sandbox="allow-scripts"
            style={{ width: "100%", height, border: "none", borderRadius: 12, background: "transparent" }}
        />
    );
}

function getRuleTags(rule: Pick<RegexRule, "tags">): string[] {
    return rule.tags && rule.tags.length > 0 ? [...rule.tags] : [];
}

const BASE_REGEX_SCOPE_TAG_PROFILES = [
    { id: "chat", label: "聊天", tags: ["chat", "text"] },
    { id: "group_chat", label: "群聊", tags: ["group_chat", "text"] },
    { id: "story", label: "劇情", tags: ["story"] },
    { id: "offline", label: "線下", tags: ["offline"] },
];

const DEFAULT_REGEX_TAGS = BASE_REGEX_SCOPE_TAG_PROFILES[0].tags;

function migrateLegacyRuleTags(tags: string[]): string[] {
    if (areTagsEqual(tags, ["chat"])) return ["chat", "text"];
    if (areTagsEqual(tags, ["group_chat"])) return ["group_chat", "text"];
    return tags;
}

function normalizeRuleScope(rule: RegexRule): RegexRule {
    const tags = migrateLegacyRuleTags(getRuleTags(rule));
    if (tags.length === 0) return rule.tags === undefined ? rule : { ...rule, tags: undefined };
    return areTagsEqual(tags, getRuleTags(rule)) ? rule : { ...rule, tags };
}

function normalizeGroupScope(group: RegexConfig): RegexConfig {
    return {
        ...group,
        rules: (group.rules || []).map(normalizeRuleScope),
    };
}

function getRuleTagProfileId(rule: Pick<RegexRule, "tags">, profiles: TagProfile[]): string {
    return getTagProfileId(getRuleTags(rule), profiles);
}

function getRuleTagsLabel(rule: Pick<RegexRule, "tags">, profiles: TagProfile[]): string {
    return getTagsLabel(getRuleTags(rule), profiles);
}

function getRuleRawTagsLabel(rule: Pick<RegexRule, "tags">): string {
    const tags = getRuleTags(rule);
    return tags.length > 0 ? tags.join(" · ") : "通用";
}

function setRuleTags(tags: string[]): Partial<RegexRule> {
    return {
        tags: tags.length > 0 ? tags : undefined,
    };
}

export function RegexManager({ isActive = true }: { isActive?: boolean } = {}) {
    const [groups, setGroups] = useState<RegexConfig[]>([]);
    const [activeGroupId, setActiveGroupId] = useState<string>("");
    const activeGroupIdRef = useRef("");
    activeGroupIdRef.current = activeGroupId;
    /** 改之前先拿最新存著的，不用開頁那時的 */
    const latestGroups = () => loadRegexes().map(normalizeGroupScope);
    const [viewMode, setViewMode] = useState<"list" | "detail">("list");
    const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
    const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<{ type: 'group' | 'rule', id: string, groupId?: string } | null>(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [testingRuleId, setTestingRuleId] = useState<string | null>(null);
    const [testInput, setTestInput] = useState("在這裡輸入測試文字...");
    const [expandTarget, setExpandTarget] = useState<{ ruleId: string; field: "findRegex" | "replaceString" } | null>(null);
    const [previewHtml, setPreviewHtml] = useState<string | null>(null);
    const [groupTestOpen, setGroupTestOpen] = useState(false);
    const [groupTestInput, setGroupTestInput] = useState("");
    const [groupTestExpandStep, setGroupTestExpandStep] = useState<number | null>(null);
    // 換一組看：上一組貼的測試文字不帶過來
    useEffect(() => { setGroupTestInput(""); setGroupTestExpandStep(null); }, [activeGroupId]);
    const [importError, setImportError] = useState<string | null>(null);
    const [customApps, setCustomApps] = useState<InstalledCustomApp[]>([]);

    const fileInputRef = useRef<HTMLInputElement>(null);

    const { setSubpageTitle, setOverrideBack, setSubpageRightAction } = useContext(SettingsContext);

    // Initial load
    useEffect(() => {
        const loaded = loadRegexes().map(normalizeGroupScope);
        if (loaded.length > 0) {
            setGroups(loaded);
            setActiveGroupId(loaded[0]?.id || "");
            saveRegexes(loaded);
        }
        setCustomApps(loadInstalledCustomApps());
        setIsLoaded(true);
    }, []);

    useEffect(() => {
        const refreshCustomApps = () => setCustomApps(loadInstalledCustomApps());
        const refreshRegexes = () => {
            const loaded = loadRegexes().map(normalizeGroupScope);
            setGroups(loaded);
            // 正在看的那組在別處被刪了：回清單，不跳到別組、也不停在空白頁
            if (activeGroupIdRef.current && !loaded.some(group => group.id === activeGroupIdRef.current)) setViewMode("list");
            setActiveGroupId(current => current && loaded.some(group => group.id === current) ? current : loaded[0]?.id || "");
        };
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
        window.addEventListener("settings-regexes-updated", refreshRegexes);
        return () => {
            window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
            window.removeEventListener("settings-regexes-updated", refreshRegexes);
        };
    }, []);

    const regexScopeTagProfiles = useMemo(() => [
        ...BASE_REGEX_SCOPE_TAG_PROFILES,
        ...flattenTagGroups(buildCustomAppTagGroups(customApps, { regexes: groups })),
    ], [customApps, groups]);

    // Push mascot context only when this tab is active
    useEffect(() => {
        if (!isLoaded || !isActive) return;
        const activeGroup = groups.find(g => g.id === activeGroupId);
        const rulesSummary = activeGroup
            ? (activeGroup.rules || []).map(r => `${r.disabled ? "❌" : "✅"} ${r.scriptName}`).join(", ")
            : "";
        notifyMascotPageContext({
            page: "regex",
            mode: "editing",
            label: activeGroup ? `正則編輯 · ${activeGroup.name}` : "正則編輯",
            fields: activeGroup ? {
                groupId: activeGroup.id,
                groupName: activeGroup.name,
                ruleCount: String(activeGroup.rules?.length || 0),
                rules: rulesSummary,
            } : {},
        });
        return () => {
            notifyMascotPageContext({ page: "desktop", mode: "idle", label: "桌面", fields: {} });
        };
    }, [isLoaded, isActive, activeGroupId, groups]);

    const [sorting, setSorting] = useState(false);
    const persist = useCallback((newGroups: RegexConfig[]) => {
        setGroups(newGroups);
        saveRegexes(newGroups);
    }, []);

    const rxContainerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (viewMode === "detail" && activeGroupId) {
            setOverrideBack(() => () => setViewMode("list"));
            const target = groups.find(g => g.id === activeGroupId);
            setSubpageTitle(target?.name || "正則組詳情");
        } else {
            setOverrideBack(null);
            setSubpageTitle(null);
        }
    }, [viewMode, activeGroupId, groups, setOverrideBack, setSubpageTitle]);

    useListScroll(rxContainerRef, viewMode === "list", activeGroupId, isLoaded);

    // --- Group Level Operations ---
    const addGroup = useCallback(() => {
        const newGroup = createRegexGroup("新正則組");
        persist([newGroup, ...latestGroups()]);
        setActiveGroupId(newGroup.id);
        setViewMode("detail");
    }, [groups, persist]);

    useEffect(() => {
        if (viewMode !== "list") {
            setSubpageRightAction("regex", null);
            return;
        }
        setSubpageRightAction("regex",
            <HeaderAction label="新增或匯入" items={[
                { label: "新增正則", icon: Plus, onSelect: addGroup },
                { label: "匯入正則", icon: Upload, onSelect: () => fileInputRef.current?.click() },
                ...(groups.length > 1 ? [{ label: "調整順序", icon: ListOrdered, onSelect: () => setSorting(true) }] : []),
            ]} />
        );
        return () => setSubpageRightAction("regex", null);
    }, [addGroup, groups.length, setSubpageRightAction, viewMode]);

    const updateGroup = (id: string, updates: Partial<RegexConfig>) => {
        persist(latestGroups().map(g => g.id === id ? { ...g, ...updates, updatedAt: Date.now() } : g));
    };

    const removeGroup = (id: string) => {
        const remaining = latestGroups().filter(g => g.id !== id);
        persist(remaining);
        setViewMode("list");
        if (remaining.length > 0) {
            setActiveGroupId(remaining[0].id);
        } else {
            setActiveGroupId("");
        }
    };

    const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onerror = () => setImportError("檔案讀不出來，再選一次。");
        reader.onload = (event) => {
            try {
                const text = event.target?.result as string;
                const fallbackName = file.name.replace(/\.json$/i, "") || "匯入的正則組";
                const parsed = parseRegexFromJson(text, fallbackName);
                if (parsed) {
                    const scoped = normalizeGroupScope(parsed);
                    persist([scoped, ...latestGroups()]);
                    setActiveGroupId(scoped.id);
                } else {
                    setImportError("無法解析正則檔案，格式不正確。");
                }
            } catch (e) {
                if (e instanceof Error && e.message === UNSUPPORTED_IMPORT_FORMAT) {
                    setImportError("不支援該正則格式");
                } else {
                    setImportError("無法解析正則檔案，格式不正確。");
                }
            }
        };
        reader.readAsText(file);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const handleExport = async (group: RegexConfig) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const exportData = { name: group.name, description: group.description, rules: group.rules };
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${group.name || "regex_group"}.json`);
    };

    // --- Rule Level Operations ---
    const activeGroup = groups.find(g => g.id === activeGroupId);

    const visibleRules = activeGroup?.rules || [];

    // ── 規則左滑操作（微信式：左滑露出「新增/刪除」） ──
    const swipe = useSwipeActions();

    const makeNewRule = (): RegexRule => ({
        id: `regex-rule-${Date.now()}`,
        scriptName: "新正則規則",
        findRegex: "",
        replaceString: "",
        disabled: false,
        placement: [1],
        tags: [...DEFAULT_REGEX_TAGS],
    });

    const addRule = () => {
        if (!activeGroup) return;
        const newRule = makeNewRule();
        updateGroup(activeGroup.id, { rules: [newRule, ...(activeGroup.rules || [])] });
        setEditingRuleId(newRule.id);
        // 新規則加在最上面：捲過去，免得以為沒反應
        window.setTimeout(() => scrollToSwipeItem(rxContainerRef.current, newRule.id), 80);
    };

    const insertRuleAfter = (afterId: string) => {
        if (!activeGroup) return;
        const newRule = makeNewRule();
        const rules = [...(activeGroup.rules || [])];
        const idx = rules.findIndex(r => r.id === afterId);
        if (idx >= 0) rules.splice(idx + 1, 0, newRule);
        else rules.push(newRule);
        updateGroup(activeGroup.id, { rules });
        swipe.close();
        setEditingRuleId(newRule.id);
        window.setTimeout(() => {
            rxContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(newRule.id)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    // ── 規則級匯入/匯出（左滑「替換/匯出」+ 底部「新增條目」選單） ──
    const [addRuleMenuOpen, setAddRuleMenuOpen] = useState(false);
    const ruleFileInputRef = useRef<HTMLInputElement>(null);
    const ruleImportModeRef = useRef<{ mode: "append" } | { mode: "replace"; id: string } | null>(null);

    const sanitizeRuleImport = (raw: unknown, fallbackId: string): RegexRule | null => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const obj = raw as Record<string, unknown>;
        if (typeof obj.findRegex !== "string" && typeof obj.scriptName !== "string") return null;
        // 檔案寫明「一個位置都不勾」就照它；沒寫才用使用者輸入。只作用在歷史訊息的固定是使用者輸入
        const placement = obj.historyOnly === true || !Array.isArray(obj.placement)
            ? [1]
            : obj.placement.filter((v): v is number => typeof v === "number");
        const rule: RegexRule = {
            id: fallbackId,
            scriptName: typeof obj.scriptName === "string" ? obj.scriptName : "匯入的規則",
            findRegex: typeof obj.findRegex === "string" ? obj.findRegex : "",
            replaceString: typeof obj.replaceString === "string" ? obj.replaceString : "",
            disabled: !!obj.disabled,
            placement,
        };
        if (Array.isArray(obj.tags)) rule.tags = obj.tags.filter((t): t is string => typeof t === "string");
        if (Array.isArray(obj.trimStrings)) rule.trimStrings = obj.trimStrings.filter((t): t is string => typeof t === "string");
        if (typeof obj.markdownOnly === "boolean") rule.markdownOnly = obj.markdownOnly;
        if (typeof obj.promptOnly === "boolean") rule.promptOnly = obj.promptOnly;
        if (typeof obj.runOnEdit === "boolean") rule.runOnEdit = obj.runOnEdit;
        if (typeof obj.historyOnly === "boolean") rule.historyOnly = obj.historyOnly;
        if (typeof obj.substituteRegex === "number") rule.substituteRegex = obj.substituteRegex;
        if (typeof obj.minDepth === "number") rule.minDepth = obj.minDepth;
        if (typeof obj.maxDepth === "number") rule.maxDepth = obj.maxDepth;
        return normalizeRuleScope(rule);
    };

    const appendImportedRules = (group: RegexConfig, raws: unknown[]) => {
        const base = Date.now();
        const appended = raws
            .map((raw, i) => sanitizeRuleImport(raw, `regex-rule-${base + i}`))
            .filter((rule): rule is RegexRule => !!rule);
        if (appended.length === 0) {
            setImportError("JSON 裡沒有可識別的規則內容。");
            return;
        }
        updateGroup(group.id, { rules: [...(group.rules || []), ...appended] });
        if (appended.length === 1) setEditingRuleId(appended[0].id);
        window.setTimeout(() => {
            rxContainerRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(appended[0].id)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    const replaceImportedRule = (group: RegexConfig, targetId: string, raw: unknown) => {
        const sanitized = sanitizeRuleImport(raw, targetId);
        if (!sanitized) {
            setImportError("JSON 裡沒有可識別的規則內容。");
            return;
        }
        // 保留原 id，只替換內容
        const finalRule = { ...sanitized, id: targetId };
        updateGroup(group.id, { rules: (group.rules || []).map(r => r.id === targetId ? finalRule : r) });
    };

    const exportRule = async (rule: RegexRule) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(rule, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${rule.scriptName || "regex-rule"}.json`);
    };

    const handleRuleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        const mode = ruleImportModeRef.current;
        ruleImportModeRef.current = null;
        if (ruleFileInputRef.current) ruleFileInputRef.current.value = "";
        if (!file || !mode) return;
        const targetId = activeGroupId;
        const reader = new FileReader();
        reader.onerror = () => setImportError("檔案讀不出來，再選一次。");
        reader.onload = (event) => {
            const group = latestGroups().find(g => g.id === targetId);
            if (!group) { setImportError("這一組已經刪掉了，沒有匯入。"); return; }
            try {
                const parsed = JSON.parse(event.target?.result as string);
                const items = Array.isArray(parsed) ? parsed : [parsed];
                if (mode.mode === "replace" && items.length > 1) setImportError(`這個檔案有 ${items.length} 條，替換只能用一條。`);
                else if (mode.mode === "replace") replaceImportedRule(group, mode.id, items[0]);
                else appendImportedRules(group, items);
            } catch {
                setImportError("無法解析規則檔案，格式不正確。");
            }
        };
        reader.readAsText(file);
    };

    const updateRule = (id: string, updates: Partial<RegexRule>) => {
        if (!activeGroup) return;
        const newRules = activeGroup.rules.map(r => r.id === id ? { ...r, ...updates } : r);
        updateGroup(activeGroup.id, { rules: newRules });
    };

    const removeRule = (id: string, groupId = activeGroupId) => {
        // 照按下刪除時的那一組：確認前換了組，不能刪到別組同編號的
        const group = latestGroups().find(g => g.id === groupId);
        if (!group) return;
        updateGroup(group.id, { rules: group.rules.filter(r => r.id !== id) });
        if (editingRuleId === id) setEditingRuleId(null);
        if (testingRuleId === id) setTestingRuleId(null);
    };

    // Run a single regex rule against test input (delegates to the production engine)
    function runTestRegex(rule: RegexRule, input: string): { output: string; matchCount: number; error?: string } {
        return testRegexRule(rule, input);
    }

    // 內頁「用在哪裡」：只在換組、切回來、套用規則有改時重算
    const [bindingRevision, setBindingRevision] = useState(0);
    useEffect(() => {
        const onBindings = () => setBindingRevision(n => n + 1);
        window.addEventListener("settings-bindings-updated", onBindings);
        return () => window.removeEventListener("settings-bindings-updated", onBindings);
    }, []);
    const usagePlaces = useMemo(
        () => (viewMode === "detail" && isActive && activeGroupId ? regexPlaces(activeGroupId) : []),
        [viewMode, isActive, activeGroupId, bindingRevision],
    );

    if (!isLoaded) return null;

    return (
        <div ref={rxContainerRef} className="flex flex-col gap-5 h-full">
            <input type="file" accept=".json" className="hidden" ref={fileInputRef} onChange={handleImport} />
            <input type="file" accept=".json" className="hidden" ref={ruleFileInputRef} onChange={handleRuleImportFile} />
            {viewMode === "list" ? (
                <>
                    {groups.length === 0 ? (
                        <div className="ui-empty mt-2">
                            <div className="ui-icon-circle">
                                <Database size={24} />
                            </div>
                            <span className="menu-label">沒有正則組</span>
                            <span className="menu-desc max-w-[240px]">
                                正則用於在傳送給 AI 或收到 AI 回覆時進行進階的文字替換與格式處理。
                            </span>
                            <button onClick={addGroup} className="ui-btn ui-btn-primary mt-2">
                                <Plus size={16} /> 新增正則組
                            </button>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {groups.map(group => (
                                <div
                                    key={group.id}
                                    className="ui-config-card min-w-0 cursor-pointer"
                                    style={{ minHeight: "84px", padding: "16px", justifyContent: "space-between" }}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`編輯 ${group.name || "正則組"}`}
                                    onClick={() => { setActiveGroupId(group.id); setViewMode("detail"); }}
                                    onKeyDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        if (event.key === "Enter" || event.key === " ") {
                                            event.preventDefault();
                                            setActiveGroupId(group.id);
                                            setViewMode("detail");
                                        }
                                    }}
                                >
                                    <div className="min-w-0 flex flex-col gap-1.5">
                                        <div className="min-w-0 flex items-center gap-[6px]">
                                            <Database size={16} className="shrink-0" />
                                            <span className="truncate text-[length:calc(var(--type-body)*var(--app-text-scale,1))] leading-tight text-[var(--c-text-title)]">{group.name}</span>
                                        </div>
                                        <span className="menu-desc truncate">{group.description || `${group.rules?.length || 0} 個規則`}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="menu-desc ts-12">{group.description ? `規則 ${group.rules?.length || 0}` : ""}</span>
                                        <ChevronLeft size={16} className="opacity-40" style={{ transform: "rotate(180deg)" }} />
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            ) : (
                <>
                    {activeGroup && (
                        <div className="flex flex-col gap-4 pb-6">
                            <div className="flex justify-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleExport(activeGroup)}
                                    className="settings-pill is-primary"
                                >
                                    <Download size={15} strokeWidth={1.8} />
                                    <span>匯出正則</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTarget({ type: 'group', id: activeGroup.id })}
                                    className="settings-pill is-danger"
                                >
                                    <Trash2 size={15} strokeWidth={1.8} />
                                    <span>刪除正則</span>
                                </button>
                            </div>

                            <BindingUsageLine places={usagePlaces} />

                            <section className="settings-section">
                            <h2 className="settings-menu-section-title">規則資訊</h2>
                            <div className="ui-entry-card" style={{ cursor: "default" }}>
                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 ml-1">正則組名稱</label>
                                    <input
                                        type="text"
                                        value={activeGroup.name}
                                        onChange={(e) => updateGroup(activeGroup.id, { name: e.target.value })}
                                        placeholder="正則組名稱…"
                                        className="ui-input"
                                    />
                                </div>

                                <div className="flex flex-col gap-2">
                                    <label className="menu-label ts-13 ml-1">簡介描述</label>
                                    <textarea
                                        value={activeGroup.description || ""}
                                        onChange={(e) => updateGroup(activeGroup.id, { description: e.target.value })}
                                        placeholder="簡介描述…"
                                        rows={2}
                                        className="ui-textarea resize-none"
                                    />
                                </div>
                            </div>
                            </section>

                            <section className="settings-section">
                            <h2 className="settings-menu-section-title">規則（{activeGroup.rules?.length || 0}）</h2>

                            <button
                                className="ui-btn ui-btn-outline w-full"
                                onClick={() => setGroupTestOpen(!groupTestOpen)}
                            >
                                <Play size={14} fill="currentColor" /> {groupTestOpen ? "收起整組測試" : "整組測試"}
                            </button>

                            {groupTestOpen && activeGroup && (() => {
                                let groupOutput = groupTestInput;
                                const steps: { name: string; output: string; changed: boolean; skipped?: string }[] = [];
                                for (const rule of activeGroup.rules) {
                                    if (rule.disabled) { steps.push({ name: rule.scriptName, output: groupOutput, changed: false, skipped: "已停用" }); continue; }
                                    if (!rule.placement?.includes(2)) { steps.push({ name: rule.scriptName, output: groupOutput, changed: false, skipped: `位置=${JSON.stringify(rule.placement)}` }); continue; }
                                    if (rule.promptOnly) { steps.push({ name: rule.scriptName, output: groupOutput, changed: false, skipped: "僅提示詞" }); continue; }
                                    const before = groupOutput;
                                    const { output, error } = testRegexRule(rule, groupOutput);
                                    if (error) { steps.push({ name: rule.scriptName, output: groupOutput, changed: false, skipped: error }); continue; }
                                    groupOutput = output;
                                    steps.push({ name: rule.scriptName, output: groupOutput, changed: groupOutput !== before });
                                }
                                return (
                                    <div className="ui-entry-card flex flex-col gap-3" data-active="true" style={{ gap: 12 }}>
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc">測試輸入（貼上一段完整的 AI 回覆；這裡不分使用範圍，整組照順序跑）</label>
                                            <textarea
                                                value={groupTestInput}
                                                onChange={(e) => { setGroupTestInput(e.target.value); setGroupTestExpandStep(null); }}
                                                placeholder="在這裡貼上 AI 原始回覆文字…"
                                                rows={5}
                                                className="ui-textarea ts-13"
                                            />
                                        </div>
                                        {groupTestInput.trim() && (
                                            <>
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc">執行步驟 ({steps.filter(s => !s.skipped).length} 條規則執行，{steps.filter(s => s.skipped).length} 條跳過)</label>
                                                    <div className="flex flex-col gap-1">
                                                        {steps.map((step, i) => (
                                                            <div key={i}>
                                                                <button
                                                                    onClick={() => setGroupTestExpandStep(groupTestExpandStep === i ? null : i)}
                                                                    className="flex items-center gap-2 ts-12 w-full bg-transparent border-none text-left cursor-pointer p-0"
                                                                    style={{ padding: "4px 0", borderBottom: "1px solid var(--c-panel-border)" }}
                                                                >
                                                                    <span className="ui-tag" data-variant={step.skipped ? "muted" : step.changed ? "success" : "muted"} style={{ minWidth: 24, textAlign: "center", fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))" }}>
                                                                        {step.skipped ? "跳" : step.changed ? "改" : "—"}
                                                                    </span>
                                                                    <span className="menu-label ts-12 truncate flex-1">{step.name}</span>
                                                                    {step.skipped && <span className="ts-11" style={{ color: "var(--c-icon)", opacity: 0.6 }}>{step.skipped}</span>}
                                                                </button>
                                                                {groupTestExpandStep === i && !step.skipped && (
                                                                    <div className="flex flex-col gap-1" style={{ margin: "4px 0 8px" }}>
                                                                        <div className="flex items-center justify-end">
                                                                            <CopyCodeButton text={step.output} />
                                                                        </div>
                                                                        <div className="ui-code-block" style={{ maxHeight: 200, overflow: "auto", whiteSpace: "pre-wrap", fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))" }}>
                                                                            {step.output || <span className="menu-desc !mt-0">(空)</span>}
                                                                        </div>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-1">
                                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                                        <label className="menu-desc !mt-0">最終輸出</label>
                                                        <CopyCodeButton text={groupOutput} />
                                                    </div>
                                                    <div className="ui-code-block" style={{ maxHeight: 300, overflow: "auto", whiteSpace: "pre-wrap", fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))" }}>
                                                        {groupOutput || <span className="menu-desc !mt-0">(空)</span>}
                                                    </div>
                                                </div>
                                                {/<[a-z][\s\S]*?>/i.test(groupOutput) && (
                                                    <button
                                                        className="ui-btn ui-btn-outline self-end"
                                                        onClick={() => setPreviewHtml(groupOutput)}
                                                    >
                                                        <Maximize2 size={14} /> 渲染預覽
                                                    </button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                );
                            })()}

                            <div className="flex flex-col gap-2">
                                {visibleRules.length === 0 ? (
                                    <div className="menu-desc text-center mt-10 ts-14">
                                        沒找到相關的正則規則
                                    </div>
                                ) : (
                                    visibleRules.map(rule => {
                                        const isEditing = editingRuleId === rule.id;

                                        return (
                                            <SwipeActionRow
                                                key={rule.id}
                                                controller={swipe}
                                                id={rule.id}
                                                disabled={isEditing}
                                                actions={
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="insert"
                                                            onClick={() => insertRuleAfter(rule.id)}
                                                        >
                                                            <Plus size={18} strokeWidth={2} />
                                                            <span>新增</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="ui-swipe-action"
                                                            data-variant="replace"
                                                            onClick={() => {
                                                                ruleImportModeRef.current = { mode: "replace", id: rule.id };
                                                                ruleFileInputRef.current?.click();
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
                                                                exportRule(rule);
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
                                                                setConfirmDeleteTarget({ type: 'rule', id: rule.id, groupId: activeGroupId });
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
                                                data-disabled={rule.disabled && !isEditing ? "true" : undefined}
                                                style={{ gap: isEditing ? 12 : 0 }}
                                            >
                                                <div className="flex justify-between items-start">
                                                    <button
                                                        onClick={() => {
                                                            if (swipe.consumeClickSuppression()) return;
                                                            if (swipe.openId || swipe.swipingId) {
                                                                swipe.close();
                                                                return;
                                                            }
                                                            setEditingRuleId(isEditing ? null : rule.id);
                                                        }}
                                                        className="flex gap-3 flex-1 bg-none border-none text-left cursor-pointer p-0"
                                                    >
                                                        <div className="mt-0.5 ui-entry-icon">
                                                            <Database size={20} />
                                                        </div>
                                                        <div className="flex flex-col gap-1 flex-1">
                                                            <span className="menu-label break-all ts-15">
                                                                {rule.scriptName || "(未命名規則)"}
                                                            </span>
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className="ui-tag" data-variant="muted">
                                                                    <span className="font-mono overflow-hidden text-ellipsis whitespace-nowrap max-w-[160px] inline-block align-bottom">{rule.findRegex || "無匹配正則"}</span>
                                                                </span>
                                                                <span className="ui-status-tag" data-variant={getRuleTags(rule).length > 0 ? "success" : undefined}>
                                                                    {getRuleTagsLabel(rule, regexScopeTagProfiles)}
                                                                </span>
                                                                {rule.disabled && <span className="ui-status-tag">已停用</span>}
                                                            </div>
                                                        </div>
                                                    </button>

                                                    <div className="flex gap-3 ml-3 shrink-0 items-center">
                                                        <label
                                                            className="ui-mini-toggle"
                                                            onClick={(e) => e.stopPropagation()}
                                                            title={rule.disabled ? "已停用 (點選啟用)" : "已啟用 (點選停用)"}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={!rule.disabled}
                                                                onChange={(e) => updateRule(rule.id, { disabled: !e.target.checked })}
                                                                className="ui-mini-toggle-track"
                                                            />
                                                            <span className="ui-mini-toggle-thumb" />
                                                        </label>
                                                    </div>
                                                </div>

                                                {isEditing && (
                                                    <div className="ui-entry-separator flex flex-col gap-3">
                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">規則名稱</label>
                                                            <input
                                                                type="text"
                                                                value={rule.scriptName}
                                                                onChange={(e) => updateRule(rule.id, { scriptName: e.target.value })}
                                                                placeholder="例：遮蔽廣告詞"
                                                                className="ui-input ts-14"
                                                            />
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">匹配內容</label>
                                                            <div className="relative">
                                                                <textarea
                                                                    value={rule.findRegex}
                                                                    onChange={(e) => updateRule(rule.id, { findRegex: e.target.value })}
                                                                    placeholder="/正規表示式/flags&#10;例: /\[.*?\]/gs&#10;flags 由使用者指定，不會自動新增"
                                                                    rows={3}
                                                                    className="ui-textarea ts-13 font-mono"
                                                                />
                                                                <button onClick={() => setExpandTarget({ ruleId: rule.id, field: "findRegex" })} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">替換為</label>
                                                            <div className="relative">
                                                                <textarea
                                                                    value={rule.replaceString}
                                                                    onChange={(e) => updateRule(rule.id, { replaceString: e.target.value })}
                                                                    placeholder="留空即為刪除，支援 $1 $<name> {{match}} {{char}}"
                                                                    rows={2}
                                                                    className="ui-textarea ts-13 font-mono"
                                                                />
                                                                <button onClick={() => setExpandTarget({ ruleId: rule.id, field: "replaceString" })} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">作用位置</label>
                                                            <div className="flex items-center justify-between gap-4 mt-2">
                                                                {([
                                                                    [1, "使用者輸入"],
                                                                    [2, "AI 輸出"],
                                                                    [5, "世界書"],
                                                                    [6, "思維鏈"],
                                                                ] as const).map(([val, label]) => {
                                                                    // 「僅歷史訊息」只有在組裝提示詞（使用者輸入）這一環才拿得到歷史標記，
                                                                    // 勾在別的環節上規則會徹底不觸發——所以開著它時鎖死為「使用者輸入」
                                                                    const lockedToInput = rule.historyOnly === true;
                                                                    return (
                                                                        <label
                                                                            key={val}
                                                                            className="ui-checkbox-label whitespace-nowrap"
                                                                            style={lockedToInput && val !== 1 ? { opacity: 0.35 } : undefined}
                                                                        >
                                                                            <input
                                                                                type="checkbox"
                                                                                checked={lockedToInput ? val === 1 : (rule.placement?.includes(val) ?? false)}
                                                                                disabled={lockedToInput}
                                                                                onChange={(e) => {
                                                                                    const p = new Set(rule.placement || []);
                                                                                    e.target.checked ? p.add(val) : p.delete(val);
                                                                                    updateRule(rule.id, { placement: [...p] });
                                                                                }}
                                                                            />
                                                                            {label}
                                                                        </label>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">套用方式</label>
                                                            <div className="flex items-center justify-between gap-6 mt-2">
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.markdownOnly ?? false}
                                                                        onChange={(e) => updateRule(rule.id, { markdownOnly: e.target.checked || undefined, promptOnly: e.target.checked ? undefined : rule.promptOnly })} />
                                                                    僅顯示時
                                                                </label>
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.promptOnly ?? false}
                                                                        onChange={(e) => updateRule(rule.id, { promptOnly: e.target.checked || undefined, markdownOnly: e.target.checked ? undefined : rule.markdownOnly })} />
                                                                    僅提示詞
                                                                </label>
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.runOnEdit ?? false}
                                                                        onChange={(e) => updateRule(rule.id, { runOnEdit: e.target.checked || undefined })} />
                                                                    編輯時執行
                                                                </label>
                                                            </div>
                                                            <div className="flex items-center justify-between gap-6 mt-2">
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={rule.historyOnly ?? false}
                                                                        onChange={(e) => updateRule(rule.id, e.target.checked
                                                                            // 勾上即鎖定為「使用者輸入」：這是它唯一能生效的環節
                                                                            ? { historyOnly: true, placement: [1] }
                                                                            : { historyOnly: undefined })} />
                                                                    僅歷史訊息
                                                                </label>
                                                                <span className="menu-desc !mt-0">只作用於聊天歷史訊息，不碰系統提示詞/預設/世界書</span>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">適用範圍</label>
                                                            <select
                                                                value={getRuleTagProfileId(rule, regexScopeTagProfiles)}
                                                                onChange={(e) => {
                                                                    const selectedProfile = regexScopeTagProfiles.find(profile => profile.id === e.target.value);
                                                                    if (!selectedProfile) return;
                                                                    updateRule(rule.id, setRuleTags(selectedProfile.tags));
                                                                }}
                                                                className="ui-input ts-13"
                                                            >
                                                                {getRuleTagProfileId(rule, regexScopeTagProfiles) === "__custom__" ? (
                                                                    <option value="__custom__">{getRuleRawTagsLabel(rule)}</option>
                                                                ) : null}
                                                                {regexScopeTagProfiles.map((profile) => (
                                                                    <option key={profile.id} value={profile.id}>{profile.label}</option>
                                                                ))}
                                                            </select>
                                                            <div className="menu-desc !mt-0">
                                                                實際標籤：{getRuleRawTagsLabel(rule)}
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-1">
                                                            <label className="menu-desc">要移除的文字（從匹配到的內容裡拿掉，每行一條）</label>
                                                            <LineListTextarea
                                                                key={rule.id}
                                                                value={rule.trimStrings || []}
                                                                parse={parseTrimStrings}
                                                                onChange={(lines) => updateRule(rule.id, { trimStrings: lines.length > 0 ? lines : undefined })}
                                                                placeholder="每行一條要移除的文字…"
                                                                rows={2}
                                                                className="ui-textarea ts-13 font-mono"
                                                            />
                                                        </div>

                                                        <div className="flex gap-4 items-end flex-wrap">
                                                            <div className="flex flex-col gap-1 flex-1 min-w-[100px]">
                                                                <label className="menu-desc">巨集替換</label>
                                                                <select value={rule.substituteRegex ?? 0}
                                                                    onChange={(e) => updateRule(rule.id, { substituteRegex: Number(e.target.value) || undefined })}
                                                                    className="ui-input ts-13">
                                                                    <option value={0}>不替換</option>
                                                                    <option value={1}>RAW（直接展開）</option>
                                                                    <option value={2}>ESCAPED（轉義特殊字元）</option>
                                                                </select>
                                                            </div>
                                                            <div className="flex flex-col gap-1 w-[72px]">
                                                                <label className="menu-desc">最小深度</label>
                                                                <input type="number" value={rule.minDepth ?? ""} placeholder="-1"
                                                                    onChange={(e) => updateRule(rule.id, { minDepth: e.target.value ? Number(e.target.value) : undefined })}
                                                                    className="ui-input ts-13 num-field num-beside" />
                                                            </div>
                                                            <div className="flex flex-col gap-1 w-[72px]">
                                                                <label className="menu-desc">最大深度</label>
                                                                <input type="number" value={rule.maxDepth ?? ""} placeholder="∞"
                                                                    onChange={(e) => updateRule(rule.id, { maxDepth: e.target.value ? Number(e.target.value) : undefined })}
                                                                    className="ui-input ts-13 num-field num-beside" />
                                                            </div>
                                                        </div>

                                                        <button
                                                            className="ui-btn ui-btn-outline w-full mt-1"
                                                            onClick={() => {
                                                                const opening = testingRuleId !== rule.id;
                                                                setTestingRuleId(opening ? rule.id : null);
                                                            }}
                                                        >
                                                            <Play size={14} fill="currentColor" /> {testingRuleId === rule.id ? "收起測試" : "測試正則"}
                                                        </button>

                                                        {testingRuleId === rule.id && (() => {
                                                            const { output, matchCount, error } = runTestRegex(rule, testInput);
                                                            return (
                                                                <div className="ui-entry-separator flex flex-col gap-3">
                                                                    <div className="flex flex-col gap-1">
                                                                        <label className="menu-desc">測試輸入</label>
                                                                        <textarea
                                                                            value={testInput}
                                                                            onChange={(e) => setTestInput(e.target.value)}
                                                                            placeholder="輸入要測試的文字…"
                                                                            rows={3}
                                                                            className="ui-textarea ts-13"
                                                                        />
                                                                    </div>
                                                                    {error ? (
                                                                        <Alert variant="danger">{error}</Alert>
                                                                    ) : (
                                                                        <div className="flex flex-col gap-1">
                                                                            <div className="flex items-center gap-2 flex-wrap">
                                                                                <label className="menu-desc !mt-0">替換結果</label>
                                                                                <span className="ui-tag" data-variant={matchCount > 0 ? "success" : "muted"}>
                                                                                    {matchCount > 0 ? `${matchCount} 處匹配` : "無匹配"}
                                                                                </span>
                                                                                <span className="flex-1" />
                                                                                <CopyCodeButton text={output} />
                                                                            </div>
                                                                            <div className="ui-code-block">{output || <span className="menu-desc !mt-0">(空)</span>}</div>
                                                                        </div>
                                                                    )}
                                                                    {!error && matchCount > 0 && /<[a-z][\s\S]*?>/i.test(output) && (
                                                                        <button
                                                                            className="ui-btn ui-btn-outline self-end"
                                                                            onClick={() => setPreviewHtml(output)}
                                                                        >
                                                                            <Maximize2 size={14} /> 渲染預覽
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            );
                                                        })()}
                                                        <button type="button" className="settings-pill is-danger self-start" onClick={() => setConfirmDeleteTarget({ type: 'rule', id: rule.id, groupId: activeGroupId })}>
                                                            <Trash2 size={15} strokeWidth={1.8} />
                                                            <span>刪除規則</span>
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
                                onClick={() => setAddRuleMenuOpen(true)}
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

            {sorting && <SortSheet title="調整正則順序" items={groups.map(item => ({ id: item.id, name: item.name || "未命名" }))} onSort={ids => persist(applySortOrder(latestGroups(), ids))} onClose={() => setSorting(false)} />}

            {confirmDeleteTarget && (
                <ConfirmDialog
                    title="確認刪除？"
                    message={confirmDeleteTarget.type === 'group' ? "刪除正則組後無法恢復。是否繼續？" : "刪除規則後無法恢復。是否繼續？"}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        if (confirmDeleteTarget.type === 'group') {
                            removeGroup(confirmDeleteTarget.id);
                        } else {
                            removeRule(confirmDeleteTarget.id, confirmDeleteTarget.groupId);
                        }
                        setConfirmDeleteTarget(null);
                    }}
                    onCancel={() => setConfirmDeleteTarget(null)}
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

            {addRuleMenuOpen && activeGroup && (
                <BottomSheet title="新增條目" onClose={() => setAddRuleMenuOpen(false)}>
                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            className="ui-btn ui-btn-primary w-full"
                            onClick={() => {
                                setAddRuleMenuOpen(false);
                                addRule();
                            }}
                        >
                            <Plus size={16} /> 直接建立
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline w-full"
                            onClick={() => {
                                setAddRuleMenuOpen(false);
                                ruleImportModeRef.current = { mode: "append" };
                                ruleFileInputRef.current?.click();
                            }}
                        >
                            <Upload size={16} /> 從 JSON 檔案匯入
                        </button>
                    </div>
                </BottomSheet>
            )}

            {expandTarget && (() => {
                const rule = activeGroup?.rules?.find(r => r.id === expandTarget.ruleId);
                if (!rule) return null;
                const isFind = expandTarget.field === "findRegex";
                return (
                    <TextExpandModal
                        title={isFind ? "匹配內容" : "替換為"}
                        value={rule[expandTarget.field]}
                        onChange={(v) => updateRule(rule.id, { [expandTarget.field]: v })}
                        placeholder={isFind ? "/正規表示式/flags  例: /\\[.*?\\]/gs\nflags 由使用者指定，不會自動新增" : "留空即為刪除，支援 $1 $<name> {{match}} {{char}}"}
                        className="ts-13 font-mono"
                        onClose={() => setExpandTarget(null)}
                    />
                );
            })()}

            {previewHtml && (
                <div className="regex-preview fixed inset-0 z-[999] flex flex-col" style={{ background: "var(--c-page-body-bg)" }}>
                    <header className="flex items-center justify-between px-4 shrink-0" style={{ height: 48, marginTop: 48 }}>
                        <span className="menu-label ts-15">渲染預覽</span>
                        <button onClick={() => setPreviewHtml(null)} aria-label="關閉渲染預覽" className="w-[32px] h-[32px] rounded-full flex items-center justify-center" style={{ background: "var(--c-card)", color: "var(--c-text)" }}>
                            <X size={18} />
                        </button>
                    </header>
                    <div className="flex-1 overflow-auto p-4">
                        <HtmlPreviewFrame html={extractHtmlForPreview(previewHtml)} />
                    </div>
                </div>
            )}
        </div>
    );
}
