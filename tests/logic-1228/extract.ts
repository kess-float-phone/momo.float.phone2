// 在受測版本中定位未匯出的函式。僅執行指定的原始宣告，不載入整個 React 頁面。
// 從 repo 根執行，僅對信任的專案程式碼使用，沒有改寫來源或變更判斷。
import {readFileSync} from "node:fs";
import ts from "typescript";
export function localFn(file:string, target:string, bindings:Record<string,unknown>={}):(...args:any[])=>any{
 const root=ts.createSourceFile(file,readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true);
 const candidates:string[]=[];
 function walk(n:ts.Node){
  if(ts.isFunctionDeclaration(n)&&n.name?.text===target&&n.body)candidates.push(n.getText(root).replace(/^export\s+/,""));
  if(ts.isVariableDeclaration(n)&&n.name.getText(root)===target&&n.initializer&&(ts.isArrowFunction(n.initializer)||ts.isFunctionExpression(n.initializer)))candidates.push(n.initializer.getText(root));
  ts.forEachChild(n,walk);
 }
 walk(root);if(candidates.length!==1)throw Error(file+" / "+target+" 符合 "+candidates.length+" 處，請檢查改名");
 const js=ts.transpileModule("const __fn = ("+candidates[0]+");",{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 return Function(...Object.keys(bindings),'"use strict";'+js+"\nreturn __fn;")(...Object.values(bindings));
}
