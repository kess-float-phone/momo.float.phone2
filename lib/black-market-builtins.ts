import type { BlackMarketRenderRule, BlackMarketTheaterTemplate } from "./black-market-types";

const BUILTIN_AUTHOR_ID = "black_market_operator";
const BUILTIN_AUTHOR_NAME = "OPERATOR_03";
const BUILTIN_CREATED_AT = "2026-05-15T00:00:00.000Z";

// Each theater has its OWN per-turn "form": a distinct set of render rules +
// CSS skin + output contract, so they don't feel like recolors of one template.
// Across every theater the convention is: inline rules first, then single-line
// (delimiter-closed) blocks, then the greedy prose-style block last, and the
// contract pins a fixed output order so greedy blocks never swallow each other.

const RULE_ACT: BlackMarketRenderRule = {
  id: "act", name: "動作", pattern: "\\*([^*\\n]+)\\*", flags: "g",
  className: "bm-act", template: "<span class=\"bm-act\">$1</span>",
};
const RULE_LINE: BlackMarketRenderRule = {
  id: "line", name: "臺詞", pattern: "「([^」\\n]+)」", flags: "g",
  className: "bm-line", template: "<span class=\"bm-line\">「$1」</span>",
};

/** Optional full-canvas guidance. Kept free-form per theater so the AI improvises
 *  a different canvas each time instead of cloning one skeleton. */
function optionalCanvasNote(idea: string): string {
  return [
    "",
    "【可選 · 整屏畫布】僅當 {{char}} 出現強烈情緒 / 失控邊緣 / 明顯口是心非時，才在所有文本塊之後追加一個 ```html 程式碼塊``` 作為整屏畫布；普通推進不要輸出，也別輸出空程式碼塊。",
    "畫布是獨立 iframe，可自帶 <style>/<script>，高度控制在 320px 內，不依賴外部資源；要讓玩家做選擇就給元素加 data-action=\"一句玩家行動\"（點選即作為玩家行動回填）。程式碼裡別用英文雙引號和反斜槓。",
    "適合這一檔案的畫布方向（自由發揮、每次可不同，別照搬模板）：" + idea,
  ].join("\n");
}

// ── 吐真劑：測謊儀讀數 + 脫口而出的真話 ──
const RULES_VERITAS: BlackMarketRenderRule[] = [
  RULE_ACT,
  RULE_LINE,
  {
    id: "blurt-inline", name: "沒藏住", pattern: "〔([^〕]+)〕", flags: "g",
    className: "bm-blurt", template: "<span class=\"bm-blurt\">$1</span>",
  },
  {
    id: "poly", name: "測謊讀數", pattern: "【測謊\\|([^|【】]*)\\|([^|【】]*)】", flags: "g",
    className: "bm-poly",
    template: "<div class=\"bm-poly\"><div class=\"bm-poly-top\"><span class=\"bm-poly-q\">$1</span><span class=\"bm-poly-v\">$2</span></div><div class=\"bm-poly-wave\"><i></i></div></div>",
  },
  {
    id: "prose", name: "正文", pattern: "【正文】\\s*([\\s\\S]*?)(?=\\n【|$)", flags: "g",
    className: "bm-prose", template: "<div class=\"bm-prose\">$1</div>",
  },
  {
    id: "blurt-box", name: "真話", pattern: "【真話】\\s*([\\s\\S]*?)(?=\\n【|$)", flags: "g",
    className: "bm-blurt-box",
    template: "<div class=\"bm-blurt-box\"><span class=\"bm-blurt-tag\">脫口而出</span>$1</div>",
  },
];
const CSS_VERITAS = [
  ".bm-prose{margin:10px 0;padding:4px 2px 4px 14px;border-left:2px solid rgba(101,240,164,.22);color:#d7e4df;font-size:calc(14px*var(--app-text-scale,1));line-height:1.95;white-space:pre-line;}",
  ".bm-act{color:#7e9a8c;font-style:italic;}",
  ".bm-line{color:#9ef0c4;font-weight:600;}",
  ".bm-blurt{color:#eafff3;font-weight:700;background:rgba(101,240,164,.16);padding:0 4px;border-radius:3px;}",
  ".bm-poly{margin:12px 0;padding:12px 14px;border:1px solid rgba(101,240,164,.2);border-radius:12px;background:linear-gradient(180deg,#0c1714,#08110d);}",
  ".bm-poly-top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;}",
  ".bm-poly-q{font-size:calc(12.5px*var(--app-text-scale,1));color:#cfe0d6;}",
  ".bm-poly-v{flex:0 0 auto;font-size:calc(12px*var(--app-text-scale,1));font-weight:700;color:#65f0a4;white-space:nowrap;}",
  ".bm-poly-wave{position:relative;height:26px;border-radius:6px;overflow:hidden;background:repeating-linear-gradient(90deg,rgba(101,240,164,.08) 0 1px,transparent 1px 14px),#06100c;}",
  ".bm-poly-wave i{position:absolute;top:50%;left:0;right:0;height:2px;background:linear-gradient(90deg,transparent,#65f0a4,transparent);box-shadow:0 0 10px #65f0a4;animation:bm-poly-scan 2.4s linear infinite;}",
  "@keyframes bm-poly-scan{0%{transform:translateY(-7px) scaleY(1)}25%{transform:translateY(6px) scaleY(2.6)}50%{transform:translateY(-5px) scaleY(1.4)}75%{transform:translateY(8px) scaleY(3)}100%{transform:translateY(-7px) scaleY(1)}}",
  ".bm-blurt-box{position:relative;margin:12px 0;padding:14px;border:1px solid rgba(101,240,164,.32);border-radius:12px;background:rgba(101,240,164,.07);color:#eafff3;font-size:calc(13.5px*var(--app-text-scale,1));line-height:1.8;font-weight:600;box-shadow:inset 0 0 24px rgba(101,240,164,.12);}",
  ".bm-blurt-tag{display:inline-block;margin-right:8px;padding:1px 8px;border-radius:999px;background:#65f0a4;color:#06100c;font-size:calc(10px*var(--app-text-scale,1));font-weight:800;letter-spacing:.05em;vertical-align:middle;}",
].join("\n");
const CONTRACT_VERITAS = [
  "每輪嚴格按【固定順序】輸出，前面是純文本（正則+CSS 渲染），最後一塊可選：",
  "",
  "① 測謊讀數（必出，一行）：【測謊|本輪被逼問或觸發的核心問題|讀數】",
  "  · 讀數 = 真實度百分比 + 一個體徵詞，例：94% · 喉嚨打結。會渲染成一臺抖動的測謊儀。",
  "  · 示例：【測謊|你今晚到底要去見誰|94% · 喉嚨打結】",
  "",
  "② 正文（必出）：【正文】 另起，承接玩家上一句，把「藥效逼供」往前推一步。",
  "  · 第二人稱「你」，不少於 600 字，2-4 段。動作用 *星號*、臺詞用「直角引號」。",
  "  · ta 最想藏卻沒藏住的半句用 〔尖括號〕標住（會高亮）。反應解讀留白，別替 ta 定性。",
  "",
  "③ 真話（必出）：【真話】 另起，寫 ta 這一輪不受控、脫口而出的一句完整真心話（會渲染成醒目卡片）。是真心，不是敷衍。",
  optionalCanvasNote("一臺測謊儀——抖動的波形線配真實度讀數，強節點時波形劇烈跳動甚至爆表。"),
].join("\n");

