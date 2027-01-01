// 套用規則、身份、Word 世界書、刪書復原：畫面跟實際用的一致，等的時候改過的不被蓋回去
import * as bookGroups from "../../lib/worldbook-groups";
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import * as chatApis from "../../lib/chat-api-configs";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { kvSet } from "../../lib/kv-db";
import * as store from "../../lib/settings-storage";
import * as drafts from "../../lib/settings-drafts";
import * as images from "../../lib/image-generation-binding";
import * as docx from "../../lib/worldbook-docx";
import * as types from "../../lib/settings-types";
import * as shelf from "../../lib/worldbook-delete-backup";
import { describeDeleteImpact } from "../../lib/settings-delete-notice";

type Node = { type: unknown; props: Record<string, any> };
const api = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, provider: "OpenAI", apiKey: "fixture", defaultModel: "m", ...over }) as any;
const person = (name: string) => ({ id: name, name, bio: "", gender: "", age: "", occupation: "", customSettings: "" }) as any;
const settle = () => new Promise<void>(done => setTimeout(done, 5));

async function rules(config: any, over: { books?: any[]; api?: any[]; character?: string; place?: { characterId?: string; appId?: string } } = {}) {
    store.saveApiConfigs(over.api ?? [api("a"), api("b")]); store.saveBindingConfig(config); let back: any;
    const page = mountFile("components/settings/binding-manager.tsx", "BindingManager", {
        "@/lib/chat-api-configs": chatApis, "@/lib/settings-storage": { ...store, ensureSettingsStorageHydrated: async () => undefined, loadWorldBooks: () => over.books ?? ["甲", "乙"].map(id => ({ id, name: id })), loadPresets: () => [], loadRegexes: () => [], loadVoiceConfigs: () => [], loadUserIdentities: () => [] }, "@/lib/settings-types": types, "../phone-settings-app": { SettingsContext: { val: { setOverrideBack: (fn: any) => { back = fn?.() ?? null; }, setSubpageTitle() {}, setSubpageRightAction() {} } } },
        "@/lib/worldbook-groups": bookGroups, "@/lib/character-storage": { loadCharacters: () => [{ id: "c", name: "😀小晴", tags: [] }], hydrateCharacterStorage: async () => undefined }, "@/lib/character-view": { orderCharacters: (list: unknown) => list },
        "@/lib/custom-app-storage": { loadInstalledCustomApps: () => [] }, "@/lib/kv-db": { hydrateKvDb: async () => undefined },
        "@/lib/ui-accent-colors": { BINDING_ACCENTS: {}, CONTENT_APP_ACCENTS: {} }, "@/lib/image-generation-binding": images, "@/lib/desktop-config": { ICONS: { chat: 1 } }, "@/lib/character-deeplink": { consumeCharacterDeepLink: () => over.character, consumeBindingPlaceLink: () => over.place ?? null },
    }, { window: Object.assign(new EventTarget(), {}), document: { addEventListener() {}, removeEventListener() {} } });
    const draw = (): Node[] => { page.render(); return page.render(); };
    draw(); await settle(); draw();
    const said = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" ? kid : kid?.props ? said(kid) : "").join("");
    return { draw, back: () => back?.(), leaves: () => back === null, read: () => store.loadBindingConfig(), named: (label: string) => draw().find(node => node.props["aria-label"] === label), press: (text: string, at = 0) => draw().filter(node => node.type === "button" && said(node).includes(text))[at].props.onClick(), text: () => draw().map(said).join("\n") };
}

test("打開套用規則：全域 API 補實際會用的那組，沒有能聊天的就空著；失效的翻譯 API 也清掉", async () => {
    const page = await rules({ globalDefaults: {}, characterBindings: [], reasoningTranslateApiConfigId: "刪掉了" }, { api: [api("沒填", { apiKey: "" }), api("能用")] });
    assert.equal(page.read().globalDefaults.apiConfigId, "能用"); assert.equal(page.read().reasoningTranslateApiConfigId, undefined);
    const only = await rules({ globalDefaults: {}, characterBindings: [] }, { api: [api("向量", { defaultModel: "text-embedding-3-small" })] });
    assert.equal(only.read().globalDefaults.apiConfigId, undefined);
});

