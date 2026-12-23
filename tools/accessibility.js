"use strict";
// Optional isolated checks for common accessibility rules and responsive layout.
const { chromium } = require("playwright-core");
const axe = require("axe-core");
const { fixture } = require("../tests/fixture");
async function main() {
  const shop = await fixture();
  let browser;
  const issues = new Set();
  try {
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    p.on("pageerror", (e) => issues.add(e.message));
    p.setDefaultTimeout(6000);
    await p.goto(shop.base());
    await p.waitForSelector("#takeoff", { state: "detached" });
    await p.evaluate(axe.source);
    const click = (s) => p.locator(s).first().click();
    const wait = (s) => p.locator(s).first().waitFor({ state: "visible" });
    async function check(name, layout = true) {
      await p.waitForTimeout(200);
      const violations = await p.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        });
        return result.violations.map((v) => [
          v.id,
          v.nodes.length,
          v.nodes[0].target,
          v.nodes[0].failureSummary,
        ]);
      });
      if (violations.length)
        for (const [rule, n, where, details] of violations)
          issues.add(name + " " + rule + " " + n + " " + where + " " + details.slice(0, 185));
      if (layout)
        for (const width of [320, 375, 390, 540, 700, 768, 900, 991, 1024, 1100, 1171, 1280]) {
          await p.setViewportSize({ width, height: 860 });
          const errors = await p.evaluate(() => {
            const result = [];
            if (document.documentElement.scrollWidth > innerWidth) result.push("document");
            for (const node of document.querySelectorAll(
              "input:not([type=range]),button,h1,h2,.topbar,.shop-amount,.fare-pay,.calendar-month,.shop-panel,.deal-grid,dialog,.row,.field-pair",
            )) {
              const r = node.getBoundingClientRect();
              if (!r.width || !r.height) continue;
              if (node.scrollWidth > Math.ceil(r.width) + 3 && !node.matches("#sign-in"))
                result.push(node.id || node.className || node.tagName);
            }
            return [...new Set(result)];
          });
          if (errors.length) issues.add(name + " " + width + " overflow " + errors.join(", "));
        }
    }
    await wait("#submit");
    await check("Home");
    await click("#sign-in");
    await check("Sign in", false);
    await p.fill("#auth-form [name=email]", shop.first.email);
    await p.fill("#auth-form [name=password]", shop.password);
    await click("#auth-form .primary");
    await p.waitForSelector("#verify-email input");
    await check("Verify email", false);
    await p.fill("#verify-email input", shop.inbox.get(shop.first.email));
    await p.click("#verify-email .primary");
    await wait("#logout");
    await check("Account", false);
    await click("#close");
    await click("#submit");
    await wait("[data-select]");
    await check("Results");
    await click("[data-compare]");
    await p.locator("[data-compare]").nth(1).check();
    await click("#compare-now");
    await check("Compare", false);
    await click("#close");
    await click("#theme");
    await check("Dark results", false);
    await click("#theme");
    await click("header .logo");
    await click('[data-mode="buses"]');
    await click("#submit");
    await click("[data-select]");
    await wait(".bus-seat");
    await check("Traveller form");
    await click(".bus-seat");
    await p.fill("#hold-form [name=phone]", "+910000000000");
    await p.check("#hold-form [name=agree]");
    await click("#reserve");
    await wait("#pay-booking");
    await check("Payment");
    await click("#pay-booking");
    await click("#simulate-paid");
    await wait("#print-receipt");
    await check("Confirmation");
    await click('main:not([hidden]) a[href="#bookings"]');
    await wait(".booking-card");
    await check("Bookings");
    await click("#activity");
    await wait(".activity-entry");
    await check("Updates", false);
    console.log("Accessibility and layout findings:", issues.size);
    for (const issue of issues) console.log(issue);
    if (issues.size) process.exitCode = 1;
  } finally {
    await browser?.close();
    await shop.dispose();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
