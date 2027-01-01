// 懸浮球快捷操作：世界書照分組收起來、API 收成一列。只改顯示，存的勾選跟以前一樣
import "./helpers/env";
import test from "node:test";
import * as chatApis from "../../lib/chat-api-configs";
import assert from "node:assert/strict";
import * as storage from "../../lib/settings-storage";
import * as groupsLib from "../../lib/worldbook-groups";
import { mountFile } from "./helpers/mount-file";
import { kvSet } from "../../lib/kv-db";

type Any = any;
const CHAR = "c1";
const book = (id: string, groupId?: string) => ({ ...storage.createWorldBook(id), id, name: `書${id}`, ...(groupId ? { groupId } : {}) });
const words = (n: Any): string => typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(words).join("") : n?.props ? words(n.props.children) : "";

function screen(selected: string[] = [], scope: "全域" | "角色" = "全域", groups: Any[] = [{ id: "g2", name: "河堤", enabled: true, createdAt: 2 }, { id: "g1", name: "燈塔", enabled: false, createdAt: 1 }]) {
    storage.saveWorldBooks([book("a", "g1"), book("b", "g2"), book("c"), book("d", "g2"), book("e", "不見的組")] as never);
    groupsLib.saveWorldBookGroups(groups);
    storage.saveApiConfigs([{ id: "p1", name: "日常" }, { id: "p2", name: "", defaultModel: "備用模型" }] as never);
    const slot = selected.length ? { worldBookIds: selected } : {};
    storage.saveBindingConfig((scope === "全域"
        ? { globalDefaults: { apiConfigId: "p1", ...slot }, characterBindings: [] }
        : { globalDefaults: { apiConfigId: "p2" }, characterBindings: [{ characterId: CHAR, defaults: slot, appOverrides: {} }] }) as never);
    const page = mountFile("components/quick-action-float.tsx", "QuickActionFloat", {
        "@/lib/chat-api-configs": chatApis, "@/lib/settings-storage": storage, "@/lib/worldbook-groups": groupsLib,
        "@/lib/chat-storage": { CHAT_APP_SETTINGS_UPDATED_EVENT: "chat-settings", loadChatAppSettings: () => ({ quickActionEnabled: true }) },
        "@/lib/float-ball-style": { DEFAULT_FLOAT_BALL_STYLE: {}, FLOAT_BALL_OPACITY_VALUES: {}, FLOAT_BALL_STYLE_UPDATED_EVENT: "ball", loadFloatBallStyle: () => ({}) },
        "@/lib/floating-dock-store": { getFloatingDockState: () => ({}), subscribeFloatingDockState: () => () => { } },
        "@/lib/character-storage": { loadCharacters: () => [{ id: CHAR, name: "周遠" }] },
        "@/lib/character-view": { CHARACTER_VIEW_UPDATED_EVENT: "view", orderCharacters: (list: Any) => list },
        "@/lib/theme-storage": { readThemeProfile: () => ({}) }, "@/lib/recent-character": { pickDefaultCharacterId: () => CHAR },
        "@/components/ui/modal": { ConfirmDialog: "dialog" },
        "lucide-react": new Proxy({}, { get: (_, key) => String(key) }),
    }, { window: new EventTarget(), document: new EventTarget() });
    const draw = () => page.render();
    const find = (label: string) => draw().find(n => n.type === "button" && (n.props["aria-label"] === label || words(n).trim().startsWith(label)));
    const press = (label: string) => { const b = find(label); assert.ok(b, `沒有「${label}」`); assert.ok(!b.props.disabled, `「${label}」按不了`); b.props.onClick({ stopPropagation() { } }); draw(); };
    draw(); draw(); press("開啟快捷操作"); if (scope === "角色") press("角色");
    const cls = (name: string) => draw().filter(n => String(n.props.className ?? "").split(" ").includes(name));
    return {
        find, press, apiOptions: () => draw().filter(n => n.type === "button" && n.props.className === "quick-action-option" && !String(words(n)).includes("本")).map(words),
        rows: () => cls("quick-action-group").map(words), chips: () => cls("quick-action-chip").map(words), options: () => cls("quick-action-option-list").length,
        top: () => cls("quick-action-inherit-option")[0], api: () => cls("quick-action-select-shell").find(n => n.type === "button")!,
        dialog: () => draw().find(n => n.type === "dialog"),
    };
}
const slotOf = (scope: string): Any => { const c = storage.loadBindingConfig(); return scope === "全域" ? c.globalDefaults : storage.getCharacterBinding(c, CHAR).defaults; };

