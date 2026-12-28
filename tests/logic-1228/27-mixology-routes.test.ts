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
import * as parts from "../../lib/mixology/hall-parts";
const ok=(data:any[]=[])=>({ok:true,data,status:200}),down={ok:false,status:503,error:"暫時離線"};
const modules=new Map();
function api(page:string,db:Function,host:any={}){
 const path="app/api/mixology/"+page+"/route.ts";
 const u=unit(path,{"next/server":{NextResponse:Response},"@/lib/server/account-auth":{getCurrentAccount:async()=>({id:"a",displayName:"甲"})},"@/lib/mixology/hall-parts":parts,"@/lib/server/mixology-supabase":{getMixologySupabaseConfig:()=>({}),mixologyRestFetch:db,encodeMixologyFilter:encodeURIComponent,formatMixologyError:String,...host}});
 return async(method:string,data:any={})=>{
 const query=method==="GET"?"?"+new URLSearchParams(data):"";
 const r=await u[method](new Request("https://example.invalid/"+page+query,{method,...(query?{}:{body:JSON.stringify(data)})}));
 return r.status===302?{redirect:r.headers.get("Location")}:await r.json();
 };
}
const target={type:"recipe",id:"杯"};
const card={kind:"character",name:"晴",id:"人",payload:{name:"晴",openings:["嗨"]}};
const material={id:"m",kind:"base",name:"夜",payload:{content:"等達標才能知道的設定"}};
const pair={id:"杯",name:"綠茶",materials:[card,material]};
for(const [key,when] of [
 ["MT193",{type:"chance",percent:0}],
 ["MT194",{type:"turn",after:5}],
 ["MT195",{type:"keyword",words:["秘密"]}],
 ["MT196",{type:"var",name:"進度",op:">=",value:"80"}]
] as const)test(key+" 新增後讀回條件",async()=>{
 let saved:any;
 const call=api("hall",async(path:string,init:any={})=>{
 if(init.method==="POST"){saved=JSON.parse(init.body);return ok([saved])}
 if(path.startsWith("mixology_items?"))return ok([card,material]);if(path.startsWith("mixology_recipes?"))return ok([saved]);return ok();
 });
 const out=await call("POST",{type:"recipe",name:"綠茶",parts:[card,{...material,when}]});assert.ok(out.ok);assert.deepEqual(saved.materials[1].when,when);
 const response=await call("GET",{type:"recipe",id:saved.id});assert.equal(response.entry.parts[1].id,"m");assert.deepEqual(response.entry.parts[1].when,when);
});
test("MT197 官方件控制條件",async()=>{
 const when={type:"chance",percent:0};const call=api("hall",async(path:string)=>path.startsWith("mixology_recipes?")?ok([{...pair,materials:[card,{name:"官方",id:"mix_builtin_base",kind:"base",builtin:true,when}]}]):ok([card]));
 const out=await call("GET",target);assert.deepEqual(out.entry.parts[1].when,when);
});
test("MT198 聯表失敗不是下架",async()=>{
 const call=api("hall",async(path:string)=>path.startsWith("mixology_items?")?down:path.startsWith("mixology_recipes?")?ok([pair]):ok());
 const out=await call("GET",target);assert.equal(out.ok&&out.entry.parts.some((p:any)=>p.gone),false);
});
test("MT199 詳情讀取讚資料失敗",async()=>{
 const call=api("hall",async(path:string)=>path.startsWith("mixology_likes?")?down:path.startsWith("mixology_recipes?")?ok([pair]):ok([card,material]));
 const out=await call("GET",target);assert.notEqual(out.entry?.likedByMe,false);
});
test("MT200 同時按讚和入櫃",async()=>{
 const values={id:"杯",like_count:0,save_count:0};
 const call=api("hall",async(path:string,init:any={})=>{if(init.method==="PATCH")Object.assign(values,JSON.parse(init.body));return ok(path.startsWith("mixology_recipes?")?[{...values}]:[])});
 const both=await Promise.all(["toggle_like","save"].map(action=>call("PATCH",{...target,action})));assert.ok(both.every(v=>v.ok));assert.deepEqual([values.like_count,values.save_count],[1,1]);
});
test("MT201 入櫃關聯成功後計數失敗再試",async()=>{
 let saved=false,count=0,n=0;
 const call=api("hall",async(path:string,init:any={})=>{
 if(init.method==="POST"){saved=true;return ok()}
 if(init.method==="PATCH"){if(++n===1)return down;count=JSON.parse(init.body).save_count;return ok()}
 if(path.startsWith("mixology_saves"))return ok(saved?[{target_id:"杯"}]:[]);return ok([{id:"杯",save_count:count}]);
 });
 const send=()=>call("PATCH",{...target,action:"save"});assert.equal((await send()).ok,false);assert.ok((await send()).ok);assert.equal(count,1);
});
const text={targetId:"杯",content:"新",type:"recipe"};
function notes(rows:any[]=[],fail="",count=rows.length) {
 const updates:number[]=[];
 const call=api("comments",async(path:string,init:any={})=>{
 if(init.method==="POST"){const row=JSON.parse(init.body);rows.push(row);return ok([row])}
 if(init.method==="PATCH"){if(fail==="write")return down;if(fail==="throw")throw Error("斷線");count=JSON.parse(init.body).comment_count;updates.push(count);return ok()}
 if(path.includes("select=comment_count"))return fail==="read"?down:ok([{comment_count:count}]);
 if(path.startsWith("mixology_comments?")){const q=new URL("https://example.invalid/"+path).searchParams;return ok(rows.slice(0,Number(q.get("limit")??rows.length)))}
 return ok([{id:"杯"}]);
 });
 return {rows,call,updates};
}
test("MT202 評論第 121 筆重開消失",async()=>{
 const {call}=notes(Array.from({length:120},(_,i)=>({id:String(i),target_type:"recipe",target_id:"杯",author_id:"a",content:String(i)})));
 const r=await call("POST",text);assert.ok(r.ok);const out=await call("GET",text);assert.ok(out.comments.some((c:any)=>c.id===r.comment.id));
});
test("MT203 評論過長沒有提示",async()=>{
 const content="甲".repeat(600)+"乙";const r=await notes().call("POST",{...text,content});assert.ok(!r.ok||r.comment.content===content);
});
test("MT204 評論切半個表情",async()=>{
 const content="甲".repeat(599)+"🙂";const r=await notes().call("POST",{...text,content});assert.ok(!r.ok||r.comment.content.isWellFormed());
});
test("MT205 讀取計數失敗重寫成一",async()=>{
 const {updates,call}=notes([],"read",30);await call("POST",text);assert.ok(!updates.includes(1));
});
test("MT206 計數更新失敗假成功",async()=>{
 const {updates,call}=notes([],"write");const r=await call("POST",text);assert.ok(!r.ok||r.warning||updates.length);
});
test("MT207 寫評論後連線斷掉，使用者重送",async()=>{
 const {rows,call}=notes([],"throw");const res=await call("POST",text);if(!res.ok)await call("POST",text);assert.equal(rows.length,1);
});
test("MT208 同時送兩則只加一",async()=>{
 const {rows,updates,call}=notes();await Promise.all([call("POST",text),call("POST",{...text,content:"另一則"})]);assert.equal(rows.length,2);assert.equal(updates.at(-1),2);
});
test("MT209 封面遷移過程更新",async()=>{
 let cover="data:image/png;base64,AA==";const fresh="https://example.invalid/new";
 const call=api("cover",async(path:string,init:any={})=>{if(init.method==="PATCH"&&!path.includes("cover=eq."))cover=JSON.parse(init.body).cover;return ok([{cover}])},{uploadMixologyCoverToStorage:async()=>{cover=fresh;return "https://example.invalid/old"}});
 const r=await call("GET",target);assert.ok(r.redirect);assert.equal(cover,fresh);
});
test("對照 評論 0、1、120、空白與 600 字",async()=>{
 const {call}=notes();assert.equal((await call("GET",text)).comments.length,0);assert.equal((await call("POST",{...text,content:"  "})).ok,false);
 const content="甲".repeat(600);assert.equal((await call("POST",{...text,content})).comment.content,content);assert.equal((await call("GET",text)).comments.length,1);
 for(let i=1;i<120;i++)await call("POST",text);assert.equal((await call("GET",text)).comments.length,120);
});
