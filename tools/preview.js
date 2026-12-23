"use strict";
// Rebuild the single-file offline preview from the public site. No database or local settings.
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const images = {};
for (const name of fs.readdirSync(path.join(root, "assets"))) {
  const type = { ".woff2": "font/woff2", ".webp": "image/webp", ".svg": "image/svg+xml" }[path.extname(name)];
  if (!type) continue;
  const source = fs.readFileSync(path.join(root, "assets", name));
  images[name] = "data:" + type + ";base64," + source.toString("base64");
}
const embed = (source) =>
  source.replace(/assets\/([\w.-]+\.(?:svg|webp|woff2))/g, (_, name) => {
    if (!images[name]) throw Error("Unknown asset " + name);
    return images[name];
  });
const deferred = [];
const script = (code) => "<script>" + code.replace(/<\/script/gi, "<\\/script") + "\n</script>";
let html = read("index.html")
  .replace(/<link rel="preload"[^>]+>/g, "")
  .replace(/<link rel="stylesheet" href="([^"]+)" \/>/g, (_, name) => "<style>" + read(name) + "</style>")
  .replace(/<script src="([^"]+)" defer><\/script>/g, (_, name) => {
    const code = read(name)
      .replaceAll('location.protocol !== "file:"', "false")
      .replace(/assets\/\$\{([^}]+)\}\.webp/g, (_, key) => "${flyfatePhoto(" + key + ")}")
      .replaceAll("assets/mark.svg", "${flyfateMark}");
    deferred.push(script(embed(code)));
    return "";
  })
  .replace('<script src="public/intro.js"></script>', () =>
    script(
      read("public/intro.js").replace('const replay = options.get("intro") === "1";', "const replay = true;"),
    ),
  );
html = embed(html);
const photos = Object.fromEntries(
  Object.entries(images)
    .filter(([name]) => name.endsWith(".webp"))
    .map(([name, url]) => [name.slice(0, -5), url]),
);
const loader = script(
  "const flyfateMark=" +
    JSON.stringify(images["mark.svg"]) +
    ";\nconst flyfatePhotos=" +
    JSON.stringify(photos) +
    ";\nconst flyfatePhoto=name=>flyfatePhotos[name]||flyfatePhotos['phi-phi'];",
);
const licenses = ["font-license.txt", "icons-license.txt"].map(
  (name) => "<!-- " + read("assets/" + name).replaceAll("--", "- -") + " -->",
);
html = html.replace("</body>", () => [loader, ...deferred, ...licenses, "</body>"].join("\n"));
if (html.includes("assets/") || !deferred.length) throw Error("Found unresolved files in preview.");
const out = path.join(root, "Flyfate-Preview.html");
fs.writeFileSync(out, html);
console.log(out, Buffer.byteLength(html));
