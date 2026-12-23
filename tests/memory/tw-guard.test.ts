// 台灣繁體守門：自有原始碼不能再冒出簡體字串或 OpenCC 誤譯詞（引數、許可權、繫結…）。
// 規則與允許清單見 scripts/qa/simplified-scan.cjs、scripts/qa/simplified-allowlist.json。
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const scanner = require("../../scripts/qa/simplified-scan.cjs") as {
    scan: () => { hits: Hit[]; files: number };
    vocab: () => { safe: Hit[] };
    hasSimplified: (text: string) => boolean;
    suggest: (text: string) => string;
    scanSource: (file: string, source: string) => (Hit & { paired: boolean })[];
};
type Hit = { file: string; line: number; text: string; suggestion: string };

const show = (hits: Hit[]) => hits.slice(0, 20).map((h) => `${h.file}:${h.line} ${JSON.stringify(h.text.slice(0, 60))} → ${JSON.stringify(h.suggestion.slice(0, 60))}`).join("\n");

test("自有原始碼沒有允許清單外的簡體字串", () => {
    const res = scanner.scan();
    assert.ok(res.files > 100, "掃描範圍不對，檔案太少");
    assert.equal(res.hits.length, 0, `有新的簡體字串（npm run check:tw 看完整清單）：\n${show(res.hits)}`);
});

test("自有原始碼沒有 OpenCC 誤譯詞", () => {
    const res = scanner.vocab();
    assert.equal(res.safe.length, 0, `有誤譯詞：\n${show(res.safe)}`);
});

test("判定：簡體算、台灣通用寫法不算", () => {
    assert.equal(scanner.hasSimplified("音乐"), true);
    assert.equal(scanner.hasSimplified("设置"), true);
    for (const ok of ["台灣", "了解", "只影響這個角色", "子時、丑時", "背景干擾", "裡面", "游標", "發布"]) {
        assert.equal(scanner.hasSimplified(ok), false, ok);
    }
    assert.equal(scanner.suggest("带参数的动作，权限，绑定"), "帶參數的動作，權限，綁定");
    assert.equal(scanner.suggest("台灯"), "台燈");
});

test("簡繁並列的解析詞自動放行，單獨的簡體要抓", () => {
    const src = [
        'const a = ["生氣", "生气"];',
        'const re = /(?:發起了|发起了)通話/;',
        'const label = "\\u97F3\\u4E50";',
        "const ui = <div>设置</div>;",
    ].join("\n");
    const hits = scanner.scanSource("x.tsx", src);
    const byText = Object.fromEntries(hits.map((h) => [h.text, h.paired]));
    assert.equal(byText["生气"], true);
    assert.equal(byText["/(?:發起了|发起了)通話/"], true);
    assert.equal(byText["音乐"], false, "\\u 跳脫的簡體也要抓");
    assert.equal(byText["设置"], false);
});

test("「發布」不寫成 OpenCC 誤譯的「釋出」「髮布」", () => {
    const s = scanner as unknown as {
        fixVocab: (text: string) => string;
        scanVocab: (file: string, source: string) => { text: string; suggestion: string }[];
    };
    assert.equal(scanner.suggest("已发布的游戏"), "已發布的遊戲");
    assert.equal(s.fixVocab("已釋出"), "已發布");
    assert.equal(s.fixVocab("保留髮布關聯"), "保留發布關聯");
    const hits = s.scanVocab("x.tsx", 'const ui = <button>釋出</button>;\n// 註解裡的釋出不算\nconst t = "遊戲已釋出";');
    assert.deepEqual(hits.map((h) => h.suggestion), ["發布", "遊戲已發布"]);
});
