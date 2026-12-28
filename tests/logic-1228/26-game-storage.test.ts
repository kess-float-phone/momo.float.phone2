import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/game-storage";
const tmpl=(id="a",more:any={})=>db.normalizeGameTemplate({id,title:id,gameHtml:"<p>好</p>",pickerHtml:"<p>選</p>",...more})!;
const slot=(id="a",more:any={})=>({id,label:id,...more});
const slots=(...vs:any[])=>db.parseGameRoleSlots(JSON.stringify(vs));
const data=(localGameId="a",characterId="甲",eventId="r",timestamp="2024-02-29T16:00:00.000Z")=>({localGameId,remoteTemplateId:localGameId,templateTitle:"牌",characterId,characterName:characterId,playerName:"我",summary:"平手",eventId,timestamp});
const event=(...args:Parameters<typeof data>)=>db.recordGameProjectionEvent(data(...args));
const state=db.loadGameState;
const many=(n:number)=>Array.from({length:n},(_,i)=>""+i);
const draft=(id="p",more:any={})=>({id,title:id,draft:{...db.createDefaultGameDraft(),gameHtml:"好",pickerHtml:"選",...more},createdAt:"2024",updatedAt:"2024"});
test.beforeEach(()=>db.deleteAllGameData());
test("對照 GA1 中文槽位、空白和換行",()=>assert.deepEqual(slots(slot(" 甲 "),slot("乙\n"),slot(" ")).map(s=>s.id),["甲","乙"]));
for(const [k,a,b] of [["GM01","a b","a.b"],["GM02","🦊","🦋"],["GM03","a".repeat(64)+"1","a".repeat(64)+"2"]])test(k+" 不同槽號不能合一",()=>{
 const ss=slots(slot(a),slot(b));assert.equal(new Set(ss.map(s=>s.id)).size,ss.length);
});
test("GM04 匯入13個槽和啟動時一致",()=>{const roleSlots=slots(...many(13).map(s=>slot(s)));assert.equal(tmpl("a",{roleSlots}).roleSlots.length,roleSlots.length)});
for(const [k,max,n] of [["GM05","０３",3],["GM06","1,000",12],["GM07",1.5,1]] as const)test(k+" 最大人數",()=>assert.equal(slots(slot("a",{max}))[0].max,n));
test("GM08 必選空白下限",()=>assert.equal(slots(slot("a",{min:"  "}))[0].min,1));
test("GM09 必選負下限",()=>assert.equal(slots(slot("a",{min:-1}))[0].min,1));
test("GM10 裁切完整字元",()=>assert.ok(tmpl("a",{title:"a".repeat(79)+"🦊"}).title.isWellFormed()));
test("GM11 字串標籤0",()=>assert.deepEqual(tmpl("a",{tags:"0"}).tags,["0"]));
test("GM12 收藏旗標",()=>assert.equal(tmpl("a",{favoritedByMe:true}).favoritedByMe,true));
test("GM13 首次儲存前玩家代號穩定",()=>assert.equal(state().userId,state().userId));
test("GM14 清空標籤重開",()=>{db.saveGameDrafts([draft("a",{tagsText:""})]);assert.equal(db.loadGameDrafts()[0].draft.tagsText,"")});
test("GM15 無標題草稿清單與重開",()=>{db.saveGameDrafts([draft("未命名遊戲",{title:" "})]);const x=db.loadGameDrafts()[0];assert.equal(x.title,x.draft.title)});
test("GM16 草稿 JSON 不應存壞",()=>{const roleSlotsText=JSON.stringify([slot("a",{description:"文".repeat(12000)})]);db.saveGameDrafts([draft("a",{roleSlotsText})]);assert.equal(slots(...JSON.parse(roleSlotsText)).length,db.parseGameRoleSlots(db.loadGameDrafts()[0].draft.roleSlotsText).length)});
test("GM17 81份草稿",()=>{const a=db.saveGameDrafts(many(80).map(s=>draft(s)));assert.equal(a.length,80);db.saveGameDrafts([draft(),...a]);assert.ok(db.loadGameDrafts().some(d=>d.id==="79"))});
test("GM18 81個分類",()=>{const a=db.saveGameCollectionFolders(many(80).map(id=>({id,name:id,gameIds:[]} as any)));assert.equal(a.collectionFolders.length,80);db.saveGameCollectionFolders([{id:"x",name:"x",gameIds:[]} as any,...a.collectionFolders]);assert.ok(state().collectionFolders.some(x=>x.id==="79"))});
test("GM19 第2001個讚",()=>{db.saveLikedGameIds(many(2001));assert.ok(state().likedGameIds.includes("2000"))});
function fill(){
 const g=db.installGameTemplate(tmpl()).installedGame!;
 db.saveGameState({...state(),installedGames:[...many(199).map(id=>({...g,localId:id,remoteTemplateId:id,templateSnapshot:tmpl(id)})),g]});
 db.saveGameSave(g.localId,{n:5});event(g.localId);assert.equal(state().installedGames.length,200);return g.localId;
}
for(const [k,local] of [["GM20",false],["GM21",true]] as const)test(k+" 加入遊戲不該默默移除別款",()=>{
 const id=fill(),x=local?db.upsertLocalTestGame("x",tmpl("x")):db.installGameTemplate(tmpl("x"));assert.ok(!x.ok||state().installedGames.some(i=>i.localId===id));
});
test("GM22 超限殘留",()=>{fill();db.installGameTemplate(tmpl("x"));const s=state();assert.ok([...s.saves,...s.gameEvents].every(y=>s.installedGames.some(x=>x.localId===y.localGameId)))});
test("GM23 本機測試長編號冪等",()=>{const d="x".repeat(150);db.upsertLocalTestGame(d,tmpl());db.upsertLocalTestGame(d,tmpl());assert.equal(state().installedGames.length,1)});
test("GM24 重測移除舊槽",()=>{const id=db.upsertLocalTestGame("d",tmpl("a",{roleSlots:[slot()]})).installedGame!.localId;db.saveGameRoleAssignments(id,[{slotId:"a",characterIds:["甲"]}]);db.upsertLocalTestGame("d",tmpl());assert.deepEqual(state().installedGames[0].roleAssignments,[])});
test("對照 重複安裝與刪除遊戲清理",()=>{const id=db.installGameTemplate(tmpl()).installedGame!.localId;assert.equal(db.installGameTemplate(tmpl()).ok,false);db.saveGameSave(id,0);assert.equal(db.loadGameSave(id),0);event(id);db.deleteInstalledGame(id);const s=state();assert.equal(s.installedGames.length+s.saves.length+s.gameEvents.length,0)});
test("GM25 遲到存檔",()=>{const id=db.installGameTemplate(tmpl()).installedGame!.localId;db.deleteInstalledGame(id);db.saveGameSave(id,42);assert.equal(db.loadGameSave(id),null)});
for(const [k,v] of [["GM26",new Map([["a",2]])],["GM27",{points:NaN}],["GM28",new Date(0)]] as const)test(k+" 存檔重開值相等",()=>{
 const id=db.installGameTemplate(tmpl()).installedGame!.localId;const x=db.saveGameSave(id,v);assert.deepEqual(db.loadGameSave(id),x.saves[0].data);
});
test("對照 GA2 跨遊戲相同事件代號並存，同一筆重試不增加",()=>{event();event();event("b");assert.equal(state().gameEvents.length,2)});
for(const [k,id,c] of [["GM29","b","甲"],["GM30","a","乙"]])test(k+" 只刪一筆",()=>{event();event(id,c);assert.equal(state().gameEvents.length,2);assert.equal(db.deleteGameProjectionEvent("r").state.gameEvents.length,1)});
const full=()=>{const x=event().entry!;db.saveGameState({...state(),gameEvents:many(500).map(id=>({...x,id}))});assert.equal(state().gameEvents.length,500)};
test("GM31 同毫秒第501個事件",()=>{full();event();assert.ok(state().gameEvents.some(x=>x.id==="r"))});
test("GM32 太舊未寫入不應回報成功",()=>{full();const x=event("a","甲","r","2024-02-29T15:59:59.000Z");assert.ok(!x.entry||x.state.gameEvents.some(y=>y.id===x.entry!.id))});
test("GM33 跨月同時刻",()=>{event("a","甲","r","2024-03-01T00:00:00+08:00");assert.equal(db.loadGameProjectionEntries("甲",{afterTimestamp:data().timestamp}).length,0)});
test("GM34 跨年排序",()=>{event("a","甲","a","2025-01-01T00:01:00+08:00");event("a","甲","b","2024-12-31T17:00:00Z");assert.deepEqual(db.loadGameProjectionEntries("甲").map(x=>x.id),["a","b"])});
test("GM35 分界同毫秒第二筆",()=>{event();event("a","甲","next");assert.ok(db.loadGameProjectionEntries("甲",{afterTimestamp:data().timestamp}).some(x=>x.id==="next"))});
test("GM36 兩頁讀寫",()=>{const old=state();event();db.saveGameState({...old,displayName:"丙"});assert.equal(state().gameEvents.length,1)});
test("GM37 不同事件長編號",()=>{const a="a".repeat(160);event("a","甲",a+"1");event("a","甲",a+"2");assert.equal(state().gameEvents.length,2)});
