"use strict";
// Maintenance CLI. Always create new files, with no overwrite or in-place restoration.
const { DatabaseSync, backup } = require("node:sqlite");
const path = require("node:path");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const defaultDir = path.resolve(process.env.FLYFATE_DIR || path.join(__dirname, "..", ".flyfate"));
const filename = "flyfate.sqlite";
function verify(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const result = db.prepare("PRAGMA integrity_check").all();
    if (result.length !== 1 || result[0].integrity_check !== "ok")
      throw Error("Database integrity check failed.");
    if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("Broken database references.");
    for (const name of ["accounts", "sessions", "enquiries", "catalogue", "plans", "favourites"]) {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
        throw Error("This is not a complete Flyfate database.");
    }
    const item = db.prepare("SELECT payload FROM catalogue WHERE id=1").get();
    if (!item || !Array.isArray(JSON.parse(item.payload).journeys)) throw Error("Missing catalogue.");
    return true;
  } finally {
    db.close();
  }
}
async function copyDatabase(source, target) {
  if (fs.existsSync(target)) throw Error("Destination already exists. Pick a new location.");
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, target, { rate: 128 });
  } finally {
    db.close();
  }
  fs.chmodSync(target, 0o600);
  const copy = new DatabaseSync(target);
  try {
    copy.exec("DELETE FROM sessions; PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;");
  } finally {
    copy.close();
  }
  verify(target);
  return target;
}
async function snapshot(
  sourceDir = defaultDir,
  outputDir = process.env.FLYFATE_BACKUPS || path.join(sourceDir, "backups"),
) {
  const source = path.resolve(sourceDir, filename);
  verify(source);
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const name =
    "Flyfate-" + new Date().toISOString().replaceAll(":", "-") + "-" + randomUUID().slice(0, 8) + ".sqlite";
  return copyDatabase(source, path.resolve(outputDir, name));
}
async function restore(file, folder) {
  if (!file || !folder) throw Error("Use restore with a backup file and a new data directory.");
  const source = path.resolve(file),
    target = path.resolve(folder);
  verify(source);
  if (fs.existsSync(target))
    throw Error("Restore requires a new folder. Existing data has been left untouched.");
  fs.mkdirSync(target, { mode: 0o700 });
  return copyDatabase(source, path.join(target, filename));
}
async function main() {
  const [command, source, target] = process.argv.slice(2);
  if (command === "check") {
    verify(source || path.join(defaultDir, filename));
    console.log("Database checks passed.");
    return;
  }
  if (command === "backup") {
    console.log("Private, verified database snapshot", await snapshot(defaultDir, source));
    return;
  }
  if (command === "restore") {
    console.log(
      "Restored to a new database. Review it before switching the service over.",
      await restore(source, target),
    );
    return;
  }
  throw Error("Choose check, backup or restore. See README.md for examples.");
}
module.exports = { snapshot, restore, verify };
if (require.main === module)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
