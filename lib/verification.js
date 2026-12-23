"use strict";
const { randomBytes, randomInt, createHmac, timingSafeEqual } = require("node:crypto");
const { check, InputError } = require("./validate");
const purposes = {
  register: "create your account",
  login: "sign in",
  password: "change your password",
  recover: "reset your password",
  setup: "activate the owner account",
  enquiries: "send your enquiry",
  "delete-account": "delete your account",
};
function mailbox(owner, env = process.env) {
  const pass = env.FLYFATE_SMTP_PASSWORD;
  if (!pass) return null;
  const user = env.FLYFATE_SMTP_USER || owner;
  const transport = require("nodemailer").createTransport({
    host: env.FLYFATE_SMTP_HOST || "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
  });
  const deliver = async ({ email, code, route }) => {
    const info = await transport.sendMail({
      from: { name: "Flyfate", address: user },
      to: { address: email, name: "" },
      replyTo: owner,
      subject: "Flyfate verification code",
      text: `Use ${code} to ${purposes[route]} on Flyfate.\n\nThis code expires in 10 minutes. Never share it, even with Flyfate staff. If you did not request this, ignore this email and contact ${owner}.`,
    });
    if (!info.accepted?.length) throw Error("Delivery rejected");
  };
  deliver.verify = () => transport.verify();
  return deliver;
}
function verifier(send, now, limit) {
  // Challenges live only in this server process. A restart invalidates outstanding codes.
  const pending = new Map(),
    secret = randomBytes(32);
  const sign = (...parts) => createHmac("sha256", secret).update(JSON.stringify(parts)).digest();
  function expire() {
    for (const [key, value] of pending) if (value.until <= now()) pending.delete(key);
  }
  async function requireCode(route, email, body, ip, session, version) {
    const { verification, ...fields } = body;
    const key = route + ":" + email;
    const binding = sign(route, email, session, version, fields);
    const current = pending.get(key);
    const invalid = "That code is incorrect or expired. Check your latest email or request another code.";
    if (verification !== undefined) {
      limit("verify:" + ip, 60);
      check(
        current && current.ready && current.until > now() && verification?.id === current.id,
        invalid,
        403,
      );
      if (--current.left === 0) pending.delete(key);
      check(
        typeof verification.code === "string" &&
          /^\d{6}$/.test(verification.code) &&
          timingSafeEqual(current.proof, sign(binding, verification.code)),
        invalid,
        403,
      );
      pending.delete(key);
      return null;
    }
    check(send, "Email verification is unavailable. Please contact Flyfate support.", 503);
    check(
      !current || current.sent + 45000 <= now(),
      "Please wait 45 seconds before requesting another code.",
      429,
    );
    limit("delivery:" + email, 8);
    limit("delivery-ip:" + ip, 20);
    limit("delivery-total", 300);
    const id = randomBytes(24).toString("base64url"),
      code = String(randomInt(1000000)).padStart(6, "0");
    const item = {
      id,
      proof: sign(binding, code),
      left: 5,
      sent: now(),
      until: now() + 600000,
      ready: false,
    };
    pending.set(key, item);
    try {
      await send({ email, route, code, id });
    } catch {
      if (pending.get(key) === item) pending.delete(key);
      throw new InputError("We couldn’t send a verification code. Try again later or contact support.", 503);
    }
    check(pending.get(key) === item, "Please use the most recent email.", 409);
    item.ready = true;
    return { challenge: id, expiresIn: 600, resendIn: 45 };
  }
  return { requireCode, expire };
}
module.exports = { mailbox, verifier };
