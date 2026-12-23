"use strict";
function createCheckout(ctx) {
  const {
    $,
    $$,
    state,
    data,
    esc,
    icon,
    portal,
    plural,
    notify,
    show,
    dialog,
    practice,
    price,
    span,
    stamp,
    art,
    link,
    action,
    values,
    pill,
    head,
    empty,
    modeNote,
    api,
    run,
    now,
    indiaDate,
    go,
    cards,
    desk,
    codes,
  } = ctx;
  const real = (mode) => ["live", "links"].includes(mode);
  const pathOf = (ref) => "#booking/" + encodeURIComponent(ref);
  const backToResults = () => link("#search", "Edit search");
  const statusWords = {
    held: "On hold",
    confirmed: "Confirmed",
    cancel_requested: "Cancellation requested",
    cancelled: "Cancelled",
    expired: "Expired",
  };
  const payWords = {
    authorised: "Awaiting capture",
    pending: "Unpaid",
    paid: "Paid",
    refund_pending: "Refund in progress",
    refunded: "Refunded",
    review: "Payment under review",
    refund_failed: "Refund failed",
  };
  const status = (b) =>
    pill(
      statusWords[b.status],
      b.status === "confirmed" ? "ok" : b.status === "cancel_requested" ? "warn" : "",
    ) +
    pill(
      payWords[b.payment],
      b.payment === "paid" ? "ok" : ["review", "refund_failed"].includes(b.payment) ? "warn" : "",
    );
  const practiceLabel = (b) => (real(b.mode) ? "" : pill(b.mode === "test" ? "Test" : "Practice", "warn"));
  const steps = (n) =>
    `<ol class="shop-steps" aria-label="Booking steps">${["Travellers", "Payment", "Confirmation"].map((name, i) => `<li class="${n >= i ? "reached" : ""}" ${n === i ? 'aria-current="step"' : ""}><span>${n > i ? icon("check") : i + 1}</span>${name}</li>`).join("")}</ol>`;
  function summary(q) {
    return `<section class="shop-panel total-panel">
      <div class="quote-image">${art(q.image)}<span>Illustration</span></div>
      <div class="quote-heading">${icon(codes[q.kind])}<h2>${esc(q.title)}</h2></div>
      <strong>${esc(q.route)}</strong>
      <p>${span(q.start, q.end)} · ${q.time} IST</p>
      <p>${plural(q.people, "traveller")}${q.duration ? " · " + esc(q.duration) : ""}</p>
      <div class="cost-list">${q.items.map((i) => `<div><div>${esc(i.label)}<small>${i.qty} × ${price(i.unit)}</small></div><strong>${price(i.amount)}</strong></div>`).join("")}
      <div><strong>Total · INR</strong><b class="shop-amount">${price(q.total)}</b></div></div>
      <small>Full amount for the services listed.</small></section>`;
  }
  const details = (q) =>
    `<section class="shop-panel"><h2>What’s included</h2>${q.details.map((t) => `<p class="multiline">${esc(t)}</p>`).join("")}<h3>Booking & cancellation terms</h3><p class="multiline">${esc(q.terms)}</p>${q.flexible ? "<p>Includes one free date change before service confirmation, at least 15 minutes before departure. The same service, price, terms, trip length and party must be available.</p>" : ""}</section>`;
  function seatMap(count, unavailable, people) {
    return `<section class="shop-panel"><div class="row"><h2>Choose ${plural(people, "seat")}</h2><b id="seat-count" aria-live="polite">0 / ${people}</b></div>
      <p>Seat numbers follow the order you select them, starting with the lead traveller.</p>
      <div class="seat-grid" aria-label="Seat map"><div>Front ${icon("bus")}</div>${Array.from({ length: count }, (_, i) => `<button class="bus-seat" type="button" aria-label="Seat ${i + 1}" value="${i + 1}" ${unavailable.includes(i + 1) ? "disabled" : ""} aria-pressed="false">${i + 1}</button>`).join("")}</div>
      <div class="seat-key"><span>Available</span><span>Selected</span><span>Unavailable</span></div></section>`;
  }
  function wireSeats(q) {
    const seats = [];
    $$(".bus-seat").forEach(
      (button) =>
        (button.onclick = () => {
          const n = Number(button.value);
          if (seats.includes(n)) seats.splice(seats.indexOf(n), 1);
          else if (seats.length >= q.people) return notify("Deselect a seat to change your choice.");
          else seats.push(n);
          button.setAttribute("aria-pressed", seats.includes(n));
          $("#seat-count").textContent = seats.length + " / " + q.people;
          for (let i = 0; i < q.people; i++)
            if ($("#seat-" + i)) $("#seat-" + i).textContent = seats[i] ? "· Seat " + seats[i] : "";
        }),
    );
    return seats;
  }
  function parseChoice(query) {
    const fields = ["kind", "id", "date", "source", "cabin", "returnId", "end", "from", "to", "time"];
    const selection = Object.fromEntries(
      fields.filter((k) => Object.hasOwn(query, k)).map((k) => [k, query[k]]),
    );
    for (const key of ["people", "room", "rooms"])
      if (Object.hasOwn(query, key)) selection[key] = Number(query[key]);
    return selection;
  }
  async function reviewPage({ query, paint, current, reload }) {
    const selection = parseChoice(query);
    const { quote: q, version, taken, existingRef } = await api("estimate", { selection });
    const back =
      q.source === "agency"
        ? link("#offer/" + q.id, "Offer details")
        : q.kind === "journeys"
          ? link("#holiday/" + q.id, "Holiday details")
          : backToResults();
    const formHtml = state.user
      ? `<form id="hold-form" class="shop-stack">
      ${existingRef ? `<div class="shop-panel"><h3>You already have a hold for this service</h3><p>Check your existing hold before starting another reservation.</p>${link(pathOf(existingRef), "Resume payment", "wallet-cards")}</div>` : ""}${q.seatCount ? seatMap(q.seatCount, taken, q.people) : ""}
      <section class="shop-panel shop-stack">
      <h2>Traveller details</h2>
      <p>${practice() ? "Use made-up names and contact details for practice." : "Enter names exactly as they appear on travel documents."}</p>
      <div class="field-pair">
      ${Array.from({ length: q.people }, (_, i) => `<label><span>${i === 0 ? "Lead traveller" : "Traveller " + (i + 1)} <small id="seat-${i}"></small></span><input name="traveller" minlength="2" maxlength="80" value="${esc(i === 0 ? state.user.name : "")}" placeholder="Full name" required autocomplete="${i === 0 ? "name" : "off"}"></label>`).join("")}
      </div><div class="field-pair"><label>Contact email<input type="email" readonly value="${esc(state.user.email)}"></label><label>Mobile with country code<input type="tel" name="phone" required minlength="7" maxlength="24" placeholder="+91 98765 43210" autocomplete="${practice() ? "off" : "tel"}"></label></div>
      <label>Requests for the agency (optional)<textarea name="note" rows="3" maxlength="400" placeholder="For example, I’d prefer a quiet room"></textarea></label>
      <small>Requests depend on availability. Leave out payment details, ID numbers and sensitive information.</small></section>
      ${details(q)}
      <section class="shop-panel shop-stack">
      <label class="check-line"><input name="agree" type="checkbox" required>${real(q.mode) ? "I accept the booking and cancellation terms and have permission to enter these traveller details." : "I accept these terms and understand that this is a practice booking only."}</label>
      <div class="shop-actions"><button class="primary" id="reserve">Hold for 15 minutes ${icon("arrow-right")}</button>
      <button type="button" class="link" data-action="privacy">Privacy & terms</button></div>
      <small>Review the full ${price(q.total)} payment on the next screen. Your hold expires automatically.</small></section></form>`
      : `<div class="shop-stack"><section class="shop-panel shop-stack"><h2>Sign in to reserve</h2><p>Keep your booking, payment updates and receipt together in your Flyfate account.</p>
      ${action("login-shop", "Sign in or create account", "user-round", "primary")}</section>${details(q)}</div>`;
    if (
      !paint(
        "Review your trip",
        head(back, "Review your trip", span(q.start, q.end), steps(0)) +
          modeNote(q.mode) +
          `<div class="shop-cols checkout-cols">${formHtml}<aside class="shop-side">${summary(q)}</aside></div>`,
      )
    )
      return;
    if (!state.user) return;
    const seats = wireSeats(q);
    const requestKey = crypto.randomUUID();
    const form = $("#hold-form");
    form.onsubmit = (e) => {
      e.preventDefault();
      if (q.seatCount && seats.length !== q.people) {
        $(".bus-seat:not(:disabled)")?.focus();
        return notify("Choose one seat for every traveller.");
      }
      const f = new FormData(form);
      const travellers = { names: f.getAll("traveller"), phone: f.get("phone"), note: f.get("note"), seats };
      run($("#reserve"), async () => {
        try {
          const b = await api("hold", { selection, version, requestKey, travellers, agree: f.has("agree") });
          if (current()) location.replace(pathOf(b.ref));
        } catch (error) {
          if (
            current() &&
            /seat|availability|price|sold out|updated|changed|window has closed/i.test(error.message)
          ) {
            show(
              "Check availability again",
              `<p>${esc(error.message)}</p>${action("reprice", "Refresh availability", "refresh-cw", "primary")}`,
            );
            $("#reprice").onclick = () => {
              dialog.close();
              reload();
            };
            return;
          }
          throw error;
        }
      });
    };
  }
  function card(b) {
    return `<a class="shop-panel booking-card" href="${pathOf(b.ref)}">${art(b.image)}
      <div><div class="shop-actions">${practiceLabel(b)}${status(b)}</div><h3>${esc(b.title)}</h3><p>${esc(b.route)}</p><small>${span(b.start, b.end)} · ${esc(b.ref)}</small></div>
      <div><strong>${price(b.amount)}</strong><span class="link">${b.canPay ? "Finish payment" : "View details"}${icon("chevron-right")}</span></div></a>`;
  }
  async function mine({ paint, current, onPoll }) {
    let result = await api("mine");
    if (
      !paint(
        "My bookings",
        head(
          link("#home", "Home"),
          "My bookings",
          "Payments, travel details and private quotes",
          action("my-plans", "Saved plans", "bookmark"),
        ) +
          `<section id="my-quotes"></section>
      <div class="booking-tools"><div class="pills">${["All", "Upcoming", "To pay", "Past", "Cancelled"].map((k, i) => `<button data-group="${i}" aria-pressed="${i === 0}">${k}</button>`).join("")}</div><input type="search" id="find-booking" aria-label="Find booking" placeholder="Destination or reference"></div>
      <div id="booking-list" class="shop-stack"></div>`,
      )
    )
      return;
    $("#my-plans").onclick = ctx.trips;
    let selected = 0;
    function render() {
      const quotes = result.offers.filter((o) => o.privateSale);
      $("#my-quotes").innerHTML = quotes.length ? "<h2>Private quotes</h2>" + cards(quotes) : "";
      const keyword = $("#find-booking").value.trim().toLowerCase();
      const groups = [
        () => true,
        (b) => b.end >= indiaDate() && ["confirmed", "cancel_requested"].includes(b.status),
        (b) => b.canPay,
        (b) => b.end < indiaDate() && b.status === "confirmed",
        (b) => ["cancelled", "expired"].includes(b.status),
      ];
      const items = result.items
        .filter(groups[selected])
        .filter((b) =>
          [b.title, b.route, b.ref, b.kind, b.payment, b.status].join(" ").toLowerCase().includes(keyword),
        );
      $("#booking-list").innerHTML =
        items.map(card).join("") ||
        empty(
          result.items.length ? "No matching bookings" : "Your trips will appear here",
          result.items.length
            ? "Try another filter or reference."
            : "Search for a trip or request a personal quote from Flyfate.",
          link("#search", "Find a trip", "search"),
          "luggage",
        );
    }
    $$("[data-group]").forEach(
      (b) =>
        (b.onclick = () => {
          selected = Number(b.dataset.group);
          $$("[data-group]").forEach((s) => s.setAttribute("aria-pressed", s === b));
          render();
        }),
    );
    $("#find-booking").oninput = render;
    render();
    onPoll(async () => {
      const next = await api("mine");
      if (
        current() &&
        JSON.stringify([next.items, next.offers]) !== JSON.stringify([result.items, result.offers])
      ) {
        result = next;
        render();
      }
    });
  }
  let providerScript;
  function loadCheckout() {
    if (window.Razorpay) return Promise.resolve();
    if (!providerScript)
      providerScript = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://checkout.razorpay.com/v1/checkout.js";
        s.onload = resolve;
        s.onerror = () => {
          providerScript = null;
          s.remove();
          reject(Error("Could not open Razorpay. Check your connection and try again."));
        };
        document.head.append(s);
      });
    return providerScript;
  }
  async function pay(b, current, reload) {
    const payload = { ref: b.ref, amount: b.amount };
    let checkout;
    try {
      checkout = await api("checkout", payload);
    } catch (error) {
      reload();
      notify(error.message);
      return;
    }
    if (!current()) return;
    if (checkout.mode === "links") {
      show(
        "Pay on Razorpay",
        `<h3>${price(b.amount)} · ${esc(b.ref)}</h3><p>The checkout opens in a new tab. Confirm the business name and exact amount before paying. Return here afterwards for the signed payment update.</p>
        <a class="primary" href="${esc(checkout.link)}" target="_blank" rel="noopener noreferrer" id="hosted-checkout">Open Razorpay checkout ${icon("arrow-up-right")}</a><p>If payment was debited, do not pay twice. Contact Flyfate if confirmation is delayed.</p>`,
      );
      $("#hosted-checkout").onclick = () => {
        dialog.close();
        reload();
      };
      return;
    }
    if (checkout.mode === "demo") {
      show(
        "Practice payment",
        `<h3>${price(b.amount)} · ${esc(b.ref)}</h3><p>This simulator never collects card or bank information. No money will move.</p>
        ${action("simulate-paid", "Simulate successful payment", "circle-check", "primary")}${action("simulate-decline", "Simulate decline", "circle-x")}`,
      );
      for (const [selector, outcome] of [
        ["#simulate-paid", "success"],
        ["#simulate-decline", "failure"],
      ]) {
        const button = $(selector);
        button.onclick = () =>
          run(button, async () => {
            const res = await api("demo", { ...payload, outcome });
            dialog.close();
            reload();
            notify(
              res.payment === "paid"
                ? "Practice payment recorded"
                : "Payment declined. Your hold is still active.",
            );
          });
      }
      return;
    }
    await loadCheckout();
    if (!current()) return;
    let completing = false;
    const instance = new window.Razorpay({
      key: checkout.key,
      order_id: checkout.order,
      amount: checkout.amount,
      currency: "INR",
      name: "Flyfate Travel Agency",
      description: "Booking " + b.ref,
      prefill: { email: b.travellers.email, name: b.travellers.names[0], contact: b.travellers.phone },
      theme: { color: "#1060ed" },
      handler: async (details) => {
        completing = true;
        try {
          const res = await api("verify", {
            ref: b.ref,
            razorpay_order_id: details.razorpay_order_id,
            razorpay_payment_id: details.razorpay_payment_id,
            razorpay_signature: details.razorpay_signature,
          });
          if (current())
            notify(
              res.payment === "paid" ? "Payment verified" : "Check the payment status before travelling.",
            );
        } catch {
          if (current()) notify("Verification pending. Check payment status before trying again.");
        } finally {
          reload();
        }
      },
      modal: {
        ondismiss: () => {
          if (!completing) reload();
        },
      },
    });
    instance.open();
  }
  function cancelBooking(b, reload) {
    const held = b.status === "held";
    show(
      held ? "Release hold?" : "Request cancellation",
      `<p>${esc(b.title)} · ${price(b.amount)}</p>
      <p>${held ? "This releases the inventory immediately. If you have already paid, check payment status first." : esc(b.quote.terms)}</p>
      <form id="cancel-booking">${held ? "" : '<label>Reason for cancelling<textarea required minlength="3" maxlength="320" name="reason"></textarea></label><p>Flyfate will review your request. Your reservation remains active until the agency processes it.</p>'}
      <button class="primary">${held ? "Release this hold" : "Send cancellation request"}</button></form>${action("keep-booking", "Keep booking")}`,
    );
    $("#keep-booking").onclick = () => dialog.close();
    $("#cancel-booking").onsubmit = (e) => {
      e.preventDefault();
      const f = values(e.target);
      run(e.submitter, async () => {
        await api("cancel", { ref: b.ref, reason: f.reason });
        dialog.close();
        reload();
      });
    };
  }

  function calendar(b) {
    const clean = (t) =>
      String(t)
        .replace(/\\/g, "\\\\")
        .replace(/\r\n|\r|\n/g, "\\n")
        .replace(/([;,])/g, "\\$1");
    const fold = (s) => {
      let text = "",
        length = 0;
      const encoder = new TextEncoder();
      for (const c of s) {
        const bytes = encoder.encode(c).length;
        if (length + bytes > 74) {
          text += "\r\n ";
          length = 1;
        }
        text += c;
        length += bytes;
      }
      return text;
    };
    const day = (s) => s.replaceAll("-", "");
    const content =
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Flyfate//Travel//EN",
        "BEGIN:VEVENT",
        "UID:" + b.ref + "@flyfate",
        "DTSTAMP:" +
          new Date()
            .toISOString()
            .replace(/[-:]/g, "")
            .replace(/\.\d+Z/, "Z"),
        "DTSTART;VALUE=DATE:" + day(b.start),
        "DTEND;VALUE=DATE:" + day(ctx.addDays(b.end, 1)),
        "SUMMARY:" + clean((real(b.mode) ? "" : "PRACTICE · ") + b.title),
        "LOCATION:" + clean(b.route),
        "DESCRIPTION:" +
          clean("Flyfate " + b.ref + " · Start " + b.quote.time + " IST. Check My bookings for updates."),
        "END:VEVENT",
        "END:VCALENDAR",
      ]
        .map(fold)
        .join("\r\n") + "\r\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type: "text/calendar;charset=utf-8" }));
    a.download = "Flyfate-" + b.ref + ".ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  function statusInfo(b) {
    if (b.payment === "authorised")
      return "Your payment is authorised and awaiting capture. Do not pay again. Check payment status for updates.";
    if (b.payment === "review")
      return "Your payment needs agency review. Do not pay again. Contact Flyfate with this reference.";
    if (b.payment === "refund_pending")
      return "Flyfate has requested a full refund. Check back here for the provider’s response.";
    if (b.payment === "refund_failed")
      return "The refund could not be completed. Contact the agency with this reference.";
    if (b.payment === "refunded")
      return real(b.mode)
        ? "The payment provider has processed the full refund."
        : "The practice refund is complete.";
    if (b.status === "cancel_requested") return "The agency is reviewing your cancellation request.";
    if (b.status === "expired")
      return "This hold has expired. If money was debited, check the payment status and contact Flyfate before booking again.";
    if (b.status === "cancelled") return "This reservation has been released.";
    if (b.status === "held") return "Your price and availability are held until " + stamp(b.expires) + ".";
    if (!real(b.mode)) return "Practice complete. This receipt cannot be used for travel.";
    return b.fulfilment
      ? "Check the agency’s service details before departure."
      : "Your agency reservation is confirmed. Flyfate will add the service details here. This receipt is not a supplier ticket.";
  }
  function paymentBox(b, owner) {
    const held = b.status === "held",
      paid = b.payment === "paid";
    const record = (label, value) => (value ? `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>` : "");
    const payLabel = b.mode === "demo" ? "Practice payment" : b.mode === "test" ? "Test payment" : "Pay";
    return `<section class="shop-panel payment-box shop-stack">
      <div class="shop-actions">${practiceLabel(b)}${status(b)}</div>
      <h2>${paid ? "Payment receipt" : held && b.canPay ? "Complete payment" : "Booking status"}</h2>
      <p>${esc(statusInfo(b))}</p>
      ${held ? `<div class="timer-box">${icon("clock-3")}Time left <strong id="time-left"></strong></div>` : ""}
      <dl class="shop-data">${record("Reference", b.ref)}${record("Created", stamp(b.created))}${record("Order", b.orderId)}${record("Payment", b.paymentId)}${record("Paid", b.paidAt && stamp(b.paidAt))}${record("Refund", b.refundId)}${record("Refunded", b.refundedAt && stamp(b.refundedAt))}${record(b.payment === "refunded" ? "Amount refunded" : b.paidAt ? "Amount received" : "Booking total", price(b.amount))}</dl>
      ${b.canPay && owner ? `${action("pay-booking", payLabel + " · " + price(b.amount), "wallet-cards", "primary")}<small>${b.mode === "demo" ? "Practice only. No money will be collected." : "Razorpay will open a secure payment window. Check status here if checkout is interrupted."}</small>` : ""}
      <div class="shop-actions no-print">
        ${action("check-status", b.orderId ? "Check payment status" : "Refresh status", "refresh-cw", "link")}
        ${!held ? action("print-receipt", "Print or save PDF", "printer", "link") : ""}
        ${b.status === "confirmed" && paid ? action("add-calendar", "Add to calendar", "calendar-plus", "link") : ""}
      </div>
      ${b.reason ? `<p class="multiline">Cancellation reason · ${esc(b.reason)}</p>` : ""}
      ${b.original ? `<p>Moved from ${span(b.original.start, b.original.end)} on ${stamp(b.original.changedAt)}. The original total was retained.</p>` : ""}
      ${owner && b.canChange ? link("#change/" + b.ref, "Change travel dates", "calendar-sync") : ""}
      ${owner && (b.canPay || (b.canCancel && paid)) ? action("cancel-trip", held ? "Release hold" : "Request cancellation", "", "bad") : ""}</section>`;
  }
  async function detail({ id, paint, current, onPoll, cleanup, reload }) {
    const get = () => api("detail", { ref: id });
    const b = await get();
    if (!current()) return;
    const t = b.travellers,
      owner = b.own;
    const heading =
      b.payment === "review"
        ? "Payment under review"
        : b.payment === "authorised"
          ? "Awaiting payment confirmation"
          : b.status === "confirmed" && b.payment === "paid"
            ? real(b.mode)
              ? "Booking confirmed"
              : "Practice booking confirmed"
            : b.status === "held"
              ? "Your reservation"
              : statusWords[b.status];
    const back =
      state.user.admin && !owner ? link("#desk", "Booking desk") : link("#bookings", "My bookings");
    const progress =
      owner && ["held", "confirmed"].includes(b.status) ? steps(b.status === "held" ? 1 : 2) : "";
    const adminForm = state.user.admin && b.mode === data.paymentMode ? desk.controls(b) : "";
    const timeline = `<section class="shop-panel timeline"><h2>Booking activity</h2><ol>${b.timeline
      .slice()
      .reverse()
      .map(
        (e) =>
          `<li><strong>${esc(e.actor)}</strong><small>${stamp(e.created)}</small><p class="multiline">${esc(e.description)}</p></li>`,
      )
      .join("")}</ol></section>`;
    paint(
      heading,
      head(back, heading, b.ref, progress) +
        `<div class="receipt-brand"><img src="assets/flyfate.svg" width="128" alt="Flyfate Travel Agency"> ${esc(ctx.config.agencyEmail)}</div>` +
        modeNote(b.mode) +
        `<div class="shop-cols booking-cols"><div class="shop-stack">
        ${paymentBox(b, owner)}${adminForm}
        ${b.fulfilment ? `<section class="shop-panel"><h2>Agency service details</h2><p class="multiline">${esc(b.fulfilment)}</p></section>` : ""}
        <section class="shop-panel"><h2>Travellers</h2><ol class="people-list">${t.names.map((name, i) => `<li>${esc(name)}${t.seats[i] ? pill("Seat " + t.seats[i]) : ""}</li>`).join("")}</ol>
        <p>${esc(t.email)} · ${esc(t.phone)}</p>${t.note ? `<p class="multiline">Request · ${esc(t.note)}</p>` : ""}</section>
        ${details(b.quote)}${timeline}</div>
        <aside class="shop-side shop-stack">${summary(b.quote)}${owner ? action("booking-support", "Get help with this booking", "headset") : ""}${state.user.admin ? link("#desk", "Booking desk") : ""}</aside></div>`,
    );
    if (adminForm) desk.wire(b, reload);
    if ($("#pay-booking"))
      $("#pay-booking").onclick = (e) => run(e.currentTarget, () => pay(b, current, reload));
    if ($("#print-receipt")) $("#print-receipt").onclick = () => window.print();
    if ($("#add-calendar")) $("#add-calendar").onclick = () => calendar(b);
    if ($("#cancel-trip")) $("#cancel-trip").onclick = () => cancelBooking(b, reload);
    if ($("#booking-support"))
      $("#booking-support").onclick = () => portal.support("Booking " + b.ref + " · " + b.title + "\n");
    $("#check-status").onclick = (e) =>
      run(e.currentTarget, async () => {
        const item = await api("reconcile", { ref: id });
        if (current()) {
          reload();
          notify(payWords[item.payment] + " · " + statusWords[item.status]);
        }
      });
    if ($("#time-left")) {
      const counter = $("#time-left");
      const tick = () => {
        const seconds = Math.max(0, Math.ceil((b.expires - now()) / 1000));
        counter.textContent = [Math.floor(seconds / 60), seconds % 60]
          .map((x) => String(x).padStart(2, "0"))
          .join(":");
        if (seconds === 0 && current()) {
          clearInterval(timer);
          if ($("#simulate-paid")) dialog.close();
          if ($("#pay-booking")) $("#pay-booking").disabled = true;
          setTimeout(reload, 600);
        }
      };
      const timer = setInterval(tick, 1000);
      cleanup(() => clearInterval(timer));
      tick();
    }
    onPoll(async () => {
      const next = await get();
      if (!current() || document.activeElement?.closest("#agency-action")) return;
      if (
        next.updated !== b.updated ||
        next.timeline.length !== b.timeline.length ||
        next.payment !== b.payment ||
        next.status !== b.status
      )
        reload();
    });
  }
  async function change({ id, paint, current }) {
    const b = await api("detail", { ref: id });
    const back = link(pathOf(id), "Back to booking");
    if (!b.own || !b.canChange) {
      paint(
        "Change dates",
        empty("Date changes unavailable", "Please contact Flyfate to discuss your options.", back),
      );
      return;
    }
    if (
      !paint(
        "Change travel dates",
        head(back, "Change travel dates", b.title + " · " + b.ref) +
          modeNote(b.mode) +
          '<div class="shop-cols"><div class="shop-stack"><form id="new-dates" class="shop-panel shop-stack"><h2>Pick a new start date</h2><p>Your current booking stays in place until you confirm. The service, duration, travellers and total will stay the same.</p>' +
          '<label>New start date<input name="date" type="date" required min="' +
          indiaDate() +
          '" max="' +
          ctx.addDays(indiaDate(), 366) +
          '"></label><button class="secondary">Check new dates</button></form><div id="date-result"></div></div><aside class="shop-side shop-stack"><h2>Current booking</h2>' +
          summary(b.quote) +
          "</aside></div>",
      )
    )
      return;
    const form = $("#new-dates"),
      box = $("#date-result");
    const input = form.elements.date;
    input.oninput = () => box.replaceChildren();
    form.onsubmit = (e) => {
      e.preventDefault();
      const payload = { ref: id, updated: b.updated, date: input.value };
      run(e.submitter, async () => {
        box.replaceChildren();
        let result;
        try {
          result = await api("change/estimate", payload);
        } catch (error) {
          if (current()) box.innerHTML = ctx.note(error.message, "circle-alert");
          return;
        }
        if (!current() || input.value !== payload.date) return;
        const q = result.quote;
        box.innerHTML =
          '<form id="move-booking" class="shop-stack">' +
          '<section class="shop-panel"><h2>' +
          span(q.start, q.end) +
          "</h2><p>" +
          esc(q.route) +
          " · " +
          q.time +
          " IST</p><p>" +
          price(q.total) +
          " paid · No additional charge</p></section>" +
          (q.seatCount ? seatMap(q.seatCount, result.taken, q.people) : "") +
          details(q) +
          '<label class="check-line"><input type="checkbox" name="accept" required>I accept these dates and terms. This uses my one free date change.</label>' +
          '<button class="primary">Confirm date change</button></form>';
        const seats = wireSeats(q);
        $("#move-booking").onsubmit = (evt) => {
          evt.preventDefault();
          if (q.seatCount && seats.length !== q.people)
            return notify("Choose one new seat for every traveller.");
          run(evt.submitter, async () => {
            await api("change/confirm", { ...payload, seats, version: result.version, agree: true });
            if (current()) {
              go(pathOf(id));
              notify("Travel dates changed");
            }
          });
        };
        box.scrollIntoView({ block: "nearest" });
      });
    };
  }
  return { reviewPage, detail, mine, change };
}