// ── 夢境錄影帶：電影膠片幀 + 夢境象徵 + 寬銀幕旁白 ──
const RULES_OPHIRA: BlackMarketRenderRule[] = [
  RULE_ACT,
  RULE_LINE,
  {
    id: "film", name: "膠片幀", pattern: "【膠片\\|([^|【】]*)\\|([^|【】]*)\\|([^|【】]*)】", flags: "g",
    className: "bm-film",
    template: "<div class=\"bm-film\"><div class=\"bm-film-cell\">$1</div><div class=\"bm-film-cell\">$2</div><div class=\"bm-film-cell\">$3</div></div>",
  },
  {
    id: "sym", name: "夢境象徵", pattern: "【象徵\\|([^|【】]*)\\|([^|【】]*)】", flags: "g",
    className: "bm-sym",
    template: "<span class=\"bm-sym\"><span class=\"bm-sym-i\">$1</span><span class=\"bm-sym-arrow\">→</span><span class=\"bm-sym-m\">$2</span></span>",
  },
  {
    id: "prose", name: "夢境旁白", pattern: "【正文】\\s*([\\s\\S]*?)(?=\\n【|$)", flags: "g",
    className: "bm-dream-prose", template: "<div class=\"bm-dream-prose\">$1</div>",
  },
];
const CSS_OPHIRA = [
  ".bm-dream-prose{margin:10px 0;padding:10px 14px;border-left:2px solid rgba(244,168,212,.22);color:#ece4f2;font-size:calc(14px*var(--app-text-scale,1));line-height:1.95;white-space:pre-line;font-style:italic;}",
  ".bm-act{color:#b48ac4;font-style:normal;}",
  ".bm-line{color:#f0a8d4;font-weight:600;font-style:normal;}",
  ".bm-film{display:flex;gap:6px;margin:12px 0;padding:8px 6px;border-radius:8px;background:#0a0710;border-top:3px dotted rgba(244,168,212,.4);border-bottom:3px dotted rgba(244,168,212,.4);}",
  ".bm-film-cell{flex:1;min-width:0;padding:16px 8px;border-radius:4px;background:radial-gradient(ellipse at 50% 30%,rgba(244,168,212,.14),transparent 70%),#14101c;border:1px solid rgba(244,168,212,.16);text-align:center;font-size:calc(11.5px*var(--app-text-scale,1));color:#e4d8ec;line-height:1.45;}",
  ".bm-sym{display:inline-flex;align-items:center;gap:6px;margin:6px 6px 2px 0;padding:5px 11px;border-radius:999px;background:rgba(240,168,212,.1);border:1px solid rgba(240,168,212,.24);font-size:calc(11.5px*var(--app-text-scale,1));}",
  ".bm-sym-i{color:#f0a8d4;font-weight:700;}",
  ".bm-sym-arrow{color:#8a5f92;}",
  ".bm-sym-m{color:#c8a8d4;}",
].join("\n");
const CONTRACT_OPHIRA = [
  "每輪嚴格按【固定順序】輸出：",
  "",
  "① 膠片幀（必出，一行）：【膠片|幀一|幀二|幀三】 三個夢境關鍵畫面，各 4-10 字，會渲染成一條電影膠片。",
  "  · 示例：【膠片|空蕩的走廊|沒接的電話|背對你的人】",
  "",
  "② 象徵（必出，1-2 個，各一行）：【象徵|夢裡的意象|它在暗示什麼】 點出本輪夢的象徵，但別替 {{char}} 把話挑明承認。",
  "  · 示例：【象徵|那扇關不上的門|ta 怕你隨時會走】",
  "",
  "③ 正文（必出）：【正文】 另起，一半是夢境旁白（朦朧、象徵、寬銀幕感），一半是 {{char}} 看著投影時的現實反應。",
  "  · 第二人稱「你」，不少於 600 字，2-4 段。動作用 *星號*、臺詞用「直角引號」。夢不必合邏輯，但要有畫面。",
  optionalCanvasNote("一卷正在放映的夢境膠片 / 流動的投影光斑——可點選某一幀把它「看清」。"),
].join("\n");

