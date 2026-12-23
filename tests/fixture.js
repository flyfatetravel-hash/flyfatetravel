"use strict";
const { createServer } = require("../server");
const { once } = require("node:events");
const { mkdtempSync, rmSync, readFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { istToday, dayAdd } = require("../lib/inventory");
async function fixture(options = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), "ff-store-test-"));
  let base,
    server,
    offset = 0;
  const clock = () => Date.now() + offset;
  const inbox = new Map();
  const settings = {
    sendCode: async (m) => inbox.set(m.email, m.code),
    folder,
    clock,
    publicURL: "",
    paymentOptions: { mode: "demo" },
    ...options,
  };
  async function start() {
    server = createServer(settings);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + server.address().port;
  }
  async function stop() {
    server.close();
    await once(server, "close");
  }
  await start();
  // Emulate requests arriving via a TLS-terminating proxy while keeping all traffic on loopback.
  function localFetch(target, options = {}) {
    if (!settings.publicURL) return fetch(base + target, options);
    return new Promise((resolve, reject) => {
      const request = require("node:http").request(
        base + target,
        {
          method: options.method || "GET",
          headers: {
            ...options.headers,
            host: new URL(settings.publicURL).host,
            origin: new URL(settings.publicURL).origin,
          },
        },
        (res) => {
          const parts = [];
          res.on("data", (p) => parts.push(p));
          res.on("end", () =>
            resolve(new Response(Buffer.concat(parts), { status: res.statusCode, headers: res.headers })),
          );
        },
      );
      request.on("error", reject);
      request.end(options.body);
    });
  }
  function client(automatic = true) {
    let cookie = "",
      id = null;
    async function request(target, body, expected = 200) {
      const route = target.startsWith("/") ? target.slice(1) : "shop/" + target;
      const response = await localFetch("/api/" + route, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie, "x-flyfate": "1", origin: base, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify({ ...body, actor: id }),
      });
      const result = await response.json();
      if (automatic && result.challenge)
        return request(
          target,
          {
            ...body,
            verification: {
              id: result.challenge,
              code: inbox.get(body.email || require("../config").agencyEmail),
            },
          },
          expected,
        );
      if (expected) assert.equal(response.status, expected, route + ": " + (result.error || response.status));
      if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      if ("user" in result) id = result.user?.id ?? null;
      return result;
    }
    return request;
  }
  const traveller = client(),
    other = client(),
    owner = client(),
    guest = client();
  const password = crypto.randomUUID();
  const key = readFileSync(path.join(folder, "owner-setup.html"), "utf8").match(/#owner=([\w-]+)/)[1];
  const first = { email: "guest@example.test", name: "First guest", password };
  await Promise.all([
    traveller("/register", first),
    other("/register", { name: "Second guest", email: "other@example.test", password: crypto.randomUUID() }),
    owner("/setup", { key, password, name: "Owner" }),
  ]);
  const date = dayAdd(istToday(clock()), 7);
  const offer = {
    kind: "buses",
    from: "Delhi",
    to: "Jaipur",
    title: "Morning coach",
    time: "10:15",
    first: date,
    last: dayAdd(date, 30),
    price: 120000,
    capacity: 2,
    details: "Direct service, point to point",
    terms: "Contact our team for cancellations.",
    attest: true,
    image: "bus",
    evidence: "Test inventory",
  };
  const selection = { source: "sample", kind: "buses", id: "bs-1", date, people: 1 };
  async function draft(who, selection, seat = 1) {
    const { quote, version } = await who("estimate", { selection });
    const seats = quote.seatCount ? Array.from({ length: selection.people }, (_, i) => seat + i) : [];
    return {
      selection,
      version,
      agree: true,
      requestKey: crypto.randomUUID(),
      travellers: {
        names: Array.from({ length: selection.people }, (_, i) => "Guest " + (i + 1)),
        phone: "+12025550123",
        seats,
      },
    };
  }
  async function reserve(who, s = selection, seat = 1) {
    return who("hold", await draft(who, s, seat));
  }
  async function dispose() {
    await stop();
    rmSync(folder, { recursive: true, force: true });
  }
  return {
    inbox,
    traveller,
    other,
    owner,
    guest,
    client,
    localFetch,
    first,
    password,
    offer,
    date,
    selection,
    settings,
    draft,
    reserve,
    dispose,
    clock,
    base: () => base,
    advance: (ms) => (offset += ms),
    restart: async () => {
      await stop();
      await start();
    },
  };
}
module.exports = { fixture };