test("關著的世界書（自己關、整組關）不給勾，寫明原因；以前勾的可以取消；開著的照舊", async () => {
    bookGroups.saveWorldBookGroups([{ id: "g", name: "舊設定", enabled: false }] as any);
    const books = [{ id: "甲", name: "甲", entries: [] }, { id: "乙", name: "乙", entries: [], enabled: false }, { id: "丙", name: "丙", entries: [], groupId: "g" }, { id: "丁", name: "丁", entries: [], enabled: false }];
    const page = await rules({ globalDefaults: { apiConfigId: "a" }, characterBindings: [{ characterId: "c", defaults: {}, appOverrides: { chat: { worldBookIds: ["丁"] } } }] }, { books, character: "c" });
    page.named(`${types.CONTENT_APP_LABELS.chat} App 設定`)!.props.onClick(); page.press("世界書");
    const rows = page.draw().filter(node => node.props.className === "binding-sheet-option").slice(1);
    assert.deepEqual(rows.map(node => Boolean(node.props.disabled)), [false, true, true, false]);
    assert.match(page.text(), /這本關著，先到世界書打開/); assert.match(page.text(), /這組關著，先到世界書打開/);
    bookGroups.saveWorldBookGroups([]);
});

test("開著選單按返回：選單關掉，不會寫到上一層；別處剛清掉的角色設定不會被帶回來；沒設定就沒有標記", async () => {
    const own = { characterId: "c", defaults: {}, appOverrides: { chat: { apiConfigId: "a" } } };
    const page = await rules({ globalDefaults: { apiConfigId: "a" }, characterBindings: [own] }, { character: "c" });
    page.named(`${types.CONTENT_APP_LABELS.chat} App 設定`)!.props.onClick(); page.press("a"); assert.ok(page.draw().some(node => node.props.role === "dialog"));
    page.back(); assert.equal(page.draw().some(node => node.props.role === "dialog"), false);
    const stale = await rules({ globalDefaults: { apiConfigId: "a" }, characterBindings: [own] });
    store.saveBindingConfig({ globalDefaults: { apiConfigId: "a" }, characterBindings: [] } as any);
    stale.draw().filter(node => String(node.props.className ?? "").includes("binding-choice-card"))[0]?.props.onClick();
    stale.press("b"); assert.deepEqual([stale.read().globalDefaults.apiConfigId, stale.read().characterBindings], ["b", []]);
    const empty = await rules({ globalDefaults: { apiConfigId: "a" }, characterBindings: [{ ...own, appOverrides: { chat: {} } }] }); empty.press("為角色單獨設定");
    assert.equal(empty.named("已設定"), undefined); assert.match(empty.text(), /😀/);
    const has = await rules({ globalDefaults: { apiConfigId: "a" }, characterBindings: [own] }); has.press("為角色單獨設定"); assert.ok(has.named("已設定"));
});

test("刪掉角色專用的身份：馬上改用全域選的那張，跟刪除時說的一樣，開過套用規則也不再變", () => {
    newChar(); store.saveUserIdentities(["甲", "乙", "丙"].map(person));
    store.saveBindingConfig({ globalDefaults: { userIdentityId: "乙" }, characterBindings: [{ characterId: "c", defaults: { userIdentityId: "丙" }, appOverrides: {} }] } as any);
    assert.match(describeDeleteImpact("identity", "丙"), /改用「乙」/); assert.match(describeDeleteImpact("identity", "乙"), /改用「甲」/);
    store.saveUserIdentities(["甲", "乙"].map(person)); assert.equal(store.resolveUserIdentity("c", "chat")?.name, "乙");
    store.saveUserIdentities([person("甲")]); assert.equal(store.resolveUserIdentity("c", "chat")?.name, "甲");
});