// ── 讀心術：訊號條 + 表層臺詞 + 故障噪點的未出口唸頭 ──
const RULES_NEURO: BlackMarketRenderRule[] = [
  RULE_ACT,
  RULE_LINE,
  {
    id: "signal", name: "訊號", pattern: "【訊號\\|([^|【】]*)\\|([^|【】]*)】", flags: "g",
    className: "bm-signal",
    template: "<div class=\"bm-signal\"><span class=\"bm-signal-k\">$1</span><span class=\"bm-signal-bars\"><i></i><i></i><i></i><i></i><i></i></span><span class=\"bm-signal-v\">$2</span></div>",
  },
  {
    id: "prose", name: "正文", pattern: "【正文】\\s*([\\s\\S]*?)(?=\\n【|$)", flags: "g",
    className: "bm-prose", template: "<div class=\"bm-prose\">$1</div>",
  },
  {
    id: "inner", name: "未出口", pattern: "【內層】\\s*([\\s\\S]*?)(?=\\n【|$)", flags: "g",
    className: "bm-inner", template: "<div class=\"bm-inner\">$1</div>",
  },
];
const CSS_NEURO = [
  ".bm-prose{margin:10px 0;padding:4px 2px 4px 14px;border-left:2px solid rgba(110,231,249,.22);color:#dbe7ef;font-size:calc(14px*var(--app-text-scale,1));line-height:1.95;white-space:pre-line;}",
  ".bm-act{color:#7a9aa8;font-style:italic;}",
  ".bm-line{color:#a8d8ff;font-weight:600;}",
  ".bm-signal{display:flex;align-items:center;gap:10px;margin:12px 0;padding:9px 13px;border:1px solid rgba(110,231,249,.2);border-radius:12px;background:#0a141a;}",
  ".bm-signal-k{font-size:calc(10px*var(--app-text-scale,1));letter-spacing:.12em;text-transform:uppercase;color:#8aa0b0;}",
  ".bm-signal-bars{display:inline-flex;align-items:flex-end;gap:3px;height:16px;}",
  ".bm-signal-bars i{width:4px;background:#6ee7f9;border-radius:1px;box-shadow:0 0 8px rgba(110,231,249,.5);animation:bm-eq 1.1s ease-in-out infinite;}",
  ".bm-signal-bars i:nth-child(1){height:40%;animation-delay:0s}",
  ".bm-signal-bars i:nth-child(2){height:70%;animation-delay:.15s}",
  ".bm-signal-bars i:nth-child(3){height:100%;animation-delay:.3s}",
  ".bm-signal-bars i:nth-child(4){height:60%;animation-delay:.45s}",
  ".bm-signal-bars i:nth-child(5){height:85%;animation-delay:.6s}",
  "@keyframes bm-eq{0%,100%{transform:scaleY(.5)}50%{transform:scaleY(1)}}",
  ".bm-signal-v{margin-left:auto;font-size:calc(12px*var(--app-text-scale,1));font-weight:700;color:#6ee7f9;}",
  ".bm-inner{position:relative;margin:14px 0 12px;padding:13px 14px;border:1px dashed rgba(110,231,249,.34);border-radius:12px;background:#06101a;color:#cdebf5;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:calc(12.5px*var(--app-text-scale,1));line-height:1.85;white-space:pre-line;text-shadow:1.2px 0 rgba(255,0,80,.45),-1.2px 0 rgba(0,200,255,.45);}",
  ".bm-inner::before{content:\"未出口\";position:absolute;top:-9px;left:12px;padding:1px 8px;background:#06101a;color:#6ee7f9;font-size:calc(9px*var(--app-text-scale,1));letter-spacing:.18em;}",
  ".bm-inner::after{content:\"\";position:absolute;inset:0;pointer-events:none;border-radius:12px;background:repeating-linear-gradient(0deg,rgba(110,231,249,.05) 0 1px,transparent 1px 3px);}",
].join("\n");
const CONTRACT_NEURO = [
  "每輪嚴格按【固定順序】輸出：",
  "",
  "① 訊號（必出，一行）：【訊號|讀心訊號強度詞|{{char}}的遮蔽狀態】 會渲染成訊號條。",
  "  · 示例：【訊號|清晰|遮蔽失效】 或 【訊號|時斷時續|開始設防】",
  "",
  "② 正文（必出）：【正文】 另起，寫 {{char}} 說出口的話與外在反應，把「讀心 vs 設防」推進一步。",
  "  · 第二人稱「你」，不少於 600 字，2-4 段。臺詞用「直角引號」、動作用 *星號*。",
  "",
  "③ 未出口（必出）：【內層】 另起，寫 {{char}} 這一輪在心裡真正閃過、絕不會說出口的 2-4 句（會渲染成故障噪點塊）。必須是新的潛臺詞/顧慮/慾望，不能照抄臺詞。",
  optionalCanvasNote("視野邊緣的念頭噪點牆——錯位的紅藍重影、掃描線，強節點時噪點暴漲刷屏。"),
].join("\n");

function makeTemplate(input: Omit<BlackMarketTheaterTemplate, "authorId" | "authorName" | "source" | "version" | "allowExternalControl" | "purchaseCount" | "rating" | "createdAt" | "updatedAt">): BlackMarketTheaterTemplate {
  return {
    ...input,
    authorId: BUILTIN_AUTHOR_ID,
    authorName: BUILTIN_AUTHOR_NAME,
    source: "builtin",
    version: 2,
    allowExternalControl: false,
    purchaseCount: 0,
    rating: 4.9,
    createdAt: BUILTIN_CREATED_AT,
    updatedAt: BUILTIN_CREATED_AT,
  };
}

// ───────────────────────── Opening canvases ─────────────────────────
// Each is a self-contained HTML doc. The app injects the Theater bridge and a
// resize observer before </body>, so we only call Theater.* and rely on it.

