import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
// 執行檔內真正的元件與事件處理函式。只做單層 JSX 展開，手動驅動換 props、effects 和下一次 render。
// 沒有 DOM、手勢、Strict Mode 或實機時序。讀取儲存庫裡受信任的本機原始碼。
function mount(file:string, name:string, imports:Record<string,any>) {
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
  const modules:Record<string,any>={"@/lib/character-view":{orderCharacters:(a:any)=>a,orderByCharacter:(a:any)=>a},react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"fragment"},...imports};
  const fallback=new Proxy({},{get:()=>noop});
  const source=readFileSync("components/chat/"+file,"utf8");
  const js=ts.transpileModule(source,{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:Record<string,any>={};
  Function("exports","require",js)(out,(id:string)=>modules[id]??fallback);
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

import {newChar} from "../memory/helpers/memory-kit";
import {localFn} from "./extract";
import * as chat from "../../lib/chat-storage";
import * as chars from "../../lib/character-storage";
import * as settings from "../../lib/settings-storage";
import * as requests from "../../lib/friend-request-storage";
import * as friend from "../../lib/friend-request-engine";
import {addFriend} from "../../lib/add-friend";
import {parseLetterInReply} from "../../lib/letter-tag";
import {withHiddenBlocksFolded} from "../../lib/hidden-blocks";
import {resolveContactCard,buildChatContextExcerpt} from "../../lib/contact-card";
import {moveCharacterToWorld,createCharacterWorldGroup,getCharacterWorldGroupId} from "../../lib/character-world-storage";
import {searchFriendCandidates} from "../../lib/friend-search";
import {kvSet} from "../../lib/kv-db";
const secret="私人片段";
test("P160 生成名片不應帶進未讀收回的原文",()=>{
 const {sid}=newChar();const m=chat.pushChatMessage({sessionId:sid,role:"user",content:secret});
 chat.retractChatMessage(m.id);assert.ok(chat.loadChatMessages(sid)[0].retractedUnseen);
 const c=chat.pushChatMessage({sessionId:sid,role:"assistant",content:"這是我的同事"});
 assert.equal(buildChatContextExcerpt(sid,c.id,"阿澈").includes(secret),false);
});
test("P161 名片已刪除不能改用最新私聊取代推薦語境",()=>{
 const {sid}=newChar();const c=chat.pushChatMessage({sessionId:sid,role:"assistant",content:"推薦"});
 chat.deleteChatMessage(c.id);chat.pushChatMessage({sessionId:sid,role:"user",content:secret});
 assert.equal(buildChatContextExcerpt(sid,c.id,"阿澈"),"");
});
test("P162 名片摘錄應收掉舊訊息的內心",()=>{
 const {sid}=newChar();const c=chat.pushChatMessage({sessionId:sid,role:"assistant",content:"[內心]"+secret+"[/內心]推薦"});
 assert.equal(withHiddenBlocksFolded(c).content,"推薦");
 assert.equal(buildChatContextExcerpt(sid,c.id,"阿澈").includes(secret),false);
});
test("對照 一般申請會收下，只寫放棄或只有空白就略過",()=>{
 assert.equal(friend.parseAddFriendResponse("[新增好友] 你好 👋 [/新增好友]").message,"你好 👋");
 for(const t of ["放棄","[新增好友]  \n [/新增好友]"])assert.equal(friend.parseAddFriendResponse(t).action,"abandon");
});
test("P163 只在內心考慮加好友，實際選擇放棄",()=>{
 assert.equal(friend.parseAddFriendResponse("[內心]想傳[新增好友]再談談[/新增好友][/內心]放棄").action,"abandon");
});
test("P164 只有未寄達的信裡寫了申請",()=>{
 assert.equal(friend.parseAddFriendResponse("[寄信]標題：重逢\n幾天後寄到：5\n[新增好友]相見[/新增好友][/寄信]放棄").action,"abandon");
});
test("P165 兩次確認同一份好友申請只寫一筆通過",async()=>{
 const {id,sid}=newChar();chat.removeChatContact(id);const q=requests.addFriendRequest(id,"你好",1);
 await Promise.all([1,2].map(()=>friend.handleAcceptFriendRequest(id,q.message)));
 assert.equal(chat.loadChatMessages(sid).filter(m=>m.content.includes("通過了")).length,1);
});
test("P166 接受前角色被刪，不應留下幽靈好友",async()=>{
 const {id}=newChar();chat.removeChatContact(id);requests.addFriendRequest(id,"你好",1);
 chars.saveCharacters([]);await friend.handleAcceptFriendRequest(id,"你好").catch(()=>{});
 assert.equal(chat.loadChatContacts().some(c=>c.characterId===id),false);
});
test("P167 連按兩次加好友只送一份招呼",()=>{
 const {id,sid}=newChar();chat.removeChatContact(id);
 for(let i=0;i<2;i++)addFriend(id,{greeting:"嗨"});
 assert.equal(chat.loadChatMessages(sid).filter(m=>m.role==="user").length,1);
});
test("P168 等申請生成時已重新加回，不應再寫要求加好友",async()=>{
 const {id,sid}=newChar();chat.removeChatContact(id);
 const run=localFn("lib/friend-request-engine.ts","generateAndStoreFriendRequest",{...chat,...chars,...settings,...requests,...friend,MAX_ROUNDS:3,
  generateChatCompletion:async()=>{addFriend(id);return "[新增好友]重新開始[/新增好友]"},flattenCompletionResult:(s:string)=>s});
 await run(chat.loadChatSessions().find(s=>s.id===sid),id,1);
 assert.equal(chat.loadChatMessages(sid).some(m=>m.content.includes("重新開始")),false);
});
test("P169 無效的目標世界不能讓角色離開原本的世界",()=>{
 const {id}=newChar();const g=createCharacterWorldGroup("原本");moveCharacterToWorld(id,g.id);
 assert.equal(getCharacterWorldGroupId(id),g.id);moveCharacterToWorld(id,"deleted");assert.equal(getCharacterWorldGroupId(id),g.id);
});
test("P170 同一世界同名名片不應隨角色排列改指不同人",()=>{
 const {id}=newChar();const c=chars.loadCharacters()[0],a={...c,name:"小白",id:"a"},b={...a,id:"b"};
 chars.saveCharacters([c,a,b]);const first=resolveContactCard(id,"小白").character?.id;
 chars.saveCharacters([c,b,a]);assert.equal(resolveContactCard(id,"小白").character?.id,first);
});
test("對照 內部編號只完全相符，名稱前後空白及大小寫不影響搜尋",()=>{
 newChar({name:"Amy"});const c=chars.loadCharacters()[0];
 assert.equal(searchFriendCandidates([c],new Set(),"  AMY ").addable.length,1);
 assert.equal(searchFriendCandidates([c],new Set(),c.id.slice(0,1)).addable.length,0);
 assert.equal(searchFriendCandidates([c],new Set([c.id]),c.id).friends.length,1);
});
function contacts(){
 const {id}=newChar();const a=chars.loadCharacters()[0];const b={...a,id:"bb",name:"另一人"};
 chars.saveCharacters([a,b]);
 settings.saveUserIdentities([{id:"me",name:"公開名"},{id:"alias",name:"私聊身份"}] as never);
 settings.saveBindingConfig({globalDefaults:{userIdentityId:"me"},characterBindings:[{characterId:id,defaults:{userIdentityId:"alias"},appOverrides:{}}]});
 const view=mount("chat-contacts-list.tsx","ChatContactsList",{
  "@/lib/chat-storage":chat,"@/lib/character-storage":chars,"@/lib/kv-db":{kvSet},"@/lib/settings-storage":settings,
  "@/lib/friend-request-storage":requests,"@/lib/friend-request-engine":friend,"@/lib/moments-storage":{loadMomentPosts:()=>[]},
  "@/lib/mascot-settings":{getMascotSettingsSnapshot:()=>({chatEnabled:true}),resolveMascotImageRef:async()=>""},
  "./add-friend-candidates":{AddFriendCandidates:"choices"}});
 const show=()=>view.render({onSelectSession:()=>{}});
 const page=(s:string)=>show().find(n=>n.props.title===s).props;
 const click=(s:string)=>show().find(n=>n.type==="button"&&n.props.children===s).props.onClick();
 const pick=(c:any)=>{show().find(n=>n.type==="choices").props.onPick(c);click("加為好友")};
 page("聯絡人").rightAction.props.onClick();pick(a);
 return {view,show,page,pick,click,b,id};
}
test("P171 預填問候應使用對方的私聊身份",()=>{
 const {view,show}=contacts();try{assert.equal(show().find(n=>n.type==="textarea").props.value,"我是私聊身份")}finally{view.close()}
});
test("P172 退回候選另選一人，不能帶出剛寫的私人問候",()=>{
 const {view,show,page,pick,b,click}=contacts();
 try{show().find(n=>n.type==="textarea").props.onChange({target:{value:secret}});click("取消");page("新增好友").onBack();pick(b);
 assert.notEqual(show().find(n=>n.type==="textarea").props.value,secret)}finally{view.close()}
});
const letter=(d:string)=>parseLetterInReply("標題：月光\n幾天後寄到："+d+"\n晚安");
test("P173 負天數依新版規則取隔天",()=>assert.equal(letter("-3")?.days,1));
test("P174 全形數字的信件天數",()=>assert.equal(letter("１２")?.days,12));
test("P175 千分位天數不能被截成一天",()=>assert.notEqual(letter("1,000")?.days,1));
