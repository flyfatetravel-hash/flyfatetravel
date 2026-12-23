"use strict";
function createOperationsUI(ctx) {
  const {
    $,
    $$,
    esc,
    icon,
    notify,
    state,
    price,
    span,
    stamp,
    fmt,
    link,
    action,
    values,
    pill,
    note,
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
  } = ctx;
  const desk = () => link("#desk", "Booking desk");
  const access = () => {
    if (!state.user?.admin) throw Error("Sign in to the agency account to view this report.");
  };
  const minDate = (a, b) => (a > b ? b : a);
  const maxDate = (a, b) => (a > b ? a : b);
  const dayLabel = (day) => fmt(day, { weekday: "short", day: "numeric", month: "short" });
  const labelFor = (kind) => ({ hotels: "rooms", cabs: "vehicles", buses: "seats" })[kind] || "places";
  const validated = (day, otherwise) =>
    /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
      ? day
      : otherwise;
  const dayField = (name, label, day, min, max) =>
    `<label>${label}<input type="date" name="${name}" required value="${day}" ${min ? 'min="' + min + '"' : ""} ${max ? 'max="' + max + '"' : ""}></label>`;
  function dateOptions(o, form, first) {
    const input = form.elements.date;
    const box = document.createElement("div");
    box.className = "calendar-prices";
    form.insertBefore(box, input.closest("label").nextSibling);
    let sequence = 0;
    async function load() {
      const selected = input.value;
      if (!input.validity.valid || !selected) return;
      const index = ++sequence;
      const start = maxDate(first, addDays(selected, -1)),
        last = minDate(o.last, addDays(start, 4));
      try {
        const res = await api("calendar", { id: o.id, first: start, last });
        if (index !== sequence || !form.isConnected) return;
        const current = res.days.find((r) => r.day === selected);
        $("#daily-price", form).textContent = price(current.price);
        box.innerHTML = `<small>${o.kind === "hotels" ? "Rates by night" : "Other service dates"} · ${unit(o)}</small>${res.days.map((r) => `<button type="button" value="${r.day}" aria-pressed="${r.day === selected}" ${!r.remaining ? "disabled" : ""}><span>${dayLabel(r.day)}</span><small>${r.remaining ? r.remaining + " left" : r.open ? "Full" : "Closed"}</small><b>${price(r.price)}</b></button>`).join("")}`;
        $$("button", box).forEach(
          (b) =>
            (b.onclick = () => {
              input.value = b.value;
              input.dispatchEvent(new Event("change"));
            }),
        );
      } catch {
        if (form.isConnected) box.textContent = "Review your selected dates for current availability.";
      }
    }
    input.addEventListener("change", load);
    load();
  }
  async function calendar({ id, query, paint, reload, current, onPoll }) {
    access();
    const offers = (await api("admin/dashboard")).offers;
    const offer = offers.find((o) => o.id === id);
    if (!offer) throw Error("No listing found.");
    const selected = minDate(offer.last, maxDate(offer.first, validated(query.day, indiaDate())));
    const initial = new Date(selected + "T00:00:00Z");
    const first = selected.slice(0, 8) + "01";
    const last = new Date(Date.UTC(initial.getUTCFullYear(), initial.getUTCMonth() + 1, 0))
      .toISOString()
      .slice(0, 10);
    const load = () => api("admin/calendar", { id, first, last });
    const result = await load();
    const { offer: o, days, history } = result;
    const month = fmt(first, { month: "long", year: "numeric" });
    const prefix = "#calendar/" + id + "?day=";
    const nav = (day, text, svg, allowed) =>
      allowed
        ? `<a aria-label="${text}" class="secondary" href="${prefix + day}">${icon(svg)}</a>`
        : `<button disabled aria-label="${text}" class="secondary">${icon(svg)}</button>`;
    const dayBtn = (
      d,
    ) => `<button type="button" value="${d.day}" aria-pressed="${selected === d.day}" class="calendar-day ${!d.valid ? "outside" : !d.open ? "closed" : !d.remaining ? "sold" : d.adjusted ? "adjusted" : ""}" ${!d.valid ? "disabled" : ""} aria-label="${fmt(d.day)}, ${d.open ? d.remaining + " available, " + price(d.price) : "closed"}"><span>${+d.day.slice(-2)}</span>
     ${d.valid ? `<small>${d.open ? (d.remaining ? d.remaining + " left" : "Full") : "Closed"}</small><b>${price(d.price)}</b>` : ""}</button>`;
    const d = days.find((r) => r.day === selected);
    const controls =
      o.privateSale || selected < indiaDate()
        ? note(
            o.privateSale
              ? "Private quotes have a fixed price. Pause this quote before publishing a replacement."
              : "Past dates cannot be edited.",
          )
        : `<form id="calendar-update" class="shop-stack">
       <h3>Update availability</h3>
       ${dayField("first", "From", selected, maxDate(o.first, indiaDate()), o.last)}
       ${dayField("last", "Through", selected, selected, o.last)}
       <label>Action<select name="action">
       <option value="set">Change rate or capacity</option><option value="close">Close sales</option><option value="open">Reopen sales</option><option value="reset">Restore base settings</option></select></label>
       <div class="shop-stack" id="rate-amounts"><label>Price in ₹ · ${unit(o)}<input type="number" step=".01" min="1" max="1000000" placeholder="Keep current" name="price"></label>
       <label>Capacity · ${labelFor(o.kind)} per day<input type="number" min="1" max="${o.capacity}" placeholder="Up to ${o.capacity}" name="capacity"></label></div>
       <small id="calendar-note">Existing reservations retain their original terms. Closed days stay closed when prices change.</small><button class="primary">Save changes</button>
     </form>`;
    const logText = (e) => {
      if (e.action !== "set")
        return { close: "Sales closed", open: "Sales reopened", reset: "Base settings restored" }[e.action];
      const { price: amount, capacity } = JSON.parse(e.details);
      return [amount ? price(amount) : "", capacity ? "Capacity " + capacity : ""]
        .filter(Boolean)
        .join(" · ");
    };
    const log = history.length
      ? `<section class="shop-panel"><h2>Recent changes</h2><dl class="shop-data">${history.map((e) => `<div><dt>${span(e.first, e.last)}<br><small>${stamp(e.created)}</small></dt><dd>${logText(e)}</dd></div>`).join("")}</dl></section>`
      : "";
    if (
      !paint(
        "Availability calendar",
        head(
          link("#desk?tab=listings", "Listings"),
          o.title,
          span(o.first, o.last) + " · " + o.time + " IST · Base rate " + price(o.price),
          action("calendar-refresh", "Refresh", "refresh-cw"),
        ) +
          modeNote() +
          (!o.active ? note("This listing is paused. Changing a date will not republish it.") : "") +
          `<div class="shop-cols calendar-cols"><div class="shop-stack"><section class="shop-panel month-box">
       <div class="row">${nav(addDays(first, -1), "Previous month", "chevron-left", o.first < first)}<h2>${month}</h2>${nav(addDays(last, 1), "Next month", "chevron-right", o.last > last)}</div>
       <div class="calendar-month">${["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((v) => `<small>${v}</small>`).join("")}${"<span></span>".repeat((new Date(first + "T12:00Z").getUTCDay() + 6) % 7)}${days.map(dayBtn).join("")}</div>
       <p><small>Choose a date to check reservations or edit availability. Blue dots show dates with custom settings.</small></p>
       </section>${log}</div>
       <aside class="shop-panel shop-stack"><h2>${dayLabel(selected)}</h2><dl class="shop-data">
       <div><dt>Price</dt><dd>${price(d.price)}</dd></div><div><dt>Capacity</dt><dd>${d.capacity}</dd></div><div><dt>On hold</dt><dd>${d.held}</dd></div><div><dt>Reserved</dt><dd>${d.sold}</dd></div><div><dt>For sale</dt><dd>${d.open ? d.remaining : "Closed"}</dd></div></dl>
       ${link("#manifest/" + id + "?day=" + selected, "View traveller list", "users-round")}
       <div id="calendar-warning" hidden></div>${controls}</aside></div>`,
      )
    )
      return;
    $(".calendar-month").onclick = (e) => {
      const btn = e.target.closest(".calendar-day");
      if (btn) go(prefix + btn.value);
    };
    $("#calendar-refresh").onclick = reload;
    const form = $("#calendar-update");
    if (form) {
      const f = form.elements;
      f.first.onchange = () => {
        f.last.min = f.first.value;
        if (f.last.value < f.first.value) f.last.value = f.first.value;
      };
      f.action.onchange = () => {
        const hide = f.action.value !== "set";
        $("#rate-amounts").hidden = hide;
        f.price.disabled = f.capacity.disabled = hide;
        $("#calendar-note").textContent = {
          set: "Existing reservations retain their original terms. Closed days stay closed when prices change.",
          close: "Stop new sales only. Active holds can still pay.",
          open: "Restore sales for these dates, keeping custom prices and capacity.",
          reset: "Clear date overrides and reopen sales at the original price and capacity.",
        }[f.action.value];
      };
      form.onsubmit = (e) => {
        e.preventDefault();
        const fields = values(form);
        fields.price = fields.price ? Math.round(Number(fields.price) * 100) : null;
        fields.capacity = fields.capacity ? Number(fields.capacity) : null;
        run(e.submitter, async () => {
          await api("admin/adjust", { ...fields, id, updated: o.updated });
          await refresh();
          if (current()) {
            reload();
            notify("Availability updated");
          }
        });
      };
    }
    onPoll(async () => {
      const next = await load();
      if (!current()) return;
      if (next.offer.updated !== o.updated || JSON.stringify(days) !== JSON.stringify(next.days)) {
        const warn = $("#calendar-warning");
        warn.hidden = false;
        warn.innerHTML = note("Availability has changed. Refresh before making further edits.");
      }
    });
  }
  async function manifest({ id, query, paint, reload }) {
    access();
    const { items, offer: o, day, notice: existing } = await api("admin/manifest", { id, day: query.day });
    const people = items.reduce((n, x) => n + x.names.length, 0);
    const announce = o.privateSale
      ? ""
      : `<form id="service-update" class="shop-panel shop-stack no-print">
     <h2>Public service update</h2>
     <p>Post an update for ${fmt(day)} on Travel status. The same message appears in the accounts of travellers with active holds or reservations. This does not change availability.</p>
     <label>Status<select name="state">${ctx.opts(["On schedule", "Delayed", "Boarding", "Location change", "Contact Flyfate", "Service update"], existing?.state || "Service update")}</select></label>
     <label>Message<textarea name="message" required minlength="5" maxlength="320" rows="3">${esc(existing?.message)}</textarea></label>
     <label class="check-line"><input type="checkbox" name="public" required>This message is public and contains no personal or booking information.</label>
     <button class="primary">Publish update</button></form>`;
    if (
      !paint(
        "Traveller list",
        head(
          link("#calendar/" + id + "?day=" + day, "Availability calendar"),
          o.title,
          fmt(day) + " · " + o.time + " IST · " + people + " travellers",
          items.length ? action("print-list", "Print list", "printer") : "",
        ) +
          modeNote() +
          `<section class="shop-panel manifest"><h2>Traveller list</h2><p>${esc(o.from ? o.from + " → " + o.to : o.to)}</p>
       ${
         items
           .map(
             (
               item,
             ) => `<article><div class="row"><h3>${esc(item.ref)}</h3>${pill(item.status)}${pill(item.payment, item.payment === "paid" ? "ok" : "warn")}</div><p>${esc(item.phone)} · ${item.qty} ${labelFor(o.kind)}</p>
       <ol>${item.names.map((n, i) => `<li>${esc(n)}${item.seats[i] ? " · Seat " + item.seats[i] : ""}</li>`).join("")}</ol>${link("#booking/" + item.ref, "Booking", "arrow-up-right")}</article>`,
           )
           .join("") || "<p>There are no confirmed reservations for this date.</p>"
       }
       <small>Private agency copy. Check pending cancellations and payment status before dispatch.</small></section>${announce}`,
      )
    )
      return;
    if ($("#print-list")) $("#print-list").onclick = () => window.print();
    if ($("#service-update"))
      $("#service-update").onsubmit = (e) => {
        e.preventDefault();
        const fields = values(e.target);
        run(e.submitter, async () => {
          const result = await api("admin/notice", {
            id,
            day,
            state: fields.state,
            message: fields.message,
            public: !!fields.public,
            updated: existing?.updated || 0,
          });
          notify("Update published for " + result.recipients + " active bookings.");
          reload();
        });
      };
  }
  async function notices({ query, paint, onPoll, current }) {
    const day = validated(query.day, indiaDate());
    const load = () => api("notices", { day });
    let result = await load();
    const back = link("#home", "Home");
    if (
      !paint(
        "Travel status",
        head(
          back,
          "Travel status",
          "Updates published by Flyfate · All times in IST",
          link("#bookings", "My bookings", "ticket"),
        ) +
          (ctx.practice() ? modeNote() : "") +
          `<form id="find-notice" class="shop-panel report-tools">${dayField("day", "Service date", day)}
       <label>Route or service<input type="search" name="filter" placeholder="Name or destination"></label><button class="secondary">Find updates</button></form><div class="shop-stack" id="service-notices" aria-live="polite"></div>`,
      )
    )
      return;
    const form = $("#find-notice");
    form.onsubmit = (e) => {
      e.preventDefault();
      go("#notices?day=" + form.elements.day.value);
    };
    form.elements.day.onchange = () => form.requestSubmit();
    function render() {
      const term = form.elements.filter.value.trim().toLowerCase();
      const list = result.items.filter((e) =>
        [e.title, e.kind, e.from, e.to, e.state].join(" ").toLowerCase().includes(term),
      );
      $("#service-notices").innerHTML =
        list
          .map(
            (
              e,
            ) => `<article class="shop-panel"><div class="row"><h2>${esc(e.title)}</h2>${pill(e.state, e.state === "On schedule" ? "ok" : "")}</div>
        <p>${esc(e.from ? e.from + " → " + e.to : e.to)} · ${fmt(day)} · ${e.time} IST</p><h3>${esc(e.message)}</h3>
        <small>Published ${stamp(e.updated)}</small></article>`,
          )
          .join("") ||
        empty(
          "No public updates for this search",
          "For specific travel arrangements, check My bookings or contact Flyfate directly.",
          '<button class="primary" data-action="support">Contact Flyfate</button>',
          "calendar-clock",
        );
    }
    render();
    form.elements.filter.oninput = render;
    onPoll(async () => {
      const next = await load();
      if (current() && JSON.stringify(result.items) !== JSON.stringify(next.items)) {
        result = next;
        render();
      }
    });
  }
  function downloadLedger(report) {
    // Do not allow a listing title to become a spreadsheet formula.
    const cell = (value) => {
      if (typeof value === "number") return value.toFixed(2);
      const s = String(value ?? "").replace(/[\r\n\t]+/g, " ");
      return '"' + (/^\s*[=+\-@]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"';
    };
    const rows = [
      [
        "Mode",
        "Recorded IST",
        "Booking",
        "Service",
        "Title",
        "Departure",
        "Entry",
        "INR",
        "Order",
        "Payment",
        "Refund",
        "Current payment status",
      ],
    ];
    for (const entry of report.items)
      rows.push([
        report.mode,
        stamp(entry.at),
        entry.ref,
        entry.kind,
        entry.title,
        entry.start,
        entry.type,
        entry.amount / 100,
        entry.orderId,
        entry.paymentId,
        entry.refundId,
        entry.payment,
      ]);
    const blob = new Blob(["\ufeff" + rows.map((row) => row.map(cell).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.download = "Flyfate-" + report.mode + "-" + report.first + "-" + report.last + ".csv";
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }
  async function ledger({ query, paint }) {
    access();
    const first = validated(query.first, indiaDate().slice(0, 8) + "01"),
      last = validated(query.last, indiaDate());
    const report = await api("admin/ledger", { first, last });
    const metrics = [
      ["Recorded payments", report.gross],
      ["Full refunds", report.refunded],
      ["Net recorded", report.net],
      ["Under review", report.review],
    ];
    if (
      !paint(
        "Payment report",
        head(
          desk(),
          "Payment report",
          "Recorded in India Standard Time · " + span(first, last),
          report.items.length ? action("export-sales", "Download CSV", "file-down", "primary") : "",
        ) +
          modeNote() +
          `<form class="shop-panel report-tools" id="ledger-range">${dayField("first", "From", first)}${dayField("last", "Through", last, first)}<button class="secondary">Update report</button></form>
       <div class="shop-metrics">${metrics.map(([tag, n]) => `<div class="shop-panel"><p>${tag}</p><strong>${price(n)}</strong></div>`).join("")}</div>
       <div class="report-intro"><p>These entries reflect Flyfate’s records before fees. Reconcile items under review and any partial refunds against the provider’s settlement report.</p></div>
       <div class="shop-stack report-list">${
         report.items
           .slice(0, 300)
           .map(
             (
               entry,
             ) => `<a class="shop-panel desk-item" href="#booking/${entry.ref}"><div><strong>${entry.ref}</strong><small>${stamp(entry.at)}</small></div>
       <div>${esc(entry.title)}<small>${esc(entry.refundId || entry.paymentId)}</small></div><div>${pill(entry.type, entry.amount < 0 ? "warn" : "ok")}</div><b>${price(entry.amount)}</b>${icon("chevron-right")}</a>`,
           )
           .join("") || empty("No payment activity", "Try a different date range.", "", "receipt-text")
       }</div>
       ${report.items.length > 300 ? "<p>Showing the latest 300 entries. Download the CSV for all entries.</p>" : ""}`,
      )
    )
      return;
    const form = $("#ledger-range");
    form.elements.first.onchange = () => (form.elements.last.min = form.elements.first.value);
    form.onsubmit = (e) => {
      e.preventDefault();
      go("#ledger?" + new URLSearchParams(values(form)));
    };
    if ($("#export-sales")) $("#export-sales").onclick = () => downloadLedger(report);
  }
  return { dateOptions, calendar, manifest, ledger, notices };
}
