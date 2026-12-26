import assert from "node:assert/strict";
import test from "node:test";
import { chatPhotoArtAllowed, chatRoomArtAllowed, cloudMarks, muteBeautyPackChat, ownLookCss } from "../../lib/chat-room-art";

const PACK = `/* float 自動主題美化包 v1.2.8 */
html[data-float-dark~="chat"] .chat-room-wrapper .chat-input-bar { background: #000 !important; }
@media (prefers-color-scheme: dark) { html[data-float-theme="dark"][data-float-dark] .chat-sys-msg { color: #8e8e93 !important; } }
html.float-dark-spacer-on .chat-app .page-shell > .page-body::after { background: none; }`;

test("美化包留下的樣式不算自己設的，天空照套", () => {
  assert.equal(chatRoomArtAllowed(PACK), true);
  assert.doesNotMatch(ownLookCss(PACK), /background|color/);
});

test("自己寫的顏色、底圖優先，混在美化包樣式裡也認得出來", () => {
  assert.equal(chatRoomArtAllowed(".chat-bubble-role-user { background: #b9f0c4; }"), false);
  assert.equal(chatRoomArtAllowed(`${PACK}\n.page-body { background-image: url(a.png); }`), false);
  assert.equal(chatRoomArtAllowed(":root { --c-bubble-self: #fff; }"), false);
  assert.equal(chatRoomArtAllowed(".chat-bubble-role-user { font-size: 18px; }"), true);
  assert.equal(chatRoomArtAllowed("/* background: red */"), true);
});

test("全域樣式要碰到聊天室才算", () => {
  const run = (css: string) => {
    const old = globalThis.document;
    Object.assign(globalThis, { document: { querySelectorAll: () => [{ textContent: css }] } });
    try { return chatRoomArtAllowed(""); } finally { Object.assign(globalThis, { document: old }); }
  };
  assert.equal(run(PACK), true);
  assert.equal(run(".widget { background: red; }"), true);
  assert.equal(run(".chat-room-wrapper { background: red; }"), false);
  assert.equal(run(":root { --c-text: #333; }"), false);
});

test("天空聊天室開著時美化包的聊天樣式停手，離開放回去", () => {
  let value: string | null = "chat moments desktop";
  let changed = () => {};
  const root = { getAttribute: () => value, setAttribute: (_: string, next: string) => { value = next; } } as unknown as HTMLElement;
  const old = globalThis.MutationObserver;
  Object.assign(globalThis, { MutationObserver: class { constructor(run: () => void) { changed = run; } observe() {} disconnect() { changed = () => {}; } } });
  try {
    const restore = muteBeautyPackChat(root);
    assert.equal(value, "moments desktop");
    value = "chat desktop";
    changed();
    assert.equal(value, "desktop");
    restore();
    assert.equal(value, "chat desktop");
    // 沒裝美化包、或是 Float 自己的深色：不動
    for (const plain of [null, "app"]) {
      value = plain;
      muteBeautyPackChat(root)();
      assert.equal(value, plain);
    }
  } finally { Object.assign(globalThis, { MutationObserver: old }); }
});

test("訊息過地平線：時間先換，再來泡泡，名字最後", () => {
  assert.equal(cloudMarks(100, 200, 371), "");
  assert.equal(cloudMarks(300, 400, 371), "note cross dawn hot");
  assert.equal(cloudMarks(340, 440, 371), "note glass cross dawn hot");
  assert.equal(cloudMarks(366, 440, 371), "note glass name cross hot");
  assert.equal(cloudMarks(400, 500, 371), "note glass name haze");
});

test("動效只給接在最後的新訊息，載入舊訊息和串流換成正式訊息時不動", async () => {
  const { freshRows } = await import("../../lib/chat-room-motion");
  type Row = { kind: string; nextElementSibling: Row | null; matches: () => boolean; querySelector: (selector: string) => object | null };
  const row = (kind: "message" | "stream" | "date"): Row => ({
    kind, nextElementSibling: null, matches: () => false,
    querySelector: (selector) => (selector.includes(":not([id])") ? kind === "stream" : kind === "message") ? {} : null,
  });
  const chain = (...rows: Row[]) => { rows.forEach((item, i) => { item.nextElementSibling = rows[i + 1] ?? null; }); return rows; };
  const run = (added: Row[], removed: Row[] = []) => freshRows(added as never[], removed as never[]).length;

  const [old, fresh] = chain(row("message"), row("message"), row("date"));
  assert.equal(run([fresh]), 1);
  assert.equal(run([old]), 0, "插在前面的是舊訊息");
  assert.equal(run([fresh], [row("message")]), 1, "上面的舊訊息收掉不影響");
  assert.equal(run([fresh], [row("stream")]), 0, "串流預覽換成正式訊息");
  assert.equal(run(chain(row("message"), row("message"), row("message"), row("message"))), 0, "一次一整批是載入");
});

test("夜空只有地平線上緣亮：壓在那一條的時間、名字另外標記", () => {
  assert.equal(cloudMarks(280, 360, 371), "dusk hot");
  assert.equal(cloudMarks(330, 460, 371), "note glass cross dawn hot");
  assert.equal(cloudMarks(100, 200, 371), "");
});

test("夜空的淡玻璃：越靠近地平線補得越厚，離開就回到 12% 白", () => {
  const level = (top: number, scale = 1) => cloudMarks(top, top + 34, 371, 12, scale).split(" ").find((mark) => ["haze", "bright", "hot"].includes(mark)) ?? "";
  assert.deepEqual([120, 210, 230, 280, 310, 350, 382, 390, 490, 510].map((top) => level(top)), ["", "", "haze", "bright", "hot", "hot", "bright", "haze", "haze", ""]);
  // 底圖放大時，亮的那一段跟著變寬
  assert.equal(level(210, 1.2), "haze");
});

test("自己放了背景圖：沒寫別的樣式才套新版面，只改字級也照舊", () => {
    assert.equal(chatPhotoArtAllowed(""), true);
    assert.equal(chatPhotoArtAllowed("/* .chat-bubble-role-user { font-size: 18px } */"), true);
    assert.equal(chatPhotoArtAllowed(".chat-bubble-role-user { font-size: 18px }"), false);
    assert.equal(chatPhotoArtAllowed(".chat-bubble-role-user { background: #95ec69 }"), false);
    assert.equal(chatPhotoArtAllowed(":root { --c-bubble-self: #95ec69 }"), false);
});
