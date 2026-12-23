"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {review}=require("../tools/readiness");
test("Report missing or conflicting launch settings without exposing secrets",()=>{
 const basic=review({});
 assert.ok(basic.some(x=>x.includes("verification email")));
 assert.ok(basic.some(x=>x.includes("public site")));
 assert.ok(basic.some(x=>x.includes("payment")));
 const result=review({PUBLIC_URL:"https://travel.example.test",FLYFATE_PAYMENTS:"live",RAZORPAY_KEY_SECRET:"privateXYZ"});
 assert.ok(result.some(x=>x.includes("inconsistent")));
 assert.ok(!JSON.stringify(result).includes("privateXYZ"));
 assert.ok(review({PUBLIC_URL:"https://travel.example.test",FLYFATE_PAYMENTS:"demo"}).some(x=>x.includes("practice checkout")));
});
