"use strict";
// The opening is optional. Bookmarks, checkout returns and the owner link always open directly.
(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const options = new URLSearchParams(location.search);
  // Optional local diagnostics. No frame loop runs on a normal visit.
  if (options.get("fps") === "1") {
    const meter = document.createElement("output");
    meter.id = "frame-rate";
    meter.setAttribute("aria-hidden", "true");
    document.body.append(meter);
    let start = 0,
      count = 0;
    function measure(t) {
      if (!start) start = t;
      else count++;
      if (t - start >= 600) {
        meter.textContent = Math.round((count * 1000) / (t - start)) + " fps";
        start = t;
        count = 0;
      }
      requestAnimationFrame(measure);
    }
    document.addEventListener("visibilitychange", () => {
      start = 0;
      count = 0;
    });
    requestAnimationFrame(measure);
  }
  const replay = options.get("intro") === "1";
  if (
    (location.hash && location.hash !== "#home") ||
    options.has("razorpay_payment_id") ||
    reduced.matches ||
    navigator.connection?.saveData ||
    !Element.prototype.animate ||
    document.visibilityState === "hidden" ||
    options.get("intro") === "0"
  )
    return;
  const key = "flyfate:takeoff:1:" + location.pathname;
  try {
    if (!replay && sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {
    /* Storage may be restricted in local previews. */
  }

  const stage = document.createElement("button");
  stage.id = "takeoff";
  stage.type = "button";
  stage.setAttribute("aria-label", "Skip opening animation");
  stage.innerHTML =
    '<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 50"><circle cx="13" cy="10.6" r="7.9" fill="#f3aa38"/><path fill="#fff" d="M1 25C17 25 29 7 56 2L49 12C46 16 42 18 36 19C25 21 16 28 1 25Z"/><path fill="#72e0cd" d="M7 29C20 29 30 22 42 21L36 29C33 33 27 34 22 34L11 47Z"/></svg>';
  document.body.prepend(stage);
  const duration = 1160;
  const end = () => {
    stage.remove();
    window.clearTimeout(timeout);
    for (const [el, type] of listeners) el.removeEventListener(type, end);
  };
  const listeners = [
    [window, "keydown"],
    [window, "wheel"],
    [window, "touchmove"],
    [window, "pagehide"],
    [window, "hashchange"],
    [window, "orientationchange"],
    [stage, "click"],
    [document, "visibilitychange"],
  ];
  if (reduced.addEventListener) listeners.push([reduced, "change"]);
  const timeout = setTimeout(end, duration + 100);
  for (const [el, type] of listeners) el.addEventListener(type, end, { passive: true });
  stage.addEventListener("animationend", (e) => {
    if (e.animationName === "ff-reveal") end();
  });
})();
