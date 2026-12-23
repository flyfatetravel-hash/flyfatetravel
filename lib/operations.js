"use strict";
const { check, str, number, choice } = require("./validate");
const { dateKey, dateDiff, dayAdd, atIST, HOLD_MS, istToday } = require("./inventory");

function createOperations({
  db,
  get,
  all,
  run,
  transaction,
  mode,
  now,
  activeHold,
  packOffer,
  fetchOffer,
  event,
}) {
  db.exec(`CREATE TABLE IF NOT EXISTS day_rates(
   id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE, day TEXT NOT NULL, price INTEGER, capacity INTEGER, closed INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(id,day)
 );
 CREATE TABLE IF NOT EXISTS service_notices(
   offer TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,day TEXT NOT NULL,
   state TEXT NOT NULL,message TEXT NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(offer,day)
 );
 CREATE INDEX IF NOT EXISTS service_day ON service_notices(day);
 CREATE TABLE IF NOT EXISTS inventory_log(
   id INTEGER PRIMARY KEY, offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE, created INTEGER NOT NULL,
   first TEXT NOT NULL,last TEXT NOT NULL, action TEXT NOT NULL,details TEXT NOT NULL
 );`);
  function rates(offer, day) {
    const row = get("SELECT * FROM day_rates WHERE id=? AND day=?", offer.id, day);
    return {
      price: row?.price ?? offer.price,
      capacity: row?.capacity ?? offer.capacity,
      closed: !!row?.closed,
      adjusted: !!row,
    };
  }
  function agencyOffer(id) {
    const row = get("SELECT * FROM offers WHERE mode=? AND id=?", mode, str(id, 50));
    check(row, "Listing not found.", 404);
    return packOffer(row, true);
  }
  function dateRange(body, limit = 31) {
    const first = dateKey(body.first),
      last = dateKey(body.last || first);
    const diff = dateDiff(first, last);
    check(diff >= 0 && diff < limit, "Use a range of up to " + limit + " days.");
    return Array.from({ length: diff + 1 }, (_, i) => dayAdd(first, i));
  }
  function resource(offer) {
    return "agency:" + offer.kind + ":" + offer.id;
  }
  function sales(offer, first, last) {
    const rows = all(
      `SELECT a.day,a.qty,a.seats,b.status FROM allocations a JOIN bookings b ON b.ref=a.ref
     WHERE a.resource=? AND a.day BETWEEN ? AND ? AND b.mode=? AND ${activeHold}`,
      resource(offer),
      first,
      last,
      mode,
      now(),
    );
    const totals = new Map();
    for (const r of rows) {
      const entry = totals.get(r.day) || { held: 0, sold: 0, highest: 0 };
      if (r.status === "held") entry.held += r.qty;
      else entry.sold += r.qty;
      entry.highest = Math.max(entry.highest, ...JSON.parse(r.seats));
      totals.set(r.day, entry);
    }
    return totals;
  }
  function calendar(user, body, admin = false) {
    const o = admin ? agencyOffer(body.id) : fetchOffer(body.id, user);
    check(admin || o.active, "Listing unavailable.", 404);
    const dates = dateRange(body, 42);
    const rows = sales(o, dates[0], dates.at(-1));
    const days = dates.map((day) => {
      const r = rates(o, day);
      const valid = day >= o.first && day <= o.last;
      const { held = 0, sold = 0 } = rows.get(day) || {};
      const available = Math.max(0, r.capacity - held - sold);
      const open = valid && o.active && !r.closed && atIST(day, o.time) > now() + HOLD_MS;
      const publicDay = { day, valid, open, price: r.price, remaining: open ? available : 0 };
      return admin ? { ...publicDay, ...r, held, sold, available } : publicDay;
    });
    const history = admin
      ? all(
          "SELECT created,first,last,action,details FROM inventory_log WHERE offer_id=? ORDER BY id DESC LIMIT 12",
          o.id,
        )
      : undefined;
    return { days, serverTime: now(), ...(admin ? { offer: o, history } : {}) };
  }
  function adjust(body) {
    return transaction(() => {
      const o = agencyOffer(body.id);
      check(!o.privateSale, "Private quotes have fixed terms. Pause and replace the quote instead.", 409);
      check(o.updated === body.updated, "The listing changed. Reload the calendar before updating.", 409);
      const days = dateRange(body, 366);
      const first = days[0],
        last = days.at(-1);
      check(
        first >= o.first && last <= o.last && first >= istToday(now()),
        "Select current or future dates within the listing.",
      );
      check(["set", "close", "open", "reset"].includes(body.action), "Choose a calendar action.");
      const adjusting = body.action === "set";
      const capacity = adjusting && body.capacity != null ? number(body.capacity, o.capacity) : null;
      const price = adjusting && body.price != null ? number(body.price, 100000000) : null;
      check(!adjusting || capacity !== null || price !== null, "Enter a price or capacity.");
      check(capacity === null || capacity >= 1, "Close the date to stop sales entirely.");
      check(price === null || price >= 100, "The minimum price is ₹1.");
      const totals = sales(o, first, last);
      for (const day of days) {
        if (body.action === "reset") {
          run("DELETE FROM day_rates WHERE id=? AND day=?", o.id, day);
          continue;
        }
        const current = get("SELECT price,capacity,closed FROM day_rates WHERE id=? AND day=?", o.id, day);
        const nextPrice = price ?? current?.price ?? null;
        const nextCapacity = capacity ?? current?.capacity ?? null;
        const closed = adjusting ? current?.closed || 0 : Number(body.action === "close");
        const { held = 0, sold = 0, highest = 0 } = totals.get(day) || {};
        check(
          (nextCapacity ?? o.capacity) >= Math.max(held + sold, highest),
          "Capacity cannot remove a reserved place or seat on " + day + ". Close sales instead.",
          409,
        );
        run(
          "INSERT OR REPLACE INTO day_rates(id,day,price,capacity,closed) VALUES(?,?,?,?,?)",
          o.id,
          day,
          nextPrice,
          nextCapacity,
          closed,
        );
      }
      const updated = Math.max(now(), o.updated + 1);
      run("UPDATE offers SET updated=? WHERE id=?", updated, o.id);
      run(
        "INSERT INTO inventory_log(offer_id,created,first,last,action,details) VALUES(?,?,?,?,?,?)",
        o.id,
        updated,
        first,
        last,
        body.action,
        JSON.stringify({ price, capacity }),
      );
      return { updated };
    });
  }
  function manifest(body) {
    const o = agencyOffer(body.id),
      day = dateKey(body.day);
    check(day >= o.first && day <= o.last, "Choose a date in the listing.");
    const bookings = all(
      `SELECT a.qty,a.seats,b.ref,b.status,b.pay_status,b.traveller_data,b.fulfilment,b.quote FROM allocations a
     JOIN bookings b ON b.ref=a.ref WHERE a.resource=? AND a.day=? AND b.mode=?
       AND b.status IN ('confirmed','cancel_requested') ORDER BY b.created`,
      resource(o),
      day,
      mode,
    );
    const items = bookings.map((r) => {
      const { names, phone } = JSON.parse(r.traveller_data);
      const q = JSON.parse(r.quote);
      return {
        names,
        phone,
        qty: r.qty,
        seats: JSON.parse(r.seats),
        ref: r.ref,
        status: r.status,
        payment: r.pay_status,
        fulfilment: r.fulfilment,
        start: q.start,
        end: q.end,
      };
    });
    return { offer: o, day, items, notice: notice(resource(o), day) };
  }
  function notice(resourceKey, day) {
    if (!resourceKey.startsWith("agency:")) return null;
    return (
      get(
        "SELECT day,state,message,updated FROM service_notices WHERE offer=? AND day=?",
        resourceKey.split(":")[2],
        day,
      ) || null
    );
  }
  function publicNotices(body) {
    const day = dateKey(body.day);
    const rows = all(
      "SELECT s.*,o.payload FROM service_notices s JOIN offers o ON o.id=s.offer WHERE o.mode=? AND s.day=? AND o.uid IS NULL ORDER BY s.updated DESC LIMIT 300",
      mode,
      day,
    );
    const items = rows.map(({ payload, ...r }) => {
      const { title, kind, from, to, time } = JSON.parse(payload);
      return { ...r, title, kind, from, to, time };
    });
    return { items, day, serverTime: now() };
  }
  function announce(body) {
    return transaction(() => {
      const o = agencyOffer(body.id);
      const day = dateKey(body.day);
      check(
        !o.privateSale && day >= o.first && day <= o.last,
        "Use a public listing and a date within its service period.",
      );
      const prev = notice(resource(o), day);
      check(body.updated === (prev?.updated ?? 0), "That notice has changed. Refresh and try again.", 409);
      const state = choice(body.state, [
        "On schedule",
        "Delayed",
        "Boarding",
        "Location change",
        "Contact Flyfate",
        "Service update",
      ]);
      const message = str(body.message, 320, 5);
      check(body.public === true, "Confirm the message can be published.");
      check(prev?.state !== state || prev?.message !== message, "This update is already published.", 409);
      const updated = Math.max(now(), (prev?.updated || 0) + 1);
      run(
        "INSERT OR REPLACE INTO service_notices(offer,day,state,message,updated) VALUES(?,?,?,?,?)",
        o.id,
        day,
        state,
        message,
        updated,
      );
      const rows = all(
        `SELECT b.ref FROM allocations a JOIN bookings b ON b.ref=a.ref WHERE a.resource=? AND a.day=? AND b.mode=? AND ${activeHold}`,
        resource(o),
        day,
        mode,
        now(),
      );
      for (const row of rows) {
        run("UPDATE bookings SET updated=max(?,updated+1) WHERE ref=?", updated, row.ref);
        event(row.ref, "Agency", day + " · " + state + " · " + message);
      }
      return { updated, recipients: rows.length };
    });
  }
  function ledger(body) {
    const days = dateRange(body, 366);
    const first = atIST(days[0], "00:00"),
      after = atIST(days.at(-1), "00:00") + 86400000;
    const rows = all(
      `SELECT ref,paid_at,refunded_at,payment_id,order_id,refund_id,amount,pay_status,status,quote FROM bookings
   WHERE mode=? AND ((paid_at>=? AND paid_at<?) OR (refunded_at>=? AND refunded_at<?)) LIMIT 5001`,
      mode,
      first,
      after,
      first,
      after,
    );
    check(rows.length <= 5000, "Shorten the report range to include no more than 5,000 reservations.");
    const items = [];
    let gross = 0,
      refunded = 0,
      review = 0;
    for (const row of rows) {
      const { title, kind, start } = JSON.parse(row.quote);
      const block = {
        ref: row.ref,
        orderId: row.order_id,
        paymentId: row.payment_id,
        kind,
        title,
        start,
        status: row.status,
        payment: row.pay_status,
      };
      if (row.paid_at >= first && row.paid_at < after) {
        items.push({ ...block, at: row.paid_at, amount: row.amount, type: "Payment" });
        gross += row.amount;
        if (row.pay_status === "review") review += row.amount;
      }
      if (row.refunded_at >= first && row.refunded_at < after) {
        items.push({
          ...block,
          at: row.refunded_at,
          amount: -row.amount,
          type: "Refund",
          refundId: row.refund_id,
        });
        refunded += row.amount;
      }
    }
    return {
      mode,
      first: days[0],
      last: days.at(-1),
      gross,
      refunded,
      net: gross - refunded,
      review,
      items: items.sort((a, b) => b.at - a.at),
    };
  }
  return { rates, calendar, adjust, manifest, ledger, notice, publicNotices, announce };
}
module.exports = { createOperations };