test("刪設定的提示說的是實際會改用的那組：角色在某個 App 的特例，會回到那個 App 的設定", () => {
    store.saveApiConfigs(["全域", "聊天", "特例"].map(id => api(id)));
    store.saveBindingConfig({ globalDefaults: { apiConfigId: "全域" }, appDefaults: { chat: { apiConfigId: "聊天" } }, characterBindings: [{ characterId: "c", defaults: {}, appOverrides: { chat: { apiConfigId: "特例" } } }] } as any);
    assert.match(describeDeleteImpact("api", "特例"), /改用「聊天」/); assert.match(describeDeleteImpact("api", "全域"), /改用「聊天」/); assert.match(describeDeleteImpact("api", "聊天"), /改用「全域」/);
});

function identities(list: any[]) {
    newChar(); store.saveUserIdentities(list); const readers: any[] = [], inputs: any[] = []; let add: any; const notices: string[] = [];
    class FileReader { onload?: () => void; onerror?: (e: unknown) => void; result = ""; readAsDataURL() { readers.push(this); } }
    class Image { onload?: () => void; width = 1; height = 1; set src(_: string) { queueMicrotask(() => this.onload?.()); } }
    const window = Object.assign(new EventTarget(), {}); window.addEventListener("global-notice", event => notices.push((event as CustomEvent).detail));
    const page = mountFile("components/settings/user-identity.tsx", "UserIdentitySettings", { "@/lib/chat-api-configs": chatApis, "@/lib/settings-storage": store, "@/lib/settings-drafts": drafts, "@/lib/settings-delete-notice": { describeDeleteImpact: () => "" }, "@/lib/canvas-encode": { canvasToSmallDataUrl: () => "舊圖" }, "../phone-settings-app": { SettingsContext: { val: { setSubpageRightAction: (_: string, node: any) => { add = node; } } } } },
        { window, FileReader, Image, document: { createElement: (tag: string) => tag === "input" ? inputs[inputs.push({ click() {} }) - 1] : { getContext: () => ({ drawImage() {} }) } } });
    const draw = (): Node[] => page.render(); draw(); draw();
    const press = (label: string) => { draw().find(node => node.props["aria-label"] === label)!.props.onClick(); draw(); };
    return { draw, press, notices, readers, add: () => { add.props.items[0].onSelect(); draw(); }, pick: () => { draw().find(node => node.props.className === "ui-avatar-upload")!.props.onClick(); const input = inputs.at(-1); input.files = [{}]; return input.onchange() as Promise<void>; } };
}

test("多建一張身份不會把正在用的那張換掉；選圖取消後重開，舊圖不跑進來；讀不出來會說", async () => {
    store.saveBindingConfig({ globalDefaults: {}, characterBindings: [] } as any);
    const page = identities([]); page.add(); page.press("儲存"); const first = store.resolveUserIdentity("c")?.id; await settle(); page.add(); page.press("儲存");
    assert.equal(store.loadUserIdentities().length, 2); assert.equal(store.resolveUserIdentity("c")?.id, first);
    const late = identities([person("甲")]); late.press("編輯 甲"); const wait = late.pick(); late.press("取消"); late.press("編輯 甲");
    late.draw().find(node => node.props.placeholder === "或貼上圖片網址...")!.props.onChange({ target: { value: "https://new.invalid/a.png" } }); late.readers[0].onload(); await wait; late.press("儲存");
    assert.equal(store.loadUserIdentities()[0].avatarUrl, "https://new.invalid/a.png");
    late.press("編輯 甲"); const broken = late.pick(); late.readers[1].onerror({}); await broken; assert.equal(late.notices.length, 1);
    late.press("取消"); late.press("編輯 甲"); const usual = late.pick(); late.readers[2].onload(); await usual; late.press("儲存"); assert.equal(store.loadUserIdentities()[0].avatarUrl, "舊圖");
});

