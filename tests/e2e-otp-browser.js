/* Browser-style test of the OTP / forgot-password flow: real rendered pages, real main.js + otp.js in jsdom.
   Needs: npm i --no-save jsdom */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { Client, check, section, summary, BASE } = require("./helpers");

const MAIL_LOG = process.env.TEST_MAIL_LOG || "/tmp/mails.log";
const EMAIL = "test-otp@example.com";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lastOtp = (email) => {
  const mails = fs.readFileSync(MAIL_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).reverse();
  const m = mails.find((x) => x.to === email);
  const match = m && (m.html || "").match(/<h1[^>]*>(\d{6})<\/h1>/);
  return match ? match[1] : null;
};

// Loads a page in jsdom with the real scripts. Submitting a form does not navigate; it records what the browser would send.
const open = async (client, urlPath) => {
  const res = await client.get(urlPath);
  const dom = new JSDOM(res.text, { url: BASE + urlPath, runScripts: "outside-only", pretendToBeVisual: true, beforeParse(window) {
    window.alert = (m) => { window.__alerts.push(m); };
    window.__alerts = [];
    window.fetch = async (u, init = {}) => {
      const headers = { ...(init.headers instanceof window.Headers ? Object.fromEntries(init.headers) : init.headers), Cookie: client.cookieHeader() };
      // jsdom: csrf.js wrapper cannot replace window.fetch (non-writable); inject like it would in a browser.
      const csrfToken = window.document.querySelector('meta[name="csrf-token"]')?.content;
      if (csrfToken && !Object.keys(headers).some((k) => k.toLowerCase() === "x-csrf-token")) headers["X-CSRF-Token"] = csrfToken;
      const r = await fetch(new URL(u, BASE), { ...init, redirect: "manual", headers });
      return r;
    };
  } });
  const w = dom.window;
  w.__posted = null;
  w.HTMLFormElement.prototype.submit = function () { w.__posted = { action: this.getAttribute("action"), body: new URLSearchParams(new w.FormData(this)).toString() }; };
  w.document.addEventListener("submit", (e) => { e.preventDefault(); w.__posted = { action: e.target.getAttribute("action"), body: new URLSearchParams(new w.FormData(e.target)).toString() }; });
  const run = (f) => { try { w.eval(fs.readFileSync(path.join(process.cwd(), f), "utf8")); } catch (e) { console.log("   script error in", f, e.message); } };
  run("public/js/csrf.js"); run("public/user/js/main.js"); run("public/user/js/otp.js");
  return dom;
};

