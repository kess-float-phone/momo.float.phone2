import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import {
    addBuiltinVnScene, checkVnSceneName, deleteVnScene, findAddedBuiltinScene, findVnScene, getVnSceneLayout,
    getVnSceneNames, loadVnScenes, renameVnScene, resolveVnAssetMap, updateVnSceneLayout,
} from "../../lib/vn-asset-storage";
import { VN_BUILTIN_SCENES, getVnBuiltinUrl } from "../../lib/vn-builtin-scenes";
import { getThemeAssetDataUrl, writeThemeAssetRecords } from "../../lib/theme-storage";
import { buildSingleSourcePayload, getBackupModules, type BackupOptions } from "../../lib/data-management/backup";
import { importSource } from "../../lib/data-management/idb";
import { generateVnCompletion } from "../../lib/vn-engine";
import { kvGet, kvSet } from "../../lib/kv-db";

const KEY = "ai_phone_vn_scenes_v1";
const CAFE = "builtin:vn/cafe";
const PNG = "data:image/png;base64,AAAA";
const own = { id: "vn_scene_old", characterId: "", name: "河堤", assetId: "vn_scene_old-asset", layout: { scale: 120 } };
const put = (scenes: unknown[]) => kvSet(KEY, JSON.stringify(scenes));

async function putOwn() {
    await writeThemeAssetRecords([{ id: own.assetId, type: "vn_scene", mimeType: "image/png", dataUrl: PNG, updatedAt: "2026-01-01" }]);
    put([own]);
}

test("清單：名稱不重複，大圖和縮圖都有檔案，資料夾裡的圖也都在清單上", () => {
    assert.equal(new Set(VN_BUILTIN_SCENES.map(s => s.name)).size, VN_BUILTIN_SCENES.length);
    for (const scene of VN_BUILTIN_SCENES) {
        assert.ok(existsSync(`public${scene.thumb}`), scene.thumb);
        assert.ok(existsSync(`public${getVnBuiltinUrl(scene.assetId)}`), scene.assetId);
    }
    assert.equal(readdirSync("public/art/vn").filter(name => name.endsWith(".webp")).length, VN_BUILTIN_SCENES.length);
});

test("加入：只存代號；再點不重複；歸屬跟上傳一樣；不影響別的角色", async () => {
    put([]);
    const scene = addBuiltinVnScene("a", CAFE)!;
    assert.deepEqual(loadVnScenes(), [{ id: scene.id, characterId: "a", name: "咖啡廳", assetId: CAFE }]);
    assert.equal(addBuiltinVnScene("a", CAFE), null);
    assert.equal(addBuiltinVnScene("", CAFE), null); // a 會看到兩張一樣的
    assert.ok(addBuiltinVnScene("b", CAFE));
    assert.equal(getVnSceneNames("a"), "咖啡廳");
    assert.equal(getVnSceneNames("c"), "暫無");
    // 同一個內建場景、不同角色各自調位置
    updateVnSceneLayout(loadVnScenes("b")[0].id, { scale: 150 });
    assert.deepEqual(getVnSceneLayout("咖啡廳", "a"), {});
    assert.deepEqual(getVnSceneLayout("咖啡廳", "b"), { scale: 150 });
    assert.equal(addBuiltinVnScene("", "builtin:vn/not-here"), null);
    assert.ok(addBuiltinVnScene("", "builtin:vn/seaside"));
    assert.equal(findAddedBuiltinScene(loadVnScenes(), "builtin:vn/seaside", "a")?.characterId, "");
});

test("同名要擋：換個名稱就加得進去", () => {
    put([{ ...own, name: "咖啡廳" }]);
    assert.equal(addBuiltinVnScene("a", CAFE), null);
    assert.equal(loadVnScenes().length, 1);
    const added = addBuiltinVnScene("a", CAFE, "街角咖啡")!;
    assert.equal(checkVnSceneName("a", "街角咖啡"), "taken");
    assert.equal(checkVnSceneName("b", "街角咖啡"), null);
    assert.equal(renameVnScene(added.id, " 咖啡廳 "), false);
    assert.equal(renameVnScene(added.id, "  "), false);
    assert.equal(loadVnScenes()[1].name, "街角咖啡");
});

