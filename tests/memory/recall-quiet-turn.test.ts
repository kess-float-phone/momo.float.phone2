// 「嗯」「晚安」這種沒有線索的短句：少帶舊事。短句是在回問題、約定，或她前面在難過：照一般條數，拿前一兩句一起找。
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { readQuietTurn } from "../../lib/memory-quiet-turn";
import { saveApiConfigs, loadApiConfigs, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";

type Line = { role: "user" | "assistant"; content: string; mediaType?: string; isRetracted?: boolean };
const DAY = 86_400_000;
const talk = (...texts: string[]): Line[] => texts.map(text => ({ role: text.startsWith("他：") ? "assistant" : "user", content: text.replace(/^[他她]：/, "") }));
const kindOf = (...texts: string[]) => readQuietTurn(talk(...texts)).kind;

async function fill(id: string, count = 40) {
    for (let i = 0; i < count; i++) await put(id, `${id}_m${i}`, `第${i}次一起走河堤，數到第${i}盞燈`, { createdAt: new Date(Date.now() - (i + 5) * DAY).toISOString() });
}
const ask = (id: string, history: Line[], answeringNow = true) => retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history, answeringNow });

test("沒有線索：嗯、晚安、好、哈哈、喔喔、早安、ok，連傳兩則也一樣", () => {
    for (const text of ["嗯", "嗯嗯", "晚安", "好", "好喔～", "哈哈哈", "喔喔", "早安", "OK", "嗯…", "掰掰", "我先睡了", "笑死", "好的 晚安"])
        assert.equal(kindOf("她：剛洗好澡", "他：頭髮吹乾再躺", `她：${text}`), "quiet", text);
    assert.equal(kindOf("他：頭髮吹乾再躺", "她：嗯嗯", "她：晚安"), "quiet");
    assert.equal(kindOf("他：晚安，好夢，明天見", "她：晚安"), "quiet", "道別不算約定");
});

test("短句是在回他的問題、剛約好的事、她前面在難過：不算沒有線索", () => {
    assert.equal(kindOf("他：那明天七點可以嗎", "她：嗯"), "answering");
    assert.equal(kindOf("他：你想吃麵還是飯", "她：好"), "answering");
    assert.equal(kindOf("他：我週六去接你", "她：好"), "answering");
    assert.equal(kindOf("她：週六一起去看展", "他：好，票我買", "她：嗯嗯"), "answering", "她提的約");
    assert.equal(kindOf("她：我又搞砸了", "他：先喝口水", "她：嗯"), "answering");
    assert.equal(kindOf("她：今天好想哭", "他：我在", "她：嗯", "他：靠過來", "她：嗯"), "answering", "隔了幾句也算");
    assert.equal(kindOf("她：你昨天那樣說我很生氣", "他：是我不好", "她：早"), "answering");
});

test("拿不準的當作有線索", () => {
    for (const text of ["嗯，小滿呢", "好累", "真的嗎", "沒事", "隨便", "你還記得嗎", "昨天", "晚安，我想你了", "想你", "嗯？"]) assert.equal(kindOf("他：頭髮吹乾再躺", `她：${text}`), "normal", text);
    assert.equal(readQuietTurn([{ role: "assistant", content: "x", mediaType: "image" }, { role: "user", content: "嗯" }]).kind, "normal", "他剛傳圖");
    assert.equal(readQuietTurn([{ role: "user", content: "圖", mediaType: "image" }, { role: "user", content: "嗯" }]).kind, "normal", "她剛傳圖");
    assert.equal(kindOf("她：嗯", "他：頭髮吹乾"), "normal", "最後說話的不是她");
    assert.equal(readQuietTurn([]).kind, "normal");
});

