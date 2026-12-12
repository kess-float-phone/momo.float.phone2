"use client";

// 獨家特調 · 小票渲染畫布：小票材料的 renderHtml 在沙盒 iframe 裡執行，
// AI 的 [狀態列] 殼內原文通過 window.TICKET_RAW（JS 取用）與 {{RAW}}（模板直插，已轉義）注入。
// 高度自適應橋與自定義狀態列同款；allow-scripts 無 same-origin，碰不到宿主頁面與資料。

import { useEffect, useMemo, useRef, useState } from "react";
import type { MixState } from "@/lib/mixology/types";
import { createMixFrameHeightTracker, nextMixFrameHeight } from "@/lib/mixology/frame-height";
import { buildMixTicketDoc } from "@/lib/mixology/ticket-doc";

const FRAME_MIN_HEIGHT = 36;
/**
 * 小票與尾調也是 scrolling="no"，超出即截斷。它們每輪插在對話流裡，
 * 不該像開場畫布那樣動輒十幾屏，所以餘量給得小一檔：原來 2000（約兩屏），
 * 一個稍微複雜的小劇場就頂到頭，放寬到 5000（約五屏半）。
 */
const FRAME_MAX_HEIGHT = 5000;

export function MixTicketFrame({ html, raw, state }: { html: string; raw: string; state?: MixState }) {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const [frameId] = useState(() => `mtf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const [height, setHeight] = useState(FRAME_MIN_HEIGHT);
    const trackerRef = useRef(createMixFrameHeightTracker(FRAME_MIN_HEIGHT));

    const srcDoc = useMemo(() => {
        const doc = buildMixTicketDoc(html, raw, state);
        const bridge = `<script>(function(){
  var frameId=${JSON.stringify(frameId)};
  /* 只用內容包圍盒測高（scrollHeight 會跟著 iframe 視口漲，會形成"越量越高"的迴路） */
  function measure(){var b=document.body;if(!b)return ${FRAME_MIN_HEIGHT};
    var cs=window.getComputedStyle(b);var mt=parseFloat(cs.marginTop)||0;var mb=parseFloat(cs.marginBottom)||0;
    var h=b.getBoundingClientRect().height+mt+mb;
    for(var i=0;i<b.children.length;i++){var c=b.children[i].getBoundingClientRect();if(c.width||c.height)h=Math.max(h,c.bottom+mb);}
    return Math.max(Math.ceil(h)+2,${FRAME_MIN_HEIGHT});}
  function send(){parent.postMessage({source:'mix-ticket-frame',type:'resize',id:frameId,height:measure()},'*');}
  function sched(){requestAnimationFrame(function(){send();requestAnimationFrame(send);});}
  window.addEventListener('load',sched);window.addEventListener('resize',sched);
  if(window.MutationObserver)new MutationObserver(sched).observe(document.documentElement,{attributes:true,childList:true,subtree:true,characterData:true});
  if(window.ResizeObserver&&document.body)new ResizeObserver(sched).observe(document.body);
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(sched);
  setTimeout(send,60);setTimeout(send,400);setTimeout(send,1200);
})();</` + `script>`;
        return /<\/body>/i.test(doc) ? doc.replace(/<\/body>/i, `${bridge}</body>`) : doc + bridge;
    }, [html, raw, state, frameId]);

    useEffect(() => {
        const handleMessage = (event: MessageEvent) => {
            if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
            const data = event.data as Record<string, unknown> | null;
            if (!data || data.source !== "mix-ticket-frame" || data.type !== "resize" || data.id !== frameId) return;
            const applied = nextMixFrameHeight(trackerRef.current, Number(data.height), {
                min: FRAME_MIN_HEIGHT,
                max: FRAME_MAX_HEIGHT,
            });
            if (applied !== null) setHeight(applied);
        };
        window.addEventListener("message", handleMessage);
        return () => window.removeEventListener("message", handleMessage);
    }, [frameId]);

    return (
        <iframe
            ref={iframeRef}
            title="小票"
            sandbox="allow-scripts"
            scrolling="no"
            srcDoc={srcDoc}
            style={{ width: "100%", height, border: 0, display: "block", background: "transparent" }}
        />
    );
}
