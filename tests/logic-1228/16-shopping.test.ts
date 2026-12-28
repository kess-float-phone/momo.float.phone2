import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/shopping-category-rename.test";
import {localFn} from "./extract";
import {displayShoppingAmount as display} from "../../lib/shopping-price-display";
import {formatShoppingPaymentAmountForHistory as history} from "../../lib/shopping-payment-request";
const file="components/shopping/shopping-app.tsx",price=localFn(file,"parseShoppingAmount"),qty=localFn(file,"parseShoppingQuantity");
test("control 千位、小數、空白、零與數量",()=>{
 assert.equal(price(" NT$ 1,234.50 "),1234.5);assert.equal(price("0"),0);assert.equal(qty("x2"),2);assert.equal(qty("x0"),0);
});
test("SH1 全形價格不能算成 0",()=>assert.equal(price("NT$１２３"),123));
test("SH2 小於一元的價格不可放大百倍",()=>assert.equal(price("NT$.50"),.5));
test("SH3 代付歷史和畫面分位必須一致",()=>assert.equal("NT$"+history(1.005),display(1.005)));
test("SH4 負數數量不可變成正數",()=>assert.notEqual(qty("x-5"),5));
