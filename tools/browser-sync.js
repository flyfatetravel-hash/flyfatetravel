"use strict";
// Optional cross-session soak test. Chrome sees only loopback and an intercepted checkout script.
// Merchant responses and signed notifications come from tests/provider.js, never the live network.
const { chromium } = require("playwright-core");
const { fixture } = require("../tests/fixture");
const { simulator } = require("../tests/provider");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const log = (...args) => console.log(new Date().toISOString(), ...args);
async function main() {
  const duration = Number(process.argv[2] || 1) * 60000;
  const start = Date.now(),
    cycles = duration > 240000 ? 4 : 1;
  const mock = simulator();
  const store = await fixture({ paymentOptions: mock.settings, gatewayFetch: mock.gatewayFetch });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  let pending,
    errors = [];
  try {
    async function open(width, email) {
      const p = await browser.newPage({ viewport: { width, height: 850 } });
      p.on("pageerror", (err) => errors.push(err.message));
      p.setDefaultTimeout(30000);
      await p.route("**/*", (route) => {
        const url = route.request().url();
        if (url.startsWith(store.base() + "/")) return route.continue();
        if (url === "https://checkout.razorpay.com/v1/checkout.js") {
          return route.fulfill({
            contentType: "application/javascript",
            body: `window.Razorpay=class {
           constructor(options){this.options=options;}
           async open(){
             const fields=await window.fakeCheckout(this.options.order_id,this.options.amount);
             await this.options.handler(fields);
           }
         }`,
          });
        }
        errors.push("Blocked external request");
        return route.abort();
      });
      await p.exposeFunction("fakeCheckout", (order, amount) => {
        const match = mock.orders.find((o) => o.id === order);
        assert.equal(match.amount, amount);
        pending = mock.pay({ order, amount }, "authorized");
        return mock.callback(pending);
      });
      await p.goto(store.base());
      await p.click("#sign-in");
      await p.fill("#auth-form [name=email]", email);
      await p.fill("#auth-form [name=password]", store.password);
      await p.click("#auth-form .primary");
      await p.waitForSelector("#verify-email input");
      await p.fill("#verify-email input", store.inbox.get(email));
      await p.click("#verify-email .primary");
      await p.waitForSelector("#logout");
      await p.click("#close");
      return p;
    }
    const phone = await open(390, store.first.email);
    const laptop = await open(1280, store.first.email);
    const owner = await open(1440, "flyfatetravel@gmail.com");
    for (let step = 0; step < cycles; step++) {
      const sale = await store.reserve(store.traveller, store.selection, step + 1);
      const url = store.base() + "/#booking/" + sale.ref;
      await Promise.all([phone, laptop, owner].map((page) => page.goto(url)));
      await phone.waitForSelector("#pay-booking");
      await laptop.waitForSelector("#pay-booking");
      await owner.waitForSelector("#agency-action");
      await phone.click("#pay-booking");
      await phone.getByRole("heading", { name: "Awaiting payment confirmation" }).waitFor();
      pending.captured = true;
      pending.status = "captured";
      await mock.webhook(store.base(), "order.paid", pending);
      await Promise.all(
        [phone, laptop, owner].map(async (page, i) => {
          try {
            await page.waitForSelector("#print-receipt");
          } catch (error) {
            log(
              "View",
              i,
              await page.evaluate(() => [
                document.hidden,
                document.querySelector("dialog").open,
                document.querySelector("#shop-page h1")?.textContent,
              ]),
              errors,
            );
            throw error;
          }
        }),
      );
      await owner.selectOption("#manage-reservation select", "fulfil");
      await owner.fill("#manage-reservation textarea", "Example travel reference " + step);
      await owner.click("#manage-reservation button");
      await laptop.getByText("Example travel reference " + step, { exact: true }).waitFor();
      await phone.click("#cancel-trip");
      await phone.fill("#cancel-booking textarea", "Trip changed on my phone");
      await phone.click("#cancel-booking .primary");
      await owner.getByRole("heading", { name: "Cancellation requested", exact: true }).waitFor();
      await owner.click("#issue-refund");
      await owner.fill("#refund-confirm input[name=current]", store.password);
      await owner.check("#refund-confirm input[name=confirm]");
      await owner.click("#refund-confirm button");
      await owner.locator(".payment-box").getByText("Refund in progress", { exact: true }).waitFor();
      const refund = mock.refunds.at(-1);
      refund.status = "processed";
      await mock.webhook(store.base(), "refund.processed", refund);
      await Promise.all(
        [laptop, phone, owner].map((page) =>
          page.locator(".payment-box").getByText("Refunded", { exact: true }).first().waitFor(),
        ),
      );
      assert.equal((await store.traveller("detail", { ref: sale.ref })).payment, "refunded");
      assert.equal((await store.owner("admin/dashboard")).totals.collected, 0);
      assert.deepEqual(errors, []);
      log("PASS cycle", step + 1, "3 Chrome contexts, delayed capture, fulfilment, cancellation, refund");
      if (step < cycles - 1)
        await wait(Math.max(0, start + ((duration - 90000) * (step + 1)) / (cycles - 1) - Date.now()));
    }
    log("PASS", cycles, "cycles in", Math.round((Date.now() - start) / 1000), "seconds");
  } finally {
    await browser.close();
    await store.dispose();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