const OPENING_VERITAS = String.raw`<!doctype html><html lang="zh"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@300;400;600&family=Cinzel:wght@500&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{background:#050807;color:#d7e4df;font-family:"Noto Serif SC",serif;min-height:100vh;overflow-x:hidden;background-image:radial-gradient(ellipse at 50% 0%,#0c1a12 0%,transparent 55%),radial-gradient(ellipse at 80% 100%,#0a140e 0%,transparent 55%);padding-bottom:26px}
.wrap{max-width:600px;margin:0 auto;position:relative}
.scan{position:absolute;inset:0;pointer-events:none;z-index:1;background:repeating-linear-gradient(180deg,rgba(101,240,164,.05),rgba(101,240,164,.05) 1px,transparent 1px,transparent 4px);opacity:.5}
.head{text-align:center;padding:40px 22px 14px;position:relative;z-index:3}
.kick{font-family:"Cinzel",serif;font-size:.6rem;letter-spacing:.46em;color:#3f6b51;text-transform:uppercase;opacity:0;animation:rise 1s .2s both}
.name{font-weight:300;font-size:2.4rem;letter-spacing:.2em;color:#65f0a4;text-indent:.2em;text-shadow:0 0 30px rgba(101,240,164,.45);margin-top:12px;opacity:0;animation:rise 1.1s .45s both,flick 7s 2s infinite}
.latin{font-size:.82rem;font-style:italic;letter-spacing:.05em;color:#7a9a8a;margin-top:9px;opacity:0;animation:rise 1s .8s both}
.rule{width:0;height:1px;margin:18px auto 0;background:linear-gradient(90deg,transparent,#3f9a6a,transparent);animation:wide 1.3s 1s both}
@keyframes rise{from{opacity:0;transform:translateY(16px);filter:blur(5px)}to{opacity:1;transform:none;filter:none}}
@keyframes wide{to{width:210px}}
@keyframes flick{0%,96%,100%{opacity:1}97%{opacity:.5}98%{opacity:.9}}
.tray{display:flex;justify-content:center;padding:14px 0 26px;position:relative;z-index:3}
.vial{width:120px;height:300px;border-radius:18px;background:linear-gradient(150deg,#0e1714,#070b09);border:1px solid #1d3328;padding:14px;position:relative;cursor:pointer;box-shadow:0 28px 56px -22px rgba(0,0,0,.9),inset 0 0 30px rgba(101,240,164,.05);transition:transform .4s}
.vial:active{transform:scale(.99)}
.tube{width:46px;height:100%;margin:0 auto;border-radius:24px;border:1px solid #214d38;position:relative;overflow:hidden;background:rgba(0,0,0,.4)}
.liq{position:absolute;left:0;right:0;bottom:0;height:62%;background:linear-gradient(180deg,rgba(101,240,164,.55),rgba(38,160,104,.85));box-shadow:0 0 24px rgba(101,240,164,.5);animation:slosh 4s ease-in-out infinite}
@keyframes slosh{0%,100%{height:60%}50%{height:66%}}
.gas{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.gas i{position:absolute;bottom:60%;width:10px;height:10px;border-radius:50%;background:radial-gradient(circle,rgba(101,240,164,.5),transparent 70%);animation:up linear infinite}
@keyframes up{to{transform:translateY(-220px) scale(2.4);opacity:0}}
.read{position:absolute;top:14px;right:-4px;transform:translateX(100%);width:118px;text-align:left;font-family:"Cinzel",serif}
.read div{font-size:.52rem;letter-spacing:.1em;color:#5a8a70;margin-bottom:8px;opacity:0;animation:rise .7s both}
.read div:nth-child(1){animation-delay:1.4s}.read div:nth-child(2){animation-delay:1.7s}.read div:nth-child(3){animation-delay:2s}
.read b{display:block;font-family:"Noto Serif SC";font-size:.86rem;color:#65f0a4;font-weight:600;margin-top:2px}
.hint{text-align:center;font-size:.6rem;letter-spacing:.2em;color:#4a7a60;animation:pulse 2s infinite;position:relative;z-index:3;margin-top:-6px}
@keyframes pulse{0%,100%{opacity:.4}50%{opacity:.95}}
.scroll{max-height:0;overflow:hidden;opacity:0;transition:max-height 1.1s cubic-bezier(.19,1,.22,1),opacity .9s .2s;padding:0 22px;position:relative;z-index:3}
.scroll.show{max-height:1200px;opacity:1}
.card{border:1px solid #1d3328;border-radius:10px;padding:22px 20px;background:linear-gradient(135deg,rgba(20,40,28,.4),rgba(8,14,10,.5)),#0a120e;box-shadow:0 24px 60px -28px rgba(0,0,0,.9)}
.ch{font-family:"Cinzel",serif;font-size:.56rem;letter-spacing:.34em;color:#3f6b51;text-transform:uppercase;text-align:center}
.ct{font-size:1.16rem;letter-spacing:.1em;color:#65f0a4;text-align:center;margin:7px 0 16px}
.lead{font-style:italic;font-size:.95rem;line-height:1.6;color:#9fc4b0;text-align:center;padding-bottom:16px;border-bottom:1px solid #15291f;margin-bottom:16px}
.p{font-size:.9rem;line-height:1.9;color:#cfe0d6;margin-bottom:13px;text-align:justify}
.p .em{color:#65f0a4;font-weight:600}
.note{font-size:.76rem;line-height:1.7;color:#7a9a8a;border:1px dashed #214d38;border-radius:8px;padding:11px 13px;margin-top:16px;background:rgba(0,0,0,.2)}
.enter{display:block;width:100%;margin-top:16px;padding:14px;cursor:pointer;background:linear-gradient(180deg,rgba(101,240,164,.18),rgba(101,240,164,.06));border:1px solid #3f9a6a;border-radius:8px;color:#65f0a4;font-family:"Cinzel",serif;font-size:.78rem;letter-spacing:.26em;text-transform:uppercase;transition:.3s}
.enter:hover{background:linear-gradient(180deg,rgba(101,240,164,.3),rgba(101,240,164,.12));box-shadow:0 0 28px rgba(101,240,164,.25)}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body><div class="wrap">
<div class="scan"></div>
<div class="head">
  <div class="kick">Black Market · Sealed File X7-002</div>
  <div class="name">吐 真 劑</div>
  <div class="latin">it loosens the tongue before the mind can object</div>
  <div class="rule"></div>
</div>
<div class="tray">
  <div class="vial" id="vial" onclick="arm()">
    <div class="tube"><div class="liq"></div></div>
    <div class="gas" id="gas"></div>
    <div class="read">
      <div>AGENT<b>VERITAS_SERUM</b></div>
      <div>STATE<b id="st">封存中</b></div>
      <div>RISK<b>語言過濾失效</b></div>
    </div>
  </div>
</div>
<div class="hint" id="hint">輕觸安瓿，扭開封蠟</div>
<div class="scroll" id="scroll"><div class="card">
  <div class="ch">Chapter Zero</div>
  <div class="ct">誤觸的那一下</div>
  <p class="lead">劣質噴頭在你掌心輕輕一陷。<br>一小股幽綠，散在你和 {{char}} 之間。</p>
  <p class="p">你退彈口剛滑出這支安瓿，就在暗巷口撞見了 {{char}}。ta 皺著眉湊近盤問，你手一抖，噴頭被誤觸——氣體無聲地彌散開。等你反應過來，{{char}} 已經吸進了一口。</p>
  <p class="p">說明書只剩一行字：<span class="em">服用者無法說謊，也來不及過濾念頭</span>。此刻 {{char}} 神志清醒，卻察覺到喉嚨正不受自己控制——下一句話，ta 大概攔不住。</p>
  <p class="note">藥效如何在 {{char}} 身上發作、ta 是慌亂遮掩還是乾脆豁出去，全看 ta 的性格。你只要先開口問。</p>
  <button class="enter" onclick="go(this)">啟 封 檔 案</button>
</div></div>
</div>
<script>
(function(){var g=document.getElementById('gas');for(var i=0;i<10;i++){var d=document.createElement('i');d.style.left=(8+Math.random()*30)+'px';d.style.animationDuration=(2.4+Math.random()*2.2)+'s';d.style.animationDelay=(Math.random()*3)+'s';g.appendChild(d);}})();
function arm(){var v=document.getElementById('vial');v.style.boxShadow='0 28px 56px -22px rgba(0,0,0,.9),inset 0 0 50px rgba(101,240,164,.22)';document.getElementById('st').textContent='洩漏中';document.getElementById('hint').textContent='封蠟已開';setTimeout(function(){var s=document.getElementById('scroll');s.classList.add('show');setTimeout(function(){s.scrollIntoView({behavior:'smooth',block:'start'});},340);},260);}
function go(btn){if(window.__bmGo)return;window.__bmGo=true;if(btn){btn.disabled=true;btn.style.opacity=.6;btn.textContent='劇情已開始';}if(window.Theater&&window.Theater.sendUserAction){window.Theater.sendUserAction('*我擋在ta面前，盯著剛吸進那口藥氣、神色還沒緩過來的ta* 「先別走——老實回答我一個問題。」');}}
</script></body></html>`;

