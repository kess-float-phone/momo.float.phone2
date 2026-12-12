"use client";

// lib/mixology/mat-thumb.ts
// 上架前把材料的自動封面拍成一張很小的 WebP 縮圖。
//
// 為什麼要拍圖：大廳列表是全網共享一份 CDN 快取的摘要，不下發 payload
// （創作者的整卡源資料不做匿名裸發），所以列表裡渲染不出小票/尾調的樣子，
// 只能退回圖標占位。拍一張幾 KB 的縮圖隨條目上架，列表就有得看了——
// 它隨釋出走 Storage 公開桶（雜湊檔名 + 一年不可變），瀏覽器直連拉圖，
// 列表介面與 PostgREST 都不背這幾個位元組。
//
// 怎麼拍：渲染程式碼本來就跑在無 same-origin 的沙盒 iframe 裡，宿主讀不到它的 DOM，
// 所以讓沙盒自己拍——把自己渲染完的 DOM 序列化進 SVG 的 foreignObject，
// 畫到 canvas 上再匯出。整個過程在沙盒內部完成，宿主只收一張 dataURL。
//
// 拍不成就返回空串，條目照舊沒有封面、列表退回圖示——絕不因為拍圖失敗攔住上架。

import { buildMixTicketDoc } from "./ticket-doc";
import { mixEncoreRenderHtml, type MixMaterial } from "./types";

/**
 * 按手機寬度排版再降取樣輸出：直接用小寬度渲染會讓排版和對局裡看到的不一樣。
 * 保留透明底（卡片自己的背景透上來更整體），代價是 WebP 只能走無損——
 * 實測帶 alpha 時 quality 引數完全不起作用，所以省體積只能靠縮尺寸。
 * quality 留著給退化到 JPEG 的那條路用。
 */
const RENDER_W = 360;
const MAX_W = 300;
const MAX_H = 420;
const QUALITY = 0.72;
/** 拍出來大得離譜就不要了（渲染程式碼裡塞了大圖之類），別把這種東西傳上去 */
const MAX_BYTES = 300 * 1024;
/** 等渲染程式碼跑完再拍；到點還沒回話就放棄 */
const SETTLE_MS = 420;
const TIMEOUT_MS = 6_000;

/** 這件材料有沒有可拍的自動封面（與 mixMatHasAutoCover 的小票/尾調分支同口徑） */
function thumbSource(material: MixMaterial): { html: string; raw: string } | null {
    if (material.kind === "ticket") {
        const html = material.renderHtml?.trim() ?? "";
        const raw = material.previewRaw?.trim() ?? "";
        return html && raw ? { html, raw } : null;
    }
    if (material.kind === "encore") {
        const html = mixEncoreRenderHtml(material).trim();
        if (!html) return null;
        const raw = material.previewRaw?.trim() ?? "";
        // AI 供稿型沒留示例資料就渲染不出內容，別拍一張空殼
        if (material.contract?.trim() && !raw) return null;
        return { html, raw };
    }
    return null;
}

