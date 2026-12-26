import assert from "node:assert/strict";
import test from "node:test";
import { muteBeautyPackChat } from "../../lib/chat-room-art";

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