for (const scope of ["全域", "角色"] as const) {
    test(`${scope}：照分組順序列、預設收起，未分組放最後，關掉的組寫出來`, () => {
        const s = screen(["b", "c"], scope);
        assert.deepEqual(s.rows(), ["河堤已選 1／共 2 本", "燈塔這組已關閉，先到世界書打開已選 0／共 1 本", "未分組已選 1／共 2 本"]);
        assert.deepEqual(s.chips(), []);
        assert.equal(s.find("河堤")!.props["aria-expanded"], false);
        s.press("河堤");
        assert.deepEqual(s.chips(), ["書b", "書d"]);
        assert.equal(s.find("河堤")!.props["aria-expanded"], true);
        s.press("河堤"); assert.deepEqual(s.chips(), []);
        s.press("未分組"); assert.deepEqual(s.chips(), ["書c", "書e"], "分組已經不在的書算未分組");
    });

    test(`${scope}：勾選和取消存的跟以前一樣，先後照勾的順序`, () => {
        const s = screen(["c"], scope, [{ id: "g2", name: "河堤", enabled: true, createdAt: 2 }, { id: "g1", name: "燈塔", enabled: true, createdAt: 1 }]);
        s.press("燈塔"); s.press("書a"); s.press("河堤"); s.press("書d");
        assert.deepEqual(slotOf(scope).worldBookIds, ["c", "a", "d"]);
        assert.equal(words(s.top()), "已掛 3 本");
        s.press("書a"); assert.deepEqual(slotOf(scope).worldBookIds, ["c", "d"]);
        assert.deepEqual(storage.loadWorldBooks().map(b => b.groupId), ["g1", "g2", undefined, "g2", "不見的組"]);
    });

    test(`${scope}：關掉的組不給勾，以前勾的可以取消`, () => {
        const s = screen([], scope); s.press("燈塔"); assert.equal(s.find("書a")!.props.disabled, true);
        const old = screen(["a", "b"], scope); old.press("燈塔"); old.press("書a"); assert.deepEqual(slotOf(scope).worldBookIds, ["b"]);
    });

    test(`${scope}：按「已掛」那列不清，清空要先確認`, () => {
        const s = screen(["a", "b"], scope);
        assert.equal(words(s.top()), "已掛 2 本"); assert.equal(s.top().props.onClick, undefined);
        s.press("清空"); assert.deepEqual(slotOf(scope).worldBookIds, ["a", "b"], "還沒確認不能清");
        s.dialog()!.props.onCancel(); assert.equal(s.dialog(), undefined); assert.deepEqual(slotOf(scope).worldBookIds, ["a", "b"]);
        s.press("清空"); s.dialog()!.props.onConfirm();
        assert.equal(slotOf(scope).worldBookIds, undefined); assert.equal(s.dialog(), undefined);
        assert.ok(s.find("清空")!.props.disabled);
    });
}

test("API 收成一列，選完自動收起；沒選寫繼承全域哪一個", () => {
    const s = screen([], "角色");
    assert.equal(words(s.api()), "繼承全域：備用模型"); assert.equal(s.options(), 0); assert.equal(s.api().props["aria-expanded"], false);
    s.api().props.onClick(); assert.equal(s.options(), 1); assert.equal(s.api().props["aria-expanded"], true);
    s.press("日常");
    assert.equal(s.options(), 0); assert.equal(words(s.api()), "日常"); assert.equal(slotOf("角色").apiConfigId, "p1"); assert.equal(slotOf("全域").apiConfigId, "p2");
    s.api().props.onClick(); s.press("繼承全域"); assert.equal(slotOf("角色").apiConfigId, undefined); assert.equal(s.options(), 0);
});

const seen = (scope: "全域" | "角色", own: string[], global: string[] = [], over: Any = {}) => {
    const s = screen(own, scope);
    if (scope === "角色") storage.saveBindingConfig({ globalDefaults: { worldBookIds: global }, characterBindings: [{ characterId: CHAR, defaults: { worldBookIds: own, ...over }, appOverrides: {} }] } as never, false);
    s.press("開啟快捷操作"); s.press("開啟快捷操作"); if (scope === "角色") s.press("角色"); // 關掉再開，重讀一次
    return s;
};
/** 真的會讀到的本數，拿來跟畫面上寫的比 */
const real = () => { const all = storage.loadWorldBooks(); return (storage.resolveBinding(storage.loadBindingConfig(), CHAR).worldBookIds ?? []).filter(id => all.some(b => b.id === id)).length; };

