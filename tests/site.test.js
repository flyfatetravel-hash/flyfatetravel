const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("../server");
const { agencyEmail } = require("../config");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");

test("Flyfate backend", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "flyfate-test-"));
  let server, base;
  const inbox = new Map();
  async function start() {
    server = createServer({ sendCode: async (m) => inbox.set(m.id, m.code), folder, publicURL: "" });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + server.address().port;
  }
  async function stop() {
    server.close();
    await once(server, "close");
  }
  await start();
  t.after(async () => {
    await stop();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  function client() {
    let cookie = "",
      actor = null;
    return async function request(route, data, expected = 200) {
      const response = await fetch(base + "/api/" + route, {
        method: data ? "POST" : "GET",
        headers: { cookie, origin: base, "x-flyfate": "1", "content-type": "application/json" },
        body: data ? JSON.stringify({ ...data, actor }) : undefined,
      });
      const body = await response.json();
      if (body.challenge)
        return request(
          route,
          { ...data, verification: { id: body.challenge, code: inbox.get(body.challenge) } },
          expected,
        );
      assert.equal(response.status, expected, route + " " + (body.error || ""));
      if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      if ("user" in body) actor = body.user?.id ?? null;
      return body;
    };
  }
  const customer = client(),
    phone = client(),
    agency = client(),
    guest = client();
  const email = "traveller@example.com",
    password = randomUUID();
  let code;
  await t.test("Owner setup is separate from public sign-up", async () => {
    const key = fs.readFileSync(path.join(folder, "owner-setup.html"), "utf8").match(/#owner=([\w-]+)/)[1];
    await guest("register", { email: agencyEmail, password, name: "Guest" }, 403);
    assert.equal((await agency("setup", { key, password: randomUUID(), name: "Flyfate" })).user.admin, true);
    assert.equal(fs.existsSync(path.join(folder, "owner-setup.html")), false);
  });
  await t.test("Registration, sign-in and account permissions", async () => {
    const r = await customer("register", { email, password, name: "Traveller" });
    code = r.recovery;
    assert.ok(code);
    assert.equal(r.user.admin, false);
    await customer("admin/inbox", undefined, 403);
    await phone("login", { email, password });
    await customer("profile", { name: "New name" });
    assert.equal((await phone("me")).user.name, "New name");
  });
  await t.test("Plans, favourites and preferences sync across devices", async () => {
    const plan = {
      mode: "flights",
      detail: "Day trip",
      route: "Delhi to Mumbai",
      ref: "FF-TEST",
      price: "Sample",
      summary: "One way",
    };
    await customer("plan", { plan });
    await phone("favourite", { place: 2, save: true });
    await customer("preferences", { dark: true, colour: "#1060ed" });
    assert.deepEqual((await phone("me")).plans, [plan]);
    assert.deepEqual((await customer("me")).saved, [2]);
    assert.equal((await phone("me")).prefs.dark, true);
    assert.equal((await agency("me")).plans.length, 0);
    await phone("remove", { ref: plan.ref });
    assert.equal((await customer("me")).plans.length, 0);
  });
  await t.test("Requests have private replies and guest enquiries stay separate", async () => {
    await guest("enquiries", { email, name: "Guest", message: "Guest request" });
    const { ref } = await customer("enquiries", { message: "Travel quote please" });
    const items = (await agency("admin/inbox")).items;
    assert.equal(items.length, 2);
    const { id, updated } = items.find((r) => r.id === ref);
    await agency("admin/reply", { id, updated, status: "Quoted", response: "Sample response" });
    const { requests } = await phone("me");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].response, "Sample response");
  });
  await t.test("Agency updates publish with version checks", async () => {
    const data = await guest("catalog");
    const edit = { ...data.journeys[0], kind: "journeys", price: 19000, revision: data.revision };
    await customer("admin/catalog", edit, 403);
    await agency("admin/catalog", edit);
    await agency("admin/catalog", edit, 409);
    assert.equal((await guest("catalog")).journeys[0].price, 19000);
  });
  await t.test("Database survives restarting the server", async () => {
    await stop();
    await start();
    assert.equal((await customer("me")).requests[0].status, "Quoted");
    assert.equal((await phone("catalog")).journeys[0].price, 19000);
  });
  await t.test("Reset rotates recovery code, signs out existing sessions and supports logout", async () => {
    const replacement = randomUUID();
    const fresh = await guest("recover", { email, password: replacement, code });
    assert.notEqual(fresh.recovery, code);
    assert.equal((await phone("me")).user, null);
    await guest("logout", {});
    assert.equal((await guest("me")).user, null);
    await phone("recover", { email, password, code }, 403);
    await customer("me");
    await customer("login", { email, password: replacement });
    const finalPassword = randomUUID();
    await customer("password", { current: replacement, password: finalPassword });
    await customer("delete-account", { password: finalPassword });
    assert.equal((await customer("me")).user, null);
    assert.equal((await agency("admin/inbox")).items.length, 1);
  });
});
