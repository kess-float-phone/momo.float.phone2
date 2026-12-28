import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??{},...Object.values(global));
  return out;
}

const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};

import * as k from "../../lib/kv-db";
import * as chat from "../../lib/chat-storage";
import * as s from "../../lib/settings-storage";
import * as game from "../../lib/game-storage";
import * as bm from "../../lib/black-market-storage";
import * as qa from "../../lib/qa-agent-tools";
import * as work from "../../lib/qa-content-tools";
import * as app from "../../lib/custom-app-storage";
import * as gh from "../../lib/qa-github";
import * as pref from "../../lib/qa-prefs";
test.before(async()=>{globalThis.fetch=async()=>{throw Error('offline')};await k.hydrateKvDb();await chat.hydrateChatStorage();await s.ensureSettingsStorageHydrated()});
const go=(name:string,args:any,ctx?:any)=>qa.runQaToolCall({name,args} as any,ctx);
const write=(type:string,name:string,content:string,field?:string,append=false)=>go("寫入",{type,name,path:name,content,field,append});
const edit=(type:string,name:string,find:string,replace?:string,field?:string)=>go("編輯",{type,name,path:name,find,replace,field});
const theater=()=>JSON.parse(k.kvGet("ai_phone_black_market_studio_drafts_v1")||"[]")[0]?.draft;
const draft=()=>game.loadGameDrafts()[0].draft;
const ok=(r:any)=>assert.match(r.resultForModel,/✓/);
const html='<!doctype html><html><head><title>測試</title></head><body><p>開始</p></body></html>';
for(const [id,op,args] of [
 ["QW53","寫入",{type:"game",name:"甲",content:""}],
 ["QW54","寫入",{type:"theater",name:"　",content:"x"}],
 ["QW55","寫入",{type:"game",name:"甲",field:"roleSlots",content:"{}"}],
 ["QW56","發布",{type:"theater",name:"不存在"}],
 ["QW57","讀取",{type:"app",path:"none.html"}],
] as const)test(id+" "+op+" 錯誤不應標成功",async()=>{const r=await go(op,args);assert.equal(r.success,false,r.resultForModel)});
for(const [id,field,out,value] of [
 ["QW58","subtitle","subtitle","副標題"],
 ["QW59","synopsis","synopsis","約定"],
 ["QW60","tags","tagsText","字".repeat(301)],
 ["QW61","playNote","playNote","語".repeat(3001)],
 ["QW62","roleSlots","roleSlotsText",JSON.stringify([{id:"hero",label:"丁".repeat(12000)}])],
] as const)test(id+" 遊戲寫回 "+field,async()=>{ok(await write("game",id,value,field));assert.equal(draft()[out].length,value.length)});
test("QW63 分段追加空白",async()=>{ok(await write("game","分","hello "));ok(await write("game","分","world",undefined,true));assert.equal(draft().gameHtml,"hello world")});
for(const [id,t,f] of [["QW64","game","roleSlots"],["QW65","theater","renderRules"]])test(id+" 陣列追加",async()=>{
 ok(await write(t,id,'[{"id":"a"}]',f,true));assert.equal((t==="game"?draft():theater())[f+"Text"],'[{"id":"a"}]');
});
for(const [id,t] of [["QW66","game"],["QW67","theater"],["QW68","app"]])test(id+" 原樣替換",async()=>{
 ok(await write(t,id,"你好"));ok(await edit(t,id,"好","$&"));assert.ok((t==="game"?draft().gameHtml:t==="theater"?theater().openingHtml:work.readStagedAppFile(id,1)).includes("你$&"));
});
test("QW69 少必填 replace",async()=>{ok(await write("game","少","春天"));await edit("game","少","天");assert.equal(draft().gameHtml,"春天")});
test("QW70 編輯陣列需驗證結果",async()=>{ok(await write("theater","改","[]","renderRules"));await edit("theater","改","]","","renderRules");assert.equal(theater().renderRulesText,"[]")});
test("QW71 超過單檔上限",async()=>{ok(await write("app","max.txt","乙"));const r=await edit("app","max.txt","乙","a".repeat(2000001));assert.doesNotMatch(r.resultForModel,/✓/)});
test("QW72 text 追加 base64",async()=>{ok(await write("app","test.txt","原文"));await go("寫入",{type:"app",path:"test.txt",base64:true,append:true,content:"YQ=="});assert.match(work.readStagedAppFile("test.txt",1),/原文/)});
const clear=()=>go("發布",{type:"app",clear:true});
test("QW73 單檔安裝清掉其他檔案",async()=>{
 await clear();ok(await write("app","style.css",".x{}"));ok(await write("app","index.html",html));ok(await go("發布",{type:"app",name:"測試"}));assert.match(work.readStagedAppFile("style.css",1),/\.x\{\}/);
});
test("QW74 空權限清單",async()=>{
 await clear();ok(await write("app","index.html",html));ok(await go("發布",{type:"app",name:"測試乙",permissions:[]}));assert.deepEqual(app.loadInstalledCustomApps().find(x=>x.name==="測試乙")!.permissions,[]);
});
test("QW75 最末頁",async()=>{pref.setQaPageChars(2000);ok(await write("app","頁","文".repeat(2001)));assert.doesNotMatch(work.readStagedAppFile("頁",2),/還有內容/)});
test("QW76 跨頁表情",async()=>{pref.setQaPageChars(2000);ok(await write("app","字","文".repeat(1999)+"😀"));assert.doesNotMatch(work.readStagedAppFile("字",1),/[\uD800-\uDBFF]$/u)});
test("QW77 負行號",async()=>{ok(await write("app","行","甲\n乙\n丙"));assert.doesNotMatch(work.readStagedAppFile("行",1,1,-1),/甲/)});
test("QW78 劇場故事讀取",async()=>{pref.setQaPageChars(null);ok(await write("theater","魚","文".repeat(3000)+"最後","storyText"));assert.match((await go("讀取",{type:"theater",name:"魚"})).resultForModel,/最後/)});
for(const [id,t] of [["QW79","game"],["QW80","theater"]])test(id+" 同稿改大小寫後再發布",async()=>{
 const name=id+"A";ok(await write(t,name,html));if(t==="theater")ok(await write(t,name,"請演出","aiInstruction"));
 for(const n of [name,name.toLowerCase()])ok(await go("發布",{type:t,name:n}));
 const a=t==="game"?game.loadGameState().installedGames:bm.loadBlackMarketState().ownedTheaters;
 assert.equal(a.filter(x=>x.templateSnapshot.title.toLowerCase()===name.toLowerCase()).length,1);
});
for(const [id,f] of [["QW81","memorySummaryPrompt"],["QW82","outputContract"],["QW83","renderCss"]])test(id+" 末尾要求 "+f,async()=>{
 ok(await write("theater",id,html));ok(await write("theater",id,"請演出","aiInstruction"));ok(await write("theater",id,"文".repeat(f==="renderCss"?20000:12000)+"最後",f));ok(await go("發布",{type:"theater",name:id}));
 assert.ok((bm.loadBlackMarketState().ownedTheaters.find(x=>x.templateSnapshot.title===id)!.templateSnapshot as any)[f].endsWith("最後"));
});
test("QW84 切換倉庫同名暫存",async()=>{
 const cfg={repo:"a",owner:"fixture",branch:"main",token:"fixture"};gh.saveQaGithubConfig(cfg);ok(await write("repo","a.txt","只在甲"));gh.saveQaGithubConfig({...cfg,repo:"b"});
 const r=await edit("repo","a.txt","只在甲","新");assert.doesNotMatch(r.resultForModel,/✓/);
});
test("QW85 第41個",async()=>{await clear();for(let i=0;i<40;i++)ok(await write("app","f"+i,"0"));const r=await write("app","f40","0");assert.equal(r.success,false,r.resultForModel)});
test("對照 同名值及空白、貼上、換行、表情、負小數、全形與千分位",async()=>{
 await clear();const input=" 0 -1.5 １,０００\n😀  ";ok(await write("app","a.txt",input));assert.ok(work.readStagedAppFile("a.txt",1).endsWith(input));ok(await write("app","a.txt","a",undefined,true));assert.ok(work.readStagedAppFile("a.txt",1).endsWith(input+"a"));
});
test("對照 未知工具失敗，以及重複取代要指明全部",async()=>{
 assert.equal((await go("不存在",{})).success,false);ok(await write("game","重","哈哈"));await edit("game","重","哈","笑");assert.equal(draft().gameHtml,"哈哈");
});