/** 沙盒內部的抓拍指令碼：序列化自己 → SVG foreignObject → canvas → WebP */
function shotBridge(token: string): string {
    return `<script>(function(){
  var TOKEN=${JSON.stringify(token)};
  function send(url){try{parent.postMessage({source:"mix-mat-thumb",token:TOKEN,url:url||""},"*");}catch(e){}}
  function measure(){
    var b=document.body;if(!b)return 1;
    var cs=window.getComputedStyle(b);var mt=parseFloat(cs.marginTop)||0;var mb=parseFloat(cs.marginBottom)||0;
    var h=b.getBoundingClientRect().height+mt+mb;
    for(var i=0;i<b.children.length;i++){var c=b.children[i].getBoundingClientRect();if(c.width||c.height)h=Math.max(h,c.bottom+mb);}
    return Math.max(1,Math.ceil(h));
  }
  function shoot(){
    try{
      /* 摺疊件保持收起狀態原樣拍：酒櫃卡的即時縮樣就是自然狀態，兩邊長一個樣。
         自定義 JS 摺疊（非 details）本來也展不開，乾脆統一所見即渲染 */
      var w=Math.max(1,Math.ceil(document.documentElement.getBoundingClientRect().width||${RENDER_W}));
      var h=measure();
      /* 指令碼標籤不必帶進圖裡，去掉省體積（SVG 裡本來也不執行） */
      var clone=document.documentElement.cloneNode(true);
      var s=clone.querySelectorAll("script");
      for(var i=0;i<s.length;i++){if(s[i].parentNode)s[i].parentNode.removeChild(s[i]);}
      var doc=new XMLSerializer().serializeToString(clone);
      var svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'">'
            +'<foreignObject x="0" y="0" width="'+w+'" height="'+h+'">'+doc+'</foreignObject></svg>';
      var img=new Image();
      img.onload=function(){
        try{
          /* 只按寬度縮放；太高的渲染裁掉下半截，不整體壓成一根細條 */
          var k=Math.min(1,${MAX_W}/w);
          var fullH=Math.max(1,Math.round(h*k));
          var cv=document.createElement("canvas");
          cv.width=Math.max(1,Math.round(w*k));cv.height=Math.min(fullH,${MAX_H});
          var cx=cv.getContext("2d");
          if(!cx){send("");return;}
          cx.drawImage(img,0,0,cv.width,fullH);
          /* 外鏈圖片會汙染畫布，匯出這一步直接拋錯——兜住，當作沒拍成 */
          var url=cv.toDataURL("image/webp",${QUALITY});
          if(url.indexOf("data:image/webp")!==0)url=cv.toDataURL("image/jpeg",${QUALITY});
          send(url);
        }catch(e){send("");}
      };
      img.onerror=function(){send("");};
      img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
    }catch(e){send("");}
  }
  /* 等渲染程式碼把 DOM 畫完（它可能在 load 之後才填內容），再多給一拍 */
  function go(){setTimeout(shoot,${SETTLE_MS});}
  if(document.readyState==="complete")go();else window.addEventListener("load",go);
})();</` + `script>`;
}

/**
 * 拍一張縮圖。拿不到就返回空串（不是錯誤：呼叫方照常上架，只是沒有封面）。
 * 只在瀏覽器裡有意義；服務端渲染時直接返回空串。
 */
export async function captureMixMatThumb(material: MixMaterial): Promise<string> {
    if (typeof window === "undefined" || typeof document === "undefined") return "";
    const source = thumbSource(material);
    if (!source) return "";
    const token = `thumb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const doc = buildMixTicketDoc(source.html, source.raw);
    const withShot = /<\/body>/i.test(doc)
        ? doc.replace(/<\/body>/i, `${shotBridge(token)}</body>`)
        : doc + shotBridge(token);

    const frame = document.createElement("iframe");
    // 離屏但不能 display:none —— 隱藏元素量不出尺寸，也畫不出內容
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${RENDER_W}px;height:${MAX_H}px;border:0;opacity:0;pointer-events:none`;
    frame.srcdoc = withShot;

    return new Promise<string>((resolve) => {
        let done = false;
        const finish = (url: string) => {
            if (done) return;
            done = true;
            window.clearTimeout(timer);
            window.removeEventListener("message", onMessage);
            frame.remove();
            resolve(url);
        };
        const onMessage = (event: MessageEvent) => {
            if (event.source !== frame.contentWindow) return;
            const data = event.data as Record<string, unknown> | null;
            if (!data || data.source !== "mix-mat-thumb" || data.token !== token) return;
            const url = typeof data.url === "string" ? data.url : "";
            // dataURL 的 base64 大約是原始位元組的 4/3
            finish(url.length * 3 / 4 > MAX_BYTES ? "" : url);
        };
        const timer = window.setTimeout(() => finish(""), TIMEOUT_MS);
        window.addEventListener("message", onMessage);
        document.body.appendChild(frame);
    });
}
