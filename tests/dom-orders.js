/* DOM tests: real browser scripts (store.js, orders.js, admin orders.js)
   against server-rendered pages in jsdom.
   Prereq: server running on TEST_BASE_URL (3100) with the test DB, and
   tests/e2e-orders.js run once to seed products/users in that DB.
   Needs: npm i --no-save jsdom */
require("dotenv").config();
process.env.TEST_BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3100";
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { Client, check, section, summary, BASE } = require("../utils/helpers");

const testUri = () => {
  if (process.env.TEST_MONGO_URI) return process.env.TEST_MONGO_URI;
  const u = new URL(process.env.MONGO_URI);
  u.pathname = "/perfumeWorldTestOrders";
  return u.toString();
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const open = async (client, urlPath, scripts) => {
  const res = await client.get(urlPath);
  if (res.status !== 200) throw new Error(`GET ${urlPath} -> ${res.status} (login expired?)`);
  const dom = new JSDOM(res.text, {
    url: BASE + urlPath, runScripts: "outside-only", pretendToBeVisual: true,
    beforeParse(w) {
      w.confirm = () => true;
      w.prompt = () => "Changed my mind";
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.fetch = async (u, init = {}) => {
        const headers = { ...(init.headers instanceof w.Headers ? Object.fromEntries(init.headers) : init.headers), Cookie: client.cookieHeader() };
        return fetch(new URL(u, BASE), { ...init, redirect: "manual", headers });
      };
    },
  });
  const run = (f) => { try { dom.window.eval(fs.readFileSync(path.join(process.cwd(), f), "utf8")); } catch (e) { console.log("   script error in", f, e.message); } };
  scripts.forEach(run);
  return dom;
};

(async () => {
  await mongoose.connect(testUri());
  const db = mongoose.connection.db;
  if (!/test/i.test(db.databaseName)) throw new Error(`Refusing non-test DB "${db.databaseName}"`);

  const pA = await db.collection("products").findOne({ name: "Alpha Scent" });
  const pB = await db.collection("products").findOne({ name: "Bravo Scent" });
  if (!pA || !pB) throw new Error("Seed data missing: run tests/e2e-orders.js first.");
  const vA = String(pA.variants[0]._id);
  const vB = String(pB.variants[0]._id);

  await db.collection("users").deleteMany({ email: "dom-orders@test.local" });
  const buyerId = (await db.collection("users").insertOne({
    name: "Dom Orders", username: "dom_orders", email: "dom-orders@test.local",
    password: await bcrypt.hash("Test@12345", 12), role: "customer", isVerified: true, isBlocked: false,
    createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;
  await db.collection("addresses").insertOne({
    userId: buyerId, fullName: "Dom Home", phone: "9876543210", house: "1", street: "MG Road",
    area: "Town", city: "Tellicherry", state: "Kerala", pincode: "670101", country: "India",
    addressType: "HOME", isDefault: true, createdAt: new Date(), updatedAt: new Date(),
  });
  const addr = await db.collection("addresses").findOne({ userId: buyerId });
  await db.collection("carts").deleteMany({ user: buyerId });
  await db.collection("wishlists").deleteMany({ user: buyerId });

  const buyer = new Client();
  let r = await buyer.form("POST", "/login", { email: "dom-orders@test.local", password: "Test@12345" });
  check("dom buyer logs in", r.status === 302, `${r.status}`);
  const admin = new Client();
  r = await admin.form("POST", "/admin/login", { email: "admin-orders@test.local", password: "Admin@12345" });
  check("dom admin logs in", r.status === 302 || r.status === 200, `${r.status}`);

  const stockOf = async (pid) => (await db.collection("products").findOne({ _id: pid })).variants[0].stock;
  const cartLen = async () => ((await db.collection("carts").findOne({ user: buyerId }))?.items || []).length;

  /* ----- Cart remove modal ----- */
  section("Cart remove modal (real store.js)");
  await buyer.json("POST", "/cart/add", { productId: String(pA._id), variantId: vA, quantity: 1 });
  let dom = await open(buyer, "/cart", ["public/js/csrf.js", "public/user/js/store.js"]);
  let d = dom.window.document;
  check("cart page shows the item", !!d.querySelector(".cart-item"));
  d.querySelector('[data-cart-action="remove"]').click();
  check("Remove opens the confirmation modal", d.getElementById("removeItemModal").hidden === false);
  check("modal names the product", /Alpha Scent/.test(d.getElementById("removeModalProduct").textContent));
  check("nothing removed yet", (await cartLen()) === 1);
  d.getElementById("keepShopping").click();
  check("KEEP SHOPPING closes modal, item kept", d.getElementById("removeItemModal").hidden === true && (await cartLen()) === 1);
  d.querySelector('[data-cart-action="remove"]').click();
  d.getElementById("moveToWishlist").checked = true;
  d.getElementById("confirmRemoveItem").click();
  await wait(900);
  check("confirm removes item on the server", (await cartLen()) === 0);
  const wish = await db.collection("wishlists").findOne({ user: buyerId });
  check("...and moves it to the wishlist", !!wish && wish.items.some((i) => String(i.product) === String(pA._id)), JSON.stringify(wish && wish.items));

  /* ----- Checkout place-order button ----- */
  section("Checkout Place Order button (real store.js)");
  const stockBefore = await stockOf(pA._id);
  await buyer.json("POST", "/cart/add", { productId: String(pA._id), variantId: vA, quantity: 1 });
  dom = await open(buyer, "/checkout", ["public/js/csrf.js", "public/user/js/store.js"]);
  d = dom.window.document;
  check("checkout shows Dom Home + COD selected", /Dom Home/.test(d.body.textContent) && d.querySelector('input[name="paymentMethod"][value="cod"]').checked);
  d.getElementById("placeOrderBtn").click();
  await wait(1200);
  const placed = await db.collection("orders").findOne({ user: buyerId, status: "placed" });
  check("clicking Place Order created a COD order", !!placed && placed.paymentMethod === "cod" && placed.total === 4000, JSON.stringify(placed && placed.total));
  check("stock deducted + cart emptied by button flow", (await stockOf(pA._id)) === stockBefore - 1 && (await cartLen()) === 0);

  /* ----- Order details: cancel item (real orders.js) ----- */
  section("Order details item cancel (real orders.js)");
  dom = await open(buyer, `/orders/${placed._id}`, ["public/js/csrf.js", "public/user/js/orders.js"]);
  d = dom.window.document;
  const cancelBtn = d.querySelector(".pw-cancel-item");
  check("CANCEL ITEM button present on placed order", !!cancelBtn);
  cancelBtn.click();
  await wait(300);
  check("designed confirm modal opens (no native prompt)", d.getElementById("orderConfirmModal").hidden === false && /Cancel this item/.test(d.getElementById("pwConfirmTitle").textContent));
  d.getElementById("pwConfirmReason").value = "Changed my mind";
  d.getElementById("pwConfirmOk").click();
  await wait(1200);
  const afterCancel = await db.collection("orders").findOne({ _id: placed._id });
  check("single-item cancel -> order cancelled on server", afterCancel.status === "cancelled" && afterCancel.items[0].status === "cancelled", afterCancel.status);
  check("stock restored by UI flow", (await stockOf(pA._id)) === stockBefore);

  /* ----- Order details: return (real orders.js) + admin approve (real admin orders.js) ----- */
  section("Return request + admin approve (real scripts)");
  await buyer.json("POST", "/cart/add", { productId: String(pB._id), variantId: vB, quantity: 1 });
  r = await buyer.json("POST", "/checkout/place", { addressId: String(addr._id), paymentMethod: "cod" });
  const order2Id = r.json.orderId;
  for (const st of ["confirmed", "shipped", "delivered"]) {
    r = await admin.json("POST", `/admin/orders/${order2Id}/status`, { status: st });
  }
  check("order2 delivered via admin API", (await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) })).status === "delivered");
  const stockBBefore = await stockOf(pB._id);
  dom = await open(buyer, `/orders/${order2Id}`, ["public/js/csrf.js", "public/user/js/orders.js"]);
  d = dom.window.document;
  d.getElementById("showReturnBtn").click();
  check("REQUEST RETURN shows the reason box", d.getElementById("returnBox").hidden === false);
  d.getElementById("returnReason").value = "short";
  d.getElementById("submitReturnBtn").click();
  await wait(300);
  check("short reason blocked in browser, no server change", /at least 10 characters/.test(d.getElementById("orderMessage").textContent) && (await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) })).status === "delivered");
  d.getElementById("returnReason").value = "The bottle arrived damaged.";
  d.getElementById("submitReturnBtn").click();
  await wait(300);
  check("designed confirm modal opens for return", d.getElementById("orderConfirmModal").hidden === false && /Submit return request/.test(d.getElementById("pwConfirmTitle").textContent));
  d.getElementById("pwConfirmOk").click();
  await wait(1200);
  check("valid reason -> return_requested on server", (await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) })).status === "return_requested");

  dom = await open(admin, `/admin/orders/${order2Id}`, ["public/js/csrf.js", "public/admin/js/admin-common.js", "public/admin/js/orders.js"]);
  d = dom.window.document;
  check("admin details shows return reason + status controls", /arrived damaged/.test(d.body.textContent) && !!d.getElementById("newStatus"));
  d.getElementById("newStatus").value = "returned";
  d.getElementById("updateStatus").click();
  await wait(300);
  check("admin designed confirm modal opens", d.getElementById("orderConfirmModal").classList.contains("show") && /Approve this return/.test(d.getElementById("orderConfirmTitle").textContent));
  d.getElementById("orderConfirmOk").click();
  await wait(1200);
  check("admin approve via real button -> returned + restock", (await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) })).status === "returned" && (await stockOf(pB._id)) === stockBBefore + 1);

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch(async (e) => { console.error("TEST CRASH", e); try { await mongoose.disconnect(); } catch {} process.exit(2); });
