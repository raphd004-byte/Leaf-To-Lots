"use strict";
// Creates a self-signed HTTPS certificate in ./certs (valid 3 years).
// Usage: npm run make-cert                      (uses this PC's name and network addresses)
//        npm run make-cert -- tea.local 192.168.1.20   (add your own names or IP addresses)
const fs = require("fs"), path = require("path"), os = require("os"), net = require("net");
const selfsigned = require("selfsigned");

const names = new Set(["localhost", os.hostname()]);
const ips = new Set(["127.0.0.1"]);
Object.values(os.networkInterfaces()).flat().forEach(i => { if (i && i.family === "IPv4" && !i.internal) ips.add(i.address); });
process.argv.slice(2).forEach(a => (net.isIP(a) ? ips : names).add(a));

const altNames = [...names].map(v => ({ type: 2, value: v })).concat([...ips].map(ip => ({ type: 7, ip })));
Promise.resolve(selfsigned.generate([{ name: "commonName", value: [...names][1] || "localhost" }], {
  days: 1095, keySize: 2048, algorithm: "sha256",
  extensions: [{ name: "basicConstraints", cA: false }, { name: "subjectAltName", altNames }]
})).then(p => {
  const dir = path.join(__dirname, "certs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "server.key"), p.private, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "server.crt"), p.cert);
  console.log("Certificate created in", dir);
  console.log("Names:", [...names].join(", "));
  console.log("Addresses:", [...ips].join(", "));
  console.log("Restart the server. It will serve HTTPS automatically.");
}).catch(e => { console.error("Could not create certificate:", e.message); process.exit(1); });
