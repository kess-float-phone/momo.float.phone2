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
import {parseGameRoleSlots} from "../../lib/game-storage";
const req=(data:any)=>({url:"https://example.invalid/?id=a",json:async()=>data});
const body={id:"a",title:"測試",pickerHtml:"選",gameHtml:"玩",roleSlots:parseGameRoleSlots('[{"id":"甲","label":"甲"},{"id":"乙","label":"乙"}]')};
const row={id:"a",title:"測試",picker_html:"選",game_html:"玩",role_slots:body.roleSlots,version:3,like_count:7,comment_count:5,favorite_count:2};
function route(name:string,stub:(url:string,op:string,data:any)=>any,account="me"){
 return unit("app/api/game-hall/"+name+"/route.ts",{
 "next/server":{NextResponse:Response},
 "@/lib/server/account-auth":{getCurrentAccount:async()=>({id:account,displayName:"小滿"})},
 "@/lib/server/supabase-rest":{getSupabaseServerConfig:()=>({}),supabaseRestFetch:async()=>({ok:true,data:[row]})}
 },{process:{env:{SUPABASE_URL:"https://example.invalid",SUPABASE_SECRET_KEY:"fixture"}},fetch:async (url:string,init:any)=>{
 const result=await stub(url,init.method??"GET",init.body&&typeof init.body==="string"?JSON.parse(init.body):init.body);
 return result instanceof Response?result:Response.json(result);
 }});
}
test("對照 本機中文編號",()=>assert.deepEqual(body.roleSlots.map(s=>s.id),["甲","乙"]));
for(const [k,name,method] of [["GM189","games","POST"],["GM190","games","GET"],["GM191","games","PUT"],["GM192","list","GET"]])test(k+" 中文角色號 "+method+" "+name,async()=>{
 const api=route(name,(_,op,data)=>[op==="GET"?row:data]);const res=await api[method](req(body));assert.equal(res.status,200);const x=await res.json();assert.deepEqual((x.game??x.games[0]).roleSlots.map((s:any)=>s.id),["甲","乙"]);
});
for(const [k,field,expected] of [["GM193","version",4],["GM194","like_count",7],["GM195","comment_count",5],["GM196","favorite_count",2]] as const)test(k+" 更新 "+field,async()=>{
 let record={...row};const api=route("games",(_,method,data)=>{if(method==="PATCH")Object.assign(record,data);return [record]});
 await api.PUT(req({...body,version:4,likeCount:6,commentCount:4,favoriteCount:1}));assert.equal(record[field],expected);
});
test("GM197 同時編輯兩次",async()=>{let record={...row};const api=route("games",(_,method,data)=>{if(method==="PATCH")Object.assign(record,data);return [record]});for(const title of ["甲","乙"])await api.PUT(req({...body,version:3,title}));assert.ok(record.title==="甲"||record.version===5)});
test("GM198 收藏時已按讚",async()=>{const api=route("games",url=>url.includes("game_hall_games")?[row]:[{game_id:"a"}]);const result=await(await api.PATCH(req({id:"a",action:"favorite"}))).json();assert.notEqual(result.game.likedByMe,false)});
test("GM199 同時兩人按讚",async()=>{const record={...row,like_count:0},likes:any[]=[];const stub=(url:string,method:string,data:any)=>{if(url.includes("game_hall_likes")){if(method==="POST")likes.push(data);return []}if(method==="PATCH")Object.assign(record,data);return [record]};
 await Promise.all(["甲","乙"].map(account=>route("games",stub,account).PATCH(req({id:"a",action:"toggle_like"}))));assert.equal(likes.length,2);assert.equal(record.like_count,likes.length)});
test("GM200 讚後失敗再試",async()=>{let liked=false;const api=route("games",(url,method)=>{if(url.includes("game_hall_likes")){if(method==="POST")liked=true;if(method==="DELETE")liked=false;return liked?[{game_id:"a"}]:[]}if(method==="PATCH"&&liked)return new Response("斷線",{status:503});return [row]});const call=()=>api.PATCH(req({id:"a",action:"toggle_like"}));assert.equal((await call()).status,503);await call();assert.ok(liked)});
test("GM201 讀數失敗",async()=>{let count=8;const api=route("comments",(url,m,data)=>{if(m==="POST")return [data];if(m==="GET")return new Response("斷線",{status:503});count=data.comment_count;return []});await api.POST(req({gameId:"a",content:"好玩"}));assert.ok(count>=8)});
test("GM202 留言後重試",async()=>{const items:any[]=[];const api=route("comments",(url,m,data)=>{if(m==="POST"){items.push(data);return [data]}if(m==="PATCH"&&items.length===1)return new Response("斷線",{status:503});return [row]});const call=()=>api.POST(req({gameId:"a",content:"好玩"}));assert.equal((await call()).status,503);await call();assert.equal(items.length,1)});
test("GM203 零位元組圖片",async()=>{const api=route("assets",()=>({ok:true}));const form=new FormData();form.append("file",new File([],"封面.png",{type:"image/png"}));const res=await api.POST({formData:async()=>form});assert.ok(!res.ok)});
test("GM204 留言過長",async()=>{const api=route("comments",(url,m,data)=>m==="POST"?[data]:[row]);const res=await api.POST(req({gameId:"a",content:"字".repeat(599)+"🦊"}));assert.ok(!res.ok||(await res.json()).comment.content.isWellFormed())});
