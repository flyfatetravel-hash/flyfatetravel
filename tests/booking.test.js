"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./fixture");
const { dayAdd, HOLD_MS } = require("../lib/inventory");
const crypto = require("node:crypto");

test("Inventory, checkout, agency operations and capacity", async (t) => {
  const store = await fixture();
  t.after(store.dispose);
  const { traveller: a, other: b, owner, guest, draft, reserve, offer, date, selection: s } = store;
  const published = await owner("admin/publish", offer);
  const service = { ...s, id: published.id, source: "agency" };
  await t.test("Published listings show capacity but no internal evidence or customer details", async () => {
    const list = await guest("offers");
    assert.equal(list.offers[0].capacity, 2);
    assert.equal(list.offers[0].evidence, undefined);
    assert.equal((await guest("estimate", { selection: service })).quote.total, 120000);
    await guest("hold", {}, 401);
    await a("admin/dashboard", undefined, 403);
  });
  let confirmed;
  await t.test("Two customers selecting the same seat cannot both reserve it", async () => {
    const [x, y] = await Promise.all([draft(a, service), draft(b, service)]);
    const first = await a("hold", x);
    const second = await b("hold", y, 409);
    assert.match(second.error, /seat/i);
    assert.equal((await a("hold", x)).ref, first.ref);
    await b("detail", { ref: first.ref }, 404);
    assert.deepEqual((await guest("estimate", { selection: service })).taken, [1]);
    await b("hold", { ...y, travellers: { ...y.travellers, seats: [2] } });
    await guest("estimate", { selection: service }, 409);
    const pay = { ref: first.ref, amount: first.amount };
    await a("checkout", { ...pay, amount: 1 }, 409);
    assert.equal((await a("checkout", pay)).mode, "demo");
    assert.equal((await a("demo", { ...pay, outcome: "failure" })).status, "held");
    confirmed = await a("demo", { ...pay, outcome: "success" });
    assert.equal(confirmed.status, "confirmed");
    assert.equal((await a("demo", { ...pay, outcome: "success" })).paymentId, confirmed.paymentId);
    assert.equal((await owner("admin/dashboard")).totals.collected, 120000);
  });
  await t.test(
    "Expired holds free inventory, including after a restart. Paid reservations persist",
    async () => {
      store.advance(HOLD_MS + 1000);
      await store.restart();
      const after = await guest("estimate", { selection: service });
      assert.equal(after.remaining, 1);
      assert.deepEqual(after.taken, [1]);
      const expired = (await b("mine")).items[0];
      assert.equal(expired.status, "expired");
      await b("demo", { ref: expired.ref, amount: expired.amount, outcome: "success" }, 409);
      assert.equal((await a("detail", { ref: confirmed.ref })).payment, "paid");
    },
  );
  await t.test("Only the agency can fulfil, reply and approve full refunds", async () => {
    const { ref, amount } = confirmed;
    const u = await owner("admin/manage", {
      ref,
      updated: confirmed.updated,
      action: "fulfil",
      message: "Pickup at platform 3.",
    });
    assert.equal(u.fulfilment, "Pickup at platform 3.");
    await a("cancel", { ref, reason: "Changed dates" });
    await a("admin/refund", { ref, amount, confirm: true }, 403);
    const updated = (await owner("detail", { ref })).updated;
    await owner("admin/manage", {
      ref,
      updated,
      action: "decline",
      message: "Please confirm your new dates.",
    });
    assert.equal((await a("detail", { ref })).status, "confirmed");
    await a("cancel", { ref, reason: "No longer travelling" });
    const refund = await owner("admin/refund", { ref, amount, confirm: true });
    assert.equal(refund.payment, "refunded");
    assert.equal(refund.status, "cancelled");
    assert.equal((await owner("admin/refund", { ref, amount, confirm: true })).refundId, refund.refundId);
    assert.equal((await guest("estimate", { selection: service })).remaining, 2);
  });
  await t.test("Room nights share a pool across room types. Checkout day is exclusive", async () => {
    const stay = {
      source: "sample",
      kind: "hotels",
      id: "ht-3",
      date,
      end: dayAdd(date, 3),
      room: 0,
      rooms: 2,
      people: 4,
    };
    const x = await reserve(a, stay);
    assert.equal(x.amount, 4299 * 2 * 3 * 100);
    await b("estimate", { selection: { ...stay, room: 2, date: dayAdd(date, 1), rooms: 1 } }, 409);
    await b("estimate", { selection: { ...stay, date: dayAdd(date, 3), end: dayAdd(date, 4) } });
    await a("cancel", { ref: x.ref });
    await b("estimate", { selection: stay });
    await b("estimate", { selection: { ...stay, end: date } }, 400);
    await b("estimate", { selection: { ...stay, people: 8 } }, 400);
  });
  await t.test("Round trip capacity is atomic and totals cannot be edited in the browser", async () => {
    const flights = {
      source: "sample",
      kind: "flights",
      id: "fl-1",
      date,
      end: dayAdd(date, 3),
      returnId: "fl-1-return",
      people: 2,
      cabin: "Business",
    };
    const d = await draft(a, flights);
    const x = await a("hold", { ...d, total: 1 });
    assert.equal(x.amount, 4650 * 2 * 2 * 2.5 * 100);
    assert.equal(
      (
        await guest("estimate", {
          selection: { ...flights, id: "fl-1-return", date: flights.end, returnId: null },
        })
      ).remaining,
      12,
    );
    await b("estimate", { selection: { ...flights, returnId: "fl-6-return" } }, 400);
    await b("estimate", { selection: { ...flights, id: "fl-4" } }, 409);
    await a("cancel", { ref: x.ref });
  });
  await t.test("Quote version protects changed fares and paused listings", async () => {
    const x = await draft(a, s);
    const cat = await guest("/catalog");
    const bus = cat.schedules.buses[0];
    await owner("/admin/catalog", {
      kind: "buses",
      id: bus.id,
      revision: cat.revision,
      delay: 0,
      status: "On Time",
      note: "test",
      seatsLeft: bus.seatsLeft,
      fare: bus.fare + 50,
    });
    await a("hold", x, 409);
    const publicSale = (await guest("offers")).offers[0];
    await owner("admin/visibility", { id: service.id, active: false, updated: publicSale.updated });
    await a("estimate", { selection: service }, 409);
    assert.equal((await guest("offers")).offers.length, 0);
  });
  await t.test("Private quotes have one customer, party size, price and date", async () => {
    const { ref } = await a("/enquiries", { message: "Need a family holiday" });
    const { id } = await owner("admin/publish", {
      ...offer,
      kind: "journeys",
      days: 3,
      enquiry: ref,
      occupancy: 4,
    });
    const q = { kind: "journeys", source: "agency", id, date, people: 4 };
    assert.equal((await guest("offers")).offers.length, 0);
    assert.equal((await a("offers")).offers.length, 1);
    await b("estimate", { selection: q }, 404);
    const x = await reserve(a, q);
    assert.equal(x.amount, offer.price);
    await a("estimate", { selection: q }, 409);
    await a("cancel", { ref: x.ref });
  });
  await t.test("Cabs, trains and holidays are recalculated from current inventory", async () => {
    const cab = {
      source: "sample",
      kind: "cabs",
      id: "cab-1",
      date,
      time: "13:00",
      from: "New Delhi Airport (DEL)",
      to: "Chandigarh (City / Airport)",
      people: 3,
    };
    const cost = await a("estimate", { selection: cab });
    assert.equal(cost.quote.total, 100 * (399 + 11 * 250));
    await b("estimate", { selection: { ...cab, people: 5 } }, 400);
    const trip = await a("estimate", {
      selection: { source: "sample", kind: "journeys", id: "goa", date, people: 2 },
    });
    assert.equal(trip.quote.total, 100 * 3900 * 4 * 2);
    const train = await reserve(a, { source: "sample", kind: "trains", id: "tr-5", date, people: 1 });
    assert.equal(train.amount, 298000);
    await a("cancel", { ref: train.ref });
  });
  await t.test("Simultaneous holds never exceed the final unit", async () => {
    const { id } = await owner("admin/publish", { ...offer, capacity: 1 });
    const x = await draft(a, { ...service, id });
    const both = await Promise.all([
      a("hold", x, null),
      b("hold", { ...x, requestKey: crypto.randomUUID() }, null),
    ]);
    assert.equal(both.filter((v) => v.ref).length, 1);
    assert.equal(both.filter((v) => v.error).length, 1);
  });
});
