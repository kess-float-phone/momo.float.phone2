import "../memory/helpers/env";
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
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>={}) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any,deps:any[])=>{const i=cursor++,p=slots[i];if(!p||!deps?.every((x,k)=>Object.is(p.deps[k],x)))slots[i]={fn,deps};return slots[i].fn;},
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>slots[i]=typeof next==="function"?next(slots[i]):next];
    },
    useRef(initial:any) { return slots[cursor++]??={current:initial}; },
    useEffect(fn:any,deps:any[]) {
      const i=cursor++, prev=slots[i];
      if(prev && deps && prev.deps && deps.length===prev.deps.length && deps.every((x,k)=>Object.is(x,prev.deps[k]))) return;
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}});
    }
  };
  Object.assign(react,{useLayoutEffect:react.useEffect});const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync(file.includes("/")?file:"components/memory/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",...Object.keys(env),js+"\nif(!exports["+JSON.stringify(name)+"])exports["+JSON.stringify(name)+"]="+name+";")(out,(id:string)=>modules[id]??fallback,...Object.values(env));
  return {
    render(props:Record<string,any>) {
      cursor=0;
      const root=out[name](props);
      for(const fn of effects.splice(0)) fn();
      const nodes:any[]=[];
      function walk(node:any) {
        if(Array.isArray(node)) return node.forEach(walk);
        if(!node?.props) return;
        nodes.push(node); walk(node.props.children);
      }
      walk(root);return nodes;
    },
    close(){for(const slot of slots) slot?.cleanup?.();}
  };
}
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
import {kvGet,kvSet} from "../../lib/kv-db";
const cls=(nodes:any[],name:string)=>nodes.find(x=>x.props.className===name)?.props;
const btn=(nodes:any[],name:string)=>nodes.find(x=>x.type==="button"&&x.props.children===name)?.props;
const aria=(nodes:any[],name:string)=>nodes.find(x=>x.props["aria-label"]===name)?.props;
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};
import * as s from "../../lib/character-storage";
import * as t from "../../lib/character-worldbook-transfer";
import * as v from "../../lib/character-version-storage";
import * as b from "../../lib/batch-import";
import * as a from "../../lib/character-time";
import * as g from "../../lib/character-board-view";
import * as h from "../../lib/brief-persona";
import * as set from "../../lib/settings-storage";
const phone="components/phone-character-app.tsx";
const make=(name="甲",persona="原始設定")=>({...s.createCharacter({name,persona,avatar:null}),canvasX:10,canvasY:34});
const card=(obj:any,name="角色.json")=>new File([JSON.stringify(obj)],name);
const book=(name:string)=>({name,entries:[{content:"條目",key:"鍵",comment:"主題"}]});
const of=(n:any[],type:string)=>n.filter(x=>x.type===type).map(x=>x.props);
const val=(v:string)=>({target:{value:v}});
const globals=()=>({window:Object.assign(new EventTarget(),{innerWidth:390,innerHeight:840,setTimeout,clearTimeout}),console:{error(){}}});
import {removeCharacterFromGroupSession} from "../../lib/character-chat-cleanup";
import {presenceIn,noteMemberChange} from "../../lib/group-membership";
import {saveCharLanguage,loadCharLanguage} from "../../lib/char-language";
import {cleanupDeletedCharacter} from "../../lib/character-delete";
function drag(){
  const m=mount(phone,"DraggableNode",{},{document:{}});const ended:any[]=[],tap:any[]=[],pinch={current:null as any},css=new Set<string>();
  const target={setPointerCapture(){},hasPointerCapture:()=>true,releasePointerCapture(){},classList:{add:(s:string)=>css.add(s),remove:(s:string)=>css.delete(s)}};
  const e=(x:number,tag="IMG",id=1)=>({pointerId:id,clientX:x,clientY:20,target:{tagName:tag,closest:()=>tag==="IMG"?null:{}},currentTarget:target,preventDefault(){},stopPropagation(){}});
  const props={id:"a",x:0,y:0,rot:0,zIndex:1,isEditing:true,use2dTransform:true,zoom:1,pinchRef:pinch,trashBinRef:{current:{getBoundingClientRect:()=>({left:150,right:200,top:10,bottom:30})}},onEditTap:(id:string)=>tap.push(id),onDragEnd:(...p:any[])=>ended.push(p)};
  const show=()=>m.render(props)[0].props;
  show().onPointerDown(e(0));return {ended,tap,pinch,css,e,show};
}
test("CH65 連線的輕點仍移動照片並寫入",()=>{
  const f=drag();f.show().onPointerMove(f.e(2));f.show().onPointerUp(f.e(2));f.show().onClickCapture(f.e(2));
  assert.deepEqual(f.tap,["a"]);assert.ok(!f.ended.some(x=>x[1]!==0));
});
test("CH66 拖曳轉雙指後停在未保存位置",()=>{
  const f=drag();f.show().onPointerMove(f.e(20));f.pinch.current={};f.show().onPointerMove(f.e(40));f.pinch.current=null;
  assert.equal(f.ended.length,0);assert.match(f.show().style.transform,/translate\(0px,/);
});
test("CH67 拖到垃圾桶時觸控取消，高亮狀態殘留",()=>{
  const f=drag();f.show().onPointerMove(f.e(160));assert.ok(f.css.has("drag-over-trash"));f.show().onPointerCancel(f.e(160));
  assert.equal(f.css.has("drag-over-trash"),false);
});
test("CH68 取消拖曳仍寫入垃圾桶附近的位置",()=>{
  const f=drag();f.show().onPointerMove(f.e(160));f.show().onPointerCancel(f.e(160));assert.equal(f.ended.length,0);
});
test("CH69 拖完第一次按轉移世界被攔截",()=>{
  const f=drag();f.show().onPointerMove(f.e(50));f.show().onPointerUp(f.e(50));f.show().onClickCapture(f.e(50));
  const event=f.e(10,"BUTTON");f.show().onPointerDown(event);let stopped=false;event.stopPropagation=()=>{stopped=true};f.show().onClickCapture(event);
  assert.equal(stopped,false);
});
test("CH70 按轉移按鈕裡的圖示會捕獲拖動",()=>{
  let captured=false;const m=mount(phone,"DraggableNode",{});const n=m.render({isEditing:true,x:0,y:0})[0].props;
  n.onPointerDown({target:{tagName:"circle",closest:()=>({})},currentTarget:{setPointerCapture(){captured=true}},stopPropagation(){}});assert.equal(captured,false);
});
test("CH71 橫向小視窗自動視角被底部工具列擋住",()=>{
  const size={width:410,height:281},pt={x:10,y:10};const view=g.openingBoardView(size,[pt]);
  assert.ok(g.isPhotoInView(size,{x:0,y:0,zoom:.6},pt));assert.ok(g.isPhotoInView(size,view,pt));
});
test("CH72 刪除已加入群聊的角色，離開後仍算在場",()=>{
  const group:any={isGroup:true,participantIds:["a","b"],memberChanges:[{id:"a",type:"join",at:"2024-02-29T00:00:00Z"}]};
  const gone=removeCharacterFromGroupSession(group,"a");assert.deepEqual(gone.participantIds,["b"]);
  assert.equal(presenceIn(gone,[],"a","甲")("2099-01-01T00:00:00Z"),false);
});
test("CH73 刪除角色後語言設定還留著",async()=>{
  const c=make();s.saveCharacters([c]);saveCharLanguage(c.id,"日本語");await cleanupDeletedCharacter(c,false);s.saveCharacters([]);
  assert.equal(loadCharLanguage(c.id),"");
});
test("CH74 角色語言在四十字元切出半個表情",()=>{
  const c=make();saveCharLanguage(c.id,"a".repeat(39)+"🍎");assert.ok(loadCharLanguage(c.id).isWellFormed());
});
test("CH75 歷史版本使用相同時間，較新的排到舊的後面",()=>{
  const at="2024-02-29T23:59:59Z";const c=make();const store={currentVersion:3,versions:[1,2].map(version=>({createdAt:at,version,data:c}))};
  kvSet("ai_phone_character_versions_v1",JSON.stringify({[c.id]:store}));
  assert.deepEqual(v.loadCharacterVersions(c.id).map(x=>x.version),[2,1]);
});
test("CH76 本地時鐘調回後已滿三十份，最新備份悄悄消失",()=>{
  const c=make();const store={currentVersion:31,versions:Array.from({length:30},(_,i)=>({createdAt:"2099-01-01T00:00:00Z",version:i+1,data:c}))};
  kvSet("ai_phone_character_versions_v1",JSON.stringify({[c.id]:store}));assert.equal(v.backupCharacterVersion(c,"manual"),32);
  assert.ok(v.loadCharacterVersions(c.id).some(x=>x.version===31));
});
import * as del from "../../lib/character-delete";
function app(extra:any={}){
  const c=make(),y=make("乙"),messages:string[]=[];s.saveCharacters([c,y]);const w=globals();const aliases:any[]=[];
  const m=mount(phone,"PhoneCharacterApp",{
    "@/lib/character-storage":{...s,...extra.storage},"@/lib/character-version-storage":v,
    "@/lib/character-view":{orderCharacters:(x:any)=>x},"@/lib/character-world-storage":{loadCharacterWorldGroups:()=>[],CHARACTER_WORLDS_UPDATED_EVENT:"world"},
    "@/lib/character-delete":{...del,cleanupDeletedCharacter:async()=>extra.deleting?.pending??0},
    "@/lib/character-worldbook-transfer":{collectCharacterWorldBooks:()=>[]},
    "@/lib/chat-storage":{loadChatContacts:()=>[],addChatContact:(id:string)=>aliases.push(id),createOrGetSession:()=>({id:"s"})},
    "@/lib/kv-db":{kvGet:()=>""}},w);
  const show=()=>m.render({onNotice:(txt:string)=>messages.push(txt)});const child=()=>show().find(x=>x.props.characters||x.props.char)!.props;
  return {c,y,messages,aliases,show,child};
}
test("CH77 刪甲期間改乙，最後乙被蓋回舊人設",async()=>{
  const deleting=wait(),q=app({deleting});q.child().onSelect(q.c);const p=q.child().onDelete(false);s.saveCharacters([q.c,{...q.y,persona:"已修改"}]);
  deleting.finish(0);await p;assert.equal(s.loadCharacters()[0].persona,"已修改");
});
test("CH78 在角色頁編輯甲時別處刪了乙，儲存甲後乙復活",()=>{
  const q=app();q.child().onEdit(q.c);s.saveCharacters([q.c]);q.child().onSave({...q.c,persona:"新"},true);
  assert.ok(!s.loadCharacters().some(x=>x.id===q.y.id));
});
test("CH79 照片牆新增後刪掉角色，提示仍能加回聯絡人",async()=>{
  const q=app();q.child().onBoardOpen(true);q.child().onPlacementDone(q.c);q.child().onSelect(q.c);await q.child().onDelete(false);
  assert.ok(!s.loadCharacters().some(x=>x.id===q.c.id));btn(q.show(),"開始聊天")?.onClick();assert.deepEqual(q.aliases,[]);
});
test("CH80 JSON 分享還沒結束已顯示成功",async()=>{
  const w=wait();let asked=0;const store=unit("lib/character-storage.ts",{"./kv-db":{registerKvMigration(){}},
    "./hand-fonts":{isOwnHandFontId:()=>false},"./example-dialogue":{exampleDialogueField:()=>({})},
    "./download-utils":{downloadFile:()=>{asked++;return w.pending}}});
  const q=app({storage:{exportCharacterAsJson:store.exportCharacterAsJson}});q.child().onSelect(q.c);q.child().onExportJson();
  await tick();assert.equal(asked,1);w.finish();assert.ok(!q.messages.some(x=>x.includes("成功")));
});
test("對照 正常拖曳、群主轉移、離開紀錄、版本界線、搜索上限",()=>{
  const f=drag();f.show().onPointerMove(f.e(40));f.show().onPointerUp(f.e(40));assert.deepEqual(f.ended,[["a",40,0]]);
  const group:any={isGroup:true,isSpectator:true,participantIds:["a","b"],groupOwnerId:"a",groupMutes:{a:"i"}};
  group.memberChanges=noteMemberChange(group,"a","leave","2024-02-29T00:00:00Z");const z=removeCharacterFromGroupSession(group,"a");
  assert.equal(z.groupOwnerId,"b");assert.deepEqual(z.groupMutes,{});assert.equal(presenceIn(z,[],"a","甲")("2024-03-01T00:00:00Z"),false);
  const c=make();for(let i=1;i<=31;i++){v.backupCharacterVersion(c,"manual");assert.equal(v.loadCharacterVersions(c.id).length,Math.min(i,30))}
  const m=mount("components/character/character-home.tsx","CharacterSearch",{});const show=(n:number)=>m.render({characters:Array.from({length:n},(_,i)=>make("人"+i)),worldGroups:[]});
  const count=(n:number)=>show(n).filter(x=>x.props.className==="cs-row").length;
  assert.deepEqual([0,1,40,41].map(count),[0,1,40,40]);cls(show(41),"cs-row cs-row-more").onClick();assert.equal(count(41),41);
});

test("BX01 刪完清單最後一人，舊編輯器不應復活整張清單",()=>{
 const q=app();q.child().onEdit(q.c);s.saveCharacters([]);q.child().onSave({...q.c,persona:"舊頁"},true);assert.equal(s.loadCharacters().length,0);
});
test("BX02 另一頁刪光時本頁再新增，只保留新人",()=>{
 const q=app(),z=make("丙");s.saveCharacters([]);q.child().onUpdateChars([q.c,q.y,z]);assert.deepEqual(s.loadCharacters().map(x=>x.name),["丙"]);
});
test("BX03 跨時區的版本應按實際時間排序",()=>{
 const c=make();const snapshots=["2024-02-29T23:50:00Z","2024-03-01T00:10:00+08:00"].map((createdAt,i)=>({createdAt,version:i+1,data:c}));
 kvSet("ai_phone_character_versions_v1",JSON.stringify({[c.id]:{currentVersion:3,versions:snapshots}}));
 assert.deepEqual(v.loadCharacterVersions(c.id).map(x=>x.version),[1,2]);
});
test("BX04 切版本前別處刪掉了角色，不應說切換成功",()=>{
 const q=app();v.backupCharacterVersion({...q.c,persona:"過去"},"manual");q.child().onSelect(q.c);const before=v.loadCharacterVersions(q.c.id)[0];v.clearCharacterVersions(q.c.id);s.saveCharacters([q.y]);q.child().onRestoreVersion(before);
 assert.ok(!q.messages.some(x=>x.includes("已切換到")));
});
test("BX05 切版本前別處刪掉了角色，不應重建歷史",()=>{
 const q=app();v.backupCharacterVersion({...q.c,persona:"過去"},"manual");q.child().onSelect(q.c);const before=v.loadCharacterVersions(q.c.id)[0];v.clearCharacterVersions(q.c.id);s.saveCharacters([q.y]);q.child().onRestoreVersion(before);
 assert.equal(v.loadCharacterVersions(q.c.id).length,0);
});
test("BX06 同時改不同欄位",()=>{
 const q=app();q.child().onEdit(q.c);s.saveCharacters([{...q.c,name:"遠端改名"},q.y]);q.child().onSave({...q.c,persona:"本地編輯"},true);
 assert.deepEqual([s.loadCharacters()[0].name,s.loadCharacters()[0].persona],["遠端改名","本地編輯"]);
});
test("BX07 兩頁不同欄位合併，編輯前備份仍應含已存的新名字",()=>{
 const q=app();q.child().onEdit(q.c);s.saveCharacters([{...q.c,name:"遠端改名"},q.y]);q.child().onSave({...q.c,persona:"本地編輯"},true);
 assert.equal(v.loadCharacterVersions(q.c.id)[0].data.name,"遠端改名");
});
test("BX11 已刪角色切回 V2 不能重建歷史",()=>{
 const q=app();v.backupCharacterVersion(q.c,"manual");v.backupCharacterVersion({...q.c,persona:"第二版"},"manual");
 q.child().onSelect(q.c);const before=v.loadCharacterVersions(q.c.id).find(x=>x.version===2)!;
 v.clearCharacterVersions(q.c.id);s.saveCharacters([q.y]);q.child().onRestoreVersion(before);
 assert.equal(v.loadCharacterVersions(q.c.id).length,0);
});
