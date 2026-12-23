"use strict";
const crypto = require("node:crypto");
const { createLinks } = require("./links");
const { createOperations } = require("./operations");
const { InputError, check, str, choice, number } = require("./validate");
const {
  makeQuote,
  validateOffer,
  publicOffer,
  atIST,
  HOLD_MS,
  istToday,
  dateKey,
  dayAdd,
  dateDiff,
} = require("./inventory");
const { validId } = require("./gateway");
const ref = (prefix) => prefix + "-" + crypto.randomBytes(8).toString("hex").toUpperCase();
const saleModes = ["test", "live", "demo", "links"];
const activeHold = "(b.status IN ('confirmed','cancel_requested') OR (b.status='held' AND b.expires>?))";

function createBookings({ db, get, run, all, catalog, provider, now = Date.now, reauth }) {
  const mode = provider.mode;
  const busy = new Set();
  db.exec(`
 CREATE TABLE IF NOT EXISTS offers(
  id TEXT PRIMARY KEY, mode TEXT NOT NULL, payload TEXT NOT NULL,
  active INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
  uid INTEGER REFERENCES accounts(id) ON DELETE CASCADE, enquiry TEXT REFERENCES enquiries(id) ON DELETE CASCADE
 );
 CREATE INDEX IF NOT EXISTS offer_visibility ON offers(mode,active,uid);
 CREATE TABLE IF NOT EXISTS bookings(
  ref TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  mode TEXT NOT NULL, merchant TEXT NOT NULL,
  request_key TEXT NOT NULL, version TEXT NOT NULL, quote TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
  traveller_data TEXT NOT NULL, status TEXT NOT NULL, pay_status TEXT NOT NULL,
  created INTEGER NOT NULL, expires INTEGER NOT NULL, updated INTEGER NOT NULL,
  order_id TEXT UNIQUE, payment_id TEXT UNIQUE, paid_at INTEGER,
  refund_key TEXT UNIQUE, refund_id TEXT UNIQUE, refunded_at INTEGER,
  reason TEXT, fulfilment TEXT, offer_id TEXT, UNIQUE(uid,mode,request_key)
 );
 CREATE INDEX IF NOT EXISTS booking_user ON bookings(uid,created);
 CREATE INDEX IF NOT EXISTS booking_payment ON bookings(mode,status,pay_status,expires);
 CREATE TABLE IF NOT EXISTS allocations(
   ref TEXT NOT NULL REFERENCES bookings(ref) ON DELETE CASCADE, resource TEXT NOT NULL,
   day TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty>0), seats TEXT NOT NULL,
   PRIMARY KEY(ref,resource,day)
 );
 CREATE INDEX IF NOT EXISTS allocation_date ON allocations(resource,day);
 CREATE TABLE IF NOT EXISTS booking_events(
   id INTEGER PRIMARY KEY, ref TEXT NOT NULL REFERENCES bookings(ref) ON DELETE CASCADE, created INTEGER NOT NULL,
   actor TEXT NOT NULL, description TEXT NOT NULL, event_key TEXT, UNIQUE(ref,event_key)
 );
 CREATE TABLE IF NOT EXISTS date_changes(
   ref TEXT PRIMARY KEY REFERENCES bookings(ref) ON DELETE CASCADE, selection TEXT NOT NULL,
   original_quote TEXT NOT NULL, original_seats TEXT NOT NULL, changed_at INTEGER
 );
 CREATE TABLE IF NOT EXISTS activity_seen(
   uid INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, mode TEXT NOT NULL, seen INTEGER NOT NULL,
   PRIMARY KEY(uid,mode)
 );
 CREATE INDEX IF NOT EXISTS activity_time ON booking_events(created);
 CREATE TABLE IF NOT EXISTS payment_checks(
   ref TEXT PRIMARY KEY REFERENCES bookings(ref) ON DELETE CASCADE,next_check INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS payment_check_next ON payment_checks(next_check);
 CREATE TABLE IF NOT EXISTS provider_events(
   event_id TEXT PRIMARY KEY, ref TEXT NOT NULL REFERENCES bookings(ref) ON DELETE CASCADE,
   name TEXT NOT NULL, created INTEGER NOT NULL
 );
 `);
  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function event(ref, actor, description, key = null) {
    run(
      "INSERT OR IGNORE INTO booking_events(ref,created,actor,description,event_key) VALUES(?,?,?,?,?)",
      ref,
      now(),
      actor,
      description,
      key,
    );
  }
  function expire() {
    const time = now();
    const rows = all("SELECT ref FROM bookings WHERE status='held' AND expires<=?", time);
    if (!rows.length) return;
    transaction(() => {
      for (const row of rows) {
        const change = run(
          "UPDATE bookings SET status='expired',updated=? WHERE ref=? AND status='held' AND expires<=?",
          time,
          row.ref,
          time,
        );
        if (change.changes) event(row.ref, "Flyfate", "Hold expired. Inventory released.", "expire");
      }
    });
  }
  function booking(reference, user, admin = false) {
    check(typeof reference === "string", "Select a booking.");
    const b = get("SELECT * FROM bookings WHERE ref=?", reference);
    check(b && (b.uid === user.id || (admin && user.admin)), "Booking not found.", 404);
    return b;
  }
  function summary(b, full = false) {
    const quote = JSON.parse(b.quote);
    const result = {
      ref: b.ref,
      mode: b.mode,
      created: b.created,
      expires: b.expires,
      updated: b.updated,
      status: b.status,
      payment: b.pay_status,
      amount: b.amount,
      paidAt: b.paid_at,
      refundedAt: b.refunded_at,
      kind: quote.kind,
      title: quote.title,
      route: quote.route,
      people: quote.people,
      start: quote.start,
      end: quote.end,
      image: quote.image,
      fulfilment: b.fulfilment,
      canPay:
        b.status === "held" &&
        b.pay_status === "pending" &&
        b.mode === mode &&
        b.merchant === provider.merchant &&
        b.expires > now(),
      canCancel:
        b.status === "confirmed" && b.pay_status === "paid" && atIST(quote.start, quote.time) > now(),
      reason: b.reason,
    };
    if (full) {
      const change = quote.flexible
        ? get("SELECT changed_at,original_quote,original_seats FROM date_changes WHERE ref=?", b.ref)
        : null;
      result.canChange = !!(
        change &&
        !change.changed_at &&
        !b.fulfilment &&
        result.canCancel &&
        atIST(quote.start, quote.time) > now() + HOLD_MS &&
        b.mode === mode &&
        b.merchant === provider.merchant
      );
      if (change?.changed_at) {
        const old = JSON.parse(change.original_quote);
        result.original = {
          start: old.start,
          end: old.end,
          seats: JSON.parse(change.original_seats),
          changedAt: change.changed_at,
        };
      }
      Object.assign(result, {
        quote,
        travellers: JSON.parse(b.traveller_data),
        orderId: b.order_id,
        paymentId: b.payment_id,
        refundId: b.refund_id,
        timeline: all("SELECT created,actor,description FROM booking_events WHERE ref=? ORDER BY id", b.ref),
      });
    }
    return result;
  }
  function packOffer(row, admin = false) {
    const offer = {
      ...JSON.parse(row.payload),
      id: row.id,
      active: !!row.active,
      uid: row.uid,
      updated: row.updated,
      enquiry: row.enquiry,
    };
    return admin ? offer : publicOffer(offer);
  }
  function fetchOffer(id, user) {
    check(typeof id === "string", "Select a listing.");
    const row = get(
      "SELECT * FROM offers WHERE id=? AND mode=? AND (uid IS NULL OR uid=?)",
      id,
      mode,
      user?.id ?? null,
    );
    check(row, "Listing not available.", 404);
    return packOffer(row);
  }
  function listOffers(user, admin = false) {
    if (admin)
      return all("SELECT * FROM offers WHERE mode=? ORDER BY created DESC", mode).map((r) =>
        packOffer(r, true),
      );
    return all(
      "SELECT * FROM offers WHERE active=1 AND mode=? AND (uid IS NULL OR uid=?) ORDER BY created DESC",
      mode,
      user?.id ?? null,
    )
      .map((r) => packOffer(r))
      .filter((o) => o.last >= istToday(now()));
  }
  const hosted = provider.links
    ? createLinks({ get, run, db, all, now, provider, event, recordCapture, recordRefund, transaction })
    : null;
  async function publish(body, user) {
    check(saleModes.includes(mode), "Online booking is not configured. Enquiries remain available.", 409);
    const enquiry = body.enquiry ? get("SELECT * FROM enquiries WHERE id=?", str(body.enquiry, 80)) : null;
    if (body.enquiry) check(enquiry?.uid, "Private offers require a signed-in customer.");
    if (hosted) {
      check(enquiry?.uid, "Link payments require a private quote for a signed-in enquiry.");
      await reauth(user, body.current);
    }
    const offer = validateOffer(body, now(), !!enquiry);
    const id = ref("OFF"),
      time = now();
    transaction(() => {
      if (enquiry) {
        check(
          !get("SELECT id FROM offers WHERE mode=? AND active=1 AND enquiry=?", mode, enquiry.id),
          "Pause the existing offer before publishing a replacement.",
          409,
        );
      }
      run(
        "INSERT INTO offers(id,mode,payload,active,created,updated,uid,enquiry) VALUES(?,?,?,?,?,?,?,?)",
        id,
        mode,
        JSON.stringify(offer),
        1,
        time,
        time,
        enquiry?.uid ?? null,
        enquiry?.id ?? null,
      );
      if (hosted) hosted.register(id, body);
      if (enquiry) run("UPDATE enquiries SET status='Quoted',updated=? WHERE id=?", time, enquiry.id);
    });
    return { id };
  }
  function editOffer(body) {
    const row = get("SELECT * FROM offers WHERE id=? AND mode=?", str(body.id, 40), mode);
    check(row, "Listing not found.", 404);
    const active = body.active === true;
    check(
      typeof body.active === "boolean" && row.updated === body.updated,
      "Reload the latest listing.",
      409,
    );
    const offer = JSON.parse(row.payload);
    if (active) {
      if (hosted) check(hosted.available(row.id), "This link is already in use. Publish a new quote.", 409);
      check(!overdue(offer), "This listing has ended.");
      if (row.enquiry)
        check(
          !get(
            "SELECT id FROM offers WHERE mode=? AND id<>? AND active=1 AND enquiry=?",
            mode,
            row.id,
            row.enquiry,
          ),
          "A replacement is already active.",
          409,
        );
    }
    run(
      "UPDATE offers SET active=?,updated=? WHERE id=?",
      Number(active),
      Math.max(now(), row.updated + 1),
      row.id,
    );
    return { ok: true };
  }
  function overdue(offer) {
    return atIST(offer.last, offer.time) <= now() + HOLD_MS;
  }
  function allocations(slot, ignore) {
    return all(
      `SELECT a.qty,a.seats FROM allocations a JOIN bookings b ON b.ref=a.ref
     WHERE a.resource=? AND a.day=? AND b.mode=? AND b.ref<>? AND ${activeHold}`,
      slot.resource,
      slot.date,
      mode,
      ignore || "",
      now(),
    );
  }
  const operations = createOperations({
    db,
    get,
    run,
    all,
    transaction,
    mode,
    now,
    activeHold,
    fetchOffer,
    packOffer,
    event,
  });
  function quoteSelection(user, selection, data = catalog(), ignore = null) {
    check(saleModes.includes(mode), "Payments are unavailable. Ask for a quote instead.", 409);
    check(selection && typeof selection === "object", "Choose a listing.");
    const offer = selection.source === "agency" ? fetchOffer(selection.id, user) : null;
    if (hosted)
      check(offer && offer.privateSale && hosted.available(offer.id), "Request a new private quote.", 409);
    const returnOffer = offer && selection.returnId ? fetchOffer(selection.returnId, user) : null;
    const result = makeQuote({
      selection,
      offer,
      returnOffer,
      rates: operations.rates,
      notice: operations.notice,
      data,
      mode,
      now: now(),
    });
    let remaining = Infinity;
    const taken = [];
    for (const slot of result.slots) {
      const rows = allocations(slot, ignore);
      const free = slot.capacity - rows.reduce((n, r) => n + r.qty, 0);
      remaining = Math.min(remaining, free);
      if (free < slot.qty) {
        throw new InputError(
          free <= 0
            ? "Sold out for " + slot.date + ". Try another date."
            : "Only " + free + " available on " + slot.date + ". Reduce the party size or try another date.",
          409,
        );
      }
      if (result.quote.seatCount) for (const r of rows) taken.push(...JSON.parse(r.seats));
    }
    return { ...result, taken, remaining };
  }
  function validateTravellers(fields, quote, taken, user) {
    check(
      fields && Array.isArray(fields.names) && fields.names.length === quote.people,
      "Enter each traveller’s name.",
    );
    const names = fields.names.map((v) => require("./validate").personName(str(v, 80, 2), 80));
    const phone = str(fields.phone, 24, 7).replace(/[\s()-]/g, "");
    check(/^\+?[1-9]\d{6,14}$/.test(phone), "Enter a valid phone number with country code.");
    if (["links", "live"].includes(mode))
      check(
        /^\+[1-9]\d{6,14}$/.test(phone) && !/^\+91(?![6-9]\d{9}$)/.test(phone),
        "Use a mobile number including + and the country code.",
      );
    let seats = [];
    if (quote.seatCount) {
      check(
        Array.isArray(fields.seats) &&
          fields.seats.length === quote.people &&
          new Set(fields.seats).size === quote.people,
        "Choose one seat for each traveller.",
      );
      seats = fields.seats.map((v) => number(v, quote.seatCount));
      check(
        seats.every((v) => v >= 1 && !taken.includes(v)),
        "A seat was just reserved. Choose another seat.",
        409,
      );
    }
    return { names, seats, phone, email: user.email, note: str(fields.note || "", 400, 0) };
  }
  function hold(user, fields) {
    const time = now();
    const requestKey = str(fields.requestKey, 100, 12);
    return transaction(() => {
      const existing = get(
        "SELECT * FROM bookings WHERE uid=? AND mode=? AND request_key=?",
        user.id,
        mode,
        requestKey,
      );
      if (existing) {
        check(existing.version === fields.version, "Start a new booking for the changed details.", 409);
        return summary(existing, true);
      }
      check(fields.agree === true, "Read and accept the cancellation terms before continuing.");
      check(
        get("SELECT COUNT(*) AS n FROM bookings WHERE uid=? AND status='held' AND expires>?", user.id, time)
          .n < 4,
        "Finish or release an existing hold in My bookings before starting another.",
        409,
      );
      const { quote, slots, version, taken } = quoteSelection(user, fields.selection);
      check(
        fields.version === version,
        "The price or service changed. Review the updated total before paying.",
        409,
      );
      const travellers = validateTravellers(fields.travellers, quote, taken, user);
      const duplicate = get(
        "SELECT * FROM bookings WHERE uid=? AND mode=? AND merchant=? AND version=? AND traveller_data=? AND status='held' AND expires>?",
        user.id,
        mode,
        provider.merchant,
        version,
        JSON.stringify(travellers),
        time,
      );
      if (duplicate) return summary(duplicate, true);
      const id = ref("FB");
      run(
        `INSERT INTO bookings(ref,uid,mode,merchant,request_key,version,quote,amount,traveller_data,
       status,pay_status,created,expires,updated,offer_id) VALUES(?,?,?,?,?,?,?,?,?,'held','pending',?,?,?,?)`,
        id,
        user.id,
        mode,
        provider.merchant,
        requestKey,
        version,
        JSON.stringify(quote),
        quote.total,
        JSON.stringify(travellers),
        time,
        time + HOLD_MS,
        time,
        quote.source === "agency" ? quote.id : null,
      );
      for (const slot of slots)
        run(
          "INSERT INTO allocations(ref,resource,day,qty,seats) VALUES(?,?,?,?,?)",
          id,
          slot.resource,
          slot.date,
          slot.qty,
          JSON.stringify(travellers.seats),
        );
      if (quote.flexible) {
        // Never retain unrelated client fields from a search request.
        const selected = {
          source: quote.source,
          kind: quote.kind,
          date: quote.start,
          id: quote.id,
          people: quote.people,
        };
        for (const k of quote.kind === "hotels"
          ? ["room", "rooms", "end"]
          : quote.kind === "flights"
            ? ["cabin", "returnId", "end"]
            : quote.kind === "cabs" && quote.source === "sample"
              ? ["from", "to", "time"]
              : []) {
          if (fields.selection[k] != null && ["string", "number"].includes(typeof fields.selection[k]))
            selected[k] = fields.selection[k];
        }
        run(
          "INSERT INTO date_changes(ref,selection,original_quote,original_seats) VALUES(?,?,?,?)",
          id,
          JSON.stringify(selected),
          JSON.stringify(quote),
          JSON.stringify(travellers.seats),
        );
      }
      event(id, "Traveller", "Terms accepted. Inventory held for 15 minutes.", "hold");
      return summary(booking(id, user), true);
    });
  }
  function move(user, body, commit) {
    return transaction(() => {
      const b = booking(body.ref, user);
      current(b);
      const before = summary(b, true);
      check(
        before.canChange && b.updated === body.updated,
        "This booking has changed or is no longer eligible. Check My bookings.",
        409,
      );
      const old = before.quote;
      const change = get("SELECT * FROM date_changes WHERE ref=?", b.ref);
      const selection = JSON.parse(change.selection);
      const date = dateKey(body.date);
      check(date !== old.start, "Choose a new date.");
      selection.date = date;
      if (old.kind === "hotels" || selection.returnId)
        selection.end = dayAdd(date, dateDiff(old.start, old.end));
      const { quote, version, slots, remaining, taken } = quoteSelection(user, selection, catalog(), b.ref);
      check(
        quote.flexible &&
          quote.total === b.amount &&
          quote.currency === old.currency &&
          quote.terms === old.terms &&
          quote.title === old.title &&
          quote.route === old.route &&
          quote.time === old.time &&
          quote.duration === old.duration,
        "The new dates have different pricing or terms. Contact Flyfate and keep the current booking for now.",
        409,
      );
      if (!commit) return { quote, version, taken, remaining, serverTime: now() };
      check(
        body.agree === true && body.version === version,
        "Review the new dates and accept the terms.",
        409,
      );
      const travellers = validateTravellers(
        { ...before.travellers, seats: body.seats || [] },
        quote,
        taken,
        user,
      );
      const changed = Math.max(now(), b.updated + 1);
      run("DELETE FROM allocations WHERE ref=?", b.ref);
      for (const slot of slots)
        run(
          "INSERT INTO allocations(ref,resource,day,qty,seats) VALUES(?,?,?,?,?)",
          b.ref,
          slot.resource,
          slot.date,
          slot.qty,
          JSON.stringify(travellers.seats),
        );
      run(
        "UPDATE bookings SET quote=?,traveller_data=?,updated=? WHERE ref=?",
        JSON.stringify(quote),
        JSON.stringify(travellers),
        changed,
        b.ref,
      );
      run("UPDATE date_changes SET changed_at=? WHERE ref=?", changed, b.ref);
      event(
        b.ref,
        "Traveller",
        "Trip moved from " + old.start + " to " + date + ". The total is unchanged.",
        "date-change",
      );
      return summary(booking(b.ref, user), true);
    });
  }
  function current(b) {
    check(
      b.mode === mode && b.merchant === provider.merchant,
      "Booking belongs to a different payment environment. Contact the agency.",
      409,
    );
  }
  function payable(b) {
    current(b);
    check(
      b.status === "held" && b.expires > now() && b.pay_status === "pending",
      "This booking is no longer open for payment.",
      409,
    );
  }
  async function lock(ref, work) {
    check(!busy.has(ref), "This payment is being checked. Refresh its status shortly.", 409);
    busy.add(ref);
    try {
      return await work();
    } finally {
      busy.delete(ref);
    }
  }
  async function beginPayment(user, body) {
    const b = booking(body.ref, user);
    payable(b);
    check(b.amount === body.amount, "Review the full booking total before paying.", 409);
    if (mode === "demo") return { mode, ref: b.ref, amount: b.amount };
    if (hosted) return hosted.checkout(b);
    check(provider.enabled, "Payments unavailable.", 409);
    return lock(b.ref, async () => {
      if (b.order_id) {
        // Catch a closed checkout or a delayed callback before offering another payment.
        await reconcile(user, b.ref);
        payable(booking(b.ref, user));
      }
      const order = b.order_id || (await provider.createOrder(b.ref, b.amount));
      if (!b.order_id) {
        run("UPDATE bookings SET order_id=?,updated=? WHERE ref=? AND order_id IS NULL", order, now(), b.ref);
        event(b.ref, "Flyfate", "Payment order created.", "order");
      }
      const fresh = booking(b.ref, user);
      payable(fresh);
      return { mode, ref: b.ref, order: fresh.order_id, key: provider.key, amount: b.amount };
    });
  }
  function recordCapture(b, p) {
    // Only authoritative provider data reaches this function. Never record browser-submitted totals.
    current(b);
    check(
      p.order_id === b.order_id &&
        b.order_id &&
        p.amount === b.amount &&
        p.currency === "INR" &&
        validId("pay", p.id),
      "Payment does not match this order. Contact the agency.",
      409,
    );
    if (!p.captured || !["captured", "refunded"].includes(p.status)) {
      if (["failed", "authorized"].includes(p.status) && !b.payment_id) {
        if (p.status === "authorized" && b.pay_status === "pending") {
          run("UPDATE bookings SET pay_status='authorised',updated=? WHERE ref=?", now(), b.ref);
        }
        if (
          p.status === "failed" &&
          b.pay_status === "authorised" &&
          get("SELECT id FROM booking_events WHERE ref=? AND event_key=?", b.ref, p.id + ":authorized")
        ) {
          run("UPDATE bookings SET pay_status='pending',updated=? WHERE ref=?", now(), b.ref);
        }
        event(
          b.ref,
          "Payment provider",
          p.status === "failed" ? "Payment attempt failed." : "Payment authorised, awaiting capture.",
          p.id + ":" + p.status,
        );
      }
      return;
    }
    if (b.payment_id) {
      check(b.payment_id === p.id, "A different payment is already linked to this booking.", 409);
      if (b.pay_status === "paid" && (p.status === "refunded" || p.amount_refunded > 0)) {
        run("UPDATE bookings SET pay_status='review',updated=? WHERE ref=?", now(), b.ref);
        event(
          b.ref,
          "Payment provider",
          "A refund was reported. Checking the full amount and status.",
          "external-refund",
        );
      }
      return;
    }
    const confirmed =
      b.status === "held" && b.expires > now() && p.status === "captured" && !p.amount_refunded;
    const newStatus = confirmed ? "confirmed" : b.status === "held" ? "expired" : b.status;
    const payStatus = confirmed ? "paid" : "review";
    const changed = run(
      `UPDATE bookings SET status=?,pay_status=?,payment_id=?,paid_at=?,updated=?
       WHERE ref=? AND payment_id IS NULL`,
      newStatus,
      payStatus,
      p.id,
      now(),
      now(),
      b.ref,
    );
    if (changed.changes)
      event(
        b.ref,
        "Flyfate",
        confirmed
          ? mode === "live" || hosted
            ? "Payment verified. Agency reservation confirmed."
            : "Test payment verified. Practice reservation confirmed."
          : p.amount_refunded || p.status === "refunded"
            ? "A prior refund needs agency review. No reservation issued."
            : "Payment received outside the active hold. No reservation issued. Agency review required.",
        "capture",
      );
  }
  function demo(user, body) {
    check(mode === "demo", "Practice payments are disabled.", 403);
    const b = booking(body.ref, user);
    current(b);
    if (b.payment_id) return summary(b, true);
    payable(b);
    check(body.amount === b.amount, "Review your total again.", 409);
    const result = choice(body.outcome, ["success", "failure"]);
    if (result === "failure") {
      event(b.ref, "Demo", "Payment declined in the simulator. Your hold is still active.");
    } else
      transaction(() => {
        const order = "order_" + crypto.randomBytes(10).toString("hex");
        run("UPDATE bookings SET order_id=? WHERE ref=?", order, b.ref);
        recordCapture(booking(b.ref, user), {
          order_id: order,
          id: "pay_" + crypto.randomBytes(10).toString("hex"),
          amount: b.amount,
          currency: "INR",
          captured: true,
          status: "captured",
        });
      });
    return summary(booking(b.ref, user), true);
  }

  function recordRefund(b, item) {
    current(b);
    check(
      b.payment_id && item.payment_id === b.payment_id && item.currency === "INR" && validId("rfnd", item.id),
      "Refund does not match the booking.",
      409,
    );
    if (b.pay_status === "refunded") return;
    if (item.amount !== b.amount || (b.refund_id && item.id !== b.refund_id)) {
      run("UPDATE bookings SET pay_status='review',updated=? WHERE ref=?", now(), b.ref);
      event(
        b.ref,
        "Flyfate",
        "An unexpected or partial refund needs agency review.",
        "refund-review:" + item.id,
      );
      return;
    }
    const status = choice(item.status, ["pending", "processed", "failed"]);
    if (b.pay_status === "refund_failed" && status === "pending") return;
    const finished = status === "processed";
    const pay = finished ? "refunded" : status === "failed" ? "refund_failed" : "refund_pending";
    run(
      `UPDATE bookings SET status=?,pay_status=?,refund_id=?,refunded_at=?,updated=? WHERE ref=?`,
      finished ? "cancelled" : b.status,
      pay,
      item.id,
      finished ? now() : null,
      now(),
      b.ref,
    );
    const descriptions = {
      processed:
        mode === "demo"
          ? "Simulated refund complete. Practice reservation cancelled."
          : "Full refund processed by provider. Reservation cancelled.",
      pending: "Refund sent to the payment provider. Awaiting confirmation.",
      failed: "Refund failed at the provider. The agency must follow up.",
    };
    event(b.ref, "Payment provider", descriptions[status], "refund:" + item.id + ":" + status);
  }
  async function verify(user, body) {
    const b = booking(body.ref, user);
    current(b);
    const payment = provider.verifyCallback(b.order_id, body);
    const facts = await provider.paymentById(payment);
    transaction(() => recordCapture(booking(b.ref, user), facts));
    return summary(booking(b.ref, user), true);
  }
  async function reconcile(user, ref) {
    const b = booking(ref, user, true);
    if (b.mode === mode && b.merchant === provider.merchant && provider.enabled) {
      if (b.refund_id && b.pay_status !== "refunded") {
        const refund = await provider.refundById(b.refund_id);
        transaction(() => recordRefund(booking(ref, user, true), refund));
      } else if (b.payment_id && ["review", "refund_pending", "paid"].includes(b.pay_status)) {
        const items = await provider.paymentRefunds(b.payment_id);
        transaction(() => {
          for (const refund of items) recordRefund(booking(ref, user, true), refund);
        });
      } else if (b.order_id && !b.payment_id) {
        const items = await provider.orderPayments(b.order_id);
        for (const item of items) {
          if (item.captured || item.status === "authorized" || item.status === "failed")
            transaction(() => recordCapture(booking(ref, user, true), item));
        }
      }
    }
    return summary(booking(ref, user, true), true);
  }
  // Read-only reconciliation with the provider. This never creates orders, charges or refunds.
  let stopping = false,
    checking = false;
  async function watch() {
    if (!provider.enabled || checking || stopping) return;
    checking = true;
    try {
      const time = now();
      const rows = all(
        `SELECT b.uid,b.ref,b.status,b.pay_status FROM bookings b
       LEFT JOIN payment_checks c ON b.ref=c.ref
       WHERE b.mode=? AND b.merchant=? AND b.order_id IS NOT NULL AND b.created<?
       AND (c.next_check IS NULL OR c.next_check<=?)
       AND ((b.pay_status IN ('pending','authorised') AND b.expires>?) OR
       (b.pay_status='refund_pending' AND b.updated>?))
       ORDER BY CASE WHEN b.status='held' THEN 0 ELSE 1 END,c.next_check ASC,b.created ASC LIMIT 8`,
        mode,
        provider.merchant,
        time - 15000,
        time,
        time - 86400000,
        time - 2592000000,
      );
      for (const row of rows) {
        if (stopping) return;
        if (busy.has(row.ref)) continue;
        const delay = row.status === "held" ? 45000 : row.pay_status === "refund_pending" ? 600000 : 3600000;
        run("INSERT OR REPLACE INTO payment_checks(ref,next_check) VALUES(?,?)", row.ref, now() + delay);
        try {
          await reconcile({ id: row.uid }, row.ref);
        } catch {
          if (!stopping) console.warn("Payment status check deferred. Next attempt is scheduled.");
        }
      }
    } finally {
      checking = false;
    }
  }
  function cancel(user, body) {
    const b = booking(body.ref, user);
    current(b);
    return transaction(() => {
      const reason = str(body.reason || "", 320, 0);
      if (b.status === "held") {
        check(b.pay_status === "pending", "Payment is being confirmed. Check its status first.", 409);
        check(!busy.has(b.ref), "Payment in progress. Please check status before releasing.", 409);
        run("UPDATE bookings SET status='cancelled',reason=?,updated=? WHERE ref=?", reason, now(), b.ref);
        event(b.ref, "Traveller", "Unpaid hold released.", "release");
      } else if (b.status === "confirmed") {
        check(
          b.pay_status === "paid" && atIST(JSON.parse(b.quote).start, JSON.parse(b.quote).time) > now(),
          "Contact the agency about this booking.",
          409,
        );
        check(reason.length >= 3, "Tell the agency why you need to cancel.");
        run(
          "UPDATE bookings SET status='cancel_requested',reason=?,updated=? WHERE ref=?",
          reason,
          now(),
          b.ref,
        );
        event(b.ref, "Traveller", "Cancellation requested. The agency will review the request.");
      } else
        check(
          ["cancel_requested", "cancelled", "expired"].includes(b.status),
          "No cancellation available.",
          409,
        );
      return summary(booking(b.ref, user), true);
    });
  }
  function manage(user, body) {
    const b = booking(body.ref, user, true);
    current(b);
    check(b.updated === body.updated, "Booking changed. Refresh before updating.", 409);
    const action = choice(body.action, ["fulfil", "decline", "note"]);
    const message = str(body.message, 500, 2);
    const time = Math.max(b.updated + 1, now());
    return transaction(() => {
      if (action === "fulfil") {
        check(
          b.status === "confirmed" && b.pay_status === "paid",
          "Only paid, confirmed reservations can be fulfilled.",
          409,
        );
        run("UPDATE bookings SET fulfilment=?,updated=? WHERE ref=?", message, time, b.ref);
        event(b.ref, "Agency", "Service confirmation added. Check your fulfilment details.");
      } else if (action === "decline") {
        check(
          b.status === "cancel_requested" && b.pay_status === "paid",
          "This request cannot be declined.",
          409,
        );
        run("UPDATE bookings SET status='confirmed',reason=NULL,updated=? WHERE ref=?", time, b.ref);
        event(b.ref, "Agency", "Cancellation declined. " + message);
      } else {
        run("UPDATE bookings SET updated=? WHERE ref=?", time, b.ref);
        event(b.ref, "Agency", message);
      }
      return summary(booking(b.ref, user, true), true);
    });
  }
  async function approveRefund(user, body) {
    const initial = booking(body.ref, user, true);
    current(initial);
    check(body.confirm === true && body.amount === initial.amount, "Confirm the full refund amount.");
    check(
      !hosted,
      "Use the business Razorpay dashboard to process this refund. Flyfate will await a signed status update.",
      409,
    );
    if (provider.enabled) await reauth(user, body.current);
    return lock(initial.ref, async () => {
      const b = booking(initial.ref, user, true);
      if (["refunded", "refund_failed"].includes(b.pay_status) || b.refund_id) return summary(b, true);
      check(
        b.payment_id &&
          ["paid", "review", "refund_pending"].includes(b.pay_status) &&
          ["confirmed", "cancel_requested", "expired", "cancelled"].includes(b.status),
        "No refundable payment.",
        409,
      );
      if (provider.enabled) {
        const prior = await provider.paymentRefunds(b.payment_id);
        if (prior.length) {
          transaction(() => {
            for (const item of prior) recordRefund(booking(b.ref, user, true), item);
          });
          return summary(booking(b.ref, user, true), true);
        }
      }
      // Persist the intent before the network call. Reuse it even across a crash or timeout.
      const latest = booking(b.ref, user, true);
      if (latest.refund_id || ["refunded", "refund_failed"].includes(latest.pay_status))
        return summary(latest, true);
      check(
        latest.pay_status === b.pay_status && latest.updated === b.updated,
        "The payment status changed. Review the booking again.",
        409,
      );
      const key = b.refund_key || "REF-" + b.ref;
      transaction(() => {
        run(
          "UPDATE bookings SET pay_status='refund_pending',refund_key=?,updated=? WHERE ref=?",
          key,
          now(),
          b.ref,
        );
        event(b.ref, "Agency", "Full refund approved. Waiting for payment provider.", "refund-intent");
      });
      const result =
        mode === "demo"
          ? {
              id: "rfnd_" + crypto.randomBytes(10).toString("hex"),
              status: "processed",
              amount: b.amount,
              payment_id: b.payment_id,
              currency: "INR",
            }
          : await provider.refund(b.payment_id, b.amount, key);
      transaction(() => recordRefund(booking(b.ref, user, true), result));
      return summary(booking(b.ref, user, true), true);
    });
  }
  async function webhook(raw, headers) {
    const message = provider.parseWebhook(raw, headers["x-razorpay-signature"]);
    if (!message) return;
    const id = crypto
      .createHash("sha256")
      .update(String(headers["x-razorpay-event-id"] || ""))
      .update(raw)
      .digest("hex");
    if (get("SELECT event_id FROM provider_events WHERE event_id=?", id)) return;
    if (hosted) return hosted.webhook(message, id);
    let b = message.order
      ? get("SELECT * FROM bookings WHERE order_id=?", message.order)
      : get("SELECT * FROM bookings WHERE payment_id=?", message.payment);
    let payment;
    if (message.refund && !b) {
      // A refund notification can precede the capture notification.
      payment = await provider.paymentById(message.payment);
      b = get("SELECT * FROM bookings WHERE order_id=?", payment.order_id);
    }
    if (!b || b.mode !== mode || b.merchant !== provider.merchant) return;
    if (!message.refund) payment = await provider.paymentById(message.payment);
    const refund = message.refund ? await provider.refundById(message.refund) : null;
    transaction(() => {
      if (
        !run(
          "INSERT OR IGNORE INTO provider_events(event_id,ref,name,created) VALUES(?,?,?,?)",
          id,
          b.ref,
          message.event,
          now(),
        ).changes
      )
        return;
      const currentRow = () => get("SELECT * FROM bookings WHERE ref=?", b.ref);
      if (payment) recordCapture(currentRow(), payment);
      if (refund) recordRefund(currentRow(), refund);
    });
  }
  function updates(user) {
    if (!user) return { items: [], unread: 0 };
    const seen = get("SELECT seen FROM activity_seen WHERE uid=? AND mode=?", user.id, mode)?.seen || 0;
    const events = all(
      `SELECT b.ref AS target,e.created AS at,e.description AS message,b.mode AS mode
     FROM booking_events e JOIN bookings b ON b.ref=e.ref
     WHERE b.mode=? AND (b.uid=? OR (?=1 AND e.actor!='Agency' AND COALESCE(e.event_key,'') NOT IN ('hold','expire','release','order')))
       AND COALESCE(e.event_key,'') NOT IN ('order','link-opened')
     ORDER BY e.created DESC,e.id DESC LIMIT 40`,
      mode,
      user.id,
      Number(user.admin),
    ).map((e) => ({ ...e, type: "booking" }));
    const enquiries = user.admin
      ? all("SELECT id AS target,created AS at FROM enquiries ORDER BY created DESC LIMIT 20").map((r) => ({
          ...r,
          type: "inbox",
          message: "New travel enquiry received.",
        }))
      : all(
          "SELECT id AS target,updated AS at,status FROM enquiries WHERE uid=? AND (status<>'New' OR response<>'') ORDER BY updated DESC LIMIT 20",
          user.id,
        ).map((r) => ({ ...r, type: "enquiry", message: "Your enquiry has an update · " + r.status }));
    const quotes = all(
      "SELECT id AS target,created AS at,enquiry FROM offers WHERE uid=? AND mode=? AND active=1 ORDER BY created DESC LIMIT 20",
      user.id,
      mode,
    ).map((r) => ({ ...r, type: "offer", message: "A private quote is ready for " + r.enquiry + "." }));
    const items = [...events, ...enquiries, ...quotes].sort((a, b) => b.at - a.at).slice(0, 40);
    return { items, unread: items.filter((e) => e.at > seen).length, seen };
  }
  function markSeen(user, body) {
    const at = number(body.at, Number.MAX_SAFE_INTEGER);
    check(at <= Math.max(now(), Date.now()) + 1000, "Refresh your updates.", 409);
    run(
      "INSERT INTO activity_seen(uid,mode,seen) VALUES(?,?,?) ON CONFLICT(uid,mode) DO UPDATE SET seen=max(seen,excluded.seen)",
      user.id,
      mode,
      at,
    );
    return updates(user);
  }
  function quickView(user) {
    if (!user) return null;
    const b = get(
      "SELECT * FROM bookings WHERE uid=? AND mode=? AND merchant=? AND status='held' AND expires>? ORDER BY expires LIMIT 1",
      user.id,
      mode,
      provider.merchant,
      now(),
    );
    if (b) return summary(b);
    const next = get(
      "SELECT * FROM bookings WHERE uid=? AND mode=? AND status IN ('confirmed','cancel_requested') AND json_extract(quote,'$.end')>=? ORDER BY json_extract(quote,'$.start') LIMIT 1",
      user.id,
      mode,
      istToday(now()),
    );
    return next ? summary(next) : null;
  }
  function offersPayload(user, admin = false) {
    return { mode, offers: listOffers(user, admin), serverTime: now() };
  }
  function myBookings(user) {
    return {
      items: all("SELECT * FROM bookings WHERE uid=? ORDER BY created DESC LIMIT 250", user.id).map((b) =>
        summary(b),
      ),
      ...offersPayload(user),
    };
  }
  function dashboard() {
    const rows = all("SELECT * FROM bookings WHERE mode=? ORDER BY updated DESC LIMIT 500", mode);
    const items = rows.map((b) => ({ ...summary(b), lead: JSON.parse(b.traveller_data).names[0] }));
    const totals = get(
      `SELECT COUNT(*) AS total,
       COALESCE(SUM(CASE WHEN pay_status='paid' THEN amount ELSE 0 END),0) AS collected,
       COALESCE(SUM(CASE WHEN pay_status='refunded' THEN amount ELSE 0 END),0) AS refunded,
       SUM(CASE WHEN status='cancel_requested' OR pay_status IN ('refund_pending','refund_failed','review','authorised') THEN 1 ELSE 0 END) AS pending
       FROM bookings WHERE mode=?`,
      mode,
    );
    return { items, totals, ...offersPayload(null, true) };
  }
  function cannotDelete(user) {
    return !!get(
      "SELECT ref FROM bookings WHERE uid=? AND (mode IN ('live','links') OR status IN ('held','confirmed','cancel_requested'))",
      user.id,
    );
  }
  function clearPractice(user) {
    run("DELETE FROM bookings WHERE uid=? AND mode NOT IN ('live','links')", user.id);
  }
  async function route(user, path, body, method) {
    expire();
    const endpoint = method + " " + path;
    if (endpoint === "GET offers")
      return { ...offersPayload(user), unread: updates(user).unread, upcoming: quickView(user) };
    if (endpoint === "POST notices") return operations.publicNotices(body);
    if (endpoint === "POST calendar") return operations.calendar(user, body);
    if (endpoint === "POST availability") {
      check(
        Array.isArray(body.selections) && body.selections.length > 0 && body.selections.length <= 32,
        "Choose up to 32 options at once.",
      );
      const data = catalog();
      const results = body.selections.map((selection) => {
        try {
          const { quote, remaining } = quoteSelection(user, selection, data);
          return { total: quote.total, remaining, duration: quote.duration, image: quote.image };
        } catch (error) {
          if (error instanceof InputError) return { error: error.message };
          throw error;
        }
      });
      return { results, serverTime: now() };
    }
    if (endpoint === "POST estimate") {
      const { slots, ...visible } = quoteSelection(user, body.selection);
      const pending = user
        ? get(
            "SELECT ref FROM bookings WHERE uid=? AND mode=? AND merchant=? AND version=? AND status='held' AND expires>?",
            user.id,
            mode,
            provider.merchant,
            visible.version,
            now(),
          )
        : null;
      return { ...visible, serverTime: now(), existingRef: pending?.ref };
    }
    check(user, "Sign in to continue your booking.", 401);
    if (path.startsWith("admin/")) check(user.admin, "Owner access required.", 403);
    switch (endpoint) {
      case "GET updates":
        return updates(user);
      case "POST seen":
        return markSeen(user, body);
      case "GET mine":
        return myBookings(user);
      case "POST detail": {
        const b = booking(body.ref, user, true);
        return { ...summary(b, true), own: b.uid === user.id, serverTime: now() };
      }
      case "POST hold":
        return hold(user, body);
      case "POST change/estimate":
        return move(user, body, false);
      case "POST change/confirm":
        return move(user, body, true);
      case "POST checkout":
        return beginPayment(user, body);
      case "POST demo":
        return demo(user, body);
      case "POST verify":
        return verify(user, body);
      case "POST reconcile":
        return reconcile(user, body.ref);
      case "POST cancel":
        return cancel(user, body);
      case "GET admin/dashboard":
        return dashboard();
      case "POST admin/calendar":
        return operations.calendar(user, body, true);
      case "POST admin/adjust":
        return operations.adjust(body);
      case "POST admin/manifest":
        return operations.manifest(body);
      case "POST admin/notice":
        return operations.announce(body);
      case "POST admin/ledger":
        return operations.ledger(body);
      case "POST admin/publish":
        return publish(body, user);
      case "POST admin/visibility":
        return editOffer(body);
      case "POST admin/manage":
        return manage(user, body);
      case "POST admin/refund":
        return approveRefund(user, body);
      default:
        throw new InputError("Not found.", 404);
    }
  }
  return {
    route,
    webhook,
    expire,
    cannotDelete,
    clearPractice,
    mode,
    watch,
    stop: () => {
      stopping = true;
    },
  };
}
module.exports = { createBookings };
