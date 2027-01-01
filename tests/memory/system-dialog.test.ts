// 系統介面的置中彈出框共用一種樣子；使用者有自己的配色或改過彈窗就照她的
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { usesSystemGlass } from "../../lib/home-glass";

test("系統介面才用；自己有配色、改過彈窗就不套", () => {
    for (const app of ["", undefined, "settings", "realworld", "characters", "theme", "resources", "calendar"]) assert.equal(usesSystemGlass(app, {}, ""), true, String(app));
    for (const app of ["chat", "dwelling", "letters", "diary"]) assert.equal(usesSystemGlass(app, {}, ""), false, String(app));
    assert.equal(usesSystemGlass("settings", { "--c-panel": "#fff" }, ""), false);
    assert.equal(usesSystemGlass("settings", { "--ui-motion": "off", "--c-panel": undefined }, ".chat-room { --c-panel: red }"), true, "只改聊天室的不算");
    for (const css of [":root { --c-text: #333 }", ".modal-dialog { background: pink }", '[data-ui="modal-dialog"] { border: 0 }']) assert.equal(usesSystemGlass("settings", {}, css), false, css);
});

test("樣式只寫在一份，排在各 App 後面、美化包前面", () => {
    const all = readFileSync("app/globals.css", "utf8");
    assert.ok(all.indexOf("home-glass.css") < all.indexOf("system-dialog.css") && all.indexOf("system-dialog.css") < all.indexOf("theme-pack.css"));
});

test("刪內建條目說清楚後果和怎麼找回來", () => {
    assert.match(readFileSync("components/settings/preset-manager.tsx", "utf8"), /isFactoryEntry\(confirmDeleteEntry\)[\s\S]{0,60}不會再送這一段給他[\s\S]{0,40}重置預設/);
});
