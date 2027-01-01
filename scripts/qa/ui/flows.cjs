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
/** 這一頁每個開關按一次，重開網頁後要是按完的樣子 */
const keeps = path => ({ app: "settings", name: `開關重開還在：${path}`, async run(u) {
  await u.open("settings", path); const names = Object.keys(await u.switches()); must(names.length, "這一頁沒有開關");
  for (const name of names) await u.flip(name);
  const after = await u.switches(); await u.reload(); await u.open("settings", path); const now = await u.switches();
  const lost = Object.keys(after).filter(name => after[name] !== now[name]); must(!lost.length, `重開後變回去：${lost}`);
} });

module.exports = [
  removes("settings", "通知/LINE 接入", "阿晴", { item: "刪除 Bot" }),
  removes("settings", "通知/微信接入", "阿晴", { item: "刪除 Bot" }),
  removes("chat", "阿晴/更多/全螢幕特效", "生日快樂、恭喜", { item: "刪除規則" }),
  removes("settings", "聊天工具箱", "天氣工具", { tells: /1 個|子工具/, takes: ["查天氣 的選單"] }),
  removes("settings", "聊天工具箱", "單獨的查詢工具"),
  removes("settings", "聊天工具箱", "早晨組合", { tells: /1 個|子工具/ }),
  removes("settings", "聊天工具箱", "筆記伺服器"),
  renames("settings", "聊天工具箱", "天氣工具"),
  renames("settings", "聊天工具箱", "單獨的查詢工具"),
  ...["主動功能", "主動功能/隨機找你", "通知", "資料管理", "聊天工具箱", "通知/LINE 接入"].map(keeps),
];
