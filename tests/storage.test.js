"use strict";
const test = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");
const { fixture } = require("./fixture");
const { snapshot, restore, verify } = require("../tools/storage");
const assert = require("node:assert/strict");

test("Online backups retain paid reservations, revoke copied sessions and never overwrite live data", async (t) => {
  const s = await fixture();
  t.after(s.dispose);
  const { folder } = s.settings;
  const { ref, amount } = await s.reserve(s.traveller);
  await s.traveller("demo", { ref, amount, outcome: "success" });
  const saved = await snapshot(folder);
  const dest = await restore(saved, path.join(folder, "restored"));
  assert.ok(verify(dest));
  const copy = new DatabaseSync(dest, { readOnly: true });
  try {
    assert.equal(copy.prepare("SELECT count(*) n FROM sessions").get().n, 0);
    assert.equal(copy.prepare("SELECT pay_status FROM bookings WHERE ref=?").get(ref).pay_status, "paid");
    assert.equal(copy.prepare("SELECT count(*) n FROM accounts").get().n, 3);
  } finally {
    copy.close();
  }
  await assert.rejects(restore(saved, folder), /new folder/);
  assert.equal((await s.traveller("detail", { ref })).payment, "paid");
});
