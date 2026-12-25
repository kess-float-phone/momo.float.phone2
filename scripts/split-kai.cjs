// 共創「他寫的字」用的繁體楷體：全字庫正楷體（TW-Kai，OFL 1.1）切小段，用到哪些字才下載哪一段。
// 用法：在裝了 subset-font 的資料夾執行 NODE_PATH=<該資料夾>/node_modules node scripts/split-kai.cjs <TW-Kai-98_1.ttf>
const fs = require("fs"), path = require("path");
const subsetFont = require("subset-font");
const R = path.join(__dirname, "..") + "/", D = R + "public/fonts/kai/";
const src = fs.readFileSync(process.argv[2]);
const parse = (s) => s.split(",").flatMap((r) => { const [a, b] = r.trim().slice(2).split("-").map((x) => parseInt(x, 16)); return Array.from({ length: (b ?? a) - a + 1 }, (_, i) => a + i); });
(async () => {
  // Big5 常用字（A440–C67E）；分段沿用 atelier-tc.css，罕用字退回明體
  const dec = new TextDecoder("big5"), need = new Set();
  for (let h = 0xa4; h <= 0xc6; h++) for (let l = 0x40; l <= 0xfe; l++) {
    if ((l > 0x7e && l < 0xa1) || (h === 0xc6 && l > 0x7e)) continue;
    const c = dec.decode(new Uint8Array([h, l]));
    if (c.length === 1 && c !== "�") need.add(c.codePointAt(0));
  }
  const css = fs.readFileSync(R + "styles/atelier-tc.css", "utf8");
  const all = [...css.matchAll(/font-family: "Float Sans TC";\s*src: url\("[^"]*sans-(\d+)\.woff2"\)[\s\S]*?unicode-range: ([^;]+);/g)].map((m) => ({ n: m[1], range: m[2].trim(), cps: parse(m[2]) }));
  const use = all.filter((f) => f.n === "000" || f.cps.some((c) => need.has(c)));
  fs.mkdirSync(D, { recursive: true });
  const punct = "U+3001-3002,U+3008-3011,U+2014,U+2018-2019,U+201C-201D,U+2026,U+FF01,U+FF08-FF09,U+FF0C,U+FF1A-FF1B,U+FF1F";
  let out = "/* 楷體：共創裡他寫的字。scripts/split-kai.cjs 產生。全字庫正楷體，SIL OFL 1.1，出處和授權在 public/fonts/kai。 */\n", total = 0, max = 0;
  for (const f of [{ n: "punct", range: punct, cps: parse(punct) }, ...use]) {
    const buf = await subsetFont(src, String.fromCodePoint(...f.cps), { targetFormat: "woff2" });
    fs.writeFileSync(`${D}kai-${f.n}.woff2`, buf); total += buf.length; max = Math.max(max, buf.length);
    out += `@font-face {\n  font-family: "Float Kai TC";\n  src: url("/fonts/kai/kai-${f.n}.woff2") format("woff2");\n  font-display: swap;\n  unicode-range: ${f.range};\n}\n`;
  }
  fs.writeFileSync(R + "styles/kai-tc.css", out);
  const cov = new Set(use.flatMap((f) => f.cps));
  console.log(use.length + 1, "段", (total / 1048576).toFixed(2), "MB 最大", max, "常用字", [...need].filter((c) => cov.has(c)).length + "/" + need.size);
})();
