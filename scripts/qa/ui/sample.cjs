// 照 TypeScript 型別自動做假資料：查手機 23 個 App、在場、購物這種欄位很多的，型別改了假資料會跟著改，不用手抄。
// 同一層的第 i 筆 id 都是 i0、i1…，所以 albumId、threadId 這種欄位一定指得到東西。只有假名字。
const path = require("node:path"), ts = require("typescript");
const ROOT = path.resolve(__dirname, "..", "..", "..");
const LONG = "他把杯子放回桌上，停了一下，才把剩下的話打完。窗外的雨下得很慢，像有人在遠處翻一本舊書。";
const WORDS = [
  [/(^|[a-z])(id|ids)$/i, i => `i${i}`], [/(url|avatar|image|cover|photo)$/i, () => undefined], [/(createdAt|updatedAt|generatedAt|timestamp|paidAt|At)$/, (i, now) => new Date(now - i * 36e5).toISOString()],
  [/(date)$/i, (i, now) => new Date(now - i * 864e5).toISOString().slice(0, 10)], [/(time|when|dateLabel|updatedLabel|shotAtLabel)/i, i => ["14:20", "昨天", "12/28", "上週三"][i % 4]], [/duration/i, i => `3:0${i}`],
  [/(price|amount|balance|total|salary|fee)/i, i => `¥${[128, 46.5, 3980, 12][i % 4]}`], [/(percent|ratio)/i, i => `${40 + i}%`], [/count|number|views|likes|followers|score|rating|quantity/i, i => ["12", "3.4 萬", "128", "7"][i % 4]], [/icon|emoji/i, i => ["☕", "📷", "📚", "🌧️"][i % 4]],
  [/accent|color/i, i => ["#8899aa", "#b59a86", "#7f9c8a"][i % 3]], [/email|address/i, i => `someone${i}@example.com`], [/phone|masked/i, i => `•••• 00${i}1`], [/handle|username/i, i => `someone_${i}`],
  [/(body|content|detail|description|thought|summary|text|note|reason|context|lyrics|bio|persona|caption)/i, i => LONG.slice(0, [LONG.length, 16, 30, 8][i % 4])], [/(name|author|sender|merchant|from|to|owner)/i, i => ["阿樹", "很長名字的路人甲", "小舟", "Alexander"][i % 4]],
  [/(subtitle|preview|hint)/i, i => ["下雨天的散步紀錄", "晚點再說", "明天見"][i % 3]], [/(title|theme|headline)/i, i => ["雨季的清單", "一個很長很長、長到一定會折成兩行的標題", "散步", "週末"][i % 4]], [/(tag|category|label|kind|status|location|level|genre)/i, i => ["日常", "已完成", "散步", "工作"][i % 4]],
];
function samples(wanted, now = Date.now()) {
  const files = [...new Set(wanted.map(([file]) => path.join(ROOT, file)))], program = ts.createProgram(files, { strict: true, noEmit: true, skipLibCheck: true, baseUrl: ROOT, paths: { "@/*": ["./*"] }, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext }), types = program.getTypeChecker();
  const word = (key, i) => { const hit = WORDS.find(([re]) => re.test(key)); return hit ? hit[1](i, now) : ["散步", "很長名字的路人甲", "下雨了"][i % 3]; };
  const make = (type, key, i, depth) => {
    if (depth > 9) return undefined;
    if (type.isUnion()) { const all = type.types.filter(t => !(t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null))); if (!all.length) return null; if (all.every(t => t.flags & ts.TypeFlags.BooleanLiteral)) return i === 0; return make(all[i % all.length], key, i, depth); }
    if (type.isStringLiteral() || type.isNumberLiteral()) return type.value;
    if (type.flags & ts.TypeFlags.BooleanLike) return i === 0; if (type.flags & ts.TypeFlags.NumberLike) return 12 + i * 31; if (type.flags & ts.TypeFlags.StringLike) return word(key, i);
    if (types.isArrayType(type) || types.isTupleType(type)) { const [of] = types.getTypeArguments(type); return Array.from({ length: depth < 2 ? 4 : 3 }, (_, k) => make(of, key.replace(/s$/, ""), k, depth + 1)).filter(x => x !== undefined); }
    const fields = types.getPropertiesOfType(type); if (!fields.length || !(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return {};
    return Object.fromEntries(fields.map(f => [f.name, /error|failed|declined|canceled/i.test(f.name) ? undefined : make(types.getTypeOfSymbol(f), f.name, i, depth + 1)]).filter(([, v]) => v !== undefined));
  };
  return Object.fromEntries(wanted.map(([file, name, as = name]) => { const source = program.getSourceFile(path.join(ROOT, file)), found = types.getExportsOfModule(types.getSymbolAtLocation(source)).find(s => s.name === name); if (!found) throw new Error(`${file} 沒有 ${name}`); return [as, make(types.getDeclaredTypeOfSymbol(found), name, 0, 0)]; }));
}
const PHONE = "notes messages browser photos chat assets shopping email takeout steam bilibili youtube reddit telegram douyin instagram x douban xiaohongshu weibo reading music phone".split(" ");
/** 假資料頁要的那一份；跟頁面一起放進 app/qa-preview/samples.json */
const all = now => samples([...PHONE.map(id => ["lib/checkphone-config.ts", `CheckPhone${id[0].toUpperCase()}${id.slice(1)}Payload`, id]), ["lib/interview-magazine-types.ts", "InterviewIssue", "issue"], ["lib/interview-magazine-types.ts", "InterviewDraft", "draft"], ["lib/shopping-types.ts", "ShoppingState", "shop"]], now);
module.exports = { samples, all, PHONE };
if (require.main === module) require("node:fs").writeFileSync(process.argv[2], JSON.stringify(all()));
