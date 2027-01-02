// 這次更新了什麼、更新紀錄：第一次安裝不跳、看過不再跳、隔好幾版合成重點、退回舊版不重跳；內容檔日期對、是白話。
import "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as news from "../../lib/whats-new";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { saveApiConfigs } from "../../lib/settings-storage";
import { BACKUP_EXCLUDED_KV_KEYS } from "../../lib/data-management/modules";
import { mount, tick } from "./helpers/mini-mount";

const KEY = "float_whats_new_seen_v1";
const list = [
    { version: "2027.01.02.10", date: "2027-01-02", lines: ["甲1", "甲2", "甲3"] },
    { version: "2027.01.02.9", date: "2027-01-02", lines: ["乙1"] },
    { version: "2027.01.01", date: "2027-01-01", lines: ["丙1", "丙2", "丙3", "丙4"] },
    { version: "2026.12.31", lines: ["丁1"] },
];
const used = () => saveApiConfigs([{ id: "a", name: "測試", provider: "openai", apiKey: "FAKE", baseUrl: "https://x.test", defaultModel: "m" }] as never);
beforeEach(() => { kvRemove(KEY); saveApiConfigs([]); });

test("第一次安裝不跳，直接記成看過；之後有新版才跳", () => {
    assert.deepEqual(news.unseenNews(list.slice(1)), []);
    assert.equal(kvGet(KEY), "2027.01.02.9");
    used();
    assert.deepEqual(news.unseenNews(list).map(entry => entry.version), ["2027.01.02.10"]);
});

test("用過但沒記過看到哪：只講最近三版；看過就不再跳；退回舊版再更新也不重跳", () => {
    used();
    assert.equal(news.unseenNews(list).length, 3);
    assert.equal(kvGet(KEY), null, "還沒看到，不能先記");
    news.markNewsSeen(list);
    assert.deepEqual(news.unseenNews(list), []);
    assert.deepEqual(news.unseenNews(list.slice(2)), []);
    news.markNewsSeen(list.slice(2));
    assert.equal(kvGet(KEY), "2027.01.02.10");
});

test("版本照數字比，不是照字母", () => {
    kvSet(KEY, "2027.01.02.9");
    assert.deepEqual(news.unseenNews(list).map(entry => entry.version), ["2027.01.02.10"]);
    assert.equal(news.compareVersion("2027.01.01", "2027.01.01.1") < 0, true);
    assert.equal(news.compareVersion("2027.1.2", "2027.01.02"), 0);
});

test("隔好幾版合在一起：每版至少有一行，最多六行，其餘算進「還有幾項」", () => {
    assert.deepEqual(news.highlights(list), { lines: ["甲1", "甲2", "乙1", "丙1", "丙2", "丁1"], rest: 3 });
    assert.deepEqual(news.highlights([list[1]]), { lines: ["乙1"], rest: 0 });
    assert.deepEqual(news.highlights([]), { lines: [], rest: 0 });
    assert.equal(news.highlights(Array.from({ length: 9 }, () => list[1])).lines.length, 6);
});

test("看過到哪只留在這台", () => assert.ok(BACKUP_EXCLUDED_KV_KEYS.includes(KEY)));

test("內容檔：每版都有日期、由新到舊、版本不重複，沒有編號、檔名、程式名稱", () => {
    const all = news.allNews();
    for (const [i, entry] of all.entries()) {
        assert.ok(entry.date && entry.lines.length, entry.version);
        if (i) assert.ok(news.compareVersion(all[i - 1].version, entry.version) > 0 && all[i - 1].date! >= entry.date!, entry.version);
        for (const line of entry.lines) assert.doesNotMatch(line, /#\d|\bPR\b|\.(?:tsx?|json|css|md)\b|\b(?:lib|components)\/|[a-z]_[a-z]/, line);
    }
    assert.deepEqual(news.newsByDay(list).map(group => [group.day, group.entries.length]), [["2027 年 1 月 2 日", 2], ["2027 年 1 月 1 日", 1], ["更早", 1]]);
});

test("畫面：不在桌面、桌面有別的視窗時不跳；回桌面才跳；按哪一顆、點外面都算看過，「看全部」打開更新紀錄", async () => {
    used();
    const went: unknown[] = [], waits: Array<() => void> = [];
    let covered = true;
    const win = globalThis.window as unknown as Record<string, unknown>, page = globalThis as unknown as { document?: unknown };
    const old = [win.setTimeout, win.clearTimeout, win.dispatchEvent], oldDocument = page.document;
    win.setTimeout = (run: () => void) => waits.push(run); win.clearTimeout = () => { waits.length = 0; };
    win.dispatchEvent = (event: CustomEvent) => went.push(event.detail); page.document = { querySelector: () => covered ? {} : null };
    try {
        const draw = mount("components/whats-new-notice.tsx", "WhatsNewNotice", { "@/lib/whats-new": news, "@/components/ui/modal": { ContentDialog: "Dialog" }, "@/components/settings/whats-new-page": { NewsList: "List" } });
        const dialog = (idle: boolean) => draw({ idle }).find(node => node.type === "Dialog");
        const wait = async () => { waits.splice(0).forEach(run => run()); await tick(); };
        dialog(false); await tick(); assert.equal(waits.length, 0, "正在聊天");
        dialog(true); await tick(); await wait(); assert.equal(dialog(true), undefined, "別的視窗開著");
        covered = false; await wait();
        const open = dialog(true)!;
        assert.equal(open.props.title, "這次更新了什麼");
        assert.equal(dialog(false), undefined, "點通知進聊天就先收起來");
        open.props.onCancel();
        assert.deepEqual(went, [{ app: "settings", mode: "whatsNew" }]);
        assert.equal(kvGet(KEY), news.currentVersion());
        assert.equal(dialog(true), undefined);
        assert.equal(open.props.onDismiss, open.props.onConfirm);
    } finally { [win.setTimeout, win.clearTimeout, win.dispatchEvent] = old; page.document = oldDocument; }
});

test("畫面：一版都沒有時，更新紀錄寫一句話，不是空白頁", () => {
    const draw = mount("components/settings/whats-new-page.tsx", "WhatsNewPage", { "@/lib/whats-new": { ...news, allNews: () => [] }, "@/components/ui/primitives": { EmptyState: "Empty" }, "@/components/ui/button": { Button: "Button" } });
    assert.equal(draw({}).find(node => node.type === "Empty")?.props.message, "還沒有更新紀錄。");
});
