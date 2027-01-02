// 操作驗收：真的按下去，看結果對不對、重開網頁還在不在。每條從乾淨的假資料開始，跟量畫面一起跑。
// 加新的「⋯」選單或設定頁時在這裡補一行；沒有照預期就丟錯，不會當成通過。
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const must = (ok, text) => { if (!ok) throw new Error(text); };

/** 「⋯」：打得開；點外面只關選單；刪除先問；取消不變；確認只少這一筆（和它說會一起刪的 takes）；重開還是少這一筆 */
const removes = (app, path, title, { item = "刪除", tells, takes = [] } = {}) => ({ app, name: `⋯ 刪除：${path || "首頁"}／${title}`, async run(u) {
  await u.open(app, path);
  const before = await u.menus(), menu = `${title} 的選單`;
  must(before.includes(menu) && before.length > 1, `要有「${menu}」和別的列才測得出來：${before}`);
  await u.press(menu); must(await u.sees(".binding-sheet-option"), "選單沒有打開");
  await u.tap(195, 40); must(!await u.sees(".binding-sheet-option"), "點外面沒有關選單");
  must(!await u.sees(".modal-dialog") && same(await u.menus(), before), "點外面除了關選單還動到別的");
  await u.press(menu); await u.press(item); must(await u.sees(".modal-dialog"), "刪除沒有先問");
  if (tells) must(tells.test(await u.text(".modal-dialog")), `沒有說會一起刪掉什麼：${await u.text(".modal-dialog")}`);
  await u.press("取消"); must(!await u.sees(".modal-dialog") && same(await u.menus(), before), "按取消還是變了");
  await u.press(menu); await u.press(item); await u.confirm();
  const left = before.filter(x => x !== menu && !takes.includes(x));
  must(same(await u.menus(), left), `刪掉後剩下的不對：${await u.menus()}`);
  await u.reload(); await u.open(app, path); must(same(await u.menus(), left), `重開後剩下的不對：${await u.menus()}`);
} });
/** 「⋯ → 編輯」改名：只改到這一筆，重開還在 */
const renames = (app, path, title, { save = "完成" } = {}) => ({ app, name: `⋯ 編輯：${path}／${title}`, async run(u) {
  await u.open(app, path); const before = await u.menus(), want = before.map(x => x === `${title} 的選單` ? "改過的名字 的選單" : x);
  await u.press(`${title} 的選單`); await u.press("編輯"); must(await u.type(title, "改過的名字"), "編輯頁沒有帶出原本的名字"); await u.press(save);
  must(same([...await u.menus()].sort(), [...want].sort()), `改名後的列不對：${await u.menus()}`);
  await u.reload(); await u.open(app, path); must(same([...await u.menus()].sort(), [...want].sort()), `重開後不對：${await u.menus()}`);
} });
/** 這一頁每個開關按一次：先確認真的切換了，再重開網頁看還在不在。從下面往上按，總開關最後關，才不會把還沒測的收起來 */
const keeps = path => ({ app: "settings", name: `開關重開還在：${path}`, async run(u) {
  await u.open("settings", path); const names = Object.keys(await u.switches()).reverse(); must(names.length, "這一頁沒有開關");
  for (const name of names) {
    const before = (await u.switches())[name]; must(before !== undefined, `「${name}」被前一個開關收起來，沒測到`);
    await u.flip(name); if (await u.sees(".modal-dialog")) await u.confirm(); /* 一次關很多個會先問 */
    const now = (await u.switches())[name]; must(now !== undefined && now !== before, `按了「${name}」沒有切換：還是 ${now}`);
  }
  const after = await u.switches(); await u.reload(); await u.open("settings", path); const now = await u.switches();
  const lost = [...new Set([...Object.keys(after), ...Object.keys(now)])].filter(name => after[name] !== now[name]); must(!lost.length, `重開後變回去：${lost}`);
} });

/** 聊天室捲到最頂：第一則不能被標題列、外掛條、橫幅切到；要在手機真正的狀態（聊天室搬到 body 底下）量 */
const topFits = room => ({ app: "chat", name: `捲到最頂第一則看得到：${room}`, async run(u) {
  await u.open("chat", room); const bad = [];
  for (const state of ["", "strip", "hold", "strip hold", "own", "own strip hold"]) {
    const top = await u.roomTop(state); must(top, "找不到聊天室"); must(top.portal, "不是手機的狀態，量了不算");
    if (top.gap < 10) bad.push(`${state || "平常"}：「${top.text}」離 ${top.gap}`);
  }
  must(!bad.length, `第一則要離淡出結束至少 10：${bad.join("；")}`);
} });
/** 日曆連翻：翻的時候最多兩張（底下一張、正在飛的一張，飛的那張不能有按鈕），翻完只剩一張，停在最後那個月（2027-01-01 iPhone 翻月當掉；立體翻頁要留著，所以開著動態量） */
const turnsMonth = { app: "calendar", name: "連翻四個月，翻完只剩一張月曆", async run(u) {
  await u.motion(true);
  try {
    await u.open("calendar", ""); const title = () => u.text(".calendar-month-title strong"), start = await title(); let flew = 0; must(start, "沒有開到月曆");
    for (const label of ["下個月", "上個月"]) {
      for (let i = 0; i < 4; i++) {
        must(await u.touch(label), `點不到「${label}」`);
        const sheets = await u.count(".calendar-month-grid"), flying = await u.count(".calendar-paper-flip");
        must(sheets <= 2 && flying <= 1, `翻到一半有 ${sheets} 張月曆、${flying} 張在飛`);
        flew += flying;
        must(!await u.count(".calendar-paper-flip button"), "正在飛的那張還帶著按鈕");
      }
      await u.wait(900); must(await u.count(".calendar-month-grid") === 1 && !await u.count(".calendar-paper-flip, [data-turning]"), "翻完沒有收乾淨");
      const [y, m] = start.match(/\d+/g).map(Number), at = new Date(y, m - 1 + (label === "下個月" ? 4 : 0), 1), now = await title();
      must(now === `${at.getFullYear()} 年 ${at.getMonth() + 1} 月`, `按「${label}」四次後停在 ${now}`);
    }
    must(flew, "看不到往上掀的翻頁：動畫是負責人選過的，不能拿掉");
  } finally { await u.motion(false); }
} };
const FLOWS = [
  turnsMonth,
  removes("settings", "通知/LINE 接入", "阿晴", { item: "刪除 Bot" }),
  removes("settings", "通知/微信接入", "阿晴", { item: "刪除 Bot" }),
  removes("chat", "阿晴/更多/全螢幕特效", "生日快樂、恭喜", { item: "刪除規則" }),
  removes("settings", "聊天工具箱", "天氣工具", { tells: /1 個|子工具/, takes: ["查天氣 的選單"] }),
  removes("settings", "聊天工具箱", "單獨的查詢工具"),
  removes("settings", "聊天工具箱", "早晨組合", { tells: /1 個|子工具/ }),
  removes("settings", "聊天工具箱", "筆記伺服器"),
  renames("settings", "聊天工具箱", "天氣工具"),
  renames("settings", "聊天工具箱", "單獨的查詢工具"),
  ...["主動功能", "主動功能/自己傳語音", "主動功能/隨機找你", "通知", "資料管理", "聊天工具箱", "通知/LINE 接入"].map(keeps),
  ...["阿晴", "三人群", "桌布群"].map(topFits),
];
module.exports = Object.assign(FLOWS, { removes, renames, keeps, topFits });
