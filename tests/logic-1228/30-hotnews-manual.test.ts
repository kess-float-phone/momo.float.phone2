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

test("對照 HN1 整批壞資料",async()=>{save(row());globalThis.fetch=async()=>Response.json({items:[{},null]});await assert.rejects(get);assert.equal(load()?.items.length,1)});
test("對照 HN2 先回新的",async()=>{save(row(1));globalThis.fetch=async()=>Response.json(row(0));await get();assert.equal(load()?.updatedAt,iso(1))});
test("NW01 新的空表被舊的覆寫",async()=>{save(row(1,[]));globalThis.fetch=async()=>Response.json(row(0));await get();assert.equal(load()?.updatedAt,iso(1))});
test("NW02 清單缺更新日期",async()=>{save(row(1));globalThis.fetch=async()=>Response.json({items:[]});await get().catch(()=>{});assert.equal(load()?.items.length,1)});
test("NW03 同毫秒舊回應",async()=>{let first=true;globalThis.fetch=async()=>{if(first){first=false;await get();return Response.json(row(0,[item("舊")]))}return Response.json(row(0,[item("新")]))};await get();assert.equal(load()?.items[0].title,"新")});
test("NW04 未來快取無法更新",async()=>{save(row(365*86400000));globalThis.fetch=async()=>Response.json(row());await get();assert.equal(load()?.updatedAt,iso())});
test("NW05 同連結兩次",()=>assert.equal(h.normalizeDigest(row(0,[item("舊"),item("新")]))?.items.length,1));
test("NW06 超過二十筆",()=>assert.equal(h.normalizeDigest(row(0,Array.from({length:21},(_,i)=>item("新"+i,i))))?.items.length,20));
test("NW07 只有實體碼的標題",()=>assert.equal(h.normalizeDigest(row(0,[item("&bull;")]))?.items.length,0));
test("對照 零負數千分位小數全形及換行",()=>{assert.equal(show("  0 -2.5 1,250\n７．８％ 😀  "),"0 -2.5 1,250 ７．８％ 😀");assert.equal(show("  \n "),"" )});
for(const [k,title,raw] of [["NW08","市長辭職","市長辭職？市府否認"],["NW09","氣溫5度","氣溫-5度"],["NW10","雨量15毫米","雨量1.5毫米"],["NW11","明日停課","明日停課僅限山區"],["NW12","展覽開幕 - 主辦方","展覽開幕延後一週"]])
 test(k+" 摘要不能移除有意義的變更",()=>assert.equal(summary(raw,title),raw));
test("對照 標題完全相同與既有分隔",()=>{assert.equal(summary("新聞；更多資料","新聞"),"更多資料");assert.equal(summary("新聞","新聞"),"")});
test("NW13 長摘要切表情",()=>assert.ok(summary("文".repeat(159)+"😀","頭條").isWellFormed()));
for(const [k,raw,want] of [["NW14","台北👨‍👩‍👧","台北👨‍👩‍👧"],["NW15","比分 A<B，對照 C>D","比分 A<B，對照 C>D"],["NW16","今日 https://a.test/article！另外下雨","今日！另外下雨"],["NW17","今天 &deg;C","今天 °C"],["NW18","A".repeat(48),"A".repeat(48)],["NW19","氣溫&#xD800;高","氣溫高"],["NW20","10%20%30%40","10%20%30%40"],["NW21","跨年&hellip;下雪","跨年…下雪"]])
 test(k+" 顯示 "+raw,()=>assert.equal(show(raw),want));
for(const [k,v] of [["NW22","https://a.test:abc/"],["NW23","https://#"],["NW24","http://[]/"]])test(k+" 無法開啟的網址",()=>assert.equal(link(v),""));
test("對照 連結和未來時間",()=>{assert.equal(link("  https://a.test/?a=1&amp;b=2 "), "https://a.test/?a=1&b=2");assert.equal(link(""),"");assert.deepEqual([-1,0,3599999,3600000,86400000].map(ms=>h.hotNewsTimeAgo(iso(),now+ms)),["剛剛","剛剛","59 分鐘前","1 小時前","1 天前"])});
const events=(at=now,afterTimestamp?:string)=>loadCrossAppItems("c",{enabled:{hotnews:true},userName:"小滿",nowMs:at,afterTimestamp});
const list=()=>JSON.parse(kvGet(reads)??"[]");
test("對照 已讀上限與次數",()=>{for(let i=0;i<20;i++)add(item(String(i),i),iso(-100+i));assert.equal(list().length,20);add(item("20",20),iso());assert.equal(list().length,20);assert.equal(list().at(-1).title,"1");assert.equal(events().length,5);add(item("20",20),iso(3599999));assert.equal(list()[0].at,iso());add(item("20",20),iso(3600000));assert.equal(list()[0].at,iso(3600000))});
test("對照 同時、未來、已關與上次整理",()=>{add(item("甲"),iso());add(item("乙",2),iso());add(item("丙",3),iso(1));assert.equal(new Set(events().map(x=>x.id)).size,2);assert.equal(events(now,iso()).length,0);assert.deepEqual(loadCrossAppItems("c",{enabled:{hotnews:false},userName:"小滿",nowMs:now}),[])});
test("NW25 時鐘回撥",()=>{add(item(),iso(86400000));add(item(),iso());assert.equal(events().length,1)});
test("NW26 已讀同時第 21 筆換掉第 2 筆編號",()=>{for(let i=0;i<20;i++)add(item("文"+i,i),iso(i<2?0:10));const before=events().find(x=>x.summary.includes("文1」"));assert.ok(before);add(item("下一篇",21),iso(20));assert.ok(events().some(x=>x.id===before.id))});
test("NW27 角色讀到清掉的網址",()=>{const v=item("公告 news.example.org/article 來看");assert.equal(show(v.title),"公告 來看");add(v,iso());assert.ok(!events()[0].summary.includes("example.org"))});
test("NW28 已讀摘要破字",()=>{const p="小滿看了新聞：「";add(item("甲".repeat(78-p.length)+"😀尾"),iso());assert.ok(events()[0].summary.isWellFormed())});
test("NW29 無效紀錄阻止新增",()=>{kvSet(reads,"[null]");add(item(),iso());assert.equal(events().length,1)});
test("NW30 同連結更新標題",()=>{add(item("明日停班"),iso(-10));add(item("更正，明日上班"),iso());assert.ok(events()[0].summary.includes("更正"))});
test("NW31 等待讀正文時逾時",async()=>{globalThis.fetch=async()=>({ok:true,json:async()=>{throw new DOMException("中止","AbortError")}} as any);await assert.rejects(get,/等太久|連不上/)});
test("對照 跨年與週日到週一",()=>{for(const [from,to] of [["2026-12-31T15:59:00Z","2027-01-01T00:00:00+08:00"],["2026-12-27T15:59:00Z","2026-12-28T00:00:00+08:00"]]){assert.equal(h.hotNewsTimeAgo(from,Date.parse(to)),"1 分鐘前");add(item("日期",Date.parse(from)),from);assert.ok(events(Date.parse(to)).some(e=>e.timestamp===new Date(from).toISOString()))}})
