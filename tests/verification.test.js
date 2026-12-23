"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./fixture");
const { emailOf } = require("../lib/validate");
const { mailbox } = require("../lib/verification");
const { randomUUID } = require("node:crypto");
const registration = () => ({ name: "Traveller", email: "new@example.test", password: randomUUID() });
const proof = (s, fields, response) => ({
  ...fields,
  verification: { id: response.challenge, code: s.inbox.get(fields.email) },
});

test("An address alone creates neither a usable account nor a booking session", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const c = s.client(false),
    fields = registration();
  const response = await c("/register", fields);
  assert.deepEqual(Object.keys(response).sort(), ["challenge", "expiresIn", "resendIn"]);
  assert.equal((await c("/me")).user, null);
  await c("/login", fields, 401);
  await c("mine", undefined, 401);
  const good = proof(s, fields, response);
  await c("/register", { ...good, email: "different@example.test" }, 403);
  await c("/register", { ...good, password: randomUUID() }, 403);
  await c("/register", { ...good, verification: { ...good.verification, code: "bad" } }, 403);
  assert.equal((await c("/me")).user, null);
  const result = await c("/register", good);
  assert.equal(result.user.email, fields.email);
  await s.client(false)("/register", good, 403);
});
test("A new login needs both credentials and single-use email proof", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const c = s.client(false);
  await c("/login", { ...s.first, password: randomUUID() }, 401);
  const pending = await c("/login", s.first);
  assert.ok(pending.challenge);
  assert.equal((await c("/me")).user, null);
  const good = proof(s, s.first, pending);
  const callers = [s.client(false), s.client(false)];
  const outcomes = await Promise.all(callers.map((client) => client("/login", good, 0)));
  assert.equal(outcomes.filter((o) => o.user).length, 1);
  assert.equal(outcomes.filter((o) => o.error).length, 1);
});
test("Resend revokes older codes, limits guesses and enforces a ten minute expiry", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const c = s.client(false),
    f = registration();
  const one = proof(s, f, await c("/register", f));
  await c("/register", f, 429);
  s.advance(46000);
  const two = proof(s, f, await c("/register", f));
  await c("/register", one, 403);
  const wrong = {
    ...two,
    verification: { ...two.verification, code: two.verification.code === "000000" ? "111111" : "000000" },
  };
  for (let i = 0; i < 5; i++) await c("/register", wrong, 403);
  await c("/register", two, 403);
  s.advance(46000);
  const three = proof(s, f, await c("/register", f));
  s.advance(600001);
  await c("/register", three, 403);
  assert.equal((await c("/me")).user, null);
});
test("Unavailable email cannot authenticate users or expose delivery errors", async (t) => {
  assert.equal(mailbox("owner@example.test", {}), null);
  const s = await fixture();
  t.after(s.dispose);
  for (const send of [
    null,
    async () => {
      throw Error("sensitive transport details");
    },
  ]) {
    s.settings.sendCode = send;
    await s.restart();
    const c = s.client(false);
    for (const [path, body] of [
      ["/login", s.first],
      ["/register", registration()],
      ["/enquiries", { ...registration(), message: "Family trip" }],
    ]) {
      const result = await c(path, body, 503);
      assert.doesNotMatch(result.error, /sensitive/);
      assert.equal((await c("/me")).user, null);
    }
  }
});
test("Only a single well-formed recipient is allowed", () => {
  assert.equal(emailOf(" Test+booking@Example.com "), "test+booking@example.com");
  for (const bad of [
    "a@b.co,c@d.co",
    "a,b@test.org",
    "a@b..test",
    "@foo.test",
    "a@x.test\r\nBcc: a@example.com",
    ".a@example.com",
  ])
    assert.throws(() => emailOf(bad));
});

test("Sign out other devices keeps only the current verified session", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const second = s.client();
  await second("/login", s.first);
  const outcome = await s.traveller("/signout-others", {});
  assert.equal(outcome.count, 1);
  assert.equal((await second("/me")).user, null);
  assert.equal((await s.traveller("/me")).user.email, s.first.email);
  await s.guest("/signout-others", {}, 401);
});
test("Guest identity and owner access both require mailbox proof", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const c = s.client(false);
  const enquiry = { email: "friend@example.test", name: "Guest", message: "Family trip" };
  const q = await c("/enquiries", enquiry);
  assert.ok(q.challenge);
  assert.equal((await s.owner("/admin/inbox")).items.length, 0);
  const admin = { email: require("../config").agencyEmail, password: s.password };
  const pending = await c("/login", admin);
  assert.ok(pending.challenge);
  await c("/admin/inbox", undefined, 401);
  await c("/login", { ...admin, verification: { id: q.challenge, code: s.inbox.get(enquiry.email) } }, 403);
  assert.equal((await c("/me")).user, null);
});

test("Mail adapter uses TLS and a single recipient without contacting a live mailbox", async (t) => {
  const nodemailer = require("nodemailer");
  let options, message;
  t.mock.method(nodemailer, "createTransport", (config) => {
    options = config;
    return {
      sendMail: async (m) => {
        message = m;
        return { accepted: [m.to.address] };
      },
    };
  });
  const sender = mailbox("owner@example.test", { FLYFATE_SMTP_PASSWORD: "fixture-only" });
  await sender({ email: "customer@example.test", route: "login", code: "012345" });
  assert.equal(options.secure, true);
  assert.equal(options.port, 465);
  assert.equal(message.to.address, "customer@example.test");
  assert.equal(message.from.address, "owner@example.test");
  assert.match(message.text, /012345/);
  assert.doesNotMatch(message.subject, /012345/);
});
