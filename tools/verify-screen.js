"use strict";
const { fixture } = require("../tests/fixture");
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
(async () => {
  const s = await fixture();
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(s.base() + "/?intro=0");
    await p.click("#sign-in");
    await p.fill("#auth-form [name=email]", s.first.email);
    await p.fill("#auth-form [name=password]", s.password);
    await p.click("#auth-form .primary");
    await p.waitForSelector("#verify-email input");
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [568, 320],
      [844, 390],
      [768, 1024],
      [1024, 768],
      [1366, 768],
      [1920, 1080],
    ]) {
      await p.setViewportSize({ width, height });
      await p.waitForTimeout(200);
      const bad = await p.evaluate(() =>
        [
          document.documentElement,
          document.querySelector("dialog"),
          document.querySelector("#verify-email"),
        ].some((el) => el.scrollWidth > el.clientWidth + 1),
      );
      assert.equal(bad, false, "Overflow " + width);
      if (process.env.FLYFATE_PREVIEW_DIR && [390, 1366].includes(width))
        await p.screenshot({
          path: path.join(process.env.FLYFATE_PREVIEW_DIR, "verification-" + width + ".png"),
        });
    }
    await p.setViewportSize({ width: 320, height: 568 });
    const code = s.inbox.get(s.first.email);
    await p.fill("#verify-email input", code === "000000" ? "111111" : "000000");
    await p.click("#verify-email .primary");
    await p.waitForSelector("#notice:not([hidden])");
    await p.fill("#verify-email input", code);
    await p.click("#verify-email .primary");
    await p.waitForSelector("#logout");
    await p.click("#end-others");
    await p.getByText("Other sessions signed out.").waitFor();
    assert.equal((await s.traveller("/me")).user, null);
    assert.deepEqual(errors, []);
    console.log("PASS email prompt across 9 viewports, incorrect code, retry, session revocation");
  } finally {
    await browser.close();
    await s.dispose();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
