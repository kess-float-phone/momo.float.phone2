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
      if (axis === "Y" && (r.top < q.top + 140 || r.bottom > Math.min(q.bottom, innerHeight) - 60)) p.scrollTop += (r.top + r.bottom) / 2 - (q.top + q.bottom) / 2;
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
  /** 長按（電腦上是右鍵）：訊息、便籤這種要長按才有選單的 */
  const hold = text => { const el = [...document.querySelectorAll("body *")].filter(e => shown(e) && rect(e).width > 2 && name(e).includes(text)).at(-1); if (!el) return false; reveal(el); const r = rect(el); el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); return true; };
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
  /** 從全透明淡進來的漸層（照片上襯字的陰影）沒有邊，不是一張卡片 */
  const veil = image => /^linear-gradient\((?:[^,()]+, )?(?:transparent|rgba\([^)]*, 0\))/.test(image) && !image.includes("url(");
  const framed = s => !seeThrough(s.backgroundColor) || s.backgroundImage !== "none" && !veil(s.backgroundImage) || (parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderLeftWidth) > 0 && !seeThrough(s.borderTopColor))
    || (s.boxShadow !== "none" && !/^[a-z]+\([^)]*\) 0px -?[\d.]+px 0px 0px$/.test(s.boxShadow));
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
      else if (!node.ownerSVGElement && shown(node) && !floating(node, el) && framed(getComputedStyle(node)) && Math.max(rect(node).width, rect(node).height) <= (node.childNodes.length ? 24 /* 有數字的小圓標：看圓的外框，不是裡面那個數字 */ : 44)) marks.push(node); // 色塊、小圓點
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
    return { l, r, t, b, icons, text, stacked: stacked || marked, dots, rows: new Set(lines.map(q => Math.round(q.top / 8))).size };
  };
  /** 橫著捲的那排，兩頭淡出去的那一格：只看得到一半，量了不準 */
  const faded = el => { for (let p = el.parentElement; p; p = p.parentElement) { if (p.scrollWidth <= p.clientWidth + 1 || !/to right/.test(getComputedStyle(p).maskImage) && !/90deg/.test(getComputedStyle(p).maskImage)) continue; const q = rect(p), r = rect(el); if (r.right > q.right - 40 || (p.scrollLeft > 1 && r.left < q.left + 20)) return true; } return false; };
  /** 底下那層淡出的霧蓋著、還能再往下捲的：捲出來那一張會量到。已經捲到底還被蓋著的照量 */
  const misted = el => { const q = scrollParent(el, "Y"); if (!q || q.scrollTop + q.clientHeight >= q.scrollHeight - 2) return false; const r = rect(el); return [...document.querySelectorAll("[aria-hidden=true]")].some(e => { const s = getComputedStyle(e), m = rect(e); return s.pointerEvents === "none" && /absolute|fixed|sticky/.test(s.position) && veil(s.backgroundImage) && m.width > innerWidth * .6 && r.bottom > m.top && r.top < m.bottom; }); };
  /** 只有一邊有粗邊（書背）：看得到的中間是扣掉那一邊的 */
  const spine = s => { const l = parseFloat(s.borderLeftWidth) || 0, r = parseFloat(s.borderRightWidth) || 0; return Math.abs(l - r) > 2 ? (l - r) / 2 : 0; };
  /** 橫著捲的一排裡，還有一截沒捲進來的那一個 */
  const partly = el => { const p = scrollParent(el, "X"); return Boolean(p) && (rect(el).right > rect(p).right + 1 || rect(el).left < rect(p).left - 1); };
  const boxes = () => {
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.ownerSVGElement || /^(SVG|IMG|CANVAS|IFRAME|TEXTAREA|INPUT|SELECT|SCRIPT|STYLE)$/i.test(el.tagName) || !inView(el)) continue;
      const r = rect(el), s = getComputedStyle(el), ctl = el.matches(CTL), box = framed(s), title = el.matches(".page-title,.modal-title,h1,h2"), plain = !(ctl || box || title) && !el.children.length && el.textContent.trim().length > 1 && !el.closest(`${CTL},[aria-hidden=true]`) /* 一段普通的字：只看讀不讀得到 */;
      if (r.height > (plain ? 120 : 64) || !(ctl || box || title || plain) || r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue;
      if (el.querySelector("input,textarea,select,[role=switch]") || (!ctl && el.querySelector(CTL)) || !onTop(el) || halfHidden(el) || partly(el) || faded(el) || misted(el) || el.closest(SMALL)) continue;
      const c = content(el); if (c.r < c.l) continue; const cut = el.scrollWidth > el.clientWidth + 1 && s.textOverflow === "ellipsis"; c.l = Math.max(c.l, r.left + (cut ? parseFloat(s.paddingLeft) : 0)); c.r = Math.min(c.r, r.right - (cut ? parseFloat(s.paddingRight) : 0)); if (/hidden|clip/.test(s.overflowY)) { c.t = Math.max(c.t, r.top); c.b = Math.min(c.b, r.bottom); } /* 照片放大後超出框、被裁掉的那截不算 */
      const flex = /flex|grid/.test(s.display), column = flex && s.flexDirection === "column";
      if (plain) { out.push({ off: false, plain, x: r.left, y: r.top, x0: Math.max(r.left, c.l - 6), x1: Math.min(r.right, c.r + 6), w: r.width, h: r.height, name: name(el).slice(0, 24), at: where(el), text: c.text.slice(0, 24), size: parseFloat(s.fontSize) }); continue; }
      let centered = title ? s.textAlign === "center" : flex ? (column ? s.alignItems === "center" || s.textAlign === "center" : /center|around|evenly/.test(`${s.justifyContent} ${s.justifyItems}`)) : s.textAlign === "center";
      // 剛好包住內容的膠囊、圓鈕：沒寫置中，看起來也該在正中間
      if (!centered && box && r.width < 110 && !((c.stacked || c.rows > 1) && !ctl) /* 上下兩行、靠左排的小卡片不是膠囊 */ && !/space-between/.test(s.justifyContent) && el.scrollWidth <= el.clientWidth + 1) centered = true;
      out.push({ off: el.matches(":disabled,[aria-disabled=true]") || Boolean(el.closest(":disabled")) || Boolean(el.querySelector(":disabled")), x: r.left, y: r.top, x0: Math.max(r.left, c.l - 6), x1: Math.min(r.right, c.r + 6), dots: c.dots || cut /* 被省略的長名字：「…」前面最多空一個字，左右看排版 */, w: r.width, h: r.height, name: names.get(el) ?? name(el).slice(0, 24), at: where(el), centered, box, ctl, one: rowsOf(el) <= 1, icons: c.icons, stacked: c.stacked, top: column && !box && !/center|end|space/.test(s.justifyContent) /* 沒有框、內容靠上排（下面留給選好之後的那行）：上下不用置中 */, text: c.text.slice(0, 24), latin: Boolean(c.text) && !/[\u4e00-\u9fff]/.test(c.text),
        gx: (c.l + c.r) / 2 - (r.left + r.right) / 2 - spine(s), gy: (c.t + c.b) / 2 - (r.top + r.bottom) / 2, size: parseFloat(s.fontSize), spine: spine(s) });
    }
    return out;
  };

  // ── 排版規則 ──
  const controls = () => [...document.querySelectorAll(CTL)].filter(e => !e.parentElement?.closest(CTL) || e.matches("[role=switch]"));
  const isSwitch = e => e.matches("[role=switch]");
  const isDelete = e => /^(刪除|移除|清空)/.test(name(e));
  /** 從中心沿一個方向，連續按得到自己的有多長。透明範圍可以偏一邊（旁邊有別顆時往外讓），但連起來要有 44 */
  const run = (el, dx, dy) => {
    const r = rect(el), cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2; let n = 0;
    for (const k of [-1, 1]) for (let i = 1; i <= TAP; i++) { const t = at(cx + dx * k * i, cy + dy * k * i); if (!t || (t !== el && !el.contains(t) && t.closest(CTL) !== el)) break; n++; }
    return n + 1;
  };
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
    if (miss.length && run(el, 1, 0) >= TAP - 1 && run(el, 0, 1) >= TAP - 1) return [];
    return miss;
  };
  // 聊天室捲到最頂：第一個看得到字的東西，離標題列（含往下淡出那一截、外掛條、「先收著」橫幅）還有多少。負的就是被切到。
  // state 疊上真的元件用的 class 和變數：strip 外掛條、hold 橫幅、own 使用者自己的 CSS 把留白改小
  const roomTop = (state = "") => {
    const room = [...document.querySelectorAll(".chat-room-wrapper.chat-viewport")].find(inView), head = room?.querySelector(":scope > .page-header"), list = room?.querySelector(":scope > .page-body"); if (!head || !list) return null;
    const vars = ["--chat-plugin-header-height", "--chat-reply-hold-height"], kept = vars.map(v => room.style.getPropertyValue(v)), own = room.hasAttribute("data-room-own"), made = [], at = list.scrollTop;
    const bar = (cls, v, h) => { const d = document.createElement("div"); d.className = cls; d.innerHTML = `<div style="height:${h}px"></div>`; head.after(d); made.push(d); room.style.setProperty(v, `${d.offsetHeight}px`); };
    if (state.includes("strip")) bar("chat-plugin-header chat-room-main-pane", vars[0], 44);
    if (state.includes("hold") && !room.querySelector(".chat-reply-hold-banner")) bar("chat-reply-hold-banner", vars[1], 38);
    if (state.includes("own")) { const s = document.createElement("style"); s.textContent = ".chat-app .page-body, .chat-room-wrapper .page-body { padding: 12px !important }"; document.head.append(s); made.push(s); room.setAttribute("data-room-own", ""); }
    list.scrollTop = 0; const veil = getComputedStyle(head, "::before"), fade = veil.content !== "none" && veil.display !== "none" ? Math.max(0, -parseFloat(veil.bottom) || 0) : 0;
    const bars = [...room.querySelectorAll(":scope > .chat-plugin-header, :scope > .chat-reply-hold-banner")].map(e => e.getBoundingClientRect()).filter(q => q.height), base = head.getBoundingClientRect().bottom;
    const walk = document.createTreeWalker(list, NodeFilter.SHOW_TEXT); let node, first = null; while (!first && (node = walk.nextNode())) { const e = node.parentElement, q = e.getBoundingClientRect(); if (node.data.trim() && q.height > 4 && getComputedStyle(e).visibility === "visible") first = e; }
    const out = first && { portal: room.hasAttribute("data-portal"), text: first.textContent.trim().slice(0, 12), gap: Math.round(Math.min(first.getBoundingClientRect().top - Math.max(base + fade, ...bars.map(q => q.bottom)), ...bars.map(q => (q.top - base + .5 < 0 ? q.top - base : Infinity))) * 10) / 10 };
    for (const e of made) e.remove(); vars.forEach((v, i) => kept[i] ? room.style.setProperty(v, kept[i]) : room.style.removeProperty(v)); if (!own) room.removeAttribute("data-room-own"); list.scrollTop = at; return out;
  };
  /** 懸浮球閒置貼邊藏半顆是原本的設計（quick-action-float.tsx 的 data-tucked）：球心正好壓在那一側的邊上才算，沒貼邊、藏過頭都照擋 */
  const tucked = (el, r) => el.matches(".float-ball[data-tucked]") && Math.abs((r.left + r.right) / 2 - (el.dataset.tucked === "left" ? 0 : innerWidth)) <= 1;
  const rules = () => {
    const out = [], add = (rule, el, value) => out.push({ rule, name: name(el).slice(0, 24) || tag(el), at: where(el), value: String(value) });
    // 返回鍵：每個 App 同一個位置、同一個粗細（值在 styles/tokens.css）
    const root = getComputedStyle(document.documentElement), pad = parseFloat(root.getPropertyValue("--head-pad")), stroke = parseFloat(root.getPropertyValue("--back-stroke"));
    for (const icon of document.querySelectorAll(".ui-back-icon")) { const q = rect(icon), box = icon.closest(".modal-dialog,[role=dialog]"), x = (q.left + q.right) / 2 - (box && rect(box).width < innerWidth - 4 ? rect(box).left : 0) /* 彈窗裡的從彈窗邊量 */; if (q.top > 130 || !inView(icon) || !onTop(icon.parentElement)) continue; const bold = parseFloat(getComputedStyle(icon).strokeWidth); if (Math.abs(x - pad - 22) > 1.5 || Math.abs(bold - stroke) > .05) add("返回鍵不一樣", icon.parentElement, `中心離左邊 ${x.toFixed(1)}，該是 ${pad + 22}；粗 ${bold}，該是 ${stroke}`); }
    const list = controls().filter(e => !e.closest(SMALL) && inView(e) && !e.disabled && onTop(e));
    for (const el of list) {
      const r = rect(el), s = getComputedStyle(el);
      if ((r.right > innerWidth + 1 || r.left < -1) && r.width < innerWidth - 2 && !scrollParent(el, "X") && !tucked(el, r)) add("超出畫面", el, `${r.left.toFixed(0)}~${r.right.toFixed(0)}`);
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
      const gaps = box.slice(1).map((b, i) => b.left - box[i].right), near = gaps.filter(g => g < 40); // 中間一大段空白是把兩組推到兩邊，只比同一組裡的
      if (near.length > 1 && spread(near) > 2 && !/space|around|evenly/.test(s.justifyContent)) add("間距不平均", el, `${label} ${px(gaps)}`);
      if (gaps.some(g => g < -1)) add("重疊", el, `${label} ${px(gaps)}`);
    }
    // 設定清單裡每一列都塞同一顆按鈕：整頁拉長又雜，缺什麼寫在說明裡、後面接字連結
    // 點開的細項（一人一列）兩顆就算；一般清單三顆才算
    const repeated = new Map();
    for (const b of document.querySelectorAll(".settings-inner .menu-group button.ui-btn")) {
      const text = b.innerText.trim(), list = b.closest(".auto-api-detail") ?? b.closest(".menu-group"); if (!text || !inView(b)) continue;
      const same = repeated.get(list) ?? new Map(); repeated.set(list, same.set(text, [...same.get(text) ?? [], b]));
    }
    for (const [list, same] of repeated) for (const [text, all] of same) if (new Set(all.map(b => Math.round(rect(b).top))).size >= (list.matches(".auto-api-detail") ? 2 : 3)) add("清單裡同一顆按鈕重複", all[0], `「${text}」疊了 ${all.length} 顆`);
    return [...out, ...rowRules(), ...padRules()];
  };
  // ── 一整列的左右留白、同一行字的高低 ──
  /** 圖示畫出來的線（不是 24 格的外框） */
  /** 圖示真的畫出來的範圍；透明的形狀（有的元件拿來撐版）不算 */
  const drawn = svg => { const q = rect(svg), w = (parseFloat(getComputedStyle(svg).strokeWidth) || 0) * q.width / 48, clear = c => c === "none" || /^transparent$|, 0\)$|\/ 0\)$/.test(c), parts = [...svg.querySelectorAll("path,line,circle,rect,polyline,polygon,ellipse")].filter(p => { const c = getComputedStyle(p); return !clear(c.fill) || !clear(c.stroke); }).map(rect).filter(p => p.width || p.height); return parts.length ? { left: Math.min(...parts.map(p => p.left)) - w, right: Math.max(...parts.map(p => p.right)) + w, top: Math.min(...parts.map(p => p.top)) - w, bottom: Math.max(...parts.map(p => p.bottom)) + w } : q; };
  const rowRules = () => {
    const out = [], add = (rule, el, value) => out.push({ rule, name: name(el).slice(0, 24) || tag(el), at: where(el), value });
    for (const el of document.querySelectorAll("body *")) {
      if (el.ownerSVGElement || !inView(el) || el.closest(SMALL)) continue;
      const s = getComputedStyle(el), r = rect(el); if (!/flex|grid/.test(s.display) || s.flexDirection === "column" || r.height > 120) continue;
      let tilted = false; for (let p = el; p && p !== document.body; p = p.parentElement) { const m = /matrix(?:3d)?\(([^)]*)\)/.exec(getComputedStyle(p).transform); if (m && m[1].split(",").slice(1, 2).some(n => Math.abs(parseFloat(n)) > .01)) tilted = true; } // 整張紙本來就斜放（熱點的報紙）：一行字跟著斜，不是沒對齊
      // 一行裡隔壁的兩段字：要嘛置中對齊，要嘛底線對齊，兩樣都不是就是歪的
      if (!tilted && (s.alignItems === "center" || s.alignItems === "baseline")) {
        const texts = [...el.children].filter(c => inView(c) && !c.querySelector("svg,img,input") && c.textContent.trim() && ![...c.children].some(k => /block|flex|grid/.test(getComputedStyle(k).display)) && rowsOf(c) === 1 && !framed(getComputedStyle(c)) && !c.matches(CTL) && !/absolute/.test(getComputedStyle(c).position)).map(c => { const range = document.createRange(); range.selectNodeContents(c); const q = range.getBoundingClientRect(), k = getComputedStyle(c); return { c, mid: (q.top + q.bottom) / 2, size: parseFloat(k.fontSize), font: k.fontFamily }; });
        for (let i = 1; i < texts.length; i++) { const a = texts[i - 1], b = texts[i], d = b.mid - a.mid, base = d + .36 * (b.size - a.size); if (a.font === b.font && Math.abs(d) < 14 && Math.abs(d) > .75 && Math.abs(base) > .75) add("同一行字不齊", b.c, `比「${name(a.c).slice(0, 8)}」${d > 0 ? "低" : "高"} ${Math.abs(d).toFixed(1)}`); }
      }
      // 有底或有框、跨整個畫面的一列：最左、最右的東西離邊要差不多遠，也不能貼邊
      if (r.width < innerWidth * .7 || r.width > innerWidth - 4 || r.height < 36 || r.height > 80 || !framed(s) || el.querySelector("input,textarea,select") || !onTop(el) && !el.querySelector(CTL)) continue;
      const kids = [...el.children].filter(inView); // 整列都是分頁或選項：看外框離邊的距離，不看裡面的字
      if (kids.length > 1 && kids.every(k => k.matches(CTL)) && (framed(getComputedStyle(kids.at(-1))) || kids.at(-1).innerText.trim())) { /* 最後一顆只是圖示的，看圖示畫在哪 */ if (kids.some(k => el.contains(scrollParent(k, "X")))) continue; const gl = Math.min(...kids.map(k => rect(k).left)) - r.left, gr = r.right - Math.max(...kids.map(k => rect(k).right)); if (Math.abs(gl - gr) > 6 && gr < 40) add("左右留白不一", el, `左 ${gl.toFixed(1)} 右 ${gr.toFixed(1)}`); continue; }
      let left = 1e9, right = -1e9, last; const put = (q, node) => { if (q.right - q.left < .5) return; left = Math.min(left, q.left); if (q.right > right) { right = q.right; last = node; } };
      for (const svg of el.querySelectorAll("svg")) if (inView(svg)) put(drawn(svg), svg);
      for (const e of el.querySelectorAll("*")) if (!e.ownerSVGElement && e.tagName !== "svg" && inView(e) && !/absolute/.test(getComputedStyle(e).position) && framed(getComputedStyle(e)) && !e.parentElement.closest("[role=switch]")) put(rect(e), e);
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node; while ((node = walk.nextNode())) if (node.data.trim() && inView(node.parentElement)) { const range = document.createRange(); range.selectNodeContents(node); for (const q of range.getClientRects()) put({ left: Math.max(q.left, rect(node.parentElement).left), right: Math.min(q.right, rect(node.parentElement).right) }, node.parentElement); }
      const gl = left - r.left, gr = r.right - right; if (right < 0 || last && el.contains(scrollParent(last, "X")) /* 橫著捲的，右邊本來就會被切 */ || gl > 40 || gr > 40 || !last?.closest(`${CTL},[role=switch]`) && gr > 8) continue;
      if (Math.min(gl, gr) < 6 || Math.abs(gl - gr) > 6) add("左右留白不一", el, `左 ${gl.toFixed(1)} 右 ${gr.toFixed(1)}`);
    }
    // 彈窗底部：取消在左，主要或危險的那顆在最右
    for (const foot of document.querySelectorAll(".modal-footer")) {
      const list = [...foot.querySelectorAll("button")].filter(inView).sort((a, b) => rect(a).left - rect(b).left); if (list.length < 2 || rect(list[0]).top + 4 < rect(list.at(-1)).top) continue;
      const main = list.findIndex(b => b.matches(".ui-btn-primary,.ui-btn-danger,.ui-btn-success,.ui-btn-action")), cancel = list.findIndex(b => /^(取消|先不要|不用了|返回)$/.test(name(b)));
      if (main >= 0 && main !== list.length - 1 || cancel > 0) add("彈窗按鈕順序", foot, list.map(name).join("、"));
    }
    // 小標籤不用實心的亮橘、亮藍（未讀數字、警告、刪除不算）；要分辨靠字
    for (const el of document.querySelectorAll("span,em,i,small,b,strong,label")) {
      if (el.ownerSVGElement || !inView(el) || el.closest(`${SMALL},[class*=warning],[class*=danger],[data-variant]`) || el.closest(CTL) === el) continue;
      const said = el.textContent.trim(), r = rect(el); if (!said || /^[\d+…]+$/.test(said) || said.length > 6 || r.height > 24 || el.children.length) continue;
      const [red, green, blue, alpha = 1] = (getComputedStyle(el).backgroundColor.match(/^rgba?\((.+)\)/)?.[1] ?? "0,0,0,0").split(/[, /]+/).map(Number), top = Math.max(red, green, blue), low = Math.min(red, green, blue), vivid = alpha > .8 && top > 190 && top - low > 120;
      if (vivid && (red === top && green > low + 40 && blue === low || blue === top && red === low)) add("亮色小標籤", el, getComputedStyle(el).backgroundColor);
    }
    const top = roomTop(); if (top && top.gap < 10) out.push({ rule: "第一則被標題列切到", name: top.text, at: ".chat-room-wrapper > .page-body", value: `捲到最頂時離標題列淡出結束 ${top.gap}，至少要 10` });
    return out;
  };
  // ── 同一種東西長得一不一樣（系統介面才比）。量到的寫成一串特徵，report() 跟標準比 ──
  // 有寫在 styles/tokens.css 的用途（--text-*、--btn-*）拿那份當標準；沒寫的（輸入框、開關…）跟同一種的多數比
  const ROLES = [["頁面標題", ".page-title", "page", "serif"], ["彈窗標題", ".modal-title", "dialog", "serif"], ["段落標題", ".settings-menu-section-title,.card-section-label,.menu-group-title", "section", "serif"], ["清單主文字", ".menu-label,.binding-choice-label,.ui-collapsible-header", "row", "serif"], ["清單說明", ".menu-desc,.menu-group-desc,.binding-choice-desc,.settings-tools-menu-desc,.rw-hint,.rw-note", "hint", "sans-light"],
    ["按鈕", ".ui-btn,.settings-pill,.rw-btn", "button", "serif"], ["返回", ".page-header .page-back-btn:has(.ui-back-icon)"], ["開關", "[role=switch]"], ["數字框", ".num-field"], ["輸入框", ":is(input:not([type]),input[type=text],input[type=password],input[type=url],input[type=number],input[type=search]):not(.num-field)"], ["列裡的下拉", ".menu-right select"], ["下拉", "select:not(.menu-right select)"], ["標籤", ".ui-tag,.ui-badge,.ui-status-tag", "tag", "sans-light"], ["選項", ".ui-chip"], ["⋯", ".ui-row-menu"]];
  /** tokens.css 沒有用途變數的那幾種：大小定在這裡，四種組合、每一頁都照這個 */
  const FIELD = { 字級: 13, 字距: 0 }; // 字型照那個位置的 --float-art-sans-light（使用者換字體、粗一點的字重都跟著）
  const FIXED = { 返回: { 高: 44, 寬: 44, 位置: 8 }, 開關: { 高: 25, 寬: 44, 圓角: 13 }, 下拉: { ...FIELD, 高: 44, 圓角: 14 }, 輸入框: { ...FIELD, 高: 44, 圓角: 14 }, 數字框: { ...FIELD, 高: 30, 圓角: 10 } };
  /** 這個字實際畫出來是哪一套：前面只有英文數字的字型，中文輪不到它 */
  const covers = new Map(), inRange = (range, code) => { if (!covers.has(range)) covers.set(range, range.split(",").map(r => r.trim().slice(2).split("-").map(h => parseInt(h, 16)))); return covers.get(range).some(([a, b = a]) => code >= a && code <= b); };
  const face = (s, text) => { const names = s.fontFamily.split(",").map(n => n.trim().replace(/["']/g, "")), code = (text?.match(/[\u4e00-\u9fff]/)?.[0] ?? text?.trim())?.codePointAt(0); /* 有中文就看中文：數字開頭的標題，數字本來就用另一套 */ if (!code) return names[0]; for (const n of names) { if (/emoji|symbol/i.test(n)) continue; const own = [...document.fonts].filter(f => f.family.replace(/["']/g, "") === n); if (!own.length || own.some(f => inRange(f.unicodeRange, code))) return n; } return names[0]; };
  /** 整串字型實際用到哪幾套：中文那一套，前面另有專管數字的就一起寫（明體＋黑體＋數字字型本來就混著用，比的是同一種用途有沒有拿錯） */
  const family = s => { const digit = face(s, "0"), text = face(s, "中"); return digit === text ? text : `${digit}＋${text}`; };
  const round = n => Math.round(n * 100) / 100;
  const type = s => { const size = parseFloat(s.fontSize); return { 字級: round(size), 粗細: s.fontWeight, 行高: round(parseFloat(s.lineHeight) / size), 字距: round((parseFloat(s.letterSpacing) || 0) / size), 字型: family(s) }; };
  /** 標準：在同一個位置放一個看不見的字，照 tokens.css 的用途變數算 */
  /** 同樣的變數算出來的標準一樣，記著用：每量一個就放進頁面再拿掉，長的頁面（預設編輯）要十秒 */
  const standards = new Map(), standard = (el, use, face) => { const c = getComputedStyle(el.parentElement), key = [use, face, c.fontFamily, ...[`--float-art-${face}`, `--text-${use}`, `--text-${use}-line`, `--text-${use}-track`, "--app-text-scale", "--float-weight"].map(k => c.getPropertyValue(k))].join("|"); if (standards.has(key)) return { ...standards.get(key) }; const p = document.createElement("i"); p.style.cssText = `all:initial;position:absolute;visibility:hidden;font-family:var(--float-art-${face});font-size:calc(var(--text-${use}) * var(--app-text-scale, 1));line-height:var(--text-${use}-line);letter-spacing:var(--text-${use}-track);font-weight:var(--float-weight, 400)`; el.parentElement.append(p); const out = type(getComputedStyle(p)); p.remove(); standards.set(key, { ...out }); return out; };
  /** 輸入框這類沒有用途變數的：字型照放它的那個位置 */
  const fieldFont = el => { const p = document.createElement("i"); p.style.cssText = "all:initial;position:absolute;visibility:hidden;font-family:var(--float-art-sans-light)"; el.parentElement.append(p); const out = family(getComputedStyle(p)); p.remove(); return out; };
  const roles = () => ROLES.flatMap(([role, selector, use, face]) => [...document.querySelectorAll(selector)].filter(e => inView(e) && !e.ownerSVGElement && !e.closest(SMALL)).map(el => {
    // 彈窗疊在照片上，標題和按鈕用粗一級的同一套明體（styles/system-dialog.css）
    const s = getComputedStyle(el), r = rect(el), look = {}, want = use ? standard(el, use, face === "serif" && el.closest(".modal-dialog") ? "serif-regular" : face) : FIXED[role] && { ...FIXED[role], ...("字級" in FIXED[role] && { 字型: fieldFont(el) }) };
    if (el.innerText?.trim() || el.matches("input,select")) Object.assign(look, type(s));
    if (el.matches("input,select")) delete look.行高; // 單行的框，行高看不出來
    if (/返回|開關|輸入框|數字框|下拉|選項|⋯|按鈕/.test(role)) { look.高 = Math.round(r.height); if (framed(s) || role === "返回") look.圓角 = Math.round(Math.min(parseFloat(s.borderRadius) || 0, r.height / 2)); }
    if (role === "選項" && (rowsOf(el) > 1 || el.querySelector("img,[class*=avatar]"))) { delete look.高; delete look.圓角; } // 兩行字或有頭像的選項本來就高，只比字
    if (/返回|開關|⋯/.test(role)) look.寬 = Math.round(r.width);
    if (role === "返回") look.位置 = Math.round(r.left);
    if (role === "按鈕") { const root = getComputedStyle(document.documentElement), px = k => parseFloat(root.getPropertyValue(k)), large = Math.abs(r.height - px("--btn-large")) < Math.abs(r.height - px("--btn-small")), h = px(large ? "--btn-large" : "--btn-small");
      const c = content(el), side = Math.min(c.l - r.left, r.right - c.r), pad = innerWidth <= 360 && el.matches(".flex-1,.w-full") ? 8 : px(large ? "--btn-large-pad" : "--btn-small-pad"); /* 窄手機平分一排的按鈕至少留 8（components.css 的 .ui-btn） */ if (el.innerText.trim() && c.r > c.l && side < pad - 1) look.內距 = Math.round(side); /* 字離邊緣看起來有多遠；撐滿一整列的按鈕兩邊本來就空 */ Object.assign(want, { 高: h, 圓角: h / 2, 內距: pad }); if (rowsOf(el) > 1) { delete look.高; delete look.圓角; } }
    return { role, name: name(el).slice(0, 16), at: where(el), look, want };
  }));
  /** 有自己美術風格的 App：不拿系統的標準比，只看它自己各頁的標題、彈窗標題、按鈕是不是同一種字、同一種粗細、同一種高度 */
  const ownRoles = () => {
    const out = [], put = (role, el, extra = {}) => { if (!inView(el) || !onTop(el) || el.ownerSVGElement || el.closest(SMALL) || !el.innerText?.trim()) return; const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let first; while ((first = walk.nextNode()) && !first.data.trim()); const deep = first?.parentElement ?? el /* 看得到的第一個字用的那一層；聊天室的標題外層和字不同層 */, s = getComputedStyle(deep), r = rect(el);
      out.push({ role, name: name(el).slice(0, 16), at: where(el), look: { 字級: round(parseFloat(s.fontSize)), 粗細: s.fontWeight, 字型: family(s), ...extra(r, getComputedStyle(el)) } }); };
    const size = () => ({}), frame = (r, s) => ({ 高: Math.round(r.height), 圓角: Math.round(Math.min(parseFloat(s.borderRadius) || 0, r.height / 2)) });
    for (const el of document.querySelectorAll(".page-title,.page-header h1")) put("頁面標題", el, size);
    for (const el of document.querySelectorAll("[role=dialog] :is(h1,h2,h3):not(article *),.modal-title")) put("彈窗標題", el, size);
    for (const el of document.querySelectorAll("[role=dialog] footer button,.modal-footer button")) put("彈窗按鈕", el, frame);
    return out;
  };
  /** 這一頁長什麼樣（有哪些元件、標題）和可以按的東西。找路和對覆蓋清單用。同一種元件最多列 14 顆，資料列不會列到爆 */
  const layout = () => {
    const parts = new Set(), labels = [], seen = {};
    for (const e of document.querySelectorAll(".phone-app-pane *, .modal-overlay *, .binding-sheet *, [role=dialog] *, .chat-room-wrapper *")) if (!e.ownerSVGElement && shown(e) && rect(e).width > 2) parts.add(tag(e));
    for (const e of document.querySelectorAll(".page-title,.modal-title,[role=dialog] h1,[role=dialog] h2,[role=dialog] h3,header h1,header h2")) if (inView(e) && name(e)) parts.add(`標題：${name(e).slice(0, 30)}`);
    const layer = [...document.querySelectorAll(".modal-overlay,[role=dialog]")].filter(inView).at(-1) ?? document;
    for (const e of layer.querySelectorAll("*")) { if (!(e.matches(CTL) || clickable(e)) || e.disabled || !shown(e) || rect(e).width < 3 || e.matches("[role=switch],input,textarea,select,.modal-dialog .ui-btn-danger,.page-back-btn")) continue;
      const said = name(e).split("/")[0].slice(0, 30).trim(), kind = where(e); if (!said || labels.includes(said) || /^(返回|關閉|取消|上一頁)$/.test(said)) continue; if ((seen[kind] = (seen[kind] ?? 0) + 1) > 14) continue; labels.push(said); }
    return { parts: [...parts], labels };
  };
  // ── 卡片和沒有底的列：照用途看內容離邊多遠 ──
  /** 一塊裡面畫得出來的東西佔到哪裡：字的行框、圖示的線、有框的小塊、輸入框 */
  const extent = el => {
    const q = { l: 1e9, r: -1e9, t: 1e9, b: -1e9, last: null }, put = (a, node) => { if (a.right - a.left < .5 || a.bottom - a.top < .4) return; q.l = Math.min(q.l, a.left); q.t = Math.min(q.t, a.top); q.b = Math.max(q.b, a.bottom); if (a.right > q.r) { q.r = a.right; q.last = node; } };
    const inside = e => { for (let p = e; p && p !== el; p = p.parentElement) { if (!/absolute|fixed|sticky/.test(getComputedStyle(p).position)) continue; const host = p.offsetParent, a = rect(p), b = host && rect(host); if (!host || host === el || !el.contains(host) || a.top < b.top - 4 || a.bottom > b.bottom + 4) return false; p = host; } return true; }; // 浮在角落的不算；疊在自己那一列裡置中的（標題）算
    for (const svg of el.querySelectorAll("svg")) if (shown(svg) && inside(svg)) put(drawn(svg), svg);
    for (const e of el.querySelectorAll("*")) if (!e.ownerSVGElement && e.tagName !== "svg" && shown(e) && inside(e) && (e.matches("img,input:not([type=range]),textarea,select,video,canvas,iframe") || framed(getComputedStyle(e)) && (rect(e).height >= 2 || rect(e).width < rect(el).width * .6 /* 短短一條是裝飾，滿版的是分隔線 */) || e.matches(CTL) && e.innerText?.trim() && [...e.parentElement.children].some(k => k !== e && k.matches(CTL) && framed(getComputedStyle(k))) /* 一組選項只有選中的有底：每一顆都看外框 */)) put(rect(e), e);
    for (const e of el.querySelectorAll("input[type=range]")) if (shown(e) && inside(e)) { const a = rect(e), y = (a.top + a.bottom) / 2; put({ left: a.left, right: a.right, top: y - 8, bottom: y + 8 }, e); } // 滑桿看得到的是中間那條和圓鈕，不是 44 高的框
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let node; while ((node = walk.nextNode())) if (node.data.trim() && shown(node.parentElement) && inside(node.parentElement)) { const range = document.createRange(); range.selectNodeContents(node); const clip = [...function* () { for (let p = node.parentElement; p && p !== el; p = p.parentElement) if (/hidden|clip/.test(getComputedStyle(p).overflowX)) yield rect(p); }()]; for (const a of range.getClientRects()) put({ left: Math.max(a.left, ...clip.map(c => c.left)), right: Math.min(a.right, ...clip.map(c => c.right)), top: Math.max(a.top, ...clip.map(c => c.top)), bottom: Math.min(a.bottom, ...clip.map(c => c.bottom)) }, node.parentElement); } // 太長收成「…」、只留兩行的字，畫得出來的只到框邊
    return q.last ? q : null;
  };
  /** 卡片：有底或有框、比一顆按鈕大的一塊。列：照左右排、從最左排到最右的一行（有沒有底、裡面有沒有輸入框都算） */
  const cards = () => [...document.querySelectorAll("body *")].filter(e => { if (e.ownerSVGElement || e.matches("input,textarea,select,img,button,[role=button],[role=switch]") || !shown(e) || e.closest(SMALL)) return false; const r = rect(e); return r.width > innerWidth * .5 && r.width < innerWidth - 4 && r.height > 48 && r.left >= 0 && r.right <= innerWidth && framed(getComputedStyle(e)); });
  /** 可以放大縮小的畫布裡（關係牆）：現在看到的尺寸跟著縮放變，不拿來比留白 */
  const zoomed = el => { for (let p = el; p && p !== document.body; p = p.parentElement) { const m = /matrix\(([^)]*)\)/.exec(getComputedStyle(p).transform); if (m) { const [a, b] = m[1].split(",").map(parseFloat); if (Math.hypot(a, b) < .9) return true; } } return false; };
  const padRules = () => {
    const out = [], add = (rule, el, value) => out.push({ rule, name: name(el).slice(0, 24) || tag(el), at: where(el), value });
    const veil = [...document.querySelectorAll(".modal-overlay,[role=dialog]")].filter(inView).at(-1); // 有彈窗蓋著就只看彈窗裡的
    for (const card of cards()) {
      const r = rect(card); if (veil && !veil.contains(card) && (!card.contains(veil) || getComputedStyle(veil).position === "fixed" /* 彈窗寫在卡片裡面、但蓋滿整個畫面：後面那張不跟彈窗混在一起比 */) || !inView(card) || zoomed(card) || card.scrollHeight > card.clientHeight + 2 || scrollParent(card, "X")) continue;
      const q = extent(card); if (!q) continue;
      const top = q.t - r.top, bottom = r.bottom - q.b, left = q.l - r.left, right = r.right - q.r, edge = card.querySelector("img,canvas,video") || getComputedStyle(card).backgroundImage.includes("url(");
      // 上下：卡片裡第一樣東西離上緣、最後一樣離下緣要差不多；照片卡、自己固定高度的版面另外看
      if (!edge && r.height < 420 && !(parseFloat(getComputedStyle(card).minHeight) >= r.height - 1) /* 固定高度的對話框：字少的時候下面本來就空 */ && top > 2 && bottom > 2 /* 色票、標題底貼滿上緣或下緣的是版面 */ && Math.abs(top - bottom) > 8 && Math.min(top, bottom) < 30) add("卡片上下留白不一", card, `上 ${top.toFixed(0)} 下 ${bottom.toFixed(0)}`);
      if (!edge && Math.min(left, right) < 5 && left > -1 && right > -1 && Math.max(left, right) > 8) add("貼到卡片邊", card, `左 ${left.toFixed(0)} 右 ${right.toFixed(0)}`);
      // 同一張卡裡一列一列：字的起點、右邊控制項的右緣要切齊
      const rows = [...card.querySelectorAll("*")].filter(e => !e.ownerSVGElement && shown(e) && /flex|grid/.test(getComputedStyle(e).display) && getComputedStyle(e).flexDirection !== "column" && rect(e).width > r.width * .7 && rect(e).height >= 28 && rect(e).height < 120 && !/absolute/.test(getComputedStyle(e).position)).filter((e, _, all) => !all.some(o => o !== e && o.contains(e)) && !(e.matches(CTL) && framed(getComputedStyle(e)) && /center/.test(getComputedStyle(e).justifyContent)) /* 直著疊的幾顆按鈕，字本來就各自置中 */);
      const spans = rows.map(e => ({ e, q: extent(e) })).filter(x => x.q && !scrollParent(x.q.last, "X"));
      // 同一種才比（圖示跟圖示、有框的跟有框的、字跟字）；圖示形狀不同，左緣看外框
      const kind = e => e.matches("svg") ? "圖示" : e.closest("[role=switch]") || framed(getComputedStyle(e)) || e.matches("input,textarea,select,img") ? "有框的" : "字";
      /** 一列自己有框，或包在卡片裡的另一個框：看得到的邊是那個框，不是框裡的字 */
      const boxed = e => { for (let p = e; p && p !== card; p = p.parentElement) if (framed(getComputedStyle(p))) return p; return null; };
      const head = e => [...e.querySelectorAll("svg,img")].filter(shown).sort((m, n) => rect(m).left - rect(n).left)[0];
      const odd = (list, rule) => { for (const group of Object.values(Object.groupBy(list, x => x.kind))) { if (group.length < 3) continue; const sorted = group.map(x => x.at).sort((a, b) => a - b), mid = sorted[sorted.length >> 1]; if (group.filter(o => Math.abs(o.at - mid) < 1).length < group.length * .6) continue; for (const x of group) { const d = Math.abs(x.at - mid); if (d > 2 && d < 16) add(rule, x.e, `跟同一張卡其他列差 左右 ${d.toFixed(1)}`); } } };
      odd(spans.map(({ e, q }) => { const box = boxed(e); if (box) return { e, at: rect(box).left, kind: "有框的" }; const icon = head(e), at = icon && rect(icon).left < q.l + 8 ? rect(icon).left : q.l; return { e, at, kind: at === q.l && !icon ? "字" : icon && at === rect(icon).left ? "圖示" : "字" }; }), "同卡左緣不齊");
      const tiles = e => { const k = [...e.children]; return k.length >= 4 && k.every(c => c.matches(CTL) && c.className === k[0].className); }; // 一格一格的選項（色票、主題）排到哪裡算哪裡，不是靠右的東西；左緣照比
      odd(spans.filter(x => !tiles(x.e) && !(x.e.matches(CTL) && kind(x.q.last) === "字" && !/\n/.test(x.e.innerText.trim())) /* 整列就是一顆按鈕、只有一段字：字有長有短，不是靠右的東西 */ && (x.q.last.closest(`${CTL},[role=switch],select`) || r.right - x.q.r < 40)).map(({ e, q }) => boxed(e) ? { e, at: rect(boxed(e)).right, kind: "有框的" } : { e, at: q.last.matches("svg") ? rect(q.last).right : q.r, kind: kind(q.last) }), "同卡右緣不齊");
    }
    return out;
  };
  /** 換深淺色時每樣東西應該待在原地：記下看得到的字、控制項、卡片在哪、多大（ui-audit.cjs 拿兩份來比） */
  const geometry = () => {
    const out = {}, frames = {}, main = [...document.querySelectorAll("*")].find(e => e.scrollTop > 0), down = e => main?.contains(e) && main !== e ? main.scrollTop : 0; let n = 0;
    const path = e => { const bits = []; for (let p = e; p && p !== document.body; p = p.parentElement) bits.push(`${p.tagName}${[...p.parentElement.children].filter(k => !k.matches("style,script")).indexOf(p)}`); return bits.reverse().join(">"); };
    // 每一層外框也記：東西跟著外框移的，只報外框
    const frame = (e, id) => { for (let p = e; p && p !== document.body && !frames[id]; p = p.parentElement) { const r = rect(p), y = down(p); frames[id] = { at: where(p), name: name(p).slice(0, 20) || tag(p), l: r.left, r: r.right, t: r.top + y, b: r.bottom + y }; id = id.replace(/>?[^>]+$/, ""); } };
    for (const e of document.querySelectorAll("body *")) {
      if (n > 1500) break; if (e.ownerSVGElement || e.matches("style,script") || !shown(e) || e.closest(SMALL)) continue;
      const own = [...e.childNodes].filter(c => c.nodeType === 3 && c.data.trim()), box = e.matches(CTL) || e.matches("input,select,textarea,svg") || framed(getComputedStyle(e)) && rect(e).height > 20; if (!own.length && !box) continue;
      const r = rect(e); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight * 3) continue; n++;
      const item = { at: where(e), name: name(e).slice(0, 20) || tag(e), y: r.top + down(e), x: r.left };
      if (own.length) { const range = document.createRange(); range.selectNodeContents(own[0]); const a = range.getClientRects()[0]; if (a) { item.x = a.left; item.r = a.right; item.y = (a.top + a.bottom) / 2 + down(e); item.text = own[0].data.trim().slice(0, 40); item.rows = rowsOf(e); } }
      if (box) { const s = getComputedStyle(e); Object.assign(item, { w: r.width, h: r.height, pl: parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth), pr: parseFloat(s.paddingRight) + parseFloat(s.borderRightWidth) }); }
      const id = path(e); out[id] = item; frame(e, id);
    }
    return { items: out, frames };
  };
  /** 現在看到的是哪些畫面：頁面標題、彈窗裡的字、樣式名稱（surfaces.cjs 拿來對覆蓋清單） */
  const surfaces = () => {
    const lines = e => [e.getAttribute("aria-label"), ...[...e.querySelectorAll("[aria-label]")].map(k => k.getAttribute("aria-label")), ...(e.innerText || "").split("\n")].map(t => (t ?? "").trim()).filter(t => t && t.length < 60);
    // 沒標 role 的自製彈層也算（和 surfaces.cjs 從程式碼找的同一種名字）
    const layer = e => e.matches("[role=dialog],[role=alertdialog],[role=menu],.binding-sheet") || String(e.className).split(/\s+/).some(c => /^[a-z]+-[\w-]*(overlay|drawer|modal|popover)$/.test(c) && !/toast/.test(c));
    const dialogs = [...document.querySelectorAll("[role],[class*=overlay],[class*=drawer],[class*=modal],[class*=popover],.binding-sheet")].filter(e => layer(e) && inView(e)), shells = [...document.querySelectorAll(".page-shell,.phone-app-pane,.chat-room-wrapper")].filter(shown);
    return { pages: [...new Set(shells.flatMap(e => [...e.querySelectorAll(".page-title,h1,h2,header")].filter(inView).flatMap(lines)))].slice(0, 60), dialogs: [...new Set(dialogs.flatMap(lines))].slice(0, 160), classes: [...new Set([...document.querySelectorAll("[class]")].filter(e => !e.ownerSVGElement && inView(e)).flatMap(e => String(e.className).split(/\s+/)))].filter(c => /^[a-z]+-[\w-]+$/.test(c)).slice(0, 400) };
  };
  window.__ui = { roles, ownRoles, layout, geometry, surfaces, reveal, name, find, press, hold, scrollTo, prepare, restore, boxes, rules, roomTop, inView, onTop, visible: sel => [...document.querySelectorAll(sel)].filter(e => inView(e) && onTop(e)).map(name) };
})();