const typeCode = (w, code) => {
  const boxes = w.document.querySelectorAll("[data-otp-digit]");
  boxes.forEach((b, i) => { b.value = code[i] || ""; b.dispatchEvent(new w.Event("input", { bubbles: true })); });
};
const submit = async (client, dom) => {
  const w = dom.window; w.__posted = null;
  const form = w.document.querySelector("#resetOtpForm, #verifyOtpForm");
  form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  if (!w.__posted) return null;
  return client.raw("POST", w.__posted.action, { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: w.__posted.body });
};

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  await db.collection("users").deleteMany({ email: EMAIL });
  await db.collection("otps").deleteMany({ email: EMAIL });
  await db.collection("users").insertOne({ name: "Otp Tester", username: "otp_t", email: EMAIL, password: await bcrypt.hash("Old@12345", 10), role: "customer", isVerified: true, isBlocked: false, createdAt: new Date(), updatedAt: new Date() });
  fs.writeFileSync(MAIL_LOG, "");

  section("The reported bug, reproduced at the HTTP level");
  const raw = new Client(); await raw.get("/login");
  const arr = new URLSearchParams(); arr.append("email", EMAIL); "123456".split("").forEach((d) => arr.append("otp", d)); arr.append("_csrf", raw.csrf);
  let r = await raw.raw("POST", "/reset-otp", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: arr.toString() });
  check("six separate otp fields no longer produce 'expected string, received array'", !/expected string/.test(r.text), r.text.slice(0, 80));
  check("the response is a rendered page, not plain text", /<html/i.test(r.text), r.text.slice(0, 60));
  r = await raw.raw("POST", "/reset-otp", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `email=${EMAIL}&otp[a]=1&_csrf=${raw.csrf}` });
  check("an object-shaped otp is rejected with a friendly message", r.status === 400 && /6-digit code/.test(r.text) && !/expected/.test(r.text));

  section("Forgot Password → Email → OTP page (real browser scripts)");
  const c = new Client();
  let dom = await open(c, "/forgot-password");
  dom.window.document.getElementById("forgotEmail").value = EMAIL;
  dom.window.__posted = null;
  dom.window.document.getElementById("forgotPasswordForm").dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
  r = await c.raw("POST", dom.window.__posted.action, { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: dom.window.__posted.body });
  check("forgot-password form posts and redirects to the OTP page", r.status === 302 && /reset-otp\?email=/.test(r.location), `${r.status} ${r.location}`);
  r = await c.raw("POST", "/forgot-password", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `email=not-an-email&_csrf=${c.csrf}` });
  check("invalid email shows a friendly message on the form page", r.status === 400 && /valid email address/.test(r.text) && /<html/i.test(r.text));
  const otp1 = lastOtp(EMAIL);
  check("OTP email generated", /^\d{6}$/.test(otp1 || ""), otp1);

  section("Reset OTP page");
  dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`);
  let w = dom.window; let d = w.document;
  check("page has six digit boxes and ONE hidden otp field", d.querySelectorAll("[data-otp-digit]").length === 6 && d.querySelectorAll('[name="otp"]').length === 1);
  check("cooldown timer starts from the server value (≈60s) and resend is disabled", Number(d.getElementById("resetOtpCountdown").textContent.trim()) > 50 && d.getElementById("resetResendOtp").disabled === true, d.getElementById("resetOtpCountdown").textContent);
  typeCode(w, "12345");
  r = await submit(c, dom);
  check("incomplete code is blocked in the browser with an inline message (no alert, no request)", r === null && /complete 6-digit/.test(d.getElementById("otpFeedback").textContent) && w.__alerts.length === 0);
  typeCode(w, "000000" === otp1 ? "111111" : "000000");
  const wrongPost = (() => w.__posted)();
  r = await submit(c, dom);
  check("submit sends exactly ONE otp parameter with all six digits", (w.__posted.body.match(/(^|&)otp=/g) || []).length === 1 && /otp=\d{6}(&|$)/.test(w.__posted.body), w.__posted.body.replace(/_csrf=[^&]+/, "_csrf=…"));
  check("wrong OTP re-renders the OTP page with a friendly message", r.status === 400 && /Invalid OTP\. Please try again\. 4 attempts remaining/.test(r.text) && /<html/i.test(r.text), r.text.slice(0, 160).replace(/\s+/g, " "));

  const again = await submit(c, dom);
  check("a second click on Verify is ignored (no duplicate submission)", again === null);

  section("Resend + old OTP invalidation");
  dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`); w = dom.window; d = w.document;
  d.getElementById("resetResendOtp").disabled = false; d.getElementById("resetResendOtp").click(); await wait(500);
  check("clicking Resend during the cooldown is refused with a friendly message", /wait \d+ seconds/.test(d.getElementById("otpFeedback").textContent), d.getElementById("otpFeedback").textContent);
  await db.collection("otps").updateMany({ email: EMAIL }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  d.getElementById("resetResendOtp").disabled = false; d.getElementById("resetResendOtp").click(); await wait(900);
  check("resend after the cooldown succeeds and the timer restarts", /new OTP has been sent/.test(d.getElementById("otpFeedback").textContent) && d.getElementById("resetResendOtp").disabled === true && Number(d.getElementById("resetOtpCountdown").textContent) > 50, d.getElementById("otpFeedback").textContent);
  const otp2 = lastOtp(EMAIL);
  check("a different OTP was emailed", /^\d{6}$/.test(otp2) && otp2 !== otp1);
  typeCode(w, otp1);
  r = await submit(c, dom);
  check("the OLD OTP is no longer accepted", r.status === 400 && /Invalid OTP/.test(r.text), `${r.status} ${r.text.slice(0, 100)}`);

  section("Expiry");
  await db.collection("otps").updateMany({ email: EMAIL, isUsed: false }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`); w = dom.window;
  typeCode(w, otp2); r = await submit(c, dom);
  check("an expired OTP shows 'Your OTP has expired. Request a new OTP.'", r.status === 400 && /Your OTP has expired\. Request a new OTP\./.test(r.text), r.text.slice(0, 120));
  await db.collection("otps").updateMany({ email: EMAIL }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`); w = dom.window; d = w.document;
  check("after expiry the resend button is available immediately", d.getElementById("resetResendOtp").disabled === false);
  d.getElementById("resetResendOtp").click(); await wait(900);
  const otp3 = lastOtp(EMAIL);
  check("a new OTP can be requested after expiry", otp3 && otp3 !== otp2, `${otp2} -> ${otp3}`);

  section("Attempt limit");
  let lastMsg = "";
  for (let i = 0; i < 5; i += 1) {
    dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`); w = dom.window; // a real browser reloads the page after each submit
    typeCode(w, otp3 === "999999" ? "888888" : "999999"); r = await submit(c, dom); lastMsg = r.text;
  }
  check("5 wrong tries lock the OTP", /Too many incorrect attempts\. Request a new OTP\./.test(lastMsg), lastMsg.slice(0, 120));
  dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`); w = dom.window;
  typeCode(w, otp3); r = await submit(c, dom);
  check("even the correct code is refused once locked", r.status === 400 && !/reset-password/.test(r.location || ""));
  await db.collection("otps").updateMany({ email: EMAIL }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`); w = dom.window;
  w.document.getElementById("resetResendOtp").click(); await wait(900);
  const otp4 = lastOtp(EMAIL);

  section("Verify → Reset password → Login");
  r = await c.get("/reset-password");
  check("reset-password page is not reachable before verification (friendly redirect)", r.status === 302 && /forgot-password/.test(r.location));
  r = await c.get("/forgot-password");
  check("…and the forgot-password page explains why", /verify your OTP first/.test(r.text));
  dom = await open(c, `/reset-otp?email=${encodeURIComponent(EMAIL)}`); w = dom.window;
  typeCode(w, otp4); r = await submit(c, dom);
  check("correct OTP → redirected to the reset-password page", r.status === 302 && /reset-password/.test(r.location), `${r.status} ${r.location}`);
  r = await c.get("/reset-password");
  check("reset-password page renders", r.status === 200 && /id="resetPasswordForm"/.test(r.text));
  r = await c.form("POST", "/reset-password", { password: "short", confirmPassword: "short" });
  check("weak password rejected with a message on the page", r.status === 400 && /<html/i.test(r.text) && /assword/.test(r.text));
  r = await c.form("POST", "/reset-password", { password: "NewPass@123", confirmPassword: "NewPass@123" });
  check("password reset succeeds and redirects to login", r.status === 302 && /login/.test(r.location), `${r.status} ${r.location} ${r.text.slice(0, 100)}`);
  r = await c.get("/login");
  check("login page shows 'Password updated successfully'", /Password updated successfully/.test(r.text));
  r = await c.get("/login");
  check("…only once", !/Password updated successfully/.test(r.text));
  r = await c.form("POST", "/reset-password", { password: "Another@123", confirmPassword: "Another@123" });
  check("the reset session cannot be reused after success", r.status === 302 && /forgot-password/.test(r.location));
  const login = new Client();
  r = await login.form("POST", "/login", { email: EMAIL, password: "Old@12345" });
  check("old password stopped working", r.status === 401 || r.status === 400);
  r = await login.form("POST", "/login", { email: EMAIL, password: "NewPass@123" });
  check("new password logs in", r.status === 302 && r.location === "/");
  check("no password-reset OTP is left usable", (await db.collection("otps").countDocuments({ email: EMAIL, purpose: "password-reset", isUsed: false })) === 0);

  section("Signup verification page (same bug, same fix)");
  await db.collection("users").deleteMany({ email: "test-otp2@example.com" });
  const s = new Client();
  await s.form("POST", "/signup", { name: "Second Tester", username: "second_t", email: "test-otp2@example.com", password: "Test@12345", confirmPassword: "Test@12345", terms: "accepted" });
  dom = await open(s, "/verify-otp?email=test-otp2%40example.com"); w = dom.window; d = w.document;
  check("verify page has one hidden otp field and six unnamed digit boxes", d.querySelectorAll('[name="otp"]').length === 1 && d.querySelectorAll("[data-otp-digit]").length === 6);
  typeCode(w, "12345"); r = await submit(s, dom);
  check("incomplete code blocked with inline message", r === null && /6-digit/.test(d.getElementById("otpFeedback").textContent));
  typeCode(w, lastOtp("test-otp2@example.com") === "000000" ? "111111" : "000000"); r = await submit(s, dom);
  check("wrong code shows friendly message", r.status === 400 && /Invalid OTP\. Please try again/.test(r.text));
  dom = await open(s, "/verify-otp?email=test-otp2%40example.com"); w = dom.window;
  typeCode(w, lastOtp("test-otp2@example.com")); r = await submit(s, dom);
  check("correct code verifies the account and redirects to login", r.status === 302 && /login/.test(r.location), `${r.status} ${r.location}`);
  r = await s.get("/login");
  check("login page shows 'Email verified successfully'", /Email verified successfully/.test(r.text));
  await db.collection("users").deleteMany({ email: { $in: [EMAIL, "test-otp2@example.com"] } });

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });