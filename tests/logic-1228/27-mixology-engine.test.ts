import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import assert from "node:assert/strict";
import test from "node:test";
import * as db from "../../lib/mixology/storage";
import * as v from "../../lib/mixology/types";
import * as x from "../../lib/mixology/state";
import * as a from "../../lib/mixology/assembler";
import * as builtin from "../../lib/mixology/builtin";
import {kvSet,kvGet} from "../../lib/kv-db";
const mat=(kind:string,id=kind,more:any={}):any=>({id,name:id,kind,content:"內容",createdAt:1,updatedAt:1,...more});
const card=(more:any={})=>mat("character","c",{charName:"可晴",openings:["嗨","晚上好"],...more});
const tick=(id="t",more:any={})=>mat("ticket",id,{contract:"分數：數字",renderHtml:"<p>{{RAW}}</p>",vars:[{name:"分數",initial:"5"}],...more});
const pair=(id:string,cond?:any)=>({materialId:id,when:cond});
const recipe=(slots:any={},id="r")=>({id,name:id,createdAt:1,updatedAt:1,slots:{character:[pair("c")],...slots}});
const wait=()=>{let finish!:(v?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
const reset=()=>{for(const k of ["sessions","recipes","cabinet","connectors"])kvSet("mixology_"+k+"_v1","[]")};
test.beforeEach(reset);
import {newChar} from "../memory/helpers/memory-kit";
import * as e from "../../lib/mixology/engine";
import * as p from "../../lib/mixology/prose";
import * as trusted from "../../lib/mixology/trusted-runtime";
import {normalizeHookResult} from "../../lib/mixology/mechanism-protocol";
let calls:string[]=[],answer="好啊",during=async()=>{};
const last=()=>calls.at(-1)!;
const noop=()=>{};
globalThis.fetch=async(_,init)=>{
 calls.push(String(init?.body));
 const text=answer;await during();
 return new Response("data: "+JSON.stringify({choices:[{delta:{content:text}}]})+"\n\ndata: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
};
const get=(id:string)=>db.getMixSession(id)!;
const send=(id:string,msg="喝茶")=>e.generateMixReply(id,msg,undefined,undefined,noop);
const start=(slots:any={},mats:any[]=[],c=card())=>{
 newChar();calls=[];answer="好啊";during=async()=>{};
 [c,...mats].forEach(m=>db.saveMixMaterial(m));
 return e.startMixSession(recipe(slots)).id;
};
const pending=async(id:string,first=()=>send(id,"只給甲的家址"))=>{
 const gate=wait(),ready=wait();during=async()=>{ready.finish();await gate.pending};
 const job=first().catch(()=>null);
 await Promise.race([ready.pending,job.then(()=>{if(!calls.length)throw Error("未請求")})]);during=async()=>{};
 return async()=>{gate.finish();await job};
};
test("對照 模擬串流、空白與已刪除",async()=>{
 const id=start();await assert.rejects(send(id," \n "));assert.equal(calls.length,0);
 const result=await send(id," 嗨🌿\n 哈囉 ");assert.equal(result.turn.text,"好啊");assert.ok(last().includes("嗨🌿"));assert.ok(last().includes("可晴"));
 const done=await pending(id);db.deleteMixSession(id);await done();assert.equal(get(id),null);
});
test("MT47 收回後的晚回覆",async()=>{
 const id=start(),done=await pending(id);e.undoMixLastRound(id);await done();
 assert.deepEqual(get(id).turns.map(t=>t.text),["嗨"]);
});
test("MT48 改玩家發言",async()=>{
 const id=start(),done=await pending(id);e.editMixTurn(id,get(id).turns.at(-1)!.id,"不給了");await done();
 assert.equal(get(id).turns[1].text,"不給了");
});
test("MT49 生成中更改本局設定",async()=>{
 const id=start(),done=await pending(id);db.saveMixSession({...get(id),historyLimit:1});await done();assert.equal(get(id).historyLimit,1);
});
test("MT50 面板記錄被舊回覆覆蓋",async()=>{
 const id=start(),done=await pending(id);db.saveMixSession(e.recordMixPanelStore(get(id),"m",{手記:"買茶"}));await done();
 assert.equal(get(id).mechanismStore?.m?.手記,"買茶");
});
test("MT51 離開重進發第二句",async()=>{
 const id=start(),done=await pending(id);answer="別忘了水";await send(id,"第二句");await done();
 assert.ok(get(id).turns.some(t=>t.text==="第二句"));
});
test("MT52 晚到的重說",async()=>{
 const id=start();await send(id);const done=await pending(id,()=>e.rerollMixReply(id,undefined,noop));e.truncateMixAfterTurn(id,get(id).turns[0].id);await done();
 assert.equal(get(id).turns.length,1);
});
test("MT53 發言前刪局",async()=>{
 const id=start(),job=send(id);db.deleteMixSession(id);await job.catch(()=>null);assert.equal(get(id),null);
});
test("MT54 繼續前刪局",async()=>{
 const id=start(),job=e.continueMix(id,undefined,noop);db.deleteMixSession(id);await job.catch(()=>null);assert.equal(get(id),null);
});
test("MT55 舊重畫蓋過第二次編輯",async()=>{
 const id=start(),t=(await send(id)).turn.id;
 e.editMixTurn(id,t,"第一版");const job=e.runMixEditSync(id,t);e.editMixTurn(id,t,"第二版");await job;
 assert.equal(get(id).turns.at(-1)!.text,"第二版");
});
test("MT56 編輯開場後重進",()=>{
 const id=start();e.editMixTurn(id,get(id).turns[0].id,"自訂開場");e.refreshMixOpening(id);
 assert.equal(get(id).turns[0].text,"自訂開場");
});
test("MT57 開場顯示與編輯不同",()=>{
 const id=start();e.editMixTurn(id,get(id).turns[0].id,"自訂開場");e.refreshMixOpening(id);
 const turn=get(id).turns[0];assert.equal(turn.text,e.mixTurnRawText(turn));
});
test("MT58 無開場的卡後來補寫",()=>{
 const id=start({},[],card({openings:[]}));db.saveMixMaterial(card());e.refreshMixOpening(id);
 assert.equal(get(id).turns[0]?.text,"嗨");
});
test("MT59 不裝小票而模型只吐小票",async()=>{
 const id=start();answer="[狀態列]\n分數：1\n[/狀態列]";await send(id).catch(()=>null);
 const turn=get(id).turns.at(-1)!;assert.ok(turn.role==="user"||turn.text||turn.ticketRaw);
});
test("MT60 編輯儲存空殼",async()=>{
 const id=start(),t=(await send(id)).turn.id;try{e.editMixTurn(id,t,"[狀態列][/狀態列]")}catch{}
 assert.ok(get(id).turns.at(-1)!.text);
});
const key={type:"keyword",words:["海"],within:1};
const filter=mat("filter","fl",{rules:[{mode:"context",find:"秘密",replace:"略"}]});
for(const [k,one,two,want] of [["MT61","山","海","略"],["MT62","海","山","秘密"]])test(k+" 重畫時應逐輪判濾網",async()=>{
 const id=start({filter:[pair("fl",key)]},[filter]);const t=(await send(id,one)).turn.id;answer="秘密";await send(id,two);
 assert.equal(get(id).turns.at(-1)!.text,want);
 e.editMixTurn(id,t,"新第一回覆");await e.runMixEditSync(id,t);assert.equal(get(id).turns.at(-1)!.text,want);
});
test("MT63 重跑濾網遺失開場原文",()=>{
 const id=start({filter:[pair("fl")]},[filter],card({openings:["秘密"]}));e.rerunMixFilters(id);
 assert.equal(e.mixTurnRawText(get(id).turns[0]),"秘密");
});
test("MT64 重洗後開場重進又顯示",()=>{
 const id=start({filter:[pair("fl")]},[filter],card({openings:["秘密"]}));e.rerunMixFilters(id);e.refreshMixOpening(id);
 assert.equal(get(id).turns[0].text,"略");
});
for(const [k,kind,tag] of [["MT65","ticket","狀態列"],["MT66","encore","小劇場"]])test(k+" 更換材料後回傳關閉的塊",async()=>{
 const one={...tick("a"),kind,historyFeed:"none"},two={...tick("b"),kind};
 const id=start({[kind]:[pair("a")]},[one,two]);answer="["+tag+"]\n不回傳的內容\n[/"+tag+"]\n嗨";await send(id);
 answer="好";await send(id);assert.equal(last().includes("不回傳的內容"),false);
 answer="["+tag+"]\n不回傳的內容\n[/"+tag+"]\n嗨";await send(id);assert.ok(get(id).turns.at(-1)![kind==="ticket"?"ticketRaw":"encoreRaw"]);
 const s=get(id);s.recipe.slots[kind as "ticket"]=[pair("b")];db.saveMixSession(s);answer="好";await send(id);
 assert.equal(last().includes("不回傳的內容"),false);
});
const hook=(script:string,when?:any,host:any={})=>{
 const m=mat("mechanism","m",{trusted:true,script});
 const id=start({mechanism:[pair("m",when)],ticket:[pair("t")]},[m,tick()]);
 trusted.ensureMixTrusted(id,m,{toast:(s:string)=>{throw Error(s)},...host} as any);
 return id;
};
test("MT67 開局設定回溯丟失",async()=>{
 const id=hook("mix.on('sessionStart',()=>({state:{分數:88}}))");await e.runMixSessionStart(id);assert.equal(get(id).state?.分數,88);
 await send(id);e.undoMixLastRound(id);assert.equal(get(id).state?.分數,88);
});
test("MT68 重畫與生成時讀的分數不同",async()=>{
 const id=hook("mix.on('afterReply',ctx=>({text:'分數'+ctx.state.分數}))");
 answer="[狀態列]\n分數：8\n[/狀態列]\n好";const {turn}=await send(id);assert.equal(turn.text,"分數8");
 e.editMixTurn(id,turn.id,answer);await e.runMixEditSync(id,turn.id);assert.equal(get(id).turns.at(-1)!.text,"分數8");
});
test("MT69 0% 機括重畫仍改字",async()=>{
 const id=hook("mix.on('afterReply',()=>({text:'跑了'}))",{type:"chance",percent:0});const {turn}=await send(id);
 assert.equal(turn.text,answer);e.editMixTurn(id,turn.id,"改了");await e.runMixEditSync(id,turn.id);assert.equal(get(id).turns.at(-1)!.text,"改了");
});
test("MT70 當句關鍵詞",async()=>{
 const id=hook("mix.on('afterReply',()=>({text:'海邊'}))",key);assert.equal((await send(id,"海")).turn.text,"海邊");
});
test("MT71 寫空回覆",async()=>{
 const id=hook("mix.on('afterReply',()=>({text:''}))");await send(id).catch(()=>null);assert.ok(get(id).turns.at(-1)!.text);
});
test("對照 重說不重複計次",async()=>{
 const id=hook("mix.on('beforeSend',ctx=>({store:{n:String(Number(ctx.store.n||0)+1)}}))");
 await send(id);await e.rerollMixReply(id,undefined,noop);
 assert.equal(get(id).mechanismStore?.m.n,"1");
});
test("MT73 每一輪次數",async()=>{
 const id=start();await send(id);const s=get(id);assert.equal(x.buildMixConditionContext(s).turnCount,e.mixRoundCount(s.turns));
});
test("MT74 開局鉤子未完，先改面板",async()=>{
 const id=start(),job=e.runMixSessionStart(id);db.saveMixSession(e.recordMixPanelStore(get(id),"m",{手記:"乙"}));await job;
 assert.equal(get(id).mechanismStore?.m?.手記,"乙");
});
test("MT75 退場鉤子未完，面板有更新",async()=>{
 const id=start(),job=e.runMixSessionEnd(id);db.saveMixSession(e.recordMixPanelStore(get(id),"m",{手記:"乙"}));await job;
 assert.equal(get(id).mechanismStore?.m?.手記,"乙");
});
test("MT76 編輯角色卡外部改名",async()=>{
 const id=start();db.saveMixMaterial(card({charName:"樂晴"}));await send(id);assert.ok(last().includes("樂晴"));assert.equal(get(id).charName,"樂晴");
});
test("MT77 剝走對話中的示例",()=>assert.equal(p.extractMixBlocks("「請寫[小票]一杯茶[/小票]，好嗎？」").text,"「請寫[小票]一杯茶[/小票]，好嗎？」"));
test("MT78 半截狀態列吃正文",()=>assert.ok(p.extractMixBlocks("[狀態列]\n分數：8\n\n「你好」\n\n*怎麼辦*").text.includes("你好")));
test("MT79 記住的值表情",()=>assert.ok(String(normalizeHookResult({state:{x:"a".repeat(199)+"🌻"}}).state?.x).isWellFormed()));
test("MT80 記住的鍵表情",()=>assert.ok(Object.keys(normalizeHookResult({state:{["a".repeat(39)+"🌻"]:"x"}}).state!)[0].isWellFormed()));
test("對照 50/51 筆和 0 值",()=>{const s=normalizeHookResult({state:Object.fromEntries(Array.from({length:51},(_,i)=>["a"+i,i]))}).state!;assert.equal(Object.keys(s).length,50);assert.equal(s.a0,0)});
test("對照 30 個快照與歷史上限 1",async()=>{
 const id=start();for(let i=0;i<31;i++)await send(id,"第"+i+"句");
 const s=get(id);assert.equal(s.turns.filter(t=>t.mechanismStore).length,30);assert.deepEqual(e.limitMixTurns(s.turns,1).map(t=>t.text),["第30句","好啊"]);
});
test("MT72 編輯後失去發言前記錄",async()=>{
 const id=hook("mix.on('beforeSend',()=>({store:{手記:'一起買茶'}}));mix.on('afterReply',ctx=>({store:{...ctx.store,結果:'買完'}}))");
 const {turn}=await send(id);assert.equal(get(id).mechanismStore?.m.手記,"一起買茶");
 e.editMixTurn(id,turn.id,answer);await e.runMixEditSync(id,turn.id);
 assert.equal(get(id).mechanismStore?.m?.手記,"一起買茶");
});
test("對照 卡片世界與人設進入模型請求，歷史上限只裁請求",async()=>{
 const id=start({persona:[pair("p")]},[mat("persona","p",{userName:"小滿",content:"咖啡師"})],card({worldview:"只有冬天",cognition:"{{user}}是隔壁同學",personality:"不好意思直接告白"}));
 await send(id,"第一回");await send(id,"第二回");db.saveMixSession({...get(id),historyLimit:1});await send(id,"第三回");
 for(const item of ["只有冬天","小滿是隔壁同學","不好意思直接告白","咖啡師","第二回","第三回"])assert.ok(last().includes(item),item);
 assert.ok(!last().includes("第一回"));assert.equal(get(id).turns.length,7);
});
