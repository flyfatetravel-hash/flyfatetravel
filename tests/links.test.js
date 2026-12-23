"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomUUID } = require("node:crypto");
const { fixture } = require("./fixture");
const { HOLD_MS } = require("../lib/inventory");
const { createGateway } = require("../lib/gateway");
const publicURL = "https://flyfate.example.test";
const paymentOptions = { mode: "links", account: "acc_LocalFixture", webhook: randomUUID() };
test("Hosted private links require a merchant, an HTTPS deployment and webhook secret", () => {
  assert.throws(() => createGateway(paymentOptions, "http://example.test"));
  assert.throws(() => createGateway({ mode: "links", account: paymentOptions.account }, publicURL));
  assert.throws(() => createGateway({ mode: "links", webhook: paymentOptions.webhook }, publicURL));
  assert.ok(createGateway(paymentOptions, publicURL).links);
});
test("Hosted links confirm a unique signed-in, privately quoted reservation with no external requests", async (t) => {
  const s = await fixture({
    publicURL,
    paymentOptions,
    gatewayFetch: () => {
      throw Error("No gateway API allowed.");
    },
  });
  t.after(s.dispose);
  const { traveller, owner, other, guest } = s;
  const url = "https://rzp.io/rzp/Example";
  const offer = { ...s.offer, linkUrl: url, linkAttest: true, current: s.password, occupancy: 1 };
  const time = () => randomUUID().replaceAll("-", "");
  const post = async (event, payload, expected = 200, account = paymentOptions.account) => {
    const raw = JSON.stringify({ account_id: account, event, payload });
    const headers = {
      "content-type": "application/json",
      "x-razorpay-event-id": event + "-" + time(),
      "x-razorpay-signature": createHmac("sha256", paymentOptions.webhook).update(raw).digest("hex"),
    };
    const r = await s.localFetch("/api/razorpay/webhook", { method: "POST", headers, body: raw });
    assert.equal(r.status, expected);
  };
  await owner("admin/publish", offer, 400);
  await traveller("estimate", { selection: s.selection }, 409);
  const { ref: enquiry } = await traveller("/enquiries", { message: "Private holiday for one." });
  await owner("admin/publish", { ...offer, enquiry, linkUrl: "https://example.test/pay" }, 400);
  await owner("admin/publish", { ...offer, enquiry, current: "wrong" }, 403);
  async function issue(enquiry, linkUrl) {
    const { id } = await owner("admin/publish", { ...offer, enquiry, linkUrl });
    assert.ok(!JSON.stringify(await traveller("offers")).includes(linkUrl));
    const selection = { ...s.selection, source: "agency", id };
    await other("estimate", { selection }, 404);
    const { ref, amount } = await s.reserve(traveller, selection);
    await other("checkout", { ref, amount }, 404);
    assert.equal((await traveller("checkout", { ref, amount })).link, linkUrl);
    assert.equal((await traveller("checkout", { ref, amount })).link, linkUrl);
    const order = {
      id: "order_" + time(),
      status: "paid",
      amount,
      amount_due: 0,
      amount_paid: amount,
      currency: "INR",
    };
    const payment = {
      id: "pay_" + time(),
      amount,
      currency: "INR",
      captured: true,
      status: "captured",
      order_id: order.id,
    };
    const link = {
      id: "plink_" + time(),
      short_url: linkUrl,
      order_id: order.id,
      accept_partial: false,
      reference_id: enquiry,
      currency: "INR",
      amount,
      amount_paid: amount,
      status: "paid",
    };
    return {
      payload: { order: { entity: order }, payment: { entity: payment }, payment_link: { entity: link } },
      ref,
      amount,
      link,
      payment,
    };
  }
  const sale = await issue(enquiry, url);
  const { ref, amount, payload } = sale;
  assert.equal((await guest("offers")).offers.length, 0);
  assert.equal((await traveller("offers")).offers.length, 0);
  await owner("admin/publish", { ...offer, enquiry }, 409);
  await traveller("demo", { ref, amount, outcome: "success" }, 403);
  await post("payment_link.paid", payload, 403, "acc_Another");
  assert.equal((await traveller("detail", { ref })).payment, "pending");
  await post("payment_link.paid", payload);
  await post("payment_link.paid", payload);
  assert.equal((await traveller("detail", { ref })).status, "confirmed");
  await traveller("cancel", { ref, reason: "Cancel this booking please." });
  await owner("admin/refund", { ref, amount, confirm: true, current: s.password }, 409);
  const refund = {
    entity: {
      amount,
      currency: "INR",
      id: "rfnd_" + time(),
      status: "processed",
      payment_id: sale.payment.id,
    },
  };
  await post("refund.processed", { refund });
  await post("refund.processed", { refund });
  assert.equal((await traveller("detail", { ref })).payment, "refunded");
  const next = async () => {
    const { ref } = await traveller("/enquiries", { message: "Another private holiday." });
    return issue(ref, url + time());
  };
  const wrong = await next();
  wrong.link.amount_paid -= 1;
  await post("payment_link.paid", wrong.payload);
  assert.equal((await traveller("detail", { ref: wrong.ref })).payment, "review");
  const late = await next();
  s.advance(HOLD_MS + 1);
  await post("payment_link.paid", late.payload);
  const item = await traveller("detail", { ref: late.ref });
  assert.equal(item.payment, "review");
  assert.equal(item.status, "expired");
  const reversed = await next();
  refund.entity.payment_id = reversed.payment.id;
  refund.entity.id = "rfnd_" + time();
  await post("refund.processed", { refund });
  await post("payment_link.paid", reversed.payload);
  assert.equal((await traveller("detail", { ref: reversed.ref })).payment, "refunded");
});