const OPENING_DREAM = String.raw`<!doctype html><html lang="zh"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@300;400;600&family=Cinzel:wght@500&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{background:#070510;color:#ece4f2;font-family:"Noto Serif SC",serif;min-height:100vh;overflow-x:hidden;background-image:radial-gradient(ellipse at 50% 0%,#1a0f24 0%,transparent 55%),radial-gradient(ellipse at 20% 100%,#160a1e 0%,transparent 55%);padding-bottom:26px}
.wrap{max-width:600px;margin:0 auto;position:relative}
.grain{position:absolute;inset:0;pointer-events:none;z-index:1;opacity:.5;background:repeating-linear-gradient(0deg,rgba(244,168,212,.04),rgba(244,168,212,.04) 1px,transparent 1px,transparent 3px)}
.head{text-align:center;padding:40px 22px 14px;position:relative;z-index:3}
.kick{font-family:"Cinzel",serif;font-size:.6rem;letter-spacing:.44em;color:#7a4f7a;text-transform:uppercase;opacity:0;animation:rise 1s .2s both}
.name{font-weight:300;font-size:2.4rem;letter-spacing:.2em;color:#f0a8d4;text-indent:.2em;text-shadow:0 0 32px rgba(240,168,212,.5);margin-top:12px;opacity:0;animation:rise 1.1s .45s both}
.latin{font-size:.82rem;font-style:italic;color:#b48ac4;margin-top:9px;opacity:0;animation:rise 1s .8s both}
.rule{width:0;height:1px;margin:18px auto 0;background:linear-gradient(90deg,transparent,#a05fb0,transparent);animation:wide 1.3s 1s both}
@keyframes rise{from{opacity:0;transform:translateY(16px);filter:blur(5px)}to{opacity:1;transform:none;filter:none}}
@keyframes wide{to{width:210px}}
.stage{display:flex;justify-content:center;padding:16px 0 24px;position:relative;z-index:3}
.tape{width:230px;height:148px;border-radius:12px;background:linear-gradient(150deg,#1a1320,#100b16);border:1px solid #34243c;padding:16px;position:relative;cursor:pointer;box-shadow:0 28px 56px -22px rgba(0,0,0,.9);transition:transform .4s}
.tape:active{transform:scale(.99)}
.reels{display:flex;justify-content:space-between;padding:0 14px}
.reel{width:60px;height:60px;border-radius:50%;border:2px solid #4a3352;position:relative;background:radial-gradient(circle,#251a2e 30%,#160f1c);animation:spin 2.4s linear infinite}
.reel:before{content:"";position:absolute;inset:24px;border-radius:50%;border:1px dashed #6a4a72}
@keyframes spin{to{transform:rotate(360deg)}}
.win{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);width:120px;height:30px;border-radius:5px;background:#06040a;border:1px solid #34243c;overflow:hidden}
.win i{position:absolute;top:0;bottom:0;width:36%;background:linear-gradient(90deg,transparent,rgba(240,168,212,.55),transparent);animation:sweep 1.8s linear infinite}
@keyframes sweep{from{left:-40%}to{left:110%}}
.lbl{position:absolute;top:14px;left:16px;font-family:"Cinzel";font-size:.5rem;letter-spacing:.16em;color:#8a5f92}
.hint{text-align:center;font-size:.6rem;letter-spacing:.2em;color:#7a4f7a;animation:pulse 2s infinite;position:relative;z-index:3;margin-top:-4px}
@keyframes pulse{0%,100%{opacity:.4}50%{opacity:.95}}
.proj{max-height:0;overflow:hidden;opacity:0;transition:max-height 1.2s cubic-bezier(.19,1,.22,1),opacity .9s .2s;padding:0 22px;position:relative;z-index:3}
.proj.show{max-height:1200px;opacity:1}
.dream{border:1px solid #34243c;border-radius:10px;padding:22px 20px;background:linear-gradient(135deg,rgba(40,24,48,.45),rgba(12,8,18,.5)),#100b16;box-shadow:0 24px 60px -28px rgba(0,0,0,.9);position:relative;overflow:hidden}
.dream:before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse at 60% 0%,rgba(240,168,212,.12),transparent 60%);pointer-events:none}
.ch{font-family:"Cinzel";font-size:.56rem;letter-spacing:.34em;color:#7a4f7a;text-transform:uppercase;text-align:center}
.ct{font-size:1.16rem;letter-spacing:.1em;color:#f0a8d4;text-align:center;margin:7px 0 16px}
.lead{font-style:italic;font-size:.95rem;line-height:1.6;color:#c8a8d4;text-align:center;padding-bottom:16px;border-bottom:1px solid #281a30;margin-bottom:16px}
.p{font-size:.9rem;line-height:1.9;color:#e4d8ec;margin-bottom:13px;text-align:justify}
.p .em{color:#f0a8d4;font-weight:600}
.sym{display:flex;gap:10px;margin:16px 0 4px}
.sym div{flex:1;border:1px solid #281a30;border-radius:7px;padding:11px 6px;text-align:center;background:rgba(0,0,0,.25)}
.sym .ic{font-size:1.2rem;color:#f0a8d4}
.sym .nm{font-size:.54rem;letter-spacing:.1em;color:#b48ac4;margin-top:5px;text-transform:uppercase}
.note{font-size:.76rem;line-height:1.7;color:#b48ac4;border:1px dashed #4a3352;border-radius:8px;padding:11px 13px;margin-top:16px;background:rgba(0,0,0,.2)}
.enter{display:block;width:100%;margin-top:16px;padding:14px;cursor:pointer;background:linear-gradient(180deg,rgba(240,168,212,.18),rgba(240,168,212,.06));border:1px solid #a05fb0;border-radius:8px;color:#f0a8d4;font-family:"Cinzel";font-size:.78rem;letter-spacing:.26em;text-transform:uppercase;transition:.3s}
.enter:hover{background:linear-gradient(180deg,rgba(240,168,212,.3),rgba(240,168,212,.12));box-shadow:0 0 28px rgba(240,168,212,.25)}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body><div class="wrap">
<div class="grain"></div>
<div class="head">
  <div class="kick">Black Market · Sealed File M5-021</div>
  <div class="name">夢境錄影帶</div>
  <div class="latin">last night, played back without consent</div>
  <div class="rule"></div>
</div>
<div class="stage">
  <div class="tape" id="tape" onclick="arm()">
    <div class="lbl">OPHIRA · ▶ REW</div>
    <div class="reels"><div class="reel"></div><div class="reel"></div></div>
    <div class="win"><i></i></div>
  </div>
</div>
<div class="hint" id="hint">輕觸磁帶，按下倒帶</div>
<div class="proj" id="proj"><div class="dream">
  <div class="ch">Reel One</div>
  <div class="ct">投到空氣裡的夢</div>
  <p class="lead">磁帶自己倒帶。<br>螢幕亮起時沒有聲音，只有畫面，浮在你們之間。</p>
  <p class="p">外殼已經發白，貼紙上寫著 OPHIRA。你把它插進終端，它沒有播放到螢幕上，而是把 {{char}} 昨夜的夢，<span class="em">投影在你和 ta 之間的空氣裡</span>。</p>
  <p class="p">夢不是事實，卻最誠實。門、雨、一隻沒接的電話、一個反覆出現的背影——{{char}} 想伸手遮住投影，卻發現自己根本關不掉它。</p>
  <div class="sym"><div><div class="ic">⌖</div><div class="nm">門</div></div><div><div class="ic">☂</div><div class="nm">雨</div></div><div><div class="ic">☎</div><div class="nm">未接</div></div></div>
  <p class="note">夢裡的象徵指向 {{char}} 沒說出口的慾望或恐懼。ta 可以辯解夢不算數，但反應會出賣 ta 有多在意。</p>
  <button class="enter" onclick="go(this)">播 放 這 卷</button>
</div></div>
</div>
<script>
function arm(){var t=document.getElementById('tape');t.style.boxShadow='0 28px 56px -22px rgba(0,0,0,.9),0 0 40px rgba(240,168,212,.2)';document.getElementById('hint').textContent='投影已就緒';setTimeout(function(){var p=document.getElementById('proj');p.classList.add('show');setTimeout(function(){p.scrollIntoView({behavior:'smooth',block:'start'});},340);},260);}
function go(btn){if(window.__bmGo)return;window.__bmGo=true;if(btn){btn.disabled=true;btn.style.opacity=.6;btn.textContent='正在播放';}if(window.Theater&&window.Theater.sendUserAction){window.Theater.sendUserAction('*我沒有關掉投影，反而往前湊近了些，看著空氣裡那場夢慢慢顯形* 「這就是你昨晚做的夢？別急著否認。」');}}
</script></body></html>`;

