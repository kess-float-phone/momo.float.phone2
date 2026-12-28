import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/world-builder-generate.test";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as THREE from "three";
// 取實際 JSX 事件與 useCallback 第一參數。注入 React 狀態的最小替身。
function handler(file:string,part:string,bindings:Record<string,unknown>){
 const src=ts.createSourceFile(file,readFileSync("components/world-builder/"+file,"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const rows:string[]=[];
 function walk(n:ts.Node){if(ts.isArrowFunction(n)&&n.getText(src).includes(part))rows.push(n.getText(src));ts.forEachChild(n,walk)}
 walk(src);assert.equal(rows.length,1);
 const js=ts.transpileModule("const fn="+rows[0],{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 return Function(...Object.keys(bindings),js+"\nreturn fn")(...Object.values(bindings));
}
function run(value:string){
 let spacing=2,shown=true,copies=0;
 handler("PropertyPanel.tsx","setSpacingInput(e.target.value)",{spacingEditedRef:{},setSpacingInput:()=>{},setArraySpacing:(x:number)=>spacing=x})({target:{value}});
 const onArray=handler("WorldBuilder.tsx","if (!source || spacing === 0)",{objects:[{id:"a",position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}],THREE,pushHistory:()=>{},createSceneObject:()=>({}),setObjects:(fn:Function)=>copies=fn([]).length});
 handler("PropertyPanel.tsx","onArray(id,",{onArray,id:"a",arrayAxis:0,arrayCount:3,arraySpacing:spacing,setShowArray:(v:boolean)=>shown=v})();
 return {shown,copies};
}
test("control 小數間距、數量含本體",()=>assert.deepEqual(run("0.5"),{shown:false,copies:2}));
test("WB1 清空間距不應使用舊數值建立副本",()=>assert.equal(run("").copies,0));
test("WB2 0 間距不生成時應保留面板讓人更正",()=>assert.equal(run("0").shown,true));
