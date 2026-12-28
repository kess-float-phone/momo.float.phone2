import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as t from "../../lib/threads-client";
import {kvGet,kvSet,kvRemove} from "../../lib/kv-db";
const A="float_threads_auth_v1",P="float_threads_posts_v1",O="float_threads_posts_owner_v1",R="float_threads_replies_v1";
const write=(key:string,obj:any)=>kvSet(key,JSON.stringify(obj));
const auth=(token="A",savedAt=Date.now(),extra:any={})=>write(A,{token,username:token,savedAt,...extra});
const single=(text="舊文章",id="p")=>({id,text,timestamp:new Date().toISOString()});
const saved=(name="A")=>{auth(name);kvSet(O,name);write(P,[single()])};
const reply=(text="答案",extra:any={}):t.ThreadsReply=>({id:"r",text,postId:"p",createdAt:Date.now(),characterId:"c",characterName:"晴",...extra});

import {setupStoryMeet,CHAR,CHAR_NAME} from "../memory/helpers/story-meet-setup";
import {generateThreadsReply as generate,cleanReply} from "../../lib/threads-reply-engine";
import * as chat from "../../lib/chat-storage";
import * as chars from "../../lib/character-storage";
import * as s from "../../lib/settings-storage";
import {loadMemoryConfig,saveMemoryConfig} from "../../lib/memory-storage";
import {defaultRealWorldSettings,defaultRealWorldCharacter,saveRealWorldSettings} from "../../lib/real-world/types";
import {setHiddenIn} from "../../lib/character-view";
let log:string[]=[],result:any;
test.before(async()=>{
 await s.ensureSettingsStorageHydrated();await setupStoryMeet([]);
 const c=chars.loadCharacters()[0];chars.saveCharacters([{...c,personality:"喜歡把{{user}}比作螢火蟲",exampleDialogue:"{{char}}向{{user}}說紫色柚子香"},{...c,id:"b",name:"小草"}]);
 const book=s.loadWorldBooks()[0],entry=book.entries[0];
 s.saveWorldBooks([{...book,entries:[...book.entries,
 {...entry,uid:7,constant:false,key:"琥珀山洞",scanDepth:1,use_regex:false,content:"海鳥會敲門"},
 {...entry,uid:8,content:"藍雨衣私聊",scenes:["private"]},
 {...entry,uid:9,content:"綠色玻璃",hiddenFromChar:true},
 {...entry,uid:10,content:"機率為零的兔子",probability:0,useProbability:true},
 {...entry,uid:11,key:"紫色柚子",constant:false,content:"誤觸示例"},
 {...entry,uid:12,content:"《{{ USER }}的{{ CHAR }}》"}]}] as any);
});
test.beforeEach(()=>{
 log=[];result={choices:[{message:{content:"早點睡呀"},finish_reason:"stop"}]};
 globalThis.fetch=async(_,init)=>{log.push(String(init?.body));return result instanceof Response?result:Response.json(result)};
 const cfg=loadMemoryConfig();saveMemoryConfig({...cfg,shortTermAllowedSources:{...cfg.shortTermAllowedSources,chat:true}});
 chat.saveChatAppSettings({...chat.loadChatAppSettings(),taiwanPhrasing:true,timeAware:true});
});
const say=(content:string,more:any={})=>chat.pushChatMessage({sessionId:chat.createOrGetSession(CHAR).id,role:"user",content,...more} as any);
const ask=(text="早安",earlier:t.ThreadsReply[]=[])=>generate(single(text),CHAR,earlier);
const has=(key:string)=>log.at(-1)!.includes(key);
const answer=(s:string)=>{result={choices:[{message:{content:s},finish_reason:"stop"}]};return ask()};

