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
function mount(file:string, name:string, imports:Record<string,any>, env:Record<string,any>) {
  const slots:any[]=[];
  let cursor=0;
  const effects:(()=>void)[]=[];
  const noop=()=>{};
  const react={
    useMemo:(fn:any)=>fn(),useDeferredValue:(v:any)=>v,useSyncExternalStore:(_:unknown,get:any)=>get(),
    memo:(fn:any)=>fn, useCallback:(fn:any)=>fn,
    useState(initial:any) {
      const i=cursor++;
      if(!(i in slots)) slots[i]=typeof initial==="function"?initial():initial;
      return [slots[i],(next:any)=>slots[i]=typeof next==="function"?next(slots[i]):next];
    },
    useRef(initial:any) { return slots[cursor++]??={current:initial}; },
    useEffect(fn:any,deps:any[]) {
      const i=cursor++, prev=slots[i];
      if(prev && deps && deps.length===prev.deps.length && deps.every((x,k)=>Object.is(x,prev.deps[k]))) return;
      effects.push(()=>{prev?.cleanup?.();slots[i]={deps,cleanup:fn()}});
    }
  };
  const jsx=(type:any,props:any)=>({type,props});
  const modules:Record<string,any>={react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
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
// 使用本機資料、假的圖片儲存與 JSX 單層渲染。只把檔內函式名稱帶出供測試，保留原本處理邏輯。
import {localFn} from "./extract";
function setup(storage={}) {
  const map=new Map(),kv={kvGet:(k:string)=>map.get(k),kvSet:(k:string,v:string)=>map.set(k,v),registerKvMigration(){}};
  const db=unit("lib/custom-sticker-storage.ts",{"./clip-text":unit("lib/clip-text.ts",{}),"./kv-db":kv,"./theme-storage":{
    isAnimatedImageBlob:()=>true,checkAnimatedAssetSize:()=>null,deleteThemeAsset:async()=>{},saveThemeAssetFromBlob:async()=>"x",...storage
  }});
  const fx=unit("lib/chat-screen-effects.ts",{"./kv-db":kv});
  const id=db.createStickerPack("甲","內部備忘").id;
  const add=(n:string,url:string)=>db.addStickerByUrlToPack(id,n,url);
  const items=()=>db.loadStickerPacks()[0]?.stickers??[];
  return {db,fx,id,items,add};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const image=new File(["gif"],"圖.gif",{type:"image/gif"});
const one="https://example.invalid/1.gif",two="https://example.invalid/2.gif";
test("P230 兩張同名圖各送自己的 URL",async()=>{
  const {db,id,add}=setup();db.togglePackAssignment(id,"a");add("喵",one);add("喵",two);
  const v=mount("emoji-panel.tsx","StickerPanel",{"@/lib/custom-sticker-storage":db},{});
  const sent:any[]=[],props={characterId:"a",onSend:(_:string,url:string)=>sent.push(url)};
  v.render(props);await tick();v.render(props).filter(n=>n.props.title==="喵").forEach(n=>n.props.onClick());
  assert.deepEqual(sent,[one,two]);
});
test("P231 上傳中刪除圖集不能讓它復活",async()=>{
  const {db,id}=setup();const old=db.addStickerToPack(id,"新圖",image);await db.deleteStickerPack(id);await old;
  assert.deepEqual(db.loadStickerPacks(),[]);
});
test("P232 批次慢寫不能沖掉中途新建的另一圖集",async()=>{
  const {db,id}=setup();const slow=db.addStickersToPack(id,[{name:"圖",blob:image}]);db.createStickerPack("乙");await slow;
  assert.deepEqual(db.loadStickerPacks().map((p:any)=>p.name),["甲","乙"]);
});
test("P233 兩筆同時完成應保留兩張",async()=>{
  const {db,id,items}=setup();await Promise.all(["一","二"].map(n=>db.addStickerToPack(id,n,image)));
  assert.deepEqual(items().map((x:any)=>x.name).sort(),["一","二"].sort());
});
test("P234 刪除素材報錯不應留下無法再解除的角色綁定",async()=>{
  const {db,id}=setup({deleteThemeAsset:async()=>{throw Error("刪除失敗")}});
  db.togglePackAssignment(id,"c");await db.addStickerToPack(id,"圖",image);
  await db.deleteStickerPack(id).catch(()=>{});await db.deleteStickerPack(id);
  assert.deepEqual([db.loadStickerPacks().length,db.getCharacterPackIds("c")],[0,[]]);
});
test("P235 新圖集第 40 個字元不能切一半表情",()=>{
  assert.equal(setup().db.createStickerPack("甲".repeat(39)+"🙂").name.isWellFormed(),true);
});
function dialog(db:any,id:string,name="BatchAddStickerDialog") {
  const view=mount("sticker-manager.tsx",name,{"@/lib/custom-sticker-storage":db},{});
  const state={done:0};const draw=()=>view.render({packId:id,onDone:()=>state.done++});
  const urls=(value:string)=>{
    draw().find(n=>n.type==="textarea").props.onChange({target:{value}});
    draw().find(n=>n.props.children==="新增URL").props.onClick();
  };
  return {state,draw,urls,close:view.close};
}
test("P236 全部圖片儲存失敗不應照常關閉",async()=>{
  const {db,id,items}=setup({saveThemeAssetFromBlob:async()=>{throw Error("滿了")}});
  const p=dialog(db,id);p.draw().find(n=>n.props.type==="file").props.onChange({target:{files:[image]}});
  await p.draw().find(n=>n.props.children==="全部新增 (1/1)").props.onClick();p.close();
  assert.deepEqual([items().length,p.state.done],[0,0]);
});
test("P237 混貼有效與錯誤行要留下錯誤行",()=>{
  const {db,id}=setup(),p=dialog(db,id);p.urls("喵："+one+"\r\n待修正");
  assert.match(p.draw().find(n=>n.type==="textarea").props.value,/待修正/);
});
test("P238 批次網址中間的分號不能截短",()=>{
  const {db,id}=setup(),p=dialog(db,id),url=one+";v=4?q=5";p.urls("喵 "+url);
  assert.equal(p.draw().find(n=>n.type==="img").props.src,url);
});
test("P239 圖集已不存在不能當新增成功",async()=>{
  const {db,id}=setup(),p=dialog(db,id,"AddStickerDialog");await db.deleteStickerPack(id);
  for(const [i,value] of ["喵",one].entries())p.draw().filter(n=>n.props.type==="text")[i].props.onChange({target:{value}});
  await p.draw().find(n=>n.props.children==="新增").props.onClick();assert.equal(p.state.done,0);
});
test("P240 關閉骰子後角色不應再看到擲骰指令",()=>{
  const {fx}=setup(),prefs=fx.loadBuiltinScreenEffectSettings();prefs.dice.enabled=false;fx.saveBuiltinScreenEffectSettings(prefs);
  assert.deepEqual([fx.isDiceOnlyMessage("🎲"),fx.buildScreenEffectPromptHint().includes("🎲")],[false,false]);
});
test("P241 只有表情雨時不應鼓勵角色發送已關閉的全部內建效果",()=>{
  const {fx}=setup(),prefs=fx.loadBuiltinScreenEffectSettings();for(const key in prefs)prefs[key].enabled=false;
  fx.saveBuiltinScreenEffectSettings(prefs);assert.doesNotMatch(fx.buildScreenEffectPromptHint(),/🎆|💣|🎲/);
});
test("P242 第 51 條填完後畫面和重開的筆數應相符",()=>{
  const {fx}=setup();fx.saveChatScreenEffectRules(Array.from({length:50},(_,i)=>({id:String(i),keyword:"字"+i,enabled:true,emojis:"🎈"})));
  const v=mount("screen-effect-settings-modal.tsx","ScreenEffectSettingsModal",{"@/lib/chat-screen-effects":fx},{});
  const add=v.render({}).find(n=>n.props.className==="screen-fx-add-btn");
  if(add&&!add.props.disabled)add.props.onClick();
  const fields=v.render({}).filter(n=>n.props.placeholder==="如：生日快樂");
  fields[50]?.props.onChange({target:{value:"新詞"}});assert.equal(fields.length,fx.loadChatScreenEffectRules().length);
});
test("P243 表情雨保留膚色和複合圖示",()=>{
  const split=localFn("components/chat/chat-screen-effect.tsx","splitEmojis");
  assert.deepEqual(split("👍🏻❤️"),["👍🏻","❤️"]);
});
test("對照 備註不進角色清單，未綁角色不拿貼圖",()=>{
  const {db,id,add}=setup();add("喵",one);db.togglePackAssignment(id,"a");
  assert.equal(db.getCustomStickerNames("a"),"喵");assert.equal(db.loadCustomStickers("b").length,0);
});
test("對照 停用全部效果就不附提示，完整骰子才擲點",()=>{
  const {fx}=setup();assert.equal(fx.isDiceOnlyMessage("  🎲 "),true);assert.equal(fx.isDiceOnlyMessage("0🎲"),false);
  const prefs=fx.loadBuiltinScreenEffectSettings();for(const key in prefs)prefs[key].enabled=false;
  fx.saveBuiltinScreenEffectSettings(prefs);fx.saveChatScreenEffectRules([]);assert.equal(fx.buildScreenEffectPromptHint(),"");
});
test("對照 13 張同分貼圖搜尋只列 12 張，保持原順序",async()=>{
  const {db,id,add}=setup();db.togglePackAssignment(id,"a");for(let i=0;i<13;i++)add("圖"+String(i).padStart(2,"0"),one+i);
  const v=mount("sticker-search-suggest.tsx","StickerSearchSuggest",{"@/lib/custom-sticker-storage":db,"@/lib/sticker-data":{STICKER_PACKS:[]}},
    {window:{setTimeout:(f:any)=>f(),clearTimeout(){}}});
  const props={query:" 圖 ",characterIds:["a"]};v.render(props);await tick();
  const hits=v.render(props).filter(n=>n.type==="button");assert.deepEqual([hits.length,hits.at(-1).props.title],[12,"圖11"]);
});
