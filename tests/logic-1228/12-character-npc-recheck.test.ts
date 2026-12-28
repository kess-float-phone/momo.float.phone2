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
import * as worlds from "../../lib/character-world-storage";
import * as gone from "../../lib/gone";
import * as cardTools from "../../lib/contact-card";
import {findNpcNameClashes} from "../../lib/npc-generator";
import * as auto from "../../lib/moments-autopost";
const npc=(name:string)=>({name,persona:"是甲的朋友",personality:"開朗",briefPersona:"跑步",relationLabel:"朋友",reverseRelationLabel:"朋友"});
const block=(name:string)=>"[配角][名字]"+name+"[/名字][人設]是甲的朋友[/人設][性格]開朗[/性格][簡介]跑步[/簡介][關係]朋友[/關係][反向關係]朋友[/反向關係][/配角]";
function gen(o:any={}){
  const x=make("甲"),y=make("乙");s.saveCharacters([x,y]);
  const prompt:string[]=[],targets:string[]=[],mem:string[]=[];
  const lib=unit("lib/npc-generator.ts",{
    "./api-helpers":{simpleLLMCall:async(_:any,m:any)=>{prompt.push(m[0].content);return o.reply?o.reply.pending:{content:o.content??block("丙"),wasTruncated:o.cut}}},
    "./llm-cut":{noticeLlmCut(){}},
    "./settings-storage":{loadBindingConfig:()=>({}),resolveBinding:()=>({apiConfigId:"model"}),loadApiConfigs:()=>[{id:"model"}]},
    "./character-storage":s,"./character-world-storage":worlds,"./memory-storage":{loadMemoryConfig:()=>({})},
    "./memory-service":{retrieveCoreMemoriesForPrompt:async(id:string)=>{mem.push(id);return "甲的私有記憶"},retrieveMemoriesForPrompt:async()=>o.read?o.read.pending:"長期"},
    "./memory-injector":{formatCoreMemories:(v:any)=>v,formatLongTermMemories:(v:any)=>v},
    "./moments-storage":{loadMomentPosts:()=>[{authorType:"character",id:"p",authorId:x.id,content:o.post??"動態",createdAt:"2024-01-01Z",visibility:[x.id],
      likes:[{authorType:"character",authorId:y.id}]}],loadMomentComments:()=>[{authorType:"character",authorId:y.id,content:o.comment??"異世界的話"}],
      loadMomentsConfig:()=>({autoPostEnabledCharacterIds:[],autoPostDisabledCharacterIds:[]}),saveMomentsConfig(){}},
    "./moments-autopost":auto,"./gone":gone,"./contact-card":cardTools
  });
  const m=mount(phone,"NpcGeneratorSheet",{"@/lib/npc-generator":lib},globals());
  const show=()=>m.render({characters:[x,y],defaultId:x.id,onConfirm:(rows:any[],id:string)=>{
    targets.push(id);for(const z of rows)lib.materializeSupportingCharacter(z,id);
  }});
  const select=()=>of(show(),"select")[0];
  const start=()=>btn(show(),"生成").onClick();
  const confirm=()=>btn(show(),"確認建立")?.onClick();
  return {x,y,show,start,select,confirm,targets,mem,lib,prompt};
}
test("CH31 甲的生成途中改選乙，關係存到乙",async()=>{
  const reply=wait(),q=gen({reply});const p=q.start();await tick();assert.deepEqual(q.mem,[q.x.id]);assert.match(q.prompt[0],/甲的私有記憶/);
  if(!q.select().disabled)q.select().onChange(val(q.y.id));reply.finish({content:block("丙")});await p;q.confirm();
  const rel=worlds.getCharacterWorldGroup(q.y.id)?.relations??[];assert.ok(!rel.some(r=>r.toCharacterId===q.y.id));
});
test("CH32 切換角色後甲的補充要求仍交給乙",async()=>{
  const calls:any[]=[];const m=mount(phone,"NpcGeneratorSheet",{"@/lib/npc-generator":{findNpcNameClashes,generateSupportingCharacters:async(...a:any[])=>{calls.push(a);return [npc("丙")]}}});
  const x=make("甲"),y=make("乙"),show=()=>m.render({characters:[x,y],defaultId:x.id});
  of(show(),"textarea")[0].onChange(val("甲家的私事"));of(show(),"select")[0].onChange(val(y.id));await btn(show(),"生成").onClick();
  assert.ok(!calls.some(([id,s])=>id===y.id&&s.includes("甲家")));
});
test("CH33 重新生成時刪掉的一位又回來",async()=>{
  const w=wait();let calls=0;const m=mount(phone,"NpcGeneratorSheet",{"@/lib/npc-generator":{findNpcNameClashes,generateSupportingCharacters:async()=>++calls===1?[npc("甲"),npc("乙")]:w.pending}});
  const c=make("主角"),show=()=>m.render({characters:[c],defaultId:c.id});of(show(),"button").find(p=>p.children===2).onClick();
  await btn(show(),"生成").onClick();const p=btn(show(),"重新生成").onClick();if(btn(show(),"移除").disabled){w.finish([npc("甲"),npc("乙")]);await p;return;}btn(show(),"移除").onClick();
  w.finish([npc("甲"),npc("乙")]);await p;assert.ok(!of(show(),"input").some(t=>t.value==="甲"));
});
test("CH34 記憶讀取中主角被刪，仍送出他的設定和記憶",async()=>{
  const read=wait(),q=gen({read});const p=q.start();assert.equal(q.mem.length,1);s.saveCharacters([q.y]);read.finish("長期");await p;
  assert.equal(q.prompt.length,0);
});
test("CH35 等模型時主角被刪，確定仍能建孤立配角",async()=>{
  const reply=wait(),q=gen({reply});const p=q.start();await tick();s.saveCharacters([q.y]);reply.finish({content:block("丙")});await p;q.confirm();
  assert.deepEqual(s.loadCharacters().map(x=>x.name),["乙"]);
});
test("CH36 已移出世界的留言和讚進入配角提示",async()=>{
  const q=gen(),g=worlds.createCharacterWorldGroup("外地");worlds.moveCharacterToWorld(q.y.id,g.id);
  const post:any={authorType:"character",authorId:q.x.id,visibility:[q.x.id]};
  assert.equal(worlds.isMomentCommentVisibleToCharacter(post,{authorType:"character",authorId:q.y.id} as any,q.x.id),false);
  await q.start();assert.match(q.prompt[0],/動態/);assert.doesNotMatch(q.prompt[0],/異世界的話|點贊：乙/);
});
test("CH37 跨世界作者只要回覆同世界角色就能被看見",()=>{
  const q=gen(),g=worlds.createCharacterWorldGroup("外地");worlds.moveCharacterToWorld(q.y.id,g.id);
  const post:any={authorType:"character",authorId:q.x.id,visibility:[q.x.id]};
  const comment:any={authorType:"character",authorId:q.y.id};
  assert.equal(worlds.isMomentCommentVisibleToCharacter(post,comment,q.x.id),false);
  assert.equal(worlds.isMomentCommentVisibleToCharacter(post,{...comment,replyToAuthorType:"character",replyToAuthorId:q.x.id},q.x.id),false);
});
test("CH38 模型亂序後截斷，只有半句人設也可建檔",async()=>{
  const q=gen({content:"[配角][名字]丙[/名字][性格]開朗[/性格][人設]是",cut:true});
  await q.start();q.confirm();assert.ok(!s.loadCharacters().some(x=>x.persona==="是"));
});
test("CH39 同一批可建立同名配角",async()=>{
  const q=gen({content:block("丙")+block("丙")});of(q.show(),"button").find(x=>x.children===2).onClick();await q.start();
  assert.ok(q.show().some(x=>String(x.props.children).includes("同名的"))||btn(q.show(),"確認建立 2 位")?.disabled);
});
test("CH40 生成與現有主角同名仍可建",async()=>{
  const q=gen({content:block("甲")});await q.start();if(q.show().some(x=>String(x.props.children).includes("同名的")))return;q.confirm();assert.equal(s.loadCharacters().filter(c=>c.name==="甲").length,1);
});
test("CH41 手改配角帶首尾空格，建檔未清",async()=>{
  const q=gen();await q.start();of(q.show(),"input")[0].onChange(val(" 丙 "));q.confirm();assert.equal(s.loadCharacters().at(-1)!.name,"丙");
});
test("CH42 連加兩次一樣的關係線，提示詞寫了兩遍",()=>{
  const q=gen(),id=worlds.getCharacterWorldGroupId(q.x.id)!;for(const label of ["同事"," 同事 "])worlds.addCharacterWorldRelation(id,q.x.id,q.y.id,label);
  assert.equal(worlds.formatCharacterRelationsForPrompt(q.x.id).split("甲是乙的同事").length-1,1);
});
test("CH43 角色暫時沒讀到，世界成員和關係被覆寫清空",()=>{
  let loaded=true;const x=make(),y=make("乙");let raw=JSON.stringify([{id:"island",name:"島",memberIds:[x.id,y.id],relations:[{id:"r",fromCharacterId:x.id,toCharacterId:y.id,label:"同事"}]}]);
  const lib=unit("lib/character-world-storage.ts",{"./kv-db":{registerKvMigration(){},kvGet:()=>raw,kvSet:(_:any,v:any)=>raw=v},"./character-storage":{loadCharacters:()=>loaded?[x,y]:[]}});
  assert.equal(lib.getCharacterWorldGroup(x.id).relations.length,1);loaded=false;lib.loadCharacterWorldGroups();loaded=true;
  assert.equal(lib.getCharacterWorldGroup(x.id).id,"island");
});
test("CH44 把兩位角色一起移回預設世界，原來兩人的關係消失",()=>{
  const q=gen(),g=worlds.createCharacterWorldGroup("校園");for(const c of [q.x,q.y])worlds.moveCharacterToWorld(c.id,g.id);
  worlds.addCharacterWorldRelation(g.id,q.x.id,q.y.id,"同學");worlds.deleteCharacterWorldGroup(g.id);
  assert.match(worlds.formatCharacterRelationsForPrompt(q.x.id),/同學/);
});
test("對照 0、負數、小數、正好 5、超量、缺主角、截斷及要求保留",async()=>{
  const q=gen({content:Array.from("一二三四五六").map(block).join("")});
  for(const [n,want] of [[0,1],[-1,1],[1.6,2],[5,5],[6,5]])assert.equal((await q.lib.generateSupportingCharacters(q.x.id,"",n)).length,want);
  await assert.rejects(q.lib.generateSupportingCharacters("missing","",2),/不存在/);
  const z=gen({content:"[配角][名字]丙[/名字][人設]半",cut:true});await z.start();assert.equal(of(z.show(),"select").length,1);
});
test("對照 正常加入、雙向關係、無關者看不到一跳簡介、空白和自連不建",async()=>{
  const q=gen();await q.start();q.confirm();const group=worlds.getCharacterWorldGroup(q.x.id)!;
  worlds.addCharacterWorldRelation(group.id,q.x.id,q.x.id,"自己");worlds.addCharacterWorldRelation(group.id,q.x.id,q.y.id," ");
  assert.equal(worlds.getCharacterWorldGroup(q.x.id)!.relations.length,2);
  assert.match(worlds.formatCharacterRelationsForPrompt(q.x.id),/跑步/);assert.doesNotMatch(worlds.formatCharacterRelationsForPrompt(q.y.id),/跑步/);
});

test("BX08 朋友圈第 120 個位置的表情",async()=>{
 const q=gen({post:"風".repeat(119)+"🌞"});await q.start();assert.ok(q.prompt[0].isWellFormed());
});
test("BX09 朋友圈留言第 60 個位置的表情",async()=>{
 const q=gen({comment:"雲".repeat(59)+"🌞"});await q.start();if(!q.prompt[0].includes("雲"))throw Error("未送留言");assert.ok(q.prompt[0].isWellFormed());
});
test("BX10 等主角記憶時同編號已換人",async()=>{
 const read=wait(),q=gen({read});const p=q.start();s.saveCharacters([{...q.x,name:"丙",persona:"已換人"},q.y]);read.finish("原本的長期");await p;
 assert.ok(!q.prompt.some(x=>x.includes("甲的私有記憶")));
});
