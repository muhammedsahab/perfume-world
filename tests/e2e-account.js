/* End-to-end tests: sessions + Back button, role separation, profile, addresses, change email/password,
   checkout, Cash on Delivery orders, order management. Needs the mail stub (OTP e-mails in /tmp/mails.log). */
require("dotenv").config();
const fs = require("fs");
const mongoose = require("mongoose");
const { Client, check, section, summary, makeImage } = require("./helpers");

const MAIL_LOG = process.env.TEST_MAIL_LOG || "/tmp/mails.log";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@test.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Admin@12345";
const PASS = "Test@12345";

const lastMail = (email) => {
  const mails = fs.readFileSync(MAIL_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).reverse();
  return mails.find((m) => m.to === email);
};
const lastOtp = (email) => {
  const m = lastMail(email);
  const match = m && (m.html || "").match(/<h1[^>]*>(\d{6})<\/h1>/);
  return match ? match[1] : null;
};

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  for (const c of ["products", "categories", "carts", "wishlists", "reviews", "coupons", "orders", "addresses"]) await db.collection(c).deleteMany({});
  await db.collection("users").deleteMany({ email: /^test-acc.*@example\.com$/ });
  await db.collection("otps").deleteMany({ email: /^test-acc.*@example\.com$/ });
  fs.writeFileSync(MAIL_LOG, "");

  const admin = new Client();
  await admin.form("POST", "/admin/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });

  // ---------- catalogue ----------
  const catId = (await admin.json("POST", "/admin/categories", { name: "Men" })).json.category._id;
  let n = 0;
  const files = async () => { const out = []; for (let i = 0; i < 3; i += 1) { n += 1; out.push({ field: "images", buffer: await makeImage(450, { r: (n * 41) % 255, g: (n * 83) % 255, b: (n * 29) % 255 }), name: `i${i}.jpg`, type: "image/jpeg" }); } return out; };
  const product = async (name, price, stock, sale = "") => {
    const res = await admin.multipart("POST", "/admin/products", { name, brand: "Dior", category: catId, isListed: "true", shortDescription: `${name}, a lovely scent.`, description: `${name} is a lovely fragrance by Dior.`, concentration: "Eau de Parfum", size: "100", price: String(price), salePrice: String(sale), costPrice: "100", stock: String(stock), lowStockThreshold: "2" }, await files());
    if (res.status !== 201) throw new Error("seed failed " + res.text);
    const doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(res.json.productId) });
    return { id: res.json.productId, v: String(doc.variants[0]._id) };
  };
  const pA = await product("Alpha Scent", 5000, 10, 4000);
  const pB = await product("Bravo Scent", 3000, 1);

  const newCustomer = async (tag) => {
    const c = new Client();
    const email = `test-acc-${tag}@example.com`;
    await c.form("POST", "/signup", { name: `Acc ${tag}`, username: `acc_${tag}`, email, password: PASS, confirmPassword: PASS, terms: "accepted" });
    await c.form("POST", "/verify-otp", { email, otp: lastOtp(email) });
    const login = await c.form("POST", "/login", { email, password: PASS });
    return { c, email, login };
  };

  /* ================================================== */
  section("Session separation: admin and customer in ONE browser");
  const both = new Client();
  await both.form("POST", "/admin/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  const em = "test-acc-both@example.com";
  await both.form("POST", "/signup", { name: "Both Person", username: "both_p", email: em, password: PASS, confirmPassword: PASS, terms: "accepted" });
  await both.form("POST", "/verify-otp", { email: em, otp: lastOtp(em) });
  let r = await both.form("POST", "/login", { email: em, password: PASS });
  check("customer logs in while admin is signed in", r.status === 302 && r.location === "/");
  r = await both.get("/admin/products");
  check("admin is STILL signed in after the customer login", r.status === 200 && /Luxury Fragrance Catalog/.test(r.text), `${r.status} ${r.location}`);
  r = await both.form("POST", "/logout", {});
  check("customer logout redirects to login", r.status === 302 && /login/.test(r.location));
  r = await both.get("/admin/products");
  check("admin STILL signed in after the customer logout", r.status === 200);
  r = await both.get("/dashboard");
  check("customer session is gone", r.status === 302 && /login/.test(r.location));
  r = await both.multipart("POST", "/admin/products", { name: "x" }, []);
  check("admin can still use the product API (no surprise logout while adding a product)", r.status === 400 && r.json && Array.isArray(r.json.errors), `${r.status} ${r.text.slice(0, 80)}`);
  await both.form("POST", "/forgot-password", { email: em });
  r = await both.get("/admin/dashboard");
  check("a customer password-reset flow does not touch the admin session", r.status === 200);
  r = await both.form("POST", "/admin/logout", {});
  check("admin logout redirects to the admin login page", r.status === 302 && /admin\/login/.test(r.location));
  r = await both.get("/admin/dashboard");
  check("admin is signed out", r.status === 302);

  /* ================================================== */
  section("Login rules: admin credentials on the customer login, Back button, cache");
  const g = new Client();
  r = await g.form("POST", "/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  check("admin email + password on the customer login shows a clear error", r.status === 403 && /Administrator accounts cannot sign in here/.test(r.text), `${r.status} ${r.text.slice(0, 80)}`);
  r = await g.get("/dashboard");
  check("…and no customer session was created", r.status === 302);
  r = await g.form("POST", "/login", { email: ADMIN_EMAIL, password: "Wrong@12345" });
  check("wrong password on an admin email gives the generic error (no role leak)", r.status === 401 && /Invalid email or password/.test(r.text) && !/Administrator/.test(r.text));
  r = await g.get("/login?error=admin");
  check("login error codes map to fixed messages", /Administrator accounts cannot sign in here/.test(r.text));
  r = await g.get("/login?error=" + encodeURIComponent("<script>alert(1)</script>Phishing text"));
  check("arbitrary text in ?error= is NOT shown", !/Phishing/.test(r.text));
  const admAsUser = new Client();
  r = await admAsUser.form("POST", "/admin/login", { email: "test-acc-nobody@example.com", password: PASS });
  check("customer / unknown credentials on the admin login are rejected", r.status === 401 || r.status === 400);

  const { c: alice, email: aliceEmail, login } = await newCustomer("alice");
  check("customer signs in and lands on the home page", login.status === 302 && login.location === "/");
  r = await alice.get("/login");
  check("signed-in customer opening /login is redirected home (Back button)", r.status === 302 && r.location === "/", `${r.status} ${r.location}`);
  r = await alice.get("/signup");
  check("…same for /signup", r.status === 302 && r.location === "/");
  r = await alice.get("/forgot-password");
  check("…same for /forgot-password", r.status === 302 && r.location === "/");
  r = await alice.get("/verify-otp?email=x%40y.com");
  check("…same for /verify-otp", r.status === 302 && r.location === "/");
  r = await alice.form("POST", "/login", { email: aliceEmail, password: PASS });
  check("posting the login form again does not loop (redirect home once)", r.status === 302 && r.location === "/");
  r = await alice.get("/");
  check("home page loads (no redirect loop)", r.status === 200);
  for (const url of ["/dashboard", "/edit-profile", "/cart", "/my-orders", "/wishlist", "/address-management"]) {
    r = await alice.get(url);
    check(`${url} is never cached for a signed-in customer`, r.status === 200 && /no-store/.test(r.headers.get("cache-control") || ""), `${r.status} ${r.headers.get("cache-control")}`);
  }
  const loginPage = await new Client().get("/login");
  check("login page is not cacheable", /no-store/.test(loginPage.headers.get("cache-control") || "") && /no-cache/.test(loginPage.headers.get("cache-control") || ""));
  r = await alice.form("POST", "/logout", {});
  check("logout destroys the session and goes to login", r.status === 302 && /login/.test(r.location));
  check("session cookie is cleared", !alice.cookies["perfume.sid"]);
  r = await alice.get("/dashboard");
  check("protected page after logout redirects to login (Back/Forward safe)", r.status === 302 && /login/.test(r.location));
  r = await alice.get("/login");
  check("login page is shown again after logout (no redirect loop)", r.status === 200);

  // return to the page the visitor wanted
  const visitor = new Client();
  r = await visitor.get("/my-orders");
  check("guest opening a protected page is redirected to login", r.status === 302 && /login/.test(r.location));
  r = await visitor.form("POST", "/login", { email: aliceEmail, password: PASS });
  check("after login the customer returns to the page they wanted", r.status === 302 && r.location === "/my-orders", `${r.status} ${r.location}`);
  await visitor.form("POST", "/logout", {});
  r = await visitor.get("/login?next=//evil.example.com");
  r = await visitor.form("POST", "/login", { email: aliceEmail, password: PASS });
  check("no open redirect: default destination is the home page", r.status === 302 && r.location === "/");
  const blockedUser = await db.collection("users").findOne({ email: aliceEmail });
  await db.collection("users").updateOne({ _id: blockedUser._id }, { $set: { isBlocked: true } });
  r = await visitor.get("/dashboard");
  check("a blocked customer loses access immediately", r.status === 302 && /login/.test(r.location));
  await db.collection("users").updateOne({ _id: blockedUser._id }, { $set: { isBlocked: false } });
  await visitor.get("/login");

  /* ================================================== */
  section("Dashboard and profile page");
  const u1 = await newCustomer("profile");
  const me = u1.c;
  r = await me.get("/dashboard");
  check("dashboard renders for a new user", r.status === 200 && /Acc profile/.test(r.text));
  check("new user gets an initial avatar instead of a broken image", /pw-avatar-initial/.test(r.text) && !/default-avatar/.test(r.text));
  check("no recent orders / rewards / redeem-points demo content", !/Recent Orders|Redeem|Reward|Loyalty|Dubai|Premium Member|Lumière/i.test(r.text));
  check("dashboard shows real counters and a way to add an address", /TOTAL ORDERS/.test(r.text) && /ADD ADDRESS/.test(r.text));
  r = await me.get("/edit-profile");
  const today = new Date().toISOString().slice(0, 10);
  check("edit-profile page: avatar placeholder + date picker limited to today", /pw-avatar-initial/.test(r.text) && new RegExp(`max="${today}"`).test(r.text));
  check("edit-profile loads the toast + validation scripts", /notify\.js/.test(r.text) && /profile\.js/.test(r.text));

  const editBase = { name: "Profile Person", phone: "9876543210", dateOfBirth: "1995-06-15", gender: "Female", removeProfilePhoto: "false" };
  r = await me.multipart("POST", "/edit-profile", { ...editBase, dateOfBirth: "2999-01-01" }, []);
  check("future date of birth rejected (server) with a clear message", r.status === 400 && r.json.fieldErrors.dateOfBirth === "Date of birth cannot be in the future.", JSON.stringify(r.json));
  r = await me.multipart("POST", "/edit-profile", { ...editBase, dateOfBirth: "1800-01-01" }, []);
  check("unrealistic old date rejected", r.status === 400 && r.json.fieldErrors.dateOfBirth);
  r = await me.multipart("POST", "/edit-profile", { ...editBase, name: "Ab" }, []);
  check("short name rejected with a field message", r.status === 400 && r.json.fieldErrors.name);
  r = await me.multipart("POST", "/edit-profile", { ...editBase, phone: "12345" }, []);
  check("invalid phone rejected", r.status === 400 && r.json.fieldErrors.phone);
  r = await me.multipart("POST", "/edit-profile", editBase, []);
  check("Save changes returns a success JSON message (shown as a toast)", r.status === 200 && r.json.success && /Profile updated successfully/.test(r.json.message), JSON.stringify(r.json));
  let dbu = await db.collection("users").findOne({ email: u1.email });
  check("profile saved in MongoDB", dbu.name === "Profile Person" && dbu.phone === "9876543210" && dbu.gender === "Female");
  const png = await makeImage(400, { r: 10, g: 120, b: 200 }, "png");
  r = await me.multipart("POST", "/edit-profile", editBase, [{ field: "profilePhoto", buffer: png, name: "me.png", type: "image/png" }]);
  check("profile photo upload works and returns the image path", r.status === 200 && /^\/uploads\//.test(r.json.profileImage), JSON.stringify(r.json));
  const photoPath = r.json.profileImage;
  check("uploaded photo is served", (await me.get(photoPath)).status === 200);
  r = await me.get("/dashboard");
  check("dashboard now shows the photo", r.text.includes(photoPath));
  r = await me.multipart("POST", "/edit-profile", editBase, [{ field: "profilePhoto", buffer: Buffer.from("not an image"), name: "evil.exe", type: "application/x-msdownload" }]);
  check("wrong file type gets a friendly JSON error (no raw text)", r.status === 400 && /Only|JPG|PNG|WEBP|image/i.test(r.json.message || ""), r.text.slice(0, 100));
  r = await me.multipart("POST", "/edit-profile", editBase, [{ field: "profilePhoto", buffer: Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024, 1)]), name: "huge.png", type: "image/png" }]);
  check("photo over 2 MB gets a friendly message", r.status === 400 && /2 MB/.test(r.json.message || ""), r.json && r.json.message);
  r = await me.multipart("POST", "/edit-profile", { ...editBase, removeProfilePhoto: "true" }, []);
  check("remove photo works (back to the initial avatar)", r.status === 200 && r.json.profileImage === "");
  r = await me.get(photoPath);
  check("the old photo file was deleted", r.status === 404);

  /* ================================================== */
  section("Change password");
  r = await me.json("POST", "/change-password", { currentPassword: "Wrong@12345", newPassword: "Brand@12345", confirmNewPassword: "Brand@12345" });
  check("wrong current password -> message on the field", r.status === 400 && r.json.fieldErrors.currentPassword, JSON.stringify(r.json));
  r = await me.json("POST", "/change-password", { currentPassword: PASS, newPassword: "weak", confirmNewPassword: "weak" });
  check("weak new password rejected", r.status === 400 && r.json.fieldErrors.newPassword);
  r = await me.json("POST", "/change-password", { currentPassword: PASS, newPassword: "Brand@12345", confirmNewPassword: "Other@12345" });
  check("mismatch rejected", r.status === 400 && r.json.fieldErrors.confirmNewPassword);
  r = await me.json("POST", "/change-password", { currentPassword: PASS, newPassword: PASS, confirmNewPassword: PASS });
  check("same-as-old password rejected", r.status === 400);
  r = await me.json("POST", "/change-password", { currentPassword: PASS, newPassword: "Brand@12345", confirmNewPassword: "Brand@12345" });
  check("password updated -> 'Password updated successfully.' message", r.status === 200 && r.json.message === "Password updated successfully.", JSON.stringify(r.json));
  const re = new Client();
  r = await re.form("POST", "/login", { email: u1.email, password: PASS });
  check("old password no longer works", r.status === 401);
  r = await re.form("POST", "/login", { email: u1.email, password: "Brand@12345" });
  check("new password works", r.status === 302);
  r = await me.get("/change-password");
  check("change-password page loads the validation script", r.status === 200 && /profile\.js/.test(r.text));
  me.cookies = { ...re.cookies }; me.tokens = { user: null, admin: null };
  await me.get("/dashboard");

  /* ================================================== */
  section("Change email → OTP page");
  r = await me.get("/change-email-otp");
  check("OTP page without a pending change redirects to /change-email", r.status === 302 && /change-email/.test(r.location), `${r.status} ${r.location}`);
  const newMail = "test-acc-newmail@example.com";
  r = await me.json("POST", "/change-email", { currentPassword: "Wrong@1", newEmail: newMail, confirmEmail: newMail });
  check("wrong password refused", r.status === 400 && r.json.fieldErrors.currentPassword);
  r = await me.json("POST", "/change-email", { currentPassword: "Brand@12345", newEmail: "not-an-email", confirmEmail: "not-an-email" });
  check("invalid email refused", r.status === 400);
  r = await me.json("POST", "/change-email", { currentPassword: "Brand@12345", newEmail: newMail, confirmEmail: "other@example.com" });
  check("confirmation mismatch refused", r.status === 400);
  r = await me.json("POST", "/change-email", { currentPassword: "Brand@12345", newEmail: u1.email, confirmEmail: u1.email });
  check("same email refused", r.status >= 400, r.status);
  r = await me.json("POST", "/change-email", { currentPassword: "Brand@12345", newEmail: aliceEmail, confirmEmail: aliceEmail });
  check("an email already registered is refused", r.status >= 400, `${r.status} ${JSON.stringify(r.json)}`);
  r = await me.json("POST", "/change-email", { currentPassword: "Brand@12345", newEmail: newMail, confirmEmail: newMail });
  check("valid request sends the OTP and redirects to the OTP page", r.status === 200 && r.json.redirect === "/change-email-otp", JSON.stringify(r.json));
  const otp1 = lastOtp(newMail);
  check("the OTP e-mail went to the NEW address", /^\d{6}$/.test(otp1 || ""), otp1);
  r = await me.get("/change-email-otp");
  check("OTP page is the real OTP form (not the change-password form)", r.status === 200 && /id="ceOtpForm"/.test(r.text) && !/changePasswordForm/.test(r.text) && /type="hidden" name="otp"/.test(r.text) && (r.text.match(/data-otp-digit/g) || []).length === 6);
  check("OTP page shows the new address", r.text.includes(newMail));
  r = await me.json("POST", "/change-email-otp", { otp: otp1 === "111111" ? "222222" : "111111" });
  check("wrong OTP -> friendly message, e-mail unchanged", r.status === 400 && /Invalid OTP/.test(r.json.message) && (await db.collection("users").findOne({ _id: dbu._id })).email === u1.email, JSON.stringify(r.json));
  r = await me.json("POST", "/change-email-otp", { otp: "12" });
  check("short OTP -> validation message", r.status === 400 && /6-digit/.test(r.json.message));
  r = await me.json("POST", "/resend-change-email-otp", {});
  check("immediate resend is throttled with a message", r.status === 429 && /wait/i.test(r.json.message), JSON.stringify(r.json));
  await db.collection("otps").updateMany({ email: newMail }, { $set: { resendAvailableAt: new Date(Date.now() - 1000) } });
  r = await me.json("POST", "/resend-change-email-otp", {});
  check("resend after the cooldown works", r.status === 200 && /new verification code/.test(r.json.message));
  const otp2 = lastOtp(newMail);
  r = await me.json("POST", "/change-email-otp", { otp: otp1 });
  check("the OLD OTP no longer works", r.status === 400);
  r = await me.json("POST", "/change-email-otp", { otp: otp2.split("") });
  check("six separate digits (array) are accepted and combined", r.status === 200 && r.json.success && r.json.redirect === "/dashboard", JSON.stringify(r.json));
  dbu = await db.collection("users").findOne({ _id: dbu._id });
  check("e-mail updated in MongoDB", dbu.email === newMail);
  r = await me.get("/dashboard");
  check("dashboard shows the new address and the success notice", r.text.includes(newMail) && /Email address updated successfully/.test(r.text));
  r = await me.json("POST", "/change-email-otp", { otp: otp2 });
  check("OTP cannot be reused / no pending change left", r.status === 400);
  const oldLogin = new Client();
  r = await oldLogin.form("POST", "/login", { email: u1.email, password: "Brand@12345" });
  check("the old e-mail can no longer sign in", r.status === 401);
  r = await oldLogin.form("POST", "/login", { email: newMail, password: "Brand@12345" });
  check("the new e-mail signs in", r.status === 302);

  /* ================================================== */
  section("Saved addresses");
  const u2 = await newCustomer("addr");
  const ad = u2.c;
  r = await ad.get("/address-management");
  check("address page opens (it crashed before: wrong view path)", r.status === 200 && /Addresses/i.test(r.text), r.status);
  r = await ad.get("/add-address");
  check("add-address page opens", r.status === 200);
  const addr = { fullName: "Asha Nair", email: "asha@example.com", phone: "9876543210", alternatePhone: "", house: "12A", street: "MG Road", area: "Kuthuparamba", landmark: "Near temple", city: "Tellicherry", state: "Kerala", pincode: "670101", country: "India", addressType: "HOME", isDefault: "true" };
  r = await ad.form("POST", "/add-address", { ...addr, pincode: "12" });
  check("invalid pincode re-renders the form with a message (no crash)", r.status === 400 && /pin/i.test(r.text) && /<html/i.test(r.text), r.status);
  r = await ad.form("POST", "/add-address", { ...addr, phone: "abc" });
  check("invalid phone rejected", r.status === 400);
  r = await ad.form("POST", "/add-address", addr);
  check("add address redirects to the list", r.status === 302 && r.location === "/address-management", `${r.status} ${r.location}`);
  r = await ad.get("/address-management");
  check("saved address is listed with a success notice", /Asha Nair/.test(r.text) && /Address added successfully/.test(r.text) && /670101/.test(r.text));
  r = await ad.form("POST", "/add-address", { ...addr, fullName: "Second Person", isDefault: "" });
  const list = await db.collection("addresses").find({ userId: (await db.collection("users").findOne({ email: u2.email }))._id }).toArray();
  check("two addresses; the first stays default", list.length === 2 && list.find((a) => a.fullName === "Asha Nair").isDefault === true && list.find((a) => a.fullName === "Second Person").isDefault === false);
  const second = list.find((a) => a.fullName === "Second Person");
  r = await ad.get(`/edit-address/${second._id}`);
  check("edit-address page opens", r.status === 200 && /Second Person/.test(r.text));
  r = await ad.form("POST", `/edit-address/${second._id}`, { ...addr, fullName: "Second Edited", isDefault: "" });
  check("edit address", r.status === 302 && (await db.collection("addresses").findOne({ _id: second._id })).fullName === "Second Edited");
  r = await ad.form("POST", `/address/${second._id}/default`, {});
  r = r.status === 404 ? await ad.form("POST", `/set-default-address/${second._id}`, {}) : r;
  const afterDefault = await db.collection("addresses").find({ userId: second.userId }).toArray();
  check("set default address", afterDefault.filter((a) => a.isDefault).length === 1 && afterDefault.find((a) => a.isDefault)._id.equals(second._id), r.status);
  const other = (await newCustomer("addr2")).c;
  r = await other.get(`/edit-address/${second._id}`);
  check("another customer cannot open my address", r.status === 302 && /address-management/.test(r.location));
  r = await other.form("POST", `/delete-address/${second._id}`, {});
  check("another customer cannot delete my address", !!(await db.collection("addresses").findOne({ _id: second._id })));
  r = await ad.form("POST", `/delete-address/${second._id}`, {});
  check("delete address", r.status === 302 && !(await db.collection("addresses").findOne({ _id: second._id })));
  const remaining = await db.collection("addresses").find({ userId: second.userId }).toArray();
  check("a default address remains after deleting the default one", remaining.length === 1 && remaining[0].isDefault === true);
  r = await ad.get("/edit-address/not-an-id");
  check("malformed address id handled", r.status === 302);
  r = await ad.get("/add-address?next=/checkout");
  check("add-address?next=/checkout is accepted", r.status === 200);
  r = await ad.form("POST", "/add-address", { ...addr, fullName: "Checkout Person", isDefault: "" });
  check("after adding from checkout the customer returns to checkout", r.status === 302 && r.location === "/checkout", `${r.location}`);
  r = await ad.get("/dashboard");
  check("dashboard shows the primary address", /Asha Nair/.test(r.text) && /Tellicherry/.test(r.text));

  /* ================================================== */
  section("Cart: Add to Wishlist (no 'Move to Wishlist')");
  const u3 = await newCustomer("buyer");
  const buyer = u3.c;
  const buyerDoc = await db.collection("users").findOne({ email: u3.email });
  r = await buyer.json("POST", "/cart/add", { productId: pA.id, variantId: pA.v, quantity: 2 });
  check("add to cart", r.status === 200);
  r = await buyer.get("/cart");
  check("cart shows 'Add to Wishlist' and not 'Move to Wishlist'", /Add to Wishlist/.test(r.text) && !/Move to Wishlist/.test(r.text));
  r = await buyer.json("POST", "/wishlist/toggle", { productId: pA.id });
  check("wishlist toggle from the cart", r.status === 200 && r.json.saved === true);
  r = await buyer.get("/cart");
  check("the item stays in the cart and shows 'In Wishlist'", /data-product-id/.test(r.text) && /In Wishlist/.test(r.text));
  r = await buyer.json("POST", "/cart/move-to-wishlist", { productId: pA.id, variantId: pA.v });
  check("the old move-to-wishlist endpoint is gone", r.status === 404);
  await buyer.json("POST", "/wishlist/remove", { productId: pA.id });

  /* ================================================== */
  section("Checkout and Cash on Delivery");
  r = await buyer.get("/checkout");
  check("checkout opens with the order summary", r.status === 200 && /Alpha Scent/.test(r.text));
  check("checkout without a saved address explains it (Place Order stays clickable and guides to the address step)", /no saved addresses/i.test(r.text) && /add a delivery address|add one now/i.test(r.text) && !/id="placeOrderBtn"[^>]*\bdisabled\b/.test(r.text));
  check("checkout shows Cash on Delivery selected; UPI / Razorpay / Wallet are disabled placeholders", /value="cod"\s+checked/.test(r.text) && /value="upi"\s+disabled/.test(r.text) && /value="razorpay"\s+disabled/.test(r.text) && /value="wallet"\s+disabled/.test(r.text) && /coming soon/i.test(r.text));
  check("checkout has no fake wallet balance", !/₹5,000/.test(r.text));
  r = await buyer.json("POST", "/checkout/place", { addressId: "000000000000000000000000", paymentMethod: "cod" });
  check("missing / unknown address -> clear message", r.status === 400 && /address/i.test(r.json.message), JSON.stringify(r.json));
  await buyer.form("POST", "/add-address", { ...addr, fullName: "Buyer Home" });
  const buyerAddr = await db.collection("addresses").findOne({ userId: buyerDoc._id });
  const aliceAddr = await db.collection("addresses").findOne({ fullName: "Asha Nair" });
  r = await buyer.json("POST", "/checkout/place", { addressId: String(aliceAddr._id), paymentMethod: "cod" });
  check("cannot use someone else's address", r.status === 400, JSON.stringify(r.json));
  for (const method of ["upi", "razorpay", "wallet", "card", undefined]) {
    r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: method });
    check(`payment method "${method}" is refused with a Cash-on-Delivery message`, r.status === 400 && /Cash on Delivery/.test(r.json.message), JSON.stringify(r.json));
  }
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: "cod", deliveryOption: "teleport" });
  check("unknown delivery option refused", r.status === 400);
  const stockBefore = (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) })).variants[0].stock;
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: "cod", deliveryOption: "express", price: 1, total: 1 });
  check("place order (Cash on Delivery, express)", r.status === 201 && /\/orders\/[a-f0-9]{24}\/success/.test(r.json.redirect), JSON.stringify(r.json));
  const order = await db.collection("orders").findOne({ user: buyerDoc._id });
  check("order total is calculated by the server: 2 × ₹4,000 + ₹199 express", order.total === 8199 && order.subtotal === 10000 && order.offerDiscount === 2000 && order.shippingCharge === 199, JSON.stringify({ t: order.total, s: order.subtotal, d: order.offerDiscount }));
  check("order stores items, address snapshot, COD / pending, status placed", order.items.length === 1 && order.items[0].quantity === 2 && order.address.fullName === "Buyer Home" && order.paymentMethod === "cod" && order.paymentStatus === "pending" && order.status === "placed" && /^PW\d{8}-\d{5}$/.test(order.orderNumber));
  const stockAfter = (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) })).variants[0].stock;
  check("stock was reduced by the quantity ordered", stockAfter === stockBefore - 2, `${stockBefore} -> ${stockAfter}`);
  check("product total stock recalculated", (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) })).totalStock === stockAfter);
  check("cart was emptied", (await db.collection("carts").findOne({ user: buyerDoc._id })).items.length === 0);
  r = await buyer.get(r.json ? `/orders/${order._id}/success` : "/");
  check("order-success page renders with the order number and COD amount", r.status === 200 && r.text.includes(order.orderNumber) && /Cash on Delivery/.test(r.text) && /8,199/.test(r.text));
  r = await buyer.get("/my-orders");
  check("My Orders lists the order", r.status === 200 && r.text.includes(order.orderNumber) && /placed/.test(r.text));
  r = await buyer.get(`/orders/${order._id}`);
  check("order details page", r.status === 200 && /Buyer Home/.test(r.text) && /Alpha Scent/.test(r.text) && /CANCEL ORDER/.test(r.text));
  r = await other.get(`/orders/${order._id}`);
  check("another customer cannot open this order", r.status === 302 && /my-orders/.test(r.location));
  r = await other.json("POST", `/orders/${order._id}/cancel`);
  check("another customer cannot cancel it", r.status === 404);
  r = await buyer.get("/checkout");
  check("empty cart -> checkout redirects back to the cart", r.status === 302 && r.location === "/cart");
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: "cod" });
  check("placing an order with an empty cart is refused", r.status === 400 && /empty/i.test(r.json.message));

  section("Stock safety at checkout");
  await buyer.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 1 });
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(pB.id) }, { $set: { "variants.0.stock": 0 } });
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: "cod" });
  check("item sold out after it was added -> order refused, redirect to cart", r.status === 409 && r.json.redirect === "/cart", JSON.stringify(r.json));
  check("no order was created for the failed attempt", (await db.collection("orders").countDocuments({ user: buyerDoc._id })) === 1);
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(pB.id) }, { $set: { "variants.0.stock": 1 } });
  const rival = (await newCustomer("rival")).c;
  await rival.form("POST", "/add-address", addr);
  await rival.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 1 });
  const rivalAddr = await db.collection("addresses").findOne({ fullName: "Asha Nair", userId: (await db.collection("users").findOne({ email: "test-acc-rival@example.com" }))._id });
  const results = await Promise.all([
    buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: "cod" }),
    rival.json("POST", "/checkout/place", { addressId: String(rivalAddr._id), paymentMethod: "cod" }),
  ]);
  const wins = results.filter((x) => x.status === 201).length;
  check("two customers racing for the last unit: exactly one order succeeds", wins === 1 && results.every((x) => x.status !== 500), JSON.stringify(results.map((x) => x.status)));
  for (const who of [buyer, rival]) await who.json("POST", "/cart/remove", { productId: pB.id, variantId: pB.v });
  const bStock = (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pB.id) })).variants[0].stock;
  check("stock never goes negative", bStock === 0, bStock);

  /* ================================================== */
  section("Cancel / return and admin order management");
  r = await buyer.json("POST", `/orders/${order._id}/cancel`);
  check("customer cancels a placed order", r.status === 200);
  const restocked = (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) })).variants[0].stock;
  check("cancelling puts the stock back", restocked === stockBefore, `${stockBefore} vs ${restocked}`);
  r = await buyer.json("POST", `/orders/${order._id}/cancel`);
  check("cancelling twice refused", r.status === 409);

  await buyer.json("POST", "/cart/add", { productId: pA.id, variantId: pA.v, quantity: 1 });
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: "cod" });
  const order2 = await db.collection("orders").findOne({ user: buyerDoc._id, status: "placed", "items.product": new mongoose.Types.ObjectId(pA.id) });
  check("second order placed (standard delivery is free)", r.status === 201 && order2.shippingCharge === 0 && order2.total === 4000);

  r = await admin.get("/admin/orders");
  check("admin orders list shows orders", r.status === 200 && r.text.includes(order2.orderNumber));
  r = await admin.get(`/admin/orders?q=${order2.orderNumber}`);
  check("search by order number", r.text.includes(order2.orderNumber) && !r.text.includes(order.orderNumber));
  r = await admin.get(`/admin/orders?q=${encodeURIComponent("buyer")}`);
  check("search by customer name", r.text.includes(order2.orderNumber));
  r = await admin.get("/admin/orders?status=cancelled");
  check("status filter", r.text.includes(order.orderNumber) && !r.text.includes(order2.orderNumber));
  r = await admin.get(`/admin/orders/${order2._id}`);
  check("admin order details", r.status === 200 && /Buyer Home/.test(r.text) && /Update status/.test(r.text));
  r = await admin.json("POST", `/admin/orders/${order2._id}/status`, { status: "delivered" });
  check("invalid jump (placed -> delivered) refused", r.status === 409, JSON.stringify(r.json));
  r = await admin.json("POST", `/admin/orders/${order2._id}/status`, { status: "return_requested" });
  check("admin cannot fake a customer return request", r.status === 409);
  r = await admin.json("POST", `/admin/orders/${order2._id}/status`, { status: "nonsense" });
  check("unknown status refused", r.status === 400);
  for (const st of ["confirmed", "shipped"]) { r = await admin.json("POST", `/admin/orders/${order2._id}/status`, { status: st }); }
  r = await buyer.json("POST", `/orders/${order2._id}/cancel`);
  check("a shipped order can no longer be cancelled by the customer", r.status === 409, JSON.stringify(r.json));
  r = await buyer.json("POST", `/orders/${order2._id}/return`, { reason: "too early to return this order" });
  check("return before delivery refused", r.status === 409);
  r = await admin.json("POST", `/admin/orders/${order2._id}/status`, { status: "delivered" });
  check("shipped -> delivered", r.status === 200);
  check("COD marked paid on delivery", (await db.collection("orders").findOne({ _id: order2._id })).paymentStatus === "paid");
  r = await buyer.json("POST", `/orders/${order2._id}/return`, { reason: "short" });
  check("return reason must be meaningful", r.status === 400);
  r = await buyer.json("POST", `/orders/${order2._id}/return`, { reason: "The bottle arrived damaged." });
  check("customer requests a return", r.status === 200);
  r = await admin.get("/admin/returns");
  check("Return page lists the request", r.status === 200 && r.text.includes(order2.orderNumber));
  const beforeReturn = (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) })).variants[0].stock;
  r = await admin.json("POST", `/admin/orders/${order2._id}/status`, { status: "returned", note: "Approved" });
  check("admin approves the return", r.status === 200);
  const afterReturn = (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) })).variants[0].stock;
  check("returned item is back in stock", afterReturn === beforeReturn + 1, `${beforeReturn} -> ${afterReturn}`);
  r = await admin.json("POST", `/admin/orders/${order2._id}/status`, { status: "delivered" });
  check("a finished order cannot be changed again", r.status === 409);
  r = await buyer.get(`/orders/${order2._id}`);
  check("customer sees the timeline", /return requested/i.test(r.text) && /returned/i.test(r.text));

  section("Admin insight pages use real data");
  r = await admin.get("/admin/dashboard");
  check("dashboard counts real orders", /TOTAL ORDERS<\/div>\s*<div class="db-kpi-value">[\d,]+/.test(r.text) && r.text.includes(order2.orderNumber));
  r = await admin.get("/admin/analytics");
  check("analytics page renders Sales & Reports sections", r.status === 200 && /Sales &amp; Reports/.test(r.text) && /Revenue Trend/.test(r.text) && /Top Selling Products/.test(r.text) && /Recent Transactions/.test(r.text));
  const prodA = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) });
  await db.collection("reviews").insertOne({ product: prodA._id, user: buyerDoc._id, rating: 5, comment: "Wonderful fragrance, lasts all day.", isHidden: false, createdAt: new Date(), updatedAt: new Date() });
  r = await admin.get("/admin/reviews");
  check("reviews page lists the review", /Wonderful fragrance/.test(r.text));
  const rev = await db.collection("reviews").findOne({ product: prodA._id });
  r = await admin.json("PATCH", `/admin/reviews/${rev._id}/hide`);
  check("hide a review", r.status === 200 && (await db.collection("reviews").findOne({ _id: rev._id })).isHidden === true);
  check("hidden review updates the product rating", (await db.collection("products").findOne({ _id: prodA._id })).ratingCount === 0);
  r = await admin.json("PATCH", `/admin/reviews/${rev._id}/hide`);
  check("show it again -> rating restored", (await db.collection("products").findOne({ _id: prodA._id })).ratingCount === 1);
  r = await admin.get("/admin/offers");
  check("offers page lists products with a sale price", /Alpha Scent/.test(r.text) && /20% OFF/.test(r.text));
  r = await admin.get("/admin/products");
  check("products page: best seller + inventory value use the orders", /Best Seller/.test(r.text) && /Alpha Scent/.test(r.text));
  r = await admin.get(`/admin/products/${pA.id}`);
  check("product details show units sold and the recent order", r.text.includes(order2.orderNumber) || /UNITS SOLD/.test(r.text));

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });