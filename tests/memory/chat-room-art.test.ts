import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { muteBeautyPackChat, trackRoomWidth } from "../../lib/chat-room-art";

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

test("聊天室寬度寫給泡泡用，寬度沒變就不重寫", () => {
  const writes: string[] = [];
  const room = { clientWidth: 402, style: { setProperty: (name: string, value: string) => writes.push(`${name}=${value}`) } };
  let resized = () => {};
  const old = globalThis.ResizeObserver;
  Object.assign(globalThis, { ResizeObserver: class { constructor(run: () => void) { resized = run; } observe() {} disconnect() {} } });
  try {
    const stop = trackRoomWidth(room as unknown as HTMLElement);
    resized();
    room.clientWidth = 0;
    resized();
    room.clientWidth = 360;
    resized();
    assert.deepEqual(writes, ["--room-width=402px", "--room-width=360px"]);
    stop();
  } finally { Object.assign(globalThis, { ResizeObserver: old }); }
});

// 手機上聊天室搬到 body 底下、不在 .chat-app 裡：只寫在 .chat-app 底下的樣式，手機上整條沒有
test("聊天室頂部的留白和外掛條不靠 .chat-app，只有一個地方算", () => {
  const css = readFileSync("styles/chat.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, at, body]) => ({ at: at.trim(), body }));
  const all = ["chat.css", "chat-own-art.css", "chat-room-art.css", "chat-photo-art.css"].map(f => readFileSync(`styles/${f}`, "utf8")).join("\n");
  assert.equal(rules.filter(r => /chat-room-wrapper[^,]*> \.page-body$/.test(r.at) && /padding-top:/.test(r.body)).length, 1);
  assert.equal(all.match(/--room-top:/g)?.length, 1);
  assert.ok(rules.some(r => r.at === ".chat-room-wrapper .chat-plugin-header" && /position: absolute/.test(r.body)));
  assert.ok(!rules.some(r => r.at.includes(".chat-app") && r.at.includes(".chat-plugin-header")));
});
