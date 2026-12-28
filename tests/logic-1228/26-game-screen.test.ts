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
 page.setDefaultTimeout(2000);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}

import {GAME_SINGLE_FILE_EXAMPLE_HTML} from "../../lib/game-creator-guide";
import {DOUDIZHU_GAME_HTML,TRUTH_OR_DARE_GAME_HTML} from "../../lib/game-builtin-html";
const d="public/game-builtins/doudizhu.html",t="public/game-builtins/truth-or-dare.html";
test("對照 實際常數與原 HTML",()=>assert.ok(src(d)===DOUDIZHU_GAME_HTML&&src(t)===TRUTH_OR_DARE_GAME_HTML));
const html=(game:string)=>game==="example"?GAME_SINGLE_FILE_EXAMPLE_HTML:game===d?src(d):src(t).replace("init();\n})();","window.qa={S,parseMatch,matchQuestion,buildSummary,showPrompt,renderPlayerAnswer,renderIdle,resumeGame,runPrompt,writeMemory,getPkg,plainLine,tableNote,resetForReplay,renderHistory,renderCharAnswer,spin,commitSilently,renderSeats};init();\n})();");
const host=String.raw`
let chars=[{id:"a",name:"甲"},{id:"b",name:"乙"},{id:"c",name:"丙"},{id:"d",name:"🦊"}],saves=[],calls=[],records=[],pkgs=[],reply="我記得",packWait,saveWait,release,saved=null;
window.AiPhoneGame={
 listAvailableCharacters:async()=>chars, getPlayerProfile:async()=>({name:"小滿"}),
 getRoleLightPackage:async id=>{pkgs.push(id);if(packWait)await packWait;return {messages:[{role:"system",content:"人設"+id}]};},
 callLLM:async o=>{calls.push(o);return {content:reply}},
 callGlobalLLM:async o=>{calls.push(o);return {content:"題目"}},
 saveGame:async x=>{saves.push(structuredClone(x));if(saveWait)await saveWait},
 recordGameEvent:async x=>{records.push(x);return {ok:true,recorded:1}},
 loadGame:async()=>saved, closeGame:async()=>{},setTitleBar:async()=>{}
};
`;
function check(k:string,desc:string,game:string,body:(run:<T=any>(s:string)=>Promise<T>,p:Page)=>Promise<void>,setup=""){
 test(k+" "+desc,async()=>{
 const p=await browser.newPage({viewport:{width:360,height:660},isMobile:true,hasTouch:true,offline:true});
 try{p.setDefaultTimeout(2000);await p.route("**/*",r=>r.abort());await p.setContent(html(game).replace("<head>","<head><script>"+host+setup+"</script>"));await p.waitForSelector(game==="example"?".character":".char-card");
 const run=async<T=any>(s:string)=>p.evaluate<T>(s);await body(run,p)
 }finally{await p.close()}
 })
}
for(const [k,mode] of [["GM133","pack"],["GM134","save"]])check(k,"示例換人 "+mode,"example",async(run,p)=>{
 await p.locator(".character").first().tap();await run(mode+"Wait=new Promise(r=>release=r);true");await p.tap("#start");await p.locator(".character").nth(1).tap();await run("release()");await p.waitForFunction("records.length>0");assert.equal(await run(mode==="pack"?"calls[0].characterId":"records[0].characterIds[0]"),"a")
});
check("GM135","示例連按","example",async(run,p)=>{await p.locator(".character").first().tap();await run("packWait=new Promise(()=>{});true");await p.tap("#start");await p.tap("#start");assert.equal(await run("pkgs.length"),1)});
check("GM136","示例失敗","example",async(run,p)=>{await p.locator(".character").first().tap();await run("AiPhoneGame.callLLM=async()=>{throw Error('斷線')};true");await p.tap("#start");assert.ok(!(await p.innerText("#log")).includes("正在讓"))});
check("GM137","示例空回答","example",async(run,p)=>{await p.locator(".character").first().tap();await run("reply=''");await p.tap("#start");assert.equal(await run("records.length"),0)});
const seed=`
 G.players=[{idx:0,name:"小滿",isHuman:true,role:"地主"},{idx:1,charId:"a",name:"甲",role:"農民",pkg:{messages:[]}},{idx:2,charId:"b",name:"乙",role:"農民",pkg:{messages:[]}}];
 const deck=buildDeck();G.players.forEach((p,i)=>p.hand=deck.slice(5*i,5*i+5));G.turn=0;G.phase="playing";G.lastMove=null;G.lastPlayer=0;
 show("game");renderSeats();renderHand();renderActions();true`;
for(const [k,ranks,kind] of [["GM138","3,3,3,3,5","triple_one"],["GM139","3,3,3,4,4,4,5,5,6","airplane_single"],["GM140","3,3,3,3,4,4,4,6,7","airplane_single"]])check(k,"提示與玩家驗牌 "+kind,d,async run=>{
 const got=await run("(()=>{const a=["+ranks+"].map((rank,id)=>({rank,id}));const m=generateAllMoves(a).find(x=>x.type==='"+kind+"');return m?parseSelection(m.cards)?.type??null:'skip'})()");assert.ok(got==="skip"||got===kind,String(got));
});
check("GM141","王炸誤判",d,async run=>assert.ok(!await run("canBeat({type:'rocket'},{type:'rocket'})")));
check("GM142","提示選牌後出不了",d,async(run,p)=>{
 await run(seed);await run("G.players[0].hand=[5,5,5,6,6,6,7,7,8].map((rank,id)=>({rank,id,suit:SUITS[id%3]}));G.lastMove=parseSelection([3,3,3,4,4,4,9,10].map((rank,id)=>({rank,id:id+20,suit:SUITS[id%3]})));G.lastPlayer=1;renderHand();renderActions()");
 await p.getByText("提示",{exact:true}).tap();await p.getByText("出牌",{exact:true}).tap();assert.notEqual(await p.innerText("#toast"),"不是有效牌型")
});
check("GM143","出牌後仍能操作",d,async(run,p)=>{await run(seed);await run("saveWait=new Promise(()=>{});true");await p.locator("#hand .card").last().tap();await p.getByText("出牌",{exact:true}).tap();await p.locator("#hand .card").last().tap();await p.getByText("出牌",{exact:true}).tap();assert.equal(await run("saves.length"),1)});
check("GM144","連按不出",d,async(run,p)=>{await run(seed);await run("G.lastPlayer=2;G.lastMove={type:'single',len:1,value:10,cards:[]};saveWait=new Promise(()=>{});renderActions()");await p.locator("#actions").getByText("不出",{exact:true}).tap();await p.locator("#actions").getByText("不出",{exact:true}).tap();assert.equal(await run("saves.length"),1)});
check("GM145","第三人提示",d,async(run,p)=>{for(let i=0;i<3;i++)await p.locator(".char-card").nth(i).tap();assert.equal(await p.locator(".char-card.sel").count(),2);assert.ok(await p.isVisible("#toast.show"))});
check("GM146","選角表情",d,async(_,p)=>assert.equal(await p.locator(".char-card .avatar").last().innerText(),"🦊"));
check("GM147","續玩後再一局",d,async run=>{await run(seed);await run("window.prev=serialize();prev.players[0].hand=[];tryResume(prev)");await run("document.querySelector('#againBtn').click();true");assert.deepEqual(await run("G.players.slice(1).map(p=>p.charId)"),["a","b"])});
check("GM148","前局身份殘留",d,async run=>{await run(seed);await run("G.players.forEach(p=>p.role=null);renderSeats()");assert.equal(await run("document.getElementById('rb-1').innerText"),"")});
check("GM149","角色包失敗變成系統牌友",d,async run=>{await run(seed);await run("G.players[1].pkg=null;aiTurn(G.players[1])");assert.equal(await run("calls.filter(c=>!c.characterId).length"),0)});
check("GM150","語氣表情",d,async run=>assert.ok(await run("readPlay(JSON.stringify({choice:1,say:'文'.repeat(39)+'🦊'})).say.isWellFormed()")));
check("GM151","牌友佔用角色名",d,async run=>{await run("AiPhoneGame.getPlayerProfile=async()=>({name:'小雨'});G.selectedChars=[{id:'a',name:'老張'}];Math.random=()=>0.99;void setupNewGame();true");assert.equal(await run("new Set(G.players.map(x=>x.name)).size"),3)});
check("GM152","結算重開",d,async run=>{await run(seed);await run("G.players[1].hand=[];window.prev=serialize();tryResume(prev)");await run("tryResume(prev)");const ids=await run("records.map(r=>r.eventId||'')");assert.ok(ids.length===1||(ids[0]&&ids[0]===ids[1]))});
check("GM153","存檔失敗",d,async(run,p)=>{await run(seed);await run("AiPhoneGame.saveGame=async()=>{throw Error('斷線')};void Host.save(serialize());true");assert.match(await p.innerText("body"),/失敗|斷線|未存/)});
check("GM154","無效選項仍吐槽大王",d,async run=>{await run(seed);await run("G.players[1].hand=[{rank:4,id:112},{rank:5,id:113}];reply=JSON.stringify({choice:8,say:'我出大王'});aiTurn(G.players[1])");assert.ok(!(await run("document.querySelector('#bub-1').innerText")).includes("大王"))});
const begin="document.querySelector('.char-card').click();document.querySelector('#startBtn').click();window.S=qa.S;true";
const answer="qa.runPrompt(S.seats[0],'truth')";
const playerLog="S.log=[{isPlayer:true,targetName:'小滿',type:'truth',prompt:'喜歡什麼',answer:'芭樂'}];S.round=1";
check("對照","零選擇不可開始",t,async(_,p)=>assert.ok(await p.isDisabled("#startBtn"))); 
check("對照","真心話選人上限及取消",t,async(run,p)=>{for(let i=0;i<4;i++)await p.locator(".char-card").nth(i).tap();assert.equal(await p.locator(".char-card.sel").count(),3);assert.equal(await p.innerText("#pickHint"),"最多選 3 個人哦");await p.locator(".char-card").first().tap();assert.equal(await p.locator(".char-card.sel").count(),2)});
check("GM155","角色頭像表情",t,async(_,p)=>assert.equal(await p.locator(".char-card .avatar").last().innerText(),"🦊"));
check("GM156","同局角色包失敗後重試",t,async run=>{await run(begin);await run("AiPhoneGame.getRoleLightPackage=async id=>{pkgs.push(id);throw Error('斷線')};qa.getPkg('a')");await run("AiPhoneGame.getRoleLightPackage=async id=>({messages:['已恢復']});qa.getPkg('a')");assert.equal(await run("S.pkgCache.a.messages.length"),1)});
check("GM157","再一局仍帶上一局的角色包",t,async run=>{await run(begin);await run("qa.getPkg('a')");await run("qa.resetForReplay();AiPhoneGame.getRoleLightPackage=async()=>({messages:[]});qa.runPrompt(S.seats[1],'truth')");assert.ok(!(await run("JSON.stringify(calls.at(-1)).includes('人設a')")))});
check("GM158","續玩後重新換題",t,async(run,p)=>{await run(begin);await run(answer);await run("Math.random=()=>0;document.querySelector('#ans').value='同意';document.querySelector('#submitAns').click();true");await run("qa.resumeGame(saves.at(-1))");assert.ok(!await p.isVisible("#swapPrompt"))});
check("GM159","送出後仍可改但無效",t,async(run,p)=>{await run(begin);await run(answer);await run("Math.random=()=>0;true");await p.fill("#ans","同意");await p.tap("#submitAns");if(!await p.isEditable("#ans"))return;await p.fill("#ans","取消");await p.tap("#nextTurn");assert.equal(await run("S.log[0].answer"),"取消")});
check("GM160","重開未送出的字",t,async(run,p)=>{await run(begin);await run(answer);await p.fill("#ans"," 原稿\n🍐 ");await run("qa.resumeGame(saves.at(-1))");assert.equal(await p.inputValue("#ans")," 原稿\n🍐 ")});
check("GM161","重開後的玩家稱呼",t,async run=>{await run(begin);await run(answer);await run("S.player={name:'小梅'};qa.resumeGame(saves.at(-1))");assert.equal(await run("S.player.name"),"小梅")});
check("GM162","續局舊夥伴",t,async run=>{await run(begin);await run(answer);await run("S.all=[];qa.resumeGame(saves.at(-1))");assert.ok(!(await run("document.querySelector('#screen-table').classList.contains('hidden')===false&&S.seats.some(s=>s.id==='a')")))});
check("GM163","重開連續轉同人",t,async run=>{await run(begin);await run("S.lastTargetIdx=1;S.round=2;qa.runPrompt(S.seats[1],'truth')");await run("qa.resumeGame(saves.at(-1))");assert.equal(await run("S.lastTargetIdx"),1)});
check("GM164","0筆入記憶",t,async(run,p)=>{await run(begin);await run("reply='';qa.runPrompt(S.seats[1],'truth')");await p.tap("#endNow");assert.equal(await run("records.length"),0)});
check("GM165","失敗卻提示成功",t,async(run,p)=>{await run(begin);await run(playerLog+";AiPhoneGame.recordGameEvent=async()=>({ok:true,recorded:0,preview:true});qa.writeMemory()");assert.ok(!(await p.innerText("#memoNote")).includes("已把"))});
check("GM166","先前答題的同分摘要",t,async run=>{await run(begin);await run(playerLog+";S.log=[...S.log,...S.log,...S.log,{...S.log[0],answer:'其實不喜歡'}];true");assert.ok(await run("qa.buildSummary().includes('其實不喜歡')"))});
check("GM167","最後回答被截斷的否定",t,async run=>{await run(begin);await run(playerLog+";S.log[0].answer='我只是在開玩笑。不是，我是認真的。';true");assert.ok(await run("qa.buildSummary().includes('認真的')"))});
check("GM168","玩家名字替換",t,async run=>{await run(begin);assert.equal(await run("qa.matchQuestion({match:{iGuess:false},prompt:'你想要迷你版嗎'})"),"小滿想要迷你版嗎")});
for(const [k,ans,expected] of [["GM169","10",null],["GM170","２",1],["GM171","一杯茶",1],["GM172","1.5",null],["GM173","2,000",null]] as const)check(k,"默契答案 "+ans,t,async run=>{
 const raw="題目：喝什麼\n選項一：白水\n選項二：一杯茶\n答案："+ans;
 assert.equal(await run("qa.parseMatch("+JSON.stringify(raw)+")?.his??null"),expected)
});
check("GM174","空回答改寫成沉默",t,async(run,p)=>{await run(begin);await run(answer);await run("Math.random=()=>0;true");await p.fill("#ans"," \n ");await p.tap("#submitAns");assert.ok(!await p.isVisible("#nextTurn"))});
check("GM175","回覆裡的內部欄位",t,async run=>{await run(begin);await run("reply=JSON.stringify({reasoning:'這句只留在心中'});qa.runPrompt(S.seats[1],'truth')");assert.ok(!await run("document.body.innerText.includes('只留在心中')"))});
check("GM176","重新讀檔換掉舊歷史",t,async(run,p)=>{await run(begin);await run(playerLog+";qa.renderHistory();const pending={target:S.seats[0]};qa.resumeGame({...saves[0],pending,log:[{...S.log[0],prompt:'新題目'}]})");assert.ok((await p.innerText("#historyList")).includes("新題目"))});
check("GM177","大冒險沒做仍提示做完",t,async run=>{await run(begin);await run("Math.random=()=>0.9;qa.runPrompt(S.seats[0],'dare')");await run("document.querySelector('#ans').value='我拒絕了，沒做';document.querySelector('#doneDare').click();true");assert.ok(!await run("JSON.stringify(calls.at(-1)).includes('完成了一個大冒險')"))});
check("GM178","角色卡介紹過期",t,async run=>{await run(begin);await run("S.chosen[0].subtitle='舊身份';S.all=[{id:'a',name:'甲',subtitle:'新身份'}];qa.resetForReplay();"+answer);assert.ok(!await run("JSON.stringify(calls.at(-1)).includes('舊身份')"))});
check("GM179","開始轉動時結束鍵",t,async(run,p)=>{await run(begin);await run(playerLog+";qa.renderIdle();void qa.spin();true");await p.tap("#endBtn");assert.ok(!await p.isVisible("#endBtn")||await p.isDisabled("#endBtn"))});
check("GM180","默契數字字串誤讀",t,async run=>{await run(begin);const raw="題目：幾點好\n選項一：早上\n選項二：10點\n答案：10點";assert.equal(await run("qa.parseMatch("+JSON.stringify(raw)+").his"),1)});
check("對照","記憶失敗顯示重試，重試編號相同",t,async(run,p)=>{await run(begin);await run(playerLog+";AiPhoneGame.recordGameEvent=async e=>{records.push(e);return {ok:records.length>1}};qa.writeMemory()");await run("document.querySelector('#againMemo').click();true");assert.equal(await run("records.length"),2);assert.equal(await run("records[0].eventId"),await run("records[1].eventId"));assert.match(await p.innerText("#memoNote"),/已把今晚/)});
const ui=String.raw`
const kv=new Map();M["./kv-db"]={registerKvMigration:()=>{},kvGet:k=>kv.get(k),kvSet:(k,v)=>kv.set(k,v)};
M["@/lib/account-context"]={useAccount:()=>({account:{id:"me"}})};
M["@/lib/game-hall-client"]={fetchGameHallTemplates:async()=>[],fetchInstalledGameHallTemplates:async()=>[]};
M["@/components/ui/error-text"]={ErrorText:p=>p.text};
`+["game-access","game-builtin-html","game-builtins","game-creator-guide","game-storage","game-leave","use-return-scroll","app-call-limiter"].map(n=>bundle("./"+n,"lib/"+n+".ts")+'M["@/lib/'+n+'"]=M["./'+n+'"];').join("\n")
+["game-case","game-hall","game-hub-app"].map(n=>bundle("./"+n,"components/game/"+n+".tsx")).join("\n")+String.raw`
window.db=M["./game-storage"];
const a=db.createDefaultGameDraft();a.roleSlotsText=JSON.stringify([{label:"邀請",id:"a"}]);
db.saveGameDrafts([{id:"old",title:"舊稿",draft:a}]);
get("client").createRoot(document.getElementById("root")).render(get("react").createElement(get("./game-hub-app").GameHubApp,{onClose:()=>{}}));`;
const css=src("styles/game.css")+"\n"+src("styles/game-hall.css");
for(const [power,k1,k2,k3,k4] of [[false,"GM181","GM183","GM185","GM187"],[true,"GM182","GM184","GM186","GM188"]] as const){
 const editor=async(p:Page)=>{await p.getByText("創作工坊",{exact:true}).tap();await p.tap(".game-studio-list-card--draft")};
 test("對照 "+power+" 大廳切遊戲、草稿捲到底儲存",()=>screen(power,async p=>{
 await p.tap('[aria-label="下一款"]');await p.waitForSelector('.gh-slide:nth-child(2)[aria-hidden="false"]');await editor(p);
 await p.locator(".game-studio-panel label input").first().fill("新標題");
 await p.getByText("存草稿",{exact:true}).tap();await p.waitForFunction("db.loadGameDrafts()[0].title==='新標題'");assert.ok(await p.evaluate("document.querySelector('main').scrollTop>0"));
 },ui,css));
 test(k1+" 編輯 JSON 未完成",()=>screen(power,async p=>{await editor(p);const input=p.locator(".game-advanced-details textarea").first();await input.press("End");await input.press("Backspace");assert.ok(await input.isVisible())},ui,css));
 test(k2+" 新建按兩次儲存",()=>screen(power,async p=>{await p.getByText("創作工坊",{exact:true}).tap();await p.tap('[aria-label="新建遊戲"]');const btn=p.getByText("存草稿",{exact:true});await btn.tap();await btn.tap();assert.equal(await p.evaluate("db.loadGameDrafts().length"),2)},ui,css));
 test(k3+" 建分類組字",()=>screen(power,async p=>{await p.getByText("我的",{exact:true}).tap();await p.getByText("新建分類",{exact:true}).tap();const x=p.locator(".game-collection-create input");await x.fill("注");await x.dispatchEvent("keydown",{key:"Enter",code:"Enter",isComposing:true,keyCode:229,bubbles:true});assert.equal(await p.evaluate("db.loadGameState().collectionFolders.length"),0)},ui,css));
 test(k4+" 舊槽位編輯改回",()=>screen(power,async p=>{await editor(p);const input=p.locator(".game-advanced-details textarea").first();await input.fill("[]");assert.ok(await input.isVisible())},ui,css));
}
