import { test } from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  parseDocxWorldBook,
  splitDocxIntoEntries,
  guessDocxKeys,
  mergeDraftWithPrevious,
  draftsToWorldBookEntries,
  convertDraftToTraditional,
  isDocxFile,
  type DocxParagraph,
} from "../../lib/worldbook-docx";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text: string, opts: { style?: string; bold?: boolean } = {}) =>
  `<w:p>${opts.style ? `<w:pPr><w:pStyle w:val="${opts.style}"/></w:pPr>` : ""}<w:r>${opts.bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

async function makeDocx(body: string, styles = ""): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("word/document.xml", `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
  if (styles) zip.file("word/styles.xml", `<?xml version="1.0"?><w:styles ${W}>${styles}</w:styles>`);
  return zip.generateAsync({ type: "uint8array" });
}

test("標題樣式（中文 Word 的編號樣式）拆成條目，單次的大標題當書名", async () => {
  const styles = `<w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/></w:style><w:style w:type="paragraph" w:styleId="2"><w:name w:val="heading 2"/></w:style>`;
  const body = [
    para("星港設定集", { style: "1" }),
    para("林曳（阿曳）", { style: "2" }),
    para("姓名：林曳"),
    para("外號：小林、曳哥"),
    para("星港船長，話少。"),
    para("星港", { style: "2" }),
    para("海上的城市，夜裡燈火通明。"),
    para("年表 &amp; 大事", { style: "2" }),
    para("第一年：建港。"),
  ].join("");
  const draft = await parseDocxWorldBook(await makeDocx(body, styles), "檔名.docx");
  assert.equal(draft.name, "星港設定集");
  assert.equal(draft.entries.length, 3);
  assert.equal(draft.entries[0].title, "林曳（阿曳）");
  assert.match(draft.entries[0].content, /星港船長/);
  const keys = draft.entries[0].keys.split(", ");
  for (const k of ["林曳", "阿曳", "小林", "曳哥"]) assert.ok(keys.includes(k), k);
  assert.equal(draft.entries[2].title, "年表 & 大事");
});

test("沒有標題樣式：粗體短行、【】、分隔線也能拆", () => {
  const ps: DocxParagraph[] = [
    { text: "這份世界書的說明。" },
    { text: "【沈家】" },
    { text: "城東的大戶。" },
    { text: "夏以晝", bold: true },
    { text: "沈家的養子。" },
    { text: "———" },
    { text: "補一段沒有標題的內容。" },
  ];
  const d = splitDocxIntoEntries(ps, "fallback");
  assert.equal(d.name, "fallback");
  assert.deepEqual(d.entries.map(e => e.title), ["這份世界書的說明。", "沈家", "夏以晝", "補一段沒有標題的內容。"]);
  assert.equal(d.entries[1].keys, "沈家");
});

test("完全沒有結構：整份一條，不會丟內容", () => {
  const d = splitDocxIntoEntries([{ text: "第一段很長的句子，結尾有句號。" }, { text: "第二段。" }], "我的書");
  assert.equal(d.entries.length, 1);
  assert.match(d.entries[0].content, /第二段/);
});

test("關鍵字：去掉編號與泛用標題", () => {
  assert.deepEqual(guessDocxKeys("一、世界觀", ""), ["世界觀"]);
  assert.deepEqual(guessDocxKeys("前言", ""), []);
  assert.deepEqual(guessDocxKeys("## 夏以晝 / 小晝", ""), ["夏以晝", "小晝"]);
});

test("併入上一條、轉成正式條目", () => {
  const d = splitDocxIntoEntries([
    { text: "甲", headingLevel: 1 }, { text: "甲的內容" },
    { text: "乙", headingLevel: 1 }, { text: "乙的內容" },
  ], "x");
  const merged = mergeDraftWithPrevious(d.entries, 1);
  assert.equal(merged.length, 1);
  assert.match(merged[0].content, /甲的內容\n\n乙\n乙的內容/);
  assert.equal(merged[0].keys, "甲, 乙");
  const entries = draftsToWorldBookEntries(merged);
  assert.equal(entries[0].key, "甲,乙");
  assert.equal(entries[0].comment, "甲");
  assert.equal(entries[0].disable, false);
  assert.equal(entries[0].position, 4);
});

test("簡體一鍵轉繁（台灣用詞）", async () => {
  const { draft, changed } = await convertDraftToTraditional({ name: "软件设定", entries: [{ id: "a", title: "简介", keys: "鼠标", content: "这是网络世界。", constant: false }] });
  assert.equal(changed, true);
  assert.equal(draft.name, "軟體設定");
  assert.equal(draft.entries[0].keys, "滑鼠");
  assert.match(draft.entries[0].content, /這是網路世界/);
});

test("判斷 docx 檔", () => {
  assert.ok(isDocxFile({ name: "世界書.DOCX" }));
  assert.ok(!isDocxFile({ name: "a.json" }));
});
