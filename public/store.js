"use strict";
function createShop(deps) {
  const { $, $$, state, data, dialog, portal, esc, icon, fmt, addDays, notify, services, plural } = deps;
  const page = $("#shop-page"),
    online = location.protocol !== "file:";
  const codes = { ...services, journeys: "globe" };
  const labels = {
    flights: "Flights",
    hotels: "Hotels",
    trains: "Trains",
    buses: "Buses",
    cabs: "Cabs",
    journeys: "Holidays",
  };
  const price = (n) =>
    "₹" +
    (n / 100).toLocaleString("en-IN", { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const span = (start, end) => fmt(start) + (end && start !== end ? " – " + fmt(end) : "");
  const stamp = (n) =>
    new Date(n).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kolkata",
    }) + " IST";
  const art = (name, alt = "") => `<img src="assets/${esc(name)}.webp" alt="${esc(alt)}" loading="lazy">`;
  const link = (href, text, svg = "arrow-left") =>
    `<a class="link" href="${esc(href)}">${icon(svg)}${esc(text)}</a>`;
  const action = (id, text, svg = "", cls = "secondary") =>
    `<button type="button" id="${id}" class="${cls}">${svg ? icon(svg) : ""}${esc(text)}</button>`;
  const values = (form) => Object.fromEntries(new FormData(form));
  const msg = (error) =>
    error instanceof TypeError
      ? "Connection interrupted. Check My bookings before trying again."
      : error.message;
  const asText = (key) =>
    String(key || "")
      .replaceAll("_", " ")
      .replace(/^./, (x) => x.toUpperCase());
  const pill = (word, style = "") => `<span class="shop-pill ${style}">${esc(asText(word))}</span>`;
  const note = (text, svg = "info") => `<div class="shop-note">${icon(svg)}<span>${esc(text)}</span></div>`;
  const head = (back, heading, sub = "", right = "") =>
    `<div class="shop-top">${back}<div class="shop-title"><div><h1>${esc(heading)}</h1>${sub ? `<p>${esc(sub)}</p>` : ""}</div>${right}</div></div>`;
  const empty = (heading, description, buttons = "", svg = "search") =>
    `<div class="shop-panel shop-empty">${icon(svg)}<h2>${esc(heading)}</h2><p>${esc(description)}</p><div class="shop-actions">${buttons}</div></div>`;
  let epoch = 0,
    pending = null,
    openPage = "",
    offers = [],
    pollPage,
    clearPage,
    offset = 0,
    refreshIndex = 0,
    fetching = false;
  const now = () => Date.now() + offset;
  const indiaDate = () => new Date(now() + 19800000).toISOString().slice(0, 10);
  const practice = () => online && ["test", "demo"].includes(data.paymentMode);
  const modeNote = (mode = data.paymentMode) =>
    mode === "live"
      ? ""
      : mode === "links"
        ? note(
            "Private booking links · Sign in to request an agency quote. Approved quotes open a hosted Razorpay checkout.",
          )
        : note(
            mode === "demo"
              ? "Practice mode · No real payment, ticket or reservation. Use fictional traveller details."
              : mode === "test"
                ? "Razorpay test mode · Use test details only. No real payment or travel booking."
                : "Request a quote to check availability with Flyfate.",
            "info",
          );
  async function api(path, body) {
    const response = await portal.api("shop/" + path, body);
    if (response.serverTime) offset = response.serverTime - Date.now();
    return response;
  }
  async function run(el, task) {
    if (el?.disabled) return;
    if (el) {
      el.disabled = true;
      el.setAttribute("aria-busy", "true");
    }
    const original = epoch;
    try {
      return await task();
    } catch (error) {
      if (original === epoch) notify(msg(error));
    } finally {
      if (el) {
        el.disabled = false;
        el.removeAttribute("aria-busy");
      }
    }
  }
  function go(hash) {
    dialog.close();
    if (location.hash === hash) route();
    else location.hash = hash;
  }
  function review(selection) {
    go("#review?" + new URLSearchParams(selection));
  }
  function search(kind, q) {
    go("#results?" + new URLSearchParams({ kind, ...q }));
  }
  function suggestions(kind) {
    const names = offers.filter((o) => !o.privateSale && o.kind === kind).flatMap((o) => [o.from, o.to]);
    return [...new Set([...data.suggestions[kind], ...names.filter(Boolean)])];
  }
  function cards(list) {
    return `<div class="deal-grid">${list
      .map(
        (
          o,
        ) => `<a class="deal-card" href="#offer/${o.id}"><div>${art(o.image)}${pill(o.privateSale ? "Private quote" : labels[o.kind])}</div>
      <section><h3>${esc(o.title)}</h3><p>${esc(o.from ? o.from + " → " + o.to : o.to)}</p><p>${span(o.first, o.last)} · ${o.time} IST</p><div class="row"><span><b>${price(o.price)}</b> ${unit(o)}${o.privateSale ? "" : " · base rate"}</span>${icon("arrow-right")}</div></section></a>`,
      )
      .join("")}</div>`;
  }
  const unit = (o) =>
    o.privateSale
      ? "total"
      : o.kind === "hotels"
        ? "per room/night"
        : o.kind === "cabs"
          ? "per car"
          : "per person";
  let hubKey;
  function hub(upcoming, unread) {
    const box = $("#trip-hub");
    box.hidden = !state.user;
    if (!state.user) {
      box.replaceChildren();
      hubKey = null;
      return;
    }
    const privateCount = offers.filter((o) => o.privateSale).length;
    const quick = (svg, heading, line, attrs) =>
      `<button ${attrs}><span class="shop-icon">${icon(svg)}</span><span><strong>${esc(heading)}</strong><small>${esc(line)}</small></span>${icon("chevron-right")}</button>`;
    const trip = upcoming
      ? quick(
          upcoming.canPay ? "wallet" : "ticket",
          upcoming.canPay ? "Resume payment" : upcoming.status === "held" ? "Check payment" : "Next trip",
          upcoming.route + " · " + fmt(upcoming.start),
          'id="quick-trip"',
        )
      : quick("luggage", "My bookings", "Trips, payments & receipts", 'data-action="bookings"');
    const second = state.user.admin
      ? quick("clipboard-list", "Booking desk", "Listings, sales & capacity", 'data-action="desk"')
      : privateCount
        ? quick(
            "tag",
            "Private quotes",
            plural(privateCount, "offer") + " from Flyfate",
            'data-action="bookings"',
          )
        : quick("send", "Request a quote", "Ask about your dates", 'data-action="support"');
    const changes = quick(
      "bell",
      "Updates",
      unread ? unread + " unread updates" : "Booking & enquiry activity",
      'data-action="updates"',
    );
    const key = JSON.stringify([upcoming?.ref, trip, second, changes]);
    if (hubKey === key) return;
    hubKey = key;
    box.innerHTML = trip + second + changes;
    if ($("#quick-trip")) $("#quick-trip").onclick = () => go("#booking/" + upcoming.ref);
  }
  function renderDeals() {
    const box = $("#agency-deals"),
      available = offers.filter((o) => !o.privateSale);
    box.hidden = !available.length;
    box.innerHTML = available.length
      ? `<div class="row"><h2>${practice() ? "Practice offers" : "Book with Flyfate"}</h2>${link("#offers", "View all", "layout-grid")}</div>${cards(available.slice(0, 3))}`
      : "";
  }
  function badge(count = 0) {
    const bell = $("#activity");
    bell.hidden = !state.user;
    const num = $("span", bell);
    num.hidden = !count;
    num.textContent = count > 9 ? "9+" : count;
    bell.setAttribute("aria-label", count ? "Booking updates, " + count + " unread" : "Booking updates");
  }
  async function updates() {
    if (!state.user) return portal.actions.account();
    const response = await api("updates");
    if (!state.user) return;
    const { items, seen, unread } = response;
    deps.show(
      "Updates",
      `<div class="row"><p>${unread ? unread + " unread" : "You’re up to date"}</p>${unread ? action("mark-seen", "Mark all read", "check-check", "link") : ""}</div><div class="activity-list">${items.map((item, i) => `<button data-alert="${i}" class="activity-entry ${item.at > seen ? "unread" : ""}"><span class="shop-icon">${icon({ booking: "ticket", inbox: "inbox", enquiry: "mail", offer: "tag" }[item.type])}</span><span><strong>${esc(item.type === "offer" ? "New private quote" : item.target)}</strong><small>${stamp(item.at)}</small><span>${esc(item.message)}</span></span>${icon("chevron-right")}</button>`).join("") || "<p>New quotes, enquiry replies and booking updates appear here.</p>"}</div><button class="secondary" data-action="bookings">My bookings</button>`,
    );
    if ($("#mark-seen"))
      $("#mark-seen").onclick = (e) =>
        run(e.currentTarget, async () => {
          const next = await api("seen", { at: items[0].at });
          badge(next.unread);
          if (dialog.open && $("#mark-seen")) await updates();
        });
    $$("[data-alert]").forEach(
      (b) =>
        (b.onclick = async () => {
          const item = items[b.dataset.alert];
          if (item.type === "booking") go("#booking/" + item.target);
          if (item.type === "offer") {
            await refresh();
            go("#offer/" + item.target);
          }
          if (item.type === "enquiry") portal.actions.requests();
          if (item.type === "inbox") portal.actions.admin();
        }),
    );
  }
  async function refresh() {
    if (!online) return;
    const current = ++refreshIndex;
    try {
      const res = await api("offers");
      if (current !== refreshIndex) return;
      const change = JSON.stringify(offers) !== JSON.stringify(res.offers) || data.paymentMode !== res.mode;
      data.paymentMode = res.mode;
      offers = res.offers;
      $("#footer-mode").textContent = practice()
        ? "Practice site · No real travel bookings or charges"
        : res.mode === "enquiry"
          ? "Request a quote · Online payments unavailable"
          : "Service times in IST · Check My bookings for confirmation";
      badge(res.unread);
      hub(res.upcoming, res.unread);
      if (change) renderDeals();
    } catch {
      /* Other pages can still be used during a brief outage. */
    }
  }
  async function poll() {
    if (fetching || !online) return;
    fetching = true;
    try {
      await refresh();
      if (!dialog.open) await pollPage?.();
    } catch {
    } finally {
      fetching = false;
    }
  }
  function identityChanged() {
    offers = [];
    badge();
    hub(null, 0);
    renderDeals();
    refresh();
    if (openPage) route(false, true);
  }
  dialog.addEventListener("close", () => {
    if (!state.user && !dialog.open) pending = null;
  });
  function login(next) {
    pending = { hash: location.hash, next: typeof next === "function" ? next : null };
    portal.actions.account();
  }
  function resume() {
    if (!pending || pending.hash !== location.hash || !state.user) return false;
    const next = pending.next;
    dialog.close();
    pending = null;
    if (next) next();
    else route();
    return true;
  }
  function privateLink(id) {
    const o = offers.find((v) => v.enquiry === id);
    return o ? `<a class="secondary" href="#offer/${o.id}">Open private quote · ${price(o.price)}</a>` : "";
  }
  const quoteButton = (id) =>
    data.paymentMode === "enquiry"
      ? ""
      : `<a class="secondary" href="#publish/${encodeURIComponent(id)}">${icon("tag")}Create a private offer</a>`;
  document.addEventListener("click", (e) => {
    const anchor = e.target.closest("a[href^='#']");
    if (anchor && dialog.open) dialog.close();
  });
  function listing({ id, paint }) {
    const o = offers.find((v) => v.id === id);
    if (!o)
      return paint(
        "Offer unavailable",
        empty(
          "Offer unavailable",
          "It may have ended or be linked to a different account.",
          (state.user ? "" : action("login-shop", "Sign in", "user-round")) + link("#search", "Search again"),
        ),
      );
    const when = indiaDate();
    const min = when > o.first ? when : o.first;
    const rooms = o.kind === "hotels" && !o.privateSale;
    const first = Date.parse(min + "T" + o.time + ":00+05:30") <= now() + 900000 ? addDays(min, 1) : min;
    const routeName = o.from ? o.from + " → " + o.to : o.to;
    paint(
      o.title,
      head(
        link(o.privateSale ? "#bookings" : "#offers", o.privateSale ? "My bookings" : "All offers"),
        o.title,
        routeName,
      ) +
        modeNote() +
        `<div class="shop-cols"><div class="shop-stack"><div class="shop-cover">${art(o.image)}${pill("Illustration")}</div>
      <div class="shop-panel"><h2>${esc(labels[o.kind])} · ${o.time} IST</h2><p>${span(o.first, o.last)}${o.kind === "journeys" ? " · " + plural(o.days, "day") : ""}</p><p class="multiline">${esc(o.details)}</p>
      <h3>Changes & cancellations</h3><p class="multiline">${esc(o.terms)}</p></div></div>
      <form id="choose-offer" class="shop-panel shop-stack shop-side">
      <div><b class="shop-amount" id="daily-price">${price(o.price)}</b> ${unit(o)}</div>
      ${
        first > o.last
          ? note("The booking window has closed.")
          : `
      <label>${rooms ? "Check-in" : "Travel date"}<input type="date" required name="date" min="${first}" max="${o.last}" value="${first}" ${o.privateSale ? "readonly" : ""}></label>
      ${rooms ? `<label>Check-out<input type="date" name="end" required min="${addDays(first, 1)}" max="${addDays(o.last, 1)}" value="${addDays(first, 1)}"></label><label>Rooms<input name="rooms" type="number" min="1" max="9" value="1" required></label>` : ""}
      <label>Travellers<input name="people" required type="number" min="1" max="${o.kind === "cabs" ? o.occupancy : 12}" value="${o.privateSale ? o.occupancy : 1}" ${o.privateSale ? "readonly" : ""}></label>
      ${rooms || o.kind === "cabs" ? `<small>Up to ${plural(o.occupancy, "traveller")} per ${rooms ? "room" : "vehicle"}</small>` : ""}
      <button class="primary">Check availability ${icon("arrow-right")}</button>`
      }
      <button type="button" class="link" data-action="support">Contact Flyfate</button></form></div>`,
    );
    const form = $("#choose-offer");
    if (!form) return;
    if (first <= o.last && !o.privateSale) operations.dateOptions(o, form, first);
    if (rooms && first <= o.last)
      form.elements.date.onchange = () => {
        const { date, end } = form.elements;
        if (date.value) {
          end.min = addDays(date.value, 1);
          if (end.value < end.min) end.value = end.min;
        }
      };
    form.onsubmit = (e) => {
      e.preventDefault();
      const fields = values(form);
      review({
        source: "agency",
        kind: o.kind,
        id: o.id,
        date: fields.date,
        people: Number(fields.people),
        ...(rooms ? { rooms: Number(fields.rooms), end: fields.end } : {}),
      });
    };
  }
  const ctx = {
    ...deps,
    page,
    labels,
    codes,
    practice,
    price,
    span,
    stamp,
    art,
    link,
    action,
    values,
    asText,
    pill,
    note,
    head,
    empty,
    modeNote,
    api,
    run,
    now,
    indiaDate,
    go,
    review,
    search,
    login,
    refresh,
    getOffers: () => offers,
    cards,
    unit,
    suggestions,
    online,
  };
  const searchPage = createSearch(ctx);
  const desk = createDesk(ctx);
  const checkout = createCheckout({ ...ctx, desk });
  const operations = createOperationsUI(ctx);
  const routes = {
    notices: operations.notices,
    calendar: operations.calendar,
    manifest: operations.manifest,
    ledger: operations.ledger,
    results: searchPage,
    review: checkout.reviewPage,
    booking: checkout.detail,
    bookings: checkout.mine,
    change: checkout.change,
    desk: desk.dashboard,
    publish: desk.publish,
    offer: listing,
    offers: ({ paint }) =>
      paint(
        "Offers",
        head(link("#home", "Home"), "Offers from Flyfate") +
          modeNote() +
          (offers.length
            ? cards(offers)
            : empty(
                "No current offers",
                "Tell us where you’d like to go.",
                action("ask-shop", "Request a quote"),
              )),
      ),
  };
  function route(scroll = true, force = false) {
    const [path, query] = location.hash.slice(1).split("?"),
      [name, id] = path.split("/");
    if (!force && !scroll && openPage && openPage === location.hash) return true;
    if (pending?.hash !== location.hash) pending = null;
    const token = ++epoch;
    clearPage?.();
    clearPage = pollPage = null;
    openPage = "";
    if (!Object.hasOwn(routes, name)) {
      if (!page.hidden && online) refresh();
      page.hidden = true;
      page.innerHTML = "";
      return false;
    }
    openPage = location.hash;
    if (scroll) {
      dialog.close();
      $("#toast").hidden = true;
    }
    document.body.classList.add("view-trip");
    $("#landing").hidden = $("#detail-page").hidden = true;
    $$("#nav a").forEach((a) => a.classList.remove("current"));
    page.hidden = false;
    page.innerHTML = `<p class="shop-load" role="status">Checking availability…</p>`;
    if (scroll) {
      window.scrollTo({ top: 0, behavior: "instant" });
      page.focus({ preventScroll: true });
    }
    const current = () => epoch === token;
    const paint = (heading, html) => {
      if (!current()) return false;
      document.title = heading + " | Flyfate";
      page.innerHTML = html;
      if ($("#login-shop")) $("#login-shop").onclick = login;
      if ($("#ask-shop")) $("#ask-shop").onclick = () => portal.support();
      return true;
    };
    const params = {
      id,
      query: Object.fromEntries(new URLSearchParams(query)),
      paint,
      current,
      onPoll: (fn) => {
        if (current()) pollPage = fn;
      },
      cleanup: (fn) => {
        if (current()) clearPage = fn;
      },
      reload: () => {
        if (current()) route(false, true);
      },
    };
    if (!online && name !== "results") {
      paint(
        "Start Flyfate",
        empty(
          "Start the Flyfate server",
          "Run Start Flyfate.cmd from the extracted folder to use accounts and bookings.",
          link("#home", "Back home"),
        ),
      );
      return true;
    }
    if (
      ["bookings", "booking", "change", "desk", "publish", "calendar", "manifest", "ledger"].includes(name) &&
      !state.user
    ) {
      paint(
        "My bookings",
        empty(
          "Sign in to continue",
          "Access your bookings, receipts and private quotes.",
          action("login-shop", "Sign in", "user-round", "primary") + link("#home", "Back home"),
          "ticket",
        ),
      );
      return true;
    }
    Promise.resolve()
      .then(() => current() && routes[name](params))
      .catch((error) => {
        if (
          paint(
            "Please try again",
            empty(
              "We couldn’t load this option",
              msg(error),
              action("retry-shop", "Try again", "refresh-cw") + link("#search", "Edit search"),
              "circle-alert",
            ),
          )
        ) {
          $("#retry-shop").onclick = params.reload;
        }
      });
    return true;
  }
  return {
    route,
    login,
    refresh,
    poll,
    identityChanged,
    practice,
    search,
    review,
    privateLink,
    quoteButton,
    suggestions,
    resume,
    actions: {
      updates: () => run($("#activity"), updates),
      bookings: () => go("#bookings"),
      desk: () => go("#desk"),
      afterAuth: () => {
        if (!resume()) portal.actions.account();
      },
    },
  };
}
