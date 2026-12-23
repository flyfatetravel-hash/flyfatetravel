"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./fixture");
const { dayAdd, istToday } = require("../lib/inventory");
test("Agency allotments, manifests and ledger", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const { traveller: a, owner, guest, offer, date: first, other: b } = s;
  const last = dayAdd(first, 3);
  const { id } = await owner("admin/publish", offer);
  const selection = { ...s.selection, source: "agency", id };
  const body = { id, first, last };
  const current = async () => owner("admin/calendar", body);
  await t.test("Calendar and sales information respect access boundaries", async () => {
    const pub = await guest("calendar", body);
    assert.equal(pub.days[0].remaining, 2);
    assert.equal(pub.offer, undefined);
    assert.equal(pub.days[0].sold, undefined);
    await guest("admin/manifest", { id, day: first }, 401);
    await b("admin/ledger", { first, last }, 403);
    await a("admin/calendar", body, 403);
    await b("admin/adjust", body, 403);
    await guest("calendar", { id, first, last: dayAdd(first, 120) }, 400);
    const dashboard = await current();
    assert.equal(dashboard.offer.evidence, offer.evidence);
    assert.equal(dashboard.days[0].available, 2);
  });
  let held;
  await t.test("Rate edits invalidate stale quotes, preserve holds and respect seats", async () => {
    const old = await s.draft(b, selection, 1);
    held = await s.reserve(a, selection, 2);
    const original = (await current()).offer.updated;
    await owner(
      "admin/adjust",
      { ...body, action: "set", price: 150075, capacity: 1, updated: original },
      409,
    );
    assert.equal((await current()).days[0].price, offer.price);
    const changed = await owner("admin/adjust", { ...body, action: "set", price: 150075, updated: original });
    await owner("admin/adjust", { ...body, action: "close", updated: original }, 409);
    assert.equal((await current()).days[1].price, 150075);
    await b("hold", old, 409);
    assert.equal((await b("estimate", { selection })).quote.total, 150075);
    const next = await owner("admin/adjust", { ...body, action: "close", updated: changed.updated });
    await b("estimate", { selection }, 409);
    const c = await current();
    assert.equal(c.days[0].held, 1);
    assert.equal(c.days[0].remaining, 0);
    const paid = await a("demo", { ref: held.ref, amount: held.amount, outcome: "success" });
    assert.equal(paid.amount, offer.price);
    assert.equal(paid.status, "confirmed");
    await owner("admin/adjust", { ...body, action: "reset", updated: next.updated });
    assert.equal((await b("estimate", { selection })).quote.total, offer.price);
  });
  await t.test("Confirmed travellers appear on manifests, refunds remove them and net to zero", async () => {
    const today = istToday(s.clock());
    const initial = await owner("admin/ledger", { first: today });
    assert.equal(initial.gross, held.amount);
    assert.equal(initial.net, held.amount);
    assert.equal(initial.items[0].paymentId.startsWith("pay_"), true);
    assert.equal(initial.items[0].phone, undefined);
    const passenger = await owner("admin/manifest", { id, day: first });
    assert.equal(passenger.items[0].names[0], "Guest 1");
    assert.deepEqual(passenger.items[0].seats, [2]);
    await owner("admin/refund", { ref: held.ref, amount: held.amount, confirm: true });
    const after = await owner("admin/ledger", { first: today });
    assert.equal(after.net, 0);
    assert.equal(after.refunded, held.amount);
    assert.equal(after.items.length, 2);
    assert.equal((await owner("admin/manifest", { id, day: first })).items.length, 0);
    assert.equal((await current()).days[0].available, 2);
  });
  await t.test("A multi-night stay prices every room and respects closed dates", async () => {
    const { id } = await owner("admin/publish", { ...offer, kind: "hotels", occupancy: 3 });
    const day = dayAdd(first, 1);
    const { offer: o } = await owner("admin/calendar", { id, first, last });
    const next = await owner("admin/adjust", {
      id,
      first: day,
      price: 90000,
      action: "set",
      updated: o.updated,
    });
    const selection = { source: "agency", kind: "hotels", id, date: first, end: last, rooms: 2, people: 5 };
    const { quote } = await a("estimate", { selection });
    assert.equal(quote.total, 2 * (offer.price * 2 + 90000));
    assert.equal(quote.items.length, 2);
    await owner("admin/adjust", { id, first: day, action: "close", updated: next.updated });
    await a("estimate", { selection }, 409);
    await a("estimate", { selection: { ...selection, end: day } });
  });
  await t.test("Return services share a single price and each leg uses its own capacity", async () => {
    const outbound = { ...offer, kind: "flights", minutes: 95, cabin: "Business", direct: true };
    const { id } = await owner("admin/publish", outbound);
    const { id: returnId } = await owner("admin/publish", {
      ...outbound,
      from: offer.to,
      to: offer.from,
      price: 175025,
      time: "11:30",
    });
    const flight = { ...selection, kind: "flights", id, returnId, end: last, cabin: "Business", people: 2 };
    await guest("estimate", { selection: { ...flight, end: first } }, 400);
    const booking = await s.reserve(a, flight);
    assert.equal(booking.amount, (offer.price + 175025) * 2);
    const backward = { ...flight, returnId: undefined, id: returnId, date: last, people: 1 };
    await guest("estimate", { selection: backward }, 409);
    await a("cancel", { ref: booking.ref });
    assert.equal((await guest("estimate", { selection: backward })).remaining, 2);
  });
});

test("Public service notices reach affected bookings with no personal information", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const { owner, guest, traveller, other, offer, date } = s;
  const { id } = await owner("admin/publish", offer);
  const selection = { ...s.selection, source: "agency", id };
  const first = await s.reserve(traveller, selection);
  const second = await s.draft(other, selection, 2);
  const change = {
    id,
    day: date,
    state: "Location change",
    message: "Board at bay number 5.",
    updated: 0,
    public: true,
  };
  await traveller("admin/notice", change, 403);
  await owner("admin/notice", { ...change, public: false }, 400);
  const published = await owner("admin/notice", change);
  assert.equal(published.recipients, 1);
  const { items } = await guest("notices", { day: date });
  assert.equal(items[0].message, change.message);
  for (const secret of [first.ref, first.travellers.phone, s.first.email, offer.evidence])
    assert.ok(!JSON.stringify(items).includes(secret));
  assert.equal((await guest("notices", { day: dayAdd(date, 1) })).items.length, 0);
  assert.ok(
    (await traveller("detail", { ref: first.ref })).timeline.at(-1).description.includes(change.message),
  );
  assert.ok((await guest("estimate", { selection })).quote.details.at(-1).includes(change.message));
  await other("hold", second, 409);
  await owner("admin/notice", change, 409);
  const { ref } = await traveller("/enquiries", { message: "Please provide a quote." });
  const privateSale = await owner("admin/publish", { ...offer, enquiry: ref, occupancy: 1 });
  await owner("admin/notice", { ...change, id: privateSale.id }, 400);
});
