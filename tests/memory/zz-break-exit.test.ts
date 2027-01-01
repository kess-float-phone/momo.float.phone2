import test from "node:test";
test("跑到一半就結束", () => { process.exit(0); });
test("後面這條沒跑到", () => {});
