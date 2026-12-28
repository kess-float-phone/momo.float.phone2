import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/xiaohongshu-engine";
import * as db from "../../lib/xiaohongshu-storage";
import * as m from "../../lib/xiaohongshu-memory";
import * as ids from "../../lib/xiaohongshu-comment-ids";
import {mergeXiaohongshuGenerated as merge} from "../../lib/xiaohongshu-merge";
import {kvGet,kvSet} from "../../lib/kv-db";
const fresh=db.createDefaultXiaohongshuState,save=db.saveXiaohongshuState,load=db.loadXiaohongshuState;
const note=(a:any={}):any=>db.normalizeXiaohongshuNote({id:"n",title:"茶",body:"我喝茶",authorId:"user",authorName:"小滿",source:"user",...a})!;
const com=(a:any={}):any=>db.normalizeXiaohongshuComment({id:"c",noteId:"n",authorName:"小滿",authorType:"user",authorId:"user",text:"地址",...a})!;
const ch=(id="a",name="晴"):any=>({id,name});
test.beforeEach(()=>{m.clearXiaohongshuProjectionEvents();const s=fresh();s.profile.nickname="小滿";save(s)});

import {setupStoryMeet,CHAR,CHAR_NAME} from "../memory/helpers/story-meet-setup";
import * as chat from "../../lib/chat-storage";
import * as s from "../../lib/settings-storage";
import {loadMemoryConfig,saveMemoryConfig} from "../../lib/memory-storage";
let sent:string[]=[];
let reply="";
test.before(async()=>{
 await s.ensureSettingsStorageHydrated();await setupStoryMeet([]);
 const book=s.loadWorldBooks()[0],entry=book.entries[0];
 s.saveWorldBooks([{...book,entries:[...book.entries,{...entry,uid:8,key:"琥珀山洞",constant:false,use_regex:false,content:"海鳥會敲門"}, {...entry,uid:9,content:"藍雨衣私聊",scenes:["private"]}]}] as any);
 const cfg=loadMemoryConfig();saveMemoryConfig({...cfg,shortTermAllowedSources:{...cfg.shortTermAllowedSources,chat:true,xiaohongshu:true}});
 globalThis.fetch=async(_,init)=>{sent.push(JSON.stringify(JSON.parse(String(init?.body)).messages));return Response.json({choices:[{message:{content:reply},finish_reason:"stop"}]})};
});
test.beforeEach(()=>{sent=[];reply="#角色互動\n[評論]下次呢\n[點讚]是"});
const react=async(n=note())=>{await e.generateXiaohongshuCharacterReactionToUserPost(CHAR,n);return sent.at(-1)!};
const post="琥珀山洞";
const has=(key:string)=>sent.at(-1)!.includes(key);
const evt={characterId:CHAR,characterName:CHAR_NAME,note:note(),comment:com({authorId:CHAR,authorName:CHAR_NAME,authorType:"character",text:"在哪兒"})};
test("對照 角色卡、常駐、觸發、核心、未關注",async()=>{await react(note({body:post}));for(const key of ["緊張時會摸耳朵","守燈人左手戴銀環","海鳥會敲門","小禾和阿澈隔著兩個世界","你還沒關注"])assert.ok(has(key),key);assert.ok(!has("使用者的小紅書帳號"))});
test("對照 關注後",async()=>{save({...load(),socialGraph:{following:[],followers:[{type:"character",id:CHAR,name:CHAR_NAME,followedAt:new Date().toISOString()}]}});await react();assert.ok(has("你已關注使用者的小紅書帳號"))});
test("XS63 未關注看前次記憶",async()=>{m.recordXiaohongshuCommentEvent(evt);await react();assert.ok(!has("小滿”（使用者的小紅書帳號）"))});
test("XS64 私聊限定",async()=>{await react();assert.ok(!has("藍雨衣私聊"))});
const answer=async(len:number,mention=false)=>{
 const c=com({text:post}),n=note({body:"晴".repeat(len),comments:[c]});
 await (mention?e.generateXiaohongshuCharacterMentionReply:e.generateXiaohongshuCharacterReplyToUserComment)(CHAR,n,c);return has("海鳥會敲門")
};
test("對照 短文關鍵詞",async()=>{assert.ok(await answer(1));assert.ok(await answer(1,true))});
test("XS65 長文下回應評論觸發",async()=>assert.ok(await answer(810)));
test("XS66 長文下回應提及觸發",async()=>assert.ok(await answer(810,true)));
test("XS67 活動首頁觸發",async()=>{reply="#評論1\n[筆記ID]n\n[內容]好";await e.generateXiaohongshuCharacterActivity(CHAR,[note({body:post})]);assert.ok(has("海鳥會敲門"))});
test("XS68 預覽漏自己的舊話",async()=>{const n=note({comments:[evt.comment]});await react(n);const preview=await e.previewXiaohongshuPromptPayload(CHAR,"reaction",[n]);assert.deepEqual([has("你在這篇留過的話"),JSON.stringify(preview.messages).includes("你在這篇留過的話")],[true,true])});
test("XS69 預覽漏回覆目標",async()=>{const c=com({id:"reply",replyToCommentId:"c"}),n=note({comments:[evt.comment,c]});await e.generateXiaohongshuCharacterReplyToUserComment(CHAR,n,c,evt.comment);const preview=await e.previewXiaohongshuPromptPayload(CHAR,"comment",[n]);assert.deepEqual([has("#被回覆評論"),JSON.stringify(preview.messages).includes("#被回覆評論")],[true,true])});
test("XS70 網友冒用角色",async()=>{reply="#首頁筆記1\n[作者]山\n[正文]你好\n[評論1作者]"+CHAR_NAME+"\n[評論1內容]我去";const list=await e.generateXiaohongshuNpcFeed(load().settings,[],"","小滿");assert.equal(list[0].comments.length,0)});
test("XS71 空結構應提示",async()=>{reply="{}";await assert.rejects(()=>e.generateXiaohongshuNpcReactionForUserPost(note(),load().settings))});
test("XS72 私信兩次發起指涉",async()=>{
 save({...load(),notes:[note({body:"舊的燈籠"}),note({id:"b",body:"新的燈籠"})]});reply="#私信1\n[正文]嗨";
 await e.generateXiaohongshuNpcDmReply({threadName:"山",userName:"小滿",latestUserText:"後一個怎麼了",settings:load().settings,messages:["n","b"].map((noteId,i)=>({direction:"incoming",actorName:"山",type:"dm",text:"燈籠"+i,noteId,createdAt:new Date(1000*i).toISOString()})) as any});assert.ok(has("新的燈籠"))
});
const secret="我住在櫻桃巷三樓";
const say=()=>chat.pushChatMessage({sessionId:chat.createOrGetSession(CHAR).id,role:"user",content:secret} as any);
test("對照 先撤回",async()=>{const msg=say();chat.retractChatMessage(msg.id);await react();assert.ok(!has(secret))});
test("XS73 取記憶中撤回",async()=>{const msg=say();const p=react();await Promise.resolve();chat.retractChatMessage(msg.id);await p;assert.ok(!has(secret))});