test("Word 匯入預覽：轉繁體時改的、刪的照現在的；空白的條目不算數", async () => {
    let finish!: (value: any) => void; const converting = new Promise<any>(done => { finish = done; }); let sent: any;
    const initial = { name: "书", entries: [1, 2].map(n => ({ id: `e${n}`, title: `标题${n}`, keys: "", content: `内容${n}`, constant: false })) };
    const page = mountFile("components/settings/worldbook-docx-preview.tsx", "WorldBookDocxPreview", { "@/lib/worldbook-docx": { ...docx, convertDraftToTraditional: () => converting } });
    const draw = (): Node[] => page.render({ fileName: "a.docx", initial, onCancel() {}, onConfirm: (draft: any) => { sent = draft; } });
    const by = (label: string) => draw().find(node => node.props["aria-label"] === label)!.props, press = (name: string) => draw().find(node => node.type === "button" && [node.props.children].flat().some((kid: any) => String(kid).includes(name)))!.props;
    const wait = press("簡體轉繁體").onClick(); by("第 1 條名稱").onChange({ target: { value: "我改的" } }); by("刪除第 2 條").onClick(); draw();
    finish({ changed: true, draft: { name: "書", entries: [1, 2].map(n => ({ id: `e${n}`, title: `標題${n}`, keys: "", content: `內容${n}`, constant: false })) } }); await wait;
    press("匯入 ").onClick(); assert.deepEqual([sent.name, sent.entries.length, sent.entries[0].title, sent.entries[0].content], ["書", 1, "我改的", "內容1"]);
    for (const field of ["名稱", "內容"]) by(`第 1 條${field}`).onChange({ target: { value: " 　" } }); assert.equal(press("匯入 ").disabled, true);
});

test("Word 內容：空文字後面的換行不變成標記；只有標題的字也留著；全形章號一樣會拆", () => {
    assert.equal(docx.parseDocxDocument("<w:p><w:r><w:t>甲</w:t><w:t/><w:br/><w:t xml:space=\"preserve\">乙</w:t></w:r><w:r/><w:r><w:t>丙</w:t></w:r></w:p>")[0].text, "甲\n乙丙");
    const titles = docx.splitDocxIntoEntries(["春", "夏", "秋"].map(text => ({ text, headingLevel: 1 })), "書"); for (const word of ["春", "夏", "秋"]) assert.ok(JSON.stringify(titles).includes(word));
    const split = (a: string, b: string) => docx.splitDocxIntoEntries([`第${a}章 春`, "一段", `第${b}章 夏`, "二段"].map(text => ({ text })), "書").entries.map(entry => entry.title); assert.deepEqual(split("１", "２"), split("1", "2")); assert.equal(split("1", "2").length, 2);
});

test("刪世界書：備份途中改過的照改過的復原；前一次失敗不清掉後一次的紀錄；同編號的別本不替她掛", async () => {
    newChar(); kvSet(shelf.WORLD_BOOK_DELETE_KEY, "[]"); const book = (id: string, name = id) => ({ id, name, createdAt: 1, updatedAt: 1, entries: [] }) as any;
    store.saveWorldBooks([book("甲"), book("乙")]); store.saveBindingConfig({ globalDefaults: { worldBookIds: ["甲"] }, characterBindings: [] } as any);
    const later = () => { let go!: () => void; return { wait: new Promise<void>(done => { go = done; }), go: () => go() }; };
    const slow = later(), first = shelf.deleteWorldBooks(["甲"], async (key, value) => { kvSet(key, value); await slow.wait; }); store.saveWorldBooks([book("甲", "改過名"), book("乙")]); slow.go();
    const { record } = await first; store.saveBindingConfig({ globalDefaults: {}, characterBindings: [] } as any);
    store.saveWorldBooks([...store.loadWorldBooks(), book("甲", "另一本")]); assert.equal(shelf.restoreWorldBooks(record!.id).restored, 0); assert.equal(store.loadBindingConfig().globalDefaults.worldBookIds, undefined);
    store.saveWorldBooks([book("甲"), book("乙")]); store.saveBindingConfig({ globalDefaults: { worldBookIds: ["甲"] }, characterBindings: [] } as any);
    const again = later(), renamed = shelf.deleteWorldBooks(["甲"], async (key, value) => { kvSet(key, value); await again.wait; }); store.saveWorldBooks([book("甲", "改過名"), book("乙")]); again.go();
    store.saveBindingConfig({ globalDefaults: {}, characterBindings: [] } as any); assert.equal(shelf.restoreWorldBooks((await renamed).record!.id).books.find(item => item.id === "甲")?.name, "改過名"); assert.deepEqual(store.loadBindingConfig().globalDefaults.worldBookIds, ["甲"]);
    const fails = later(), bad = shelf.deleteWorldBooks(["甲"], async (key, value) => { kvSet(key, value); await fails.wait; throw new Error("滿了"); }); await shelf.deleteWorldBooks(["乙"]); fails.go(); await assert.rejects(bad);
    assert.deepEqual(shelf.loadWorldBookDeleteRecords().map(item => item.books[0].book.id), ["乙"]);
});

