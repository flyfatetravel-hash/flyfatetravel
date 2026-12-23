"use strict";
const { fixture } = require("./fixture");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createGateway } = require("../lib/gateway");
const { HOLD_MS } = require("../lib/inventory");
const { simulator } = require("./provider");
test("Merchant configuration fails closed", () => {
  assert.throws(() => createGateway({ mode: "test" }));
  assert.throws(() => createGateway(simulator("test").settings.key));
  assert.throws(() => createGateway(simulator("live").settings, "http://localhost:3210"));
  assert.throws(() =>
    createGateway({ ...simulator("test").settings, mode: "live" }, "https://shop.example.org"),
  );
});
test("Enquiry-only mode offers no checkout", async (t) => {
  const shop = await fixture({ paymentOptions: { mode: "enquiry" } });
  t.after(shop.dispose);
  await shop.guest("estimate", { selection: shop.selection }, 409);
  await shop.owner("admin/publish", shop.offer, 409);
});
test("Provider contract with local responses only", async (t) => {
  const mock = simulator();
  const shop = await fixture({ paymentOptions: mock.settings, gatewayFetch: mock.gatewayFetch });
  t.after(shop.dispose);
  const { traveller, owner, guest, reserve, other } = shop;
  const sale = await reserve(traveller);
  const { ref, amount } = sale;
  let order;
  await t.test("Order is server-priced, reused across retries and belongs to a single account", async () => {
    await other("checkout", { ref, amount }, 404);
    await traveller("demo", { ref, amount, outcome: "success" }, 403);
    order = await traveller("checkout", { ref, amount });
    const retry = await traveller("checkout", { ref, amount });
    assert.equal(mock.orders.length, 1);
    assert.equal(mock.orders[0].amount, sale.amount);
    assert.equal(mock.orders[0].receipt, ref);
    assert.equal(order.order, retry.order);
    assert.equal(order.key, mock.settings.key);
    assert.ok(!JSON.stringify(order).includes(mock.settings.secret));
  });
  const p = mock.pay(order, "authorized");
  await t.test("Authorised alone is not paid. A verified capture confirms once", async () => {
    const callback = mock.callback(p);
    const provisional = await traveller("verify", { ref, ...callback });
    assert.equal(provisional.status, "held");
    assert.equal(provisional.canPay, false);
    await traveller("checkout", { ref, amount }, 409);
    await traveller("cancel", { ref }, 409);
    p.status = "captured";
    p.captured = true;
    const verified = await traveller("verify", { ref, ...callback });
    assert.equal(verified.status, "confirmed");
    assert.equal(verified.payment, "paid");
    await mock.webhook(shop.base(), "payment.captured", p);
    await mock.webhook(shop.base(), "payment.captured", p);
    await mock.webhook(shop.base(), "order.paid", p);
    const reread = await traveller("detail", { ref });
    assert.equal(reread.timeline.filter((e) => e.description.includes("verified")).length, 1);
  });
  await t.test("When a provider response is lost, refund retries keep the same receipt", async () => {
    await traveller("cancel", { ref, reason: "Test cancellation" });
    const body = { ref, amount, confirm: true, current: shop.password };
    mock.disconnect();
    await owner("admin/refund", body, 503);
    assert.equal((await traveller("detail", { ref })).payment, "refund_pending");
    const r = await owner("admin/refund", body);
    assert.equal(r.payment, "refund_pending");
    assert.equal(mock.refunds.length, 1);
    const refund = mock.refunds[0];
    refund.status = "processed";
    await mock.webhook(shop.base(), "refund.processed", refund);
    const after = await traveller("detail", { ref });
    assert.equal(after.payment, "refunded");
    assert.equal(after.status, "cancelled");
    await mock.webhook(shop.base(), "order.paid", p);
    assert.equal((await owner("admin/dashboard")).totals.refunded, amount);
  });
  await t.test("Closed checkout reconciles via the gateway after reload", async () => {
    const sale = await reserve(traveller);
    const order = await traveller("checkout", { ref: sale.ref, amount: sale.amount });
    mock.pay(order);
    await shop.restart();
    const res = await traveller("reconcile", { ref: sale.ref });
    assert.equal(res.status, "confirmed");
  });
  await t.test("Late capture never reclaims a seat sold to another account", async () => {
    const held = await reserve(traveller, shop.selection, 2);
    const order = await traveller("checkout", { ref: held.ref, amount: held.amount });
    shop.advance(HOLD_MS + 1);
    const competing = await reserve(other, shop.selection, 2);
    const payment = mock.pay(order);
    await mock.webhook(shop.base(), "payment.captured", payment);
    const late = await traveller("detail", { ref: held.ref });
    assert.equal(late.status, "expired");
    assert.equal(late.payment, "review");
    assert.equal((await other("detail", { ref: competing.ref })).status, "held");
    assert.equal((await owner("admin/dashboard")).totals.pending, 1);
    const after = await guest("estimate", { selection: shop.selection });
    assert.equal(after.taken.filter((n) => n === 2).length, 1);
  });
  await t.test("A mismatch in the settlement total is not a paid reservation", async () => {
    const held = await reserve(traveller, shop.selection, 3);
    const order = await traveller("checkout", { ref: held.ref, amount: held.amount });
    const p = mock.pay(order);
    p.amount = 100;
    await traveller("verify", { ref: held.ref, ...mock.callback(p) }, 409);
    assert.equal((await traveller("detail", { ref: held.ref })).payment, "pending");
  });
});
test("Live-mode business rules under a fake provider and HTTPS origin", async () => {
  const { makeQuote } = require("../lib/inventory");
  const data = require("../data");
  const sample = { source: "sample", kind: "flights", date: "2027-03-10", people: 1, id: "fl-1" };
  assert.throws(() => makeQuote({ selection: sample, mode: "live", data }), /cannot accept live/);
  const privateOffer = {
    kind: "hotels",
    privateSale: true,
    id: "sample",
    first: sample.date,
    last: sample.date,
    active: true,
    time: "13:00",
    title: "Prearranged stay",
    to: "Goa",
    occupancy: 2,
    capacity: 1,
    price: 550000,
  };
  const result = makeQuote({
    selection: { ...sample, source: "agency", id: "sample", kind: "hotels", people: 2 },
    mode: "live",
    data,
    offer: privateOffer,
    now: Date.parse("2027-02-15"),
  });
  assert.equal(result.quote.total, 550000);
});
