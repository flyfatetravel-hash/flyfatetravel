// Optional long-running, local, isolated test. Exercise a returning customer while deploying a new server.
"use strict";
const path = require("node:path"),
  fs = require("node:fs"),
  os = require("node:os");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "ff-endurance-"));
const started = Date.now();
const duration = Number(process.argv[2] || 30) * 60000;
const interval = Math.min(20000, Math.max(1000, duration / 30));
const log = (...v) => console.log(new Date().toISOString(), ...v);
let server, base;
const inbox = new Map();
async function start() {
  delete require.cache[require.resolve("../server")];
  server = require("../server").createServer({
    sendCode: async (m) => inbox.set(m.id, m.code),
    folder,
    publicURL: "",
    paymentOptions: { mode: "demo" },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port;
  log("listening", base);
}
async function stop() {
  server.close();
  await once(server, "close");
  const db = new DatabaseSync(path.join(folder, "flyfate.sqlite"), { readOnly: true });
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
  db.close();
}
const client = () => {
  let cookie = "",
    actor = null;
  return async function request(route, body) {
    const response = await fetch(base + "/api/" + route, {
      method: body ? "POST" : "GET",
      headers: { cookie, "X-Flyfate": "1", "Content-Type": "application/json", origin: base },
      body: body ? JSON.stringify({ ...body, actor }) : undefined,
    });
    const result = await response.json();
    if (result.challenge)
      return request(route, {
        ...body,
        verification: { id: result.challenge, code: inbox.get(result.challenge) },
      });
    assert.ok(response.ok, route + " " + response.status + " " + result.error);
    if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    if ("user" in result) actor = result.user?.id ?? null;
    return result;
  };
};
(async () => {
  await start();
  const desktop = client(),
    mobile = client();
  const credentials = { name: "Test traveller", email: "traveller@example.com", password: randomUUID() };
  await desktop("register", credentials);
  await mobile("login", credentials);
  const plan = {
    mode: "hotels",
    route: "Mumbai",
    detail: "One room",
    summary: "2 nights",
    price: "INR 7200",
    ref: "FF-SOAK",
  };
  await desktop("plan", { plan });
  const { ref } = await mobile("enquiries", { message: "Keep an enquiry while testing migration." });
  let checks = 0,
    restarts = 0;
  do {
    await desktop("favourite", { place: 4, save: checks % 2 === 0 });
    const me = await mobile("me");
    assert.equal(me.user.name, credentials.name);
    assert.equal(me.requests[0].id, ref);
    assert.deepEqual(me.plans, [plan]);
    assert.equal(me.saved.includes(4), checks % 2 === 0);
    const catalog = await mobile("catalog");
    assert.ok(catalog.journeys.length);
    if (++checks % 12 === 0) log("checks", checks, "restarts", restarts);
    await wait(Math.min(interval, Math.max(0, duration + started - Date.now())));
    if (Date.now() - started >= (duration * (restarts + 1)) / 3 && restarts < 2) {
      await stop();
      await start();
      restarts++;
      log("database integrity verified", "restart", restarts);
    }
  } while (Date.now() - started < duration);
  await stop();
  fs.rmSync(folder, { recursive: true, force: true });
  log("PASS", { checks, restarts, seconds: Math.round((Date.now() - started) / 1000) });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
