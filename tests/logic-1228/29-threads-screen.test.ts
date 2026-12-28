import test,{before,after} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
import {chromium,type Browser,type Page} from "playwright";
import ts from "typescript";
let browser:Browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||(existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined)})});
after(async()=>{await browser?.close()});
const src=(p:string)=>readFileSync(p,"utf8");
const bundle=(key:string,path:string)=>{
 const js=path.endsWith(".js")?src(path):ts.transpileModule(src(path),{fileName:path,compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
 return "M["+JSON.stringify(key)+"]={};(function(exports,require){"+js+"\n})(M["+JSON.stringify(key)+"],get);\n";
};
const libs=Object.entries({"react":"react/cjs/react","react/jsx-runtime":"react/cjs/react-jsx-runtime","scheduler":"scheduler/cjs/scheduler","react-dom":"react-dom/cjs/react-dom","client":"react-dom/cjs/react-dom-client"}).map(([k,f])=>bundle(k,"node_modules/"+f+".production.js")).join("");
const shell=String.raw`const M={},none=new Proxy({},{get:()=>()=>null});const get=k=>M[k]??none;`;
async function screen(power:boolean,body:(page:Page)=>Promise<void>,js:string,extra="",height=660){
 const page=await browser.newPage({viewport:{width:360,height},isMobile:true,hasTouch:true,offline:true});
 try{
 page.setDefaultTimeout(3500);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}

const css=src("styles/threads.css");
const js=String.raw`
window.__name=f=>f;
const W=window;
const authKey="float_threads_auth_v1";
const post={id:"9",text:"九號貼文",timestamp:new Date().toISOString()};
const data=W.data=new Map();
data.set(authKey,JSON.stringify({token:"A",username:"A",savedAt:Date.now()}));
data.set("float_threads_posts_v1",JSON.stringify([post]));
data.set("float_threads_posts_owner_v1","A");
M["./kv-db"]={registerKvMigration(){},kvGet:k=>data.get(k),kvSet:(k,v)=>data.set(k,v),kvRemove:k=>data.delete(k)};
W.posts=[post];W.people=[{id:"c",name:"😀晴",avatar:null}];W.hidden=[];
W.fetch=async(_,init)=>{
 const {action,token}=JSON.parse(init.body);
 if(action==="profile")return token==="bad"?Response.json({error:"錯誤"},{status:400}):Response.json({profile:{username:token}});
 if(action==="refresh")return Response.json({accessToken:null});
 const posts=W.posts;return Response.json({posts})
};
M["@/lib/character-storage"]={loadCharacters:()=>W.people};
M["@/lib/character-view"]={isHiddenIn:(app,id)=>W.hidden.includes(id),visibleCharacters:(app,c)=>c.filter(v=>!W.hidden.includes(v.id))};
M["@/components/ui/use-character-view"]={useCharacterView:()=>M.react.useSyncExternalStore(fn=>{W.changed=fn;return ()=>{}},()=>W.hidden.join())};
M["lucide-react"]=new Proxy({},{get:()=>({size})=>M.react.createElement("svg",{width:size,height:size})});
W.calls=0;
M["@/lib/threads-reply-engine"]={generateThreadsReply:async(post,characterId,earlier)=>{
 W.calls++;W.earlier=earlier;
 await new Promise(resolve=>W.finish=resolve);
 return {id:"r",characterId,characterName:"晴",createdAt:Date.now(),text:"晚回",postId:post.id}
}};
`+bundle("@/lib/threads-client","lib/threads-client.ts")+bundle("@/lib/generation-runs","lib/generation-runs.ts")+bundle("@/components/ui/page-shell","components/ui/page-shell.tsx")+bundle("app","components/threads/threads-app.tsx")+String.raw`
W.t=M["@/lib/threads-client"];W.root=M.client.createRoot(document.querySelector("#root"));W.draw=()=>W.root.render(M.react.createElement(M.app.ThreadsApp,{onClose:()=>W.root.render(null)}));W.draw();
`;
const ready=async(p:Page)=>{await p.waitForSelector('[aria-label="重新整理"]:enabled')};
const refresh=async(p:Page)=>{await p.locator('[aria-label="重新整理"]').tap();await ready(p)};
const unlink=async(p:Page)=>{await p.getByText("中斷連結",{exact:true}).tap();await p.getByText("再按一次確認",{exact:true}).tap();await p.waitForSelector(".threads-input")};
const choose=async(p:Page)=>{await p.locator(".threads-ask-btn").first().tap();await p.locator(".threads-picker-item").first().tap();await p.waitForFunction(()=>!!(window as any).finish)};
const done=async(p:Page)=>{await p.evaluate(()=>(window as any).finish());await p.waitForFunction(()=>(window as any).t.loadThreadsReplies().length>0||!document.querySelector(".threads-post [role=status]"));await p.waitForTimeout(100)};
for(const [power,img,hidden,gone,lost,exit,emoji,stale] of [[false,"TR70","TR72","TR74","TR76","TR78","TR80","TR82"],[true,"TR71","TR73","TR75","TR77","TR79","TR81","TR83"]] as const){
 const mode=power?"省電":"正常";
 const run=(f:(p:Page)=>Promise<void>)=>screen(power,async p=>{await ready(p);await f(p)},js,css);
 test(img+" "+mode+" 換圖重試",()=>run(async p=>{
  await p.evaluate(()=>{(window as any).posts=[{id:"9",text:"壞圖片",media_url:"data:image/png;base64,QQ=="}]});await refresh(p);await p.getByText(/圖片載入不出來/).waitFor();
  await p.evaluate(()=>{(window as any).posts=[{id:"9",text:"新圖片",media_url:"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="}]});await refresh(p);await p.getByText("新圖片").waitFor();assert.equal(await p.locator(".threads-thumb").count(),1)
 }));
 test(hidden+" "+mode+" 打開名單後隱藏",()=>run(async p=>{await p.locator(".threads-ask-btn").tap();await p.waitForSelector(".threads-picker-item");await p.evaluate(()=>{const w=window as any;w.hidden=["c"];w.changed()});await p.waitForTimeout(100);assert.equal(await p.locator(".threads-picker-item").count(),0)}));
 test(gone+" "+mode+" 刪角色後晚回",()=>run(async p=>{await choose(p);await p.evaluate(()=>(window as any).people=[]);await done(p);assert.equal(await p.locator(".threads-reply").count(),0)}));
 test(lost+" "+mode+" 貼文已不在清單",()=>run(async p=>{await choose(p);await p.evaluate(()=>(window as any).posts=[]);await refresh(p);await p.getByText("還沒有貼文").waitFor();await done(p);assert.equal(await p.evaluate(()=>(window as any).t.loadThreadsReplies().length),0)}));
 test(exit+" "+mode+" 斷開後晚回",()=>run(async p=>{await choose(p);await unlink(p);await done(p);assert.equal(await p.evaluate(()=>(window as any).t.loadThreadsReplies().length),0)}));
 test(emoji+" "+mode+" 表情頭像",()=>run(async p=>{await p.locator(".threads-ask-btn").tap();assert.equal(await p.locator(".threads-picker-item .threads-avatar").textContent(),"😀")}));
 test(stale+" "+mode+" 換帳戶後舊選單",()=>run(async p=>{await p.locator(".threads-ask-btn").tap();await p.waitForSelector(".threads-picker-item");await unlink(p);await p.fill(".threads-input","B");await p.locator(".threads-primary-btn").tap();await p.getByText("@B").first().waitFor();await ready(p);assert.equal(await p.locator(".threads-picker-item").count(),0)}));
 test("對照 "+mode+" 離線失敗保留輸入",()=>run(async p=>{await unlink(p);await p.fill(".threads-input","   ");assert.ok(await p.locator(".threads-primary-btn").isDisabled());await p.fill(".threads-input","bad");await p.locator(".threads-primary-btn").tap();await p.waitForSelector(".threads-error");assert.equal(await p.inputValue(".threads-input"),"bad")}));
 test("對照 "+mode+" 捲動第 25 篇、生成、取消和刪除",()=>run(async p=>{await p.evaluate(()=>(window as any).posts=Array.from({length:25},(_,i)=>({id:String(i),text:"貼文"+i})));await refresh(p);await p.getByText("貼文24",{exact:true}).waitFor();await p.locator(".threads-ask-btn").last().tap();await p.locator(".threads-picker-item").tap();await p.waitForFunction(()=>!!(window as any).finish);await done(p);await p.locator(".threads-del").tap();await p.getByText("取消").tap();assert.equal(await p.locator(".threads-reply").count(),1);await p.locator(".threads-del").tap();await p.getByText("確認刪除").tap();assert.equal(await p.locator(".threads-reply").count(),0)}));
}

test("對照 兩個分頁共用原生 Web Locks，第二邊不能偷送",async()=>{
 const ctx=await browser.newContext({hasTouch:true,offline:true,viewport:{width:360,height:660}});
 try{
 await ctx.route("**/*",route=>route.request().url()==="https://threads.test/"?route.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width"><div class="phone-shell" style="height:660px" id="root"></div>'}):route.abort());
 const a=await ctx.newPage(),b=await ctx.newPage();
 for(const page of [a,b]){page.setDefaultTimeout(3500);await page.goto("https://threads.test/");await page.addStyleTag({content:src("styles/components.css")+css});await page.evaluate(shell+libs+js);await ready(page)}
 await choose(a);await b.locator(".threads-ask-btn").tap();await b.locator(".threads-picker-item").tap();await b.getByText(/另一個分頁正在寫/).waitFor();assert.equal(await b.evaluate(()=>(window as any).calls),0);await done(a)
 }finally{await ctx.close()}
});
test("對照 同頁快速點兩次只送一回，退出重開仍顯示",()=>screen(false,async p=>{
 await ready(p);await p.locator(".threads-ask-btn").tap();await p.locator(".threads-picker-item").evaluate((el:any)=>{el.click();el.click()});
 await p.waitForFunction(()=>!!(window as any).finish);await p.locator('[aria-label="返回"]').tap();await p.waitForSelector(".threads-app",{state:"detached"});await p.evaluate(()=>(window as any).draw());await p.getByText(/正在回覆/).waitFor();await done(p);assert.equal(await p.evaluate(()=>(window as any).calls),1);assert.equal(await p.locator(".threads-reply").count(),1)
},js,css));
