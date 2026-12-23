"use strict";
const { fixture } = require("./fixture");
const { dayAdd } = require("../lib/inventory");
const test = require("node:test");
const assert = require("node:assert/strict");

test("Date changes commit with capacity, policy and receipt intact", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const { traveller: a, other: b, owner, guest, date } = s;
  async function paid(selection, seat = 1) {
    const { ref, amount } = await s.reserve(a, selection, seat);
    return a("demo", { ref, amount, outcome: "success" });
  }
  const next = dayAdd(date, 1);
  const payload = (sale) => ({ ref: sale.ref, date: next, updated: sale.updated, agree: true });
  await t.test("No changes after approval by the supplier or without listing permission", async () => {
    const { id } = await owner("admin/publish", s.offer);
    const first = await paid({ ...s.selection, source: "agency", id });
    assert.equal(first.canChange, false);
    await a("change/estimate", payload(first), 409);
    const second = await paid({ ...s.selection, kind: "flights", id: "fl-1" });
    await owner("admin/manage", {
      ref: second.ref,
      updated: second.updated,
      action: "fulfil",
      message: "Confirmed by supplier",
    });
    await a("change/estimate", payload(second), 409);
  });
  await t.test("A competing bus seat leaves the original booking untouched", async () => {
    const sale = await paid(s.selection);
    const q = payload(sale);
    await b("change/estimate", q, 404);
    const { version } = await a("change/estimate", q);
    const busy = await s.reserve(b, { ...s.selection, date: next }, 1);
    await a("change/confirm", { ...q, version, seats: [1] }, 409);
    assert.equal((await a("detail", { ref: sale.ref })).start, date);
    assert.deepEqual((await guest("estimate", { selection: s.selection })).taken, [1]);
    const moved = await a("change/confirm", { ...q, version, seats: [2] });
    assert.deepEqual(moved.travellers.seats, [2]);
    assert.equal(moved.start, next);
    assert.equal(moved.original.start, date);
    assert.deepEqual((await guest("estimate", { selection: s.selection })).taken, []);
    assert.equal(moved.paymentId, sale.paymentId);
    assert.equal(moved.amount, sale.amount);
    await a("change/confirm", { ...q, version, seats: [1] }, 409);
    await b("cancel", { ref: busy.ref });
  });
  await t.test("Overlapping room nights are counted exactly once", async () => {
    const selection = {
      kind: "hotels",
      source: "sample",
      id: "ht-3",
      date,
      end: dayAdd(date, 3),
      people: 4,
      rooms: 2,
      room: 0,
    };
    const sale = await paid(selection);
    const q = payload(sale);
    const { version } = await a("change/estimate", q);
    const moved = await a("change/confirm", { ...q, version });
    assert.equal(moved.end, dayAdd(date, 4));
    assert.equal(moved.canChange, false);
    assert.equal((await b("estimate", { selection: { ...selection, end: next } })).remaining, 2);
    await b("estimate", { selection: { ...selection, date: next } }, 409);
  });
  await t.test("A price increase after preview cannot change the amount charged", async () => {
    const { id } = await owner("admin/publish", { ...s.offer, flexible: true });
    const sale = await paid({ ...s.selection, id, source: "agency" });
    const q = payload(sale);
    const { version } = await a("change/estimate", q);
    const { offer } = await owner("admin/calendar", { id, first: next });
    await owner("admin/adjust", {
      id,
      first: next,
      updated: offer.updated,
      action: "set",
      price: offer.price + 100,
    });
    await a("change/confirm", { ...q, version, seats: [1] }, 409);
    const current = await a("detail", { ref: sale.ref });
    assert.equal(current.amount, offer.price);
    assert.equal(current.start, date);
  });
});
