import {newChar} from "../memory/helpers/memory-kit";
import {isToolFlowMessage} from "../../lib/tool-flow-message";
import {toneAfter} from "../../lib/tone-rule";
import {extractHiddenBlocks} from "../../lib/hidden-blocks";
import test from "node:test";
import assert from "node:assert/strict";
import {localFn} from "./extract";
import * as chat from "../../lib/chat-storage";
import * as chars from "../../lib/character-storage";
import * as settings from "../../lib/settings-storage";
import {resolveBilingualPrompt,DEFAULT_CHAT_BILINGUAL_PROMPT} from "../../lib/bilingual-prompt-defaults";
import {searchHaystackOf} from "../../lib/chat-search-text";
const f="components/chat/chat-settings-panel.tsx", g="components/chat/global-chat-info-settings.tsx";
const noop=()=>{};
async function remark(answer:string,extra:any={}){
 const {sid,id}=newChar();
 const [session]=chat.loadChatSessions(),[character]=chars.loadCharacters();
 const out:any={};
 const m=chat.pushChatMessage({sessionId:sid,role:"assistant",content:"測試資料",...extra});
 if(extra.undo)chat.retractChatMessage(m.id);
 await localFn(f,"requestCharacterRemark",{isToolFlowMessage,toneAfter,extractHiddenBlocks,...settings,...chat,session,character,refreshingCharacterRemark:false,userIdentity:{name:"本人"},PLAIN_TALK_RULE:"",
   setRefreshingCharacterRemark:noop,setCharacterRemarkForUser:noop,updateSession:(x:any)=>Object.assign(out,x),
   sendLLMRequest:async(_:unknown,p:unknown,m:any[])=>{out.history=m.slice(1,-1);return answer},alert:(s:string)=>out.error=s})();
 assert.equal(session.contactId,id);assert.ok(out.history);
 return out;
}
test("對照 備註請求排除收回、超過 20 字截短，空回答會提示",async()=>{
 const o=await remark("🌻".repeat(21),{undo:true});assert.deepEqual(o.history,[]);assert.equal(o.characterRemarkForUser,"🌻".repeat(20));
 const empty=await remark("   ");assert.ok(empty.error);assert.equal(empty.characterRemarkForUser,undefined);
});
test("P176 給使用者備註不得把工具呼叫當對話",async()=>{
 assert.deepEqual((await remark("同事",{mediaType:"tool_call"})).history,[]);
});
test("P177 備註應取說出的話，不是內心",async()=>{
 assert.equal((await remark("[內心]沒想好[/內心]\n老朋友")).characterRemarkForUser,"老朋友");
});
test("P178 空白中夾空引號不能被儲存為備註",async()=>{
 const r=await remark("[給使用者備註：   \"\"   ]");assert.ok(r.error && !r.characterRemarkForUser);
});
test("對照 備註前後空白不應擠掉最後幾個字",async()=>{
 const s="一二三四五六七八九十".repeat(2);
 assert.equal((await remark("[給使用者備註：  "+s+"   ]")).characterRemarkForUser,s);
});
test("P180 後選的對方頭像先完成，不能被前一個慢檔覆蓋",async()=>{
 const {id}=newChar();const a="data:image/png;base64,AA==",b="data:image/png;base64,AQ==";
 let finish!:(s:string)=>void;
 const slow=new Promise<string>(resolve=>finish=resolve);
 const change=localFn(f,"updateCharacterAvatar",{avatarPickRef:{current:0},...chars,session:{contactId:id},fileToAvatarDataUrl:(file:any)=>file,setAvatarRevision:noop});
 const p=change(slow);await change(b);finish(a);await p;assert.equal(chars.loadCharacters()[0].avatar,b);
});
test("P181 同時換全域頭像，以最後選取為準",async()=>{
 let saved="",finish!:(s:string)=>void;
 const slow=new Promise<string>(resolve=>finish=resolve);
 const change=localFn(g,"changeAvatar",{avatarPickRef:{current:0},fileToUserAvatarDataUrl:(file:any)=>file,setAvatar:noop,saveSettings:(v:any)=>saved=v.globalChatUserAvatar});
 const p=change(slow);await change("B");finish("A");await p;assert.equal(saved,"B");
});
test("P182 匯出成功數應等於檔案內容",async()=>{
 const {sid}=newChar();const session=chat.loadChatSessions()[0];let result="",count=0;
 chat.pushChatMessage({sessionId:sid,role:"user",content:"早安"});
 const run=localFn(f,"exportChatRecords",{...chat,session,chatTransferBusy:false,characterName:"甲",setChatTransferBusy:noop,
  setChatTransferStatus:(s:any)=>result=s?.message,createChatRecordExport:async()=>{count=chat.loadChatMessages(sid).length;return new Blob()},
  downloadFile:async()=>chat.pushChatMessage({sessionId:sid,role:"assistant",content:"早"})});
 await run();assert.equal(result,"已匯出 "+count+" 則訊息。");
});
test("P183 空白雙語提示存完，頁面與實際使用值要一致",()=>{
 let shown="",saved:any;
 localFn(f,"saveBilingualPromptDraft",{defaultBilingualPrompt:DEFAULT_CHAT_BILINGUAL_PROMPT,setBilingualTranslationPrompt:(p:string)=>shown=p,setOfflineBilingualTranslationPrompt:noop,updateSession:(p:any)=>saved=p,
  setEditingBilingualPrompt:noop,bilingualPromptDraft:"  ",offlineBilingualPromptDraft:"自訂"})();
 assert.equal(shown,resolveBilingualPrompt(true,saved.bilingualTranslationPrompt,DEFAULT_CHAT_BILINGUAL_PROMPT));
});
test("P184 全域狀態列匯入錯誤 JSON 物件不應清空草稿",()=>{
 let draft={mode:"custom",contract:"規則",renderHtml:"範例"};
 localFn(g,"loadStatusPayload",{setDraftStatus:(fn:any)=>draft=fn(draft),alert:noop})('{"name":"無關資料"}');
 assert.equal(draft.contract,"規則");
});
test("P185 套用明確空白的預覽資料時不能帶出上次內容",()=>{
 let preview="前一份私人樣本";
 localFn(f,"applyStatusScheme",{setDraftContract:noop,setDraftRender:noop,setStatusPreviewRaw:(s:string)=>preview=s,setPreviewHtml:noop,alert:noop})
 ({css:JSON.stringify({contract:"新契約",renderHtml:"新畫面",previewRaw:""})});
 assert.equal(preview,"");
});
test("P186 使用者文字裡的美元代號需原樣交給預覽",()=>{
 const cf="components/chat/custom-status-frame.tsx",raw="金額 $$100";
 const html=localFn(cf,"buildSrcDoc",{escapeHtmlText:localFn(cf,"escapeHtmlText"),serializeForInlineScript:localFn(cf,"serializeForInlineScript")})("<p>{{RAW}}</p>",raw,"id","status");
 assert.ok(html.includes("window.STATUS_RAW="+JSON.stringify(raw)),html);
});
test("P187 長訊息末尾關鍵字應可搜尋",()=>{
 const {sid}=newChar();const m=chat.pushChatMessage({sessionId:sid,role:"user",content:"好".repeat(20000)+"私聊關鍵字"});
 assert.ok(searchHaystackOf(m,20000).includes("私聊關鍵字"));
});
test("P179 角色備註不應留下結尾的半邊引號",async()=>{
 assert.equal((await remark("[給使用者備註：  “老朋友”   ]")).characterRemarkForUser,"老朋友");
});
