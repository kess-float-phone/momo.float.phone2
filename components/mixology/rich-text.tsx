"use client";

// 獨家特調 · 富文本渲染：作者的話 / 開場白——寫了 HTML 標籤就進沙盒 iframe
//（透明底，浮在封面蒙版上，版面完全交給作者），純文本按原樣展示。
// 高度自適應橋與小票畫布同款；allow-scripts 無 same-origin，碰不到宿主頁面與資料。

import { useEffect, useMemo, useRef, useState } from "react";
import { createMixFrameHeightTracker, nextMixFrameHeight } from "@/lib/mixology/frame-height";

/** 是否含 HTML 標籤：含則按作者排版渲染，純文本走預設樣式 */
export function mixTextHasHtml(text: string): boolean {
    return /<\/?[a-z][^>]*>/i.test(text);
}

const FRAME_MIN_HEIGHT = 24;
/**
 * 高度上限。iframe 是 scrolling="no"，高度必須等於內容高度，超出的部分會被直接切掉，
 * 所以這個數就是「開場畫布最多能有多高」。原來給 2400（約兩屏半），複雜的畫布——
 * 多章節、滿幅大圖、人物關係列表——很容易超過，底下那截在 App 里根本看不到。
 * 放寬到 12000（約十三屏）。仍然留一個上限：萬一畫布報了個荒謬的數（指令碼寫錯、
 * 死迴圈撐高），別讓宿主去佈局一個幾十萬畫素高的元素。
 */
const FRAME_MAX_HEIGHT = 12000;

function RichFrame({ html, inert }: { html: string; inert?: boolean }) {
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const [frameId] = useState(() => `mrf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const [height, setHeight] = useState(FRAME_MIN_HEIGHT);
    const trackerRef = useRef(createMixFrameHeightTracker(FRAME_MIN_HEIGHT));
    const heightRef = useRef(FRAME_MIN_HEIGHT);

    const srcDoc = useMemo(() => {
        // 預設淺色字 + 透明底：內容浮在深色封面蒙版上直接可讀，作者可全量覆蓋
        const base = /<html[\s>]/i.test(html)
            ? html
            : `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><style>body{margin:0;color:#f2f0f7;font:14px/1.8 system-ui,-apple-system,sans-serif;background:transparent;word-break:break-word}</style></head><body>${html}</body></html>`;
        const bridge = `<script>(function(){
  var frameId=${JSON.stringify(frameId)};
  function measure(){var b=document.body;if(!b)return ${FRAME_MIN_HEIGHT};var r=b.getBoundingClientRect();var h=r.height;
    for(var i=0;i<b.children.length;i++){var c=b.children[i].getBoundingClientRect();if(c.width||c.height)h=Math.max(h,c.bottom-r.top);}
    return Math.max(Math.ceil(h),${FRAME_MIN_HEIGHT});}
  function send(){parent.postMessage({source:'mix-rich-frame',type:'resize',id:frameId,height:measure()},'*');}
  function sched(){requestAnimationFrame(function(){send();requestAnimationFrame(send);});}
  window.addEventListener('load',sched);window.addEventListener('resize',sched);
  if(window.MutationObserver)new MutationObserver(sched).observe(document.documentElement,{attributes:true,childList:true,subtree:true,characterData:true});
  setTimeout(send,60);setTimeout(send,400);
})();</` + `script>`;
        return /<\/body>/i.test(base) ? base.replace(/<\/body>/i, `${bridge}</body>`) : base + bridge;
    }, [html, frameId]);

    useEffect(() => {
        const handleMessage = (event: MessageEvent) => {
            if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
            const data = event.data as Record<string, unknown> | null;
            if (!data || data.source !== "mix-rich-frame" || data.type !== "resize" || data.id !== frameId) return;
            const applied = nextMixFrameHeight(trackerRef.current, Number(data.height), {
                min: FRAME_MIN_HEIGHT,
                max: FRAME_MAX_HEIGHT,
            });
            // 高度沒變就別重渲染：畫布裡的動效會讓 MutationObserver 一直重報
            if (applied === null || applied === heightRef.current) return;
            heightRef.current = applied;
            setHeight(applied);
        };
        window.addEventListener("message", handleMessage);
        return () => window.removeEventListener("message", handleMessage);
    }, [frameId]);

    return (
        <iframe
            ref={iframeRef}
            title="富文本"
            sandbox="allow-scripts"
            scrolling="no"
            srcDoc={srcDoc}
            style={{
                width: "100%",
                height,
                border: 0,
                display: "block",
                background: "transparent",
                pointerEvents: inert ? "none" : "auto",
            }}
        />
    );
}

/**
 * inert：放在按鈕裡當預覽用（開場白選擇），讓點選穿給外層。
 * 畫布是非同步撐高的：高度量好後由 iframe 裡的橋 postMessage 上來，需要維持滾動落點的
 * 宿主（對局介面）直接監聽那條訊息，見 components/mixology/mixology-game.tsx。
 */
export function MixRichText({ text, inert }: { text: string; inert?: boolean }) {
    if (mixTextHasHtml(text)) return <RichFrame html={text} inert={inert} />;
    return <div className="mix-detail-value">{text}</div>;
}