test("沒有線索最多 3 條；沒說正在回她、或問到以前的事都照舊 20 條", async () => {
    const { id } = newChar(); await fill(id);
    const quiet = talk("她：剛洗好澡", "他：頭髮吹乾再躺", "她：嗯");
    assert.equal((await ask(id, quiet)).length, 3);
    assert.equal((await ask(id, quiet, false)).length, 20, "先備好的、他先開口的不少帶");
    assert.equal((await ask(id, talk("她：還記得河堤嗎"))).length, 20);
    assert.equal((await ask(id, talk("他：那週六去河堤可以嗎", "她：嗯"))).length, 20);
});

test("剛約好的事排前面；便利貼和核心記憶照舊、不占這 3 條", async () => {
    const { id } = newChar(); await fill(id);
    await put(id, "date", "跟小滿約好下個月去看海", { category: "promise", createdAt: new Date(Date.now() - 2 * DAY).toISOString() });
    await put(id, "new1", "小滿換了新的桌燈", { createdAt: new Date(Date.now() - DAY).toISOString() });
    await put(id, "new2", "小滿吃了三碗飯", { createdAt: new Date(Date.now() - DAY).toISOString() });
    await put(id, "new3", "小滿把陽台洗乾淨", { createdAt: new Date(Date.now() - DAY).toISOString() });
    await put(id, "pin", "小滿週五考試", { metadata: { pinnedUntil: new Date(Date.now() + 3 * DAY).toISOString() } });
    await put(id, "core", "我們在一起了", { type: "core" });
    const quiet = talk("他：頭髮吹乾再躺", "她：晚安");
    const got = await ask(id, quiet);
    assert.equal(got.length, 3);
    assert.equal(got[0].id, "date");
    const core = (await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig())).map(entry => entry.content).join("\n");
    assert.match(core, /週五考試/); assert.match(core, /在一起/);
    // 核心那邊放不下的便利貼照帶，不算在 3 條裡
    const tight = await retrieveMemoriesForPrompt(id, "", { ...loadMemoryConfig(), coreMemoryTokenBudget: 5 }, { history: quiet, answeringNow: true });
    assert.ok(tight.some(entry => entry.id === "pin")); assert.equal(tight.length, 4);
});

test("短句在回約定：拿前一句去找，找得到那件事", async () => {
    const { id } = newChar(); await fill(id);
    await put(id, "cat", "小滿說貓毛會沾滿她的黑外套", { tags: ["貓毛"], createdAt: new Date(Date.now() - 300 * DAY).toISOString() });
    const history = talk("他：那明天帶你去有貓毛的那家店可以嗎", "她：嗯");
    assert.ok(!(await ask(id, history, false)).some(entry => entry.id === "cat"), "照原本的只看「嗯」，找不到");
    assert.ok((await ask(id, history)).some(entry => entry.id === "cat"));
});

test("有向量也一樣，而且沒有線索時不算向量", async () => {
    const { id } = newChar(); await fill(id);
    for (const entry of await loadMemoryEntries(id)) await put(id, entry.id, entry.content, { ...entry, embedding: [1, 0] });
    saveApiConfigs([...loadApiConfigs(), { id: "vec", name: "v", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as never);
    const binding = loadBindingConfig() as { embeddingApiConfigId?: string };
    binding.embeddingApiConfigId = "vec"; saveBindingConfig(binding as never);
    const fetchBefore = globalThis.fetch; let asked = 0;
    globalThis.fetch = (async (_url: string, init: { body: string }) => { asked++; const input = [JSON.parse(init.body).input].flat(); return new Response(JSON.stringify({ data: input.map((_: string, index: number) => ({ index, embedding: [1, 0] })) }), { status: 200 }); }) as never;
    try {
        assert.equal((await ask(id, talk("他：頭髮吹乾再躺", "她：嗯"))).length, 3);
        assert.equal(asked, 0);
        assert.equal((await ask(id, talk("他：那明天七點可以嗎", "她：嗯"))).length, 20);
        assert.equal(asked, 1);
    } finally { globalThis.fetch = fetchBefore; delete binding.embeddingApiConfigId; saveBindingConfig(binding as never); }
});
