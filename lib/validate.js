"use strict";
class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
function check(test, msg, status) {
  if (!test) throw new InputError(msg, status);
}
function str(v, len = 120, min = 1) {
  check(
    typeof v === "string" && v.trim().length >= min && v.trim().length <= len && !v.includes("\0"),
    "Please complete the fields and check their lengths.",
  );
  return v.trim();
}
function personName(value, max) {
  const name = str(value, max);
  check(
    /\p{L}/u.test(name) && !/[\p{Cc}<>\u202a-\u202e\u2066-\u2069]/u.test(name),
    "Enter a name using letters.",
  );
  return name;
}
function emailOf(v) {
  const result = str(v, 254).toLowerCase();
  const [local, domain, ...extra] = result.split("@");
  check(
    !extra.length &&
      local.length <= 64 &&
      /^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*$/.test(local) &&
      domain &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain),
    "Enter a valid email address.",
  );
  return result;
}
function number(v, max = 10000000) {
  check(Number.isSafeInteger(v) && v >= 0 && v <= max, "Check the numeric values.");
  return v;
}
function choice(v, values) {
  check(values.includes(v), "Please select a valid option.");
  return v;
}

module.exports = { personName, InputError, check, str, emailOf, number, choice };