const OPENING_NEURO = String.raw`<!doctype html><html lang="zh"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@300;400;600&family=Cinzel:wght@500&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{background:#04070a;color:#dbe7ef;font-family:"Noto Serif SC",serif;min-height:100vh;overflow-x:hidden;background-image:radial-gradient(ellipse at 50% 0%,#0a1620 0%,transparent 55%),radial-gradient(ellipse at 80% 100%,#081119 0%,transparent 55%);padding-bottom:26px}
.wrap{max-width:600px;margin:0 auto;position:relative}
.scan{position:absolute;inset:0;pointer-events:none;z-index:1;opacity:.5;background:repeating-linear-gradient(180deg,rgba(110,231,249,.05),rgba(110,231,249,.05) 1px,transparent 1px,transparent 4px)}
.head{text-align:center;padding:40px 22px 14px;position:relative;z-index:3}
.kick{font-family:"Cinzel",serif;font-size:.6rem;letter-spacing:.44em;color:#3a6a78;text-transform:uppercase;opacity:0;animation:rise 1s .2s both}
.name{font-weight:300;font-size:2.4rem;letter-spacing:.2em;color:#6ee7f9;text-indent:.2em;text-shadow:0 0 30px rgba(110,231,249,.45);margin-top:12px;opacity:0;animation:rise 1.1s .45s both,glitch 5s 2s infinite}
.latin{font-size:.82rem;font-style:italic;color:#7a9aa8;margin-top:9px;opacity:0;animation:rise 1s .8s both}
.rule{width:0;height:1px;margin:18px auto 0;background:linear-gradient(90deg,transparent,#3f8a9a,transparent);animation:wide 1.3s 1s both}
@keyframes rise{from{opacity:0;transform:translateY(16px);filter:blur(5px)}to{opacity:1;transform:none;filter:none}}
@keyframes wide{to{width:210px}}
@keyframes glitch{0%,94%,100%{transform:none;opacity:1}95%{transform:translateX(-2px);opacity:.7}96%{transform:translateX(2px)}97%{transform:none}}
.stage{display:flex;justify-content:center;padding:16px 0 24px;position:relative;z-index:3}
.dev{width:200px;height:210px;border-radius:16px;background:linear-gradient(150deg,#0c151c,#070c11);border:1px solid #1c333d;position:relative;cursor:pointer;overflow:hidden;box-shadow:0 28px 56px -22px rgba(0,0,0,.9);transition:transform .4s}
.dev:active{transform:scale(.99)}
.sil{position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:96px;height:150px;background:radial-gradient(ellipse at 50% 22%,#16323c 0 30%,transparent 70%),linear-gradient(180deg,#11262e,#0a161c);border-radius:48px 48px 0 0;opacity:.9}
.sil:before{content:"";position:absolute;top:18px;left:50%;transform:translateX(-50%);width:52px;height:52px;border-radius:50%;background:#0a161c;box-shadow:inset 0 0 18px rgba(110,231,249,.18)}
.retic{position:absolute;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,transparent,#6ee7f9,transparent);box-shadow:0 0 14px #6ee7f9;animation:swp 2.6s ease-in-out infinite}
@keyframes swp{0%,100%{top:8%}50%{top:88%}}
.noise{position:absolute;inset:0;font-family:"Cinzel";pointer-events:none}
.noise b{position:absolute;color:#6ee7f9;font-size:.56rem;font-weight:400;opacity:0;animation:blip 3s infinite}
@keyframes blip{0%,100%{opacity:0}50%{opacity:.8}}
.tag{position:absolute;top:10px;left:12px;font-family:"Cinzel";font-size:.5rem;letter-spacing:.14em;color:#3f8a9a;z-index:2}
.hint{text-align:center;font-size:.6rem;letter-spacing:.2em;color:#3a6a78;animation:pulse 2s infinite;position:relative;z-index:3;margin-top:-4px}
@keyframes pulse{0%,100%{opacity:.4}50%{opacity:.95}}
.scroll{max-height:0;overflow:hidden;opacity:0;transition:max-height 1.2s cubic-bezier(.19,1,.22,1),opacity .9s .2s;padding:0 22px;position:relative;z-index:3}
.scroll.show{max-height:1200px;opacity:1}
.card{border:1px solid #1c333d;border-radius:10px;padding:22px 20px;background:linear-gradient(135deg,rgba(18,40,48,.4),rgba(8,14,18,.5)),#0a141a;box-shadow:0 24px 60px -28px rgba(0,0,0,.9)}
.ch{font-family:"Cinzel";font-size:.56rem;letter-spacing:.34em;color:#3a6a78;text-transform:uppercase;text-align:center}
.ct{font-size:1.16rem;letter-spacing:.1em;color:#6ee7f9;text-align:center;margin:7px 0 16px}
.lead{font-style:italic;font-size:.95rem;line-height:1.6;color:#a8c4d0;text-align:center;padding-bottom:16px;border-bottom:1px solid #15282f;margin-bottom:16px}
.p{font-size:.9rem;line-height:1.9;color:#d6e2ea;margin-bottom:13px;text-align:justify}
.p .em{color:#6ee7f9;font-weight:600}
.bars{display:flex;gap:5px;align-items:flex-end;height:34px;margin:16px 0 6px;justify-content:center}
.bars i{width:7px;background:#6ee7f9;border-radius:2px;box-shadow:0 0 10px rgba(110,231,249,.5);animation:eq 1.1s ease-in-out infinite}
@keyframes eq{0%,100%{height:20%}50%{height:100%}}
.note{font-size:.76rem;line-height:1.7;color:#7a9aa8;border:1px dashed #1c333d;border-radius:8px;padding:11px 13px;margin-top:16px;background:rgba(0,0,0,.2)}
.enter{display:block;width:100%;margin-top:16px;padding:14px;cursor:pointer;background:linear-gradient(180deg,rgba(110,231,249,.18),rgba(110,231,249,.06));border:1px solid #3f8a9a;border-radius:8px;color:#6ee7f9;font-family:"Cinzel";font-size:.78rem;letter-spacing:.26em;text-transform:uppercase;transition:.3s}
.enter:hover{background:linear-gradient(180deg,rgba(110,231,249,.3),rgba(110,231,249,.12));box-shadow:0 0 28px rgba(110,231,249,.25)}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body><div class="wrap">
<div class="scan"></div>
<div class="head">
  <div class="kick">Black Market · Sealed File O1-666</div>
  <div class="name">讀 心 術</div>
  <div class="latin">one scan. it reads back, too.</div>
  <div class="rule"></div>
</div>
<div class="stage">
  <div class="dev" id="dev" onclick="arm()">
    <div class="tag">NEUROSCAN</div>
    <div class="sil"></div>
    <div class="retic"></div>
    <div class="noise" id="noise"></div>
  </div>
</div>
<div class="hint" id="hint">輕觸掃描，對準 ta</div>
<div class="scroll" id="scroll"><div class="card">
  <div class="ch">Scan Zero</div>
  <div class="ct">視野邊緣的噪點</div>
  <p class="lead">掌心亮起一枚白色游標。<br>它跳了三下，然後消失。</p>
  <p class="p">黑市沒給你實體，只在你掌心投下一枚會消失的游標。它跳動三次後，{{char}} <span class="em">沒說出口的第一層念頭</span>，開始以噪點的形式浮現在你視野邊緣。</p>
  <p class="p">問題是——這道掃描是雙向的。{{char}} 隱約感覺到自己正被讀取，於是開始轉移話題、壓低情緒、用反問設防。你能讀到，但讀不久。</p>
  <div class="bars" id="bars"></div>
  <p class="note">每一輪 {{char}} 都會同時露出「說出口的話」與「沒說出口的真實念頭」，並隨回合越來越警覺。</p>
  <button class="enter" onclick="go(this)">校 準 掃 描</button>
</div></div>
</div>
<script>
(function(){var n=document.getElementById('noise'),W=['？','他','別','刪','只','我',':',';'];for(var i=0;i<9;i++){var b=document.createElement('b');b.textContent=W[i%W.length];b.style.left=(8+Math.random()*78)+'%';b.style.top=(8+Math.random()*78)+'%';b.style.animationDelay=(Math.random()*3)+'s';n.appendChild(b);}var bars=document.getElementById('bars');if(bars){for(var j=0;j<11;j++){var s=document.createElement('i');s.style.animationDelay=(Math.random()*1.1)+'s';bars.appendChild(s);}}})();
function arm(){var d=document.getElementById('dev');d.style.boxShadow='0 28px 56px -22px rgba(0,0,0,.9),0 0 40px rgba(110,231,249,.22)';document.getElementById('hint').textContent='訊號已鎖定';setTimeout(function(){var s=document.getElementById('scroll');s.classList.add('show');setTimeout(function(){s.scrollIntoView({behavior:'smooth',block:'start'});},340);},260);}
function go(btn){if(window.__bmGo)return;window.__bmGo=true;if(btn){btn.disabled=true;btn.style.opacity=.6;btn.textContent='掃描已開始';}if(window.Theater&&window.Theater.sendUserAction){window.Theater.sendUserAction('*我盯著ta，試著去接住那些在視野邊緣浮起的、沒說出口的念頭* 「我想知道——你現在心裡到底在想什麼。」');}}
</script></body></html>`;

