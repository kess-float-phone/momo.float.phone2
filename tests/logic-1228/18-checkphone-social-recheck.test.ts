import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import {clipText} from "../../lib/clip-text";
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
  const useReducer=(reduce:any,init:any)=>{const i=cursor++;if(!(i in slots))slots[i]=init;return [slots[i],(a:any)=>slots[i]=reduce(slots[i],a)]};
  const react={useReducer,createContext:(val:any)=>({Provider:"Provider",val}),useContext:(ctx:any)=>ctx?.val??{},startTransition:(fn:Function)=>fn(),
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
  if(file.startsWith("components/checkphone/") && modules["@/lib/checkphone-storage"]){ modules["./use-scroll-return"]=unit("components/checkphone/use-scroll-return.ts",{react});modules["@/lib/checkphone-refresh-tracker"]=unit("lib/checkphone-refresh-tracker.ts",{react,"./checkphone-storage":modules["@/lib/checkphone-storage"],"./generation-runs":{beginGenerationRun:()=>noop}});}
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
import {localFn} from "./extract";
import * as time from "../../lib/chat-time";
import * as config from "../../lib/checkphone-config";
import * as shopPrices from "../../lib/shopping-price-display";
import * as money from "../../lib/checkphone-money";
import * as compat from "../../lib/checkphone-text-compat";
import * as bilingual from "../../lib/bilingual-text";
const path=(name:string)=>"components/checkphone/checkphone-"+name.toLowerCase()+"-page.tsx";
const empty=(name:string)=>({id:"甲:"+name.toLowerCase(),characterId:"甲",appId:name.toLowerCase(),updatedAt:"2024-02-29T12:00:00Z"});
const now=(at:string)=>class extends Date{constructor(...args:any[]){super(...(args.length?args:[Date.parse(at)]) as [number])}static now(){return Date.parse(at)}};
function page(name:string,initial:any=null,next:any=initial,delay=false,env:any={}){
 let cache:any=initial?{...empty(name),payload:initial}:null,first=true;
 const old=cache,w=wait(),storage={
  loadPhoneSnapshot:async()=>{if(first&&delay){first=false;return w.pending}return cache},
  savePhoneSnapshot:async(s:any)=>{cache=s},clearPhoneSnapshot:async()=>{cache=null},
 };
 const engine={["generateCheckPhone"+name]:async()=>({payload:await next,summary:"生成成功"})};
 const host=mount(path(name),"CheckPhone"+name+"Page",{
  "@/lib/checkphone-storage":storage,"@/lib/checkphone-engine":engine,"@/lib/checkphone-config":config,"@/lib/shopping-price-display":shopPrices,"@/lib/checkphone-money":money,"@/lib/currency":{resolveCharacterCurrency:()=>({symbol:"$"})},
  "@/lib/chat-time":time,"@/lib/checkphone-text-compat":compat,"@/lib/bilingual-text":bilingual,"@/components/checkphone/checkphone-bilingual-text":{CheckPhoneBilingualText:"BT",normalizeCheckPhoneText:(v:string)=>v},
  "lucide-react":new Proxy({},{get:(_,key)=>String(key)}),
 },{requestAnimationFrame:(fn:Function)=>{fn();return 1},cancelAnimationFrame:()=>{},...env});
 const view=()=>host.render({character:{id:"甲",name:"甲"},onBack:()=>{}}),open=async()=>{view();await tick();return view()};
 const refresh=async()=>{const b=aria(view(),"重新整理");if(b.disabled)return;const t=b.onClick();view();await t;view();await tick()};
 return {view,refresh,open,release:async()=>{w.finish(old);await tick()},cache:()=>cache,close:host.close};
}
async function race(name:string,payload:any){
 const ui=page(name,null,payload,true);ui.view();await ui.refresh();if(!ui.cache()){ui.close();return}
 assert.ok(!ui.view().some(x=>x.props.className?.includes?.("cp-empty-copy")),"重整後已經顯示內容");
 await ui.release();const lost=ui.view().some(x=>x.props.className?.includes?.("cp-empty-copy"));ui.close();assert.equal(lost,false);
}
const ig={profile:{name:"🍍用戶",username:"a",bio:"",followingCount:0,followerCount:1},posts:[{id:"p",createdAt:"2024-02-29T00:00Z",commentCount:23,comments:[1,2,3,4].map(i=>({id:"q"+i,authorName:"乙",text:"回覆"+i})),likeCount:1,shareCount:2,caption:"話"}]};
const msgs={threads:[{id:"sms",kind:"私人事務",sender:"阿冬",preview:"零",timeLabel:"",messages:[{text:"零"}]}]};
const music={profile:{monthlyMinutesLabel:"３００",topArtistLabel:"最近偏愛"},recentTracks:[{id:"a",title:"測試",artist:"作者",albumTitle:"",note:"",tone:"ivory"}],likedTracks:[],playlists:[]};
test("CF191 IG 舊空讀取",()=>race("Instagram",ig));
test("CF192 簡訊舊空讀取",()=>race("Messages",msgs));
test("CF193 音樂舊空讀取",()=>race("Music",music));
test("CF194 IG 留言總數與查看全部不符",async()=>{
 const ui=page("Instagram",ig);cls(await ui.open(),"cp-instagram-tile").onClick();const v=ui.view();
 const all=v.find(x=>x.type==="button"&&x.props.children?.[0]==="查看全部 ");
 if(all)assert.equal(all.props.children[1],Number(aria(v,"留言").children[1].props.children));
});
test("CF195 IG 圖頭破字",async()=>assert.equal(cls(await page("Instagram",ig).open(),"cp-instagram-profile-avatar").children,"🍍"));
for(const [id,kind,label] of [["CF196 私人","私人事務","聯絡人"],["CF197 驗證","驗證碼","驗證碼"]])test(id+" 簡訊類別",async()=>{
 const ui=page("Messages",{threads:[{...msgs.threads[0],kind}]});assert.equal(cls(await ui.open(),"cp-message-thread-kind").children,label);
});
test("CF198 簡訊清空頁面重整後仍被舊搜尋過濾",async()=>{
 const ui=page("Messages",msgs,{threads:[{...msgs.threads[0],sender:"乙"}]});
 cls(await ui.open(),"cp-app-searchbar-input").onChange({target:{value:"阿冬"}});aria(ui.view(),"清除這頁內容").onClick();
 await ui.view().find(x=>x.props.onConfirm).props.onConfirm();await ui.refresh();assert.equal(ui.cache().payload.threads[0].sender,"乙");assert.ok(cls(ui.view(),"cp-message-thread-card"));
});
test("對照 簡訊長文換行及表情",async()=>{
 const q="大".repeat(5000)+"\n🍍";const ui=page("Messages",{threads:[{...msgs.threads[0],messages:[{text:q}]}]});
 cls(await ui.open(),"cp-app-searchbar-input").onChange({target:{value:"  "+q+" "}});assert.ok(cls(ui.view(),"cp-message-thread-card"));
});
const minutes=localFn(path("Music"),"getMusicMonthlyMinutes");
test("CF199 負分鐘變成正數",()=>assert.notEqual(minutes("-20").value,"20"));
test("CF200 全形分鐘沒有單位",()=>assert.equal(minutes("３００").suffix,"分鐘"));
test("CF201 無內心仍提示點擊",async()=>{
 const ui=page("Music",music);const b=cls(await ui.open(),"cp-music-now-card");b.onClick?.();
 assert.ok(b.disabled||!b["aria-label"]?.includes("顯示")||cls(ui.view(),"cp-music-inner-layer"));
});
test("CF202 現正播放與清單不是同一首",async()=>{
 const v=await page("Music",music).open();assert.ok(aria(v,"顯示《測試》的內心"));assert.equal(v.find(x=>x.props.track?.id==="a"&&"active" in x.props).props.active,true);
});
test("對照 連按九下，內心同時最多八筆",async()=>{
 const ui=page("Music",{...music,recentTracks:[{...music.recentTracks[0],note:"好"}]});const b=cls(await ui.open(),"cp-music-now-card");for(let i=0;i<9;i++)b.onClick();
 const all=()=>cls(ui.view(),"cp-music-inner-layer").children;assert.equal(all().length,8);all()[0].props.onClick();assert.equal(all().length,7);
});
const notes={notes:Array.from({length:5},(_,i)=>({id:"n"+i,title:"備忘"+i,body:"存檔",updatedLabel:"2024-03-01T00:30:00+08:00",pinned:i===4,tagLabel:i===4?"心情":"任務"}))};
const phone={recents:[{id:"1",direction:"incoming",name:"小白",summary:"回電",innerThought:"嗯",createdAt:"2024-03-01T00:30:00+08:00"}],contacts:["公司","學校"].map((tagLabel,i)=>({id:"c"+i,name:"小白",tagLabel,note:"問候",accentLabel:"09123"+i})),voicemails:[]};
const photos={featuredPhotoId:"p1",albums:[{id:"a",title:"出遊",updatedLabel:"2024-02-28T08:30:00+08:00"}],photos:Array.from({length:16},(_,i)=>({id:"p"+i,albumId:i<8?"a":"b",title:"照片"+i,shotAtLabel:i===15?"2024-03-01T00:00:00+08:00":"2024-02-28T23:59:59+08:00"}))};
const reading={profile:{status:"閱讀中",updatedLabel:"2024-03-01T00:30:00+08:00"},currentBooks:[{id:"b1",title:"第一本",tags:[]}],libraryBooks:[],notes:[],highlights:[1,2,3].map(i=>({id:"h"+i,bookId:"b1",quote:"段"+i,note:"閱讀"}))};
const nav=(nodes:any[],s:string)=>nodes.find(x=>x.type==="button"&&Array.isArray(x.props.children)&&x.props.children.some((y:any)=>y?.props?.children===s))?.props;
const texts=(nodes:any[])=>nodes.filter(x=>x.type==="BT").map(x=>x.props.text);
test("CF203 備忘錄舊讀取",()=>race("Notes",notes));
test("CF204 電話舊讀取",()=>race("Phone",phone));
test("CF205 相簿舊讀取",()=>race("Photos",photos));
test("CF206 閱讀舊讀取",()=>race("Reading",reading));
test("CF207 置頂在最下方",async()=>assert.equal(texts(await page("Notes",notes).open())[0],"備忘4"));
test("CF208 置頂就看不見標籤",async()=>{
 const v=await page("Notes",notes).open();assert.ok(v.some(x=>x.props.children?.includes?.("心情")));
});
test("CF209 同名聯絡人共用時間",async()=>{
 const ui=page("Phone",phone);nav(await ui.open(),"聯絡人").onClick();assert.ok(ui.view().filter(x=>x.type==="time"&&x.props.children).length<=1);
});
test("CF210 顯示的號碼搜尋不到",async()=>{
 const ui=page("Phone",phone);nav(await ui.open(),"聯絡人").onClick();const v=ui.view();
 assert.ok(v.some(x=>x.type==="em"&&x.props.children==="091231"));
 cls(v,"cp-app-searchbar-input").onChange({target:{value:" 091231 "}});assert.ok(cls(ui.view(),"cp-phone-contact-meta"));
});
test("CF211 表情聯絡人",()=>assert.equal(localFn(path("Phone"),"getContactInitial")(" 🌤甲"),"🌤"));
test("CF212 語音預覽 57 位切一半",()=>{
 const getPhoneListPlainText=localFn(path("Phone"),"getPhoneListPlainText",bilingual);
 assert.ok(localFn(path("Phone"),"buildVoicemailPreview",{getPhoneListPlainText,clipText})("甲".repeat(56)+"🍍今天天氣").isWellFormed());
});
test("CF213 相簿主圖為第二張時同頁重複",async()=>{
 const t=texts(await page("Photos",photos).open());assert.equal(new Set(t).size,t.length);
});
test("CF214 最近照片漏最新的一張",async()=>{
 const ui=page("Photos",photos);btn(await ui.open(),"最近").onClick();assert.ok(texts(ui.view()).includes("照片15"));
});
test("CF215 精選進詳情不顯示歸屬",async()=>{
 const ui=page("Photos",photos);aria(await ui.open(),"打開精選照片").onClick();assert.equal(cls(ui.view(),"cp-photo-detail-chips").children[1].props.children,"出遊");
});
test("CF216 書籍詳情漏第三條書摘",async()=>{
 const ui=page("Reading",reading);(await ui.open()).find(x=>x.props.onOpen).props.onOpen();assert.ok(texts(ui.view()).includes("段3"));
});
test("對照 閱讀詳情關閉再切書摘，書摘清單仍有三筆",async()=>{
 const ui=page("Reading",reading);(await ui.open()).find(x=>x.props.onOpen).props.onOpen();aria(ui.view(),"關閉書籍詳情").onClick();nav(ui.view(),"書摘").onClick();assert.ok(texts(ui.view()).includes("段3"));
});
const reddit={profile:{name:"🍍小白",handle:"@小白",postKarma:4,commentKarma:3,cakeDay:"2024-02-29T00:00:00Z"},posts:[{id:"p",communityName:"r/Test"}],comments:[{id:"c",communityName:"r/test"}]};
test("CF217 Reddit 舊讀取",()=>race("Reddit",reddit));
test("CF218 Reddit 個人和關於的貢獻數相同",async()=>{
 const ui=page("Reddit",reddit);const v=await ui.open();btn(v,"關於").onClick();
 const total=cls(ui.view(),"cp-reddit-about-grid").children[2].props.children[0].props.children;
 assert.equal(v.find(x=>x.props.label==="貢獻").props.value,total);
});
test("CF219 社群重複計數",async()=>assert.equal((await page("Reddit",reddit).open()).find(x=>x.props.label==="活躍社群").props.value,"1"));
test("CF220 閏年到第二個週年尚差十天",()=>{
 const age=localFn(path("Reddit"),"getAccountAgeLabel",{...time,Date:now("2026-02-19T00:00Z")});
 assert.notEqual(age("2024-02-29T00:00Z"),"2 年");
});
test("CF221 未來一個月的貼文",()=>assert.notEqual(localFn(path("Reddit"),"formatRedditTime",{...time,Date:now("2025-01-01T12:00Z")})("2025-02-01T12:00Z"),"剛剛"));
test("CF222 Reddit 頭像破字",async()=>assert.equal(cls(await page("Reddit",reddit).open(),"cp-reddit-avatar").children,"🍍"));
const item={id:"i",quantityLabel:"x3",title:"雨傘",priceLabel:"NT$10",detail:"好用"};
const shop={recommendations:[],cartItems:[item],savedItems:[],orders:[{id:"o",summary:"雨傘",statusLabel:"已收貨",totalLabel:"NT$30",items:[item]}]};
async function cart(items:any[]){
 const ui=page("Shopping",{...shop,cartItems:items});nav(await ui.open(),"購物車").onClick();const v=ui.view();
 const qty=v.find(x=>x.props.children?.[0]?.props?.children==="-"&&x.props.children[2]?.props?.children==="+").props.children[1].props.children;
 const amount=v.find(x=>x.props.children?.[0]?.props?.children==="訂單金額").props.children[1].props.children;
 return {v,qty:Number(qty),amount};
}
test("CF223 購物舊讀取",()=>race("Shopping",shop));
for(const [id,quantityLabel] of [["對照 半形","x3"],["CF224 全形","×３"],["CF225 零","x0"],["CF226 小數","1.5"],["CF227 負數","-2"],["CF228 千分位","1,200"]])test(id+" 數量與金額必須一致",async()=>{
 const {qty,amount}=await cart([{...item,quantityLabel}]);assert.equal(money.parseMoneyLabel(amount),qty*10);
});
test("CF229 購物合計混用幣別",async()=>assert.equal((await cart([item,{...item,id:"j",priceLabel:"US$10"}])).amount,"$30"));
test("CF230 負單價變正價",async()=>assert.notEqual((await cart([{...item,priceLabel:"-NT$10"}])).amount,"$30"));
const showOrders=async()=>{const ui=page("Shopping",shop);nav(await ui.open(),"訂單").onClick();return ui};
test("CF231 訂單列表三件商品",async()=>{
 const v=(await showOrders()).view();assert.equal(v.find(x=>x.type==="span"&&x.props.children?.[1]===" 件").props.children[0],3);
});
test("CF232 訂單詳情三件商品",async()=>{
 const ui=await showOrders();ui.view().find(x=>x.type==="button"&&x.props.style?.padding==="16px 20px").props.onClick();
 const v=ui.view();assert.equal(v.find(x=>x.props.children?.[0]?.props?.children==="商品數").props.children[1].props.children,3);
});
test("CF233 清除按鈕生成中仍能開啟無效的確認視窗",async()=>{
 const w=wait(),ui=page("Shopping",shop,w.pending);const pending=aria(await ui.open(),"重新整理").onClick();await tick();const b=aria(ui.view(),"清除這頁內容");if(b.disabled)return;b.onClick();
 const dialog=ui.view().find(x=>x.props.onConfirm);if(!dialog)return;await dialog.props.onConfirm();const stuck=ui.view().some(x=>x.props.onConfirm);w.finish(shop);await pending;assert.equal(stuck,false);
});
const game={title:"一號",genre:"解謎",totalHours:10,recentHours:3,progressPercent:0,lastPlayedAt:"2024-02-29T02:00:00Z"};
const steam={profile:{name:"🍍甲"},recentlyPlayed:[{...game,id:"recent1"}],library:[{...game,id:"library1"}],wishlist:[]};
const takeout={orders:[{id:"A",shopName:"早餐",category:"美食",status:"已取消",items:[{name:"蛋",icon:"🥚"}],amount:10,createdAt:"2024-02-29T20:00:00+08:00"}]};
const tg={threads:[{id:"t",title:"小白",kind:"direct",avatarLabel:"小🍍",lastStatus:"sent",messages:["首則","最後"].map((text,i)=>({id:"m"+i,direction:"outgoing",text,createdAt:"2024-02-29T20:00:00+08:00"}))}]};
test("CF234 Steam 舊讀取",()=>race("Steam",steam));
test("CF235 外送舊讀取",()=>race("Takeout",takeout));
test("CF236 Telegram 舊讀取",()=>race("Telegram",tg));
test("CF237 紐約跨春季夏令時間後一天",()=>{
 const old=process.env.TZ;try{process.env.TZ="America/New_York";
 const ago=localFn(path("Steam"),"formatSteamDaysAgo",{...time,Date:now("2024-03-11T12:00:00-04:00")});
 assert.equal(ago("2024-03-10T12:00:00-04:00"),"1天前")}finally{process.env.TZ=old}
});
for(const [id,name,fn] of [["CF238 遊玩","Steam","formatSteamRelativeTime"],["CF239 外送","Takeout","formatTakeoutTime"]])test(id+" 隔年誤作今日",()=>{
 assert.doesNotMatch(localFn(path(name),fn,{...time,Date:now("2024-12-31T23:30:00+08:00")})("2025-01-01T01:00:00+08:00"),/今天/);
});
test("CF240 遊戲庫頭像破字",async()=>assert.equal(cls(await page("Steam",steam).open(),"cp-steam-profile-avatar").children,"🍍"));
test("CF241 最近在玩與遊戲庫相同遊戲重複統計",async()=>{
 const stats=aria(await page("Steam",steam).open(),"遊戲庫統計");assert.deepEqual(stats.children.slice(0,2).map((x:any)=>x.props.children[0].props.children),[1,"10h"]);
});
test("對照 外送分類無資料，返回全部和詳情",async()=>{
 const ui=page("Takeout",takeout);btn(await ui.open(),"飲品").onClick();assert.ok(cls(ui.view(),"cp-takeout-status"));btn(ui.view(),"全部").onClick();
 cls(ui.view(),"cp-takeout-order-card").onClick();assert.ok(cls(ui.view(),"cp-takeout-detail"));aria(ui.view(),"返回").onClick();assert.ok(!cls(ui.view(),"cp-takeout-detail"));
});
test("CF242 已取消仍標實付款沒有退款資訊",async()=>{
 const ui=page("Takeout",takeout);cls(await ui.open(),"cp-takeout-order-card").onClick();assert.ok(!cls(ui.view(),"cp-takeout-detail-total")?.children[0]?.includes("實付款"));
});
test("CF243 Telegram 預覽與詳情最後一筆分歧",async()=>{
 const ui=page("Telegram",tg);const v=await ui.open();const preview=cls(v,"cp-telegram-thread-preview").children[0].props.children;
 cls(v,"cp-telegram-thread-card").onClick();assert.equal(preview,texts(ui.view()).at(-1));
});
test("CF244 Telegram 已送出被標成已讀",async()=>{
 const ui=page("Telegram",tg);const v=await ui.open();assert.ok(v.some(x=>x.props.status==="sent"));cls(v,"cp-telegram-thread-card").onClick();
 assert.ok(!ui.view().filter(x=>x.props.className==="cp-telegram-message-time").at(-1).props.children.some((x:any)=>x?.type==="CheckCheck"));
});
test("CF245 Telegram 頭像破字",async()=>assert.ok(cls(await page("Telegram",tg).open(),"cp-telegram-thread-avatar cp-telegram-thread-avatar--direct").children[0].isWellFormed()));
test("CF246 Telegram 預覽破字",async()=>{
 const v=await page("Telegram",{threads:[{...tg.threads[0],messages:[{...tg.threads[0].messages[0],text:"中".repeat(66)+"🍍歲末年終"}]}]}).open();
 assert.ok(cls(v,"cp-telegram-thread-preview").children[0].props.children.isWellFormed());
});
