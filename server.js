"use strict";
/* Tea factory inventory: Express + SQLite (node:sqlite) backend */
const express = require("express");
const crypto = require("crypto");
const path = require("path");
const http = require("http");
const https = require("https");
const fs = require("fs");
const { DatabaseSync } = require("node:sqlite");

const PORT = process.env.PORT || 3000;
const DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const CATS = ["Green leaf", "In process", "Made tea", "Packaging", "Fuel & spares", "Chemicals & cleaning"];
const UNITS = ["kg", "L", "pcs"];
fs.mkdirSync(DIR, { recursive: true });
const db = new DatabaseSync(path.join(DIR, "tea.db"));
db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, pass TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, name TEXT NOT NULL, cat TEXT NOT NULL, loc TEXT DEFAULT '', unit TEXT NOT NULL, qty REAL NOT NULL DEFAULT 0, reorder REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, expiry TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS suppliers(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, phone TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS movements(id INTEGER PRIMARY KEY, t TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id), type TEXT NOT NULL, qty REAL NOT NULL, bal REAL NOT NULL, ref TEXT DEFAULT '', note TEXT DEFAULT '', sup TEXT DEFAULT '', user_id INTEGER);
CREATE TABLE IF NOT EXISTS batches(id INTEGER PRIMARY KEY, lot TEXT UNIQUE NOT NULL, wk TEXT NOT NULL, date TEXT NOT NULL, g REAL NOT NULL, w REAL NOT NULL, m REAL NOT NULL, sup TEXT DEFAULT '', user_id INTEGER);
CREATE TABLE IF NOT EXISTS batch_out(batch_id INTEGER NOT NULL REFERENCES batches(id), item_id INTEGER NOT NULL REFERENCES items(id), kg REAL NOT NULL);
CREATE TABLE IF NOT EXISTS sales(id INTEGER PRIMARY KEY, wk TEXT NOT NULL, date TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id), qty REAL NOT NULL, price REAL NOT NULL, buyer TEXT NOT NULL, lot TEXT DEFAULT '', user_id INTEGER);
CREATE INDEX IF NOT EXISTS idx_mov_item ON movements(item_id);
CREATE INDEX IF NOT EXISTS idx_sales_wk ON sales(wk);
`);

/* helpers */
const all = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);
function tx(fn) { db.exec("BEGIN IMMEDIATE"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } }
class HttpErr extends Error { constructor(s, m) { super(m); this.status = s; } }
const bad = m => new HttpErr(400, m);
const r3 = x => Math.round(x * 1000) / 1000;
const pad = n => String(n).padStart(2, "0");
const str = (v, max = 120) => String(v == null ? "" : v).trim().slice(0, max);
const num = v => { const n = typeof v === "string" ? parseFloat(v) : v; return (typeof n === "number" && isFinite(n) ? n : NaN); };
const today = () => new Date().toISOString().slice(0, 10);
const validDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d));
function wkOf(d) {
  const x = new Date(d), t = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y = t.getUTCFullYear();
  return y + "-" + pad(Math.ceil(((t - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7));
}
function nextLot(d) {
  const k = wkOf(d), c = one("SELECT COUNT(*) n FROM batches WHERE wk=?", k).n + 1;
  return `LOT-${k.slice(2, 4)}${k.slice(5)}-${pad(c)}`;
}

if (!all("PRAGMA table_info(users)").some(c => c.name === "active")) db.exec("ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1");

/* passwords and sessions */
const hash = (pw, salt = crypto.randomBytes(16).toString("hex")) => salt + ":" + crypto.scryptSync(pw, salt, 64).toString("hex");
function check(pw, h) {
  const [s, x] = h.split(":"), y = crypto.scryptSync(pw, s, 64).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(x), Buffer.from(y));
}
const SESSION_MS = 12 * 3600 * 1000;
function newSession(uid, req, res) {
  const token = crypto.randomBytes(32).toString("hex");
  run("INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)", token, uid, Date.now() + SESSION_MS);
  res.setHeader("Set-Cookie", `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}${req.secure ? "; Secure" : ""}`);
}
const pub = u => ({ id: String(u.id), username: u.username, name: u.name, role: u.role, must_change: !!u.must_change, active: !!u.active });
if (!one("SELECT id FROM users LIMIT 1")) {
  run("INSERT INTO users(username,name,role,pass,must_change) VALUES(?,?,?,?,1)", "admin", "Administrator", "Manager", hash("admin1234"));
  console.log("First run: created user 'admin' with password 'admin1234'. You must change it at first sign-in.");
}
const fails = new Map();
function throttled(ip) { const f = fails.get(ip); return f && f.n >= 8 && Date.now() - f.t < 10 * 60 * 1000; }

/* app */
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY ? 1 : false);
app.use(express.json({ limit: "100kb" }));
app.use((req, res, next) => { res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("X-Frame-Options", "DENY"); next(); });
const h = fn => (req, res) => {
  try { res.json(fn(req, res) || { ok: true }); }
  catch (e) { if (e.status) res.status(e.status).json({ error: e.message }); else { console.error(e); res.status(500).json({ error: "Server error" }); } }
};
function auth(req, res, next) {
  const c = (req.headers.cookie || "").split(/;\s*/).find(x => x.startsWith("sid="));
  const t = c && c.slice(4);
  const u = t && one("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1", t, Date.now());
  if (!u) return res.status(401).json({ error: "Sign in required" });
  req.user = u; req.token = t; next();
}
const mgr = (req, res, next) => (req.user.role === "Manager" ? next() : res.status(403).json({ error: "Only managers can do this." }));

app.post("/api/login", h((req, res) => {
  const ip = req.ip;
  if (throttled(ip)) throw new HttpErr(429, "Too many attempts. Try again in 10 minutes.");
  const u = one("SELECT * FROM users WHERE username=?", str(req.body.username, 40).toLowerCase());
  if (!u || !check(String(req.body.password || ""), u.pass)) {
    const f = fails.get(ip) || { n: 0, t: 0 }; fails.set(ip, { n: f.n + 1, t: Date.now() });
    throw new HttpErr(401, "Wrong username or password.");
  }
  if (!u.active) throw new HttpErr(403, "This account is disabled. Ask a manager.");
  fails.delete(ip);
  run("DELETE FROM sessions WHERE expires<?", Date.now());
  newSession(u.id, req, res);
  return { user: pub(u) };
}));
app.post("/api/logout", auth, h(req => { run("DELETE FROM sessions WHERE token=?", req.token); }));
app.post("/api/password", auth, h((req, res) => {
  const o = String(req.body.old || ""), n = String(req.body.new || "");
  if (!check(o, req.user.pass)) throw bad("Current password is wrong.");
  if (n.length < 8) throw bad("New password must be at least 8 characters.");
  if (n === o) throw bad("Choose a different password from the current one.");
  run("UPDATE users SET pass=?, must_change=0 WHERE id=?", hash(n), req.user.id);
  run("DELETE FROM sessions WHERE user_id=? AND token<>?", req.user.id, req.token);
}));

app.get("/api/state", auth, h(req => {
  const items = all("SELECT * FROM items ORDER BY id").map(i => ({ id: String(i.id), name: i.name, cat: i.cat, loc: i.loc, unit: i.unit, qty: i.qty, reorder: i.reorder, cost: i.cost, expiry: i.expiry || "" }));
  const log = all("SELECT m.*, i.name, i.unit FROM movements m JOIN items i ON i.id=m.item_id ORDER BY m.id DESC LIMIT 5000").reverse()
    .map(m => ({ t: m.t, id: String(m.item_id), name: m.name, unit: m.unit, type: m.type, qty: m.qty, bal: m.bal, ref: m.ref, note: m.note, sup: m.sup, by: String(m.user_id) }));
  const outs = all("SELECT * FROM batch_out");
  const batches = all("SELECT * FROM batches ORDER BY id").map(b => ({ id: String(b.id), lot: b.lot, date: b.date, g: b.g, w: b.w, m: b.m, sup: b.sup, by: String(b.user_id),
    out: outs.filter(o => o.batch_id === b.id).map(o => ({ id: String(o.item_id), kg: o.kg })) }));
  const sales = all("SELECT s.*, i.name FROM sales s JOIN items i ON i.id=s.item_id ORDER BY s.id")
    .map(s => ({ id: String(s.id), wk: s.wk, date: s.date, item: String(s.item_id), name: s.name, qty: s.qty, price: s.price, buyer: s.buyer, lot: s.lot, by: String(s.user_id) }));
  const suppliers = all("SELECT * FROM suppliers ORDER BY name").map(s => ({ id: String(s.id), name: s.name, phone: s.phone }));
  const users = all("SELECT * FROM users ORDER BY id");
  const names = {}; users.forEach(u => { names[u.id] = u.name; });
  return { me: pub(req.user), items, log, batches, sales, suppliers, names, users: req.user.role === "Manager" ? users.map(pub) : [] };
}));

/* items (managers) */
function itemFields(b) {
  const f = { name: str(b.name), cat: str(b.cat), loc: str(b.loc), unit: str(b.unit, 5), cost: num(b.cost), reorder: num(b.reorder), expiry: str(b.expiry, 10) };
  if (!f.name) throw bad("Enter an item name.");
  if (!CATS.includes(f.cat)) throw bad("Choose a valid category.");
  if (!UNITS.includes(f.unit)) throw bad("Choose a valid unit.");
  if (!(f.cost >= 0) || !(f.reorder >= 0)) throw bad("Cost and reorder level must be zero or more.");
  if (f.expiry && !validDate(f.expiry)) throw bad("Enter a valid expiry date.");
  return f;
}
app.post("/api/items", auth, mgr, h(req => tx(() => {
  const f = itemFields(req.body), oq = req.body.qty == null ? 0 : num(req.body.qty);
  if (!(oq >= 0)) throw bad("Opening quantity must be zero or more.");
  const id = run("INSERT INTO items(name,cat,loc,unit,qty,reorder,cost,expiry) VALUES(?,?,?,?,0,?,?,?)", f.name, f.cat, f.loc, f.unit, f.reorder, f.cost, f.expiry).lastInsertRowid;
  if (oq > 0) move(one("SELECT * FROM items WHERE id=?", id), "in", oq, "Opening stock", "", "", req.user.id);
})));
app.put("/api/items/:id", auth, mgr, h(req => {
  const it = one("SELECT id FROM items WHERE id=?", Number(req.params.id)); if (!it) throw new HttpErr(404, "Item not found.");
  const f = itemFields(req.body);
  run("UPDATE items SET name=?,cat=?,loc=?,unit=?,reorder=?,cost=?,expiry=? WHERE id=?", f.name, f.cat, f.loc, f.unit, f.reorder, f.cost, f.expiry, it.id);
}));

/* stock movements */
function move(item, type, qty, ref, note, sup, uid) {
  let bal = item.qty;
  if (type === "in") bal += qty;
  else if (type === "out") { if (qty > item.qty) throw bad(`Only ${r3(item.qty)} ${item.unit} of ${item.name} on hand.`); bal -= qty; }
  else bal = qty;
  bal = r3(bal);
  run("UPDATE items SET qty=? WHERE id=?", bal, item.id);
  run("INSERT INTO movements(t,item_id,type,qty,bal,ref,note,sup,user_id) VALUES(?,?,?,?,?,?,?,?,?)", new Date().toISOString(), item.id, type,
    r3(type === "adjust" ? bal - item.qty : (type === "in" ? qty : -qty)), bal, ref || "", note || "", sup || "", uid);
  item.qty = bal;
}
const getItem = id => one("SELECT * FROM items WHERE id=?", Number(id));
app.post("/api/movements", auth, h(req => tx(() => {
  const b = req.body, it = getItem(b.item), t = str(b.type, 6), q = num(b.qty);
  if (!it) throw bad("Choose an item.");
  if (!["in", "out", "adjust"].includes(t)) throw bad("Choose a movement type.");
  if (!(q >= 0) || (q === 0 && t !== "adjust")) throw bad("Enter a quantity greater than zero.");
  move(it, t, q, str(b.ref), str(b.note, 300), t === "in" ? str(b.sup) : "", req.user.id);
})));

/* suppliers */
app.post("/api/suppliers", auth, h(req => {
  const n = str(req.body.name); if (!n) throw bad("Enter the supplier name.");
  if (one("SELECT id FROM suppliers WHERE name=?", n)) throw bad("This supplier already exists.");
  run("INSERT INTO suppliers(name,phone) VALUES(?,?)", n, str(req.body.phone, 30));
}));

/* batches: green leaf in, made tea out, one lot number */
app.post("/api/batches", auth, h(req => tx(() => {
  const b = req.body, g = num(b.g), w = b.w ? num(b.w) : 0, d = str(b.date, 10) || today();
  if (!validDate(d)) throw bad("Enter a valid date.");
  const leaf = one("SELECT * FROM items WHERE cat='Green leaf' ORDER BY id LIMIT 1");
  if (!leaf) throw bad("Add a Green leaf item first.");
  if (!(g > 0)) throw bad("Enter the green leaf used.");
  const outs = (Array.isArray(b.outs) ? b.outs : []).map(o => ({ id: Number(o.id), kg: num(o.kg) })).filter(o => o.kg > 0);
  const m = r3(outs.reduce((a, o) => a + o.kg, 0));
  if (!m) throw bad("Enter the made tea produced for at least one grade.");
  if (!(w >= 0) || w > g) throw bad("Withered leaf cannot exceed green leaf.");
  if (m > (w || g)) throw bad("Made tea cannot exceed the leaf it came from.");
  const lot = nextLot(d);
  move(leaf, "out", g, lot, "Processed into made tea", "", req.user.id);
  const bid = run("INSERT INTO batches(lot,wk,date,g,w,m,sup,user_id) VALUES(?,?,?,?,?,?,?,?)", lot, wkOf(d), d, g, w, m, str(b.sup), req.user.id).lastInsertRowid;
  for (const o of outs) {
    const it = getItem(o.id); if (!it || it.cat !== "Made tea") throw bad("Made tea output must be a Made tea item.");
    move(it, "in", o.kg, lot, "Made in " + lot, "", req.user.id);
    run("INSERT INTO batch_out(batch_id,item_id,kg) VALUES(?,?,?)", bid, it.id, o.kg);
  }
  return { lot };
})));

/* weekly sales: each ISO week has its own sale number */
app.post("/api/sales", auth, h(req => tx(() => {
  const b = req.body, it = getItem(b.item), q = num(b.qty), p = num(b.price), buyer = str(b.buyer), d = str(b.date, 10) || today();
  if (!it || it.cat !== "Made tea") throw bad("Choose a made tea item.");
  if (!(q > 0)) throw bad("Enter the quantity sold.");
  if (!(p >= 0)) throw bad("Enter the price per kg.");
  if (!buyer) throw bad("Enter the buyer.");
  if (!validDate(d)) throw bad("Enter a valid sale date.");
  const wk = wkOf(d), label = "Sale " + Number(wk.slice(5)) + "/" + wk.slice(0, 4);
  move(it, "out", q, label, "Sold to " + buyer, "", req.user.id);
  run("INSERT INTO sales(wk,date,item_id,qty,price,buyer,lot,user_id) VALUES(?,?,?,?,?,?,?,?)", wk, d, it.id, q, p, buyer, str(b.lot, 20), req.user.id);
})));

/* users (managers) */
app.post("/api/users", auth, mgr, h(req => {
  const b = req.body, un = str(b.username, 30).toLowerCase(), pw = String(b.password || "");
  if (!/^[a-z0-9._-]{3,30}$/.test(un)) throw bad("Username: 3 to 30 letters, numbers, dots, dashes or underscores.");
  if (!str(b.name)) throw bad("Enter the person's name.");
  if (!["Manager", "Clerk"].includes(b.role)) throw bad("Choose a role.");
  if (pw.length < 8) throw bad("Temporary password must be at least 8 characters.");
  if (one("SELECT id FROM users WHERE username=?", un)) throw bad("That username is taken.");
  run("INSERT INTO users(username,name,role,pass,must_change) VALUES(?,?,?,?,1)", un, str(b.name), b.role, hash(pw));
}));
app.put("/api/users/:id", auth, mgr, h(req => tx(() => {
  const u = one("SELECT * FROM users WHERE id=?", Number(req.params.id)); if (!u) throw new HttpErr(404, "User not found.");
  const self = u.id === req.user.id;
  if (req.body.role !== undefined) {
    if (self) throw bad("You cannot change your own role.");
    if (!["Manager", "Clerk"].includes(req.body.role)) throw bad("Choose a role.");
    run("UPDATE users SET role=? WHERE id=?", req.body.role, u.id);
  }
  if (req.body.active !== undefined) {
    if (self) throw bad("You cannot disable your own account.");
    run("UPDATE users SET active=? WHERE id=?", req.body.active ? 1 : 0, u.id);
    if (!req.body.active) run("DELETE FROM sessions WHERE user_id=?", u.id);
  }
  if (req.body.password !== undefined) {
    if (String(req.body.password).length < 8) throw bad("Temporary password must be at least 8 characters.");
    run("UPDATE users SET pass=?, must_change=1 WHERE id=?", hash(String(req.body.password)), u.id);
    run("DELETE FROM sessions WHERE user_id=?", u.id);
  }
})));
app.delete("/api/users/:id", auth, mgr, h(req => tx(() => {
  const id = Number(req.params.id), u = one("SELECT * FROM users WHERE id=?", id); if (!u) throw new HttpErr(404, "User not found.");
  if (id === req.user.id) throw bad("You cannot delete your own account.");
  const used = one("SELECT (SELECT COUNT(*) FROM movements WHERE user_id=?)+(SELECT COUNT(*) FROM batches WHERE user_id=?)+(SELECT COUNT(*) FROM sales WHERE user_id=?) n", id, id, id).n;
  if (used) throw bad("This user has recorded activity, so the account cannot be deleted. Disable it instead.");
  run("DELETE FROM sessions WHERE user_id=?", id);
  run("DELETE FROM users WHERE id=?", id);
})));

/* CSV export (managers) */
const csvCell = v => {
  if (typeof v === "number") return String(v);
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csv = (cols, rows) => "\ufeff" + [cols, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const saleLab = k => "Sale " + Number(k.slice(5)) + "/" + k.slice(0, 4);
const EXPORTS = {
  items: () => csv(["Item", "Category", "Location", "Unit", "On hand", "Reorder level", "Cost per unit (KES)", "Stock value (KES)", "Expiry"],
    all("SELECT * FROM items ORDER BY id").map(i => [i.name, i.cat, i.loc, i.unit, i.qty, i.reorder, i.cost, r3(i.qty * i.cost), i.expiry])),
  movements: () => csv(["Date and time", "Item", "Type", "Change", "Unit", "Balance", "Reference", "Note", "Supplier", "Recorded by"],
    all("SELECT m.*, i.name item, i.unit, u.name uname FROM movements m JOIN items i ON i.id=m.item_id LEFT JOIN users u ON u.id=m.user_id ORDER BY m.id")
      .map(m => [m.t, m.item, m.type === "in" ? "Received" : m.type === "out" ? "Issued" : "Adjusted", m.qty, m.unit, m.bal, m.ref, m.note, m.sup, m.uname])),
  batches: () => csv(["Lot number", "Date", "Green leaf kg", "Withered leaf kg", "Made tea kg", "Withering loss %", "Yield %", "Green leaf per kg made tea", "Main supplier", "Recorded by"],
    all("SELECT b.*, u.name uname FROM batches b LEFT JOIN users u ON u.id=b.user_id ORDER BY b.id")
      .map(b => [b.lot, b.date, b.g, b.w || "", b.m, b.w ? r3((1 - b.w / b.g) * 100) : "", r3(b.m / b.g * 100), r3(b.g / b.m), b.sup, b.uname])),
  suppliers: () => csv(["Supplier", "Phone", "Deliveries", "Total received"],
    all("SELECT s.name, s.phone, COUNT(m.id) n, COALESCE(SUM(m.qty),0) kg FROM suppliers s LEFT JOIN movements m ON m.sup=s.name AND m.type='in' GROUP BY s.id ORDER BY s.name")
      .map(s => [s.name, s.phone, s.n, r3(s.kg)])),
  sales: q => {
    const wk = /^\d{4}-\d{2}$/.test(q.wk || "") ? q.wk : null, line = {};
    return csv(["Sale number", "Line", "Date", "Tea", "Lot number", "Buyer", "Quantity kg", "Price per kg (KES)", "Amount (KES)", "Recorded by"],
      all("SELECT s.*, i.name, u.name uname FROM sales s JOIN items i ON i.id=s.item_id LEFT JOIN users u ON u.id=s.user_id" + (wk ? " WHERE s.wk=?" : "") + " ORDER BY s.wk, s.id", ...(wk ? [wk] : []))
        .map(s => { line[s.wk] = (line[s.wk] || 0) + 1; return [saleLab(s.wk), line[s.wk], s.date, s.name, s.lot, s.buyer, s.qty, s.price, r3(s.qty * s.price), s.uname]; }));
  }
};
app.get("/api/export/:name", auth, mgr, (req, res) => {
  const n = req.params.name.replace(/\.csv$/, "");
  if (!Object.prototype.hasOwnProperty.call(EXPORTS, n)) return res.status(404).json({ error: "Unknown export." });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="tea-${n}${req.query.wk ? "-" + String(req.query.wk).replace(/[^0-9-]/g, "") : ""}-${today()}.csv"`);
  res.send(EXPORTS[n](req.query));
});

