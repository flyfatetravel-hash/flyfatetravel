(() => {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const icon = (name, css = "") =>
    `<svg aria-hidden="true" class="icon ${css}" viewBox="0 0 24 24">${ICONS[name]}</svg>`;
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const money = (v) => "₹" + Math.round(v).toLocaleString("en-IN");
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const opts = (values, value) =>
    values.map((v) => `<option ${v === value ? "selected" : ""}>${esc(v)}</option>`).join("");
  const pad = (n) => String(n).padStart(2, "0");
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dateObj = (key) => new Date(key + "T12:00:00");
  function addDays(key, n) {
    const d = dateObj(key);
    d.setDate(d.getDate() + n);
    return dayKey(d);
  }
  const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const fmt = (key, options = { day: "numeric", month: "short", year: "numeric" }) =>
    dateObj(key).toLocaleDateString("en-GB", options);
  const data = FLYFATE_DATA;
  const config = FLYFATE_CONFIG;
  const services = {
    flights: "plane",
    hotels: "bed-double",
    trains: "train-front",
    buses: "bus-front",
    cabs: "car-front",
  };
  const title = (v) => v[0].toUpperCase() + v.slice(1);
  const dialog = $("dialog");
  const content = $("#content");
  const popup = $("#popup");
  const storageKey = "flyfate_planner_v3";
  function read(key) {
    try {
      return JSON.parse(localStorage.getItem(key)) || {};
    } catch {
      return {};
    }
  }
  const legacy = read("flyfate_app_state_v2");
  const guest = { dark: legacy.themeMode === "dark", saved: [], plans: [], ...read(storageKey) };
  const state = { ...guest };
  function persist() {
    $("#count").hidden = !state.plans.length;
    $("#count").textContent = state.plans.length;
    if (state.user) return;
    Object.assign(guest, { saved: state.saved, plans: state.plans, dark: state.dark, colour: state.colour });
    try {
      localStorage.setItem(storageKey, JSON.stringify(guest));
    } catch {
      notify("Storage is unavailable. Changes will only last for this visit.");
    }
  }
  let timer;
  function notify(text) {
    const el = dialog.open ? $("#notice") : $("#toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      $("#notice").hidden = $("#toast").hidden = true;
    }, 3200);
  }
  function show(heading, html) {
    dismiss();
    $("#toast").hidden = $("#notice").hidden = true;
    $("#dialog-title").textContent = heading;
    content.innerHTML = html;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    $("#close").focus({ preventScroll: true });
  }
  function applyTheme() {
    document.documentElement.classList.toggle("dark", state.dark);
    $("#theme").innerHTML = icon(state.dark ? "sun" : "moon");
    $("#theme").ariaLabel = state.dark ? "Switch to light mode" : "Switch to dark mode";
    document.documentElement.style.setProperty("--button", state.colour || "#00756e");
    document.documentElement.style.setProperty("--blue", state.dark ? "#88baff" : state.colour || "#00756e");
  }
  $$("[data-icon]").forEach((e) => (e.innerHTML = icon(e.dataset.icon)));
  $("#year").textContent = new Date().getFullYear();
  $("#close").onclick = () => dialog.close();
  dialog.onclick = (e) => {
    const r = dialog.getBoundingClientRect();
    if (
      e.target === dialog &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    )
      dialog.close();
  };
  $("#theme").onclick = () => {
    portal.preferences(!state.dark, state.colour);
  };
  function menu(open) {
    $("#menu").setAttribute("aria-expanded", open);
    $("#menu").innerHTML = icon(open ? "x" : "menu");
    $("#nav").classList.toggle("open", open);
  }
  document.addEventListener("click", (e) => {
    const el = e.target.closest("button,a");
    if (el?.id === "menu" || $("#nav").classList.contains("open"))
      menu(el?.id === "menu" && !$("#nav").classList.contains("open"));
    if (el?.dataset.action) actions[el.dataset.action]();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      dismiss(true);
      menu(false);
    }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      if (state.user?.admin) portal.actions.admin();
      else settings();
    }
  });
  const slides = [
    ["como", "Lake Como, Italy"],
    ["phi-phi", "Phi Phi Islands, Thailand"],
    ["paris-wide", "Paris, France"],
    ["manali-wide", "Manali, India"],
  ];
  let slide = 0;
  $("#slide-total").textContent = pad(slides.length);
  $("#dots").innerHTML = slides
    .map(([, name], i) => `<button aria-label="Show ${name}" aria-pressed="${!i}"></button>`)
    .join("");
  function setSlide(i) {
    slide = (i + slides.length) % slides.length;
    $("#scene").src = `assets/${slides[slide][0]}.webp`;
    $("#slide-number").textContent = pad(slide + 1);
    $("#caption").textContent = slides[slide][1];
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      $("#scene").animate?.(
        [
          { opacity: 0.7, transform: "scale(1.025)" },
          { opacity: 1, transform: "scale(1)" },
        ],
        { duration: 520, easing: "ease-out" },
      );
    $$("#dots button").forEach((btn, j) => btn.setAttribute("aria-pressed", slide === j));
  }
  $("#prev").onclick = () => setSlide(slide - 1);
  $("#next").onclick = () => setSlide(slide + 1);
  $$("#dots button").forEach((btn, i) => (btn.onclick = () => setSlide(i)));

  // Keep native vertical scrolling and pinch zoom while supporting horizontal swipes.
  const hero = $(".hero");
  let touchStart;
  hero.addEventListener(
    "touchstart",
    (e) => {
      touchStart = e.touches.length === 1 && !e.target.closest("button") ? e.touches[0] : null;
    },
    { passive: true },
  );
  hero.addEventListener("touchcancel", () => {
    touchStart = null;
  });
  hero.addEventListener(
    "touchend",
    (e) => {
      if (!touchStart) return;
      const dx = e.changedTouches[0].clientX - touchStart.clientX;
      const dy = e.changedTouches[0].clientY - touchStart.clientY;
      touchStart = null;
      if (Math.abs(dx) > 48 && Math.abs(dx) > 2 * Math.abs(dy)) setSlide(slide + (dx < 0 ? 1 : -1));
    },
    { passive: true },
  );
  hero.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    setSlide(slide + (event.key === "ArrowRight" ? 1 : -1));
    if (event.target.closest("#dots")) $("#dots button")[slide].focus({ preventScroll: true });
  });
  // Each travel service remembers its own search during this visit.
  const airports = {
    DEL: "Indira Gandhi Intl.",
    BOM: "Chhatrapati Shivaji Intl.",
    CDG: "Charles de Gaulle",
    GOI: "Dabolim Airport",
    DXB: "Dubai International",
    SIN: "Changi Airport",
    LHR: "Heathrow Airport",
    ATQ: "Sri Guru Ram Dass Jee Intl.",
  };
  const defaults = { flights: [0, 1], trains: [2, 0], buses: [0, 5], hotels: [2, 0], cabs: [0, 1] };
  const forms = {};
  let mode, q, anchor;
  const city = (str) => str.split(" (")[0];
  const code = (str) => str.split(" (")[1]?.replace(/[)]$/, "") || "";
  const subtitle = (value) => {
    const c = code(value);
    if (mode === "flights" && airports[c]) return c + " · " + airports[c];
    if (mode === "hotels")
      return { Dubai: "United Arab Emirates", London: "United Kingdom" }[value] || "India";
    return c || (mode === "cabs" ? "Pickup or drop-off" : "");
  };
  function normalizeCityKey(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/\(.*?\)/g, "")
      .replace(/\b(central|jn|junction|cantt|city|airport|isbt|intl|international|bus stand|road|heathrow|changi|dabolim)\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }
  function closestLocation(targetMode, rawValue) {
    const k = normalizeCityKey(rawValue);
    if (!k) return "";
    const list = data.suggestions[targetMode] || [];
    return (
      list.find((v) => {
        const vk = normalizeCityKey(v);
        return vk === k || vk.includes(k) || k.includes(vk);
      }) || ""
    );
  }
  function switchMode(next) {
    dismiss();
    const prevMode = mode;
    const prevQ = q;
    mode = next;
    const [from, to] = defaults[mode];
    const carryTransit =
      prevQ &&
      prevMode !== next &&
      ["flights", "trains", "buses", "cabs"].includes(prevMode) &&
      ["flights", "trains", "buses", "cabs"].includes(next);
    const carriedFrom = carryTransit ? closestLocation(mode, prevQ.from) : "";
    const carriedTo = carryTransit ? closestLocation(mode, prevQ.to) : "";
    if (!forms[mode]) {
      forms[mode] = {
        from: carriedFrom || data.suggestions[mode][from],
        to: carriedTo || data.suggestions[mode][to],
        start: prevQ?.start || addDays(today(), 7),
        end: prevQ?.end || addDays(today(), 10),
        round: next === "flights" ? Boolean(prevQ?.round) : false,
        direct: next === "flights" ? Boolean(prevQ?.direct) : false,
        people: prevQ?.people || 1,
        cabin: prevQ?.cabin || "Economy",
        rooms: prevQ?.rooms || 1,
        time: prevQ?.time || "10:00",
      };
    } else if (carryTransit && (carriedFrom || carriedTo)) {
      if (carriedFrom) forms[mode].from = carriedFrom;
      if (carriedTo && carriedTo !== forms[mode].from) forms[mode].to = carriedTo;
      if (prevQ.start) forms[mode].start = prevQ.start;
      if (prevQ.people) forms[mode].people = prevQ.people;
    }
    q = forms[mode];
    $$(".tab").forEach((btn) => btn.setAttribute("aria-pressed", btn.dataset.mode === mode));
    drawFields();
  }
  $("#tabs").innerHTML = Object.entries(services)
    .map(
      ([m, img]) =>
        `<button class="tab" data-mode="${m}">${icon(img, m === "flights" ? "lift" : "")}${title(m)}</button>`,
    )
    .join("");
  $$(".tab").forEach((btn) => (btn.onclick = () => switchMode(btn.dataset.mode)));
  function field(key, img, label, value, hint) {
    const airport = mode === "flights" && ["from", "to"].includes(key) ? code(q[key]) : "";
    const country =
      { LHR: "UK", DXB: "UAE", CDG: "France", SIN: "Singapore", BKK: "Thailand", YYZ: "Canada" }[airport] ||
      "India";
    return `<button class="field" data-field="${key}" aria-expanded="false"><span>${icon(img)}${label}</span><strong>${esc(value)}</strong><small>${airport ? `<span class="full">${esc(hint)}</span><span class="short">${esc(airport)} · ${country}</span>` : esc(hint)}</small></button>`;
  }
  function drawFields() {
    const hotel = mode === "hotels",
      flight = mode === "flights",
      cab = mode === "cabs";
    $("#options").innerHTML = flight
      ? `<button data-field="trip" aria-expanded="false">${icon("arrow-left-right")}${q.round ? "Round trip" : "One way"} ${icon("chevron-down")}</button>
  <label class="switch"><input type="checkbox" role="switch" ${q.direct ? "checked" : ""}>Non-stop only</label>`
      : "";
    if (flight) $("#options input").onchange = (e) => (q.direct = e.target.checked);
    const routes = hotel
      ? field("from", "map-pin", "Destination", q.from, subtitle(q.from))
      : `<div class="pair">${field("from", flight ? "plane-takeoff" : "map-pin", cab ? "Pickup" : "From", city(q.from), subtitle(q.from))}
    ${field("to", flight ? "plane-landing" : "map-pin", cab ? "Drop-off" : "To", city(q.to), subtitle(q.to))}
    <button class="circle swap" aria-label="Swap origin and destination">${icon("arrow-left-right")}</button></div>`;
    const calendar = (key, label) =>
      field(key, "calendar-days", label, fmt(q[key]), fmt(q[key], { weekday: "long" }));
    const hint = flight
      ? q.cabin
      : hotel
        ? plural(q.rooms, "Room")
        : cab
          ? "Pickup at " + q.time
          : mode === "trains"
            ? "All classes"
            : "All bus types";
    $("#fields").className = hotel ? "hotel" : q.round ? "round" : "";
    $("#fields").innerHTML =
      routes +
      calendar("start", hotel ? "Check-in" : cab ? "Pickup date" : "Departure") +
      (hotel || q.round ? calendar("end", hotel ? "Check-out" : "Return") : "") +
      field(
        "people",
        "users-round",
        hotel ? "Guests & rooms" : flight ? "Travellers & class" : cab ? "Passengers & time" : "Travellers",
        plural(q.people, hotel ? "Guest" : cab ? "Passenger" : "Traveller"),
        hint,
      ) +
      `<button class="primary" id="submit" aria-label="Search ${mode}">${icon("search")}Search</button>`;
    if (!hotel)
      $(".swap").onclick = () => {
        [q.from, q.to] = [q.to, q.from];
        drawFields();
        $(".swap").focus({ preventScroll: true });
      };
    $$("[data-field]").forEach((btn) => (btn.onclick = () => togglePopup(btn)));
    $("#submit").onclick = search;
  }
  function dismiss(focus = false) {
    if (anchor) {
      anchor.setAttribute("aria-expanded", false);
      if (focus) anchor.focus({ preventScroll: true });
    }
    anchor = null;
    popup.hidden = true;
  }
  function commit(key, value) {
    q[key] = value;
    if (key === "start" && (q.end <= value || (mode === "hotels" && q.end > addDays(value, 30))))
      q.end = addDays(value, mode === "hotels" ? 1 : 3);
    const trigger = anchor?.dataset.field;
    dismiss();
    drawFields();
    $(`[data-field="${trigger}"]`)?.focus({ preventScroll: true });
  }
  document.addEventListener("pointerdown", (e) => {
    if (!popup.contains(e.target) && !anchor?.contains(e.target)) dismiss();
  });
  document.addEventListener("focusin", (e) => {
    if (anchor && !popup.contains(e.target) && !anchor.contains(e.target)) dismiss();
  });
  function placePopup() {
    if (!anchor) return;
    const r = anchor.getBoundingClientRect(),
      box = $("#search").getBoundingClientRect();
    popup.style.top = r.bottom - box.top + 8 + "px";
    popup.style.left = Math.max(0, Math.min(r.left - box.left, box.width - popup.offsetWidth)) + "px";
  }
  window.addEventListener("resize", placePopup);
  function togglePopup(btn) {
    if (btn === anchor) return dismiss();
    dismiss();
    anchor = btn;
    const key = btn.dataset.field;
    btn.setAttribute("aria-expanded", true);
    popup.hidden = false;
    popup.className = key === "trip" ? "compact" : "";
    if (key === "trip") {
      popup.innerHTML = ["One way", "Round trip"]
        .map((label, i) => `<button class="item" aria-pressed="${q.round === !!i}">${label}</button>`)
        .join("");
      $$(".item", popup).forEach((b, i) => (b.onclick = () => commit("round", !!i)));
    } else if (key === "start" || key === "end") calendarMenu(key, dateObj(q[key]));
    else if (key === "people") peopleMenu();
    else cityMenu(key);
    placePopup();
    ($("input", popup) || $("button:not(:disabled)", popup))?.focus({ preventScroll: true });
    popup.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function cityMenu(key) {
    const label = mode === "hotels" ? "Destination" : key === "from" ? "Origin" : "Destination";
    popup.innerHTML = `<input type="search" aria-label="${label}" placeholder="Search ${mode === "flights" ? "city or airport" : "location"}" autocomplete="off"><div class="list"></div>`;
    const input = $("input", popup);
    input.maxLength = 120;
    const list = $(".list", popup);
    function filter() {
      const term = input.value.trim().toLowerCase();
      const values = shop.suggestions(mode).filter((v) => v.toLowerCase().includes(term));
      if (mode === "cabs" && term && !values.includes(input.value.trim())) values.unshift(input.value.trim());
      list.innerHTML =
        values
          .map(
            (v) =>
              `<button class="item" aria-pressed="${q[key] === v}">${icon("map-pin")}<span>${esc(city(v))}<small>${esc(subtitle(v))}</small></span></button>`,
          )
          .join("") || "<p>No matching locations. Try a different city.</p>";
      $$("button", list).forEach((b, i) => (b.onclick = () => commit(key, values[i])));
      if (term && !values.length) {
        list.innerHTML = "";
        const ask = document.createElement("button");
        ask.className = "item";
        ask.textContent = "Ask Flyfate about " + input.value.trim();
        ask.onclick = () => {
          const from = key === "from" ? input.value.trim() : q.from;
          const to = key === "to" ? input.value.trim() : q.to;
          support(
            (mode === "hotels" ? from : from + " → " + to) +
              "\n" +
              [
                title(mode),
                fmt(q.start),
                mode === "hotels" || q.round ? fmt(q.end) : "",
                plural(q.people, "traveller"),
                mode === "hotels" ? plural(q.rooms, "room") : mode === "cabs" ? q.time + " IST" : "",
              ]
                .filter(Boolean)
                .join(" · "),
          );
        };
        list.append(ask);
      }
    }
    input.oninput = filter;
    input.onkeydown = (e) => {
      if (e.key === "Enter") $("button", list)?.click();
      if (e.key === "ArrowDown") $("button", list)?.focus();
    };
    filter();
  }
  function calendarMenu(key, d) {
    const first = new Date(d.getFullYear(), d.getMonth(), 1, 12);
    const min = key === "start" ? today() : addDays(q.start, mode === "hotels" ? 1 : 0);
    const max = key === "end" && mode === "hotels" ? addDays(q.start, 30) : addDays(today(), 366);
    let html = `<div class="row"><button aria-label="Previous month" class="circle" ${dayKey(first).slice(0, 7) <= min.slice(0, 7) ? "disabled" : ""}>${icon("chevron-left")}</button>
    <strong>${fmt(dayKey(first), { month: "long", year: "numeric" })}</strong><button aria-label="Next month" class="circle" ${dayKey(first).slice(0, 7) >= max.slice(0, 7) ? "disabled" : ""}>${icon("chevron-right")}</button></div>
    <div class="days">${["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((v) => "<small>" + v + "</small>").join("")}${"<span></span>".repeat((first.getDay() + 6) % 7)}`;
    const cursor = new Date(first);
    while (cursor.getMonth() === first.getMonth()) {
      const k = dayKey(cursor);
      html += `<button class="day" data-day="${k}" aria-label="${fmt(k)}" aria-pressed="${k === q[key]}" ${k < min || k > max ? "disabled" : ""}>${cursor.getDate()}</button>`;
      cursor.setDate(cursor.getDate() + 1);
    }
    popup.innerHTML = html + "</div>";
    $$(".circle", popup).forEach(
      (b, i) =>
        (b.onclick = () => {
          first.setMonth(first.getMonth() + (i ? 1 : -1));
          calendarMenu(key, first);
          $$(".circle", popup)[i].focus({ preventScroll: true });
        }),
    );
    $$(".day", popup).forEach((b) => (b.onclick = () => commit(key, b.dataset.day)));
  }
  function peopleMenu() {
    let draft = { ...q };
    const counter = (key, label) =>
      `<div class="row"><strong>${label}</strong><div style="display:flex;align-items:center;gap:14px"><button class="circle" aria-label="Fewer ${label}" data-adjust="${key}" value="-1">${icon("minus")}</button><output id="n-${key}"></output><button class="circle" aria-label="More ${label}" data-adjust="${key}" value="1">${icon("plus")}</button></div></div>`;
    popup.innerHTML =
      counter("people", mode === "hotels" ? "Guests" : "Travellers") +
      (mode === "hotels"
        ? counter("rooms", "Rooms")
        : mode === "flights"
          ? `<label>Cabin class<select>${opts(["Economy", "Business"], q.cabin)}</select></label>`
          : mode === "cabs"
            ? `<label>Pickup time (IST)<input type="time" required value="${q.time}"></label>`
            : "") +
      '<button class="primary">Done</button>';
    function update() {
      const max = mode === "cabs" ? 12 : 9;
      draft.rooms = Math.min(draft.rooms, draft.people);
      $$("[data-adjust]", popup).forEach((btn) => {
        const k = btn.dataset.adjust;
        $("#n-" + k).textContent = draft[k];
        btn.disabled = btn.value === "1" ? draft[k] >= (k === "rooms" ? draft.people : max) : draft[k] <= 1;
        btn.onclick = () => {
          draft[k] += Number(btn.value);
          update();
        };
      });
    }
    update();
    $(".primary", popup).onclick = () => {
      if (mode === "cabs" && !$("input", popup).reportValidity()) return;
      if (mode === "cabs") draft.time = $("input", popup).value;
      if (mode === "flights") draft.cabin = $("select", popup).value;
      Object.assign(q, draft);
      commit("people", q.people);
    };
  }

  // Destination guides link to pre-filled searches.
  const places = [
    [
      "dubai",
      "Dubai",
      "United Arab Emirates",
      "Follow the waterfront at Dubai Creek, wander through Al Fahidi and finish the day by the fountains in Downtown Dubai.",
      "flights",
      0,
      8,
    ],
    [
      "goa",
      "Goa",
      "India",
      "Start on the beach at Calangute, then head inland for a walk past the colourful homes of Fontainhas in Panaji.",
      "hotels",
      2,
    ],
    [
      "paris",
      "Paris",
      "France",
      "Take a morning walk along the Seine, explore the bookshops of the Latin Quarter and catch the evening light from Trocadéro.",
      "flights",
      0,
      14,
    ],
    [
      "manali",
      "Manali",
      "India",
      "Spend a slow morning in Old Manali, follow the Beas River and leave a day free for the mountain views of Solang Valley.",
      "buses",
      0,
      5,
    ],
    [
      "london",
      "London",
      "United Kingdom",
      "Walk from Westminster to the South Bank, pause at the Tate Modern and follow the Thames to Tower Bridge.",
      "flights",
      2,
      9,
    ],
    [
      "mumbai",
      "Mumbai",
      "India",
      "Explore the galleries of Kala Ghoda, walk through Colaba and catch the sunset along Marine Drive.",
      "flights",
      0,
      1,
    ],
    [
      "singapore",
      "Singapore",
      "Singapore",
      "Explore the shophouses of Kampong Glam and spend the evening among the Supertrees at Gardens by the Bay.",
      "flights",
      0,
      11,
    ],
    [
      "delhi",
      "New Delhi",
      "India",
      "Start at Humayun’s Tomb, wander through Lodhi Garden and explore the lanes of Chandni Chowk.",
      "trains",
      2,
      0,
    ],
  ];
  let expanded = false;
  function saveLabel(i) {
    return state.saved.includes(i) ? "Unsave" : "Save";
  }
  // Only request artwork near the viewport. Re-rendered galleries release their old observers.
  const observers = new WeakMap();
  function nearView(container) {
    observers.get(container)?.disconnect();
    const load = (el) => {
      if (el.dataset.photo) {
        el.src = el.dataset.photo;
        delete el.dataset.photo;
      } else el.classList.add("pictured");
    };
    const elements = container.matches(".tailor") ? [container] : $$("img[data-photo]", container);
    if (!("IntersectionObserver" in window)) return elements.forEach(load);
    const watcher = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) {
            load(entry.target);
            watcher.unobserve(entry.target);
          }
      },
      { rootMargin: navigator.connection?.saveData ? "0px" : "180px 0px" },
    );
    observers.set(container, watcher);
    elements.forEach((el) => watcher.observe(el));
  }
  nearView($(".tailor"));
  function gallery() {
    $("#gallery").innerHTML = places
      .slice(0, expanded ? 8 : 4)
      .map(
        ([src, name, country], i) => `<article class="card">
    <button class="card-main" data-place="${i}"><img data-photo="assets/${src}.webp" decoding="async" alt=""><strong>${name}</strong><span>${country}</span><i class="discover" aria-hidden="true">${icon("arrow-right")}</i></button>
    <button class="circle save" data-save="${i}" aria-label="${saveLabel(i)} ${name}" aria-pressed="${state.saved.includes(i)}">${icon("heart")}</button></article>`,
      )
      .join("");
    nearView($("#gallery"));
  }
  $("#viewAll").onclick = (e) => {
    expanded = !expanded;
    e.currentTarget.innerHTML =
      (expanded ? "Show less " : "View all ") + icon(expanded ? "arrow-left" : "arrow-right");
    e.currentTarget.setAttribute("aria-expanded", expanded);
    gallery();
  };
  function findRoute(service, from, to) {
    dialog.close();
    switchMode(service);
    Object.assign(q, { from, to, round: false, direct: false, cabin: "Economy" });
    drawFields();
    $("#search").scrollIntoView({ block: "center" });
    search();
  }
  function guide(i) {
    const [src, name, country, info, m, from, to] = places[i];
    show(
      name + ", " + country,
      `<img src="assets/${src}.webp" alt=""><p>${info}</p>
    <button id="plan-place" class="primary">${icon(services[m])}${m === "hotels" ? "Find hotels in " + name : "Find " + m + " from " + city(data.suggestions[m][from])}</button>
    <button class="secondary" data-save="${i}">${icon("heart")} ${saveLabel(i)} destination</button>`,
    );
    $("#plan-place").onclick = () => findRoute(m, data.suggestions[m][from], data.suggestions[m][to] || "");
  }
  document.addEventListener("click", async (e) => {
    const place = e.target.closest("[data-place]"),
      save = e.target.closest("[data-save]");
    if (place) guide(Number(place.dataset.place));
    if (save) {
      const i = Number(save.dataset.save);
      if (state.user) {
        if (!(await portal.update("favourite", { place: i, save: !state.saved.includes(i) }))) return;
      } else if (state.saved.includes(i)) state.saved = state.saved.filter((v) => v !== i);
      else state.saved.push(i);
      persist();
      gallery();
      if (dialog.open) guide(i);
      else $(`[data-save="${i}"]`)?.focus({ preventScroll: true });
      notify(state.saved.includes(i) ? "Destination saved in My trips" : "Destination removed");
    }
  });
  $("#route-list").innerHTML = data.popularRoutes
    .map(
      (r) =>
        `<button class="route">${icon(services[r.mode])}<span><h3>${r.label}</h3><small>${r.badge} · ${r.durationHint}</small></span>${icon("chevron-right")}</button>`,
    )
    .join("");
  $$(".route").forEach(
    (b, i) =>
      (b.onclick = () => {
        const r = data.popularRoutes[i];
        findRoute(r.mode, r.from, r.to);
      }),
  );
  const questions = [
    [
      "How do I plan a return flight?",
      "Select One way, choose Round trip and set your return date. After you choose an outbound flight, pick a return flight to see both legs together.",
    ],
    [
      "Does saving a trip confirm a booking?",
      "Saving keeps a plan in My trips. Only a paid live reservation in My bookings confirms an agency booking. Practice and test bookings carry no travel rights.",
    ],
    [
      "Where can I find or change a saved trip?",
      "Open My trips to review, copy or remove a plan. To change your dates, run a new search and save the updated plan. Removing a plan has no effect on any reservations with a provider.",
    ],
    [
      "Can I request help with foreign currency?",
      "Select Forex in the menu, choose a currency or transfer enquiry and send a message to the agency. Do not include banking details or identity documents.",
    ],
  ];
  questions.push(
    [
      "How do payments and cancellations work?",
      "Check the full price and conditions before you reserve. You have 15 minutes to pay after placing a hold. Go to My trips → My bookings to check payment status, release a hold or request cancellation before departure. Flyfate reviews requests under the terms shown on your booking.",
    ],
    [
      "Can I get a personalised price?",
      "Sign in and send your travel dates and party size through Support. When the agency issues a private quote, you can open it from My enquiries or My bookings and review the full amount before paying.",
    ],
    [
      "How do I keep my trips on another device?",
      "Create an account, then choose Import guest trips in My account if you have saved trips on this device. Sign in on another device to see them.",
    ],
    [
      "Where can I see Flyfate’s reply?",
      "Signed-in enquiries appear in My enquiries. If you submitted as a guest, keep your reference number and contact Flyfate by email to follow up.",
    ],
    [
      "What if I forget my password?",
      "Use Forgot password on the sign-in screen. Enter your email and the private recovery code you saved when creating your account. A successful reset issues a new code.",
    ],
  );
  $("#faq").innerHTML = questions
    .map(
      ([question, answer]) =>
        `<details><summary>${question}${icon("plus")}</summary><p>${answer}</p></details>`,
    )
    .join("");
  const portal = createPortal({
    getShop: () => shop,
    nearView,
    $,
    $$,
    state,
    guest,
    storageKey,
    show,
    dialog,
    icon,
    esc,
    opts,
    money,
    notify,
    data,
    config,
    applyTheme,
    persist,
    gallery,
    trips,
    statusBoard,
    services,
    today,
  });
  const shop = createShop({
    $,
    $$,
    state,
    show,
    dialog,
    icon,
    esc,
    opts,
    plural,
    title,
    notify,
    data,
    config,
    persist,
    trips,
    services,
    today,
    fmt,
    addDays,
    city,
    code,
    portal,
    schedules,
    onDay,
    providerFeed: (kind) => !!feeds[kind],
    setSearch(kind, fields) {
      switchMode(kind);
      Object.assign(q, fields);
      drawFields();
    },
  });
  applyTheme();
  persist();
  gallery();
  switchMode("flights");

  // Schedules can be replaced per service. Never label cached sample data as live.
  const feeds = {};
  async function refresh() {
    if (config.api.mode !== "api") return;
    await Promise.all(
      Object.keys(data.schedules).map(async (m) => {
        const url = config.api[m + "Url"];
        if (!url) return;
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
          if (!res.ok) throw Error();
          const rows = await res.json();
          if (
            !Array.isArray(rows) ||
            !rows.every(
              (r) =>
                r &&
                ["from", "to", "dep", "arr", "operator", "number", "status"].every(
                  (k) => typeof r[k] === "string",
                ) &&
                Number.isFinite(r.fare),
            )
          )
            throw Error();
          feeds[m] = rows;
        } catch {
          delete feeds[m];
        }
      }),
    );
  }
  function schedules(m) {
    return feeds[m] || data.schedules[m];
  }
  function onDay(s, day) {
    if (!s.days || s.days === "Daily") return true;
    const weekday = fmt(day, { weekday: "short" });
    return s.days.includes("except") ? !s.days.includes(weekday) : s.days.includes(weekday);
  }
  function statusTag(s) {
    return `<span class="${["Delayed", "Cancelled"].includes(s.status) ? "bad" : "good"}">${esc(s.status)}${s.status === "Delayed" && s.delayMin ? " · " + Number(s.delayMin) + " min" : ""}</span>`;
  }
  function feedLabel(m) {
    if (feeds[m]) return "Provider schedule · Check final fares with Flyfate";
    return (
      (config.api.mode === "api" && config.api[m + "Url"] ? "Feed unavailable · " : "") +
      "Sample schedules and fares"
    );
  }
  function search() {
    dismiss();
    if (mode !== "hotels" && q.from.toLowerCase() === q.to.toLowerCase())
      return notify("Choose a different destination.");
    if (q.start < today()) return notify("Select a departure date from today onwards.");
    if (mode === "cabs" && new Date(q.start + "T" + q.time + ":00+05:30") < new Date())
      return notify("Select a future pickup time.");
    shop.search(mode, q);
  }
  function planText(p) {
    return [p.ref, p.route, p.summary, p.detail, p.price].join("\n");
  }
  function itinerary(p) {
    show(
      "Trip itinerary",
      `<article class="itinerary">
      <div class="row"><a class="logo"><img class="wordmark" src="assets/flyfate.svg" alt="Flyfate"></a><strong>${esc(p.ref)}</strong></div>
      <h2>${esc(p.route)}</h2>
      <p>${esc(p.summary)}</p>
      <div class="box">${esc(p.detail)}</div>
      <div class="row"><strong>Estimated price</strong><h3>${esc(p.price)}</h3></div>
      <p>Travel plan only. This document is not a ticket or reservation. Confirm prices, times and availability with the agency before travelling.</p>
    </article>
    <button class="primary" id="print-plan">${icon("download")}Print or save PDF</button>
    <button class="link" data-action="trips">Back to My trips</button>`,
    );
    $("#print-plan").onclick = () => window.print();
  }
  function trips() {
    const old = !state.user && Array.isArray(legacy.bookings) ? legacy.bookings : [];
    show(
      "My trips",
      `<button class="primary" data-action="bookings">${icon("ticket")}My bookings & payments</button><p>${state.user ? "Saved to your Flyfate account." : "Plans saved in this browser."} Check prices and availability with the agency before travelling.</p>${portal.tripBar()}
    ${
      state.plans
        .map(
          (
            p,
            i,
          ) => `<div class="result"><div class="row"><h3>${esc(p.route)}</h3><small>${esc(p.ref)}</small></div>
      <p>${esc(p.summary)}</p><p style="white-space:pre-line">${esc(p.detail)}</p><strong>${esc(p.price)}</strong>
      <div class="row"><button class="secondary" data-enquire="${i}">${icon("send")}Ask for a quote</button>
      <button class="link" data-print="${i}">${icon("tickets-plane")}Itinerary</button>
      <button class="bad" data-remove="${i}">${icon("trash-2")}Remove</button></div></div>`,
        )
        .join("") ||
      `<div class="empty">${icon("luggage")}<h3>No trips saved yet</h3><p>Search for a trip and choose an option to save it here.</p><button class="primary" id="plan">Plan a trip</button></div>`
    }
    ${state.saved.length ? "<h3>Saved destinations</h3>" : ""}
    ${state.saved.map((i) => `<button class="choice" data-place="${i}">${icon("heart")}<span>${places[i][1]}, ${places[i][2]}</span>${icon("chevron-right")}</button>`).join("")}
    ${old.length ? "<h3>Previous demo bookings</h3>" : ""}
    ${old.map((b) => `<div class="box">${esc([b.title, b.route, b.ref, b.date, b.status].join(" · "))}</div>`).join("")}`,
    );
    if ($("#plan"))
      $("#plan").onclick = () => {
        dialog.close();
        if ($("#landing").hidden) location.hash = "search";
        else $("#search").scrollIntoView({ block: "center" });
      };
    $$("[data-print]").forEach((b) => (b.onclick = () => itinerary(state.plans[b.dataset.print])));
    $$("[data-enquire]").forEach(
      (b) =>
        (b.onclick = () => {
          const p = state.plans[b.dataset.enquire];
          support(planText(p), p.mode === "cabs");
        }),
    );
    $$("[data-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          const i = Number(b.dataset.remove);
          show(
            "Remove this plan?",
            `<p>Remove ${esc(state.plans[i].route)} from My trips?</p><button class="primary" id="remove">Remove plan</button><button class="link" data-action="trips">Keep plan</button>`,
          );
          const ref = state.plans[i].ref;
          $("#remove").onclick = async () => {
            if (state.user) {
              if (!(await portal.update("remove", { ref }))) return;
            } else state.plans = state.plans.filter((p) => p.ref !== ref);
            persist();
            trips();
          };
        }),
    );
  }
  function statusBoard(edit = false) {
    if (!edit && location.protocol !== "file:" && !shop.practice() && !Object.keys(feeds).length) {
      dialog.close();
      location.hash = "notices";
      return;
    }
    let service = "flights";
    show(
      edit ? "Edit sample schedules" : "Travel status",
      `${!edit && location.protocol !== "file:" ? '<a class="secondary" href="#notices">Flyfate service updates</a>' : ""}<div class="pills">${Object.keys(
        data.schedules,
      )
        .map((m) => `<button data-service="${m}">${title(m)}</button>`)
        .join("")}</div>
    <input type="search" id="lookup" placeholder="Service number, city or operator" aria-label="Find service">
    <div class="row grow">
      <select aria-label="Status" id="status">${opts(["All statuses", "On Time", "Delayed", "Boarding", "Cancelled"])}</select>
      <select aria-label="Time of day" id="period">${opts(["All departures", "Morning", "Afternoon", "Evening", "Night"])}</select>
    </div>
    <p id="feed"></p><div id="results" class="stack"></div>`,
    );
    function render() {
      $$("[data-service]").forEach((b) => b.setAttribute("aria-pressed", service === b.dataset.service));
      const term = $("#lookup").value.trim().toLowerCase().replaceAll("-", "");
      const list = schedules(service).filter((s) => {
        const h = Number(s.dep.slice(0, 2));
        const period = h < 5 || h >= 21 ? "Night" : h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening";
        return (
          [s.operator, s.number, s.from, s.to].join(" ").toLowerCase().replaceAll("-", "").includes(term) &&
          (!$("#status").selectedIndex || s.status === $("#status").value) &&
          (!$("#period").selectedIndex || period === $("#period").value)
        );
      });
      $("#feed").textContent =
        feedLabel(service) +
        " · " +
        plural(list.length, "service") +
        (feeds[service] ? "" : " · Check with the operator for live updates.");
      $("#results").innerHTML =
        list
          .map(
            (
              s,
              i,
            ) => `<div class="result"><div class="row"><strong>${esc(s.operator)} · ${esc(s.number)}</strong>${statusTag(s)}</div>
      <h3>${esc(city(s.from))} ${esc(s.dep)} → ${esc(city(s.to))} ${esc(s.arr)}</h3>
      <small>${esc(s.days)} · ${esc(s.statusNote)}</small>
      ${
        edit && !feeds[service]
          ? `<form data-index="${i}">
        <select aria-label="New status" name="status">${opts(["On Time", "Delayed", "Boarding", "Cancelled"], s.status)}</select>
        <label>Delay in minutes<input name="delay" type="number" min="0" max="1440" value="${s.delayMin || 0}"></label>
<label>Fare (₹)<input type="number" min="0" max="10000000" required name="fare" value="${s.fare}"></label><label>Seats<input type="number" min="0" max="10000" required name="seatsLeft" value="${s.seatsLeft}"></label><label>Note<input name="note" value="${esc(s.statusNote)}"></label><button class="secondary">Update sample</button></form>`
          : ""
      }</div>`,
          )
          .join("") || '<div class="empty">No matching services. Try another city or service number.</div>';
      $$("[data-index]").forEach(
        (form) =>
          (form.onsubmit = async (e) => {
            e.preventDefault();
            const fields = new FormData(form),
              s = list[form.dataset.index];
            if (
              await portal.saveCatalog({
                kind: service,
                id: s.id,
                status: fields.get("status"),
                delay: Number(fields.get("delay")),
                note: fields.get("note"),
                fare: Number(fields.get("fare")),
                seatsLeft: Number(fields.get("seatsLeft")),
              })
            ) {
              render();
              notify("Schedule updated for everyone");
            }
          }),
      );
    }
    $$("[data-service]").forEach(
      (btn) =>
        (btn.onclick = () => {
          service = btn.dataset.service;
          $("#lookup").value = "";
          render();
        }),
    );
    $("#lookup").oninput = $("#period").onchange = $("#status").onchange = render;
    render();
  }
  function forex() {
    show(
      "Forex & transfers",
      `<p>Prepare a question about currencies or transfers for Flyfate. Flyfate does not process transactions or display live rates here.</p>
    <form id="forex"><label>Enquiry type<select id="kind">${opts(["Currency exchange", "Transfer information"])}</select></label>
    <div class="stack" id="currency"><label>Region<select id="region">${opts(["All regions", ...new Set(data.currencies.map((c) => c.region))])}</select></label>
    <label>Currency<select id="code"></select></label></div>
    <div class="stack" hidden id="transfer"><label>Country<select id="country">${opts(data.transferCountries)}</select></label>
    <label>Provider<select id="provider">${opts(["MoneyGram", "Western Union"])}</select></label></div>
    <button class="primary">Prepare enquiry ${icon("arrow-right")}</button></form>`,
    );
    $("#region").onchange = () =>
      ($("#code").innerHTML = opts(
        data.currencies
          .filter((c) => !$("#region").selectedIndex || c.region === $("#region").value)
          .map((c) => c.code + " · " + c.name),
      ));
    $("#region").onchange();
    $("#kind").onchange = () => {
      $("#currency").hidden = !!$("#kind").selectedIndex;
      $("#transfer").hidden = !$("#kind").selectedIndex;
    };
    $("#forex").onsubmit = (e) => {
      e.preventDefault();
      support(
        $("#kind").selectedIndex
          ? "Could you share transfer information for " +
              $("#country").value +
              " via " +
              $("#provider").value +
              "?"
          : "Could you share currency exchange availability for " + $("#code").value + "?",
      );
    };
  }
  function support(details = "") {
    portal.support(details);
  }
  function settings() {
    portal.settings();
  }
  const actions = {
    trips,
    status: () => statusBoard(),
    forex,
    support,
    settings,
    ...portal.actions,
    ...shop.actions,
  };
  portal.start();
  if (config.api.mode === "api") {
    refresh();
    setInterval(
      () => {
        if (!document.hidden) refresh();
      },
      Math.max(15, config.api.refreshIntervalSec || 45) * 1000,
    );
  }
})();
