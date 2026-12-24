// 介面轉繁體時，內建模型的檔案路徑曾被一起改成繁體，檔案其實是簡體檔名，所以讀不到。
// 那段期間存下的場景會帶著錯的路徑：讀取時換回真正的檔名，不改存檔。
const LEGACY_MODEL_URLS: Record<string, string> = {
  "/models/tavern/lowpoly/紅磚牆面板glb.glb": "/models/tavern/lowpoly/红砖墙面板glb.glb",
  "/models/tavern/lowpoly/單塊木牆板.glb": "/models/tavern/lowpoly/单块木墙板.glb",
  "/models/tavern/lowpoly/木質橫梁.glb": "/models/tavern/lowpoly/木质横梁.glb",
  "/models/tavern/lowpoly/木質護牆板.glb": "/models/tavern/lowpoly/木质护墙板.glb",
  "/models/tavern/lowpoly/磚柱.glb": "/models/tavern/lowpoly/砖柱.glb",
  "/models/tavern/lowpoly/拱形磚門框.glb": "/models/tavern/lowpoly/拱形砖门框.glb",
  "/models/tavern/lowpoly/古典木質門板.glb": "/models/tavern/lowpoly/古典木质门板.glb",
  "/models/tavern/lowpoly/圓形桌子.glb": "/models/tavern/lowpoly/圆形桌子.glb",
  "/models/tavern/lowpoly/木製吧檯櫃檯.glb": "/models/tavern/lowpoly/木制吧台柜台.glb",
  "/models/tavern/lowpoly/木製酒館椅子.glb": "/models/tavern/lowpoly/木制酒馆椅子.glb",
  "/models/tavern/lowpoly/吧檯椅.glb": "/models/tavern/lowpoly/吧台椅.glb",
  "/models/tavern/lowpoly/帶椅背方椅子.glb": "/models/tavern/lowpoly/带椅背方椅子.glb",
  "/models/tavern/lowpoly/豎式鋼琴.glb": "/models/tavern/lowpoly/竖式钢琴.glb",
  "/models/tavern/lowpoly/壁爐.glb": "/models/tavern/lowpoly/壁炉.glb",
  "/models/tavern/lowpoly/酒瓶陳列架.glb": "/models/tavern/lowpoly/酒瓶陈列架.glb",
  "/models/tavern/lowpoly/工業風吊燈.glb": "/models/tavern/lowpoly/工业风吊灯.glb",
  "/models/tavern/lowpoly/立式蠟燭燈.glb": "/models/tavern/lowpoly/立式蜡烛灯.glb",
  "/models/tavern/lowpoly/酒館招牌木板.glb": "/models/tavern/lowpoly/酒馆招牌木板.glb",
  "/models/tavern/lowpoly/裝飾木質邊框.glb": "/models/tavern/lowpoly/装饰木质边框.glb",
  "/models/tavern/lowpoly/木質復古裝飾面板.glb": "/models/tavern/lowpoly/木质复古装饰面板.glb",
  "/models/tavern/lowpoly/重疊的酒桶.glb": "/models/tavern/lowpoly/重叠的酒桶.glb",
  "/models/tavern/lowpoly/左輪手槍.glb": "/models/tavern/lowpoly/左轮手枪.glb",
  "/models/tavern/lowpoly/撲克牌.glb": "/models/tavern/lowpoly/扑克牌.glb",
  "/models/modern/木質護牆板.glb": "/models/modern/木质护墙板.glb",
};

export function resolveModelUrl(url: string): string {
  return LEGACY_MODEL_URLS[url] ?? url;
}