/* sample data (managers, empty system only) */
app.post("/api/sample", auth, mgr, h(req => tx(() => {
  if (one("SELECT id FROM items LIMIT 1")) throw bad("Sample data can only be loaded into an empty system.");
  const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  [["Fresh green leaf", "Green leaf", "Receiving bay", "kg", 18500, 5000, 32, ""], ["Withered leaf", "In process", "Withering troughs", "kg", 9200, 3000, 38, ""],
   ["BP1 made tea", "Made tea", "Warehouse A", "kg", 6400, 2000, 410, inDays(300)], ["PF1 made tea", "Made tea", "Warehouse A", "kg", 3100, 1500, 395, inDays(300)],
   ["PD made tea", "Made tea", "Warehouse A", "kg", 1800, 1000, 380, inDays(280)], ["Dust 1 made tea", "Made tea", "Warehouse B", "kg", 2200, 1500, 340, inDays(280)],
   ["Fannings made tea", "Made tea", "Warehouse B", "kg", 900, 1000, 360, inDays(280)], ["Paper sacks (50 kg)", "Packaging", "Packaging store", "pcs", 1200, 800, 85, ""],
   ["Retail cartons (1 kg)", "Packaging", "Packaging store", "pcs", 4500, 2000, 18, ""], ["Firewood and briquettes", "Fuel & spares", "Fuel yard", "kg", 24000, 10000, 9, ""],
   ["Diesel", "Fuel & spares", "Fuel tank", "L", 650, 500, 190, ""], ["Dryer conveyor belt", "Fuel & spares", "Spares room", "pcs", 2, 2, 3800, ""],
   ["Hydraulic oil", "Fuel & spares", "Spares room", "L", 40, 20, 520, ""], ["Hand sanitizer", "Chemicals & cleaning", "Chemical store", "L", 25, 30, 450, inDays(120)],
   ["Food-grade detergent", "Chemicals & cleaning", "Chemical store", "L", 60, 20, 280, inDays(18)]]
    .forEach(r => {
      const id = run("INSERT INTO items(name,cat,loc,unit,qty,reorder,cost,expiry) VALUES(?,?,?,?,0,?,?,?)", r[0], r[1], r[2], r[3], r[5], r[6], r[7]).lastInsertRowid;
      move(getItem(id), "in", r[4], "Opening stock", "", "", req.user.id);
    });
  run("INSERT INTO suppliers(name,phone) VALUES('Kericho Outgrowers',''),('Estate Block A','')");
})));