test("改名：舊章節用舊名稱照樣有背景和位置；提示詞只給新名稱；自己上傳的也能改", async () => {
    await putOwn();
    const cafe = addBuiltinVnScene("", CAFE)!;
    assert.ok(renameVnScene(cafe.id, "街角咖啡"));
    assert.ok(renameVnScene(own.id, "夏天河堤"));
    assert.equal(getVnSceneNames("a"), "夏天河堤，街角咖啡");
    assert.deepEqual(await resolveVnAssetMap(["河堤", "夏天河堤", "咖啡廳", "街角咖啡", "沒有的"], "scene", "a"), {
        河堤: PNG, 夏天河堤: PNG, 咖啡廳: "/art/vn/cafe.webp", 街角咖啡: "/art/vn/cafe.webp",
    });
    assert.deepEqual(getVnSceneLayout("河堤", "a"), { scale: 120 });
    // 改回原名不留多餘的舊名稱；舊名稱給了別張就以現在叫這個名稱的為準
    assert.ok(renameVnScene(own.id, "河堤"));
    assert.deepEqual(loadVnScenes().find(s => s.id === own.id)?.aliases, ["夏天河堤"]);
    assert.equal(checkVnSceneName("", "咖啡廳"), "alias");
    const other = addBuiltinVnScene("", "builtin:vn/seaside", "咖啡廳")!;
    assert.equal(findVnScene(loadVnScenes(), "咖啡廳")?.id, other.id);
});

test("移除：內建的不碰圖庫，自己上傳的照舊刪圖", async () => {
    await putOwn();
    // 圖庫裡就算有同代號的東西也不能刪
    await writeThemeAssetRecords([{ id: CAFE, type: "vn_scene", mimeType: "image/png", dataUrl: PNG, updatedAt: "2026-01-01" }]);
    const cafe = addBuiltinVnScene("", CAFE)!;
    await deleteVnScene(cafe.id);
    assert.deepEqual(loadVnScenes(), [own]);
    assert.equal(await getThemeAssetDataUrl(CAFE), PNG);
    assert.equal(await getThemeAssetDataUrl(own.assetId), PNG);
    await deleteVnScene(own.id);
    assert.equal(await getThemeAssetDataUrl(own.assetId), null);
    assert.ok(addBuiltinVnScene("", CAFE), "移除後可以再加");
});

test("解析：不認得的代號、圖不見的舊場景都略過，其他照常", async () => {
    await putOwn();
    put([own, { ...own, id: "x", name: "未來的", assetId: "builtin:vn/future" }, { ...own, id: "y", name: "圖不見", assetId: "vn_scene_gone" }]);
    assert.deepEqual(await resolveVnAssetMap(["河堤", "未來的", "圖不見"], "scene", "a"), { 河堤: PNG });
});

test("舊資料：讀取、解析、位置跟以前一樣，沒動過就不改寫", async () => {
    await putOwn();
    const raw = kvGet(KEY);
    assert.deepEqual(await resolveVnAssetMap(["河堤"], "scene", "a"), { 河堤: PNG });
    assert.deepEqual(getVnSceneLayout("河堤", "a"), { scale: 120 });
    findAddedBuiltinScene(loadVnScenes(), CAFE, "a");
    assert.equal(kvGet(KEY), raw);
});

test("備份來回：代號、舊名稱、位置原樣回來，不多帶圖", async () => {
    await putOwn();
    const cafe = addBuiltinVnScene("a", CAFE)!;
    renameVnScene(cafe.id, "街角咖啡");
    updateVnSceneLayout(cafe.id, { scale: 130, x: 40 });
    const raw = kvGet(KEY)!;
    const dataModule = getBackupModules(["creative"])[0];
    const index = dataModule.sources.findIndex(source => source.type === "kv" && source.keys?.includes(KEY));
    for (const options of [{}, { excludeMedia: true }, { dynamicImageDays: 7 }] as BackupOptions[]) {
        const text = JSON.stringify((await buildSingleSourcePayload(dataModule, index, options)).payload);
        assert.ok(text.includes(CAFE));
        put([]);
        const result = await importSource(JSON.parse(text).sources[0], true, async () => null);
        assert.deepEqual(result.errors, []);
        assert.equal(kvGet(KEY), raw);
    }
    assert.deepEqual(await resolveVnAssetMap(["咖啡廳"], "scene", "a"), { 咖啡廳: "/art/vn/cafe.webp" });
});

test("模型引用內建場景：提示詞列出名稱，只送一次", async () => {
    const { id } = newChar();
    put([]);
    addBuiltinVnScene(id, CAFE);
    setModel(() => `<content><scene bg="咖啡廳">雨停了</scene></content>`);
    const result = await generateVnCompletion(id, []);
    assert.equal(calls.length, 1);
    assert.equal(result.frames[0].bg, "咖啡廳");
    assert.ok(!JSON.stringify(calls).includes("builtin:"));
});
