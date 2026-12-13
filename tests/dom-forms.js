/* Runs the real admin + profile scripts against the real rendered pages in jsdom.
   Needs: npm i --no-save jsdom. (jsdom cannot decode images, so image *decoding* is covered by the server tests;
   file type / size messages are checked here.) */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { Client, check, section, summary, BASE } = require("./helpers");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const open = async (client, urlPath, scripts, { realFetch = true } = {}) => {
  const res = await client.get(urlPath);
  const calls = [];
  const dom = new JSDOM(res.text, { url: BASE + urlPath, runScripts: "outside-only", pretendToBeVisual: true, beforeParse(w) {
    w.confirm = () => true;
    w.HTMLElement.prototype.scrollIntoView = function () {};
    w.fetch = async (u, init = {}) => {
      const headers = { ...(init.headers instanceof w.Headers ? Object.fromEntries(init.headers) : init.headers), Cookie: client.cookieHeader() };
      // jsdom's window.fetch is non-writable, so csrf.js's wrapper assignment
      // silently no-ops here (it works in real browsers). Inject the token
      // the way the wrapper would.
      const csrfToken = w.document.querySelector('meta[name="csrf-token"]')?.content;
      if (csrfToken && !Object.keys(headers).some((k) => k.toLowerCase() === "x-csrf-token")) headers["X-CSRF-Token"] = csrfToken;
      const body = init.body instanceof w.FormData ? (() => { const f = new FormData(); for (const [k, v] of init.body.entries()) { if (typeof v === "string") f.append(k, v); else f.append(k, new Blob([], { type: "application/octet-stream" }), v && v.size ? v.name : ""); } return f; })() : init.body;
      calls.push({ url: String(u), method: init.method || "GET", body: typeof body === "string" ? body : "[form]" });
      let response;
      try { response = await fetch(new URL(u, BASE), { ...init, body, redirect: "manual", headers }); }
      catch (e) { if (process.env.DEBUG_DOM) console.log("   fetch threw:", e.message, e.cause && e.cause.message); throw e; }
      if (process.env.DEBUG_DOM) { const copy = response.clone(); copy.text().then((t) => console.log("   <-", response.status, String(u).slice(0, 40), t.slice(0, 160).replace(/\s+/g, " "))); }
      return response;
    };
  } });
  const w = dom.window;
  const run = (f) => { try { w.eval(fs.readFileSync(path.join(process.cwd(), f), "utf8")); } catch (e) { console.log("   script error in", f, e.message); } };
  scripts.forEach(run);
  return { dom, w, d: w.document, calls };
};
const text = (d, sel) => (d.querySelector(sel) ? d.querySelector(sel).textContent.trim() : "");
const fire = (w, el, type) => el.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
const set = (w, el, value) => { el.value = value; fire(w, el, "input"); fire(w, el, "change"); };
const COMMON = ["public/js/csrf.js", "public/admin/js/admin-common.js"];

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  const admin = new Client();
  await admin.form("POST", "/admin/login", { email: process.env.ADMIN_EMAIL || "admin@test.com", password: process.env.ADMIN_PASSWORD || "Admin@12345" });
  const product = await db.collection("products").findOne({ isDeleted: false });
  if (!product) throw new Error("Run tests/e2e-store.js first to seed the catalogue.");

  /* ================= ADMIN: add product ================= */
  section("Add product form (real script)");
  let { w, d, calls } = await open(admin, "/admin/products/add", [...COMMON, "public/admin/js/product-form.js"]);
  const form = d.getElementById("productForm");
  fire(w, form, "submit"); await wait(100);
  const err = (f) => text(d, `[data-error-for="${f}"]`);
  check("empty submit shows a message under every required field", err("name") === "Product name is required." && err("brand") === "Brand is required." && err("category") === "Select a category." && /at least 10/.test(err("shortDescription")) && /at least 20/.test(err("description")) && err("concentration") === "Select a concentration." && err("size") === "Choose a volume." && err("price") === "Regular price is required.", [err("name"), err("brand"), err("size")].join("|"));
  check("images error shown (needs 3)", /Add at least 3 images \(you have 0\)/.test(err("images")));
  check("a summary banner is shown and nothing was sent to the server", !d.getElementById("productFormError").hidden && calls.filter((c) => /admin\/products/.test(c.url) && c.method !== "GET").length === 0);
  check("invalid fields are highlighted", d.getElementById("name").classList.contains("invalid"));
  set(w, d.getElementById("name"), "12345"); fire(w, d.getElementById("name"), "blur");
  check("name with only digits -> 'must contain letters'", err("name") === "Product name must contain letters.");
  set(w, d.getElementById("name"), "Oud Royale"); fire(w, d.getElementById("name"), "blur");
  check("fixing the field clears its message", err("name") === "");
  check("slug and preview update live", d.getElementById("slug").value === "oud-royale" && d.getElementById("previewName").textContent === "Oud Royale");
  set(w, d.getElementById("price"), "1000"); set(w, d.getElementById("salePrice"), "1500"); fire(w, d.getElementById("salePrice"), "blur");
  check("sale price above price -> message", err("salePrice") === "Sale price must be lower than the regular price.");
  set(w, d.getElementById("salePrice"), "800"); set(w, d.getElementById("costPrice"), "300");
  check("profit margin and profit per unit are calculated live (800 sale, 300 cost -> 62.5% / ₹500)", d.getElementById("marginPct").textContent === "62.5%" && /500/.test(d.getElementById("marginAmount").textContent));
  set(w, d.getElementById("costPrice"), "1200"); fire(w, d.getElementById("costPrice"), "blur");
  check("cost above price -> message", /Cost price cannot be higher/.test(err("costPrice")));
  d.querySelector('#volumeChips .pw-chip').click();
  check("choosing a volume chip fills the size", d.getElementById("size").value === "30" && d.querySelector("#volumeChips .selected"));
  set(w, d.getElementById("stock"), "-2"); fire(w, d.getElementById("stock"), "blur");
  check("negative stock -> message", /whole number \(0 or more\)/.test(err("stock")));
  check("SKU is read-only and generated automatically", d.querySelector('input.pw-readonly[value^="Generated"]') && !d.querySelector('[name="sku"]'));
  const options = [...d.querySelectorAll("#category option")].map((o) => o.textContent.trim());
  check("category list comes from MongoDB (not hardcoded)", options.length > 2 && options.includes("＋ Add new category…"), options.join(","));

  section("Image error messages (shown while selecting)");
  const grid = d.getElementById("imageErrors");
  const addFile = async (file) => { const input = d.getElementById("imageInput"); Object.defineProperty(input, "files", { value: [file], configurable: true }); fire(w, input, "change"); await wait(150); };
  await addFile(new w.File(["hello"], "notes.txt", { type: "text/plain" }));
  check("wrong type -> message with the file name", /"notes\.txt" is not allowed\. Only JPG, PNG and WEBP/.test(grid.textContent), grid.textContent);
  await addFile(new w.File([new Uint8Array(6 * 1024 * 1024)], "huge.jpg", { type: "image/jpeg" }));
  check("over 5 MB -> message with the real size", /"huge\.jpg" is 6\.0 MB\. Each image must be 5 MB or smaller\./.test(grid.textContent), grid.textContent);
  check("errors also appear as toasts", d.querySelectorAll("#toastStack .pw-toast.error").length >= 2);
  check("rejected files are not added to the gallery", d.querySelectorAll("#imageGrid .pw-image-tile").length === 0 && /0 images/.test(d.getElementById("imageCounter").textContent));

  section("Add a category without leaving the product form");
  const sel = d.getElementById("category");
  sel.value = "__new__"; fire(w, sel, "change");
  check("choosing 'Add new category…' opens the modal", d.getElementById("newCategoryModal").classList.contains("show"));
  d.getElementById("cancelNewCategory").click();
  check("cancelling puts the select back", sel.value === "");
  sel.value = "__new__"; fire(w, sel, "change");
  set(w, d.getElementById("newCategoryName"), "Oud 22"); d.getElementById("saveNewCategory").click(); await wait(100);
  check("digits in the new category name are refused in the browser", /no numbers/.test(text(d, "#newCategoryNameError")));
  set(w, d.getElementById("newCategoryName"), "Dom Test Category"); d.getElementById("saveNewCategory").click(); await wait(600);
  check("a valid name is saved to MongoDB and selected in the form", [...sel.options].some((o) => o.textContent === "Dom Test Category") && sel.selectedOptions[0].textContent === "Dom Test Category", sel.selectedOptions[0].textContent);
  check("…and a success toast appears", [...d.querySelectorAll("#toastStack .pw-toast.success")].some((t) => /Dom Test Category/.test(t.textContent)));
  check("the modal closed", !d.getElementById("newCategoryModal").classList.contains("show"));
  await db.collection("categories").deleteMany({ name: "Dom Test Category" });

  /* ================= ADMIN: categories page ================= */
  section("Category page (real script)");
  ({ w, d, calls } = await open(admin, "/admin/categories", [...COMMON, "public/admin/js/categories.js"]));
  d.getElementById("addCategoryButton").click();
  const nm = d.getElementById("categoryName");
  set(w, nm, "Men 2");
  check("typing digits shows the message immediately", /no numbers/.test(text(d, '[data-error-for="name"]')) && nm.classList.contains("invalid"));
  fire(w, d.getElementById("categoryForm"), "submit"); await wait(100);
  check("submit is blocked (no request sent)", calls.filter((c) => c.method !== "GET").length === 0);
  set(w, nm, "Men");
  check("letters clear the message", text(d, '[data-error-for="name"]') === "");

  /* ================= ADMIN: variants + delete modal ================= */
  section("Variant form + delete confirmation");
  ({ w, d, calls } = await open(admin, `/admin/products/${product._id}/variants/add`, [...COMMON, "public/admin/js/variant-form.js"]));
  fire(w, d.getElementById("variantForm"), "submit"); await wait(100);
  const verr = (f) => text(d, `[data-error-for="${f}"]`);
  check("empty variant form: messages for size, price", verr("size") === "Choose a volume." && verr("price") === "Regular price is required.");
  check("SKU shown as automatic", /Generated automatically/.test(d.body.innerHTML));
  ({ w, d, calls } = await open(admin, `/admin/products/${product._id}`, [...COMMON, "public/admin/js/product-details.js"]));
  d.getElementById("deleteProductBtn").click();
  const confirmBtn = d.getElementById("pwDeleteConfirm");
  check("delete modal opens with the confirm button disabled", d.getElementById("pwDeleteModal").classList.contains("show") && confirmBtn.disabled);
  check("delete modal is checkbox-only (no type-to-confirm input)", !d.getElementById("pwDeleteType"));
  d.getElementById("pwDeleteUnderstand").checked = true; fire(w, d.getElementById("pwDeleteUnderstand"), "change");
  check("ticking 'I understand' enables the confirm button", !confirmBtn.disabled);
  check("the 'hide instead' alternative is offered", !d.getElementById("pwDeleteAlt").hidden);
  d.querySelector("#pwDeleteModal .modal-cancel").click();
  check("Cancel closes the modal without deleting", !d.getElementById("pwDeleteModal").classList.contains("show") && calls.filter((c) => c.method === "DELETE").length === 0);

  /* ================= ADMIN: coupon dates ================= */
  section("Coupon form dates");
  ({ w, d, calls } = await open(admin, "/admin/coupons", [...COMMON, "public/admin/js/coupons.js"]));
  d.getElementById("addCouponButton").click();
  check("the browser date pickers have a minimum (now)", Boolean(d.getElementById("couponStarts").min) && Boolean(d.getElementById("couponExpires").min));
  set(w, d.getElementById("couponCode"), "DOMTEST"); set(w, d.getElementById("couponValue"), "10");
  set(w, d.getElementById("couponStarts"), "2020-01-01T10:00");
  fire(w, d.getElementById("couponForm"), "submit"); await wait(100);
  check("past start date -> message, nothing sent", /Start date cannot be in the past/.test(text(d, "#couponFormError")) && calls.filter((c) => c.method !== "GET").length === 0, text(d, "#couponFormError"));
  const future = (days) => new Date(Date.now() + days * 864e5 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  set(w, d.getElementById("couponStarts"), future(5)); set(w, d.getElementById("couponExpires"), future(2));
  fire(w, d.getElementById("couponForm"), "submit"); await wait(100);
  check("expiry before start -> message", /Expiry date must be after the start date/.test(text(d, "#couponFormError")));

  /* ================= PROFILE ================= */
  await db.collection("users").deleteMany({ email: "test-domprofile@example.com" });
  await db.collection("users").insertOne({ name: "Dom Profile", username: "domp", email: "test-domprofile@example.com", password: await bcrypt.hash("Test@12345", 10), role: "customer", isVerified: true, isBlocked: false, createdAt: new Date(), updatedAt: new Date() });
  const cust = new Client();
  await cust.form("POST", "/login", { email: "test-domprofile@example.com", password: "Test@12345" });
  const PCOMMON = ["public/js/csrf.js", "public/user/js/notify.js", "public/user/js/profile.js"];
  const dcl = (w) => w.document.dispatchEvent(new w.Event("DOMContentLoaded"));

  section("Edit profile (real script)");
  ({ w, d, calls } = await open(cust, "/edit-profile", PCOMMON)); dcl(w);
  check("date of birth picker is limited to today", d.getElementById("dateOfBirth").max === new Date().toISOString().slice(0, 10));
  set(w, d.getElementById("dateOfBirth"), "2999-01-01");
  fire(w, d.getElementById("editProfileForm"), "submit"); await wait(100);
  check("future date -> message under the field + error toast, nothing sent", /cannot be in the future/.test(text(d, ".field-error-text")) && d.querySelector(".pw-toast.error") && calls.filter((c) => c.method === "POST").length === 0, text(d, ".field-error-text"));
  set(w, d.getElementById("dateOfBirth"), "1994-02-03"); set(w, d.getElementById("fullName"), "Ab");
  fire(w, d.getElementById("editProfileForm"), "submit"); await wait(100);
  check("short name -> message", /at least 3 characters/.test([...d.querySelectorAll(".field-error-text")].map((e) => e.textContent).join(" ")));
  set(w, d.getElementById("fullName"), "Dom Profile Edited"); set(w, d.getElementById("profilePhone"), "9876543210");
  fire(w, d.getElementById("editProfileForm"), "submit"); await wait(700);
  if (process.env.DEBUG_DOM) { await wait(1500); console.log("   calls:", JSON.stringify(calls.filter((c) => c.method === "POST")), "toasts:", [...d.querySelectorAll(".pw-toast")].map((t) => t.textContent)); }
  if (process.env.DEBUG_DOM) console.log("   field errors:", [...d.querySelectorAll(".field-error-text")].map((e) => e.textContent).filter(Boolean), "dob:", d.getElementById("dateOfBirth").value, "phone:", d.getElementById("profilePhone").value);
  check("Save changes -> success toast 'Profile updated successfully.'", [...d.querySelectorAll(".pw-toast.success")].some((t) => /Profile updated successfully/.test(t.textContent)), [...d.querySelectorAll(".pw-toast")].map((t) => t.textContent).join("|"));
  check("the data really was saved", (await db.collection("users").findOne({ email: "test-domprofile@example.com" })).name === "Dom Profile Edited");
  const photo = d.getElementById("profilePhotoInput");
  Object.defineProperty(photo, "files", { value: [new w.File(["x"], "doc.pdf", { type: "application/pdf" })], configurable: true });
  fire(w, photo, "change");
  check("wrong photo type -> error toast", [...d.querySelectorAll(".pw-toast.error")].some((t) => /JPG, PNG or WEBP/.test(t.textContent)));
  Object.defineProperty(photo, "files", { value: [new w.File([new Uint8Array(3 * 1024 * 1024)], "big.png", { type: "image/png" })], configurable: true });
  fire(w, photo, "change");
  check("photo over 2 MB -> error toast with its size", [...d.querySelectorAll(".pw-toast.error")].some((t) => /3\.0 MB.*2 MB/.test(t.textContent)));

  section("Change password (real script)");
  ({ w, d, calls } = await open(cust, "/change-password", PCOMMON)); dcl(w);
  fire(w, d.getElementById("changePasswordForm"), "submit"); await wait(100);
  check("empty form -> messages + toast", /current password/i.test(text(d, ".field-error-text")) && d.querySelector(".pw-toast.error") && calls.filter((c) => c.method === "POST").length === 0);
  set(w, d.getElementById("currentPassword"), "Test@12345"); set(w, d.getElementById("newPassword"), "weak"); set(w, d.getElementById("confirmNewPassword"), "weak");
  check("strength meter reacts", /WEAK|NONE/.test(d.getElementById("passwordStrengthText").textContent));
  fire(w, d.getElementById("changePasswordForm"), "submit"); await wait(100);
  check("weak password -> message", [...d.querySelectorAll(".field-error-text")].some((e) => /8\+ characters/.test(e.textContent)));
  set(w, d.getElementById("newPassword"), "Brand@12345"); set(w, d.getElementById("confirmNewPassword"), "Brand@12345");
  check("strong password -> STRONG", d.getElementById("passwordStrengthText").textContent === "STRONG");
  set(w, d.getElementById("currentPassword"), "Wrong@12345");
  fire(w, d.getElementById("changePasswordForm"), "submit"); await wait(2500);
  check("wrong current password -> error toast from the server", [...d.querySelectorAll(".pw-toast.error")].some((t) => /current password is incorrect/i.test(t.textContent)));
  set(w, d.getElementById("currentPassword"), "Test@12345");
  fire(w, d.getElementById("changePasswordForm"), "submit"); await wait(3000);
  check("correct data -> toast 'Password updated successfully.'", [...d.querySelectorAll(".pw-toast.success")].some((t) => t.textContent.includes("Password updated successfully.")), [...d.querySelectorAll(".pw-toast")].map((t) => t.textContent).join("|"));
  check("the form was reset after success", d.getElementById("newPassword").value === "");

  section("Change email → OTP page (real scripts)");
  const cust2 = new Client();
  await cust2.form("POST", "/login", { email: "test-domprofile@example.com", password: "Brand@12345" });
  ({ w, d, calls } = await open(cust2, "/change-email", PCOMMON)); dcl(w);
  set(w, d.getElementById("emailCurrentPassword"), "Brand@12345"); set(w, d.getElementById("newEmail"), "test-domnew@example.com"); set(w, d.getElementById("confirmNewEmail"), "test-domnew@example.com");
  fs.writeFileSync("/tmp/mails.log", "");
  fire(w, d.getElementById("changeEmailForm"), "submit"); await wait(1500);
  const sent = calls.find((c) => /change-email$/.test(c.url));
  check("the form POSTs to /change-email (it never did before: it jumped straight to the OTP page)", sent && sent.method === "POST" && /test-domnew@example\.com/.test(sent.body), JSON.stringify(sent));
  check("success toast says where the code was sent", [...d.querySelectorAll(".pw-toast.success")].some((t) => /test-domnew@example\.com/.test(t.textContent)), [...d.querySelectorAll(".pw-toast")].map((t) => t.textContent).join("|"));
  const mail = fs.readFileSync("/tmp/mails.log", "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).reverse().find((m) => m.to === "test-domnew@example.com");
  const otp = mail && mail.html.match(/<h1[^>]*>(\d{6})<\/h1>/)[1];
  check("the OTP e-mail went to the new address", /^\d{6}$/.test(otp || ""));
  ({ w, d, calls } = await open(cust2, "/change-email-otp", PCOMMON)); dcl(w);
  const boxes = [...d.querySelectorAll("[data-otp-digit]")];
  check("OTP page has six boxes and one hidden otp field", boxes.length === 6 && d.querySelectorAll('input[name="otp"]').length === 1);
  boxes.forEach((b, i) => set(w, b, otp[i]));
  check("the six boxes are combined into the hidden field", d.querySelector('input[name="otp"]').value === otp);
  fire(w, d.getElementById("ceOtpForm"), "submit"); await wait(1200);
  const verify = calls.find((c) => /change-email-otp$/.test(c.url) && c.method === "POST");
  check("exactly one otp value is sent", verify && JSON.parse(verify.body).otp === otp, verify && verify.body);
  check("success toast shown", [...d.querySelectorAll(".pw-toast.success")].some((t) => /Email address updated successfully/.test(t.textContent)), [...d.querySelectorAll(".pw-toast")].map((t) => t.textContent).join("|"));
  check("e-mail changed in MongoDB", Boolean(await db.collection("users").findOne({ email: "test-domnew@example.com" })));
  await db.collection("users").deleteMany({ email: { $in: ["test-domnew@example.com", "test-domprofile@example.com"] } });
  await db.collection("users").deleteMany({ email: "test-dom@example.com" });

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });