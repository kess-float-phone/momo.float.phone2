import "fake-indexeddb/auto";
import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as h from "../../lib/hot-news";
import {cleanFeedSummary as summary,cleanFeedText as clean,readableNewsText as show,safeNewsLink as link} from "../../lib/hot-news-text";
import {kvGet,kvSet,kvRemove} from "../../lib/kv-db";
import {recordHotNewsRead as add,loadCrossAppItems} from "../../lib/cross-app-timeline";
const now=Date.parse("2028-03-01T00:00:00+08:00"),iso=(diff=0)=>new Date(now+diff).toISOString();
const item=(title="測試",i=1,extra:any={})=>({title,link:"https://a.test/"+i,pubDate:iso(),source:"a",sourceName:"台北",description:"今天的消息",multiSource:false,...extra});
const row=(n=0,items=[item()])=>({updatedAt:iso(n),items});
const load=h.loadCachedDigest,get=h.fetchHotNewsDigest,save=h.saveCachedDigest;
const reads="float_hotnews_reads_v1",D="ai_phone_hot_news_digest_v1";
test.beforeEach(()=>{kvRemove(reads);kvRemove(D)});

import {readFileSync} from "node:fs";
import ts from "typescript";
import {NextResponse} from "next/server";
import * as text from "../../lib/hot-news-text";
const path="app/api/hot-news/route.ts";
const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const rss=(title:string,n=1,offset=0,extra="",pub=true)=>"<item><title>"+title+"</title><link>https://a.test/"+n+"</link>"+(pub?"<pubDate>"+iso(offset)+"</pubDate>":"")+extra+"</item>";
const xml=(...str:string[])=>"<rss><channel>"+str.join("")+"</channel></rss>";
function server(routes:any[]){
 const out:any={};let i=0;let clock=now;
 const request=async()=>{let raw=routes[i++%5];if(typeof raw==="function")raw=await raw();if(raw instanceof Response)return raw;if(raw===undefined)throw new Error("offline");return new Response(raw)};
 class FakeDate extends Date {static now(){return clock}}
 Function("exports","require","fetch","Date",js)(out,(k:string)=>k==="next/server"?{NextResponse}:text,request,FakeDate);
 const response=()=>out.GET() as Promise<Response>;
 const run=async()=>await (await response()).json() as h.HotNewsDigest;
 return {response,run,time:(delta:number)=>clock=now+delta,calls:()=>i};
}
const feed=async(...routes:any[])=>(await server(routes).run()).items;
test("對照 全掛/空來源/一則",async()=>{assert.equal((await server([]).response()).status,502);assert.deepEqual(await feed(xml()),[]);assert.equal((await feed(xml(rss("天氣")))).length,1)});
test("NW32 200 錯誤頁",async()=>assert.equal((await server(["<html>維修</html>"]).response()).status,502));
test("NW33 上游無效仍清快取",async()=>{const s=server([xml("<item><title>只有標題</title></item>")]);globalThis.fetch=s.response;save(row(-1));await get().catch(()=>{});assert.equal(load()?.items.length,1)});
test("NW34 全部日期損壞",async()=>assert.equal((await server([xml(rss("天氣",1,0,"<pubDate>時間未知</pubDate>",false))]).response()).status,502));
test("NW35 空 pubDate 有 dc:date",async()=>assert.equal((await feed(xml(rss("閏日",1,0,"<pubDate></pubDate><dc:date>"+iso()+"</dc:date>",false)))).length,1));
test("NW36 同一家媒體兩個頻道",async()=>assert.equal((await feed(xml(rss("最新消息")),xml(rss("最新消息"))))[0].multiSource,false));
test("NW37 相同連結標題更新",async()=>assert.equal((await feed(xml(rss("舊標題",1,-1),rss("更正標題")))).length,1));
for(const [k,a,b] of [["NW38","降雨1.5毫米","降雨15毫米"],["NW39","氣溫-5度","氣溫5度"],["NW40","交通免費？","交通免費！"]])
 test(k+" 不同消息 "+a+" vs "+b,async()=>assert.equal((await feed(xml(rss(a)),undefined,xml(rss(b,2)))).length,2));
test("NW41 Google 附來源",async()=>assert.equal((await feed(xml(rss("颱風到來")),undefined,undefined,undefined,xml(rss("颱風到來 - 中央社",2)))).length,1));
test("NW42 重複時用發表較早版本",async()=>assert.equal((await feed(xml(rss("停水",1,-80000)),undefined,xml(rss("停水",2))))[0].pubDate,iso()));
test("NW43 多家報導被舊來源上限擠掉",async()=>{const news=await feed(xml(rss("停水",1,-80000),...Array.from({length:5},(_,i)=>rss("第"+i,i+5,-100))),undefined,xml(rss("停水",2)));assert.ok(news.some(n=>n.title==="停水"))});
test("NW44 未來頭條",async()=>{const news=await feed(xml(rss("已發",1),rss("未發",2,3600000)));assert.equal(news[0].title,"已發")});
test("對照 跨月、閏日、24 小時、超前一小時外",async()=>{const news=await feed(xml(...[-86400001,-86400000,-1,0,3600001].map((v,i)=>rss(String(i),i,v))));assert.deepEqual(news.map(n=>n.title),["3","2","1"])});
const many=()=>Array.from({length:5},(_,j)=>xml(...Array.from({length:6},(_,i)=>rss(j+"新聞"+i,j*10+i,-(j*10+i)))));
test("對照 單來源 5/6，總計 20",async()=>{assert.equal((await feed(many()[0])).length,5);assert.equal((await feed(...many())).length,20)});
test("NW45 宣稱每個來源都有位置",async()=>assert.equal(new Set((await feed(...many())).map(n=>n.source)).size,5));
test("NW46 標題含 CDATA 字面標籤",async()=>{const news=await feed(xml(rss("<![CDATA[研究 </title> 字串]]>")));assert.equal(news[0]?.title,"研究 字串")});
test("NW47 註解內文章",async()=>assert.deepEqual(await feed(xml("<!--"+rss("已下架")+"-->")),[]));
test("NW48 摘要裡的假時間當發文日",async()=>assert.deepEqual(await feed(xml(rss("未刊登",1,0,"<description><![CDATA[<pubDate>"+iso()+"</pubDate>]]></description>",false))),[]));
test("NW49 快取時窗過期文章",async()=>{const s=server([xml(rss("舊文",1,-86400000))]);await s.run();s.time(60000);assert.deepEqual((await s.run()).items,[])});
test("NW50 伺服器時間回撥",async()=>{const s=server([xml(rss("舊文"))]);await s.run();s.time(-86400000);await s.run();assert.equal(s.calls(),10)});
test("對照 半小時整重抓",async()=>{const s=server([xml(rss("舊文"))]);await s.run();s.time(1799999);await s.run();assert.equal(s.calls(),5);s.time(1800000);await s.run();assert.equal(s.calls(),10)});
test("NW51 慢請求蓋掉伺服器新版",async()=>{let finish!:(x:string)=>void;const bodies=[()=>new Promise<string>(res=>finish=res)];const s=server(bodies);const first=s.run();s.time(5);bodies[0]=(()=>xml(rss("新消息"))) as any;await s.run();finish(xml(rss("舊消息")));await first;assert.equal((await s.run()).items[0].title,"新消息")});
test("NW52 兩分頁同時刷新",async()=>{const s=server([xml(rss("測試"))]);await Promise.all([s.run(),s.run()]);assert.equal(s.calls(),5)});
