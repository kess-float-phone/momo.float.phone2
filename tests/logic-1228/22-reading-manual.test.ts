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
import * as p from "../../lib/reading-parser";
import {wrapTextToLines as wrap} from "../../lib/reading-line-wrap";
import {spineTitle} from "../../components/reading/reading-book-art";
import JSZip from "jszip";
const width=(s:string)=>Array.from(s).length;
test("對照 RD1 RD2 膚色、回帶、縮排、空文、長文重組",()=>{
 assert.deepEqual(wrap("甲👍🏽",2,width),["甲","👍🏽"]);assert.deepEqual(wrap("",3,width),[""]);assert.deepEqual(wrap("甲乙丙",3,width,1),["甲乙","丙"]);
 const long="🙂文字。".repeat(400);assert.equal(wrap(long,12,width).join(""),long);
 const measure=(s:string)=>Array.from(s).reduce((n,c)=>n+(c==="甲"?3:c==="。"?2:1),0);assert.ok(wrap("a甲。",4,measure).every(s=>measure(s)<=4));
});
test("RE01 旗幟拆成兩半",()=>assert.deepEqual(wrap("甲🇯🇵",2,width),["甲","🇯🇵"]));
test("RE02 書脊裁掉表情的後半",()=>assert.ok(!spineTitle("花".repeat(24)+"👩‍🌾").text.endsWith("👩…")));
test("RE03 書脊省略號前懸空連接符",()=>assert.ok(!spineTitle("花".repeat(23)+"👩‍🌾").text.endsWith("\u200d…")));
const txt=(s:string)=>p.parseTxtContent(s,"散文.txt","line");
test("對照 門檻 15%、20%、2% 與下一級，含 BOM 以及手選",()=>{
 const lines=(i:number,j:number)=>["正文",...Array(j).fill(""),...Array(i).fill("　縮排"),...Array(99-i-j).fill("正文")];
 assert.equal(p.detectParagraphMode(lines(25,15)),"blank");assert.equal(p.detectParagraphMode(lines(25,14)),"indent");
 assert.equal(p.detectParagraphMode(lines(20,0)),"indent");assert.equal(p.detectParagraphMode(lines(19,0)),"line");
 assert.equal(p.detectParagraphMode(lines(0,2)),"blank");assert.equal(p.detectParagraphMode(lines(0,1)),"line");
 assert.equal(p.decodeTxtArrayBuffer(new TextEncoder().encode("\ufeff太陽").buffer,"big5").text,"太陽");assert.equal(p.decodeTxtArrayBuffer(new TextEncoder().encode("原稿").buffer,"utf-8").text,"原稿");
 assert.deepEqual(txt("　0 \r\n -1\r 1.2\n1,000\n１２３\n🌻").chapters[0].paragraphs,["0","-1","1.2","1,000","１２３","🌻"]);
});
for(const [id,s] of [["RE04","hello world!"],["RE05","12345678"],["RE06","😀😀😀😀"],["RE07","    \n\n"]])test(id+" 自動偵測有效 UTF-8 "+JSON.stringify(s),()=>{
 assert.equal(p.decodeTxtArrayBuffer(new TextEncoder().encode(s).buffer).text,s);
});
test("RE08 末尾換行讓短書全部合成一段",()=>{
 assert.deepEqual(p.parseTxtContent("早安\n午安\n晚安\n").chapters[0].paragraphs,["早安","午安","晚安"]);
});
test("RE09 全形章號無法建目錄",()=>assert.equal(txt("第１章 開始\n雨\n第２章 結束\n晴").chapters.length,2));
test("RE10 第一卷無法建目錄",()=>assert.equal(txt("第一卷 開始\n雨\n第二卷 結束\n晴").chapters.length,2));
test("RE11 兩個第一回合被當標題而消失",()=>assert.ok(txt("第一回合我選了紅隊。\n第二回合他回家了。").chapters.length>0));
test("RE12 同一個書名加空行會多出一篇序",()=>{
 assert.deepEqual(txt("棋局\n\n第一章\n下雨了").chapters,txt("棋局\n第一章\n下雨了").chapters);
});
test("RE13 無文字 TXT 不可當有章節",()=>assert.equal(txt("  \t\n　").chapters.length,0));
test("RE14 只有小標題被靜默略過",()=>assert.ok(txt("# 春天\n## 早晨\n鳥鳴").chapters.some(x=>x.title.includes("春天")||x.paragraphs.includes("春天"))));
async function epub(docs:Record<string,string>,spine=Object.keys(docs),title="小冊"){
 const zip=new JSZip();zip.file("META-INF/container.xml",'<container><rootfile full-path="text/book.opf"/></container>');
 const items=Object.keys(docs);zip.file("text/book.opf",'<package><metadata><dc:title>'+title+'</dc:title></metadata><manifest>'+items.map((name,i)=>'<item id="c'+i+'" href="'+name+'" media-type="application/xhtml+xml"/>').join("")+'</manifest><spine>'+spine.map(name=>'<itemref idref="c'+items.indexOf(name)+'"/>').join("")+'</spine></package>');
 for(const [name,body] of Object.entries(docs))zip.file("text/"+name,"<html>"+body+"</html>");
 return p.parseEpubFile(await zip.generateAsync({type:"arraybuffer"}));
}
const fn=(id:string,content="雨水")=>'<aside epub:type="footnote" id="'+id+'">'+content+'</aside>';
const ref=(href="#n")=>'<a epub:type="noteref" href="'+href+'">[1]</a>';
const one=async(body:string)=>(await epub({"chapter.xhtml":body})).chapters[0];
test("對照 EPUB 調換閱讀順序，註腳、同名不同檔和巢狀段落",async()=>{
 const x=await epub({"a.xhtml":"<p>二"+ref()+"</p>"+fn("n","二注"),"b.xhtml":"<div><p>一"+ref()+"</p></div>"+fn("n","一注")},["b.xhtml","a.xhtml"]);
 assert.deepEqual(x.chapters.map(c=>c.paragraphs),[["一"],["二"]]);assert.deepEqual(x.chapters.map(c=>c.footnotes![0].text),["一注","二注"]);
});
test("RE15 EPUB 有 h1 時正文混入 head 標題",async()=>assert.deepEqual((await one("<head><title>製版用</title></head><body><h1>開場</h1><p>第一段。</p></body>")).paragraphs,["第一段。"]));
test("RE16 和章名相同的獨立一句被刪掉",async()=>assert.deepEqual((await one("<h1>停</h1><p>你說了什麼</p><p>停</p>")).paragraphs,["你說了什麼","停"]));
test("RE17 EPUB 空白回傳假正文",async()=>{
 const x=await one("<body>  </body>").catch(()=>null);assert.ok(!x?.paragraphs.length);
});
test("RE18 註腳獨立一段丟失",async()=>{
 const x=await one("<p>首段</p><p>"+ref()+"</p>"+fn("n"));assert.equal(x.footnotes?.[0].offset,2);
});
test("RE19 明示目標不存在卻借別章同編號註腳",async()=>{
 const x=await epub({"a.xhtml":"<p>甲"+ref("missing.xhtml#n")+"</p>","b.xhtml":"<p>乙</p>"+fn("n","別章的")});assert.ok(!x.chapters[0].footnotes?.length);
});
test("RE20 註腳文件不在正文順序就讀不到",async()=>{
 const x=await epub({"a.xhtml":"<p>甲"+ref("notes.xhtml#n")+"</p>","notes.xhtml":fn("n")},["a.xhtml"]);assert.equal(x.chapters[0].footnotes?.[0].text,"雨水");
});
test("RE21 EPUB 書名實體多解碼一次",async()=>assert.equal((await epub({"a.xhtml":"<p>甲</p>"},["a.xhtml"],"寫出 &amp;lt;")).title,"寫出 &lt;"));
test("RE22 前方空格被去除後第二個註腳偏移",async()=>{
 const x=await one("<p>"+ref()+" 甲"+ref("#o")+"乙</p>"+fn("n")+fn("o"));assert.equal(x.paragraphs[0],"甲乙");assert.equal(x.footnotes?.[1].offset,1);
});
test("RE23 一般章節跳轉被吃成註腳",async()=>{
 const x=await one('<p>跳至<a href="#two">2</a></p><p id="two">另一處正文</p>');assert.ok(!x.footnotes?.length);
});
const pdfFile="lib/reading-parser.ts";
function pdf(opts:any={}){
 const seen:number[]=[],revoked:string[]=[],status={destroyed:false};const doc={numPages:opts.pages??6,getMetadata:async()=>({info:{Title:opts.title??"書"}}),destroy:async()=>{status.destroyed=true},
 getPage:async(i:number)=>{seen.push(i);if(opts.error)throw Error("斷線");return {getViewport:()=>({height:200}),getTextContent:async()=>({items:(opts.strings??["第一段測試文字"]).map((str:string,j:number)=>({str,transform:[1,0,0,1,10,opts.rows?.[j]??180]}))})}}};
 const lib={getDocument:()=>({promise:opts.openError?Promise.reject(Error("開啟失敗")):Promise.resolve(doc)})};
 const reader=unit(pdfFile,{},{window:{pdfjsLib:lib},URL:{createObjectURL:()=>"blob:ephemeral",revokeObjectURL:(s:string)=>revoked.push(s)}});
 const source=new Blob(["synthetic"]);return {seen,status,revoked,read:(startPage=1,endPage=1)=>reader.parsePdfPageRange(source,{startPage,endPage}),meta:()=>reader.inspectPdfFile(source,"雨.pdf")};
}
test("對照 PDF 五頁邊界，最後一頁和正常釋放",async()=>{
 const x=pdf(),out=await x.read(0,7);assert.deepEqual(x.seen,[1,2,3,4,5,6]);assert.deepEqual(out.chunks.map((c:any)=>c.endPage),[5,6]);assert.equal(x.status.destroyed,true);assert.equal(x.revoked.length,1);
});
test("RE24 PDF 短句五字消失",async()=>assert.deepEqual((await pdf({strings:["別再來找我","我不會答應你"],rows:[170,100]}).read()).chunks[0].paragraphs,["別再來找我","我不會答應你"]));
test("RE25 PDF 英文中間空格被吃掉",async()=>assert.equal((await pdf({strings:["the"," ","window"]}).read()).chunks[0].paragraphs[0],"the window"));
test("RE26 PDF 斷線後重試會重新載入",async()=>{
 let calls=0,removed=0;const reader=unit(pdfFile,{},{window:{},document:{createElement:()=>({remove(){removed++}}),head:{appendChild:(script:any)=>{calls++;script.onerror()}}}});
 for(let i=0;i<2;i++)await assert.rejects(reader.inspectPdfFile(new ArrayBuffer(1)),/沒有載入/);assert.equal(calls,2);assert.equal(removed,2);
});
test("RE27 PDF 單頁失敗沒有銷毀文件",async()=>{
 const x=pdf({error:true});await assert.rejects(x.read(),/斷線/);assert.ok(x.status.destroyed);
});
test("RE28 PDF 單頁失敗沒有釋放網址",async()=>{
 const x=pdf({error:true});await assert.rejects(x.read(),/斷線/);assert.equal(x.revoked.length,1);
});
test("RE29 PDF 初次開檔失敗沒有釋放網址",async()=>{
 const x=pdf({openError:true});await assert.rejects(x.meta(),/開啟失敗/);assert.equal(x.revoked.length,1);
});
test("RE30 PDF 只有空白標題",async()=>assert.equal((await pdf({title:"  "}).meta()).title,"雨"));
test("RE31 PDF 小數頁碼直接送給元件",async()=>{const x=pdf();await x.read(1.5,3.5);assert.ok(x.seen.every(Number.isInteger))});
