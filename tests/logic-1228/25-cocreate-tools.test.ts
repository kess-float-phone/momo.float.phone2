import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/cocreate-storage";
import * as t from "../../lib/cocreate-tools";
const make=(v="正文")=>{const s=db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession("A","書"));s.chapters[0].content=v;s.writerNotebook="筆記";s.relationshipDossier="關係";return s};
const body="章節/01/正文",book="筆記本",rel="人物關係";
const go=(s:any,name:string,path:string,args:any={},auto=true,disabled:string[]=[])=>t.executeCoCreateToolCalls(s,[{name,args:{path,...args}}],1,disabled,{autoAccept:auto});
const apply=(s:any,i=0)=>t.applyCoCreatePendingMutation(s,s.pendingMutations[i].id);
const cast=(more={})=>({id:"p",name:"甲",nameEn:"A",desc:"原始公開",role:"作者",label:"善良",major:"家",color:"#d4c5a0",secret:"戒指藏在小島",secretHidden:true,tags:[],...more});

for(const [k,input,num] of [["CW01","-1","01"],["CW02","1.2","12"],["CW03","1,2","12"]])test(k+" 刪除無效編號 "+input,()=>{
 const s=make();s.chapters[0].num=num;
 assert.equal(go(s,"刪除","章節/"+input).session.chapters.length,1);
});
for(const [k,no] of [["CW04","０１"],["CW05","001"],["CW06","0"],["CW07","abc"]])test(k+" 建立編號 "+no,()=>{
 assert.equal(go(make(),"編輯","章節/"+no,{new:"另一章"}).session.chapters.length,1)
});
test("CW08 不存在的子路徑不得清空上層",()=>assert.equal(go(make(),"刪除",body+"/附錄").session.chapters[0].content,"正文"));
for(const [k,path] of [["CW09",body],["CW10",book],["CW11",rel]])test(k+" 缺 new "+path,()=>{
 const s=make(),r=go(s,"編輯",path);
 assert.equal(r.results[0].success,false,JSON.stringify([r.session.chapters[0].content,r.session.writerNotebook,r.session.relationshipDossier]));
});
for(const [k,newValue] of [["CW12",null],["CW13",{val:"稿子"}]] as const)test(k+" 錯誤型別",()=>assert.equal(go(make(),"編輯",body,{new:newValue}).session.chapters[0].content,"正文"));
for(const [k,v,old,n,expected] of [
 ["CW14","天\n\n藍","\n\n","，","天，藍"],
 ["CW15","甲 乙"," ","的","甲的乙"],
 ["CW16","哈哈哈","哈哈","呀","哈哈哈"],
 ["CW17","my red red"," red "," blue ","my blue red"],
 ["CW18","甲叫乙","叫"," and ","甲 and 乙"]
])test(k+" 定位替換",()=>assert.equal(go(make(v),"編輯",body,{old,new:n}).session.chapters[0].content,expected));
test("CW19 長文不能以點點點當成完成稿",()=>{
 const content="字".repeat(59999)+"🌴結尾";
 const r=go(make(),"追加",body,{content});assert.ok(!r.results[0].success||r.session.chapters[0].content?.endsWith(content),JSON.stringify(r.session.chapters[0].content?.slice(-8)));
});
test("CW20 表情計字",()=>assert.equal(go(make(""),"追加",body,{content:"🐈"}).session.chapters[0].words,1));
test("CW21 不得刪到別人的代號",()=>{
 const s=make();s.cast=[cast(),cast({id:"q",name:"A",nameEn:"B"})];
 assert.ok(go(s,"刪除","角色/A").session.cast.some(x=>x.id==="p"))
});
test("CW22 撞名不得任刪第一人",()=>{
 const s=make();s.cast=[cast(),cast({id:"q",nameEn:"B"})];assert.equal(go(s,"刪除","角色/甲").session.cast.length,2)
});
for(const [k,auto] of [["CW23",true],["CW24",false]] as const)test(k+" 修改公開設定不能解鎖暗線",()=>{
 const s=make();s.cast=[cast()];const a=go(s,"編輯","角色/甲",{old:"原始公開",new:"新公開"},auto).session;
 const b=auto?a:apply(a).session;assert.equal(b.cast[0].desc,"新公開");assert.equal(b.cast[0].secretHidden,true);
});
for(const [k,extra] of [["CW25",""],["CW26","\n暗線隱藏：１"]])test(k+" 新建預設隱藏",()=>{
 assert.equal(go(make(),"編輯","角色/乙",{new:"暗線設定：密室"+extra}).session.cast[0].secretHidden,true)
});
test("CW27 字面以隱藏起頭",()=>assert.equal(go(make(),"編輯","角色/甲",{new:"暗線設定：隱藏身份是哥哥\n暗線隱藏：是"}).session.cast[0].secret,"隱藏身份是哥哥"));
test("CW28 空欄吞下一個欄名",()=>assert.notEqual(go(make(),"編輯","角色/甲",{new:"身份：\n位置/背景：小屋"}).session.cast[0].role,"位置/背景：小屋"));
test("CW29 設定清除但舊文仍在",()=>{const s=make();s.cast=[cast()];const r=go(s,"編輯","角色/甲",{old:"原始公開",new:""});assert.ok(!r.results[0].success||r.session.cast[0].desc!=="原始公開")});
test("CW30 已揭示的內容檢索不到",()=>{const s=make();s.cast=[cast({secretHidden:false})];assert.match(go(s,"檢視","角色/甲").resultContent,/戒指藏在小島/);assert.match(go(s,"檢視","角色/甲",{keyword:"戒指"}).results[0].notice,/命中 1/)});
for(const [k,path] of [["CW31","角色/不存在"],["CW32","章節/99"]])test(k+" 缺目標查詢",()=>assert.equal(go(make(),"檢視",path,{keyword:"松樹"}).results[0].success,false));
test("對照 藏起時直接讀和檢索都沒有洩露",()=>{const s=make();s.cast=[cast()];for(const args of [{},{keyword:"戒指"}])assert.doesNotMatch(go(s,"檢視","角色/甲",args).resultContent,/戒指藏在小島/)});
test("對照 停用刪除和空追加",()=>{assert.equal(go(make(),"刪除",body,{},true,["刪除"]).results[0].success,false);assert.equal(go(make(),"追加",body,{content:" \n "}).results[0].success,false)});
for(const [k,p] of [["CW33",body],["CW34",book],["CW35",rel]])test(k+" 接受兩次追加 "+p,()=>{
 const a=go(make(),"追加",p,{content:"第一稿"},false).session;
 const b=go(a,"追加",p,{content:"第二稿"},false).session;
 const c=apply(b),d=apply(c.session);
 const v=d.session;
 assert.ok(!d.success||[v.writerNotebook,v.relationshipDossier,v.chapters[0].content].some(q=>q?.includes("第一稿")&&q.includes("第二稿")),String([c.success,d.success,v.writerNotebook,v.relationshipDossier,v.chapters[0].content]));
});
test("CW36 接受角色兩次不同修改",()=>{
 const s=make();s.cast=[cast()];
 const x=go(s,"編輯","角色/甲",{new:"身份：歌手"},false).session;
 const y=go(x,"編輯","角色/甲",{new:"位置/背景：教室"},false).session;
 const z=apply(apply(y).session);assert.equal(z.session.cast[0].role,"歌手")
});
test("CW37 第十三次以成功回傳卻無從再確認第一條",()=>{
 let s=make();for(let i=1;i<=12;i++)s=go(s,"追加",book,{content:"稿"+i},false).session;
 assert.equal(s.pendingMutations.length,12);const r=go(s,"追加",book,{content:"十三"},false);
 assert.ok(!r.results[0].success||r.session.pendingMutations.some(m=>m.id===s.pendingMutations[0].id))
});
test("CW38 衝突的新章失敗也丟掉未採用稿",()=>{
 const a=go(make(),"編輯","章節/02",{new:"上篇"},false).session;
 const b=go(a,"編輯","章節/02",{new:"下篇"},false).session;
 const c=apply(apply(b).session);assert.equal(c.success,false);assert.ok(JSON.stringify(c.session).includes("下篇"))
});
for(const [k,auto] of [["CW39",true],["CW40",false]] as const)test(k+" 回滾初稿",()=>{
 const a=go(db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession("A","書")),"追加",body,{content:"初稿"},auto).session;
 const b=auto?a:apply(a).session;const c=t.rollbackCoCreateRevision(b,b.revisions[0].id);assert.ok(c.success);assert.equal(c.session.chapters[0].content??"","")
});
test("CW41 刪整章無還原點",()=>assert.ok(go(make(),"刪除","章節/01").session.revisions.length));
test("CW42 新建章無還原點",()=>assert.ok(go(make(),"編輯","章節/02",{new:"草稿"}).session.revisions.length));
test("CW43 確認追加後分類",()=>assert.equal(apply(go(make(),"追加",body,{content:"初稿"},false).session).session.revisions[0].toolName,"追加"));
for(const [k,p] of [["CW44",body],["CW45",book],["CW46",rel]])test(k+" 刪除分類 "+p,()=>assert.equal(go(make(),"刪除",p).results[0].name,"刪除"));
for(const [k,auto] of [["CW47",true],["CW48",false]] as const)test(k+" 刪除章節後對話",()=>{
 const s=make();s.messages=[db.createCoCreateMessage("user","write","不留","小滿",s.activeChapterId)];
 const a=go(s,"刪除","章節/01",{},auto).session;assert.equal((auto?a:apply(a).session).messages.length,0)
});
test("CW49 一批指定刪第一和第二章",()=>{
 const s=make();for(const content of ["乙","丙"])s.chapters.push({...db.createNextCoCreateChapter(s.chapters),content});
 assert.equal(t.executeCoCreateToolCalls(s,["章節/01","章節/02"].map(path=>({name:"刪除",args:{path}})),1).session.chapters[0].content,"丙")
});
const parse=(content:string)=>t.parseCoCreateToolCalls('[執行動作:追加('+JSON.stringify({path:body,content})+')]');
test("CW50 內容帶另一個動作前綴",()=>assert.equal(parse("工具呼叫").toolCalls[0]?.name,"追加"));
test("CW51 教學範例誤執行",()=>{
 const p=t.parseCoCreateToolCalls('範例如下，請勿執行。\n~~~\n[執行動作:刪除({"path":"章節/01"})]\n~~~');
 assert.equal(t.executeCoCreateToolCalls(make(),p.toolCalls,1).session.chapters.length,1)
});
test("CW52 過長回傳不可失去結尾指示",()=>{
 const a=go(make("原".repeat(120001)+"尾"),"檢視",body);assert.ok(a.resultContent.includes("</cocreate_action_results>"))
});
test("對照 正常位置含引號、換行、表情和右括號",()=>{const v="“貓” [在]\n海邊 🦀";assert.equal(parse(v).toolCalls[0].args.content,v)});
test("對照 80 次修訂後第 81 次只留末 80 條",()=>{let s=make();for(let i=0;i<81;i++)s=go(s,"追加",body,{content:String(i)}).session;assert.equal(s.revisions.length,80);assert.match(s.revisions[0].beforeContent!,/0$/)});
