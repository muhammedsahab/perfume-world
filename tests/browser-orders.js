/* REAL-BROWSER tests: drives system Google Chrome (headless) via puppeteer-core
   through the actual UI: login, add-to-cart, cart-remove modal, checkout (COD),
   success page, invoice download, my-orders search, item/full cancel, returns,
   admin returns approval + user-side sync, admin list search/sort/pagination.
   Prereq: server on TEST_BASE_URL (3100) against the test DB seeded by
   tests/e2e-orders.js (buyer-orders@test.local / admin-orders@test.local).
   Needs: npm i --no-save puppeteer-core  (uses installed Chrome, no download) */
require("dotenv").config();
process.env.TEST_BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3100";
const fs = require("fs");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const { Client, check, section, summary, BASE } = require("../utils/helpers");

const testUri = () => {
  if (process.env.TEST_MONGO_URI) return process.env.TEST_MONGO_URI;
  const u = new URL(process.env.MONGO_URI);
  u.pathname = "/perfumeWorldTestOrders";
  return u.toString();
};
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOT_DIR = process.env.BROWSER_SHOT_DIR || "/tmp/aura-browser-shots";
fs.mkdirSync(SHOT_DIR, { recursive: true });
const shot = async (page, name) => { try { await page.screenshot({ path: `${SHOT_DIR}/${name}.png` }); } catch {} };

