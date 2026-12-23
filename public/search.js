"use strict";
function createSearch(ctx) {
  const {
    $,
    $$,
    esc,
    icon,
    fmt,
    plural,
    addDays,
    city,
    code,
    portal,
    notify,
    data,
    services,
    schedules,
    onDay,
    providerFeed,
    practice,
    price,
    span,
    art,
    link,
    action,
    pill,
    note,
    head,
    empty,
    modeNote,
    api,
    run,
    indiaDate,
    go,
    review,
    search,
    getOffers,
    setSearch,
    online,
    state,
    persist,
    trips,
  } = ctx;
  const safeDate = (key) =>
    /^\d{4}-\d{2}-\d{2}$/.test(key) &&
    Number.isFinite(Date.parse(key)) &&
    new Date(key).toISOString().slice(0, 10) === key;
  const eq = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const cityKey = (str) =>
    String(str || "")
      .toLowerCase()
      .replace(/\(.*?\)/g, "")
      .replace(/\b(central|jn|junction|cantt|city|airport|isbt|intl|international|bus stand|road|heathrow|changi|dabolim)\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const sameCity = (a, b) => {
    const ka = cityKey(a), kb = cityKey(b);
    return Boolean(ka && kb && (ka === kb || ka.includes(kb) || kb.includes(ka)));
  };
  function readQuery(p) {
    const kind = p.kind,
      hotel = kind === "hotels",
      round = kind === "flights" && p.round === "true";
    if (
      !Object.hasOwn(services, kind) ||
      !p.from ||
      (!hotel && !p.to) ||
      p.from.length > 120 ||
      p.to?.length > 120 ||
      !safeDate(p.start) ||
      !safeDate(p.end) ||
      (hotel && p.end <= p.start) ||
      (round && p.end < p.start) ||
      !Number.isInteger(+p.people) ||
      +p.people < 1 ||
      +p.people > 12 ||
      !Number.isInteger(+p.rooms) ||
      +p.rooms < 1 ||
      +p.rooms > 9 ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.time)
    )
      throw Error("Check the route, dates and group size and try searching again.");
    return {
      from: p.from,
      to: p.to || "",
      start: p.start,
      end: p.end,
      people: +p.people,
      rooms: +p.rooms,
      cabin: p.cabin === "Business" ? "Business" : "Economy",
      time: p.time,
      round,
      direct: kind === "flights" && p.direct === "true",
    };
  }
  function candidates(kind, q, back) {
    const { from, to, start, end, people, rooms, time, cabin } = q;
    const a = back ? to : from,
      z = back ? from : to,
      date = back ? end : start;
    const options = [];
    const selection = { source: "sample", kind, date: start, people };
    const out = (service) => ({
      selection: {
        ...selection,
        id: back ? back.id : service.id,
        cabin,
        ...(back ? { returnId: service.id, end } : {}),
      },
    });
    if (!back || back.agency)
      for (const o of getOffers()) {
        if (o.privateSale || o.kind !== kind || date < o.first || date > o.last) continue;
        if (kind === "hotels" ? !eq(o.to, from) : !eq(o.from, a) || !eq(o.to, z)) continue;
        if (kind === "cabs" && o.time !== time) continue;
        if (kind === "flights" && ((o.cabin || "Economy") !== cabin || (q.direct && !o.direct))) continue;
        if (
          q.round &&
          !back &&
          !getOffers().some(
            (r) =>
              r.kind === "flights" &&
              r.from === o.to &&
              r.to === o.from &&
              r.first <= end &&
              r.last >= end &&
              (r.cabin || "Economy") === cabin &&
              (!q.direct || r.direct),
          )
        )
          continue;
        options.push({
          title: o.title,
          summary: o.details,
          tags: ["Flyfate offer"],
          time: o.time,
          image: o.image,
          offer: o,
          selection: {
            ...selection,
            source: "agency",
            id: back ? back.id : o.id,
            ...(back ? { returnId: o.id, end } : {}),
            ...(kind === "flights" ? { cabin } : {}),
            ...(kind === "hotels" ? { rooms, end } : {}),
          },
        });
      }
    const demo = practice() || !online;
    if (kind === "hotels" && demo) {
      data.hotels
        .filter((h) => eq(h.city, from))
        .forEach((h) =>
          h.rooms.forEach((r, index) => {
            const nights = (Date.parse(end) - Date.parse(start)) / 86400000;
            options.push({
              title: h.name,
              summary: h.area + " · " + r.name,
              description: r.perks,
              tags: h.amenities,
              stars: h.stars,
              hotel: h,
              room: r,
              image: ["stay", "suite", "lodge"][index],
              base: r.price * 100 * rooms * nights,
              selection: { ...selection, id: h.id, room: index, rooms, end },
            });
          }),
        );
    } else if (kind === "cabs" && demo) {
      for (const c of data.cabs.filter((c) => c.seats >= people))
        options.push({
          title: c.category,
          summary: c.name,
          time,
          description: plural(c.seats, "seat") + " · " + plural(c.bags, "bag"),
          tags: c.features,
          image: "car",
          selection: { ...selection, id: c.id, from, to, time },
        });
    } else if (!back?.agency && Object.hasOwn(data.schedules, kind) && (demo || providerFeed(kind))) {
      const provider = providerFeed(kind);
      for (const r of schedules(kind)) {
        if (back && date === start && ((back.arr || "").includes("+1") || r.dep <= back.arr.slice(0, 5)))
          continue;
        if (
          !sameCity(r.from, a) ||
          !sameCity(r.to, z) ||
          !onDay(r, date) ||
          (q.direct && r.stops !== "Non-stop")
        )
          continue;
        const base = (r.fare + (back?.fare || 0)) * people * (cabin === "Business" ? 250 : 100);
        options.push({
          title: r.operator,
          summary: r.number,
          time: r.dep,
          description: [r.status, r.statusNote].filter(Boolean).join(" · "),
          tags: Array.isArray(r.tags) ? r.tags : [],
          base,
          leg: r,
          provider,
          ...out(r),
        });
      }
    }
    return options;
  }
  async function prices(rows) {
    const available = rows.filter((r) => !r.provider);
    if (online)
      for (let i = 0; i < available.length; i += 32) {
        const batch = available.slice(i, i + 32);
        const { results } = await api("availability", { selections: batch.map((o) => o.selection) });
        batch.forEach((o, j) => {
          o.availability = results[j];
          if (o.availability.error === "Request a fixed quote for this route.") o.request = true;
        });
      }
    rows.forEach((o, i) => {
      o.index = i;
      o.amount = o.availability?.total ?? o.base;
      o.request = o.request || o.provider || !online;
      o.disabled = !o.request && !!o.availability?.error;
    });
  }
  function dateStrip(q, back) {
    const selected = back ? q.end : q.start;
    const earliest = back ? q.start : indiaDate();
    const first = addDays(selected, -2) < earliest ? earliest : addDays(selected, -2);
    return `<div class="day-strip" aria-label="Alternative dates">${Array.from({ length: 7 }, (_, i) => {
      const key = addDays(first, i);
      return `<button ${key > addDays(indiaDate(), 366) ? "disabled" : ""} data-pick-date="${key}" aria-pressed="${key === selected}"><span>${fmt(key, { weekday: "short" })}</span>${fmt(key, { day: "numeric", month: "short" })}</button>`;
    }).join("")}</div>`;
  }
  function legInfo(leg, kind) {
    const stop = (v) => (kind === "flights" ? code(v) || city(v) : city(v));
    return `<div class="leg-time"><div><b>${esc(leg.dep)}</b><span>${esc(stop(leg.from))}</span></div>
      <div class="leg-line"><small>${esc(leg.duration)}</small><div>${icon(services[kind])}</div><small>${esc(leg.stops)}</small></div>
      <div><b>${esc(leg.arr.split("+")[0])}${leg.arr.includes("+1") ? "<sup>+1</sup>" : ""}</b><span>${esc(stop(leg.to))}</span></div></div>`;
  }
  async function datePrices(kind, q, back, rows, current) {
    const buttons = $$("[data-pick-date]").filter((b) => !b.disabled);
    if (
      !online ||
      !buttons.length ||
      providerFeed(kind) ||
      data.paymentMode === "enquiry" ||
      data.paymentMode === "links"
    )
      return;
    const groups = buttons.map((button) => {
      const key = button.dataset.pickDate;
      const next = back ? { ...q, end: key } : { ...q, start: key };
      if (next.round && next.end < next.start) next.end = next.start;
      return { button, options: key === (back ? q.end : q.start) ? rows : candidates(kind, next, back) };
    });
    const other = groups.filter((g) => g.options !== rows).flatMap((g) => g.options);
    if (other.length > 128) return;
    await prices(other);
    if (!current()) return;
    for (const { button, options } of groups) {
      const amounts = options.filter((o) => !o.disabled && !o.request && o.amount).map((o) => o.amount);
      const tag = document.createElement("small");
      tag.textContent = amounts.length ? price(Math.min(...amounts)) : "—";
      tag.title = amounts.length ? "Lowest available total for these travellers" : "No available price";
      button.append(tag);
    }
  }
  function comparison(rows, select, kind, q, back) {
    const chosen = new Set(),
      bar = $("#compare-bar");
    function toggle() {
      bar.hidden = !chosen.size;
      $$("[data-compare]").forEach((box) => {
        box.checked = chosen.has(+box.dataset.compare);
        box.disabled = chosen.size >= 3 && !box.checked;
        box.onchange = () => {
          const n = +box.dataset.compare;
          if (box.checked) chosen.add(n);
          else chosen.delete(n);
          toggle();
        };
      });
      if (!chosen.size) return;
      $("#compare-count").textContent = chosen.size + " of 3 selected";
      $("#compare-now").disabled = chosen.size < 2;
    }
    $("#clear-compare").onclick = () => {
      chosen.clear();
      toggle();
    };
    $("#compare-now").onclick = () => {
      const options = Array.from(chosen).map((n) => rows[n]);
      const label = kind === "hotels" ? "Room type" : "Service";
      const matrix = [
        ["Option", (o) => o.title],
        [label, (o) => o.summary],
        [
          "Total",
          (o) => (o.amount ? price(o.amount) + (q.round && !back ? " outbound only" : "") : "On request"),
        ],
        ["Time", (o) => (o.time ? o.time + (o.leg ? " – " + o.leg.arr : " IST") : null)],
        ["Duration", (o) => o.leg?.duration || o.availability?.duration],
        ["Route", (o) => o.leg?.stops || o.hotel?.area],
        ["Details", (o) => o.description],
        ["Includes", (o) => o.tags.join(" · ")],
        ["Available", (o) => o.availability?.remaining],
        ["Terms", (o) => o.offer?.terms],
      ];
      const cells = matrix
        .filter(([, read]) => options.some((o) => read(o)))
        .map(
          ([name, read]) =>
            "<tr><th scope='row'>" +
            name +
            "</th>" +
            options.map((o) => "<td>" + esc(read(o) || "—") + "</td>").join("") +
            "</tr>",
        )
        .join("");
      ctx.show(
        "Compare options",
        '<div id="compare-table" tabindex="0"><table aria-label="Compare options"><tbody>' +
          cells +
          '<tr><th scope="row">Next step</th>' +
          options
            .map(
              (o, i) =>
                '<td><button class="primary" data-pick-comparison="' +
                i +
                '">' +
                (o.request ? "Enquire" : "Select") +
                "</button></td>",
            )
            .join("") +
          "</tr></tbody></table></div>" +
          "<p>Totals are for the selected party. Availability is checked again when you continue.</p>",
      );
      $$("[data-pick-comparison]").forEach(
        (b) =>
          (b.onclick = () => {
            ctx.dialog.close();
            select(options[b.dataset.pickComparison]);
          }),
      );
    };
    return toggle;
  }
  function resultCard(o, kind, q, back) {
    const estimate = o.availability;
    const label = o.request
      ? "Ask for quote"
      : q.round && !back
        ? "Choose outbound"
        : kind === "buses"
          ? "Select seats"
          : kind === "hotels"
            ? "Select room"
            : "Select";
    const location = o.offer
      ? `<p>${esc(o.offer.from ? o.offer.from + " → " + o.offer.to : o.offer.to)}</p>`
      : "";
    const sub = o.hotel ? o.room.name : o.summary;
    const image = o.image || estimate?.image;
    const roomText = kind === "hotels" ? " · " + plural(q.rooms, "room") : "";
    return `<article class="shop-panel fare-card ${image && !o.leg ? "visual-fare" : ""}">
      ${image && !o.leg ? `<div class="fare-photo">${art(image)}<small>Illustration</small></div>` : ""}
      <div class="fare-main">
        <div class="fare-brand">${o.leg ? `<div class="shop-icon">${icon(services[kind])}</div>` : ""}<div><h3>${esc(o.title)}</h3>${o.hotel ? `<small>${esc(o.hotel.area)} · ${o.stars} stars</small>` : ""}${!o.offer ? `<p>${esc(sub)}</p>` : ""}</div>${o.offer ? pill("Agency") : o.leg ? pill(o.leg.status, o.leg.status === "On Time" ? "ok" : "warn") : ""}</div>
        ${o.leg ? legInfo(o.leg, kind) : location}
        ${o.offer ? `<p>${esc(o.offer.time)} IST · ${kind === "flights" ? esc(q.cabin) + " · " + (o.offer.minutes || 120) + " min · " : ""}${esc(o.summary)}</p>` : ""}
        ${o.description && !o.leg ? `<p>${esc(o.description)}</p>` : ""}
        <div class="fare-tags">${o.tags
          .filter((t) => t !== o.leg?.stops && !o.offer)
          .slice(0, 4)
          .map((t) => `<span>${esc(t)}</span>`)
          .join("")}</div>
        <div class="row fare-more">${o.leg || o.offer ? `<details><summary>${o.leg ? "Service details" : "Conditions"}</summary><p class="multiline">${esc(o.offer ? o.offer.terms : [o.leg.from + " → " + o.leg.to, o.description, o.leg.days].filter(Boolean).join("\n"))}</p></details>` : ""}${o.disabled ? "" : `<label class="check-line compare-toggle"><input type="checkbox" data-compare="${o.index}">Compare</label>`}</div>
      </div>
      <div class="fare-pay">
        ${
          o.disabled
            ? `<b class="bad">Unavailable</b><small>${esc(estimate.error)}</small>`
            : `
        <div>${o.amount ? `<b>${price(o.amount)}</b><small>${o.request ? "Estimate" : q.round ? (back ? "Return trip total" : "Outbound total") : kind === "hotels" ? estimate?.duration || plural(q.rooms, "room") : kind === "cabs" ? estimate?.duration || "Per vehicle" : plural(q.people, "traveller") + roomText}</small>` : "<b>On request</b>"}</div>
        ${estimate?.remaining ? `<small class="good">${estimate.remaining} available</small>` : ""}
        <button class="primary" data-select="${o.index}">${label}${icon("arrow-right")}</button>`
        }
        <button class="link" data-save-option="${o.index}">${icon("bookmark")}Save plan</button>
      </div></article>`;
  }
  function filters(kind, rows) {
    const priced = rows.filter((o) => o.amount && !o.disabled);
    const max = Math.max(...priced.map((o) => o.amount), 0);
    const check = (value, label, group) =>
      `<label class="check-line"><input type="checkbox" name="${group}" value="${esc(value)}">${esc(label)}</label>`;
    const times = rows.some((o) => o.time) && kind !== "cabs" && kind !== "hotels";
    const names = [...new Set(rows.map((o) => o.title))];
    const extras = kind === "hotels" ? [...new Set(rows.flatMap((o) => o.tags))] : [];
    return `<details class="shop-panel filters" ${matchMedia("(min-width:901px)").matches ? "open" : ""}>
      <summary>${icon("sliders-horizontal")}Filters ${icon("chevron-down")}</summary>
      <form id="fare-filter"><label>Search results<input name="term" type="search" placeholder="Name or feature"></label>
      ${max ? `<label>Maximum total <output>${price(max)}</output><input name="cap" type="range" min="0" step="1" max="${max}" value="${max}"></label>` : ""}
      ${times ? `<fieldset><legend>Departure time</legend>${["Before 6 am", "6 am to noon", "Noon to 6 pm", "After 6 pm"].map((t, i) => check(i, t, "period")).join("")}</fieldset>` : ""}
      ${names.length > 1 ? `<fieldset><legend>${kind === "hotels" ? "Property" : kind === "cabs" ? "Vehicle" : "Operator"}</legend>${names.map((t) => check(t, t, "company")).join("")}</fieldset>` : ""}
      ${extras.length ? `<fieldset><legend>Amenities</legend>${extras.map((t) => check(t, t, "amenity")).join("")}</fieldset>` : ""}
      <button class="link" type="reset">${icon("rotate-ccw")}Clear filters</button></form></details>`;
  }
  return async function results({ query, paint, current }) {
    const kind = query.kind,
      q = readQuery(query),
      hotel = kind === "hotels";
    const outbound = () =>
      getOffers().find(
        (o) =>
          !o.privateSale && o.kind === "flights" && o.id === query.out && o.from === q.from && o.to === q.to,
      );
    const agency = q.round && query.out ? outbound() : null;
    const back = agency
      ? {
          agency: true,
          id: agency.id,
          operator: agency.title,
          number: "",
          dep: agency.time,
          arr: agency.minutes + " min",
        }
      : q.round && query.out
        ? schedules(kind).find((r) => String(r.id) === query.out && r.from === q.from && r.to === q.to)
        : null;
    const heading = hotel ? q.from : city(back ? q.to : q.from) + " → " + city(back ? q.from : q.to);
    const dates = span(q.start, q.round || hotel ? q.end : "");
    const summary = [
      ctx.labels[kind],
      dates,
      plural(q.people, hotel ? "guest" : "traveller"),
      hotel ? plural(q.rooms, "room") : kind === "flights" ? q.cabin : kind === "cabs" ? q.time + " IST" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const detail = q.from + (hotel ? "" : " → " + q.to) + "\n" + summary;
    setSearch(kind, q);
    const rows = candidates(kind, q, back);
    await prices(rows);
    if (!current()) return;
    const sub = q.round
      ? `<div class="shop-panel outbound">${back ? `<div><strong>Outbound · ${esc(back.operator)} ${esc(back.number)}</strong><p>${fmt(q.start)} · ${esc(back.dep)} ${back.agency ? "·" : "–"} ${esc(back.arr)}</p></div>${action("reselect", "Change outbound")}` : "Choose an outbound flight, then a return flight."}</div>`
      : "";
    const ask = action("ask-route", "Ask Flyfate", "send");
    const sortOptions = `<select aria-label="Sort results" id="fare-sort"><option value="top">Recommended</option><option value="price">Lowest price</option>${hotel ? '<option value="stars">Highest stars</option>' : '<option value="time">Earliest departure</option>'}</select>`;
    const modeSwitchBar =
      ["flights", "trains", "buses"].includes(kind)
        ? `<div class="pills" role="group" aria-label="Switch travel mode for same route" style="margin:0 0 14px">${["flights", "trains", "buses"]
            .map(
              (m) =>
                `<button type="button" data-switch-result-mode="${m}" aria-pressed="${m === kind}">${icon(services[m])}${ctx.labels[m]}</button>`,
            )
            .join("")}</div>`
        : "";
    paint(
      heading,
      head(
        link("#home", "Home"),
        heading,
        summary,
        action("change-search", "Edit search", "sliders-horizontal"),
      ) +
        modeSwitchBar +
        (providerFeed(kind)
          ? note("External schedules are for planning. Request a quote for the confirmed fare.")
          : modeNote()) +
        sub +
        `<div class="result-grid"><aside>${filters(kind, rows)}<div class="shop-panel assist"><div class="shop-icon">${icon("headset")}</div><h3>Need another option?</h3><p>Send your dates and route to the team.</p>${ask}</div></aside>
       <div>${!hotel ? dateStrip(q, back) : ""}<div class="fare-meta"><h2 id="result-count" aria-live="polite"></h2>${sortOptions}</div><div class="shop-stack" id="fare-list"></div><div id="compare-bar" hidden><strong id="compare-count"></strong>${action("clear-compare", "Clear", "", "link")}${action("compare-now", "Compare", "git-compare", "primary")}</div></div></div>`,
    );
    datePrices(kind, q, back, rows, current).catch(() => {});
    const form = $("#fare-filter"),
      list = $("#fare-list"),
      sort = $("#fare-sort");
    const enquire = () => portal.support(detail);
    $("#ask-route").onclick = enquire;
    $("#change-search").onclick = () => go("#search");
    if ($("#reselect")) $("#reselect").onclick = () => search(kind, q);
    const choose = (next, leg = back) =>
      go("#results?" + new URLSearchParams({ kind, ...next, ...(leg ? { out: leg.id } : {}) }));
    const matchStation = (targetKind, value) => {
      const list = data.suggestions[targetKind] || [];
      return list.find((item) => sameCity(item, value)) || city(value);
    };
    $$("[data-switch-result-mode]").forEach(
      (b) =>
        (b.onclick = () => {
          const target = b.dataset.switchResultMode;
          if (target === kind) return;
          const next = {
            ...q,
            from: matchStation(target, q.from),
            to: matchStation(target, q.to),
            round: target === "flights" ? q.round : false,
            direct: target === "flights" ? q.direct : false,
          };
          go("#results?" + new URLSearchParams({ kind: target, ...next }));
        }),
    );
    $$("[data-pick-date]").forEach(
      (b) =>
        (b.onclick = () => {
          const key = b.dataset.pickDate;
          const next = back ? { ...q, end: key } : { ...q, start: key };
          if (q.round && next.end < next.start) next.end = next.start;
          choose(next);
        }),
    );
    $("[aria-pressed=true]", $(".day-strip") || list)?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: "instant",
    });
    function select(o) {
      if (o.request) return portal.support(detail + "\n" + o.title + " · " + o.summary);
      if (q.round && !back) return choose(q, o.leg || o.offer);
      review(o.selection);
    }
    const compare = comparison(rows, select, kind, q, back);
    function render() {
      const f = new FormData(form),
        period = f.getAll("period"),
        names = f.getAll("company"),
        amenities = f.getAll("amenity");
      const cap = f.get("cap");
      if (cap) $("output", form).textContent = price(+cap);
      const filtered = rows.filter(
        (o) =>
          (!period.length || period.includes(String(Math.floor(parseInt(o.time, 10) / 6)))) &&
          (!names.length || names.includes(o.title)) &&
          amenities.every((t) => o.tags.includes(t)) &&
          (!cap || !o.amount || o.amount <= +cap || o.disabled) &&
          [o.title, o.summary, o.description, ...o.tags]
            .join(" ")
            .toLowerCase()
            .includes(f.get("term").trim().toLowerCase()),
      );
      filtered.sort(
        (a, b) =>
          Number(a.disabled) - Number(b.disabled) ||
          (sort.value === "price"
            ? (a.amount || Infinity) - (b.amount || Infinity)
            : sort.value === "time"
              ? String(a.time).localeCompare(String(b.time))
              : sort.value === "stars"
                ? (b.stars || 0) - (a.stars || 0)
                : a.index - b.index),
      );
      $("#result-count").textContent =
        (q.round ? (back ? "Return · " : "Outbound · ") : "") +
        plural(filtered.length, hotel ? "room option" : "option");
      list.innerHTML =
        filtered.map((o) => resultCard(o, kind, q, back)).join("") ||
        empty(
          rows.length ? "No matches for these filters" : "No matching services",
          rows.length
            ? "Clear a filter to see more options."
            : "Try a different date or send this search to the agency.",
          (rows.length ? action("all-results", "Clear filters") : action("change-route", "Edit search")) +
            action("ask-here", "Request a quote", "send", "primary"),
        );
      if ($("#all-results")) $("#all-results").onclick = () => form.reset();
      if ($("#change-route")) $("#change-route").onclick = () => go("#search");
      if ($("#ask-here")) $("#ask-here").onclick = enquire;
      $$("[data-select]", list).forEach((b) => (b.onclick = () => select(rows[b.dataset.select])));
      if (rows.filter((r) => !r.disabled).length < 2)
        $$(".compare-toggle", list).forEach((label) => label.remove());
      compare();
      $$("[data-save-option]", list).forEach(
        (b) =>
          (b.onclick = () =>
            run(b, async () => {
              const o = rows[b.dataset.saveOption];
              const plan = {
                ref: portal.reference(),
                mode: kind,
                route: q.from + (hotel ? "" : " → " + q.to),
                summary,
                detail: [
                  back ? back.operator + " " + back.number + " · " + back.dep : "",
                  o.title,
                  o.summary,
                  o.time,
                  o.leg?.arr,
                  o.description,
                ]
                  .filter(Boolean)
                  .join("\n"),
                price: o.amount
                  ? price(o.amount) + (q.round && !back ? " outbound only" : " estimated")
                  : "Price on request",
              };
              if (state.user) {
                if (!(await portal.update("plan", { plan }))) return;
              } else state.plans.unshift(plan);
              persist();
              trips();
              notify("Trip saved");
            })),
      );
    }
    form.oninput = sort.onchange = render;
    form.onsubmit = (e) => e.preventDefault();
    form.onreset = () => setTimeout(render);
    render();
  };
}