for (const scope of ["全域", "角色"] as const) {
    test(`${scope}：書刪掉後留著的舊編號不算、不寫出來，也不自動清掉`, () => {
        for (const [own, label, first] of [[["a", "舊1"], "已掛 1 本", 0], [["舊1", "舊2"], "沒有掛世界書", 0], [["舊1", "b", "舊2", "c"], "已掛 2 本", 1]] as [string[], string, number][]) {
            const s = seen(scope, own, ["a", "d"]);
            assert.equal(words(s.top()), label); assert.ok(s.rows()[0].includes(`已選 ${first}／`));
            assert.equal(real(), Number(label.match(/\d+/)?.[0] ?? 0), "寫的要跟真的會讀的一樣");
            assert.deepEqual(slotOf(scope).worldBookIds, own); assert.ok(!s.find("清空")!.props.disabled);
        }
    });
}

test("跟著全域的寫繼承並算還在的；加掛的把全域那幾本算進來", () => {
    for (const [own, global, over, label] of [
        [[], ["a", "舊1", "b"], {}, "繼承全域：已掛 2 本"], [[], ["舊1"], {}, "繼承全域：沒有掛世界書"], [[], [], {}, "繼承全域：沒有掛世界書"],
        [["c", "a"], ["a", "b", "舊1"], { worldBookMode: "append" }, "已掛 3 本（全域 1 本）"], [["舊1"], ["a"], { worldBookMode: "append" }, "繼承全域：已掛 1 本"],
    ] as [string[], string[], Any, string][]) {
        assert.equal(words(seen("角色", own, global, over).top()), label); assert.equal(real(), Number(label.match(/\d+/)?.[0] ?? 0));
    }
    assert.equal(words(screen().top()), "沒有掛世界書");
});

test("刪書再復原：開過這個視窗也照樣掛得回去", async () => {
    const { WORLD_BOOK_DELETE_KEY, deleteWorldBooks, restoreWorldBooks } = await import("../../lib/worldbook-delete-backup");
    const s = seen("全域", ["a", "b"]); const { record } = await deleteWorldBooks(["a"], async () => { });
    const reopen = () => { s.press("開啟快捷操作"); s.press("開啟快捷操作"); return words(s.top()); };
    assert.equal(reopen(), "已掛 1 本"); assert.deepEqual(slotOf("全域").worldBookIds, ["a", "b"]);
    kvSet(WORLD_BOOK_DELETE_KEY, JSON.stringify([record])); restoreWorldBooks(record!.id);
    assert.equal(reopen(), "已掛 2 本"); assert.deepEqual(slotOf("全域").worldBookIds, ["a", "b"]);
});

test("選的 API 已經刪了：寫請重選，不寫成別個；沒開過分組只有一列未分組", () => {
    const s = screen([], "角色");
    const gone = (own?: string) => { storage.saveBindingConfig({ globalDefaults: { apiConfigId: "沒了" }, characterBindings: [{ characterId: CHAR, defaults: { apiConfigId: own }, appOverrides: {} }] } as never, false); s.press("開啟快捷操作"); s.press("開啟快捷操作"); return words(s.api()); };
    assert.equal(gone("也沒了"), "原本選的 API 已經刪了，請重選"); assert.equal(gone(), "繼承全域：API 已刪，請重選");
    assert.deepEqual(screen(["a"], "全域", []).rows(), ["未分組已選 1／共 5 本"]);
});

test("API 那一列不列向量的；已經誤選到的照樣顯示，寫明不能聊天，存的不改", () => {
    const s = screen();
    const withVector = [{ id: "p1", name: "日常" }, { id: "v1", name: "找回憶", provider: "Custom", defaultModel: "bge-m3" }];
    storage.saveApiConfigs(withVector as never);
    s.press("關閉快捷操作"); s.press("開啟快捷操作");
    s.api().props.onClick();
    const listed = () => s.apiOptions();
    assert.deepEqual(listed(), ["未設定", "日常"]);
    storage.saveBindingConfig({ globalDefaults: { apiConfigId: "v1" }, characterBindings: [] } as never);
    s.press("關閉快捷操作"); s.press("開啟快捷操作");
    assert.equal(words(s.api()), "找回憶（這是向量模型，不能聊天）");
    s.api().props.onClick();
    assert.deepEqual(listed(), ["未設定", "日常", "找回憶（這是向量模型，不能聊天）"]);
    assert.equal(slotOf("全域").apiConfigId, "v1");
});
