import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
import {getScene,saveScene,loadScene,deleteScene,getAllScenes} from "../../components/world-builder/scene-db";
import {getAllModels,getUserCategories,saveModel,deleteModel,getModelBlob} from "../../components/world-builder/model-db";
import {resolveModelUrl} from "../../components/world-builder/legacy-model-urls";
import {createSceneObject as obj,PRESET_MODELS} from "../../components/world-builder/scene-store";
import "../memory/world-builder-generate.test";
const old=Date.now,net=globalThis.fetch;
test.afterEach(()=>{Date.now=old;globalThis.fetch=net});
const path="components/world-builder/";
const blob=new Blob(["model"]),delay=()=>{let done!:(v?:any)=>void;const future=new Promise<any>(r=>done=r);return {future,done}};
const hold=()=>{const go=delay(),stop=delay();globalThis.fetch=async()=>{go.done();await stop.future;return new Response(blob)};return {go,stop}};

test("對照 預設與舊路徑均有檔案和縮圖",()=>{
 for(const {url} of PRESET_MODELS.filter(x=>x.url.startsWith("/"))){
   assert.ok(existsSync("public"+url),url);
   assert.ok(existsSync("public/models/_thumbs/"+url.slice(8,-4).replaceAll("/","__")+".webp"),url);
 }
 for(const [,s] of readFileSync(path+"legacy-model-urls.ts","utf8").matchAll(/"(\/models\/.*?\.glb)":/g))assert.ok(existsSync("public"+resolveModelUrl(s)),s);
});
test("對照 空庫、同名不同角色、刪一個留一個、換網址後仍可讀",async()=>{
 assert.equal((await getAllScenes()).length,0);
 const [a,b]=await Promise.all(["a","b"].map(characterId=>saveModel({name:"同名",category:"角色",characterId,blob})));
 await deleteModel(a);assert.equal(await getModelBlob(a),null);assert.equal((await getModelBlob(b))?.size,5);
 const m=(await getAllModels())[0];const url=m.blobUrl!;
 const id=await saveScene("測試",[obj(url,m.name,undefined,m.characterId)]);
 URL.revokeObjectURL(url);const x=(await loadScene(id))!.objects[0];assert.equal(x.characterId,"b");assert.equal(await (await fetch(x.modelUrl)).text(),"model");URL.revokeObjectURL(x.modelUrl);
});
test("對照 週日跨年、台北午夜、閏日跨月、時區換算與未來時間",async()=>{
 for(const at of ["2023-12-31T23:59:59+08:00","2024-02-29T15:59:59Z","2032-03-01T00:00:00-05:00"]){
  const t=Date.parse(at);Date.now=()=>t;const id=await saveScene(at,[]);Date.now=()=>t+1000;await saveScene(at,[],id);
  const s=(await getScene(id))!;assert.deepEqual([s.createdAt,s.updatedAt],[t,t+1000]);
 }
});
test("WD01 同毫秒兩份新場景",async()=>{
 Date.now=()=>1777777777001;
 const ids=await Promise.all(["甲","乙"].map(n=>saveScene(n,[])));assert.notEqual(ids[0],ids[1]);
});
test("WD02 附件遺失不應回報成功",async()=>{
 const url=URL.createObjectURL(blob);URL.revokeObjectURL(url);
 await assert.rejects(saveScene("失效連結",[obj(url,"人偶")]));
});
test("WD03 覆蓋時附件失敗應留舊場景",async()=>{
 const id=await saveScene("之前",[obj("light://spot","舊燈")]);
 globalThis.fetch=async()=>{throw Error("中斷")};
 await saveScene("之前",[obj("blob:no","新模型")],id).catch(()=>{});
 assert.equal((await loadScene(id))?.objects[0].name,"舊燈");
});
test("WD04 刪除後晚到的覆蓋復活場景",async()=>{
 const id=await saveScene("甲",[]);const {go,stop}=hold();
 const p=saveScene("甲",[obj("blob:test","桌")],id);await go.future;await deleteScene(id);stop.done();await p.catch(()=>{});
 assert.equal((await getScene(id))?.name,undefined);
});
test("WD05 舊存檔比新存檔慢",async()=>{
 const id=await saveScene("屋",[]);const {go,stop}=hold();
 const p=saveScene("屋",[obj("blob:test","舊")],id);await go.future;await saveScene("屋",[obj("light://spot","新")],id);stop.done();await p.catch(()=>{});
 assert.equal((await getScene(id))?.objects[0].name,"新");
});
test("WD06 同一素材陣列只需讀一次",async()=>{
 let count=0;globalThis.fetch=async()=>{count++;return new Response(blob)};
 const id=await saveScene("重複",Array.from({length:20},()=>obj("blob:x","桌")));
 assert.equal(Object.keys((await getScene(id))!.blobs).length,1);assert.equal(count,1);
});
test("WD07 只列分類不應留下模型的臨時網址",async()=>{
 const make=URL.createObjectURL,drop=URL.revokeObjectURL,urls=new Set<string>();
 URL.createObjectURL=b=>{const url=make(b);urls.add(url);return url};URL.revokeObjectURL=u=>{drop(u);urls.delete(u)};
 try{await saveModel({name:"樣品",blob,category:"匯入"});await getUserCategories();assert.equal(urls.size,0)}
 finally{URL.createObjectURL=make;URL.revokeObjectURL=drop;urls.forEach(u=>drop(u))}
});
test("WD08 時鐘回撥排序",async()=>{
 Date.now=()=>1893427200000;const a=await saveScene("A",[]);Date.now=()=>1893427205000;const b=await saveScene("B",[]);
 Date.now=()=>1893427100000;await saveScene("A",[],a);
 assert.ok((await getScene(a))!.updatedAt>(await getScene(b))!.updatedAt);
});
