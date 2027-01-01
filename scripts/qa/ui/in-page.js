// 在頁面裡跑的量測（由 ui-audit.cjs 注入，掛在 window.__ui）。只讀畫面；量墨色時暫時改字，量完還原。
(() => {
  const CTL = "button,[role=button],[role=switch],[role=tab],[role=radio],[role=checkbox],[role=menuitem],a[href],summary,.menu-item";
  const TAP = 44;
  const SMALL = ".mini-app-inner"; // 縮小放進浮動小視窗的整個 App：原尺寸另外量過
  const rect = el => el.getBoundingClientRect();
  const shown = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const inView = el => { const r = rect(el); return r.width > 2 && r.height > 2 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && shown(el); };
  const at = (x, y) => (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight ? undefined : document.elementFromPoint(x, y));
  const onTop = el => { const r = rect(el), t = at(Math.min(innerWidth - 2, Math.max(1, r.left + r.width / 2)), Math.min(innerHeight - 2, Math.max(1, r.top + r.height / 2))); return Boolean(t) && (t === el || el.contains(t) || t.closest(CTL) === el); };
  /** 捲到一半、被標題列或浮著的東西蓋掉一截：這一張不量，捲進來那一張會量到。蓋住它的要是另外浮著的一層，疊在一起的鄰居照樣算錯 */
  const floats = (t, el) => { for (let p = t; p && !p.contains(el); p = p.parentElement) if (/fixed|sticky|absolute/.test(getComputedStyle(p).position) && !p.matches(CTL)) return true; return false; };
  const halfHidden = el => {
    const r = rect(el), q = scrollParent(el, "Y"), k = q && rect(q), x = (r.left + r.right) / 2;
    if (k && (r.top < k.top - 1 || r.bottom > k.bottom + 1)) return true;
    return [r.top + 2, r.bottom - 2].some(y => { const t = at(x, y); return t && t !== el && !el.contains(t) && !t.contains(el) && floats(t, el); });
  };
  const clickable = el => Object.keys(el).some(k => k.startsWith("__reactProps$") && typeof el[k]?.onClick === "function");
  const name = el => (el.getAttribute("aria-label") || el.innerText || el.title || "").replace(/\s+/g, " ").trim();
  const tag = el => `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(/\s+/).filter(Boolean).slice(0, 3).join(".")}`;
  const where = el => `${tag(el)} < ${el.parentElement ? tag(el.parentElement) : ""}`;
  const scrolls = (s, p, axis) => /auto|scroll/.test(s[`overflow${axis}`]) && (axis === "Y" ? p.scrollHeight > p.clientHeight + 4 : p.scrollWidth > p.clientWidth + 4);
  const scrollParent = (el, axis) => { for (let p = el.parentElement; p; p = p.parentElement) if (scrolls(getComputedStyle(p), p, axis)) return p; return null; };
  /** 捲到看得見：只捲真的能捲的那幾層，不動 overflow: hidden 的外框（手指也捲不動它） */
  const reveal = el => {
    for (const axis of ["Y", "X"]) for (let p = scrollParent(el, axis); p; p = scrollParent(p, axis)) {
      const r = rect(el), q = rect(p); p.style.scrollBehavior = "auto";
      if (axis === "Y" && (r.top < q.top + 60 || r.bottom > Math.min(q.bottom, innerHeight) - 60)) p.scrollTop += (r.top + r.bottom) / 2 - (q.top + q.bottom) / 2;
      if (axis === "X" && (r.left < q.left || r.right > q.right)) p.scrollLeft += (r.left + r.right) / 2 - (q.left + q.right) / 2;
    }
  };
  const mainScroller = () => [...document.querySelectorAll("body *")].filter(e => scrolls(getComputedStyle(e), e, "Y") && e.scrollHeight > e.clientHeight + 40 && e.clientHeight > 150 && inView(e))
    .filter(e => { const r = rect(e), t = at(r.left + r.width / 2, (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2); return t && e.contains(t); })
    .sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0];

  // ── 走到某一頁 ──
  const find = text => {
    const all = [...document.querySelectorAll("body *")].filter(e => (e.matches(CTL) || clickable(e)) && !e.disabled && rect(e).width > 2 && shown(e));
    const hit = test => all.filter(e => test(name(e))).sort((a, b) => name(a).length - name(b).length);
    for (const list of [hit(n => n === text), hit(n => n.startsWith(text)), hit(n => n.includes(text))]) for (const el of list.reverse()) { reveal(el); if (onTop(el)) return el; }
    return null;
  };
  const press = text => { const el = find(text); if (!el) return false; el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window })); return true; };
  const scrollTo = i => { const e = mainScroller(); if (!e) return false; e.style.scrollBehavior = "auto"; const before = e.scrollTop; e.scrollTop = i * e.clientHeight * .8; return i === 0 || Math.abs(e.scrollTop - before) > 60; };

  // ── 量墨色：同一個畫面拍兩次，第二次把字和圖示藏起來，差別就是墨 ──
  let words = [], borders = [], names = new WeakMap();
  const prepare = async () => {
    for (const a of document.getAnimations()) try { a.finish(); } catch { a.cancel(); }
    document.documentElement.setAttribute("data-measuring", "");
    names = new WeakMap(); for (const e of document.querySelectorAll("body *")) if (!e.ownerSVGElement && e.offsetHeight <= 64) names.set(e, name(e).slice(0, 24));
    // 中文都換成「國」：同樣寬，但每個字一樣滿，量到的是排版，不是「一」「小」本來就偏
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let node;
    while ((node = walk.nextNode())) if (/[\u4e00-\u9fff]/.test(node.data) && !node.parentElement.closest("style,script")) { words.push([node, node.data]); node.data = node.data.replace(/[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/g, "國").replace(/[gjpqy]/g, "n"); } // 英文有尾巴的字母也換掉
    for (const img of document.images) img.toggleAttribute("data-ink", img.offsetWidth <= 64 && img.offsetHeight <= 64); // 大張的是底圖，不是墨
    for (const el of document.querySelectorAll(CTL)) for (const e of el.querySelectorAll("*")) if (!e.ownerSVGElement && e.textContent.trim() && /absolute/.test(getComputedStyle(e).position) && e.offsetWidth < 30) { borders.push([e, e.style.cssText]); e.style.visibility = "hidden"; }
    for (const e of document.querySelectorAll("body *")) { if (!inView(e)) continue; const s = getComputedStyle(e); if (["Top", "Left", "Bottom"].some(k => parseFloat(s[`border${k}Width`]) > 0)) { borders.push([e, e.style.cssText]); for (const k of ["Top", "Right", "Bottom", "Left"]) e.style[`border${k}Color`] = s[`border${k}Color`]; } }
    document.body.offsetHeight; await document.fonts.ready;
  };
  const restore = () => { for (const [n, data] of words) n.data = data; for (const [e, css] of borders.reverse()) e.style.cssText = css; document.documentElement.removeAttribute("data-measuring"); words = []; borders = []; };

  const seeThrough = color => color === "transparent" || /[,/]\s*0\)$/.test(color);
  const framed = s => !seeThrough(s.backgroundColor) || s.backgroundImage !== "none" || (parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderLeftWidth) > 0 && !seeThrough(s.borderTopColor))
    || (s.boxShadow !== "none" && !/^rgba?\([^)]*\) 0px -?[\d.]+px 0px 0px$/.test(s.boxShadow));
  /** 一段字分成幾行 */
  const rowsOf = el => { const rows = new Set(), walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node; while ((node = walk.nextNode())) { if (!node.data.trim()) continue; const range = document.createRange(); range.selectNodeContents(node); for (const q of range.getClientRects()) if (q.width > 1) { const y = (q.top + q.bottom) / 2; if (![...rows].some(v => Math.abs(v - y) < q.height / 2)) rows.add(y); } } return rows.size; };
  /** 疊在角落的未讀數字、角標：不算在那顆按鈕的內容裡 */
  const floating = (node, el) => { for (let p = node; p && p !== el; p = p.parentElement) if (/absolute|fixed/.test(getComputedStyle(p).position)) return true; return false; };
  /** 內容的排版框：字的行框（去掉字距最後多的那格）加圖示，整組算 */
  const content = el => {
    let l = 1e9, r = -1e9, t = 1e9, b = -1e9, icons = 0, text = ""; const marks = [], lines = [];
    const add = q => { if (q.width < .5 || q.height < .5) return; l = Math.min(l, q.left); r = Math.max(r, q.right); t = Math.min(t, q.top); b = Math.max(b, q.bottom); };
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT); let node;
    while ((node = walk.nextNode())) {
      if (node.nodeType === 3) { if (!node.data.trim() || !shown(node.parentElement) || floating(node.parentElement, el)) continue; const range = document.createRange(); range.selectNodeContents(node); const gap = parseFloat(getComputedStyle(node.parentElement).letterSpacing) || 0; text += node.data.trim();
        for (const q of range.getClientRects()) lines.push(q), add({ left: q.left, right: q.right - gap, top: q.top, bottom: q.bottom, width: q.width - gap, height: q.height }); }
      else if (node.tagName === "svg" || node.tagName === "IMG") { if (shown(node) && !floating(node, el)) { icons++; marks.push(node); } }
      else if (!node.ownerSVGElement && !node.childNodes.length && shown(node) && !floating(node, el) && framed(getComputedStyle(node)) && rect(node).width <= 44 && rect(node).height <= 44) marks.push(node); // 色塊、小圓點
    }
    // 圖示旁邊有字就看畫出來的線（＋ 的外框左右各空五格）；單獨一顆圖示看外框
    for (const m of marks) { const q = rect(m), lone = !text || m.tagName !== "svg", parts = lone ? [] : [...m.children].map(rect).filter(p => p.width || p.height), w = lone ? 0 : (parseFloat(getComputedStyle(m).strokeWidth) || 0) * q.width / 48;
      add(parts.length ? { left: Math.min(...parts.map(p => p.left)) - w, right: Math.max(...parts.map(p => p.right)) + w, top: q.top, bottom: q.bottom, width: q.width, height: q.height } : q); }
    // ::before、::after 畫的小圓點也是那一組的一部分
    let dots = marks.some(m => m.tagName !== "svg" && m.tagName !== "IMG"); // 色塊、圓點不是墨，左右改看排版
    for (const [which, side] of [["::before", -1], ["::after", 1]]) { const p = getComputedStyle(el, which); if (p.content === "none" || /absolute|fixed/.test(p.position) || !/inline|flex/.test(`${p.display} ${getComputedStyle(el).display}`) || !(parseFloat(p.width) > 0)) continue; const w = ["width", "marginLeft", "marginRight"].reduce((n, k) => n + (parseFloat(p[k]) || 0), 0); if (side < 0) l -= w; else r += w; dots = true; }
    // 圖示在上、字在下的分頁：兩樣疊起來，上下置中由下留白決定，只看左右
    const stacked = marks.some(m => lines.length && lines.every(q => q.top >= rect(m).bottom - 2));
    // 分頁下面有指示線或小點的那一排：字往上讓，是跟指示線一起置中
    const thin = (e, which) => { const p = getComputedStyle(e, which); return p.content !== "none" && p.position === "absolute" && parseFloat(p.height) > 0 && parseFloat(p.height) <= 6; };
    const line = e => { const s = getComputedStyle(e); return s.backgroundImage !== "none" && parseFloat(s.backgroundSize.split(" ")[1]) <= 6; };
    const marked = [...(el.parentElement?.children ?? [])].slice(0, 8).some(e => thin(e, "::after") || thin(e, "::before") || line(e)) || Boolean(el.parentElement && (thin(el.parentElement, "::before") || thin(el.parentElement, "::after")));
    return { l, r, t, b, icons, text, stacked: stacked || marked, dots };
  };
  /** 橫著捲的那排，兩頭淡出去的那一格：只看得到一半，量了不準 */
  const faded = el => { for (let p = el.parentElement; p; p = p.parentElement) { if (p.scrollWidth <= p.clientWidth + 1 || !/to right/.test(getComputedStyle(p).maskImage) && !/90deg/.test(getComputedStyle(p).maskImage)) continue; const q = rect(p), r = rect(el); if (r.right > q.right - 40 || (p.scrollLeft > 1 && r.left < q.left + 20)) return true; } return false; };
  const boxes = () => {
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.ownerSVGElement || /^(SVG|IMG|CANVAS|IFRAME|TEXTAREA|INPUT|SELECT|SCRIPT|STYLE)$/i.test(el.tagName) || !inView(el)) continue;
      const r = rect(el), s = getComputedStyle(el), ctl = el.matches(CTL), box = framed(s), title = el.matches(".page-title,.modal-title,h1,h2");
      if (r.height > 64 || !(ctl || box || title) || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
      if (el.querySelector("input,textarea,select,[role=switch]") || (!ctl && el.querySelector(CTL)) || !onTop(el) || halfHidden(el) || faded(el) || el.closest(SMALL)) continue;
      const c = content(el); if (c.r < c.l) continue; const cut = el.scrollWidth > el.clientWidth + 1 && s.textOverflow === "ellipsis"; c.l = Math.max(c.l, r.left + (cut ? parseFloat(s.paddingLeft) : 0)); c.r = Math.min(c.r, r.right - (cut ? parseFloat(s.paddingRight) : 0));
      const flex = /flex|grid/.test(s.display), column = flex && s.flexDirection === "column";
      let centered = title ? s.textAlign === "center" : flex ? (column ? s.alignItems === "center" || s.textAlign === "center" : /center|around|evenly/.test(`${s.justifyContent} ${s.justifyItems}`)) : s.textAlign === "center";
      // 剛好包住內容的膠囊、圓鈕：沒寫置中，看起來也該在正中間
      if (!centered && box && r.width < 110 && !/space-between/.test(s.justifyContent) && el.scrollWidth <= el.clientWidth + 1) centered = true;
      out.push({ off: el.matches(":disabled,[aria-disabled=true]") || Boolean(el.closest(":disabled")) || Boolean(el.querySelector(":disabled")), x: r.left, y: r.top, x0: Math.max(r.left, c.l - 6), x1: Math.min(r.right, c.r + 6), dots: c.dots || cut /* 被省略的長名字：「…」前面最多空一個字，左右看排版 */, w: r.width, h: r.height, name: names.get(el) ?? name(el).slice(0, 24), at: where(el), centered, box, ctl, one: rowsOf(el) <= 1, icons: c.icons, stacked: c.stacked, top: column && !box && !/center|end|space/.test(s.justifyContent) /* 沒有框、內容靠上排（下面留給選好之後的那行）：上下不用置中 */, text: c.text.slice(0, 24), latin: Boolean(c.text) && !/[\u4e00-\u9fff]/.test(c.text),
        gx: (c.l + c.r) / 2 - (r.left + r.right) / 2, gy: (c.t + c.b) / 2 - (r.top + r.bottom) / 2, size: parseFloat(s.fontSize) });
    }
    return out;
  };

  // ── 排版規則 ──
  const controls = () => [...document.querySelectorAll(CTL)].filter(e => !e.parentElement?.closest(CTL) || e.matches("[role=switch]"));
  const isSwitch = e => e.matches("[role=switch]");
  const isDelete = e => /^(刪除|移除|清空)/.test(name(e));
  /** 按得到的範圍：從中心往四個方向點 22px 都要點到自己 */
  const reach = el => {
    const r = rect(el), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2, half = TAP / 2 - .5, miss = [];
    for (const [side, x, y] of [["左", -half, 0], ["右", half, 0], ["上", 0, -half], ["下", 0, half]]) {
      if (Math.abs(x) <= r.width / 2 && Math.abs(y) <= r.height / 2) continue;
      const t = at(cx + x, cy + y); if (!t) continue; // 超出螢幕的那邊不算
      if (t === el || el.contains(t) || t.closest(CTL) === el || (!t.contains(el) && !t.closest(CTL) && floats(t, el))) continue;
      if (scrollParent(el, "Y") && !scrollParent(el, "Y").contains(t)) continue; // 捲到標題列、底部那排旁邊：別的捲動位置會量到
      const label = t.closest("label"); if (label && label.contains(el)) continue;
      const other = t.closest(CTL); miss.push(other && !other.contains(el) ? `${side}→${name(other).slice(0, 8) || tag(other)}` : side);
    }
    return miss;
  };
  const rules = () => {
    const out = [], add = (rule, el, value) => out.push({ rule, name: name(el).slice(0, 24) || tag(el), at: where(el), value: String(value) });
    // 返回鍵：每個 App 同一個位置、同一個粗細（值在 styles/tokens.css）
    const root = getComputedStyle(document.documentElement), pad = parseFloat(root.getPropertyValue("--head-pad")), stroke = parseFloat(root.getPropertyValue("--back-stroke"));
    for (const icon of document.querySelectorAll(".ui-back-icon")) { const q = rect(icon), x = (q.left + q.right) / 2; if (q.top > 130 || !inView(icon) || !onTop(icon.parentElement)) continue; const bold = parseFloat(getComputedStyle(icon).strokeWidth); if (Math.abs(x - pad - 22) > 1.5 || Math.abs(bold - stroke) > .05) add("返回鍵不一樣", icon.parentElement, `中心離左邊 ${x.toFixed(1)}，該是 ${pad + 22}；粗 ${bold}，該是 ${stroke}`); }
    const list = controls().filter(e => !e.closest(SMALL) && inView(e) && !e.disabled && onTop(e));
    for (const el of list) {
      const r = rect(el), s = getComputedStyle(el);
      if ((r.right > innerWidth + 1 || r.left < -1) && r.width < innerWidth - 2 && !scrollParent(el, "X")) add("超出畫面", el, `${r.left.toFixed(0)}~${r.right.toFixed(0)}`);
      const clip = scrollParent(el, "Y"), q = clip ? rect(clip) : { top: 0, bottom: innerHeight }, side = scrollParent(el, "X"), k = side ? rect(side) : { left: 0, right: innerWidth };
      // 捲到邊邊、被上下蓋住的先不算，捲進來那一張畫面會量到
      const cy = (r.top + r.bottom) / 2, cx = (r.left + r.right) / 2;
      if (cy - 22 > Math.max(0, q.top) + 2 && cy + 22 < Math.min(innerHeight, q.bottom) - 2 && r.left >= k.left - 1 && r.right <= k.right + 1 && s.display !== "inline" && !halfHidden(el)) { const miss = reach(el); if (miss.length) add("點按不到44", el, `${r.width.toFixed(0)}×${r.height.toFixed(0)} ${miss.join(" ")}`); }
      const text = (el.innerText || "").trim();
      if (text && text.length <= 8 && !text.includes("\n") && !el.querySelector("svg,img") && el.children.length <= 1) if (rowsOf(el) > 1) add("字折行", el, `${r.width.toFixed(0)}×${r.height.toFixed(0)}`);
    }
    for (const el of document.querySelectorAll("body *")) {
      if (el.ownerSVGElement || !inView(el) || el.closest(SMALL)) continue;
      const s = getComputedStyle(el), r = rect(el);
      if (!el.children.length && el.textContent.trim() && r.width > 14 && /hidden|clip/.test(s.overflowX) && s.textOverflow !== "ellipsis" && s.webkitLineClamp === "none" && el.scrollWidth > el.clientWidth + 1 && onTop(el)) add("字被切", el, `${el.scrollWidth}>${el.clientWidth}`);
      if (!/flex|grid/.test(s.display) || s.flexDirection === "column" || r.width < 60 || r.height > 120) continue;
      const row = list.filter(e => el.contains(e) && Math.abs((rect(e).top + rect(e).bottom) / 2 - (r.top + r.bottom) / 2) < 14).sort((a, b) => rect(a).left - rect(b).left);
      if (row.length < 2) continue;
      const names = row.map(e => name(e).slice(0, 6) || tag(e)).join("|"), sw = row.findLastIndex(isSwitch);
      // 整列可按的那顆不算右邊的控制項
      const right = row.filter(e => rect(e).width < r.width * .4 && rect(e).left > r.left + r.width * .35);
      const own = right.length === row.length || row[0] !== right[0] || el.innerText.trim();
      if (sw >= 0) {
        if (right.length > 3) add("右側超過三顆", el, names);
        if (sw !== row.length - 1) add("開關不在最後", el, names);
        if (sw > 0 && isDelete(row[sw - 1]) && rect(row[sw]).left - rect(row[sw - 1]).right < 40) add("刪除在開關旁", el, names);
      } else if (own && right.length > 3 && right.every(e => !e.innerText.trim()) && !right.some(e => e.matches("[role=tab],[role=radio]"))) add("右側超過三顆", el, names);
      const kids = [...el.children].filter(c => inView(c) && getComputedStyle(c).position !== "absolute");
      const btn = kids.filter(c => c.matches(CTL) && !isSwitch(c));
      if (btn.length < 2 || btn.length !== kids.length) continue;
      const box = btn.map(rect); if (box.some(a => Math.abs(a.top + a.bottom - box[0].top - box[0].bottom) > 12)) continue;
      const spread = list => Math.max(...list) - Math.min(...list), px = list => list.map(n => n.toFixed(0)).join("/");
      const label = btn.map(e => name(e).slice(0, 5)).join("|");
      if (btn.every(e => framed(getComputedStyle(e)) && rowsOf(e) < 2) && spread(box.map(b => b.height)) > 1.5) add("同排不同高", el, `${label} ${px(box.map(b => b.height))}`);
      const sizes = btn.filter(e => e.innerText.trim() && rowsOf(e) < 2) /* 有名字又有說明的選項是清單，不跟旁邊的按鈕比 */.map(e => parseFloat(getComputedStyle([...e.querySelectorAll("span,strong,b")].find(c => c.innerText.trim()) ?? e).fontSize));
      if (sizes.length > 1 && spread(sizes) > .6) add("同排不同字級", el, `${label} ${sizes.join("/")}`);
      const gaps = box.slice(1).map((b, i) => b.left - box[i].right);
      if (gaps.length > 1 && spread(gaps) > 2 && !/space|around|evenly/.test(s.justifyContent)) add("間距不平均", el, `${label} ${px(gaps)}`);
      if (gaps.some(g => g < -1)) add("重疊", el, `${label} ${px(gaps)}`);
    }
    return out;
  };
  // ── 同一種東西長得一不一樣（系統介面才比，styles/design-system.css 是標準） ──
  const ROLES = [["頁面標題", ".page-title"], ["彈窗標題", ".modal-title"], ["段落標題", ".settings-menu-section-title,.card-section-label,.menu-group-title"], ["清單主文字", ".menu-label,.binding-choice-label,.ui-collapsible-header,.rw-label,.rw-title"], ["清單說明", ".menu-desc,.menu-group-desc,.binding-choice-desc,.settings-tools-menu-desc,.rw-hint,.rw-note"],
    ["按鈕", ".ui-btn,.settings-pill,.rw-btn"], ["返回", ".page-header .page-back-btn"], ["開關", "[role=switch]"], ["輸入框", "input:not([type]),input[type=text],input[type=password],input[type=url],input[type=number],input[type=search]"], ["下拉", "select"], ["標籤", ".ui-tag,.ui-badge,.ui-status-tag"], ["選項", ".ui-chip"], ["⋯", ".ui-row-menu"]];
  const roles = () => ROLES.flatMap(([role, selector]) => [...document.querySelectorAll(selector)].filter(e => inView(e) && !e.ownerSVGElement).map(el => {
    const s = getComputedStyle(el), r = rect(el), size = parseFloat(s.fontSize), round = n => Math.round(n * 100) / 100;
    const control = /按鈕|返回|開關|輸入框|下拉|選項|⋯/.test(role), text = !/返回|開關|⋯/.test(role);
    return { role, name: name(el).slice(0, 16), at: where(el), sig: [text && `${round(size)}px/${s.fontWeight}/字距${round((parseFloat(s.letterSpacing) || 0) / size)}/${s.fontFamily.split(",")[0].replace(/"/g, "")}`, text && !control && `行高${round(parseFloat(s.lineHeight) / size)}`, control && `高${Math.round(r.height)}`, /返回|開關|⋯/.test(role) && `寬${Math.round(r.width)}`, control && role !== "⋯" && `圓角${Math.min(Math.round(parseFloat(s.borderRadius) || 0), Math.round(r.height / 2))}`].filter(Boolean).join(" ") };
  }));
  window.__ui = { roles, name, find, press, scrollTo, prepare, restore, boxes, rules, inView, onTop, visible: sel => [...document.querySelectorAll(sel)].filter(e => inView(e) && onTop(e)).map(name) };
})();
