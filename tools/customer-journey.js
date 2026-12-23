"use strict";
// Exercise enquiry drafts, account creation, private sales and round trips from Chrome.
const { chromium } = require("playwright-core");
const path = require("node:path");
const assert = require("node:assert/strict");
const { fixture } = require("../tests/fixture");
const { dayAdd } = require("../lib/inventory");
async function main() {
  const store = await fixture();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const folder = process.env.FLYFATE_PREVIEW_DIR;
  const errors = [];
  let page;
  async function open(width) {
    page = await browser.newPage({ viewport: { width, height: 860 } });
    page.setDefaultTimeout(7000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(store.base());
    await wait("#submit");
    return page;
  }
  const snap = async (name) => {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.equal(overflow, 0, name);
    if (folder)
      await page.screenshot({ path: path.join(folder, "journey-" + name + ".png"), animations: "disabled" });
  };
  const click = (s) => page.locator(s).first().click();
  const wait = (s) => page.locator(s).first().waitFor({ state: "visible" });
  const fill = (s, v) => page.locator(s).first().fill(v);
  const named = (k) => '[name="' + k + '"]';
  const login = async (email) => {
    await fill("#auth-form [name=email]", email);
    await fill("#auth-form [name=password]", store.password);
    await click("#auth-form .primary");
    await page.waitForSelector("#verify-email input");
    await page.fill("#verify-email input", store.inbox.get(email));
    await page.click("#verify-email .primary");
  };
  const toHome = async () => {
    await click("header .logo");
    await wait("#submit");
  };
  try {
    const customer = await open(390);
    await click('[data-place="1"]');
    await click("#plan-place");
    await wait("[data-select]");
    await toHome();
    await click('[data-mode="flights"]');
    await click('[data-field="to"]');
    await fill("#popup input", "Unlisted City");
    await click("#popup .item");
    await wait("#message");
    const draft = "Need a family holiday for 2 in Goa. Flexible dates.";
    await fill("#message textarea", draft);
    await click("#track-signin");
    await click("#content [data-action=register]");
    await fill("#auth-form [name=name]", "Sample Customer");
    await fill("#auth-form [name=again]", store.password);
    await login("journey@example.test");
    await click("#content [data-action=afterAuth]");
    await wait("#message");
    assert.equal(await page.inputValue("#message textarea"), draft);
    await click("#message .primary");
    await wait('#content [data-action="requests"]');
    await click('#content [data-action="requests"]');
    await wait("#your-requests");
    await click("#close");
    const admin = await open(1280);
    await click("#sign-in");
    await login("flyfatetravel@gmail.com");
    await click('#content [data-action="admin"]');
    await click(".inbox-row");
    await click('#content a[href^="#publish/"]');
    await wait("#publish-form");
    const field = (k) => "#publish-form " + named(k);
    await page.selectOption(field("kind"), "journeys");
    for (const [key, val] of Object.entries({
      title: "Private Goa getaway",
      to: "Goa",
      days: "3",
      occupancy: "2",
      details: "Three days by the sea. Hotel and breakfast included.",
      terms: "Full refund available before departure.",
      price: "18350.50",
      evidence: "TEST-ALLOTMENT",
    }))
      await fill(field(key), val);
    await click(field("attest"));
    await snap("private-publish");
    await click("#publish-form .primary");
    await wait(".desk-offer");
    page = customer;
    await page.reload();
    await wait("#trip-hub");
    await page.locator("#trip-hub").getByText("Private quotes").waitFor();
    assert.equal(await page.locator("#agency-deals .deal-card").count(), 0);
    await click("#sign-in");
    await click('#content [data-action="requests"]');
    await wait('#your-requests a[href^="#offer/"]');
    await snap("private-quote");
    await click('#your-requests a[href^="#offer/"]');
    await wait("#choose-offer");
    assert.equal(await page.inputValue("#choose-offer [name=people]"), "2");
    await click("#choose-offer .primary");
    await wait("#hold-form");
    assert.equal(await page.locator(".shop-amount").textContent(), "₹18,350.50");
    await page.locator("#hold-form [name=traveller]").nth(1).fill("Second guest");
    await fill("#hold-form [name=phone]", "+910000000000");
    await click("#hold-form [name=agree]");
    await click("#reserve");
    await wait("#pay-booking");
    await toHome();
    await wait("#quick-trip");
    await snap("resume");
    await click("#quick-trip");
    await click("#pay-booking");
    await click("#simulate-paid");
    await wait("#print-receipt");
    assert.equal(await page.locator("a[href^='#change/']").count(), 0);
    await toHome();
    await click('[data-field="trip"]');
    await page.locator("#popup .item").nth(1).click();
    await click("#submit");
    await wait("[data-select]");
    await click("[data-compare]");
    await page.locator("[data-compare]").nth(1).check();
    await click("#compare-now");
    await wait("#compare-table");
    await snap("compare");
    await click("[data-pick-comparison]");
    await wait("#reselect");
    await click("[data-select]");
    await wait("#hold-form");
    await snap("return-flight");
    const total = await page.locator(".shop-amount").textContent();
    assert.equal(total, "₹9,300");
    await toHome();
    await click('[href="#holiday/goa"]');
    await wait("#holiday-form");
    await fill("#holiday-form [name=date]", dayAdd(store.date, 1));
    await click("#book-journey");
    await wait("#hold-form");
    await click("#sign-in");
    await click("#logout");
    await wait("#login-shop");
    await snap("signed-out");
    assert.equal(await page.locator("#trip-hub button").count(), 0);
    page = admin;
    await page.reload();
    await wait(".desk-offer");
    assert.deepEqual(errors, []);
    console.log(
      "PASS guest draft, registration, private quote, payment, resume, comparison, return flight, holiday and sign-out.",
    );
  } catch (error) {
    console.error(page.url(), (await page.locator("body").innerText()).slice(-660), errors);
    if (folder) await page.screenshot({ path: path.join(folder, "journey-fail.png") });
    throw error;
  } finally {
    await browser.close();
    await store.dispose();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
