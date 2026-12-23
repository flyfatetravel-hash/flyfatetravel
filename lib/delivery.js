"use strict";
// Public text assets only. Private JSON APIs never enter this cache.
const { readFile, stat } = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { promisify } = require("node:util");
const zlib = require("node:zlib");
const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

function encodingFor(value = "") {
  const weights = new Map();
  for (const item of value.toLowerCase().split(",")) {
    const [token, q] = item.trim().split(/\s*;\s*q\s*=\s*/);
    weights.set(token, q === undefined ? 1 : Number(q));
  }
  const quality = (key) => weights.get(key) ?? weights.get("*") ?? 0;
  if (quality("br") > 0 && quality("br") >= quality("gzip")) return "br";
  return quality("gzip") > 0 ? "gzip" : "identity";
}
function publicFiles() {
  const entries = new Map();
  return async function deliver(req, res, file, generated) {
    let version = generated?.revision;
    if (!generated) {
      const info = await stat(file);
      version = info.size + ":" + info.mtimeMs;
    }
    let entry = entries.get(file);
    if (!entry || entry.version !== version) {
      const identity = generated ? Buffer.from(generated.content()) : await readFile(file);
      entry = {
        version,
        identity,
        tag: 'W/"' + createHash("sha256").update(identity).digest("base64url") + '"',
      };
      entries.set(file, entry);
    }
    res.setHeader("Cache-Control", "public, no-cache");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("ETag", entry.tag);
    if (req.headers["if-none-match"]?.split(/\s*,\s*/).includes(entry.tag)) {
      res.statusCode = 304;
      res.end();
      return;
    }
    const encoding = entry.identity.length >= 900 ? encodingFor(req.headers["accept-encoding"]) : "identity";
    if (encoding === "br") {
      entry.br ??= brotli(entry.identity, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
    } else if (encoding === "gzip") {
      entry.gzip ??= gzip(entry.identity, { level: 5 });
    }
    const payload = await entry[encoding];
    if (encoding !== "identity") res.setHeader("Content-Encoding", encoding);
    res.setHeader("Content-Length", payload.length);
    res.end(req.method === "HEAD" ? undefined : payload);
  };
}
module.exports = { publicFiles };
