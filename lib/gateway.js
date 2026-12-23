"use strict";

// Server-only Razorpay adapter. The site never receives card numbers, PINs or CVVs.
const { createHmac, timingSafeEqual, createHash } = require("node:crypto");
const { check, InputError } = require("./validate");
const HOST = "https://api.razorpay.com/v1/";
const idPattern = {
  order: /^order_[A-Za-z0-9]{4,64}$/,
  pay: /^pay_[A-Za-z0-9]{4,64}$/,
  rfnd: /^rfnd_[A-Za-z0-9]{4,64}$/,
};
function validId(kind, value) {
  return typeof value === "string" && idPattern[kind].test(value);
}
function signatureMatches(value, actual, key) {
  if (typeof actual !== "string" || !/^[\da-f]{64}$/i.test(actual)) return false;
  const expected = createHmac("sha256", key).update(value).digest();
  return timingSafeEqual(expected, Buffer.from(actual, "hex"));
}
function paymentConfig(publicURL) {
  return {
    mode: process.env.FLYFATE_PAYMENTS || (publicURL ? "enquiry" : "demo"),
    account: process.env.RAZORPAY_ACCOUNT_ID,
    key: process.env.RAZORPAY_KEY_ID,
    secret: process.env.RAZORPAY_KEY_SECRET,
    webhook: process.env.RAZORPAY_WEBHOOK_SECRET,
  };
}
function createGateway(settings, publicURL, request = globalThis.fetch) {
  const { mode, key, secret, webhook, account } = settings;
  const links = mode === "links";
  const enabled = ["live", "test"].includes(mode);
  if (!["live", "test", "demo", "enquiry", "links"].includes(mode))
    throw new Error("Choose a supported FLYFATE_PAYMENTS mode.");
  if (
    links &&
    (!/^acc_[a-z0-9]{6,50}$/i.test(account || "") || typeof webhook !== "string" || webhook.length < 20)
  )
    throw Error(
      "Link payments require the merchant account ID and a separate webhook secret of at least 20 characters.",
    );
  if ((mode === "live" || links) && !/^https:\/\/[^/\s]+\/?$/.test(publicURL || ""))
    throw Error("Live payments require an HTTPS PUBLIC_URL origin.");
  if (enabled) {
    if (!key?.startsWith("rzp_" + mode + "_") || !secret || !webhook || secret === webhook)
      throw Error("Razorpay mode and credentials must match. Provide a separate webhook secret.");
  }
  const merchant =
    enabled || links
      ? createHash("sha256")
          .update(links ? account : key)
          .digest("hex")
      : mode;
  async function call(endpoint, post, headers = {}) {
    check(enabled, "Online checkout is unavailable.", 409);
    let response, body;
    try {
      response = await request(HOST + endpoint, {
        method: post ? "POST" : "GET",
        headers: {
          Authorization: "Basic " + Buffer.from(key + ":" + secret).toString("base64"),
          "Content-Type": "application/json",
          ...headers,
        },
        body: post ? JSON.stringify(post) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) body = await response.json();
    } catch {
      throw new InputError(
        "Could not verify the payment provider response. Check the booking status before trying again.",
        503,
      );
    }
    check(
      response.ok && body && typeof body === "object",
      "The payment provider could not complete the request. Check status or contact Flyfate.",
      502,
    );
    return body;
  }
  async function createOrder(ref, amount) {
    const order = await call("orders", {
      amount,
      currency: "INR",
      receipt: ref,
      partial_payment: false,
      notes: { booking: ref },
    });
    check(
      validId("order", order.id) &&
        order.amount === amount &&
        order.currency === "INR" &&
        order.receipt === ref &&
        order.status === "created",
      "The provider did not return a matching order.",
      502,
    );
    return order.id;
  }
  function verifyCallback(order, fields) {
    check(
      enabled &&
        validId("order", order) &&
        fields.razorpay_order_id === order &&
        validId("pay", fields.razorpay_payment_id) &&
        signatureMatches(order + "|" + fields.razorpay_payment_id, fields.razorpay_signature, secret),
      "Payment confirmation could not be verified. Refresh the booking to check its status.",
      400,
    );
    return fields.razorpay_payment_id;
  }
  function parseWebhook(raw, signature) {
    check(
      (enabled || links) && signatureMatches(raw, signature, webhook),
      "Notification could not be verified.",
      400,
    );
    let message;
    try {
      message = JSON.parse(raw.toString("utf8"));
    } catch {
      throw new InputError("Invalid notification.");
    }
    check(message?.event && message?.payload, "Missing event details.");
    const pay = message.payload.payment?.entity,
      refund = message.payload.refund?.entity;
    if (links) {
      check(message.account_id === account, "Unexpected merchant.", 403);
      const link = message.payload.payment_link?.entity;
      if (
        [
          "payment_link.paid",
          "payment_link.cancelled",
          "payment_link.expired",
          "payment_link.partially_paid",
        ].includes(message.event)
      ) {
        check(
          /^plink_[a-zA-Z0-9]{4,64}$/.test(link?.id || "") && typeof link?.short_url === "string",
          "Missing payment link information.",
        );
        return { event: message.event, link, pay, order: message.payload.order?.entity };
      }
      if (["refund.processed", "refund.failed", "refund.created"].includes(message.event)) {
        check(
          validId("pay", refund?.payment_id) && validId("rfnd", refund?.id),
          "Invalid refund notification.",
        );
        return { event: message.event, refund };
      }
      return null;
    }
    if (["refund.processed", "refund.failed", "refund.created"].includes(message.event)) {
      check(
        validId("pay", refund?.payment_id) && validId("rfnd", refund?.id),
        "Invalid refund notification.",
      );
      return { event: message.event, payment: refund.payment_id, refund: refund.id };
    }
    if (
      ["order.paid", "payment.captured", "payment.failed", "payment.authorized", "payment.refunded"].includes(
        message.event,
      )
    ) {
      if (!pay?.order_id) return null;
      check(validId("order", pay.order_id) && validId("pay", pay.id), "Invalid payment notification.");
      return { event: message.event, order: pay.order_id, payment: pay.id };
    }
    return null;
  }
  async function paymentById(payment) {
    check(validId("pay", payment), "Unknown payment reference.");
    const p = await call("payments/" + payment);
    check(p.id === payment && validId("order", p.order_id), "Inconsistent payment reference.", 502);
    return p;
  }
  async function orderPayments(order) {
    check(validId("order", order), "No payment order yet.");
    const body = await call("orders/" + order + "/payments");
    check(
      Array.isArray(body.items) && body.items.every((p) => validId("pay", p.id) && p.order_id === order),
      "Inconsistent payment list.",
      502,
    );
    return body.items;
  }
  async function paymentRefunds(payment) {
    check(validId("pay", payment), "Unknown payment reference.");
    const result = await call("payments/" + payment + "/refunds");
    check(
      Array.isArray(result.items) &&
        result.items.every((r) => validId("rfnd", r.id) && r.payment_id === payment),
      "Inconsistent refund list.",
      502,
    );
    return result.items;
  }
  async function refund(payment, amount, key) {
    check(validId("pay", payment), "Unknown payment reference.");
    return call(
      "payments/" + payment + "/refund",
      { amount, receipt: key, speed: "normal" },
      { "X-Refund-Idempotency": key },
    );
  }
  async function refundById(id) {
    check(validId("rfnd", id), "Unknown refund reference.");
    const item = await call("refunds/" + id);
    check(item.id === id, "Inconsistent refund reference.", 502);
    return item;
  }
  return {
    mode,
    enabled,
    merchant,
    links,
    key: enabled ? key : undefined,
    createOrder,
    verifyCallback,
    parseWebhook,
    paymentById,
    orderPayments,
    paymentRefunds,
    refund,
    refundById,
  };
}
module.exports = { createGateway, paymentConfig, validId };
