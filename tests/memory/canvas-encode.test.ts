// iPhone Safari 的 canvas 寫不出 webp：要改存 JPEG，不能存成大好幾倍的 PNG
import test from "node:test";
import assert from "node:assert/strict";
import { canvasToSmallBlob, canvasToSmallDataUrl, hasTransparentPixel } from "../../lib/canvas-encode";

const fakeCanvas = (alpha: number, supportsWebp: boolean) => {
    const pick = (type: string) => type === "image/webp" && !supportsWebp ? "image/png" : type;
    return {
        width: 1, height: 1,
        getContext: () => ({ getImageData: () => ({ data: [10, 20, 30, alpha] }) }),
        toDataURL: (type: string) => `data:${pick(type)};base64,x`,
        toBlob: (done: (blob: Blob) => void, type: string) => done(new Blob(["x"], { type: pick(type) })),
    } as unknown as HTMLCanvasElement;
};

test("寫得出 webp 就用 webp", async () => {
    assert.match(canvasToSmallDataUrl(fakeCanvas(255, true), 0.8), /^data:image\/webp/);
    assert.equal((await canvasToSmallBlob(fakeCanvas(255, true), 0.8))?.type, "image/webp");
});

test("寫不出 webp：不透明的用 JPEG，有透明的留 PNG", async () => {
    assert.match(canvasToSmallDataUrl(fakeCanvas(255, false), 0.8), /^data:image\/jpeg/);
    assert.match(canvasToSmallDataUrl(fakeCanvas(0, false), 0.8), /^data:image\/png/);
    assert.equal((await canvasToSmallBlob(fakeCanvas(255, false), 0.8))?.type, "image/jpeg");
    assert.equal((await canvasToSmallBlob(fakeCanvas(100, false), 0.8))?.type, "image/png");
});

test("只看透明度那一格", () => {
    assert.equal(hasTransparentPixel([0, 0, 0, 255, 0, 0, 0, 255]), false);
    assert.equal(hasTransparentPixel([255, 255, 255, 255, 255, 255, 255, 0]), true);
});
