import {newChar} from "../memory/helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import {localFn} from "./extract";
import {loadCharacters,saveCharacters,parseCharacterFromJson} from "../../lib/character-storage";
import {readCardWorldBooks,collectCharacterWorldBooks,planRestoreCharacterWorldBooks} from "../../lib/character-worldbook-transfer";
import {createWorldBook,parseWorldBookFromJson,resolveBinding,removeApiConfigReferences,loadBindingConfig,saveBindingConfig} from "../../lib/settings-storage";
import {filterActiveWorldBooks} from "../../lib/worldbook-groups";
import {sanitizeWorldBookScenes} from "../../lib/worldbook-scenes";
import {toSillyTavernWorldBook} from "../../lib/sillytavern-worldbook";
import {isWorldBookEntryActivated as hit} from "../../lib/llm-prompt-assembler";
const wait=()=>new Promise(r=>setTimeout(r,15));
test("P143 舊卡補編號後立刻刪除，不能再出現",async()=>{
 newChar({wechatID:""});const chars=loadCharacters();assert.ok(chars[0].wechatID);
 saveCharacters([]);await wait();assert.equal(loadCharacters().length,0);
});
test("P144 舊卡補編號後立刻更新人設，不能倒回",async()=>{
 newChar({wechatID:""});const chars=loadCharacters();assert.ok(chars[0].wechatID);
 saveCharacters([{...chars[0],persona:"副艦長"}]);await wait();assert.equal(loadCharacters()[0].persona,"副艦長");
});
test("P145 一張舊卡的頭像型別異常，其他角色仍可讀",()=>{
 const {id}=newChar();const c=loadCharacters()[0];saveCharacters([c,{...c,id:"other",avatar:{} as never}]);
 assert.ok(loadCharacters().some(x=>x.id===id));
});
test("P146 空白 description 應回退到有值的 persona",()=>{
 assert.equal(parseCharacterFromJson(JSON.stringify({name:"風",description:" \n ",persona:"醫師"}))?.persona,"醫師");
});
test("P147 沒人設又只有物件型別的名字，不是有效角色卡",()=>{
 assert.equal(parseCharacterFromJson('{"name":{}}'),null);
});
test("P148 沒有頭像的角色匯出 PNG，首字保留完整表情",()=>{
 let text="";const noop=()=>{};
 localFn("lib/character-storage.ts","drawInitialsAvatar")({fillRect:noop,beginPath:noop,arc:noop,fill:noop,fillText:(s:string)=>text=s},"🌻晴");
 assert.equal(text,"🌻");
});
const parse=(x:unknown)=>parseWorldBookFromJson(JSON.stringify(x))!;
const book=(extra={})=>parse({name:"港口",entries:[{uid:"one",key:"A",content:"港口位置",position:1,...extra}]});
function trip(n:number){
 const books=Array.from({length:n},(_,i)=>({...book(),name:"港口"+i,id:"b"+i}));
 const worldBooks=collectCharacterWorldBooks("a",{globalDefaults:{},characterBindings:[{characterId:"a",defaults:{},appOverrides:{chat:{worldBookIds:books.map(b=>b.id)}}}]},books);
 assert.equal(worldBooks.length,n);
 return readCardWorldBooks(JSON.stringify({worldBooks}));
}
test("對照 角色卡帶 0、1、30 本，保留私聊綁定",()=>{
 for(const n of [0,1,30]){const books=trip(n);assert.equal(books.length,n);for(const b of books)assert.deepEqual(b.bind.apps,["chat"])}
});
test("P149 自家匯出的第 31 本不應在讀取時靜默消失",()=>assert.equal(trip(31).length,31));
function reuse(cardOn:boolean,localOn:boolean){
 const local={...book(),enabled:localOn};
 const card=readCardWorldBooks(JSON.stringify({worldBooks:[{...local,enabled:cardOn,bind:{apps:["chat"]}}]}));
 const plan=planRestoreCharacterWorldBooks("a",card,[local],{globalDefaults:{},characterBindings:[]},createWorldBook);
 const ids=resolveBinding(plan.config,"a","chat").worldBookIds!;
 return filterActiveWorldBooks(plan.books.filter(b=>ids.includes(b.id)),[]).length;
}
test("對照 同名同開關的書讀回啟用狀態",()=>{assert.equal(reuse(true,true),1);assert.equal(reuse(false,false),0)});
test("P150 卡上已關的書遇到本機同名同內容啟用本，仍應關閉",()=>assert.equal(reuse(false,true),0));
test("P151 反向還原時，開啟的書應能生效",()=>assert.equal(reuse(true,false),1));
test("P152 酒館格式來回不能重開已關閉的整本世界書",()=>{
 const out=parse(toSillyTavernWorldBook({...book(),enabled:false}));
 assert.equal(filterActiveWorldBooks([out],[]).length,0);
});
test("P153 酒館匯入單一含逗號的詞，不應只說前半就啟動",()=>{
 const b=parse({entries:{x:{key:["紅,藍"],content:"雙色"}}});
 assert.equal(hit(b.entries[0],"紅"),false);
});
test("P154 酒館正則的多行旗標應生效",()=>{
 const b=parse({entries:{x:{key:["/^ABC/m"],content:"多行"}}});
 assert.equal(hit(b.entries[0],"前言\nABC"),true);
});
const file="components/settings/worldbook-manager.tsx";
const single=localFn(file,"sanitizeEntryImport",{sanitizeWorldBookScenes});
test("P155 單條匯入酒館 enabled=false 應和整本一樣停用",()=>{
 const raw={key:["天"],enabled:false,content:"測試"};assert.equal(parse({entries:[raw]}).entries[0].disable,true);
 assert.equal(single(raw,"u").disable,true);
});
test("P156 單條匯入不能丟掉酒館次要限制",()=>{
 const raw={key:["天"],keysecondary:["雨"],selective:true,content:"測試"};assert.equal(hit(parse({entries:[raw]}).entries[0],"天"),false);
 assert.equal(hit(single(raw,"u"),"天"),false);
});
test("P157 單條匯入自家酒館格式應保留他還不知道",()=>{
 const raw=(toSillyTavernWorldBook(book({hiddenFromChar:true})) as any).entries["0"];
 assert.equal(filterActiveWorldBooks([{...book(),entries:[single(raw,"u")]}],[]).length,0);
});
test("P158 只刪一條同 uid 的匯入資料",()=>{
 const activeBook=parse({entries:[{uid:"x",content:"甲"},{uid:"x",content:"乙"}]});
 let next=activeBook.entries;
 localFn(file,"removeEntry",{activeBook,editingUid:null,updateBook:(_:string,b:any)=>next=b.entries})(activeBook.entries[0].uid);
 assert.deepEqual(next.map(e=>e.content),["乙"]);
});
test("P159 刪掉 API 要一併解除重排序綁定",()=>{
 newChar();saveBindingConfig({...loadBindingConfig(),rerankApiConfigId:"old",embeddingApiConfigId:"old"});
 removeApiConfigReferences("old");assert.equal(loadBindingConfig().embeddingApiConfigId,undefined);
 assert.equal(loadBindingConfig().rerankApiConfigId,undefined);
});
