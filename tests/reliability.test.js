"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { fixture } = require("./fixture");
const { simulator } = require("./provider");
const { dayAdd } = require("../lib/inventory");

test("The same traveller retrying on another device reuses an unpaid identical hold", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const second = s.client();
  await second("/login", { email: s.first.email, password: s.password });
  const selection = { ...s.selection, kind: "flights", id: "fl-1" };
  const draft = await s.draft(s.traveller, selection);
  const [a, b] = await Promise.all([
    s.traveller("hold", draft),
    second("hold", { ...draft, requestKey: randomUUID() }),
  ]);
  assert.equal(a.ref, b.ref);
  assert.equal((await second("mine")).items.length, 1);
  assert.equal((await s.traveller("estimate", { selection })).existingRef, a.ref);
  assert.equal((await s.other("estimate", { selection })).existingRef, undefined);
  assert.equal((await s.owner("detail", { ref: a.ref })).own, false);
  assert.equal((await second("detail", { ref: a.ref })).own, true);
  await second("cancel", { ref: a.ref });
  assert.equal((await s.traveller("estimate", { selection })).existingRef, undefined);
});
test("Visible batch prices match checkout and never expose other travellers", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const selected = s.selection;
  const stay = {
    kind: "hotels",
    id: "ht-1",
    room: 1,
    date: s.date,
    end: dayAdd(s.date, 2),
    rooms: 1,
    people: 2,
    source: "sample",
  };
  const { results } = await s.guest("availability", {
    selections: [selected, stay, { ...selected, date: "2024-02-30" }, null],
  });
  assert.equal(results[1].total, (await s.guest("estimate", { selection: stay })).quote.total);
  assert.ok(results[2].error && results[3].error);
  await s.reserve(s.traveller);
  const latest = await s.guest("availability", { selections: [selected] });
  assert.equal(latest.results[0].remaining, results[0].remaining - 1);
  assert.ok(!JSON.stringify(latest).includes(s.first.email));
  await s.guest("availability", { selections: Array(33).fill(selected) }, 400);
});
test("Paid checkout with a closed browser is recovered without another charge or a webhook", async (t) => {
  const mock = simulator();
  const s = await fixture({
    paymentOptions: mock.settings,
    gatewayFetch: mock.gatewayFetch,
    paymentCheckMs: 50,
  });
  t.after(s.dispose);
  const sale = await s.reserve(s.traveller);
  const { ref, amount } = sale;
  const order = await s.traveller("checkout", { ref, amount });
  mock.pay(order);
  s.advance(20000);
  for (let i = 0; i < 50; i++) {
    await wait(50);
    if ((await s.traveller("detail", { ref })).payment === "paid") break;
  }
  assert.equal((await s.traveller("detail", { ref })).status, "confirmed");
  await s.traveller("checkout", { ref, amount }, 409);
  assert.equal(mock.orders.length, 1);
});
test("Out-of-band full refunds and partial refund review", async (t) => {
  const mock = simulator();
  const s = await fixture({ paymentOptions: mock.settings, gatewayFetch: mock.gatewayFetch });
  t.after(s.dispose);
  for (let seat = 1; seat <= 2; seat++) {
    const { ref, amount } = await s.reserve(s.traveller, s.selection, seat);
    const p = mock.pay(await s.traveller("checkout", { ref, amount }));
    await s.traveller("verify", { ref, ...mock.callback(p) });
    const external = {
      id: "rfnd_external" + seat,
      payment_id: p.id,
      status: "processed",
      currency: "INR",
      amount: seat === 1 ? amount : amount / 2,
    };
    mock.refunds.push(external);
    p.amount_refunded = external.amount;
    await mock.webhook(s.base(), "payment.refunded", p);
    assert.equal((await s.traveller("detail", { ref })).payment, "review");
    const current = await s.traveller("reconcile", { ref });
    assert.equal(current.payment, seat === 1 ? "refunded" : "review");
    await s.owner("admin/refund", { ref, current: s.password, confirm: true, amount });
    assert.equal(mock.refunds.length, seat);
  }
});
test("A second checkout first recovers the previous provider result", async (t) => {
  const mock = simulator();
  const s = await fixture({ paymentOptions: mock.settings, gatewayFetch: mock.gatewayFetch });
  t.after(s.dispose);
  const { ref, amount } = await s.reserve(s.traveller);
  mock.pay(await s.traveller("checkout", { ref, amount }));
  await s.traveller("checkout", { ref, amount }, 409);
  assert.equal((await s.traveller("detail", { ref })).payment, "paid");
  assert.equal(mock.orders.length, 1);
});

test("Booking updates follow the right accounts and read state survives restart", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const { traveller, other, owner, guest } = s;
  const { ref } = await traveller("/enquiries", { message: "Need a private booking." });
  const agencyFeed = await owner("updates");
  assert.equal(agencyFeed.items[0].target, ref);
  const list = await owner("/admin/inbox");
  await owner("/admin/reply", {
    id: ref,
    status: "Quoted",
    response: "Please see the quote.",
    updated: list.items[0].updated,
  });
  const published = await owner("admin/publish", { ...s.offer, enquiry: ref, occupancy: 1 });
  const feed = await traveller("updates");
  assert.equal(feed.unread, 2);
  assert.equal(feed.items.find((e) => e.type === "offer").target, published.id);
  assert.equal((await other("updates")).items.length, 0);
  await guest("updates", undefined, 401);
  await traveller("seen", { at: feed.items[0].at });
  await s.restart();
  assert.equal((await traveller("offers")).unread, 0);
  const sale = await s.reserve(traveller);
  await traveller("demo", { ref: sale.ref, amount: sale.amount, outcome: "success" });
  const next = await traveller("updates");
  assert.ok(next.unread >= 1);
  assert.ok((await owner("updates")).items.find((e) => e.target === sale.ref));
  assert.equal((await other("updates")).unread, 0);
});
