"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validateOrigin } = require("../server");
const { fixture } = require("./fixture");
const { simulator } = require("./provider");
const publicURL = "https://flyfate.example.test";
test("Only a canonical HTTPS origin is accepted for public deployments", () => {
  assert.equal(validateOrigin(""), "");
  assert.equal(validateOrigin(publicURL + "/"), publicURL);
  for (const bad of [
    "http://flyfate.example.test",
    publicURL + "/extra",
    publicURL + "?query",
    "https://user@flyfate.example.test",
  ])
    assert.throws(() => validateOrigin(bad));
});
test("Public deployment serves the full browser bundle and keeps private files out of the site", async (t) => {
  const shop = await fixture({ publicURL, paymentOptions: { mode: "enquiry" } });
  t.after(shop.dispose);
  const home = await shop.localFetch("/");
  assert.ok(home.headers.get("strict-transport-security"));
  const html = await home.text();
  for (const match of html.matchAll(
    /(?:href|src)="((?:public\/|assets\/)?[\w.-]+\.(?:js|css|woff2|svg|webp))"/g,
  )) {
    const response = await shop.localFetch("/" + match[1]);
    assert.equal(response.status, 200, match[1]);
  }
  assert.deepEqual(await (await shop.localFetch("/healthz")).json(), { ok: true });
  for (const path of [
    "/.env",
    "/.flyfate/owner-setup.html",
    "/.flyfate/flyfate.sqlite",
    "/server.js",
    "/lib/gateway.js",
    "/tests/fixture.js",
    "/tools/storage.js",
    "/package.json",
    "/Flyfate-Booking.zip",
  ])
    assert.equal((await shop.localFetch(path)).status, 404);
  const res = await shop.localFetch("/api/shop/offers");
  assert.equal((await res.json()).mode, "enquiry");
  await shop.guest("estimate", { selection: shop.selection }, 409);
});
test("Live policy with a simulated merchant charges only explicitly published inventory", async (t) => {
  const mock = simulator("live");
  const s = await fixture({ publicURL, paymentOptions: mock.settings, gatewayFetch: mock.gatewayFetch });
  t.after(s.dispose);
  await s.traveller("estimate", { selection: s.selection }, 403);
  const { id } = await s.owner("admin/publish", s.offer);
  const order = await s.reserve(s.traveller, { ...s.selection, id, source: "agency" });
  const input = { ref: order.ref, amount: order.amount };
  await s.traveller("demo", { ...input, outcome: "success" }, 403);
  const checkout = await s.traveller("checkout", input);
  assert.equal(checkout.mode, "live");
  assert.equal(checkout.amount, s.offer.price);
  const payment = mock.pay(checkout);
  const verified = await s.traveller("verify", { ref: order.ref, ...mock.callback(payment) });
  assert.equal(verified.payment, "paid");
  assert.equal(verified.status, "confirmed");
  const landing = await (await s.localFetch("/data.js")).text();
  assert.ok(!landing.includes(mock.settings.secret) && !landing.includes(mock.settings.webhook));
});

test("Compression and browser revalidation only apply to public resources", async (t) => {
  const shop = await fixture();
  t.after(shop.dispose);
  const request = (encoding, extra = {}) =>
    shop.localFetch("/public/intro.js", {
      headers: { "accept-encoding": encoding, ...extra },
    });
  const original = await request("identity");
  assert.equal(original.headers.get("content-encoding"), null);
  const code = await original.text();
  for (const encoding of ["gzip", "br"]) {
    const response = await request(encoding);
    assert.equal(response.headers.get("content-encoding"), encoding);
    assert.match(response.headers.get("vary"), /Accept-Encoding/i);
    assert.ok(Number(response.headers.get("content-length")) < Buffer.byteLength(code));
    assert.equal(await response.text(), code);
    const etag = response.headers.get("etag");
    assert.ok(etag);
    const again = await request(encoding, { "if-none-match": etag });
    assert.equal(again.status, 304);
    assert.equal(await again.text(), "");
  }
  const profile = await shop.localFetch("/api/me");
  assert.equal(profile.status, 200);
  assert.equal(profile.headers.get("cache-control"), "no-store");
  assert.equal(profile.headers.get("etag"), null);
});
