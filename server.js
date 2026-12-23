"use strict";
const http = require("node:http");
const { isIP } = require("node:net");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const scrypt = require("node:util").promisify(crypto.scrypt);
const config = require("./config");
const seed = require("./data");
const { createBookings } = require("./lib/booking");
const { createGateway, paymentConfig } = require("./lib/gateway");
const token = () => crypto.randomBytes(32).toString("base64url");
const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
const lifetime = 14 * 24 * 3600;
const states = ["New", "In review", "Quoted", "Closed"];
const services = ["flights", "trains", "buses", "hotels", "cabs"];
const images = ["dubai", "goa", "paris", "manali", "london", "mumbai", "singapore", "delhi", "phi-phi"];
const ownerEmail = config.agencyEmail.toLowerCase();
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
};
const { InputError, check, str, emailOf, number, choice } = require("./lib/validate");
function validPassword(value) {
  check(
    typeof value === "string" && value.trim().length >= 12 && value.length <= 256,
    "Use a password of 12 to 256 characters.",
  );
  return value;
}
async function hashPassword(password, salt = token()) {
  const key = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
  return salt + "." + key.toString("hex");
}

async function readRaw(req) {
  check(req.headers["content-type"]?.split(";")[0] === "application/json", "Expected JSON.", 415);
  let size = 0;
  const chunks = [];
  for await (const part of req) {
    size += part.length;
    check(size <= 65536, "Request is too large.", 413);
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
async function readBody(req) {
  const bytes = await readRaw(req);
  try {
    const result = JSON.parse(bytes.toString());
    if (result && typeof result === "object" && !Array.isArray(result)) return result;
  } catch {}
  throw new InputError("Invalid request.");
}

function validateOrigin(input) {
  if (!input) return "";
  const address = new URL(input);
  if (
    address.protocol !== "https:" ||
    address.username ||
    address.password ||
    address.pathname !== "/" ||
    address.search ||
    address.hash ||
    address.origin !== input.replace(/\/$/, "")
  ) {
    throw new Error("Set PUBLIC_URL to an HTTPS origin with no path, query or credentials.");
  }
  return address.origin;
}
function createServer({
  folder = process.env.FLYFATE_DIR ||
    (process.env.VERCEL ? path.join("/tmp", ".flyfate") : path.join(__dirname, ".flyfate")),
  publicURL = process.env.PUBLIC_URL,
  paymentOptions = paymentConfig(publicURL),
  gatewayFetch,
  sendCode = require("./lib/verification").mailbox(ownerEmail),
  clock = Date.now,
  paymentCheckMs = 30000,
  trustedProxy = process.env.FLYFATE_TRUST_PROXY_IP,
} = {}) {
  publicURL = validateOrigin(publicURL);
  if (trustedProxy && !isIP(trustedProxy)) throw Error("Provide one trusted proxy IP address.");
  const provider = createGateway(paymentOptions, publicURL, gatewayFetch);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const databasePath = path.join(folder, "flyfate.sqlite");
  const db = new DatabaseSync(databasePath);
  if (process.platform !== "win32") fs.chmodSync(databasePath, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS accounts(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
      recovery TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0, prefs TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS sessions(
      hash TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS plans(
      uid INTEGER REFERENCES accounts(id) ON DELETE CASCADE, ref TEXT, payload TEXT NOT NULL,
      PRIMARY KEY(uid,ref)
    );
    CREATE TABLE IF NOT EXISTS favourites(
      uid INTEGER REFERENCES accounts(id) ON DELETE CASCADE, place INTEGER, PRIMARY KEY(uid,place)
    );
    CREATE TABLE IF NOT EXISTS enquiries(
      id TEXT PRIMARY KEY, uid INTEGER REFERENCES accounts(id) ON DELETE SET NULL, name TEXT, email TEXT,
      message TEXT, status TEXT DEFAULT 'New', response TEXT DEFAULT '', created INTEGER, updated INTEGER
    );
    CREATE INDEX IF NOT EXISTS enquiry_account ON enquiries(uid,updated);
    CREATE TABLE IF NOT EXISTS catalogue(id INTEGER PRIMARY KEY, revision INTEGER, payload TEXT);
  `);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  if (!all("PRAGMA table_info(sessions)").some((c) => c.name === "verified")) {
    db.exec(
      "BEGIN IMMEDIATE; ALTER TABLE sessions ADD COLUMN verified INTEGER NOT NULL DEFAULT 0; DELETE FROM sessions; COMMIT;",
    );
  }
  run("INSERT OR IGNORE INTO catalogue VALUES(1,1,?)", JSON.stringify(seed));
  function catalog() {
    const { revision, payload } = get("SELECT * FROM catalogue WHERE id=1");
    return { ...JSON.parse(payload), revision };
  }
  const setupFile = path.join(folder, "owner-setup.html");
  let setupKey = get("SELECT id FROM accounts WHERE admin=1") ? null : token();
  const buckets = new Map();
  function limit(key, max) {
    let bucket = buckets.get(key);
    if (!bucket || bucket.until < Date.now()) {
      bucket = { count: 0, until: Date.now() + 10 * 60 * 1000 };
      buckets.set(key, bucket);
    }
    check(++bucket.count <= max, "Please wait a few minutes and try again.", 429);
  }
  const verification = require("./lib/verification").verifier(sendCode, clock, limit);
  let hashing = 0;
  async function boundedHash(password, salt) {
    check(hashing < 4, "The sign-in service is busy. Please try again shortly.", 503);
    hashing++;
    try {
      return await hashPassword(password, salt);
    } finally {
      hashing--;
    }
  }
  async function matches(password, stored) {
    const candidate = await boundedHash(password, stored?.split(".")[0]);
    return !!stored && crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(stored));
  }
  const reservations = createBookings({
    db,
    get,
    run,
    all,
    catalog,
    provider,
    now: clock,
    reauth: async (user, password) => {
      limit("refund:" + user.id, 12);
      check(
        user.admin &&
          typeof password === "string" &&
          password.length <= 256 &&
          (await matches(password, user.password)) &&
          get("SELECT id FROM accounts WHERE id=? AND password=? AND admin=1", user.id, user.password),
        "Confirm the owner password before continuing.",
        403,
      );
    },
  });
  function cleanup() {
    verification.expire();
    reservations.expire();
    run("DELETE FROM sessions WHERE expires<=?", Date.now());
    for (const [key, bucket] of buckets) if (bucket.until < Date.now()) buckets.delete(key);
  }
  cleanup();
  const timer = setInterval(cleanup, 600000).unref();
  const paymentTimer =
    provider.enabled && paymentCheckMs > 0
      ? setInterval(() => {
          reservations.watch().catch(() => console.warn("Background payment reconciliation will retry."));
        }, paymentCheckMs).unref()
      : undefined;
  const secure = !!publicURL?.startsWith("https://");
  const cookieName = secure ? "__Host-flyfate" : "flyfate";
  function account(user) {
    if (!user) return { user: null };
    const { id, name, email, admin, prefs } = user;
    return {
      user: { id, name, email, admin: !!admin },
      prefs: JSON.parse(prefs),
      saved: all("SELECT place FROM favourites WHERE uid=?", id).map((r) => r.place),
      plans: all("SELECT payload FROM plans WHERE uid=? ORDER BY rowid DESC", id).map((r) =>
        JSON.parse(r.payload),
      ),
      requests: all(
        "SELECT id,message,status,response,created,updated FROM enquiries WHERE uid=? ORDER BY updated DESC",
        id,
      ),
    };
  }
  function setCookie(res, value, ttl) {
    res.setHeader(
      "Set-Cookie",
      cookieName +
        "=" +
        value +
        "; HttpOnly; Path=/; SameSite=Lax; Max-Age=" +
        ttl +
        (secure ? "; Secure" : ""),
    );
  }
  function login(res, oldHash, id) {
    const key = token();
    const ttl = get("SELECT admin FROM accounts WHERE id=?", id).admin ? 8 * 3600 : lifetime;
    run("DELETE FROM sessions WHERE hash=?", oldHash);
    run(
      "INSERT INTO sessions(hash,uid,expires,verified) VALUES(?,?,?,1)",
      digest(key),
      id,
      Date.now() + ttl * 1000,
    );
    setCookie(res, key, ttl);
    return account(get("SELECT * FROM accounts WHERE id=?", id));
  }
  function addPlan(id, p) {
    const plan = {
      ref: str(p?.ref, 64),
      mode: choice(p.mode, [...services, "journeys"]),
      route: str(p.route, 500),
      summary: str(p.summary, 600),
      detail: str(p.detail, 12000),
      price: str(p.price, 120),
    };
    check(/^FF-[A-Z0-9-]+$/.test(plan.ref), "Invalid reference.");
    check(get("SELECT COUNT(*) n FROM plans WHERE uid=?", id).n < 200, "Remove some saved plans first.");
    run("INSERT OR IGNORE INTO plans VALUES(?,?,?)", id, plan.ref, JSON.stringify(plan));
  }
  function modifyCatalog(body) {
    const data = catalog();
    check(data.revision === body.revision, "The catalogue has changed. Refresh and try again.", 409);
    const { kind, id } = body;
    if (kind === "journeys") {
      const index = data.journeys.findIndex((j) => j.id === id);
      check(!id || index >= 0, "Itinerary not found.", 404);
      if (body.remove) {
        check(index >= 0 && data.journeys.length > 1, "Keep at least one itinerary.");
        data.journeys.splice(index, 1);
      } else {
        check(
          Array.isArray(body.days) && body.days.length > 0 && body.days.length <= 14,
          "Provide 1–14 days.",
        );
        const item = {
          id: id || crypto.randomUUID(),
          title: str(body.title, 70),
          place: str(body.place, 65),
          intro: str(body.intro, 260),
          image: choice(body.image, images),
          region: choice(body.region, ["India", "International"]),
          days: body.days.map((v) => str(v, 550)),
          price: number(body.price),
        };
        if (index < 0) data.journeys.unshift(item);
        else data.journeys[index] = item;
      }
    } else {
      choice(kind, services);
      const row = (data.schedules[kind] || data[kind]).find((r) => r.id === id);
      check(row, "Service not found.", 404);
      if (kind === "hotels") {
        check(Array.isArray(body.prices) && body.prices.length === row.rooms.length, "Check room prices.");
        row.roomsLeft = number(body.roomsLeft, 500);
        row.rooms.forEach((r, i) => (r.price = number(body.prices[i])));
        row.price = Math.min(...body.prices);
      } else if (kind === "cabs") {
        row.baseFare = number(body.baseFare);
        row.ratePerKm = number(body.ratePerKm);
      } else {
        row.status = choice(body.status, ["On Time", "Delayed", "Boarding", "Cancelled"]);
        row.statusNote = str(body.note, 180, 0);
        row.delayMin = number(body.delay, 1440);
        row.fare = number(body.fare);
        row.seatsLeft = number(body.seatsLeft, 10000);
      }
    }
    const { revision, ...payload } = data;
    check(
      run(
        "UPDATE catalogue SET payload=?,revision=revision+1 WHERE id=1 AND revision=?",
        JSON.stringify(payload),
        revision,
      ).changes,
      "Refresh the catalogue.",
      409,
    );
    return catalog();
  }
  async function api(req, res, url) {
    const method = req.method;
    const source = req.socket.remoteAddress;
    const supplied = req.headers["x-real-ip"];
    const ip =
      trustedProxy && trustedProxy === source && typeof supplied === "string" && isIP(supplied)
        ? supplied
        : source;
    const mutating = method !== "GET";
    const b = mutating ? await readBody(req) : {};
    const cookie = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(cookieName + "="));
    const hash = digest(cookie?.slice(cookieName.length + 1) || "");
    const user = get(
      "SELECT a.* FROM accounts a JOIN sessions s ON s.uid=a.id WHERE s.verified=1 AND s.hash=? AND s.expires>?",
      hash,
      Date.now(),
    );
    const id = user?.id;
    const route = url.pathname.slice(5);
    if (mutating) {
      check(
        method === "POST" &&
          req.headers["x-flyfate"] === "1" &&
          (!req.headers.origin || req.headers.origin === (publicURL ? origin : "http://" + req.headers.host)),
        "Request origin rejected.",
        403,
      );
      check((b.actor ?? null) === (id ?? null), "Your session changed. Reload and try again.", 401);
    }
    if (route.startsWith("shop/")) {
      const actor = req.headers["x-flyfate-actor"];
      if (actor !== undefined)
        check(actor === String(id ?? "guest"), "Your session changed. Reload and try again.", 401);
      if (mutating) {
        if (["shop/availability", "shop/calendar", "shop/estimate", "shop/notices"].includes(route))
          limit("browse:" + ip, 1200);
        if (route === "shop/hold") limit("hold:" + id + ":" + ip, 30);
        if (["shop/checkout", "shop/verify", "shop/reconcile"].includes(route))
          limit("pay:" + id + ":" + ip, 120);
      }
      return reservations.route(user, route.slice(5), b, method);
    }
    if (!mutating && route === "catalog") return catalog();
    if (!mutating && route === "me")
      return {
        ...account(user),
        emailAvailable: !!sendCode,
        revision: get("SELECT revision FROM catalogue").revision,
      };
    if (mutating && ["register", "setup", "login", "recover", "password"].includes(route)) {
      check(sendCode, "Email verification is not configured. Please contact support.", 503);
      limit("auth:" + ip, 40);
      const email = route === "setup" ? ownerEmail : route === "password" ? user?.email : emailOf(b.email);
      limit("mail:" + email, 24);
      const found = email && get("SELECT * FROM accounts WHERE email=?", email);
      if (route === "login") {
        check(
          typeof b.password === "string" &&
            b.password.length <= 256 &&
            (await matches(b.password, found?.password)),
          "Email or password is incorrect.",
          401,
        );
        check(
          get("SELECT id FROM accounts WHERE id=? AND password=?", found.id, found.password),
          "Sign in again.",
          401,
        );
        const pending = await verification.requireCode(route, email, b, ip, hash, found.password);
        if (pending) return pending;
        check(
          get("SELECT id FROM accounts WHERE id=? AND password=?", found.id, found.password),
          "Sign in again.",
          401,
        );
        return login(res, hash, found.id);
      }
      const password = validPassword(b.password);
      const recovery = token();
      if (route === "recover" || route === "password") {
        if (route === "password") {
          check(
            user && typeof b.current === "string" && (await matches(b.current, user.password)),
            "Current password is incorrect.",
            403,
          );
        } else {
          check(
            found && typeof b.code === "string" && digest(b.code.trim()) === found.recovery,
            "Email or recovery code is incorrect.",
            403,
          );
        }
        const pending = await verification.requireCode(route, email, b, ip, hash, found.recovery);
        if (pending) return pending;
        const encoded = await boundedHash(password);
        if (route === "password")
          check(
            get("SELECT uid FROM sessions WHERE hash=? AND uid=? AND expires>?", hash, id, Date.now()),
            "Sign in again.",
            401,
          );
        check(
          run(
            "UPDATE accounts SET password=?,recovery=? WHERE id=? AND recovery=?",
            encoded,
            digest(recovery),
            found.id,
            found.recovery,
          ).changes,
          "This code has already been used.",
          409,
        );
        run("DELETE FROM sessions WHERE uid=?", found.id);
        return { ...login(res, hash, found.id), recovery };
      }
      const name = require("./lib/validate").personName(b.name, 70);
      const admin = route === "setup";
      if (admin) check(setupKey && b.key === setupKey, "This setup link is invalid or expired.", 403);
      else check(email !== ownerEmail, "The agency address is reserved for owner setup.", 403);
      const pending = await verification.requireCode(route, email, b, ip, hash, null);
      if (pending) return pending;
      const encoded = await boundedHash(password);
      if (admin) check(setupKey && b.key === setupKey, "Owner already configured.", 409);
      const record = run(
        "INSERT OR IGNORE INTO accounts(name,email,password,recovery,admin) VALUES(?,?,?,?,?)",
        name,
        email,
        encoded,
        digest(recovery),
        Number(admin),
      );
      check(record.changes, "This address is already registered. Sign in or use your recovery code.", 409);
      if (admin) {
        setupKey = null;
        fs.rmSync(setupFile, { force: true });
      }
      return { ...login(res, hash, record.lastInsertRowid), recovery };
    }
    if (mutating && route === "signout-others") {
      check(user, "Sign in again.", 401);
      const count = run("DELETE FROM sessions WHERE uid=? AND hash<>?", id, hash).changes;
      return { count };
    }
    if (mutating && route === "logout") {
      run("DELETE FROM sessions WHERE hash=?", hash);
      setCookie(res, "", 0);
      return { user: null };
    }
    if (mutating && route === "enquiries") {
      limit("contact:" + ip, 25);
      if (!user) {
        require("./lib/validate").personName(b.name, 70);
        str(b.message, 12000, 5);
        const pending = await verification.requireCode(route, emailOf(b.email), b, ip, hash, null);
        if (pending) return pending;
      }
      const ref = "REQ-" + crypto.randomBytes(6).toString("hex").toUpperCase();
      const now = Date.now();
      run(
        "INSERT INTO enquiries(id,uid,name,email,message,created,updated) VALUES(?,?,?,?,?,?,?)",
        ref,
        id ?? null,
        user?.name || require("./lib/validate").personName(b.name, 70),
        user?.email || emailOf(b.email),
        str(b.message, 12000, 5),
        now,
        now,
      );
      return { ref, ...account(user) };
    }
    check(user, "Please sign in again.", 401);
    if (mutating && route === "delete-account") {
      limit("deletion:" + ip, 8);
      check(
        !user.admin &&
          typeof b.password === "string" &&
          b.password.length <= 256 &&
          (await matches(b.password, user.password)),
        "Cannot delete this account. Check your password.",
        403,
      );
      check(!reservations.cannotDelete(user), "Resolve your bookings before deleting this account.", 409);
      const pending = await verification.requireCode(route, user.email, b, ip, hash, user.password);
      if (pending) return pending;
      db.exec("BEGIN IMMEDIATE");
      try {
        check(get("SELECT uid FROM sessions WHERE hash=? AND uid=?", hash, id), "Sign in again.", 401);
        check(
          !reservations.cannotDelete(user),
          "You have booking records to resolve. Please contact the agency before removing your account.",
          409,
        );
        reservations.clearPractice(user);
        run("DELETE FROM enquiries WHERE uid=?", id);
        run("DELETE FROM accounts WHERE id=? AND admin=0", id);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      setCookie(res, "", 0);
      return { user: null };
    }
    if (route.startsWith("admin/")) {
      check(user.admin, "Owner access required.", 403);
      if (!mutating && route === "admin/inbox")
        return {
          items: all("SELECT * FROM enquiries ORDER BY updated DESC"),
          customers: get("SELECT COUNT(*) n FROM accounts WHERE admin=0").n,
        };
      if (mutating && route === "admin/catalog") return modifyCatalog(b);
      if (mutating && route === "admin/reply") {
        const status = choice(b.status, states);
        const response = str(b.response, 2500, status === "Quoted" ? 1 : 0);
        check(
          run(
            "UPDATE enquiries SET status=?,response=?,updated=? WHERE id=? AND updated=?",
            status,
            response,
            Date.now(),
            str(b.id),
            number(b.updated, Number.MAX_SAFE_INTEGER),
          ).changes,
          "This enquiry has changed. Reopen the inbox.",
          409,
        );
        return { ok: true };
      }
    }
    if (mutating) {
      if (route === "plan") addPlan(id, b.plan);
      else if (route === "remove") run("DELETE FROM plans WHERE uid=? AND ref=?", id, str(b.ref, 64));
      else if (route === "favourite") {
        const place = number(b.place, 7);
        run(
          b.save
            ? "INSERT OR IGNORE INTO favourites VALUES(?,?)"
            : "DELETE FROM favourites WHERE uid=? AND place=?",
          id,
          place,
        );
      } else if (route === "import") {
        check(Array.isArray(b.plans) && Array.isArray(b.saved), "Invalid trip data.");
        db.exec("BEGIN IMMEDIATE");
        try {
          for (const p of b.plans) addPlan(id, p);
          for (const place of b.saved)
            run("INSERT OR IGNORE INTO favourites VALUES(?,?)", id, number(place, 7));
          db.exec("COMMIT");
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      } else if (route === "profile")
        run("UPDATE accounts SET name=? WHERE id=?", require("./lib/validate").personName(b.name, 70), id);
      else if (route === "preferences") {
        const prefs = {
          dark: !!b.dark,
          colour: choice(b.colour, ["#1060ed", "#00756e", "#6843c7", "#183d73"]),
        };
        run("UPDATE accounts SET prefs=? WHERE id=?", JSON.stringify(prefs), id);
      } else throw new InputError("Unknown action.", 404);
      return account(get("SELECT * FROM accounts WHERE id=?", id));
    }
    throw new InputError("Not found.", 404);
  }

  const deliver = require("./lib/delivery").publicFiles();
  let origin = publicURL ? new URL(publicURL).origin : "";
  const server = http.createServer(async (req, res) => {
    const reqOrigin =
      origin ||
      (req.headers.host
        ? `${process.env.VERCEL ? "https" : "http"}://${req.headers.host}`
        : "http://127.0.0.1");
    const gatewaySources = provider.enabled
      ? "; script-src 'self' https://checkout.razorpay.com; frame-src 'self' https://*.razorpay.com https://*.razorpay.in; connect-src 'self' https://*.razorpay.com https://*.razorpay.in; img-src 'self' data: https://*.razorpay.com https://*.razorpay.in; font-src 'self' https://*.razorpay.com"
      : "";
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" +
        gatewaySources,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (secure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    function json(value, status = 200) {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(value));
    }
    try {
      const listeningPort = server.address()?.port;
      check(
        Boolean(process.env.VERCEL) ||
          req.headers.host === new URL(reqOrigin).host ||
          (!publicURL && listeningPort && req.headers.host === "localhost:" + listeningPort),
        "Invalid host.",
        403,
      );
      const url = new URL(req.url, reqOrigin);
      if (url.pathname === "/favicon.ico") {
        res.writeHead(204);
        return res.end();
      }
      if (url.pathname === "/healthz") {
        check(req.method === "GET", "GET only.", 405);
        check(get("SELECT id FROM catalogue WHERE id=1"), "Storage unavailable.", 503);
        return json({ ok: true });
      }
      if (url.pathname === "/api/razorpay/webhook") {
        check(req.method === "POST" && (provider.enabled || provider.links), "Not found.", 404);
        await reservations.webhook(await readRaw(req), req.headers);
        return json({ received: true });
      }
      if (url.pathname.startsWith("/api/")) return json(await api(req, res, url));
      const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      check(["GET", "HEAD"].includes(req.method), "Method not allowed.", 405);
      check(
        ["index.html", "styles.css", "app.js", "config.js", "data.js", "account.js", "agency.css"].includes(
          name,
        ) ||
          /^public\/[a-z-]+\.(js|css)$/.test(name) ||
          /^assets\/[\w.-]+\.(svg|webp|woff2|js|txt)$/.test(name),
        "Not found.",
        404,
      );
      const file = path.join(__dirname, name);
      check(fs.existsSync(file), "Not found.", 404);
      res.setHeader("Content-Type", types[path.extname(file)]);
      if (name === "data.js") {
        const { revision } = get("SELECT revision FROM catalogue WHERE id=1");
        return await deliver(req, res, file, {
          revision,
          content: () =>
            "const FLYFATE_DATA=" + JSON.stringify({ ...catalog(), paymentMode: reservations.mode }) + ";",
        });
      }
      if (/\.(?:html|css|js|svg|txt)$/.test(name)) return await deliver(req, res, file);
      if (name.startsWith("assets/")) res.setHeader("Cache-Control", "public, max-age=86400");
      fs.createReadStream(file)
        .on("error", () => res.destroy())
        .pipe(res);
    } catch (err) {
      if (!(err instanceof InputError)) console.error("Request failed", err.code || err.name);
      json(
        { error: err instanceof InputError ? err.message : "The service is unavailable. Try again." },
        err.status || 500,
      );
    }
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 5000;
  server.once("listening", () => {
    origin = publicURL ? new URL(publicURL).origin : "http://127.0.0.1:" + server.address().port;
    if (setupKey) {
      const href = origin + "/#owner=" + setupKey;
      fs.writeFileSync(
        setupFile,
        `<!doctype html><html lang="en"><meta charset="utf-8"><title>Private Flyfate owner setup</title><body style="font:18px system-ui;margin:10%;color:#102345"><h1>Flyfate owner setup</h1><p>This private link lets you create the owner account for ${ownerEmail}. Keep this file private.</p><a href="${href}" rel="noreferrer">Choose owner password</a></body></html>`,
        { mode: 0o600 },
      );
    }
  });
  server.on("close", () => {
    clearInterval(timer);
    clearInterval(paymentTimer);
    reservations.stop?.();
    db.close();
  });
  return server;
}
// Vercel Serverless Functions require the default export to be a handler function or server.
// We export a lazy request handler while preserving named exports { createServer, validateOrigin }
// so local startup (`node server.js`) and existing tests continue working unchanged.
let vercelServerInstance = null;
function vercelHandler(req, res) {
  if (!vercelServerInstance) {
    const publicOrigin =
      process.env.PUBLIC_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined);
    vercelServerInstance = createServer({
      folder: process.env.FLYFATE_DIR || path.join("/tmp", ".flyfate"),
      publicURL: publicOrigin,
    });
  }
  vercelServerInstance.emit("request", req, res);
}
vercelHandler.createServer = createServer;
vercelHandler.validateOrigin = validateOrigin;
module.exports = vercelHandler;

if (require.main === module) {
  const port = Number(process.env.PORT || 3210);
  const host = process.env.HOST || "127.0.0.1";
  if (!process.env.PUBLIC_URL && !["localhost", "127.0.0.1"].includes(host))
    throw Error("Configure PUBLIC_URL for a network deployment.");
  const server = createServer();
  server.once("error", (error) => {
    if (error.code === "EADDRINUSE")
      console.error("The port is already in use. Close the other server or set PORT to a different value.");
    else console.error("Server could not start.", error.code || error.name);
    process.exitCode = 1;
  });
  for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close());
  server.listen(port, host, () => {
    console.log(
      "Flyfate is running at " + (process.env.PUBLIC_URL || "http://127.0.0.1:" + server.address().port),
    );
    console.log(
      "Verification email",
      process.env.FLYFATE_SMTP_PASSWORD ? "configured" : "not configured - protected actions disabled",
    );
    console.log("Checkout mode", paymentConfig(process.env.PUBLIC_URL).mode);
    console.log("For first-time setup, open owner-setup.html in the private data folder.");
  });
}