app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.use(express.static(path.join(__dirname, "public")));
const CERT_DIR = process.env.CERT_DIR || path.join(__dirname, "certs");
const keyFile = process.env.HTTPS_KEY || path.join(CERT_DIR, "server.key");
const crtFile = process.env.HTTPS_CERT || path.join(CERT_DIR, "server.crt");
if (fs.existsSync(keyFile) && fs.existsSync(crtFile)) {
  const HP = String(process.env.HTTPS_PORT || 3443);
  https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(crtFile) }, app)
    .listen(HP, "0.0.0.0", () => console.log(`HTTPS: https://localhost:${HP} (data: ${DIR})`));
  http.createServer((req, res) => {
    let host = (req.headers.host || "localhost").replace(/:\d+$/, "");
    if (!/^[a-z0-9.\-]+$/i.test(host)) host = "localhost";
    res.writeHead(301, { Location: `https://${host}${HP === "443" ? "" : ":" + HP}${req.url}` }); res.end();
  }).listen(PORT, "0.0.0.0", () => console.log(`HTTP port ${PORT} redirects to HTTPS`));
} else {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Tea factory inventory running on http://localhost:${PORT} (data: ${DIR})`);
    console.log("Plain HTTP. To enable HTTPS run: npm run make-cert, then restart (see README).");
  });
}