test("對照 角色卡、性格、示例、世界書、核心、身分",async()=>{await ask("琥珀山洞");for(const v of ["摸耳朵","喜歡把小禾比作螢火蟲","阿澈向小禾說紫色柚子香","守燈人左手戴銀環","小禾和阿澈隔著兩個世界","海鳥會敲門","開花店的人"])assert.ok(has(v),v);for(const v of ["藍雨衣私聊","綠色玻璃","誤觸示例"])assert.ok(!has(v),v)});
test("TR50 常駐機率零",async()=>{await ask();assert.ok(!has("機率為零的兔子"))});
test("TR51 世界書名字巨集空格",async()=>{await ask();assert.ok(has("《小禾的阿澈》"))});
test("TR52 只看最後一則",async()=>{say("琥珀山洞");say("已經改去喝茶");await ask("冬天");assert.ok(!has("海鳥會敲門"))});
test("TR53 裁掉否定",async()=>{say("甲".repeat(156)+"我會去的"+"才怪");await ask();assert.ok(!has("我會去的")||has("才怪"))});
test("TR54 私聊表情",async()=>{say("甲".repeat(159)+"😀");await ask();assert.ok(JSON.parse(log.at(-1)!).messages[0].content.isWellFormed())});
test("TR55 未來私聊",async()=>{say("明年的私話",{createdAt:"2099-01-01T00:00:00Z"});await ask();assert.ok(!has("明年的私話"))});
test("對照 關閉私聊共享、用語及感知",async()=>{say("不可見的奶茶");const cfg=loadMemoryConfig();saveMemoryConfig({...cfg,shortTermAllowedSources:{...cfg.shortTermAllowedSources,chat:false}});chat.saveChatAppSettings({...chat.loadChatAppSettings(),taiwanPhrasing:false,timeAware:false});await ask();for(const v of ["不可見的奶茶","現在時間：","發文時間：","禁止大陸用語"])assert.ok(!has(v),v)});
test("對照 已撤回與其他角色",async()=>{const d=say("撤回的地址");chat.retractChatMessage(d.id);chat.pushChatMessage({sessionId:chat.createOrGetSession("b").id,role:"user",content:"小草的私房錢"});await ask();assert.ok(!has("撤回的地址")&&!has("小草的私房錢"))});
test("TR56 同名回覆身分",async()=>{await ask("嗨",[reply("只有乙說過",{characterId:"b",characterName:CHAR_NAME})]);assert.ok(!has("- 阿澈：只有乙說過"))});
test("TR57 已刪的回覆",async()=>{const r=reply("以前的住址");t.addThreadsReply(r);const action=ask("嗨",t.loadThreadsReplies());t.deleteThreadsReply(r.id);await action;assert.ok(!has("以前的住址"))});
test("TR58 隱藏的回覆",async()=>{setHiddenIn("threads","b",true);try{await ask("嗨",[reply("只有乙說過",{characterId:"b"})]);assert.ok(!has("只有乙說過"))}finally{setHiddenIn("threads","b",false)}});
test("TR59 沒有圖也沒有字",async()=>{await ask(" \n ");assert.ok(!has("只有圖片或影片"))});
test("對照 最後 6 則、跨文、過去發文時間",async()=>{await generate({id:"p",text:"嗨",timestamp:"2028-02-29T15:59:00+0000"},CHAR,[...Array.from({length:7},(_,i)=>reply("回應編號"+i)),reply("不相關的",{postId:"other"})]);assert.ok(!has("不相關的")&&!has("回應編號0")&&has("回應編號1")&&has("回應編號6")&&has("23:59"))});
test("TR60 本體顯示別的模型",async()=>{const cfg=s.loadBindingConfig();const rw=defaultRealWorldSettings();rw.characters[CHAR]={...defaultRealWorldCharacter(),worldView:"ai_self"};saveRealWorldSettings(rw);const api=s.loadApiConfigs();s.saveApiConfigs([...api,{...api[0],id:"other",defaultModel:"thread-model"}]);s.saveBindingConfig({...cfg,appDefaults:{...cfg.appDefaults,threads:{apiConfigId:"other"}}} as any);try{await ask();assert.equal(JSON.parse(log.at(-1)!).model,"thread-model");assert.ok(has("目前運行的模型是 thread-model"))}finally{s.saveBindingConfig(cfg);saveRealWorldSettings(defaultRealWorldSettings())}});
test("TR61 模型輸出 121 字",async()=>assert.ok((await answer("雨".repeat(121))).text.length<=120));
test("TR62 280 表情",()=>assert.ok(cleanReply("字".repeat(279)+"😀",CHAR_NAME).isWellFormed()));
test("TR63 成對標點誤剝",()=>assert.equal(cleanReply("「去嗎？」我會說「好」",CHAR_NAME),"「去嗎？」我會說「好」"));
test("TR64 不成對標點",()=>assert.equal(cleanReply("「嗨”",CHAR_NAME),"「嗨”"));
test("TR65 引號在外",()=>assert.equal(cleanReply("「阿澈：早安」",CHAR_NAME),"早安"));
test("TR66 前綴有空格",()=>assert.equal(cleanReply("阿澈 ：早安",CHAR_NAME),"早安"));
test("TR67 模型空物件",async()=>await assert.rejects(()=>answer("{}")));
test("TR68 只有省略符號以外的隱形字",async()=>await assert.rejects(()=>answer("\u200b")));
test("TR69 只回思考欄",async()=>{result={choices:[{message:{content:"",reasoning_content:"先決定怎麼回答"},finish_reason:"stop"}]};await assert.rejects(ask)});
test("對照 多行、空回、斷線",async()=>{assert.equal((await answer("阿澈：「早安\n😀」")).text,"早安\n😀");await assert.rejects(()=>answer("阿澈：「」"));result=Response.json({},{status:503});await assert.rejects(ask);assert.equal(log.length,3)});
