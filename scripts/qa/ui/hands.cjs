// 操作驗收用的手：真的用手指點（touchscreen），點在那顆的正中間；被別的東西蓋住就點不到、算失敗，不用 click() 繞過去。
const HIT = `e => { const r = e.getBoundingClientRect(); return { x: Math.min(innerWidth - 2, Math.max(1, r.left + r.width / 2)), y: Math.min(innerHeight - 2, Math.max(1, r.top + r.height / 2)) }; }`;
module.exports = (page, { open, reload }) => {
  const wait = ms => page().waitForTimeout(ms), run = (f, arg) => page().evaluate(f, arg);
  const tap = async (x, y, ms = 500) => { await page().touchscreen.tap(x, y); await wait(ms); };
  const spot = (pick, arg) => page().evaluate(([code, hit, value]) => { const el = (0, eval)(code)(value); return el ? (0, eval)(hit)(el) : null; }, [pick, HIT, arg]);
  const touch = async text => { const at = await spot("t => window.__ui.find(t)", text); if (at) await tap(at.x, at.y, 0); return Boolean(at); };
  /** 看得到、沒被蓋住、能按的開關，從上到下；同名的加編號 */
  const SWITCHES = `() => { const seen = {}; return [...document.querySelectorAll('[role="switch"]')].filter(e => !e.disabled && e.getBoundingClientRect().width).map(e => { let row = e; while (row.parentElement && row.parentElement.querySelectorAll('[role="switch"]').length === 1) row = row.parentElement; const said = (window.__ui.name(e) || row.innerText.split("\\n")[0]).slice(0, 30); seen[said] = (seen[said] ?? 0) + 1; return [seen[said] > 1 ? said + "#" + seen[said] : said, e]; }); }`;
  return {
    touch, tap, reload, wait,
    /** 驗收平常關著動態量；要看動畫的那幾條自己打開，量完關回去 */
    motion: on => page().emulateMedia({ reducedMotion: on ? "no-preference" : "reduce" }),
    count: sel => run(q => document.querySelectorAll(q).length, sel),
    roomTop: state => run(s => window.__ui.roomTop(s), state),
    open: async (id, where) => { const miss = await open(id, where); if (miss) throw new Error(miss); },
    press: async text => { for (let i = 0; i < 5; i++) { if (await touch(text)) return wait(500); await wait(300); } throw new Error(`點不到「${text}」（沒有，或被別的東西蓋住）`); },
    sees: sel => run(q => window.__ui.visible(q).length > 0, sel),
    text: sel => run(q => document.querySelector(q)?.innerText ?? "", sel),
    menus: () => run(() => [...document.querySelectorAll(".ui-row-menu")].map(e => e.getAttribute("aria-label")).filter(t => t?.endsWith(" 的選單"))),
    confirm: async () => { const at = await spot("() => { const all = [...document.querySelectorAll('.modal-dialog button')], b = all.find(x => x.className.includes('danger')) ?? all.at(-1); return b && window.__ui.onTop(b) ? b : null; }"); if (!at) throw new Error("確認那顆點不到"); await tap(at.x, at.y, 700); },
    type: async (from, to) => { const box = await page().evaluateHandle(v => [...document.querySelectorAll("input,textarea")].find(e => e.value === v), from); if (!box.asElement()) return false; await box.asElement().tap(); await box.asElement().fill(to); await wait(200); return true; },
    switches: () => page().evaluate(code => Object.fromEntries((0, eval)(code)().map(([said, e]) => [said, e.getAttribute("aria-checked")])), SWITCHES),
    flip: async key => { const at = await spot(`k => { const el = (${SWITCHES})().find(([said]) => said === k)?.[1]; if (!el) return null; window.__ui.reveal(el); return window.__ui.onTop(el) ? el : null; }`, key); if (!at) throw new Error(`開關「${key}」點不到（沒有，或被別的東西蓋住）`); await tap(at.x, at.y, 350); },
  };
};
