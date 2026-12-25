// 正式打包的壓縮（Lightning CSS）會把同一條規則裡先寫的 backdrop-filter 丟掉，只留後寫的
// -webkit- 版本，Chrome／Android 就沒有模糊。壓縮前把 -webkit- 移到標準寫法前面，兩個都留得住。
// iPhone 認得 -webkit-，看到的不變。壓縮用的是 Tailwind 原本那支，結果只多出標準寫法。
module.exports = () => ({
  postcssPlugin: "float-backdrop-order",
  OnceExit(root, { result, postcss }) {
    root.walkDecls("-webkit-backdrop-filter", decl => {
      const standard = decl.parent.nodes.find(node => node.type === "decl" && node.prop === "backdrop-filter");
      if (standard && decl.parent.index(standard) < decl.parent.index(decl)) standard.before(decl);
    });
    const { optimize } = require("@tailwindcss/node");
    const css = postcss.parse(optimize(root.toString(), { minify: true }).code, result.opts);
    root.removeAll();
    root.append(css.nodes);
  },
});
module.exports.postcss = true;
