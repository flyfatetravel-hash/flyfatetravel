"use strict";
function createPortal({
  getShop,
  nearView,
  $,
  $$,
  state,
  guest,
  storageKey,
  show,
  dialog,
  icon,
  esc,
  opts,
  money,
  notify,
  data,
  config,
  applyTheme,
  persist,
  gallery,
  trips,
  statusBoard,
  today,
}) {
  const online = location.protocol !== "file:";
  const mail = config.agencyEmail;
  const reference = () =>
    "FF-" +
    Array.from(crypto.getRandomValues(new Uint8Array(8)), (v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  const stamp = (n) => new Date(n).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  const values = (form) => Object.fromEntries(new FormData(form));
  const link = (action, text) =>
    `<button type="button" class="link" data-action="${action}">${text}</button>`;
  const statusPill = (s) => `<span class="phase">${esc(s)}</span>`;
  const emailLink = () => `<a class="link" href="mailto:${mail}">${mail}</a>`;
  const person = `<label>Full name<input required name="name" maxlength="70" autocomplete="name" placeholder="Your name"></label>`;
  const emailField = `<label>Email address<input required name="email" type="email" maxlength="254" autocomplete="email" placeholder="you@example.com"></label>`;
  let emailAvailable,
    busy = false,
    syncID = 0,
    region = "All trips",
    isReady = false;
  function localInfo() {
    show(
      "Start the Flyfate server",
      `<p>This is the offline preview. Run Start Flyfate.cmd in the project folder, then open the local site for accounts, syncing and enquiries.</p><a class="primary" href="http://127.0.0.1:3210/">Open local site</a>`,
    );
  }
  async function api(path, body) {
    const response = await fetch(
      "/api/" + path,
      body === undefined
        ? {
            cache: "no-store",
            headers: path.startsWith("shop/") ? { "X-Flyfate-Actor": String(state.user?.id ?? "guest") } : {},
          }
        : {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Flyfate": "1" },
            body: JSON.stringify({ ...body, actor: state.user?.id ?? null }),
          },
    );
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 401 && path !== "login") await sync();
      throw new Error(result.error || "Please try again.");
    }
    return result;
  }
  function setState(result) {
    const changed = result.user?.id !== state.user?.id;
    if (changed && isReady && dialog.open) dialog.close();
    if (result.user) {
      Object.assign(state, {
        user: result.user,
        saved: result.saved,
        plans: result.plans,
        requests: result.requests,
        dark: result.prefs.dark ?? false,
        colour: result.prefs.colour || "#00756e",
      });
    } else Object.assign(state, guest, { user: null, requests: [], colour: guest.colour });
    const label = state.user ? esc(state.user.name.split(" ")[0]) : "Sign in";
    $("#sign-in").innerHTML = icon("user-round") + `<span>${label}</span>`;
    $("#sign-in").ariaLabel = state.user ? "My account, " + state.user.name : "Sign in";
    $("#foot-account").textContent = state.user ? "My account" : "Sign in";
    persist();
    applyTheme();
    gallery();
    if (changed && isReady) getShop().identityChanged();
  }
  async function update(route, body = {}) {
    if (!online) {
      localInfo();
      return;
    }
    if (busy || !isReady) {
      notify("Please wait for syncing to finish.");
      return;
    }
    busy = true;
    syncID++;
    const el = document.activeElement;
    if (el?.tagName === "BUTTON") el.disabled = true;
    try {
      const res = await api(route, body);
      if ("user" in res) setState(res);
      return res;
    } catch (err) {
      notify(
        err instanceof TypeError ? "Could not reach Flyfate. Your changes have not been saved." : err.message,
      );
    } finally {
      busy = false;
      if (el?.tagName === "BUTTON") el.disabled = false;
    }
  }
  async function sync() {
    if (!online) return;
    const index = ++syncID;
    try {
      const result = await api("me");
      if (index !== syncID) return;
      emailAvailable = result.emailAvailable;
      const changed =
        JSON.stringify([state.user, state.plans, state.saved, state.requests, state.dark, state.colour]) !==
        JSON.stringify([
          result.user,
          result.plans || guest.plans,
          result.saved || guest.saved,
          result.requests || [],
          result.user ? (result.prefs.dark ?? false) : guest.dark,
          result.user ? result.prefs.colour || "#00756e" : guest.colour,
        ]);
      if (!isReady || changed) {
        setState(result);
        if (dialog.open && $("#your-requests")) requests(false);
        if (dialog.open && $("#trip-bar")) trips();
      }
      isReady = true;
      if (
        result.revision !== data.revision &&
        (!dialog.open || (!$("#edit-journey") && !$("[data-index]") && !$("#rates") && !$("[data-edit]")))
      ) {
        const latest = await api("catalog");
        if (index === syncID) refreshCatalog(latest);
      }
    } catch {
      if (!isReady) notify("Cannot reach Flyfate. Check that the server is running.");
    }
  }
  async function verifiedUpdate(route, body, form) {
    let challenge = await update(route, body);
    if (!challenge?.challenge) return challenge;
    if (!form.isConnected || !dialog.open) return;
    const address = route === "setup" ? mail : state.user?.email || body.email;
    return new Promise((resolve) => {
      const panel = document.createElement("form");
      panel.id = "verify-email";
      panel.innerHTML =
        '<h3>Check your email</h3><p>Enter the six-digit code sent to <strong id="verification-address"></strong>. It expires in 10 minutes.</p><label>Verification code<input name="otp" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" placeholder="000000" aria-describedby="otp-help"></label><small id="otp-help">Never share this code with anyone, including support staff.</small><button class="primary">Verify email</button><div class="row"><button type="button" id="otp-back" class="link">Go back</button><button id="otp-resend" type="button" class="link">Resend code</button></div>';
      const field = panel.elements.otp,
        resend = panel.querySelector("#otp-resend");
      panel.querySelector("#verification-address").textContent = address;
      form.hidden = true;
      dialog.scrollTop = 0;
      form.after(panel);
      field.focus();
      let timer,
        closed = false,
        waiting = false;
      function cooldown() {
        clearInterval(timer);
        const until = Date.now() + challenge.resendIn * 1000;
        function tick() {
          const n = Math.ceil((until - Date.now()) / 1000);
          resend.disabled = n > 0;
          resend.textContent = n > 0 ? "Resend in " + n + "s" : "Resend code";
          if (n <= 0) clearInterval(timer);
        }
        tick();
        timer = setInterval(tick, 1000);
      }
      cooldown();
      function cancel() {
        finish();
      }
      function finish(result) {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        dialog.removeEventListener("close", cancel);
        panel.remove();
        form.hidden = false;
        if (!result && form.isConnected) form.querySelector("input,textarea")?.focus();
        resolve(result);
      }
      dialog.addEventListener("close", cancel);
      panel.querySelector("#otp-back").onclick = () => {
        if (!waiting) cancel();
      };
      resend.onclick = async () => {
        if (waiting) return;
        waiting = true;
        const next = await update(route, body);
        waiting = false;
        if (next?.challenge && !closed) {
          challenge = next;
          cooldown();
          field.value = "";
          field.focus();
          notify("New code sent.");
        }
      };
      panel.onsubmit = async (e) => {
        e.preventDefault();
        if (waiting) return;
        waiting = true;
        const result = await update(route, {
          ...body,
          verification: { id: challenge.challenge, code: field.value },
        });
        waiting = false;
        if (result && !result.challenge) finish(result);
        else {
          field.select();
          field.focus();
        }
      };
    });
  }
  function auth(type = "login", key) {
    if (!online) return localInfo();
    if (emailAvailable === false) {
      show(
        "Email verification unavailable",
        "<p>For your protection, account access requires a code sent to your email. Email delivery isn’t set up yet.</p><p>You can still compare trips or contact " +
          emailLink() +
          '.</p><button class="primary" id="back-search">Continue browsing</button>',
      );
      $("#back-search").onclick = () => dialog.close();
      return;
    }
    const signup = type === "register" || type === "setup";
    const login = type === "login",
      change = type === "password",
      reset = type === "recover";
    const heading = {
      login: "Sign in",
      register: "Create account",
      setup: "Set up owner account",
      password: "Change password",
      recover: "Reset password",
    }[type];
    show(
      heading,
      `<div class="auth-intro"><img alt="" src="assets/mark.svg"><p>${login ? "Sign in to access your saved trips, favourite places and enquiries." : signup ? "Keep your travel plans together on every device." : reset ? "Use the private recovery code you saved when creating your account." : "Changing your password signs out other devices."}</p></div>
    <form id="auth-form">
      ${signup ? person : ""}
      ${change ? '<label>Current password<input name="current" type="password" autocomplete="current-password" required></label>' : type === "setup" ? `<strong>${mail}</strong>` : emailField}
      ${reset ? '<label>Recovery code<input name="code" required autocomplete="off" spellcheck="false"></label>' : ""}
      <label>${reset || change ? "New password" : "Password"}<input name="password" type="password" required maxlength="256" ${login ? "" : 'minlength="12"'} autocomplete="${login ? "current-password" : "new-password"}" placeholder="${login ? "Enter your password" : "At least 12 characters"}"></label>
      ${!login ? '<label>Confirm password<input name="again" type="password" required autocomplete="new-password"></label>' : ""}
      <div class="row"><label class="switch"><input type="checkbox" id="visible-password">Show password</label>${login ? link("recover", "Forgot password?") : ""}</div>
      <small>We’ll email you a one-time code to confirm this step.</small><button class="primary">${heading} ${icon("arrow-right")}</button>
    </form>
    ${login ? `<div class="auth-tail">New to Flyfate? ${link("register", "Create account")}</div>` : link("account", change ? "Back to account" : "Back to sign in")}
    ${signup ? link("privacy", "Privacy & terms") : ""}`,
    );
    const form = $("#auth-form"),
      passwords = $$("input[type=password]", form);
    $("#visible-password").onchange = (e) =>
      passwords.forEach((p) => (p.type = e.target.checked ? "text" : "password"));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fields = values(form);
      if (!login && fields.password !== fields.again) return notify("The passwords don’t match.");
      delete fields.again;
      const result = await verifiedUpdate(type, { ...fields, key }, form);
      if (!result) return;
      if (result.recovery) {
        show(
          "Save your recovery code",
          `<p>Keep this code in a private place, separate from your password. You’ll need it to reset your password. It is shown only once.</p>
       <code class="box" id="recovery">${esc(result.recovery)}</code><button class="secondary" id="copy-code">${icon("copy")}Copy code</button>
       <button class="primary" data-action="afterAuth">I’ve saved the code</button>`,
        );
        $("#copy-code").onclick = () => copyText(result.recovery);
      } else if (!getShop().resume()) account();
    };
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      notify("Copied");
    } catch {
      notify("Select the text and use Copy.");
    }
  }
  function tripBar() {
    return `<div id="trip-bar" class="row">${state.user ? link("requests", "My enquiries (" + state.requests.length + ")") : link("account", "Sign in to sync trips")}${state.user ? link("account", "My account") : ""}</div>`;
  }
  function account() {
    if (!state.user) return auth();
    const u = state.user;
    show(
      "My account",
      `<div class="profile"><span>${esc(u.name[0].toUpperCase())}</span><div><h3>${esc(u.name)}</h3><p>${esc(u.email)}</p></div></div>
    ${u.admin ? `<button class="primary" data-action="admin">${icon("briefcase-business")}Agency dashboard</button>` : ""}
    <div class="shop-actions"><button class="secondary" data-action="updates">${icon("bell")}Updates</button><button class="secondary" data-action="bookings">${icon("ticket")}My bookings & payments</button></div><div class="stat-row"><button data-action="trips"><strong>${state.plans.length}</strong>Trips</button><button data-action="trips"><strong>${state.saved.length}</strong>Favourites</button><button data-action="requests"><strong>${state.requests.length}</strong>Enquiries</button></div>
    ${guest.plans.length || guest.saved.length ? `<div class="result"><p>There are ${guest.plans.length} trips and ${guest.saved.length} favourites on this browser. Move them into this account?</p><button id="import" class="secondary">Import guest trips</button></div>` : ""}
    <form id="profile"><label>Display name<input name="name" maxlength="70" required autocomplete="name" value="${esc(u.name)}"></label><button class="secondary">Update profile</button></form>
    <div class="row">${link("password", "Change password")}${link("settings", "Appearance")}</div>
    <button id="logout" class="primary">Sign out</button><button id="end-others" class="secondary">Sign out on other devices</button>${!u.admin ? '<button id="delete-account" class="bad">Delete my account</button>' : ""}`,
    );
    $("#profile").onsubmit = async (e) => {
      e.preventDefault();
      if (await update("profile", values(e.target))) {
        account();
        notify("Updated");
      }
    };
    $("#end-others").onclick = async () => {
      const result = await update("signout-others");
      if (result) notify(result.count ? "Other sessions signed out." : "No other active sessions.");
    };
    $("#logout").onclick = async () => {
      if (await update("logout")) {
        dialog.close();
        notify("Signed out");
      }
    };
    if (!u.admin)
      $("#delete-account").onclick = () => {
        show(
          "Delete my account",
          '<p>This permanently removes your profile, saved plans, favourites and signed-in enquiries, including any replies. All devices will be signed out. Guest items are separate.</p><form id="delete-form"><label>Confirm password<input required type="password" name="password" autocomplete="current-password"></label><button class="primary">Permanently delete account</button></form>' +
            link("account", "Keep my account"),
        );
        $("#delete-form").onsubmit = async (e) => {
          e.preventDefault();
          if (await verifiedUpdate("delete-account", values(e.target), e.target)) {
            dialog.close();
            notify("Your account has been removed.");
          }
        };
      };
    if ($("#import"))
      $("#import").onclick = async () => {
        if (await update("import", { plans: guest.plans, saved: guest.saved })) {
          guest.plans = [];
          guest.saved = [];
          try {
            localStorage.setItem(storageKey, JSON.stringify(guest));
          } catch {}
          account();
          notify("Your trips have been imported");
        }
      };
  }
  function custom() {
    show(
      "Plan a holiday",
      `<p>Give Flyfate a starting point. You can review your enquiry before sending it.</p>
    <form id="custom-trip">
      <label>Where would you like to go?<input name="destination" required maxlength="100" placeholder="Destination or region"></label>
      <label>Travelling from<input name="origin" required maxlength="100" placeholder="Your departure city"></label>
      <div class="row grow"><label>Start date<input type="date" name="date" required min="${today()}"></label><label>Days<input type="number" min="1" max="90" name="days" value="5" required></label><label>Travellers<input name="party" type="number" min="1" max="99" required value="2"></label></div>
      <label>Budget for the group (optional)<input name="budget" maxlength="80" placeholder="Approximate amount in ₹"></label>
      <label>Interests (optional)<textarea name="notes" maxlength="1000" placeholder="Beaches, local food, museums…"></textarea></label>
      <button class="primary">Review enquiry ${icon("arrow-right")}</button>
    </form>`,
    );
    $("#custom-trip").onsubmit = (e) => {
      e.preventDefault();
      const f = values(e.target);
      support(
        `Custom holiday from ${f.origin} to ${f.destination}\nStarting ${f.date} · ${f.days} days · Travellers ${f.party}\nGroup budget — ${f.budget || "Flexible"}\n${f.notes}`,
      );
    };
  }
  function support(details = "") {
    const canSend = online && (emailAvailable !== false || state.user);
    const text = details
      ? "Hello Flyfate,\n\n" + details + "\n\nPlease let me know the available options and pricing."
      : "";
    show(
      "Trip support",
      `<p>${canSend ? "Send a request to the agency inbox or email" : "For help with your trip, email"} ${emailLink()}. Leave out payment details and identity documents.</p>
    ${canSend && !state.user ? `<button id="track-signin" class="secondary">${icon("user-round")}Sign in for replies & private quotes</button>` : ""}<form id="message">${state.user ? `<p>Signed in as ${esc(state.user.email)}</p>` : canSend ? person + emailField : ""}
    <label>Your enquiry<textarea name="message" rows="5" required minlength="5" maxlength="12000" placeholder="Where are you going and how can we help?">${esc(text)}</textarea></label>
    ${canSend ? `<p>${state.user ? "You can track this request under My enquiries." : "We’ll email you a code before sending your request to Flyfate."}</p><button class="primary">${icon("send")}Send enquiry</button>` : ""}
    <div class="row"><button type="button" class="secondary" id="email">${icon("mail")}Open email draft</button><button type="button" class="link" id="copy">Copy enquiry</button></div>
    </form>${link("privacy", "Privacy & terms")}<button class="link" id="answers">Frequently asked questions</button>`,
    );
    const message = $("#message textarea");
    if ($("#track-signin"))
      $("#track-signin").onclick = () => {
        const draft = message.value;
        getShop().login(() => {
          support();
          $("#message textarea").value = draft;
          $("#message textarea").focus();
        });
      };
    $("#message").onsubmit = async (e) => {
      e.preventDefault();
      if (!canSend) return;
      const result = await verifiedUpdate("enquiries", values(e.target), e.target);
      if (!result) return;
      show(
        "Enquiry received",
        `<div class="empty">${icon("circle-check")}<h3>${esc(result.ref)}</h3><p>Your request is in Flyfate’s agency inbox. This is not a booking.</p></div>
      ${state.user ? '<button class="primary" data-action="requests">Track my enquiry</button>' : `<p>Keep this reference for follow-up at ${emailLink()}. The agency will reply separately.</p>`}`,
      );
    };
    $("#copy").onclick = () => copyText(message.value);
    $("#email").onclick = () => {
      if (message.reportValidity())
        location.href =
          "mailto:" + mail + "?subject=Flyfate%20enquiry&body=" + encodeURIComponent(message.value);
    };
    $("#answers").onclick = () => {
      dialog.close();
      location.hash = "help";
    };
  }
  async function requests(reload = true) {
    if (reload) {
      await sync();
      await getShop().refresh();
    }
    if (!state.user) return account();
    show(
      "My enquiries",
      `<div id="your-requests" class="stack">${
        state.requests
          .map(
            (r, i) => `<div class="result">
      <div class="row"><h3>${esc(r.id)}</h3>${statusPill(r.status)}</div><small>${stamp(r.created)}</small>
      <p class="multiline">${esc(r.message)}</p>
      ${r.response ? `<div class="box"><strong>Flyfate · ${stamp(r.updated)}</strong><br>${esc(r.response)}</div>` : ""}
      ${getShop().privateLink(r.id)}<button class="link" data-follow="${i}">Follow up</button></div>`,
          )
          .join("") || '<div class="empty">No enquiries yet.</div>'
      }</div>
      <button class="primary" data-action="support">New enquiry</button>${link("account", "Back to account")}`,
    );
    $$("[data-follow]").forEach(
      (b) => (b.onclick = () => support("Following up on " + state.requests[b.dataset.follow].id)),
    );
  }
  function privacy() {
    show(
      "Privacy & terms",
      `<h3>Trip planning</h3><p>Illustrative listings, practice transactions, saved plans and enquiries do not issue tickets. Live offers are managed by Flyfate. Review the listing conditions before paying. Your agency receipt and supplier confirmation are separate documents.</p><h3>Booking information</h3><p>We store traveller names, phone number, contact email, seats, notes, accepted quote, booking activity and payment references. Only submit details for people who have authorised you. Razorpay handles payment details for online checkout in test or live mode. Never tell anyone a bank PIN or payment code. Enter Flyfate email codes only in the verification form you opened.</p>
     <h3>Your information</h3><p>Guest trips and favourites stay in this browser. When signed in, your profile, preferences and saved items are stored on the Flyfate server. A cookie keeps you signed in. Enquiries include your name, email and message and are available to the agency.</p>
     <p>Do not send passwords, payment details, bank information or identity documents. We use an email provider to send a one-time code for account access and guest enquiries. This confirms access to your inbox. Phone numbers are checked for format only.</p>
     <h3>Access and deletion</h3><p>Remove saved plans in My trips or delete your traveller account in My account. Active reservations and live payment records require agency assistance for account removal. Contact ${emailLink()} about your data or to request account removal.</p>`,
    );
  }
  async function preferences(dark, colour = "#00756e") {
    if (state.user) return update("preferences", { dark, colour });
    Object.assign(state, { dark, colour });
    applyTheme();
    persist();
    return true;
  }
  function settings() {
    const themes = { Teal: "#00756e", "Ocean blue": "#1060ed", Violet: "#6843c7", Navy: "#183d73" };
    show(
      "Appearance",
      `<form id="settings">
    <label>Colour theme<select id="colour">${opts(
      Object.keys(themes),
      Object.keys(themes).find((k) => themes[k] === state.colour),
    )}</select></label>
    <label class="switch"><input type="checkbox" role="switch" id="dark" ${state.dark ? "checked" : ""}>Dark mode</label>
    <button class="primary">Save settings</button>
   </form>${state.user?.admin ? link("admin", "Agency dashboard") : ""}`,
    );
    $("#settings").onsubmit = async (e) => {
      e.preventDefault();
      if (await preferences($("#dark").checked, themes[$("#colour").value])) dialog.close();
    };
  }

  function price(j) {
    return j.price ? "From " + money(j.price) + " per person" : "Price on request";
  }
  function duration(j) {
    return j.days.length === 1
      ? "Day trip"
      : j.days.length + " days · " + (j.days.length - 1) + (j.days.length === 2 ? " night" : " nights");
  }
  function renderHolidays() {
    const regions = ["All trips", "India", "International"];
    $("#region-filters").innerHTML = regions
      .map((r) => `<button aria-pressed="${region === r}">${r}</button>`)
      .join("");
    $$("#region-filters button").forEach(
      (b) =>
        (b.onclick = () => {
          region = b.textContent;
          renderHolidays();
        }),
    );
    const list = data.journeys.filter((j) => region === "All trips" || j.region === region);
    $("#itineraries").innerHTML =
      list
        .map(
          (j) => `<a href="#holiday/${j.id}" class="holiday-card">
    <div><img data-photo="assets/${j.image}.webp" decoding="async" alt=""><span>${icon("clock-3")}${duration(j)}</span></div>
    <section><p>${icon("map-pin")}${esc(j.place)}</p><h3>${esc(j.title)}</h3>
    <p>${esc(j.intro)}</p><div class="row"><strong>${price(j)}</strong><span>View trip ${icon("arrow-right")}</span></div></section>
   </a>`,
        )
        .join("") || "<p>No trips match this filter. Try another region.</p>";
    nearView($("#itineraries"));
  }
  function routing(scroll = true) {
    const wasShop = !$("#shop-page").hidden;
    if (getShop().route(scroll)) return;
    const id = location.hash.startsWith("#holiday/") ? location.hash.slice(9) : "";
    const page = $("#detail-page");
    const j = data.journeys.find((j) => j.id === id);
    const wasDetail = !page.hidden;
    page.hidden = !j;
    $("#landing").hidden = !!j;
    document.body.classList.toggle("view-trip", !!j);
    $$("#nav a").forEach((a) =>
      a.classList.toggle("current", a.hash === (j ? "#journeys" : location.hash || "#home")),
    );
    if (scroll) $("#toast").hidden = true;
    document.title = j ? j.title + " | Flyfate" : "Flyfate — Plan your next trip";
    if (!j) {
      if (wasDetail || wasShop) {
        const dest = document.getElementById(location.hash.slice(1)) || $("#journeys");
        dest.scrollIntoView({ behavior: "instant" });
      }
      return;
    }
    page.innerHTML = `<a class="link" href="#journeys">${icon("arrow-left")}All holidays</a>
    <section class="trip-cover">
      <img alt="" src="assets/${j.image}.webp">
      <div><span>${icon("map-pin")}${esc(j.place)} · ${duration(j)}</span><h1>${esc(j.title)}</h1></div>
    </section>
    <div class="trip-columns">
     <section><h2>Your day-by-day plan</h2><p>${esc(j.intro)}</p>
       <ol>${j.days.map((d, i) => `<li><span>${i + 1}</span><div><h3>Day ${i + 1}</h3><p>${esc(d)}</p></div></li>`).join("")}</ol>
       <h3>Make it your own</h3><p>Ask about a different pace, room type or departure city. Transport, accommodation and experiences will be priced for your dates.</p>
     </section>
     <aside><h2>${price(j)}</h2>
       <form id="holiday-form"><label>Preferred departure<input type="date" min="${today()}" required name="date"></label>
       <label>Travellers<input name="party" type="number" min="1" max="99" required value="2"></label>
       ${getShop().practice() ? '<button type="button" class="primary" id="book-journey">Try a practice booking</button>' : ""}<button class="secondary">Request a quote ${icon("arrow-right")}</button>
       <button type="button" class="secondary" id="save-journey">${icon("bookmark")}Save itinerary</button>
       <p>Suggested itinerary. Confirm availability and inclusions with the agency.</p></form>
     </aside></div>`;
    const form = $("#holiday-form");
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = values(form);
      support(`${j.title} · ${j.place}\n${duration(j)} · Departure ${f.date} · Travellers ${f.party}`);
    };
    if ($("#book-journey"))
      $("#book-journey").onclick = () => {
        if (!form.reportValidity()) return;
        const f = values(form);
        getShop().review({
          source: "sample",
          kind: "journeys",
          id: j.id,
          date: f.date,
          people: Number(f.party),
        });
      };
    $("#save-journey").onclick = async () => {
      const f = values(form);
      if (!form.elements.party.reportValidity() || (f.date && !form.elements.date.reportValidity())) return;
      const plan = {
        ref: reference(),
        mode: "journeys",
        route: j.title,
        summary: `${j.place} · ${duration(j)} · ${f.date || "Flexible dates"} · Travellers ${f.party}`,
        detail: j.days.map((d, i) => "Day " + (i + 1) + " — " + d).join("\n"),
        price: price(j),
      };
      if (state.user) {
        if (!(await update("plan", { plan }))) return;
      } else {
        state.plans.unshift(plan);
        persist();
      }
      trips();
    };
    if (scroll) window.scrollTo({ top: 0, behavior: "instant" });
  }
  function refreshCatalog(latest) {
    const previous = $("#holiday-form") ? values($("#holiday-form")) : null;
    Object.assign(data, latest);
    renderHolidays();
    routing(false);
    if (previous && $("#holiday-form"))
      for (const [name, value] of Object.entries(previous)) $("#holiday-form").elements[name].value = value;
    if (dialog.open && $("#lookup") && !$("[data-index]")) $("#lookup").oninput();
  }
  async function saveCatalog(fields) {
    const result = await update("admin/catalog", { ...fields, revision: data.revision });
    if (result) refreshCatalog(result);
    return !!result;
  }
  const adminBack = () => link("admin", "Back to dashboard");
  async function admin(background = false) {
    if (!state.user?.admin) return account();
    try {
      const { items, customers } = await api("admin/inbox");
      if (
        background === true &&
        (!dialog.open ||
          !$("#inbox") ||
          $("#filter-mail").value ||
          $("#inbox").dataset.version === String(items[0]?.updated) + ":" + items.length + ":" + customers)
      )
        return;
      show(
        "Agency dashboard",
        `<button class="primary" data-action="desk">${icon("clipboard-list")}Bookings, payments & listings</button><div class="stat-row">
       <div><strong>${items.filter((r) => r.status === "New").length}</strong>New</div>
       <div><strong>${items.length}</strong>Enquiries</div><div><strong>${customers}</strong>Travellers</div></div>
       <div class="pills"><button id="holidays-admin">${icon("globe")}Holidays</button><button id="schedules-admin">${icon("plane")}Schedules</button>
       <button id="rates-admin">${icon("hotel")}Hotels & cabs</button></div>
       <div class="row"><h3>Enquiry inbox</h3><button id="reload" class="link">${icon("refresh-cw")}Refresh</button></div>
       <input id="filter-mail" placeholder="Find a name, reference, email or status" aria-label="Search enquiries" type="search">
       <div class="stack" id="inbox"></div>${link("account", "My account")}`,
      );
      const render = () => {
        const value = $("#filter-mail").value.toLowerCase();
        $("#inbox").innerHTML =
          items
            .map((r, i) =>
              [r.name, r.id, r.message, r.email, r.status].join(" ").toLowerCase().includes(value)
                ? `<button class="inbox-row" data-request="${i}">
          <span class="row"><strong>${esc(r.name)}</strong>${statusPill(r.status)}</span>
          <small>${esc(r.id)} · ${stamp(r.created)}</small><span>${esc(r.message.slice(0, 100))}</span></button>`
                : "",
            )
            .join("") || '<p class="empty">No matching enquiries.</p>';
        $$("[data-request]").forEach((b) => (b.onclick = () => reply(items[b.dataset.request])));
      };
      $("#inbox").dataset.version = String(items[0]?.updated) + ":" + items.length + ":" + customers;
      $("#filter-mail").oninput = render;
      render();
      $("#reload").onclick = admin;
      $("#schedules-admin").onclick = () => statusBoard(true);
      $("#holidays-admin").onclick = manage;
      $("#rates-admin").onclick = rates;
    } catch (err) {
      notify(err.message);
    }
  }
  function reply(r) {
    show(
      "Enquiry " + r.id,
      `<h3>${esc(r.name)}</h3><p>${esc(r.email)} · ${r.uid ? "Account" : "Guest"} · ${stamp(r.created)}</p>
    <div class="box">${esc(r.message)}</div>
    ${r.uid ? getShop().quoteButton(r.id) : ""}<form id="reply">
    <label>Request status<select name="status">${opts(["New", "In review", "Quoted", "Closed"], r.status)}</select></label>
    <label>${r.uid ? "Reply visible in My enquiries" : "Guest reply draft"}<textarea name="response" maxlength="2500">${esc(r.response)}</textarea></label>
    <p>${r.uid ? "Saving publishes this reply to the customer’s account." : "Guest enquiries need an email reply."} Email opens a draft for you to send separately.</p>
    <button class="primary">${r.uid ? "Save & publish update" : "Save status & draft"}</button>
    <button type="button" id="write" class="secondary">${icon("mail")}Open email draft</button>
    </form>${adminBack()}`,
    );
    const form = $("#reply");
    $("#write").onclick = () =>
      (location.href =
        "mailto:" +
        encodeURIComponent(r.email).replace("%40", "@") +
        "?subject=" +
        encodeURIComponent("Flyfate " + r.id) +
        "&body=" +
        encodeURIComponent(values(form).response));
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (await update("admin/reply", { id: r.id, updated: r.updated, ...values(form) })) {
        await admin();
        notify("Enquiry updated");
      }
    };
  }
  function manage() {
    show(
      "Holiday catalogue",
      `<button class="primary" id="add">${icon("plus")}New itinerary</button>
    ${data.journeys.map((j, i) => `<button class="choice" data-edit="${i}"><span>${esc(j.title)}<br><small>${duration(j)} · ${price(j)}</small></span>${icon("chevron-right")}</button>`).join("")}${adminBack()}`,
    );
    $("#add").onclick = () => editHoliday();
    $$("[data-edit]").forEach((b) => (b.onclick = () => editHoliday(data.journeys[b.dataset.edit])));
  }
  function editHoliday(j = {}) {
    show(
      j.id ? "Edit holiday" : "New itinerary",
      `<form id="edit-journey">
     <label>Trip title<input required name="title" maxlength="70" value="${esc(j.title)}"></label>
     <label>Destination<input required name="place" maxlength="65" value="${esc(j.place)}"></label>
     <label>Category<select name="region">${opts(["India", "International"], j.region)}</select></label>
     <label>Cover photo<select name="image">${opts(["dubai", "goa", "paris", "manali", "london", "mumbai", "singapore", "delhi", "phi-phi"], j.image)}</select></label>
     <label>Short description<textarea required name="intro" maxlength="260">${esc(j.intro)}</textarea></label>
     <label>Daily itinerary, one day per line (up to 14)<textarea name="days" rows="7" required>${esc(j.days?.join("\n"))}</textarea></label>
     <label>Starting price per person in ₹ (0 for price on request)<input type="number" required name="price" min="0" max="10000000" value="${j.price || 0}"></label>
     <button class="primary">Publish itinerary</button>
    </form>${j.id ? '<button class="bad" id="unlist">Remove itinerary</button>' : ""}${adminBack()}`,
    );
    const revision = data.revision;
    $("#edit-journey").onsubmit = async (e) => {
      e.preventDefault();
      const f = values(e.target);
      if (revision !== data.revision) return notify("Catalogue has changed. Reopen the holiday.");
      if (
        await saveCatalog({
          ...f,
          days: f.days.split("\n").filter((d) => d.trim()),
          price: Number(f.price),
          kind: "journeys",
          id: j.id,
        })
      ) {
        manage();
        notify("Published");
      }
    };
    if ($("#unlist"))
      $("#unlist").onclick = () => {
        show(
          "Remove itinerary?",
          `<p>Remove ${esc(j.title)} from the public catalogue? Saved copies will remain.</p><button class="primary" id="confirm">Remove</button>${adminBack()}`,
        );
        $("#confirm").onclick = async () => {
          if (await saveCatalog({ kind: "journeys", id: j.id, remove: true })) manage();
        };
      };
  }
  function rates() {
    const items = [...data.hotels, ...data.cabs];
    const amount = (label, name, n) =>
      `<label>${esc(label)}<input type="number" min="0" required name="${name}" value="${n}"></label>`;
    show(
      "Hotel & cab rates",
      `<p>Update the sample prices and availability shown to all visitors.</p><div id="rates">
     ${items
       .map(
         (r, i) => `<details><summary>${esc(r.rooms ? r.name : r.category)} ${icon("plus")}</summary>
       <form data-rate="${i}">${r.rooms ? amount("Rooms available", "roomsLeft", r.roomsLeft) + r.rooms.map((room, n) => amount(room.name + " (₹)", "room" + n, room.price)).join("") : amount("Base fare (₹)", "baseFare", r.baseFare) + amount("Per km (₹)", "ratePerKm", r.ratePerKm)}
       <button class="secondary">Save rates</button></form></details>`,
       )
       .join("")}</div>${adminBack()}`,
    );
    $$("[data-rate]").forEach(
      (form) =>
        (form.onsubmit = async (e) => {
          e.preventDefault();
          const r = items[form.dataset.rate],
            f = values(form);
          const fields = r.rooms
            ? {
                kind: "hotels",
                roomsLeft: Number(f.roomsLeft),
                prices: r.rooms.map((_, n) => Number(f["room" + n])),
              }
            : { kind: "cabs", baseFare: Number(f.baseFare), ratePerKm: Number(f.ratePerKm) };
          if (await saveCatalog({ ...fields, id: r.id })) notify("Rates saved");
        }),
    );
  }
  async function start() {
    const a = $("#contact-email");
    a.textContent = mail;
    a.href = "mailto:" + mail;
    renderHolidays();
    window.addEventListener("hashchange", () => routing());
    if (!online) return routing();
    const key = location.hash.startsWith("#owner=") ? location.hash.slice(7) : null;
    if (key) history.replaceState(null, "", "/");
    await sync();
    await getShop().refresh();
    routing();
    if (key) auth("setup", key);
    let polling = false;
    const poll = async () => {
      if (!document.hidden && !busy && !polling) {
        polling = true;
        try {
          await sync();
          await getShop().poll();
          if (
            state.user?.admin &&
            dialog.open &&
            $("#inbox") &&
            !$("#filter-mail").value &&
            document.activeElement !== $("#filter-mail")
          )
            await admin(true);
        } finally {
          polling = false;
        }
      }
    };
    setInterval(poll, 12000);
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", poll);
  }
  return {
    actions: {
      account,
      register: () => auth("register"),
      recover: () => auth("recover"),
      password: () => auth("password"),
      privacy,
      custom,
      requests,
      admin,
    },
    start,
    api,
    update,
    preferences,
    tripBar,
    support,
    settings,
    reference,
    saveCatalog,
  };
}
