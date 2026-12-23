"use strict";
// Wall-clock test across expiry boundaries, using temporary local users and simulated checkout only.
const { fixture } = require("../tests/fixture");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { dayAdd } = require("../lib/inventory");
const log = (...items) => console.log(new Date().toISOString(), ...items);
async function run(cycles) {
  const shop = await fixture();
  try {
    const { owner, other, traveller, date, reserve } = shop;
    const { id } = await owner("admin/publish", { ...shop.offer, capacity: 1 });
    for (let i = 0; i < cycles; i++) {
      const service = { ...shop.selection, source: "agency", id, date: dayAdd(date, i) };
      const order = await reserve(traveller, service);
      log("cycle", i + 1, "hold created", new Date(order.expires).toISOString());
      let blocked = 0;
      while (Date.now() < order.expires - 4000) {
        await other("estimate", { selection: service }, 409);
        assert.equal((await traveller("detail", { ref: order.ref })).status, "held");
        if (++blocked === 12) await shop.restart();
        await wait(Math.min(20000, order.expires - Date.now() - 2000));
      }
      await wait(Math.max(0, order.expires - Date.now() + 300));
      assert.equal((await traveller("detail", { ref: order.ref })).status, "expired");
      const newHold = await reserve(other, service);
      const charge = { ref: newHold.ref, amount: newHold.amount, outcome: "success" };
      assert.equal((await other("demo", charge)).status, "confirmed");
      await shop.restart();
      await traveller("estimate", { selection: service }, 409);
      await other("cancel", { ref: newHold.ref, reason: "Change of plans" });
      const refunded = await owner("admin/refund", {
        ref: newHold.ref,
        amount: newHold.amount,
        confirm: true,
      });
      assert.equal(refunded.payment, "refunded");
      assert.equal((await traveller("estimate", { selection: service })).remaining, 1);
      log("PASS", i + 1, "competing requests blocked:", blocked, "released, paid, reloaded and refunded");
    }
  } finally {
    await shop.dispose();
  }
}
run(Number(process.argv[2] || 1)).catch((e) => {
  console.error(e);
  process.exit(1);
});
