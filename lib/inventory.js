"use strict";

// Money is represented as integer paise from quotation through settlement.
const { createHash } = require("node:crypto");
const { check, str, choice, number } = require("./validate");
const DAY = 86400000;
const MINUTE = 60000;
const HOLD_MS = 15 * MINUTE;
const kinds = ["flights", "trains", "buses", "hotels", "cabs", "journeys"];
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
const MAX_AMOUNT = 100000000; // Flyfate per-booking limit, in paise
const MAX_PARTY = 12;
const roomCapacity = (room) => room.capacity || (room.perks.includes("4 Guests") ? 4 : 2);
function positive(value, max, field = "value") {
  check(
    Number.isSafeInteger(value) && value >= 1 && value <= max,
    "Check the " + field + " (1–" + max + ").",
  );
  return value;
}
function dateKey(value) {
  check(
    typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
    "Choose a valid date.",
  );
  return value;
}
function clock(time) {
  check(typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time), "Choose a valid time.");
  return time;
}
const dayAdd = (key, n) => new Date(Date.parse(key) + DAY * n).toISOString().slice(0, 10);
const dateDiff = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
const istToday = (now) => new Date(now + 330 * MINUTE).toISOString().slice(0, 10);
const atIST = (key, time) => Date.parse(dateKey(key) + "T" + clock(time) + ":00+05:30");
const runs = (schedule, key) => {
  const day = new Date(key).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  if (!schedule.days || schedule.days === "Daily") return true;
  return schedule.days.includes("except") ? !schedule.days.includes(day) : schedule.days.includes(day);
};
const over = (key, time, now) => atIST(key, time) <= now + HOLD_MS;
const city = (v) => v.split(" (")[0];
const plural = (n, s) => n + " " + s + (n === 1 ? "" : "s");
const rupees = (n) => positive(n, 1000000, "unit price") * 100;
function rejectExpired(date, time, now) {
  check(!over(date, time, now), "The booking window has closed. Choose a later date or time.", 409);
  check(dateDiff(istToday(now), date) <= 366, "Select a date in the next 12 months.");
}
function stayDates(start, end) {
  dateKey(end);
  positive(dateDiff(start, end), 30, "number of nights");
  return Array.from({ length: dateDiff(start, end) }, (_, i) => dayAdd(start, i));
}
function validateOffer(body, now, privateSale = false) {
  const kind = choice(body.kind, kinds);
  const dates = { first: dateKey(body.first), last: privateSale ? body.first : dateKey(body.last) };
  check(
    dates.first >= istToday(now) && dates.last >= dates.first && dateDiff(istToday(now), dates.last) <= 366,
    "Choose a date range within the next year.",
  );
  const parts = kind === "journeys" || kind === "hotels" || privateSale;
  const time = clock(body.time);
  check(!over(dates.last, time, now), "This service is too close to departure.");
  const offer = {
    ...dates,
    kind,
    time,
    title: str(body.title, 95),
    from: parts ? "" : str(body.from, 100),
    to: str(body.to, 100),
    details: str(body.details, 1600, 8),
    terms: str(body.terms, 900, 8),
    image: choice(body.image, images),
    price: positive(body.price, MAX_AMOUNT, "price in paise"),
    capacity: privateSale ? 1 : positive(body.capacity, kind === "buses" ? 60 : 500, "capacity"),
    occupancy:
      privateSale || kind === "hotels" || kind === "cabs"
        ? positive(body.occupancy, MAX_PARTY, "party size")
        : 1,
    days: kind === "journeys" ? positive(body.days, 45, "holiday duration") : 1,
    privateSale,
    flexible: !privateSale && body.flexible === true,
    ...(kind === "flights" && !privateSale
      ? {
          cabin: choice(body.cabin || "Economy", ["Economy", "Business"]),
          direct: body.direct === true,
          minutes: positive(body.minutes || 120, 2160, "duration in minutes"),
        }
      : {}),
    evidence: str(body.evidence, 120, 2),
  };
  check(
    !offer.from || offer.from.toLowerCase() !== offer.to.toLowerCase(),
    "Origin and destination must be different.",
  );
  check(offer.price >= 100, "The minimum booking price is ₹1.");
  check(body.attest === true, "Confirm the right to sell and the availability of this service.");
  return offer;
}
function publicOffer(offer) {
  const { evidence, uid, ...rest } = offer;
  return rest;
}
function sampleCabKm(from, to) {
  // Planning examples for the original demo fleet only. Other routes remain enquiry-only.
  const pairs = {
    "Chandigarh|New Delhi Airport": 250,
    "Amritsar|New Delhi Airport": 475,
    "Agra|New Delhi Airport": 230,
    "Jaipur|New Delhi Airport": 265,
    "Manali|New Delhi Airport": 540,
    "New Delhi Airport|Shimla": 380,
    "Chandigarh|Manali": 305,
    "Chandigarh|Shimla": 115,
    "Amritsar|Chandigarh": 230,
    "Chandigarh|Ludhiana": 105,
  };
  return pairs[[city(from), city(to)].sort().join("|")] || 0;
}
function makeQuote({
  selection: s,
  data,
  offer,
  returnOffer,
  rates = (o) => o,
  notice = () => null,
  mode,
  now = Date.now(),
}) {
  check(s && typeof s === "object" && !Array.isArray(s), "Choose a service.");
  const kind = choice(s.kind, kinds);
  const people = positive(s.people, MAX_PARTY, "number of travellers");
  const start = dateKey(s.date);
  const source = choice(s.source, ["sample", "agency"]);
  check(
    source === "agency" || mode === "demo" || mode === "test",
    "Sample listings cannot accept live payments.",
    403,
  );
  const slots = [],
    items = [],
    details = [];
  let title,
    route,
    end = start,
    time,
    terms = "",
    duration = "",
    image,
    units = people,
    seatCount = 0,
    arrival = null;
  const add = (id, date, capacity, qty) =>
    slots.push({ resource: source + ":" + kind + ":" + id, date, capacity, qty });
  const charge = (label, unit, qty) => items.push({ label, unit, qty, amount: unit * qty });
  const countRooms = (capacity) => {
    const count = positive(s.rooms, 9, "room count");
    check(count <= people && people <= count * capacity, "Check the number of rooms and guests.");
    return count;
  };
  if (source === "agency") {
    check(
      offer && offer.kind === kind && offer.id === s.id && offer.active,
      "This listing is no longer available.",
      409,
    );
    check(start >= offer.first && start <= offer.last, "Choose a published service date.");
    title = offer.title;
    time = offer.time;
    terms = offer.terms;
    image = offer.image;
    route = offer.from ? offer.from + " → " + offer.to : offer.to;
    details.push(offer.details);
    const rate = (o, day) => {
      const daily = rates(o, day);
      check(!daily.closed, "Sales are closed on " + day + ". Choose another date.", 409);
      return daily;
    };
    const initial = rate(offer, start);
    check(
      !s.returnId || (kind === "flights" && !offer.privateSale),
      "Only scheduled flights accept a return leg.",
    );
    if (offer.privateSale) {
      check(people === offer.occupancy, "This quote is for " + plural(offer.occupancy, "traveller") + ".");
      if (kind === "journeys" && offer.days) end = dayAdd(start, offer.days - 1);
      units = 1;
      duration = "Private quote";
      charge("Full quoted total", offer.price, 1);
    } else if (kind === "hotels") {
      const nights = stayDates(start, s.end);
      check(nights.at(-1) <= offer.last, "One or more nights are outside the available dates.");
      end = s.end;
      units = countRooms(offer.occupancy);
      duration = plural(units, "room") + " · " + plural(nights.length, "night");
      const totals = new Map();
      for (const day of nights) {
        const daily = rate(offer, day);
        totals.set(daily.price, (totals.get(daily.price) || 0) + units);
        add(s.id, day, daily.capacity, units);
      }
      for (const [price, qty] of totals) charge("Room nights", price, qty);
    } else if (kind === "cabs") {
      check(people <= offer.occupancy, "The party exceeds the vehicle capacity.");
      units = 1;
      charge("Fixed transfer", initial.price, 1);
    } else if (kind === "flights") {
      const cabin = offer.cabin || "Economy";
      check(!s.cabin || s.cabin === cabin, "Choose the cabin on this listing.");
      duration = cabin + " · " + (offer.minutes || 120) + " min";
      charge("Outbound · " + cabin, initial.price, people);
      add(s.id, start, initial.capacity, people);
      if (s.returnId) {
        const r = returnOffer;
        check(
          r &&
            r.active &&
            !r.privateSale &&
            r.kind === kind &&
            r.id === s.returnId &&
            r.from === offer.to &&
            r.to === offer.from &&
            (r.cabin || "Economy") === cabin,
          "Choose a matching return service.",
        );
        end = dateKey(s.end);
        check(end >= r.first && end <= r.last, "Choose an available return date.");
        check(
          atIST(end, r.time) > atIST(start, time) + (offer.minutes || 120) * MINUTE,
          "Return departure must be after arrival.",
        );
        rejectExpired(end, r.time, now);
        const back = rate(r, end);
        add(r.id, end, back.capacity, people);
        charge("Return · " + cabin, back.price, people);
        duration = "Round trip · " + cabin;
        route = offer.from + " ⇄ " + offer.to;
        details.push("Return · " + r.title + " · " + end + " " + r.time + " IST\n" + r.details);
        terms = "Outbound · " + terms + "\nReturn · " + r.terms;
      }
    } else {
      if (kind === "journeys") {
        duration = plural(offer.days, "day");
        end = dayAdd(start, offer.days - 1);
      }
      if (kind === "buses") seatCount = initial.capacity;
      charge("Travellers", initial.price, people);
    }
    if (!slots.length) add(s.id, start, initial.capacity, units);
  } else if (["trains", "flights", "buses"].includes(kind)) {
    check(people <= 9, "Book up to 9 passengers.");
    const row = (id) => data.schedules[kind].find((r) => r.id === id);
    const leg = row(s.id);
    const cabin = kind === "flights" ? choice(s.cabin || "Economy", ["Economy", "Business"]) : "";
    const reserve = (r, day) => {
      check(
        r && runs(r, day) && r.status !== "Cancelled",
        "That departure is unavailable. Choose a different service.",
        409,
      );
      check(r.seatsLeft >= people, "There aren’t enough available seats.", 409);
      rejectExpired(day, r.dep, now);
      add(r.id, day, r.seatsLeft, people);
      const label = [r.operator, r.number, cabin].filter(Boolean).join(" · ");
      charge(label, rupees(r.fare) * (cabin === "Business" ? 2.5 : 1), people);
      details.push(label + "\n" + r.from + " " + r.dep + " → " + r.to + " " + r.arr + " · " + r.duration);
    };
    reserve(leg, start);
    title = leg.operator + " · " + leg.number;
    time = leg.dep;
    duration = leg.duration;
    route = city(leg.from) + " → " + city(leg.to);
    if (kind === "buses") seatCount = leg.seatsLeft;
    image = { flights: "plane", trains: "rail", buses: "bus" }[kind];
    if (s.returnId) {
      check(kind === "flights", "Only flights accept a return leg.");
      end = dateKey(s.end);
      const back = row(s.returnId);
      check(back && back.from === leg.to && back.to === leg.from, "The return route does not match.");
      arrival = atIST(dayAdd(start, leg.arr.includes("+1") ? 1 : 0), leg.arr.slice(0, 5));
      check(atIST(end, back.dep) > arrival, "Return departure must be after arrival.");
      reserve(back, end);
      title = "Round trip · " + cabin;
      route = city(leg.from) + " ⇄ " + city(leg.to);
      duration = "Two flights";
    }
  } else if (kind === "hotels") {
    const h = data.hotels.find((h) => h.id === s.id);
    const room = h?.rooms[number(s.room, 50)];
    check(room, "Room not available.", 409);
    units = countRooms(roomCapacity(room));
    const nights = stayDates(start, s.end);
    end = s.end;
    time = "14:00";
    title = h.name;
    route = h.area + ", " + h.city;
    image = ["Goa", "Mumbai"].includes(h.city) ? "resort" : h.city === "Manali" ? "lodge" : "stay";
    duration = plural(units, "room") + " · " + plural(nights.length, "night");
    details.push(room.name + " · " + room.perks, h.amenities.join(" · "));
    charge(room.name + " · room nights", rupees(room.price), nights.length * units);
    nights.forEach((d) => add(h.id, d, h.roomsLeft, units));
  } else if (kind === "cabs") {
    const car = data.cabs.find((c) => c.id === s.id);
    check(car && people <= car.seats, "Choose a larger vehicle.");
    const from = str(s.from, 100),
      to = str(s.to, 100);
    const distance = sampleCabKm(from, to);
    check(
      distance && [from, to].every((v) => data.suggestions.cabs.includes(v)),
      "Request a fixed quote for this route.",
    );
    time = clock(s.time);
    units = 1;
    title = car.category;
    route = from + " → " + to;
    image = "car";
    duration = "Approx. " + distance + " km";
    details.push(car.name + " · " + plural(car.seats, "seat") + " · " + plural(car.bags, "bag"));
    charge("Vehicle", rupees(car.baseFare), 1);
    charge("Distance (km)", rupees(car.ratePerKm), distance);
    add(car.id, start, 3, 1);
  } else {
    const j = data.journeys.find((j) => j.id === s.id);
    check(j, "Holiday not found.", 404);
    title = j.title;
    route = j.place;
    image = j.image;
    time = "09:00";
    duration = plural(j.days.length, "day");
    end = dayAdd(start, j.days.length - 1);
    details.push(...j.days.map((d, i) => "Day " + (i + 1) + " · " + d));
    charge(
      "Sample package per traveller",
      rupees(j.price || j.days.length * (j.region === "India" ? 3900 : 12500)),
      people,
    );
    add(j.id, start, 16, people);
  }
  rejectExpired(start, time, now);
  if (source === "agency")
    for (const slot of slots) {
      const alert = notice(slot.resource, slot.date);
      if (alert) details.push(alert.day + " · " + alert.state + " · " + alert.message);
    }
  const total = positive(
    items.reduce((sum, line) => sum + line.amount, 0),
    MAX_AMOUNT,
    "booking total in paise",
  );
  const flexible =
    source === "sample" || !!(offer.flexible && !offer.privateSale && (!s.returnId || returnOffer?.flexible));
  const quote = {
    kind,
    source,
    flexible,
    id: s.id,
    title,
    route,
    people,
    start,
    end,
    time,
    duration,
    image,
    details,
    items,
    total,
    seatCount,
    terms:
      terms ||
      "Practice reservation only. You can request a full simulated refund before departure. This will not issue a travel ticket.",
    currency: "INR",
    mode,
  };
  // Bind a price review to server inventory and terms. A new review is required after any material change.
  const version = createHash("sha256").update(JSON.stringify({ quote, slots })).digest("hex");
  return { quote, slots, version };
}
module.exports = {
  dateKey,
  makeQuote,
  validateOffer,
  publicOffer,
  istToday,
  dayAdd,
  atIST,
  dateDiff,
  HOLD_MS,
  MAX_PARTY,
  kinds,
  images,
};
