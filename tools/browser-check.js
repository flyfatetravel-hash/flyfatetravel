"use strict";
// Optional local browser tests. Requires playwright-core and a local Chrome install.
// Start with an empty, temporary database. No test connects to a provider.
const { chromium } = require("playwright-core");
const { fixture } = require("../tests/fixture");
const assert = require("node:assert/strict");
const path = require("node:path");

async function main() {
  const shop = await fixture();
  const folder = process.env.FLYFATE_PREVIEW_DIR;
  const width = Number(process.argv[2] || 1366);
  let browser,
    page,
    errors = [];
  try {
    browser = await chromium.launch({ channel: "chrome", headless: true });
    async function open() {
      const p = await browser.newPage({ viewport: { width, height: 900 } });
      p.setDefaultTimeout(5500);
      p.on("pageerror", (e) => {
        errors.push(e.message);
        console.error(e);
      });
      p.on("console", (msg) => {
        if (msg.type() === "error") console.warn(msg.text().slice(0, 150));
      });
      p.on("response", (res) => {
        if (res.status() >= 400) console.warn(res.status(), res.url());
      });
      await p.goto(shop.base());
      await p.waitForSelector("#submit");
      return p;
    }
    const click = (target) => page.locator(target).first().click();
    const wait = (target) => page.locator(target).first().waitFor({ state: "visible" });
    const fill = (target, text) => page.locator(target).first().fill(text);
    async function snap(label) {
      await page.waitForTimeout(250);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.equal(overflow, 0, label + " page has horizontal overflow");
      if (folder)
        await page.screenshot({
          path: path.join(folder, label + width + ".png"),
          animations: "disabled",
          fullPage: true,
        });
    }
    async function login(email) {
      await fill("#auth-form [name=email]", email);
      await fill("#auth-form [name=password]", shop.password);
      await click("#auth-form .primary");
      await page.waitForSelector("#verify-email input");
      await page.fill("#verify-email input", shop.inbox.get(email));
      await page.click("#verify-email .primary");
    }
    async function search(kind) {
      await click('[data-mode="' + kind + '"]');
      await click("#submit");
      await wait("[data-select]");
      await snap(kind);
    }
    const home = async () => {
      await click("header .logo");
      await wait("#submit");
    };
    page = await open();
    await search("flights");
    await click("[data-select]");
    await wait("#login-shop");
    await snap("review-guest");
    await click("#login-shop");
    await login(shop.first.email);
    await wait("#hold-form");
    await snap("review");
    await home();
    await search("hotels");
    await click("[data-select]");
    await wait("#hold-form");
    await home();
    await search("trains");
    await home();
    await search("cabs");
    await home();
    await search("buses");
    await click("[data-select]");
    await wait(".bus-seat");
    await click(".bus-seat");
    await snap("seats");
    await fill("#hold-form [name=phone]", "+910000000000");
    await click("#hold-form [name=agree]");
    await click("#reserve");
    await wait("#pay-booking");
    await snap("pay");
    await click("#pay-booking");
    await click("#simulate-decline");
    await wait("#pay-booking");
    await page.getByText(/Payment declined in the simulator/).waitFor();
    await click("#pay-booking");
    await click("#simulate-paid");
    await wait("#print-receipt");
    await snap("receipt");
    const ref = page.url().split("/").at(-1);
    assert.equal((await shop.traveller("detail", { ref })).payment, "paid");
    const download = page.waitForEvent("download");
    await click("#add-calendar");
    assert.equal((await download).suggestedFilename(), "Flyfate-" + ref + ".ics");
    if (folder) await page.pdf({ path: path.join(folder, "sample-receipt" + width + ".pdf"), format: "A4" });
    await click('main:not([hidden]) a[href^="#change/"]');
    await fill("#new-dates [name=date]", require("../lib/inventory").dayAdd(shop.date, 1));
    await click("#new-dates .secondary");
    await click(".bus-seat");
    await click("#move-booking [name=accept]");
    await snap("change");
    await click("#move-booking .primary");
    await page.getByText(/The original total was retained/).waitFor();
    await click("#activity");
    await wait(".activity-entry");
    await snap("alerts");
    await click("#mark-seen");
    await page.getByText("You’re up to date", { exact: true }).waitFor();
    await click("#close");
    await click("#cancel-trip");
    await fill("#cancel-booking [name=reason]", "Change of dates");
    await click("#cancel-booking .primary");
    await page.locator("h1").getByText("Cancellation requested").first().waitFor();
    await click('main:not([hidden]) a[href="#bookings"]');
    await wait(".booking-card");
    await snap("my-bookings");
    const customer = page;
    page = await open();
    await click("#sign-in");
    await login("flyfatetravel@gmail.com");
    await click("#content [data-action=admin]");
    await click("#content [data-action=desk]");
    await wait(".desk-item");
    await snap("desk");
    await click(".desk-item");
    await wait("#agency-action");
    await click("#issue-refund");
    await click("#refund-confirm [name=confirm]");
    await click("#refund-confirm .primary");
    await page.getByText("Refunded", { exact: true }).first().waitFor();
    assert.equal((await shop.traveller("detail", { ref })).payment, "refunded");
    await click('main:not([hidden]) a[href="#desk"]');
    await click('a[href="#publish"]');
    await wait("#publish-form");
    const field = (k) => '#publish-form [name="' + k + '"]';
    await page.selectOption(field("kind"), "buses");
    for (const k of ["title", "from", "to", "details", "terms", "evidence"])
      await fill(field(k), shop.offer[k]);
    await fill(field("price"), "1159.25");
    await click(field("attest"));
    await snap("listing");
    await click("#publish-form .primary");
    await wait(".desk-offer");
    await click('.desk-offer a[href^="#calendar"]');
    await wait("#calendar-update");
    await snap("calendar");
    await fill("#calendar-update [name=price]", "1190.75");
    await click("#calendar-update .primary");
    await page.getByText("Recent changes").waitFor();
    await click('a[href^="#manifest"]');
    await wait(".manifest");
    await page.goto(shop.base() + "/#ledger");
    await wait("#export-sales");
    await snap("ledger");
    const csv = page.waitForEvent("download");
    await click("#export-sales");
    assert.match((await csv).suggestedFilename(), /\.csv$/);
    await page.bringToFront();
    page = customer;
    await page.reload();
    await wait(".booking-card");
    await home();
    await wait(".deal-card");
    await click(".deal-card");
    await wait("#choose-offer");
    await snap("offer");
    await click("#choose-offer .primary");
    await wait(".bus-seat");
    assert.equal(await page.locator(".shop-amount").textContent(), "₹1,190.75");
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      width,
      "search, login, booking, decline, payment, calendar, cancellation, refund and publishing",
    );
  } catch (e) {
    if (page) {
      console.error(page.url(), (await page.locator("body").innerText()).slice(-950));
      if (folder) await page.screenshot({ path: path.join(folder, "fail" + width + ".png") });
    }
    throw e;
  } finally {
    await browser?.close();
    await shop.dispose();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
