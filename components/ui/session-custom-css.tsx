"use client";

import { useMemo } from "react";
import { extractCssImports, scopeSessionCSS } from "@/lib/css-scoper";

/**
 * 會話自定義 CSS 注入器。
 *
 * 把使用者 CSS 裡的 @import（多為 Google Fonts）抽成獨立的 <link rel="stylesheet">，
 * 其餘規則加作用域後走內聯 <style>。@import 若留在 <style> 裡，iOS WebKit 在其
 * 載入/重試期間會掛起整張樣式表，網路不通時頁面會在有 CSS/無 CSS 之間反覆閃爍
 * （劇情模式拉到頂/底時最明顯）。
 *
 * <link> 帶 precedence 屬性由 React 19 提升進 <head> 並按 href 去重，跨重渲染
 * 保持穩定；字型載入失敗只缺字型，不影響其餘自定義樣式。
 */
export function SessionCustomCSS({ css, scope }: { css: string; scope: string }) {
    const { imports, body } = useMemo(() => {
        const extracted = extractCssImports(css || "");
        return { imports: extracted.imports, body: extracted.css };
    }, [css]);
    const scoped = useMemo(() => scopeSessionCSS(body, scope), [body, scope]);

    return (
        <>
            {imports.map((href) => (
                <link key={href} rel="stylesheet" href={href} precedence="default" />
            ))}
            {scoped ? <style dangerouslySetInnerHTML={{ __html: scoped }} /> : null}
        </>
    );
}
