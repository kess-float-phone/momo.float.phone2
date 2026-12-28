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

import * as qa from "../../lib/qa-agent-tools";
import * as gh from "../../lib/qa-github";
import {createQaPullRequest} from "../../lib/qa-github-write";
import {hydrateKvDb} from "../../lib/kv-db";
// Only fixture responses. No remote access.
const cfg={owner:"fixture",repo:"work",branch:"topic",token:"fixture",apiBase:"https://fixture.invalid"};
const json=(v:any,opts:any={})=>new Response(JSON.stringify(v),opts);
const run=async(kind:string,number?:number)=>(await qa.runQaToolCall({name:"倉庫查詢",args:{kind,number}} as any)).resultForModel;
test.before(async()=>{globalThis.fetch=async()=>{throw Error("offline")};await hydrateKvDb();gh.saveQaGithubConfig(cfg)});
test("QW104 raw JSON 陣列",async()=>{
 globalThis.fetch=async()=>json([1,2],{headers:{"Content-Type":"application/vnd.github.raw+json"}});
 assert.equal(await gh.readQaGithubFile(cfg,"a.json").then(x=>x.text,e=>e.message),"[1,2]");
});
test("QW105 大檔被當完整空檔",async()=>{
 globalThis.fetch=async()=>json({type:"file",size:1200000,encoding:"none",content:""});
 const x=await gh.readQaGithubFile(cfg,"a.txt").catch(()=>null);assert.ok(!x||x.text||x.truncated);
});
const obj={number:1,title:"清單",body:"正文",state:"open",head:{ref:"topic"},base:{ref:"main"},comments:31,changed_files:51};
const page=(url:string,count:number,make:(i:number)=>any)=>{
 const size=Number(new URL(url).searchParams.get("per_page"))||30;
 const n=Number(new URL(url).searchParams.get("page"))||1,start=size*(n-1);
 const next=new URL(url);next.searchParams.set("page",String(n+1));
 return json(Array.from({length:Math.min(count-start,size)},(_,i)=>make(start+i+1)),{headers:start+size<count?{Link:'<'+next+'>; rel="next"'}:{}});
};
for(const [id,kind,n] of [["QW106","branches",101],["QW107","pulls",21],["QW108","issues",21]] as const)test(id+" 跨頁 "+kind,async()=>{
 globalThis.fetch=async u=>String(u).includes("/"+kind+"?")?page(String(u),n,i=>kind==="branches"?{name:"分支"+i,commit:{sha:"sha"}}:kind==="issues"&&i<21?{...obj,number:i,pull_request:{}}:{...obj,number:i}):json({default_branch:"main"});
 const s=await run(kind);assert.ok(s.includes(String(n))||/下頁|還有|僅顯示|截斷/.test(s),s.slice(0,120));
});
for(const [id,kind,end,n] of [["QW109","pulls","files",51],["QW110","issues","comments",31]] as const)test(id+" 詳情 "+kind,async()=>{
 globalThis.fetch=async u=>String(u).includes("/"+end+"?")?page(String(u),n,i=>({filename:"檔"+i,body:"評論"+i,status:"modified"})):json(obj);
 const s=await run(kind,1);assert.ok(s.includes(String(n))||/下頁|還有|僅顯示|截斷/.test(s),s.slice(0,120));
});
for(const [id,kind,end] of [["QW111","pulls","files"],["QW112","issues","comments"]])test(id+" 部分斷線 "+kind,async()=>{
 globalThis.fetch=async u=>{if(String(u).includes("/"+end+"?"))throw Error("offline");return json(obj)};
 const s=await run(kind,1);assert.doesNotMatch(s,/改動 0 個檔案|無評論/);
});
test("QW113 無倉庫資料",async()=>{globalThis.fetch=async()=>json({});assert.equal((await gh.validateQaGithubConfig(cfg)).ok,false)});
test("QW114 省略 base 應依工具預設",async()=>{
 let base="";globalThis.fetch=async(u,init)=>{if(init?.method==="POST")base=JSON.parse(String(init.body)).base;return json({...obj,default_branch:"main"})};
 await createQaPullRequest(cfg,{head:"topic",title:"測試"});assert.equal(base,"main");
});
test("對照 中文和表情檔案、目錄、空分支清單",async()=>{
 globalThis.fetch=async()=>json({type:"file",size:7,encoding:"base64",content:Buffer.from("字😀").toString("base64")});assert.equal((await gh.readQaGithubFile(cfg,"a")).text,"字😀");
 globalThis.fetch=async()=>json([]);await assert.rejects(gh.readQaGithubFile(cfg,"dir"),/目錄/);assert.match(await run("branches"),/共 0/);
});