(async () => {
  await mongoose.connect(testUri());
  const db = mongoose.connection.db;
  if (!/test/i.test(db.databaseName)) throw new Error(`Refusing non-test DB "${db.databaseName}"`);
  const pA = await db.collection("products").findOne({ name: "Alpha Scent" });
  const pB = await db.collection("products").findOne({ name: "Bravo Scent" });
  if (!pA || !pB) throw new Error("Seed missing: run tests/e2e-orders.js first.");
  const buyerDoc = await db.collection("users").findOne({ email: "buyer-orders@test.local" });
  const buyerAddr = await db.collection("addresses").findOne({ userId: buyerDoc._id });
  const stockOf = async (pid) => (await db.collection("products").findOne({ _id: pid })).variants[0].stock;
  const cartLen = async () => ((await db.collection("carts").findOne({ user: buyerDoc._id }))?.items || []).length;
  await db.collection("carts").deleteMany({ user: buyerDoc._id });
  await db.collection("wishlists").deleteMany({ user: buyerDoc._id });

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--disable-gpu", "--window-size=1400,1000"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.setDefaultTimeout(20000);
  page.on("dialog", async (d) => { await d.accept(d.type() === "prompt" ? "Changed my mind, thank you" : undefined).catch(() => {}); });
  const bodyText = () => page.evaluate(() => document.body.innerText);
  const waitText = (needle) => page.waitForFunction((n) => document.body.innerText.includes(n), { timeout: 15000 }, needle);
  const clickNav = async (sel) => {
    const nav = page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => null);
    await page.click(sel);
    await nav;
  };

  /* ---------- Login via UI ---------- */
  section("Browser: login + add to cart (real product page)");
  const loginViaUI = async (pg, loginPath, email, pass) => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await pg.goto(`${BASE}${loginPath}`, { waitUntil: "domcontentloaded" });
      await pg.type('input[name="email"]', email);
      await pg.type('input[name="password"]', pass);
      const nav = pg.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => null);
      await pg.click('button[type="submit"]');
      await nav;
      await new Promise((r) => setTimeout(r, 800));
      if (!pg.url().includes("/login")) return true;
      // stale-token 403 page: reload the form and submit once more (as a user would)
    }
    return !pg.url().includes("/login");
  };
  check("browser login lands off /login", await loginViaUI(page, "/login", "buyer-orders@test.local", "Test@12345"), page.url());

  const addViaUI = async (pid, vid) => {
    await page.goto(`${BASE}/products/${pid}`, { waitUntil: "domcontentloaded" });
    await page.evaluate((v) => { document.querySelector(`button[data-variant-id="${v}"]`)?.click(); }, vid);
    await page.click("#addProductToCart");
    await page.waitForFunction(() => /Added to your cart/.test(document.getElementById("productFeedback")?.textContent || ""), { timeout: 10000 });
  };
  await addViaUI(pA._id, String(pA.variants[0]._id));
  check("Alpha added via real product-page button", (await cartLen()) === 1);

  /* ---------- Cart remove modal ---------- */
  section("Browser: cart remove modal");
  await page.goto(`${BASE}/cart`, { waitUntil: "domcontentloaded" });
  await page.click('.cart-item [data-cart-action="remove"]');
  await page.waitForFunction(() => !document.getElementById("removeItemModal").hidden, { timeout: 8000 });
  const modalVisible = await page.evaluate(() => {
    const m = document.getElementById("removeItemModal");
    const r = m.getBoundingClientRect();
    return { hidden: m.hidden, w: r.width, h: r.height, text: m.innerText };
  });
  check("modal actually visible with size + product name", modalVisible.w > 200 && modalVisible.h > 100 && /Alpha Scent/.test(modalVisible.text), JSON.stringify(modalVisible));
  await shot(page, "cart-remove-modal");
  await page.click("#keepShopping");
  await page.waitForFunction(() => document.getElementById("removeItemModal").hidden, { timeout: 8000 });
  check("KEEP SHOPPING keeps the item", (await cartLen()) === 1);
  await page.click('.cart-item [data-cart-action="remove"]');
  await page.waitForFunction(() => !document.getElementById("removeItemModal").hidden, { timeout: 8000 });
  await page.click("#moveToWishlist");
  await page.click("#confirmRemoveItem");
  await page.waitForFunction(() => document.querySelectorAll(".cart-item").length === 0, { timeout: 10000 });
  const wish = await db.collection("wishlists").findOne({ user: buyerDoc._id });
  check("confirm REMOVE (move-to-wishlist) worked in browser", (await cartLen()) === 0 && !!wish?.items.some((i) => String(i.product) === String(pA._id)));

  /* ---------- Checkout -> success (COD, express) ---------- */
  section("Browser: checkout COD -> success page");
  await addViaUI(pB._id, String(pB.variants[0]._id));
  await addViaUI(pA._id, String(pA.variants[0]._id));
  const stockA0 = await stockOf(pA._id); const stockB0 = await stockOf(pB._id);
  await page.goto(`${BASE}/checkout`, { waitUntil: "domcontentloaded" });
  const codChecked = await page.evaluate(() => document.querySelector('input[name="paymentMethod"][value="cod"]').checked);
  check("COD selected by default, address preselected", codChecked && /Buyer Home/.test(await bodyText()));
  await page.evaluate(() => { document.querySelector('input[name="deliveryOption"][value="express"]').closest("label").click(); });
  await page.waitForFunction(() => /7,199/.test(document.getElementById("checkoutTotal").textContent), { timeout: 8000 });
  check("express updates payable to 7,199 in real browser", true);
  await clickNav("#placeOrderBtn");
  await page.waitForFunction(() => /\/orders\/[a-f0-9]{24}\/success/.test(location.pathname), { timeout: 15000 });
  const successText = await bodyText();
  const orderMatch = successText.match(/PW\d{8}-\d{5}/);
  check("landed on success page with order number + COD total", !!orderMatch && /Cash on Delivery/.test(successText) && /7,199/.test(successText), page.url());
  await shot(page, "order-success");
  const browserOrder = await db.collection("orders").findOne({ orderNumber: orderMatch[0] });
  check("order persisted (COD, express, 7199)", !!browserOrder && browserOrder.paymentMethod === "cod" && browserOrder.shippingCharge === 199 && browserOrder.total === 7199);
  check("stock deducted via browser checkout", (await stockOf(pA._id)) === stockA0 - 1 && (await stockOf(pB._id)) === stockB0 - 1 && (await cartLen()) === 0);

  /* ---------- Invoice download in browser ---------- */
  section("Browser: invoice download");
  const pdfHead = await page.evaluate(async (id) => {
    const r = await fetch(`/orders/${id}/invoice`, { credentials: "same-origin" });
    const buf = new Uint8Array(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get("content-type"), disp: r.headers.get("content-disposition"), head: String.fromCharCode(...buf.slice(0, 5)), len: buf.length };
  }, String(browserOrder._id));
  check("browser fetch of invoice = real PDF bytes", pdfHead.status === 200 && /pdf/.test(pdfHead.type || "") && pdfHead.head === "%PDF-" && pdfHead.len > 1000, JSON.stringify(pdfHead));

  /* ---------- My orders search/filter/detail ---------- */
  section("Browser: my-orders search + details");
  await page.goto(`${BASE}/my-orders`, { waitUntil: "domcontentloaded" });
  check("my-orders lists browser order", (await bodyText()).includes(orderMatch[0]));
  await page.type('input[name="q"]', "Bravo Scent");
  await clickNav('.pw-order-search button[type="submit"]');
  check("search Bravo keeps the order", (await bodyText()).includes(orderMatch[0]));
  await page.goto(`${BASE}/my-orders?q=ZZZnone`, { waitUntil: "domcontentloaded" });
  check("search no-match shows empty state", /No orders found/.test(await bodyText()));
  await page.goto(`${BASE}/my-orders?status=pending`, { waitUntil: "domcontentloaded" });
  check("pending filter shows placed order", (await bodyText()).includes(orderMatch[0]));
  await page.goto(`${BASE}/orders/${browserOrder._id}`, { waitUntil: "domcontentloaded" });
  let t = await bodyText();
  check("details shows both items + 2 cancel-item buttons", /Alpha Scent/.test(t) && /Bravo Scent/.test(t) && (await page.$$eval(".pw-cancel-item", (els) => els.length)) === 2);

  /* ---------- Individual cancel in browser ---------- */
  section("Browser: individual item cancel");
  const alphaIdx = browserOrder.items.findIndex((i) => i.name === "Alpha Scent");
  await page.click(`.pw-cancel-item[data-item-index="${alphaIdx}"]`);
  await page.waitForFunction(() => !document.getElementById("orderConfirmModal").hidden, { timeout: 8000 });
  const itemModalTitle = await page.evaluate(() => document.getElementById("pwConfirmTitle").textContent);
  check("designed confirm modal opens for item cancel (no native prompt)", /Cancel this item/.test(itemModalTitle), itemModalTitle);
  await shot(page, "item-cancel-confirm");
  await page.type("#pwConfirmReason", "Changed my mind");
  await page.click("#pwConfirmOk");
  await new Promise((r) => setTimeout(r, 2500));
  await page.reload({ waitUntil: "domcontentloaded" });
  t = await bodyText();
  const afterItem = await db.collection("orders").findOne({ _id: browserOrder._id });
  check("Alpha marked Cancelled in UI+DB, total now 3,199", /Cancelled/.test(t) && /3,199/.test(t) && afterItem.items[alphaIdx].status === "cancelled" && afterItem.total === 3199, JSON.stringify({ total: afterItem.total }));
  check("Alpha stock restored once, Bravo still deducted", (await stockOf(pA._id)) === stockA0 && (await stockOf(pB._id)) === stockB0 - 1);

  /* ---------- Full cancel in browser ---------- */
  section("Browser: full order cancel");
  await page.click("#cancelOrderBtn");
  await page.waitForFunction(() => !document.getElementById("cancelReasonBox").hidden, { timeout: 8000 });
  await page.type("#cancelReason", "No longer needed");
  await page.click("#confirmCancelBtn");
  await page.waitForFunction(() => !document.getElementById("orderConfirmModal").hidden, { timeout: 8000 });
  check("designed confirm modal opens for full cancel", /Cancel this order/.test(await page.evaluate(() => document.getElementById("pwConfirmTitle").textContent)));
  await page.click("#pwConfirmOk");
  await new Promise((r) => setTimeout(r, 2500));
  await page.goto(`${BASE}/orders/${browserOrder._id}`, { waitUntil: "domcontentloaded" });
  t = await bodyText();
  const afterFull = await db.collection("orders").findOne({ _id: browserOrder._id });
  check("full cancel synced in UI (cancelled pill) + DB", /cancelled/i.test(t) && afterFull.status === "cancelled" && afterFull.cancellationReason === "No longer needed");
  check("Bravo stock restored, Alpha NOT restored twice", (await stockOf(pB._id)) === stockB0 && (await stockOf(pA._id)) === stockA0);
  await shot(page, "order-cancelled");

  /* ---------- Return flow (setup via API, actions via browser) ---------- */
  section("Browser: return request with mandatory reason");
  const setup = new Client();
  await setup.form("POST", "/login", { email: "buyer-orders@test.local", password: "Test@12345" });
  await setup.json("POST", "/cart/add", { productId: String(pB._id), variantId: String(pB.variants[0]._id), quantity: 1 });
  let rr = await setup.json("POST", "/checkout/place", { addressId: String(buyerAddr._id), paymentMethod: "cod" });
  const order2Id = rr.json.orderId;
  const adm = new Client();
  await adm.form("POST", "/admin/login", { email: "admin-orders@test.local", password: "Admin@12345" });
  for (const st of ["confirmed", "shipped", "delivered"]) await adm.json("POST", `/admin/orders/${order2Id}/status`, { status: st });
  const stockB1 = await stockOf(pB._id);
  await page.goto(`${BASE}/orders/${order2Id}`, { waitUntil: "domcontentloaded" });
  await page.click("#showReturnBtn");
  await page.waitForFunction(() => !document.getElementById("returnBox").hidden, { timeout: 8000 });
  await page.type("#returnReason", "short");
  await page.click("#submitReturnBtn");
  await new Promise((r) => setTimeout(r, 600));
  const shortMsg = await page.evaluate(() => document.getElementById("orderMessage").textContent);
  check("short reason blocked in browser", /at least 10 characters/.test(shortMsg) && (await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) })).status === "delivered");
  await page.evaluate(() => { document.getElementById("returnReason").value = "The bottle arrived damaged."; });
  await page.click("#submitReturnBtn");
  await page.waitForFunction(() => !document.getElementById("orderConfirmModal").hidden, { timeout: 8000 });
  check("designed confirm modal opens for return submit", /Submit return request/.test(await page.evaluate(() => document.getElementById("pwConfirmTitle").textContent)));
  await page.click("#pwConfirmOk");
  await new Promise((r) => setTimeout(r, 2500));
  await page.reload({ waitUntil: "domcontentloaded" });
  t = await bodyText();
  check("valid reason -> return requested visible + DB", /return requested/i.test(t) && (await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) })).status === "return_requested");
  check("no restock before admin approval", (await stockOf(pB._id)) === stockB1);

  /* ---------- Admin in browser: list search/sort/pagination + approve ---------- */
  section("Browser: admin list (search/sort/pagination) + return approval + user sync");
  const ctx2 = await browser.createBrowserContext();
  const apage = await ctx2.newPage();
  apage.setDefaultTimeout(20000);
  apage.on("dialog", async (d) => { await d.accept().catch(() => {}); });
  await loginViaUI(apage, "/admin/login", "admin-orders@test.local", "Admin@12345");
  await apage.goto(`${BASE}/admin/orders`, { waitUntil: "domcontentloaded" });
  let at = await apage.evaluate(() => document.body.innerText);
  check("admin logged in via UI, orders list loads", /Orders/.test(at) && !apage.url().includes("/admin/login"), apage.url());
  const firstRow = await apage.evaluate(() => document.querySelector(".um-users-table tbody tr")?.innerText || "");
  check("default admin list is newest-first (PWSEED0011 row first)", /PWSEED0011/.test(firstRow), firstRow.slice(0, 80));
  const pagingInfo = await apage.evaluate(() => document.querySelector(".um-pagination-info")?.innerText || "");
  check("pagination info rendered", /Showing 1-10 of/.test(pagingInfo.replace(/\s+/g, " ")), pagingInfo.replace(/\s+/g, " "));
  await apage.type("#orderSearch", "Buyer One");
  await apage.evaluate(() => document.getElementById("orderSearch").closest("form").requestSubmit());
  await apage.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {});
  at = await apage.evaluate(() => document.body.innerText);
  check("admin UI search by customer name filters rows", /Buyer One/.test(at) && /Clear Filters/.test(at));
  await apage.evaluate(() => { document.querySelector('a[href="/admin/orders"]').click(); });
  await apage.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 10000 }).catch(() => {});
  check("Clear Filters returns to unfiltered list", apage.url().endsWith("/admin/orders"));

  await apage.goto(`${BASE}/admin/returns`, { waitUntil: "domcontentloaded" });
  at = await apage.evaluate(() => document.body.innerText);
  const order2 = await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) });
  check("returns page lists the browser return request", at.includes(order2.orderNumber));
  await apage.goto(`${BASE}/admin/orders/${order2Id}`, { waitUntil: "domcontentloaded" });
  at = await apage.evaluate(() => document.body.innerText);
  check("admin details shows customer, reason, status controls", /Buyer One/.test(at) && /arrived damaged/.test(at) && !!await apage.$("#newStatus"));
  await apage.select("#newStatus", "returned");
  await apage.click("#updateStatus");
  await apage.waitForFunction(() => document.getElementById("orderConfirmModal")?.classList.contains("show"), { timeout: 8000 });
  check("admin designed confirm modal opens for return approval", /Approve this return/.test(await apage.evaluate(() => document.getElementById("orderConfirmTitle").textContent)));
  await apage.click("#orderConfirmOk");
  await new Promise((r) => setTimeout(r, 2500));
  await apage.reload({ waitUntil: "domcontentloaded" });
  at = await apage.evaluate(() => document.body.innerText);
  check("admin approve via real button -> Returned + restock once", /Returned/.test(at) && (await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(order2Id) })).status === "returned" && (await stockOf(pB._id)) === stockB1 + 1);
  await shot(apage, "admin-return-approved");

  await page.goto(`${BASE}/orders/${order2Id}`, { waitUntil: "domcontentloaded" });
  t = await bodyText();
  check("USER side syncs: sees returned status after admin approval", /returned/i.test(t));

  /* ---------- Fragrance Customize inside Add Product form ---------- */
  section("Browser: fragrance Customize inside product form");
  await apage.goto(`${BASE}/admin/products/add`, { waitUntil: "domcontentloaded" });
  check("fragrance dropdown + Customize button visible in form", !!(await apage.$("#fragranceFamily")) && !!(await apage.$("#customizeFamilyBtn")));
  await apage.click("#customizeFamilyBtn");
  await apage.waitForFunction(() => document.getElementById("manageFamiliesModal")?.classList.contains("show"), { timeout: 8000 });
  await apage.waitForFunction(() => (document.getElementById("familyList")?.innerText || "").includes("Woody"), { timeout: 10000 });
  const famListText = await apage.evaluate(() => document.getElementById("familyList")?.innerText || "");
  check("modal lists existing families (Woody)", /Woody/.test(famListText), famListText.slice(0, 120));
  await apage.click("#showAddFamily");
  await apage.type("#newFamilyName", "Smoky");
  await apage.click("#saveNewFamily");
  await apage.waitForFunction(() => [...document.querySelectorAll("#fragranceFamily option")].some((o) => o.value === "Smoky"), { timeout: 10000 });
  check("new family appears in dropdown immediately and is selected", (await apage.evaluate(() => document.getElementById("fragranceFamily").value)) === "Smoky");
  await shot(apage, "fragrance-customize");
  // Rename Smoky -> Smoky Oud (inline edit in modal)
  await apage.evaluate(() => { document.querySelector('#familyList li[data-name="Smoky"] .pw-family-edit')?.click(); });
  await apage.waitForFunction(() => !!document.querySelector('#familyList li[data-name="Smoky"] input'), { timeout: 8000 });
  await apage.evaluate(() => {
    const input = document.querySelector('#familyList li[data-name="Smoky"] input');
    input.value = "Smoky Oud";
  });
  await apage.evaluate(() => { [...document.querySelectorAll('#familyList li[data-name="Smoky"] button')].find((b) => b.textContent === "Save")?.click(); });
  await apage.waitForFunction(() => [...document.querySelectorAll("#fragranceFamily option")].some((o) => o.value === "Smoky Oud"), { timeout: 10000 });
  check("rename updates modal row + dropdown immediately (selection follows)", (await apage.evaluate(() => document.getElementById("fragranceFamily").value)) === "Smoky Oud");
  // In-use delete: point Alpha at Smoky Oud (DB setup), then try deleting via modal
  await db.collection("products").updateOne({ _id: pA._id }, { $set: { fragranceFamily: "Smoky Oud" } });
  await apage.evaluate(() => { document.querySelector('#familyList li[data-name="Smoky Oud"] .pw-family-delete')?.click(); });
  await apage.waitForFunction(() => [...document.querySelectorAll("#familyList button")].some((b) => b.textContent === "Yes, delete"), { timeout: 8000 });
  await apage.evaluate(() => { [...document.querySelectorAll("#familyList button")].find((b) => b.textContent === "Yes, delete")?.click(); });
  await apage.waitForFunction(() => /still use/.test(document.getElementById("manageFamiliesError")?.textContent || ""), { timeout: 10000 });
  check("deleting in-use family shows warning and keeps the family", !!(await apage.$('#familyList li[data-name="Smoky Oud"]')));
  // Delete an unused family via the modal
  await apage.click("#showAddFamily");
  await apage.type("#newFamilyName", "Tempdel");
  await apage.click("#saveNewFamily");
  await apage.waitForFunction(() => !!document.querySelector('#familyList li[data-name="Tempdel"]'), { timeout: 10000 });
  await apage.evaluate(() => { document.querySelector('#familyList li[data-name="Tempdel"] .pw-family-delete')?.click(); });
  await apage.waitForFunction(() => [...document.querySelectorAll("#familyList button")].some((b) => b.textContent === "Yes, delete"), { timeout: 8000 });
  await apage.evaluate(() => { [...document.querySelectorAll("#familyList button")].find((b) => b.textContent === "Yes, delete")?.click(); });
  await apage.waitForFunction(() => !document.querySelector('#familyList li[data-name="Tempdel"]'), { timeout: 10000 });
  check("unused family deleted from modal + dropdown", !(await apage.evaluate(() => [...document.querySelectorAll("#fragranceFamily option")].some((o) => o.value === "Tempdel"))));
  // Preserve selection across open/close; edit form preserves current family
  await apage.evaluate(() => { document.getElementById("fragranceFamily").value = "Woody"; });
  await apage.click("#doneManageFamilies");
  await apage.click("#customizeFamilyBtn");
  await apage.waitForFunction(() => document.getElementById("manageFamiliesModal")?.classList.contains("show"), { timeout: 8000 });
  await apage.click("#doneManageFamilies");
  check("selection preserved across modal open/close", (await apage.evaluate(() => document.getElementById("fragranceFamily").value)) === "Woody");
  await apage.goto(`${BASE}/admin/products/${pA._id}/edit`, { waitUntil: "domcontentloaded" });
  check("edit product preserves its fragrance family (Smoky Oud)", (await apage.evaluate(() => document.getElementById("fragranceFamily")?.value)) === "Smoky Oud");

  /* ---------- Admin dashboard (mockup layout) ---------- */
  section("Browser: admin dashboard");
  await apage.goto(`${BASE}/admin/dashboard?range=30`, { waitUntil: "domcontentloaded" });
  check("dashboard renders KPIs + Sales Analytics + Recent Orders", /Welcome Back, Admin/.test(await apage.evaluate(() => document.body.innerText)) && !!(await apage.$(".db-kpis")) && !!(await apage.$(".db-chart svg")));
  try { await apage.screenshot({ path: `${SHOT_DIR}/admin-dashboard.png`, fullPage: true }); } catch {}

  /* ---------- Sales & Reports trend toggle (admin browser) ---------- */
  section("Browser: Sales & Reports trend toggle");
  await apage.goto(`${BASE}/admin/analytics?range=30`, { waitUntil: "domcontentloaded" });
  await apage.waitForFunction(() => document.querySelectorAll(".qa-bar").length === 30, { timeout: 10000 });
  check("daily trend renders 30 bars", true);
  await apage.click('.qa-seg button[data-bucket="weekly"]');
  await apage.waitForFunction(() => document.querySelectorAll(".qa-bar").length === 5, { timeout: 8000 });
  check("weekly toggle re-buckets to 5 bars", true);
  try { await apage.screenshot({ path: `${SHOT_DIR}/sales-reports.png`, fullPage: true }); } catch {}

  /* ---------- Wishlist hearts: shop listing + related products ---------- */
  section("Browser: wishlist hearts (listing + related)");
  await page.goto(`${BASE}/products/${pA._id}`, { waitUntil: "domcontentloaded" });
  const relatedHeart = await page.$(".related-wishlist-btn");
  check("related product card has a wishlist heart", !!relatedHeart);
  if (relatedHeart) {
    await relatedHeart.click();
    await page.waitForFunction(
      (pid) => document.querySelector(`.related-wishlist-btn[data-wishlist-toggle="${pid}"]`)?.getAttribute("aria-pressed") === "true",
      { timeout: 10000 }, String(pB._id)
    );
    const wishNow = await db.collection("wishlists").findOne({ user: buyerDoc._id });
    check("related heart click wishlists Bravo (DB verified)", !!wishNow?.items.some((i) => String(i.product) === String(pB._id)));
    await shot(page, "related-wishlist-heart");
  }
  await page.goto(`${BASE}/shop`, { waitUntil: "domcontentloaded" });
  const shopHeart = await page.$(`.shop-wishlist-btn[data-wishlist-toggle="${pB._id}"]`);
  check("shop listing heart reflects wishlisted Bravo", !!shopHeart && (await shopHeart.evaluate((el) => el.getAttribute("aria-pressed"))) === "true");

  await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]);
  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch(async (e) => { console.error("TEST CRASH", e); try { await mongoose.disconnect(); } catch {} process.exit(2); });
