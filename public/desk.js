"use strict";
function createDesk(ctx) {
  const {
    $,
    $$,
    esc,
    icon,
    fmt,
    portal,
    state,
    data,
    labels,
    notify,
    show,
    dialog,
    price,
    span,
    art,
    link,
    action,
    values,
    asText,
    pill,
    head,
    empty,
    modeNote,
    api,
    run,
    indiaDate,
    addDays,
    go,
    refresh,
    unit,
    suggestions,
  } = ctx;
  const access = () => {
    if (!state.user?.admin) throw Error("Sign in to the agency owner account to access the booking desk.");
  };
  const modeName = (mode) =>
    ({
      links: "Hosted payment links",
      live: "Live payments",
      test: "Razorpay test",
      demo: "Practice",
      enquiry: "Enquiries only",
    })[mode];
  const needsReview = (b) =>
    b.status === "cancel_requested" ||
    ["refund_pending", "refund_failed", "review", "authorised"].includes(b.payment);
  const needsService = (b) => b.status === "confirmed" && b.payment === "paid" && !b.fulfilment;
  const metrics = (t) =>
    `<div class="shop-metrics">${[
      ["Reservations", t.total],
      ["Paid balance", price(t.collected)],
      ["Refunded", price(t.refunded)],
      ["Needs review", t.pending || 0],
    ]
      .map(([key, value]) => `<div class="shop-panel"><p>${key}</p><strong>${value}</strong></div>`)
      .join("")}</div>`;
  const deskLink = () => link("#desk", "Booking desk");
  function lines(items) {
    return items
      .map(
        (b) => `<a class="shop-panel desk-item" href="#booking/${b.ref}">
      <div><strong>${esc(b.lead)}</strong><small>${b.ref}</small></div>
      <div><b>${esc(b.title)}</b><small>${fmt(b.start)} · ${esc(b.route)}</small></div>
      <div>${pill(b.status, needsReview(b) ? "warn" : b.status === "confirmed" ? "ok" : "")}<small>${asText(b.payment)}${needsService(b) ? " · Service due" : ""}</small></div>
      <b>${price(b.amount)}</b>${icon("chevron-right")}</a>`,
      )
      .join("");
  }
  function listings(offers) {
    return offers
      .map(
        (o) => `<article class="shop-panel desk-offer">${art(o.image)}
      <div><div class="shop-actions">${pill(o.active ? "Published" : "Paused", o.active ? "ok" : "")}${pill(o.enquiry || labels[o.kind])}</div>
      <h3>${esc(o.title)}</h3><p>${esc(o.from ? o.from + " → " + o.to : o.to)} · ${span(o.first, o.last)} · ${o.time} IST</p>
      <small>${o.privateSale ? "Private quote for " + o.occupancy : "Daily capacity " + o.capacity} · Reference ${esc(o.evidence)}</small></div>
      <div><b>${price(o.price)} ${unit(o)}</b>
      <div class="shop-actions">${o.active && !o.privateSale ? link("#offer/" + o.id, "View", "arrow-up-right") : ""}
      ${link("#calendar/" + o.id, "Dates", "calendar-days")}<button class="secondary" data-toggle-offer="${o.id}">${o.active ? "Pause" : "Publish"}</button></div></div></article>`,
      )
      .join("");
  }
  async function dashboard({ query, paint, onPoll, current }) {
    access();
    let result = await api("admin/dashboard");
    let section = query.tab === "listings" ? "Listings" : "Bookings";
    const publishLink = ["enquiry", "links"].includes(result.mode)
      ? ""
      : `<a class="primary" href="#publish">${icon("plus")}New listing</a>`;
    if (
      !paint(
        "Booking desk",
        head(
          link("#home", "Home"),
          "Booking desk",
          modeName(result.mode) + " · All amounts in INR",
          `<div class="shop-actions">${link("#ledger", "Payment report", "receipt-text")}<button class="secondary" data-action="admin">Enquiry inbox</button>${publishLink}</div>`,
        ) +
          modeNote(result.mode) +
          `<div id="agency-metrics"></div><div class="booking-tools"><div class="pills">${["Bookings", "To fulfil", "Review", "Listings"].map((label) => `<button data-section="${label}">${label}</button>`).join("")}</div>
        <input id="desk-filter" type="search" aria-label="Filter bookings or listings" placeholder="Name, reference or status"></div>
        <div class="row desk-reload"><small id="desk-count"></small>${action("desk-refresh", "Refresh", "refresh-cw", "link")}</div>
        <div class="shop-stack" id="desk-list"></div>`,
      )
    )
      return;
    async function update() {
      const fresh = await api("admin/dashboard");
      if (!current()) return;
      if (
        JSON.stringify([result.items, result.offers, result.totals]) ===
        JSON.stringify([fresh.items, fresh.offers, fresh.totals])
      )
        return;
      result = fresh;
      render();
    }
    function render() {
      const term = $("#desk-filter").value.toLowerCase().trim();
      const offers = section === "Listings";
      $("#agency-metrics").innerHTML = metrics(result.totals);
      $$("[data-section]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.section === section));
      const selected = (offers ? result.offers : result.items)
        .filter((item) =>
          section === "Review" ? needsReview(item) : section === "To fulfil" ? needsService(item) : true,
        )
        .filter((item) =>
          [
            item.lead,
            item.ref,
            item.title,
            item.route,
            item.kind,
            item.status,
            item.payment,
            item.enquiry,
            item.evidence,
            item.to,
            item.from,
          ]
            .join(" ")
            .toLowerCase()
            .includes(term),
        );
      $("#desk-count").textContent =
        selected.length + " shown · " + (offers ? "All listings" : "Latest 500 reservations");
      $("#desk-list").innerHTML =
        (offers ? listings(selected) : lines(selected)) ||
        empty(
          "Nothing here yet",
          term
            ? "Try a different name or reference."
            : offers
              ? "Publish an offer to make inventory available on Flyfate."
              : "Reservations in this category will appear here.",
          offers ? publishLink : "",
          "clipboard-list",
        );
      $$("[data-toggle-offer]").forEach(
        (b) =>
          (b.onclick = () =>
            run(b, async () => {
              const offer = result.offers.find((o) => o.id === b.dataset.toggleOffer);
              await api("admin/visibility", { id: offer.id, updated: offer.updated, active: !offer.active });
              await Promise.all([update(), refresh()]);
              notify(offer.active ? "Listing paused. Existing bookings stay active." : "Listing published");
            })),
      );
    }
    $$("[data-section]").forEach(
      (b) =>
        (b.onclick = () => {
          section = b.dataset.section;
          $("#desk-filter").value = "";
          render();
          history.replaceState(null, "", section === "Listings" ? "#desk?tab=listings" : "#desk");
        }),
    );
    $("#desk-filter").oninput = render;
    $("#desk-refresh").onclick = (e) => run(e.currentTarget, update);
    render();
    onPoll(update);
  }
  const images = [
    "dubai",
    "goa",
    "paris",
    "manali",
    "london",
    "mumbai",
    "singapore",
    "delhi",
    "phi-phi",
    "stay",
    "suite",
    "resort",
    "lodge",
    "car",
    "bus",
    "rail",
    "plane",
  ];
  async function publish({ id, paint, current }) {
    access();
    if (data.paymentMode === "links" && !id)
      throw Error("Open a signed-in enquiry to create a private payment link offer.");
    if (data.paymentMode === "enquiry") throw Error("Configure checkout before publishing a listing.");
    const enquiry = id ? (await portal.api("admin/inbox")).items.find((r) => r.id === id && r.uid) : null;
    if (id && !enquiry) throw Error("Choose an enquiry from a registered traveller.");
    const title = id ? "Private offer" : "New listing";
    const date = addDays(indiaDate(), 7);
    const number = (key, label, max, defaultValue = 1) =>
      `<label>${label}<input type="number" name="${key}" required min="1" max="${max}" value="${defaultValue}"></label>`;
    const field = (key, label, limit) =>
      `<label>${label}<input name="${key}" maxlength="${limit}" required></label>`;
    const dateField = (key, label) =>
      `<label>${label}<input type="date" name="${key}" min="${indiaDate()}" max="${addDays(indiaDate(), 366)}" value="${date}" required></label>`;
    const types = Object.keys(labels);
    if (
      !paint(
        title,
        head(
          deskLink(),
          title,
          id
            ? "Visible only to the traveller who sent this enquiry."
            : "A fixed price for each available service date.",
        ) +
          modeNote() +
          `<form id="publish-form" class="shop-cols">
      <div class="shop-stack"><section class="shop-panel shop-stack">
      <h2>Service details</h2>
      ${id ? `<div class="shop-note"><div><b>${esc(enquiry.name)} · ${esc(id)}</b><p class="multiline">${esc(enquiry.message)}</p></div></div>` : ""}
      <label>Travel service<select name="kind">${types.map((k) => `<option value="${k}">${labels[k]}</option>`).join("")}</select></label>
      ${field("title", "Listing title", 95)}
      <div id="offer-fields" class="field-pair"></div>
      <div class="field-pair">${dateField("first", id ? "Departure date" : "First day")}${id ? "" : dateField("last", "Last day (inclusive)")}
      <label>Start time (IST)<input name="time" type="time" required value="10:00"></label>
      <label>Illustration<select name="image">${images.map((v) => `<option value="${v}">${asText(v)}</option>`).join("")}</select></label></div>
      <label>What’s included<textarea name="details" required minlength="8" maxlength="1600" placeholder="Specify the service, exact route, duration, inclusions, exclusions and meeting point." rows="5"></textarea></label>
      <label>Changes & cancellations<textarea name="terms" required minlength="8" maxlength="900" placeholder="State the cancellation deadlines, refund terms and how to request changes." rows="4"></textarea></label>
      </section></div><aside class="shop-panel shop-side shop-stack">
      <div class="quote-image" id="offer-preview"></div><h2>Price & availability</h2>
      <label><span id="offer-price"></span><input name="price" inputmode="decimal" type="number" required min="1" max="1000000" step="0.01"></label>
      <small>Include all mandatory charges and taxes. One date holds one daily allotment. Avoid duplicate listings for the same inventory.</small>
      ${field("evidence", "Internal supplier or allotment reference", 120)}
      ${!id ? '<label class="check-line"><input type="checkbox" name="flexible">Allow one free date change at the same price, before supplier confirmation.</label>' : ""}
      ${
        data.paymentMode === "links"
          ? `<h3>Hosted checkout</h3><p>Use one new standard payment link for the exact full total. Set its reference ID to <b>${esc(id)}</b> and disable partial payments.</p>
       <label>Razorpay short link<input type="url" required name="linkUrl" placeholder="https://rzp.io/rzp/…"></label><label class="check-line"><input type="checkbox" name="linkAttest" required>I verified the business, amount, expiry and reference. I will cancel the link in Razorpay if the reservation expires or is released.</label>
       <label>Owner password<input type="password" autocomplete="current-password" name="current" required></label>`
          : ""
      }
      <label class="check-line"><input name="attest" type="checkbox" required>${["links", "live"].includes(data.paymentMode) ? "I have confirmed inventory, fulfilment arrangements, pricing and permission to sell for every date listed." : "I understand this listing is for practice only and will not appear in live mode."}</label>
      <button class="primary">${icon("check")}Publish ${id ? "private offer" : "listing"}</button>
      </aside></form>`,
      )
    )
      return;
    const form = $("#publish-form"),
      f = form.elements;
    const preview = () => ($("#offer-preview").innerHTML = art(f.image.value) + "<span>Illustration</span>");
    function change() {
      const k = f.kind.value,
        from = !id && !["hotels", "journeys"].includes(k);
      const loc = (name, label) =>
        `<label>${label}<input name="${name}" list="places" required maxlength="100"></label>`;
      $("#offer-fields").innerHTML = `<datalist id="places">${
        k !== "journeys"
          ? suggestions(k)
              .map((p) => `<option value="${esc(p)}"></option>`)
              .join("")
          : ""
      }</datalist>${from ? loc("from", "From") : ""}${loc("to", id ? "Full route or destination" : from ? "To" : "Destination")}
        ${id ? "" : number("capacity", { hotels: "Rooms", cabs: "Cars", buses: "Numbered seats" }[k] || "Places per date", k === "buses" ? 60 : 500)}
        ${id || ["hotels", "cabs"].includes(k) ? number("occupancy", id ? "Travellers in quote" : k === "hotels" ? "Guests per room" : "Passengers per car", 12) : ""}
        ${k === "journeys" ? number("days", "Days", 45) : ""}${k === "flights" && !id ? `${number("minutes", "Duration in minutes", 2160, 120)}<label>Cabin<select name="cabin"><option>Economy</option><option>Business</option></select></label><label class="check-line"><input type="checkbox" name="direct">Non-stop flight</label>` : ""}`;
      $("#offer-price").textContent = "Price in ₹ · " + unit({ kind: k, privateSale: !!id });
      f.image.value = {
        flights: "plane",
        buses: "bus",
        cabs: "car",
        hotels: "stay",
        trains: "rail",
        journeys: "goa",
      }[k];
      preview();
    }
    change();
    f.kind.onchange = change;
    f.image.onchange = preview;
    f.first.onchange = () => {
      if (f.last) {
        f.last.min = f.first.value;
        if (f.last.value < f.first.value) f.last.value = f.first.value;
      }
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const body = values(form);
      for (const key of ["occupancy", "capacity", "days", "minutes"])
        if (key in body) body[key] = Number(body[key]);
      body.flexible = !!body.flexible;
      body.linkAttest = !!body.linkAttest;
      body.direct = !!body.direct;
      body.price = Math.round(Number(body.price) * 100);
      body.attest = f.attest.checked;
      if (id) body.enquiry = id;
      run(e.submitter, async () => {
        await api("admin/publish", body);
        await refresh();
        if (current()) {
          go("#desk?tab=listings");
          notify(id ? "Private offer added to My bookings." : "Listing published.");
        }
      });
    };
  }
  function controls(b) {
    const canRefund =
      b.mode !== "links" &&
      b.paymentId &&
      !b.refundId &&
      ["paid", "review", "refund_pending"].includes(b.payment);
    return `<section class="shop-panel shop-stack no-print" id="agency-action">
      <h2>Agency actions</h2>
      <form id="manage-reservation" class="shop-stack">
      <label>Customer update<select name="action">
      ${needsService(b) || (b.status === "confirmed" && b.payment === "paid") ? '<option value="fulfil">Add supplier confirmation</option>' : ""}
      <option value="note">Send a booking update</option>
      ${b.status === "cancel_requested" && b.payment === "paid" ? '<option value="decline">Decline cancellation</option>' : ""}</select></label>
      <label>Message to traveller<textarea name="message" required maxlength="500" minlength="2" placeholder="Visible to the traveller in My bookings"></textarea></label>
      <button class="secondary">Publish update</button></form>
      ${b.mode === "links" ? "<p>Handle link expiry and full refunds in the business Razorpay dashboard. A verified webhook updates this record.</p>" : ""}${canRefund ? action("issue-refund", b.payment === "refund_pending" ? "Check or resume refund" : "Cancel & refund " + price(b.amount), "rotate-ccw", "bad") : ""}</section>`;
  }
  function wire(b, reload) {
    $("#manage-reservation").onsubmit = (e) => {
      e.preventDefault();
      const fields = values(e.target);
      run(e.submitter, async () => {
        await api("admin/manage", { ref: b.ref, updated: b.updated, ...fields });
        reload();
        notify("Customer update published");
      });
    };
    if (!$("#issue-refund")) return;
    $("#issue-refund").onclick = () => {
      show(
        "Confirm full refund",
        `<form id="refund-confirm"><h3>${price(b.amount)} · ${esc(b.ref)}</h3>
      <p>${esc(b.title)} · ${esc(b.travellers.names[0])}</p>
      <p>${b.mode === "live" ? "This sends a full refund request to Razorpay. Separately cancel any arrangements with the supplier." : "This is a practice refund only."}</p>
      ${b.mode === "demo" ? "" : '<label>Owner password<input type="password" name="current" required autocomplete="current-password"></label>'}
      <label class="check-line"><input name="confirm" required type="checkbox">I confirm the amount and release of this booking after refund.</label>
      <button class="primary">${b.mode === "live" ? "Issue" : "Simulate"} full refund</button></form>`,
      );
      $("#refund-confirm").onsubmit = (e) => {
        e.preventDefault();
        const f = values(e.target);
        run(e.submitter, async () => {
          const result = await api("admin/refund", {
            ref: b.ref,
            amount: b.amount,
            current: f.current,
            confirm: !!f.confirm,
          });
          dialog.close();
          reload();
          notify(asText(result.payment));
        });
      };
    };
  }
  return { dashboard, publish, controls, wire };
}