test("同名的兩個人都掛著這本書：看得出有兩位", () => {
    const names = new Map([["a", "小晴"], ["b", "小晴"], ["c", "周遠"]]);
    assert.deepEqual(shelf.labelBindings([{ characterId: "a" }, { characterId: "b" }, { characterId: "c" }, { characterId: "a" }], names), ["小晴（2 位同名）", "周遠"]);
});

test("加掛世界書：還沒選書時說照讀角色預設的，選了才說不讀", async () => {
    const page = await rules({ globalDefaults: { apiConfigId: "a" }, characterBindings: [{ characterId: "c", defaults: { worldBookIds: ["甲"] }, appOverrides: {} }] }, { character: "c" });
    page.named(`${types.CONTENT_APP_LABELS.chat} App 設定`)!.props.onClick(); page.press("世界書");
    assert.match(page.text(), /照讀角色預設的世界書/); assert.doesNotMatch(page.text(), /角色預設的世界書不讀/); assert.deepEqual(store.resolveBinding(page.read(), "c", "chat").worldBookIds, ["甲"]);
    page.press("乙"); assert.match(page.text(), /角色預設的世界書不讀/); assert.deepEqual(store.resolveBinding(page.read(), "c", "chat").worldBookIds, ["乙"]);
});

test("身份頭像：選了圖還在讀時貼上網址，慢的那張不蓋回來", async () => {
    const page = identities([person("甲")]); page.press("編輯 甲"); const slow = page.pick();
    page.draw().find(node => node.props.placeholder === "或貼上圖片網址...")!.props.onChange({ target: { value: "https://new.invalid/a.png" } });
    page.readers[0].onload(); await slow; page.press("儲存"); assert.equal(store.loadUserIdentities()[0].avatarUrl, "https://new.invalid/a.png");
});

test("從世界書、正則開進來：直接到掛著的那一層，按返回就離開；移除的 App 和不在的角色停在對的上一層", async () => {
    const config = { globalDefaults: { apiConfigId: "a" }, appDefaults: { chat: { worldBookIds: ["甲"] } }, characterBindings: [{ characterId: "c", defaults: { worldBookIds: ["乙"] }, appOverrides: { chat: { worldBookIds: ["甲"] } } }] };
    const at = async (place?: { characterId?: string; appId?: string }) => { const page = await rules(config, { place }); return { page, text: page.text(), leaves: page.leaves() }; };
    const person = await at({ characterId: "c" });
    assert.match(person.text, /這個角色的預設/); assert.match(person.text, /乙/); assert.ok(person.leaves);
    // 再往裡走一層，返回先回他的設定，再返回才離開
    person.page.named(`${types.CONTENT_APP_LABELS.chat} App 設定`)!.props.onClick(); person.page.draw(); assert.equal(person.page.leaves(), false);
    person.page.back(); person.page.draw(); assert.match(person.page.text(), /這個角色的預設/); assert.ok(person.page.leaves());
    const app = await at({ characterId: "c", appId: "chat" });
    assert.match(app.text, /清除這個角色在此 App 的專屬設定/); assert.ok(app.leaves);
    const everyone = await at({ appId: "chat" });
    assert.match(everyone.text, /清除這個 App 的專屬設定/); assert.ok(everyone.leaves);
    assert.match((await at({})).text, /全域預設/);
    assert.match((await at({ characterId: "c", appId: "custom_app:gone" })).text, /這個角色的預設/);
    assert.match((await at({ characterId: "gone", appId: "chat" })).text, /為角色單獨設定/);
    // 平常打開照舊停在全域
    assert.match((await at()).text, /為角色單獨設定/);
});
