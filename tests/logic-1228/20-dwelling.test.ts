import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {mergeDwellingItems as merge,regenerateDwellingSafely as regen} from "../../lib/dwelling-regenerate";
const layout=(...ids:string[]):any=>({rooms:[{id:"r",name:"房間",furniture:ids.map(id=>({id,label:"桌",items:[{id:"舊"+id}]}))}]});
test("control ID 優先、無資料不覆蓋、斷線不提交",async()=>{
 const old=layout("a","b");assert.deepEqual(merge(old,layout("b","a")),old);
 assert.deepEqual(merge(old,layout()),old);let writes=0;
 const r=await regen({generate:async()=>({layout:null,error:"斷線"}),commit:async()=>{writes++}});
 assert.deepEqual([r.ok,writes],[false,0]);
});
test("DW1 同名兩桌不能把已用過的資料套到另一桌",()=>{
 const old=layout("a","b"),next=layout("a");next.rooms[0].furniture[0].items=[{id:"新a"}];
 assert.equal(merge(old,next).rooms[0].furniture[1].items[0].id,"舊b");
});
test("DW2 自動補齊物品編號不能和有效編號撞號",()=>{
 const next=layout("a");next.rooms[0].furniture[0].items=[{id:"a_item_2"},{}];
 assert.equal(new Set(merge(layout("a"),next).rooms[0].furniture[0].items.map(x=>x.id)).size,2);
});
