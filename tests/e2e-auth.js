/* Password reset + OTP edge cases. */
require("dotenv").config();
const fs = require("fs");
const mongoose = require("mongoose");
const { Client, check, section, summary } = require("./helpers");
const MAIL_LOG = process.env.TEST_MAIL_LOG || "/tmp/mails.log";
const PASS = "Test@12345";
const lastOtp = (email) => {
  const mails = fs.readFileSync(MAIL_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).reverse();
  const m = mails.find((x) => x.to === email);
  const match = m && (m.html || m.text || "").match(/\b(\d{6})\b/);
  return match ? match[1] : null;
};

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  await db.collection("users").deleteMany({ email: /^test-r.*@example\.com$/ });
  await db.collection("otps").deleteMany({ email: /^test-r.*@example\.com$/ });
  fs.writeFileSync(MAIL_LOG, "");

  const email = "test-r1@example.com";
  const c = new Client();
  let r = await c.form("POST", "/signup", { name: "Reset Tester", username: "reset_t", email, password: PASS, confirmPassword: PASS, terms: "accepted" });
  const otp1 = lastOtp(email);
  section("OTP edge cases");
  // expire the OTP in the database, then try to use it
  await db.collection("otps").updateMany({ email }, { $set: { expiresAt: new Date(Date.now() - 60000) } });
  r = await c.form("POST", "/verify-otp", { email, otp: otp1 });
  check("expired OTP is rejected", r.status >= 400 || !/login|\/$/.test(r.location || ""), `${r.status} ${r.location}`);
  check("account still unverified after expired OTP", (await db.collection("users").findOne({ email })).isVerified === false);
  await db.collection("otps").updateMany({ email }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  r = await c.form("POST", "/resend-otp", { email });
  check("resend OTP after cooldown works", r.status === 200 || r.status === 302, `${r.status} ${r.text.slice(0, 100)}`);
  const otp2 = lastOtp(email);
  check("a fresh OTP email was sent", /^\d{6}$/.test(otp2 || ""));
  // too many wrong attempts
  let last;
  for (let i = 0; i < 6; i += 1) last = await c.form("POST", "/verify-otp", { email, otp: otp2 === "123456" ? "654321" : "123456" });
  r = await c.form("POST", "/verify-otp", { email, otp: otp2 });
  check("OTP is locked after too many wrong attempts (even the right code)", r.status >= 400 || !/\/$|login/.test(r.location || ""), `${r.status} ${r.location}`);
  await db.collection("otps").deleteMany({ email });
  await db.collection("users").updateOne({ email }, { $set: { isVerified: true } });

  section("Forgot / reset password");
  const reset = new Client();
  r = await reset.form("POST", "/forgot-password", { email: "not-an-email" });
  check("invalid email rejected", r.status === 400, r.status);
  r = await reset.form("POST", "/forgot-password", { email: "test-r-unknown@example.com" });
  check("unknown email does not reveal whether the account exists", r.status === 302 || r.status === 200, `${r.status} ${r.location}`);
  r = await reset.form("POST", "/forgot-password", { email });
  check("forgot-password sends OTP and redirects", r.status === 302 && /reset-otp/.test(r.location), `${r.status} ${r.location} ${r.text.slice(0, 120)}`);
  const rotp = lastOtp(email);
  check("reset OTP e-mail generated", /^\d{6}$/.test(rotp || ""));
  r = await reset.get("/reset-password");
  check("reset page needs a verified reset OTP first", r.status === 302 && /forgot-password/.test(r.location), `${r.status} ${r.location}`);
  r = await reset.form("POST", "/reset-otp", { email, otp: rotp });
  check("correct reset OTP accepted", r.status === 302 && /reset-password/.test(r.location), `${r.status} ${r.location}`);
  r = await reset.form("POST", "/reset-password", { password: "weak", confirmPassword: "weak" });
  check("weak new password rejected", r.status === 400);
  r = await reset.form("POST", "/reset-password", { password: "NewPass@123", confirmPassword: "Different@123" });
  check("mismatched passwords rejected", r.status === 400);
  r = await reset.form("POST", "/reset-password", { password: "NewPass@123", confirmPassword: "NewPass@123" });
  check("password reset succeeds", r.status === 302 && /login/.test(r.location), `${r.status} ${r.location} ${r.text.slice(0, 120)}`);
  const login = new Client();
  r = await login.form("POST", "/login", { email, password: PASS });
  check("old password no longer works", r.status === 401 || r.status === 400);
  r = await login.form("POST", "/login", { email, password: "NewPass@123" });
  check("new password works", r.status === 302 && r.location === "/");
  r = await new Client().form("POST", "/login", { email: "test-r-nouser@example.com", password: PASS });
  check("unknown account login gives a generic failure", r.status === 401 || r.status === 400);

  section("Blocked user");
  await db.collection("users").updateOne({ email }, { $set: { isBlocked: true } });
  r = await login.get("/dashboard");
  check("blocked user session is terminated", r.status === 302 && /login/.test(r.location), `${r.status} ${r.location}`);
  const blocked = new Client();
  r = await blocked.form("POST", "/login", { email, password: "NewPass@123" });
  check("blocked user cannot log in", r.status === 403 || r.status === 401 || (r.status === 302 && !/^\/$/.test(r.location)) || r.status === 400, `${r.status} ${r.location}`);

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });