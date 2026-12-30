// PORT=3112 W=320 DARK=1 node scripts/qa/page-measure/run.cjs scripts/qa/page-measure/m2.cjs ；假資料、假回覆，外連全擋；EMPTY=1 什麼都沒有。先打包，再 npx next start -p 3112
process.env.PORT=process.env.PORT||"3112";process.env.OUT=process.env.OUT||"/tmp/float-qa/out/";
const {open}=require("./lib.cjs"),J=JSON.stringify,at="2026-12-01T00:00:00.000Z";
const ch=(id,name)=>({id,name,persona:"在書店工作，說話慢。",personality:"安靜",briefPersona:"",avatar:null,tags:["朋友"],wechatID:"demo_"+id,createdAt:at,updatedAt:at,polaroidStyle:0,canvasX:10,canvasY:34,relations:[]});
(async()=>{const st={calls:0,sent:[],delay:300,reply:()=>"好，我記得。",hosts:{}};
const base=process.env.EMPTY?{}:{ai_phone_api_configs_v1:J([{id:"a1",name:"示範",provider:"openai",apiKey:"demo",baseUrl:"https://fake.example/v1",defaultModel:"demo"}]),ai_phone_bindings_v1:J({globalDefaults:{apiConfigId:"a1"},global:{apiConfigId:"a1"}}),ai_phone_user_identities_v1:J([{id:"u1",name:"小滿"}]),ai_phone_characters_v1:J([ch("c1","林澄"),ch("c2","小安")])};
const W=require(require("path").resolve(process.argv[2]));const data={...base,...(W.seed||{})};
const s=await open({seed:false,dark:!!process.env.DARK,w:+(process.env.W||390),h:844,pre:`if(window===window.top&&!localStorage.qa){localStorage.qa=1;const d=${J(data)};for(const k in d)localStorage.setItem(k,d[k])}`,routes:async c=>{
 await c.route("https://**/*",r=>{const h=new URL(r.request().url()).hostname;st.hosts[h]=(st.hosts[h]||0)+1;return r.abort()});
 await c.route("https://fake.example/**",async r=>{const h={"access-control-allow-origin":"*","access-control-allow-headers":"*"};if(r.request().method()==="OPTIONS")return r.fulfill({status:204,headers:h});st.calls++;st.sent.push(r.request().postData()||"");const b=await st.reply(st.sent.at(-1),st.calls);await new Promise(k=>setTimeout(k,st.delay));await (typeof b==="object"?r.fulfill({headers:h,...b}):r.fulfill({status:200,headers:h,contentType:"application/json",body:J({choices:[{message:{role:"assistant",content:b},finish_reason:"stop"}]})})).catch(()=>{})});if(W.routes)await W.routes(c,st)}});
const p=s.p,t=n=>p.waitForTimeout(n);const dialogs=[];p.on("dialog",d=>{dialogs.push(d.type()+":"+d.message());console.log("系統對話框",d.type(),d.message());d.accept().catch(()=>{})});
const o={p,t,st,s,J,shot:n=>s.shot(n),
 dump:async n=>{const d=await p.evaluate(()=>{const v=e=>{const r=e.getBoundingClientRect();return r.width&&r.height};return {text:(document.querySelector(".phone-shell")||document.body).innerText.replace(/\n+/g," ¦ ").slice(0,1800),btn:[...document.querySelectorAll("button,[role=button],input,textarea,select")].filter(v).map(b=>(b.tagName[0]=="B"?"":b.tagName+":")+(b.getAttribute("aria-label")||b.placeholder||b.textContent.trim().slice(0,24)||"（沒字）")+(b.disabled?"[停用]":"")).join(" / ").slice(0,1800)}});console.log(`\n== ${n} calls=${st.calls}\n${d.text}\n-- ${d.btn}`);await s.shot(n)},
 open:async(id,ms=2500)=>{await p.evaluate(id=>window.dispatchEvent(new CustomEvent("open-app",{detail:{appId:id}})),id);await t(ms)},
 home:async()=>{await p.reload();await t(1500);await p.locator('[aria-label="Enter"],[aria-label="進入"]').click({timeout:20000}).catch(()=>{});await p.waitForSelector(".dock");await t(800);await p.getByText("我知道了").click({timeout:2500}).catch(()=>{})},
 btn:async(l,ms=900)=>{await p.evaluate(l=>{const m=b=>(b.getAttribute("aria-label")||"").trim()===l||b.textContent.trim()===l;const b=[...document.querySelectorAll("button,[role=button],a")].filter(x=>m(x)&&x.getBoundingClientRect().width).at(-1);if(!b)throw new Error("沒有按鈕 "+l);b.click()},l);await t(ms)},
 txt:async(l,ms=900)=>{await p.getByText(l,{exact:true}).last().click({timeout:6000});await t(ms)},
 step:async(n,f)=>{try{await f()}catch(e){console.log("STEP",n,e.message.slice(0,300));await s.shot("err_"+n)}},
 // 在聊天「聯絡人」把角色加成好友，走畫面
};
try{await W(o)}catch(e){console.log("ERR",e.stack.slice(0,500));await s.shot("err")}
console.log("errs",J([...new Set(s.errs)].filter(x=>!/serviceWorker|sandboxed/.test(x))).slice(0,800),"calls",st.calls,"外連",J(st.hosts));await s.b.close();process.exit()})();
