"use strict";
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { fixture } = require("../tests/fixture");
const { pathToFileURL } = require("node:url");
const path = require("node:path");

async function main() {
  const shop = await fixture();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const errors = [];
  const output = process.env.FLYFATE_PREVIEW_DIR;
  async function open(width, height, options = {}) {
    const page = await browser.newPage({ viewport: { width, height }, ...options });
    page.setDefaultTimeout(5500);
    page.on("pageerror", (e) => errors.push(e.message));
    return page;
  }
  try {
    for (const [width, height] of [
      [1366, 768],
      [390, 844],
      [844, 390],
      [768, 1024],
      [320, 568],
      [1920, 1080],
    ]) {
      const p = await open(width, height, { hasTouch: width <= 844 });
      await p.goto(shop.base());
      const stage = p.locator("#takeoff");
      await stage.waitFor();
      assert.equal(await stage.textContent().then((t) => t.trim()), "");
      assert.equal(await p.locator("#frame-rate").count(), 0);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (output && [1366, 390].includes(width)) {
        await p.evaluate(() => {
          document.getAnimations().forEach((a) => {
            a.pause();
            a.currentTime = 540;
          });
        });
        await p.screenshot({ path: path.join(output, "intro-" + width + ".png") });
      }
      if (width === 1366) await p.keyboard.press("Escape");
      else if (width <= 844) await p.touchscreen.tap(60, 100);
      else await stage.click();
      await stage.waitFor({ state: "detached" });
      await p.reload();
      assert.equal(await stage.count(), 0);
      await p.waitForSelector("#submit");
      await p.close();
    }
    const reduced = await open(375, 765, { reducedMotion: "reduce" });
    await reduced.goto(shop.base());
    assert.equal(await reduced.locator("#takeoff").count(), 0);
    await reduced.close();
    const link = await open(1280, 810);
    await link.goto(shop.base() + "/#bookings");
    assert.equal(await link.locator("#takeoff").count(), 0);
    await link.close();
    for (const file of ["index.html", "START HERE.html"]) {
      const p = await open(390, 844);
      await p.goto(pathToFileURL(path.resolve(file)).href);
      await p.waitForSelector("#takeoff");
      await p.keyboard.press("Escape");
      await p.waitForSelector(file === "index.html" ? "#submit" : "header a");
      await p.close();
    }
    const p = await open(1280, 800);
    await p.addInitScript(() => {
      window.samples = [];
      function frame(t) {
        if (document.querySelector("#takeoff")) window.samples.push(t);
        if (t < 3300) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
    await p.goto(shop.base() + "/?fps=1");
    await p.waitForSelector("#takeoff");
    await p.waitForSelector("#takeoff", { state: "detached" });
    const stats = await p.evaluate(() => {
      const files = performance.getEntriesByType("resource").filter((r) => /\.(css|js)$/.test(r.name));
      const lengths = files.reduce((s, r) => [s[0] + r.encodedBodySize, s[1] + r.decodedBodySize], [0, 0]);
      const times = window.samples;
      return {
        frames: times.length,
        fps: Math.round(((times.length - 1) * 1000) / (times.at(-1) - times[0])),
        lengths,
        images: performance.getEntriesByType("resource").filter((r) => r.name.endsWith("webp")).length,
      };
    });
    assert.ok(stats.frames > 0);
    assert.ok(stats.lengths[0] < stats.lengths[1]);
    assert.match(await p.locator("#frame-rate").textContent(), /fps$/);
    await p.locator("#journeys").scrollIntoViewIfNeeded();
    await p.waitForFunction(() =>
      Array.from(document.querySelectorAll(".holiday-card img")).some((i) => i.naturalWidth > 0),
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS viewport, skip, repeat, direct file, reduced motion, deep link, lazy photos and automatic reveal",
      stats,
    );
  } finally {
    await browser.close();
    await shop.dispose();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