// ───────────────────────── Templates ─────────────────────────

export const BLACK_MARKET_BUILTIN_THEATERS: BlackMarketTheaterTemplate[] = [
  makeTemplate({
    id: "builtin_veritas_serum",
    title: "吐真劑",
    codeName: "VERITAS_SERUM",
    fileNumber: "X7-002",
    subtitle: "氣體噴霧型 · 語言過濾器失效",
    synopsis: "一次誤觸洩漏，讓 ta 在短時間內無法說謊，連還沒過濾的念頭都會脫口而出。",
    storyText: "退彈口滑出一支幽綠色微型噴霧。你剛把它塞進口袋，就在暗巷口撞見熟悉的人影。對方靠近盤問時，劣質噴頭被誤觸，一小股氣體在兩人之間彌散。",
    tags: ["誠實", "失控", "情感逼問"],
    rarity: "common",
    glyph: "◆",
    price: 120,
    durationTurns: 8,
    openingHtml: OPENING_VERITAS,
    aiInstruction: [
      "【世界設定】{{user}} 剛在黑市買了「吐真劑（氣體噴霧型）」。{{char}} 盤問 {{user}} 時，{{user}} 誤觸噴頭，{{char}} 吸入了微量氣體，藥效已全面發作。",
      "【狀態鎖定】這次夜間通道里，{{char}} 無法說謊、無法敷衍、無法迴避——必須回答內心最真實的答案；語言過濾器失效，會不受控地說出潛意識念頭、真實情感與來不及修飾的判斷。",
      "【演繹要點】{{char}} 主觀意識清醒，所以會對自己的口不擇言感到驚恐、羞恥、惱怒或慌亂，並不斷用動作試圖阻止自己開口卻失敗。具體是炸毛、嘴硬、破罐破摔還是慌張否認，由 {{char}} 自己的人設決定，不要套統一反應。",
      "【推進】回應 {{user}} 剛說的話或動作，把「藥效逼出真話」的劇情往前推一步。第一輪要體現藥效初次爆發的失控感。",
    ].join("\n"),
    outputContract: CONTRACT_VERITAS,
    renderRules: RULES_VERITAS,
    renderCss: CSS_VERITAS,
    memorySummaryPrompt: "請總結吐真劑檔案中 {{char}} 被迫說出的關鍵真話、暴露的情感、{{user}} 的追問重點與關係變化，寫成 1 條短期記憶。不要寫系統資訊。",
  }),
  makeTemplate({
    id: "builtin_ophira_tape",
    title: "夢境錄影帶",
    codeName: "OPHIRA_TAPE",
    fileNumber: "M5-021",
    subtitle: "昨夜夢境 · 非授權回放",
    synopsis: "一卷會自己倒帶的錄影帶，把 ta 昨晚的夢投到空氣裡。夢不是事實，卻總洩露慾望、恐懼和沒說完的念頭。",
    storyText: "磁帶外殼已經發白，貼紙上寫著 OPHIRA。插入終端後，螢幕沒有播放畫面，而是把夢境投到你們之間的空氣裡。",
    tags: ["夢境", "象徵", "曖昧/恐懼"],
    rarity: "rare",
    glyph: "▣",
    price: 350,
    durationTurns: 10,
    openingHtml: OPENING_DREAM,
    aiInstruction: [
      "【世界設定】{{user}} 啟封了「夢境錄影帶」。{{char}} 昨夜的夢被投影出來，{{char}} 無法阻止 {{user}} 觀看，也關不掉投影。",
      "【狀態鎖定】{{char}} 必須圍繞夢境推進：夢裡有具體的象徵畫面（門、雨、未接來電、反覆出現的背影等），並與 {{char}} 隱藏的慾望或恐懼、與 {{user}} 的關係有關。夢境隨回合一段段顯形，不要一次抖完。",
      "【演繹要點】{{char}} 可以辯解「夢不代表現實」，但反應必須暴露 ta 在意這場夢。不要把夢解釋成純隨機內容，也不要替角色把象徵點破。",
      "【推進】先讓本輪的夢境畫面繼續顯形，再寫 {{char}} 試圖遮擋或解釋的反應，並回應 {{user}} 的話。",
    ].join("\n"),
    outputContract: CONTRACT_OPHIRA,
    renderRules: RULES_OPHIRA,
    renderCss: CSS_OPHIRA,
    memorySummaryPrompt: "請總結夢境錄影帶播放出的夢境內容、象徵含義、{{char}} 暴露的慾望或恐懼，以及 {{user}} 的反應，寫成 1 條短期記憶。",
  }),
  makeTemplate({
    id: "builtin_neuroscan",
    title: "讀心術",
    codeName: "NEUROSCAN",
    fileNumber: "O1-666",
    subtitle: "閱後即焚 · 一次性掃描",
    synopsis: "你能看到 ta 沒說出口的第一層念頭。代價是：對方也會察覺被讀取，並開始反向設防。",
    storyText: "黑市沒有給你實體商品，只在你掌心投下一枚會消失的游標。游標跳動三次後，角色未出口的話以噪點形式浮現在你的視野邊緣。",
    tags: ["讀心", "攻防", "潛臺詞"],
    rarity: "legend",
    glyph: "◉",
    price: 500,
    durationTurns: 6,
    openingHtml: OPENING_NEURO,
    aiInstruction: [
      "【世界設定】{{user}} 啟封了「讀心術」。{{user}} 可以短暫讀取 {{char}} 沒說出口的第一層念頭，{{char}} 能隱約感覺到自己正被讀取。",
      "【狀態鎖定】每一輪都必須同時呈現兩層：{{char}} 說出口的話，以及 {{char}} 沒說出口的真實念頭。未出口的念頭不能只是重複臺詞，必須提供新的潛臺詞、顧慮或慾望。",
      "【演繹要點】{{char}} 會逐漸意識到被讀取，並嘗試轉移話題、壓低情緒、用反問設防，但無法取消讀心效果。攻防的強度與方式由 {{char}} 人設決定。",
      "【推進】回應 {{user}}，把這場「讀心 vs 設防」的拉扯推進一步；本檔案剩餘回合較少，節奏可以更緊。",
    ].join("\n"),
    outputContract: CONTRACT_NEURO,
    renderRules: RULES_NEURO,
    renderCss: CSS_NEURO,
    memorySummaryPrompt: "請總結讀心術檔案中 {{user}} 讀到的關鍵未出口唸頭、{{char}} 的防守反應與關係變化，寫成 1 條短期記憶。",
  }),
];

export function getBlackMarketBuiltinTheater(id: string): BlackMarketTheaterTemplate | undefined {
  return BLACK_MARKET_BUILTIN_THEATERS.find(theater => theater.id === id);
}
