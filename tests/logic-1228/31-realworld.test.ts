import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/real-world-share.test";
import {normalizeRealWorldSettings as norm} from "../../lib/real-world/types";
import {localDateIso} from "../../lib/real-world/holidays";
import {matchPrivacyZone as hit} from "../../lib/real-world/location";
const zones=(...zones:unknown[])=>norm({location:{zones}}).location.zones;
test("control 真 0 座標、誤差圈界線、時區跨年",()=>{
 const list=zones({lat:0,lng:0,radiusM:100});assert.equal(hit(list,0,0,100)?.maybe,false);
 assert.equal(hit(list,0,0,101)?.maybe,true);
 const now=new Date("2024-12-31T20:00Z");assert.equal(localDateIso("Asia/Taipei",now),"2025-01-01");assert.equal(localDateIso("America/New_York",now),"2024-12-31");
});
test("RW1 空白與 null 不應建立位於零度的假隱藏地點",()=>assert.equal(zones({lat:" ",lng:null}).length,0));
test("RW2 空半徑不應把預設隱藏圈縮到 100 公尺",()=>assert.equal(zones({lat:1,lng:2,radiusM:" "})[0].radiusM,zones({lat:1,lng:2})[0].radiusM));
