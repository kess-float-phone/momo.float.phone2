// 整個畫面檔載進來跑：state、ref、effect 照順序記著，可以重畫、換 props、離開。外面的模組由 modules 給，沒給的都是空函式。沒有 DOM。
import { readFileSync } from "node:fs";
import ts from "typescript";

type El = { type: unknown; props: Record<string, any> };
export function mountFile(file: string, name: string, modules: Record<string, unknown> = {}, globals: Record<string, unknown> = {}) {
    const slots: any[] = [], queue: (() => void)[] = [];
    let at = 0;
    const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
    const useEffect = (fn: () => unknown, deps?: unknown[]) => {
        const i = at++;
        if (slots[i] && same(deps, slots[i].deps)) return;
        queue.push(() => { slots[i]?.end?.(); slots[i] = { deps, end: fn() }; });
    };
    const memo = (make: () => unknown, deps: unknown[]) => { const i = at++; if (!slots[i] || !same(deps, slots[i].deps)) slots[i] = { deps, value: make() }; return slots[i].value; };
    const react = {
        useId: () => "id",
        memo: (fn: unknown) => fn, forwardRef: (fn: unknown) => fn, startTransition: (fn: () => void) => fn(), useDeferredValue: (v: unknown) => v, useSyncExternalStore: (_: unknown, get: () => unknown) => get(), useEffect, useLayoutEffect: useEffect, useMemo: memo, useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
        useRef: (current: unknown) => slots[at++] ??= { current },
        useState: (init: unknown) => { const i = at++; if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => unknown)() : init; return [slots[i], (v: unknown) => { slots[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(slots[i]) : v; }]; },
    };
    const jsx = (type: unknown, props: Record<string, any>) => ({ type, props });
    const known: Record<string, unknown> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...modules };
    const blank = new Proxy({}, { get: () => () => undefined });
    const js = ts.transpileModule(readFileSync(file, "utf8"), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const out: Record<string, any> = {};
    Function("exports", "require", ...Object.keys(globals), js)(out, (id: string) => known[id] ?? blank, ...Object.values(globals));
    const flat = (tree: unknown): El[] => Array.isArray(tree) ? tree.flatMap(flat) : tree && typeof tree === "object" && "props" in tree ? [tree as El, ...flat((tree as El).props.children)] : [];
    return {
        out,
        render(props: Record<string, unknown> = {}) { at = 0; const tree = out[name](props); for (const run of queue.splice(0)) run(); return flat(tree); },
        leave() { for (const slot of slots) slot?.end?.(); },
    };
}
