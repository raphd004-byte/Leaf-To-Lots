const path=require("path"),crypto=require("crypto");
const {DatabaseSync}=require("node:sqlite");
const user=(process.argv[2]||"").toLowerCase(),pw=process.argv[3]||"";
const db=new DatabaseSync(path.join(__dirname,"data","tea.db"));
const names=db.prepare("SELECT username FROM users").all().map(x=>x.username).join(", ");
if(pw.length<8){console.log("Usage: node reset-password.js USERNAME NEWPASSWORD (8+ characters). Users: "+names);process.exit(1)}
const u=db.prepare("SELECT id FROM users WHERE username=?").get(user);
if(!u){console.log("No such user. Users: "+names);process.exit(1)}
const salt=crypto.randomBytes(16).toString("hex");
db.prepare("UPDATE users SET pass=?,must_change=0,active=1 WHERE id=?").run(salt+":"+crypto.scryptSync(pw,salt,64).toString("hex"),u.id);
db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
console.log("Password reset for "+user+". Sign in with the new password.");
