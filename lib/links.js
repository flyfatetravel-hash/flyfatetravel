"use strict";
// Optional hosted links for privately quoted inventory. No API credentials are used.
// A customer redirect is never proof of payment. Only authenticated provider webhooks
// are accepted here, for the single merchant and the exact issued URL and reference.
const { check, str } = require("./validate");
const { validId } = require("./gateway");
function createLinks({ get, run, db, all, now, provider, event, recordCapture, recordRefund, transaction }) {
  db.exec(`CREATE TABLE IF NOT EXISTS quote_links(
    offer TEXT PRIMARY KEY REFERENCES offers(id) ON DELETE CASCADE,
    url TEXT UNIQUE NOT NULL, merchant TEXT NOT NULL,
    booking TEXT UNIQUE REFERENCES bookings(ref) ON DELETE RESTRICT,
    link_id TEXT UNIQUE
  );
  CREATE TABLE IF NOT EXISTS early_link_refunds(
    merchant TEXT NOT NULL, refund_id TEXT PRIMARY KEY, payment_id TEXT NOT NULL, 
    amount INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL
  );`);
  const known = (offer) =>
    get("SELECT * FROM quote_links WHERE offer=? AND merchant=?", offer, provider.merchant);
  function register(offer, body) {
    const url = str(body.linkUrl, 130);
    check(
      /^https:\/\/rzp\.io\/rzp\/[A-Za-z0-9_-]{4,64}$/.test(url),
      "Use the standard Razorpay short link from the agency dashboard.",
    );
    check(body.linkAttest === true, "Verify the merchant, amount, reference and expiry first.");
    check(
      !get("SELECT offer FROM quote_links WHERE url=?", url),
      "This link has already been assigned.",
      409,
    );
    run("INSERT INTO quote_links(offer,url,merchant) VALUES(?,?,?)", offer, url, provider.merchant);
  }
  function available(offer) {
    const row = known(offer);
    return row && !row.booking;
  }
  function checkout(b) {
    return transaction(() => {
      const row = known(b.offer_id);
      check(row && (!row.booking || row.booking === b.ref), "Ask the agency for a new payment link.", 409);
      if (!row.booking) {
        run("UPDATE quote_links SET booking=? WHERE offer=?", b.ref, b.offer_id);
        // Once shown, a link stays bound to this reference even if the hold expires.
        run("UPDATE offers SET active=0,updated=? WHERE id=?", now(), b.offer_id);
        event(
          b.ref,
          "Flyfate",
          "Payment link opened. Check the merchant and amount on Razorpay before paying.",
          "link-opened",
        );
      }
      return { mode: "links", ref: b.ref, amount: b.amount, link: row.url };
    });
  }
  function onRefund(r) {
    check(
      r.currency === "INR" &&
        Number.isSafeInteger(r.amount) &&
        r.amount > 0 &&
        ["pending", "processed", "failed"].includes(r.status),
      "Invalid refund details.",
    );
    const b = get(
      "SELECT * FROM bookings WHERE mode='links' AND merchant=? AND payment_id=?",
      provider.merchant,
      r.payment_id,
    );
    if (!b) {
      // Save only minimal matching fields if this signed notification arrives ahead of capture.
      run("DELETE FROM early_link_refunds WHERE created<?", now() - 7 * 86400000);
      const prior = get("SELECT status FROM early_link_refunds WHERE refund_id=?", r.id);
      if (prior?.status !== "processed" && !(prior?.status === "failed" && r.status === "pending")) {
        run(
          "INSERT OR REPLACE INTO early_link_refunds VALUES(?,?,?,?,?,?)",
          provider.merchant,
          r.id,
          r.payment_id,
          r.amount,
          r.status,
          now(),
        );
      }
      return;
    }
    recordRefund(b, r);
  }
  function webhook(message, key) {
    return transaction(() => {
      const { link, pay, order, refund } = message;
      if (refund) return onRefund(refund);
      const row = get(
        "SELECT l.*,o.enquiry FROM quote_links l JOIN offers o ON o.id=l.offer WHERE l.url=? AND l.merchant=?",
        link.short_url,
        provider.merchant,
      );
      if (!row) return;
      const ended = ["payment_link.cancelled", "payment_link.expired"].includes(message.event);
      if (ended) run("UPDATE offers SET active=0,updated=? WHERE id=?", now(), row.offer);
      if (!row.booking) return;
      const read = () => get("SELECT * FROM bookings WHERE ref=?", row.booking);
      const b = read();
      check(
        b &&
          b.merchant === provider.merchant &&
          b.mode === "links" &&
          (!row.link_id || row.link_id === link.id),
        "Unknown link assignment.",
        409,
      );
      if (
        !run(
          "INSERT OR IGNORE INTO provider_events(event_id,ref,name,created) VALUES(?,?,?,?)",
          key,
          b.ref,
          message.event,
          now(),
        ).changes
      )
        return;
      if (ended) {
        if (b.status === "held" && b.pay_status === "pending") {
          run("UPDATE bookings SET status='cancelled',updated=? WHERE ref=?", now(), b.ref);
          event(
            b.ref,
            "Razorpay",
            "Payment link expired or was cancelled. Contact the agency for a new quote.",
            "link-ended",
          );
        }
        return;
      }
      const valid =
        message.event === "payment_link.paid" &&
        link.status === "paid" &&
        link.reference_id === row.enquiry &&
        link.accept_partial === false &&
        link.amount === b.amount &&
        link.amount_paid === b.amount &&
        link.currency === "INR" &&
        validId("order", order?.id) &&
        order.status === "paid" &&
        order.amount === b.amount &&
        order.amount_paid === b.amount &&
        order.amount_due === 0 &&
        order.currency === "INR" &&
        link.order_id === order.id &&
        validId("pay", pay?.id) &&
        pay.order_id === order.id &&
        pay.amount === b.amount &&
        pay.currency === "INR" &&
        pay.captured === true &&
        pay.status === "captured" &&
        (!b.order_id || b.order_id === order.id);
      if (!valid) {
        if (!b.payment_id) {
          run("UPDATE bookings SET pay_status='review',updated=? WHERE ref=?", now(), b.ref);
          event(
            b.ref,
            "Flyfate",
            "The payment link details require review by the agency. Do not pay again.",
            "link-mismatch",
          );
        }
        return;
      }
      run("UPDATE quote_links SET link_id=? WHERE offer=?", link.id, row.offer);
      run("UPDATE bookings SET order_id=? WHERE ref=?", order.id, b.ref);
      recordCapture(read(), pay);
      const waiting = all(
        "SELECT * FROM early_link_refunds WHERE merchant=? AND payment_id=?",
        provider.merchant,
        pay.id,
      );
      for (const item of waiting) {
        recordRefund(read(), {
          id: item.refund_id,
          payment_id: pay.id,
          amount: item.amount,
          status: item.status,
          currency: "INR",
        });
        run("DELETE FROM early_link_refunds WHERE refund_id=?", item.refund_id);
      }
    });
  }
  return { available, register, checkout, webhook };
}
module.exports = { createLinks };
