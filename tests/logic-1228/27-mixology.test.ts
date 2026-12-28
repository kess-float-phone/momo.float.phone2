import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/mixology-once.test";
import {applyMixMacros as fill} from "../../lib/mixology/assembler";
test("control 多個名稱、缺狀態及換行",()=>{
 assert.equal(fill("{{CHAR}}\n{{ user }}{{狀態.好感度}}","甲","乙"),"甲\n乙");
});
test("MX1 名字中的取代符號應照字面保留",()=>assert.equal(fill("嗨{{char}}","A$&","乙"),"嗨A$&"));
test("MX2 名字裡的使用者標記不應二次展開",()=>assert.equal(fill("{{char}}","甲{{user}}","乙"),"甲{{user}}"));
