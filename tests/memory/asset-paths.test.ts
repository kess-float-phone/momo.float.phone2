// 程式裡寫死的圖片、字型、模型路徑都要真的有檔案（簡轉繁曾把檔名一起改掉）
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

test("含中文的素材路徑都找得到檔案", () => {
    const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "components", "lib", "app", "styles"], { encoding: "utf8", maxBuffer: 1e8 })
        .split("\n").filter(file => /\.(tsx?|css)$/.test(file) && !file.includes("legacy-model-urls") && existsSync(file));
    const missing: string[] = [];
    for (const file of files) {
        const source = readFileSync(file, "utf8").replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
        for (const match of source.matchAll(/["'`(](\/[^"'`()\s$]+\.(?:png|jpe?g|webp|gif|svg|woff2?|ttf|otf|mp3|glb))/g)) {
            if (/[^\x00-\x7f]/.test(match[1]) && !existsSync(`public${match[1]}`)) missing.push(`${file} ${match[1]}`);
        }
    }
    assert.deepEqual(missing, []);
});
