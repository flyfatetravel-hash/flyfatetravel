"use strict";
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const sign = (data, key) => crypto.createHmac("sha256", key).update(data).digest("hex");
const uid = () => crypto.randomBytes(8).toString("hex");
function simulator(mode = "test") {
  const settings = { mode, key: "rzp_" + mode + "_" + uid(), secret: uid(), webhook: uid() };
  const orders = [],
    payments = [],
    refunds = [];
  const json = (value) => new Response(JSON.stringify(value), { status: value ? 200 : 404 });
  let lost = false;
  async function gatewayFetch(url, options) {
    assert.equal(new URL(url).origin, "https://api.razorpay.com");
    const [target, id, action] = new URL(url).pathname.slice(4).split("/");
    const body = options.body ? JSON.parse(options.body) : {};
    if (target === "orders" && options.method === "POST") {
      assert.equal(body.partial_payment, false);
      assert.equal(body.currency, "INR");
      const order = { ...body, id: "order_" + uid(), status: "created" };
      orders.push(order);
      return json(order);
    }
    if (target === "orders" && action === "payments")
      return json({ items: payments.filter((p) => p.order_id === id) });
    if (target === "payments" && !action) return json(payments.find((p) => p.id === id));
    if (target === "payments" && action === "refunds")
      return json({ items: refunds.filter((r) => r.payment_id === id) });
    if (target === "payments" && action === "refund") {
      assert.equal(body.receipt, options.headers["X-Refund-Idempotency"]);
      let refund = refunds.find((p) => p.receipt === body.receipt);
      if (!refund) {
        refund = { id: "rfnd_" + uid(), status: "pending", currency: "INR", payment_id: id, ...body };
        refunds.push(refund);
      }
      if (lost) {
        lost = false;
        throw Error("Simulated connection loss");
      }
      return json(refund);
    }
    if (target === "refunds") return json(refunds.find((r) => r.id === id));
    throw Error("Unexpected provider request");
  }
  function pay(order, status = "captured") {
    const payment = {
      order_id: order.order,
      id: "pay_" + uid(),
      currency: "INR",
      status,
      captured: status === "captured",
      amount: order.amount,
    };
    payments.push(payment);
    return payment;
  }
  function callback(payment) {
    return {
      razorpay_order_id: payment.order_id,
      razorpay_payment_id: payment.id,
      razorpay_signature: sign(payment.order_id + "|" + payment.id, settings.secret),
    };
  }
  async function webhook(base, event, entity, expected = 200) {
    const field = event.startsWith("refund.") ? "refund" : "payment";
    const data = JSON.stringify({ event, payload: { [field]: { entity } } });
    const result = await fetch(base + "/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": sign(data, settings.webhook),
        "x-razorpay-event-id": entity.id + event,
      },
      body: data,
    });
    assert.equal(result.status, expected);
  }
  return {
    settings,
    gatewayFetch,
    pay,
    webhook,
    callback,
    orders,
    payments,
    refunds,
    disconnect: () => (lost = true),
  };
}
module.exports = { simulator };
