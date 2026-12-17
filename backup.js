"use strict";
// Makes a consistent copy of the database in ./backups (safe while the server is running).
const path = require("path"), fs = require("fs");
const { DatabaseSync } = require("node:sqlite");
const dir = process.env.DATA_DIR || path.join(__dirname, "data");
const out = path.join(__dirname, "backups");
fs.mkdirSync(out, { recursive: true });
const file = path.join(out, "tea-" + new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16) + ".db");
new DatabaseSync(path.join(dir, "tea.db")).exec("VACUUM INTO '" + file.replace(/'/g, "''") + "'");
console.log("Backup saved:", file);
