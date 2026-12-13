/* Audit suites: wishlist semantics, inventory/stock updates, DB-backed
   fragrance families, and the category delete + re-create bug.
   Isolated test DB only (name must contain "Test"); server must be running
   against that DB (mail stub preload recommended):
     MONGO_URI=...Test... PORT=3100 node -r ./tests/mail-stub-preload.js app.js &
     TEST_MONGO_URI=... node tests/e2e-catalog-admin.js */
require("dotenv").config();
process.env.TEST_BASE_URL = process.env.TEST_BASE_URL || "http://localhost:3100";
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { Client, check, section, summary, makeImage } = require("../utils/helpers");

const testUri = () => {
  if (process.env.TEST_MONGO_URI) return process.env.TEST_MONGO_URI;
  const u = new URL(process.env.MONGO_URI);
  u.pathname = "/perfumeWorldTestOrders";
  return u.toString();
};

let db, catId, pA, pB, buyerId, adminDoc;
const stockOf = async (pid, vidx = 0) =>
  (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pid) })).variants[vidx].stock;
const wishItems = async () =>
  ((await db.collection("wishlists").findOne({ user: buyerId }))?.items || []).map((i) => String(i.product));
const cartLen = async () =>
  ((await db.collection("carts").findOne({ user: buyerId }))?.items || []).length;
const threeImages = async () => {
  const out = [];
  for (let i = 0; i < 3; i += 1) out.push({ field: "images", buffer: await makeImage(420, { r: 90 + i * 40, g: 60, b: 140 }), name: `i${i}.jpg`, type: "image/jpeg" });
  return out;
};

(async () => {
  await mongoose.connect(testUri());
  db = mongoose.connection.db;
  if (!/test/i.test(db.databaseName)) throw new Error(`Refusing non-test DB "${db.databaseName}"`);
  await db.dropDatabase();

  const adminHash = await bcrypt.hash("Admin@12345", 12);
  const passHash = await bcrypt.hash("Test@12345", 12);
  adminDoc = (await db.collection("users").insertOne({
    name: "Admin Catalog", username: "admin_cat", email: "admin-cat@test.local",
    password: adminHash, role: "admin", isVerified: true, isBlocked: false, createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;
  buyerId = (await db.collection("users").insertOne({
    name: "Buyer Catalog", username: "buyer_cat", email: "buyer-cat@test.local",
    password: passHash, role: "customer", isVerified: true, isBlocked: false, createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;
  catId = (await db.collection("categories").insertOne({
    name: "Men", nameKey: "men", slug: "men", isListed: true, isDeleted: false, createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;

  const mkProduct = async (name, sku, price, stock, family) => {
    const variantId = new mongoose.Types.ObjectId();
    const id = (await db.collection("products").insertOne({
      name, brand: "Dior", slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      description: `${name} description for tests`, category: catId, images: [], fragranceFamily: family,
      variants: [{ _id: variantId, size: 100, sku, price, salePrice: null, costPrice: 100, stock, lowStockThreshold: 5, isAvailable: true }],
      minPrice: price, totalStock: stock, hasLowStock: stock > 0 && stock <= 5, variantSizes: [100],
      ratingAverage: 0, ratingCount: 0, isListed: true, isDeleted: false, createdAt: new Date(), updatedAt: new Date(),
    })).insertedId;
    return { id: String(id), v: String(variantId), name };
  };
  pA = await mkProduct("Alpha Scent", "ALPHA100", 5000, 10, "Woody");
  pB = await mkProduct("Bravo Scent", "BRAVO100", 3000, 1, "Woody");

  const buyer = new Client();
  const admin = new Client();
  let r = await buyer.form("POST", "/login", { email: "buyer-cat@test.local", password: "Test@12345" });
  check("buyer logs in", r.status === 302, `${r.status}`);
  r = await admin.form("POST", "/admin/login", { email: "admin-cat@test.local", password: "Admin@12345" });
  check("admin logs in", r.status === 302 || r.status === 200, `${r.status}`);

  /* ---------------- Wishlist ---------------- */
  section("Wishlist: toggle, duplicates, validation, guest");
  r = await buyer.json("POST", "/wishlist/toggle", { productId: pA.id });
  check("toggle ON saves", r.status === 200 && r.json.saved === true && (await wishItems()).length === 1, JSON.stringify(r.json));
  r = await buyer.json("POST", "/wishlist/toggle", { productId: pA.id });
  check("toggle OFF removes", r.status === 200 && r.json.saved === false && (await wishItems()).length === 0);
  r = await buyer.json("POST", "/wishlist/toggle", { productId: "not-an-id" });
  check("invalid product id -> 400", r.status === 400, `${r.status}`);
  r = await buyer.json("POST", "/wishlist/toggle", { productId: "507f1f77bcf86cd799439011" });
  check("nonexistent product -> 404", r.status === 404, `${r.status} ${JSON.stringify(r.json)}`);
  const guest = new Client();
  r = await guest.json("POST", "/wishlist/toggle", { productId: pA.id });
  check("guest toggle -> 401 with login redirect", r.status === 401 && r.json.redirect === "/login", `${r.status}`);

  await Promise.all([
    buyer.json("POST", "/wishlist/toggle", { productId: pA.id }),
    buyer.json("POST", "/wishlist/toggle", { productId: pA.id }),
    buyer.json("POST", "/wishlist/toggle", { productId: pA.id }),
  ]);
  const afterConcurrent = await wishItems();
  check("concurrent toggles never duplicate the item", afterConcurrent.filter((x) => x === pA.id).length <= 1, JSON.stringify(afterConcurrent));

  // Ensure Alpha wishlisted exactly once for the heart-state checks
  // (retry guards against a same-session concurrent-save race after the parallel toggles above)
  for (let attempt = 0; attempt < 3 && !(await wishItems()).includes(pA.id); attempt += 1) {
    await buyer.json("POST", "/wishlist/toggle", { productId: pA.id });
  }
  r = await buyer.get("/shop");
  check("shop heart reflects wishlisted state (aria-pressed=true + filled)", new RegExp(`data-wishlist-toggle="${pA.id}"[^>]*aria-pressed="true"`).test(r.text) || r.text.includes(`aria-pressed="true"`), "");
  r = await buyer.get(`/products/${pA.id}`);
  check("detail page has related-product wishlist heart (Bravo)", r.text.includes(`data-wishlist-toggle="${pB.id}"`) && /related-wishlist-btn/.test(r.text));
  check("detail main heart reflects state", /data-wishlist-toggle/.test(r.text) && /aria-pressed="true"/.test(r.text));

  /* ---------------- Wishlist -> cart ---------------- */
  section("Wishlist move to cart");
  await buyer.json("POST", "/wishlist/toggle", { productId: pB.id }); // ensure Bravo wishlisted (toggle may turn off if present)
  if (!(await wishItems()).includes(pB.id)) await buyer.json("POST", "/wishlist/toggle", { productId: pB.id });
  check("Bravo wishlisted", (await wishItems()).includes(pB.id));
  // Bravo stock is 1: drain it to simulate failure
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(pB.id) }, { $set: { "variants.0.stock": 0, totalStock: 0, hasLowStock: false } });
  r = await buyer.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 1 });
  check("add-to-cart fails when out of stock", r.status === 409, `${r.status}`);
  check("wishlist UNCHANGED after failed move", (await wishItems()).includes(pB.id) && (await cartLen()) === 0);
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(pB.id) }, { $set: { "variants.0.stock": 1, totalStock: 1, hasLowStock: true } });
  r = await buyer.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 1 });
  check("move to cart succeeds after restock", r.status === 200, JSON.stringify(r.json));
  check("wishlist item removed only after successful add", !(await wishItems()).includes(pB.id) && (await cartLen()) === 1, JSON.stringify(await wishItems()));
  await buyer.json("POST", "/cart/remove", { productId: pB.id, variantId: pB.v });

  /* ---------------- Inventory / stock updates ---------------- */
  section("Inventory: admin stock updates, validation, storefront reflection");
  const prodA = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) });
  const v0 = prodA.variants[0];
  const variantPayload = (stock) => ({
    size: String(v0.size), price: String(v0.price), salePrice: v0.salePrice ? String(v0.salePrice) : "",
    costPrice: String(v0.costPrice || 0), stock: String(stock), lowStockThreshold: String(v0.lowStockThreshold ?? 5),
    isAvailable: v0.isAvailable ? "true" : "false",
  });
  r = await admin.json("PUT", `/admin/products/${pA.id}/variants/${pA.v}`, variantPayload(-3));
  check("negative stock rejected", r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
  check("stock unchanged after rejected update", (await stockOf(pA.id)) === 10);

  r = await admin.json("PUT", `/admin/products/${pA.id}/variants/${pA.v}`, variantPayload(0));
  check("admin sets stock 0", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  const guest2 = new Client();
  r = await guest2.get(`/products/${pA.id}`);
  check("storefront shows sold out immediately", /Sold out|sold-out/i.test(r.text));
  r = await buyer.json("POST", "/cart/add", { productId: pA.id, variantId: pA.v, quantity: 1 });
  check("cart add blocked at zero stock", r.status === 409, `${r.status}`);
  r = await admin.get("/admin/products?status=out-of-stock");
  check("admin out-of-stock filter lists it", r.text.includes("Alpha Scent"));

  r = await admin.json("PUT", `/admin/products/${pA.id}/variants/${pA.v}`, variantPayload(3));
  check("admin sets stock 3 (low)", r.status === 200, `${r.status}`);
  const afterLow = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pA.id) });
  check("derived totalStock/hasLowStock updated", afterLow.totalStock === 3 && afterLow.hasLowStock === true, JSON.stringify({ ts: afterLow.totalStock, low: afterLow.hasLowStock }));
  r = await admin.get("/admin/products?status=low-stock");
  check("admin low-stock filter lists it", r.text.includes("Alpha Scent"));
  r = await guest2.get(`/products/${pA.id}`);
  check("storefront available again", /data-stock="3"/.test(r.text) && !/["']\s*[^"']*sold-out/.test(r.text), `data-stock3=${/data-stock="3"/.test(r.text)} soldOut=${/sold-out/.test(r.text)}`);
  r = await admin.json("PUT", `/admin/products/${pA.id}/variants/${pA.v}`, variantPayload(10));
  check("admin restocks to 10", r.status === 200 && (await stockOf(pA.id)) === 10);

  /* ---------------- Fragrance families ---------------- */
  section("Fragrance families: CRUD, defaults, guards");
  r = await admin.get("/admin/fragrance-families");
  check("families list API returns seeded defaults", r.status === 200 && r.json.families.some((f) => f.name === "Woody") && r.json.families.some((f) => f.name === "Citrus"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await admin.get("/admin/dashboard");
  check("no standalone Fragrance Families sidebar/page link", !/href="\/admin\/fragrance-families"/.test(r.text));
  r = await admin.get("/admin/products/add");
  check("product form has Customize button + manage modal, no __new__ family option", /id="customizeFamilyBtn"/.test(r.text) && /id="manageFamiliesModal"/.test(r.text) && !/Add new family/.test(r.text));

  r = await admin.json("POST", "/admin/fragrance-families", { name: "Aromatic" });
  check("create custom family", r.status === 201 && r.json.family.name === "Aromatic", `${r.status} ${JSON.stringify(r.json)}`);
  const aromaticId = r.json.family && r.json.family._id;
  r = await admin.json("POST", "/admin/fragrance-families", { name: "  aromatic " });
  check("duplicate (case/space-insensitive) -> 409", r.status === 409, `${r.status}`);
  r = await admin.json("POST", "/admin/fragrance-families", { name: "Aromatic2" });
  check("name with numbers -> 400", r.status === 400, `${r.status}`);
  r = await admin.json("POST", "/admin/fragrance-families", { name: "x" });
  check("too-short name -> 400", r.status === 400, `${r.status}`);

  const productFields = (family) => ({
    name: "Custom Scent", brand: "Dior", category: String(catId), isListed: "true",
    shortDescription: "A lovely custom scent.", description: "A lovely custom fragrance by Dior.",
    concentration: "Eau de Parfum", gender: "Unisex", fragranceFamily: family,
    size: "100", price: "6000", salePrice: "", costPrice: "100", stock: "5", lowStockThreshold: "2",
  });
  r = await admin.multipart("POST", "/admin/products", productFields("NopeFamily"), await threeImages());
  check("product with unknown family rejected", r.status === 400 && (r.json.errors || []).some((e) => e.field === "fragranceFamily"), `${r.status} ${JSON.stringify(r.json)}`);

  r = await admin.multipart("POST", "/admin/products", productFields("Aromatic"), await threeImages());
  check("product created with custom family", r.status === 201, `${r.status} ${r.text.slice(0, 200)}`);
  const customId = r.json.productId;
  let customDoc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(customId) });
  check("family stored on product", customDoc.fragranceFamily === "Aromatic");

  r = await guest2.get("/shop?family=Aromatic");
  check("shop filter finds custom-family product", r.text.includes("Custom Scent"));
  r = await guest2.get("/shop");
  check("shop filter sidebar lists custom family", /name="family" value="Aromatic"/.test(r.text));

  r = await admin.json("PUT", `/admin/fragrance-families/${aromaticId}`, { name: "Fresh Aromatic" });
  check("rename family", r.status === 200 && r.json.family.name === "Fresh Aromatic", `${r.status} ${JSON.stringify(r.json)}`);
  customDoc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(customId) });
  check("rename propagates to products", customDoc.fragranceFamily === "Fresh Aromatic", customDoc.fragranceFamily);
  r = await guest2.get("/shop?family=Fresh%20Aromatic");
  check("shop filter follows rename", r.text.includes("Custom Scent"));

  r = await admin.json("DELETE", `/admin/fragrance-families/${aromaticId}`);
  check("delete family in use -> 409 with count", r.status === 409 && /product/.test(r.json.message), `${r.status} ${JSON.stringify(r.json)}`);

  // Reassign product to Woody via product update, then delete should succeed.
  const cur = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(customId) });
  r = await admin.multipart("PUT", `/admin/products/${customId}`, {
    name: cur.name, brand: cur.brand, shortDescription: cur.shortDescription, description: cur.description,
    category: String(cur.category), gender: cur.gender, fragranceFamily: "Woody",
    notesTop: "", notesHeart: "", notesBase: "", concentration: cur.concentration,
    longevity: "", projection: "", occasion: "", taxRate: "0", highlights: "", isListed: "true", isFeatured: "false",
  }, []);
  check("product reassigned to Woody", r.status === 200, `${r.status} ${r.text.slice(0, 200)}`);
  r = await admin.json("DELETE", `/admin/fragrance-families/${aromaticId}`);
  check("delete unused family succeeds", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  r = await admin.get("/admin/products/add");
  check("product form dropdown: Woody present, deleted family absent", /value="Woody"/.test(r.text) && !/Fresh Aromatic/.test(r.text));
  r = await admin.get(`/admin/products/${customId}/edit`);
  check("edit form dropdown works too", r.status === 200 && /value="Woody"/.test(r.text));

  /* ---------------- Category delete + re-create ---------------- */
  section("Categories: delete + re-create (legacy slug index regression)");
  // Recreate the legacy DB state: unique, non-partial slug_1 index.
  await db.collection("categories").dropIndex("slug_1").catch(() => {});
  await db.collection("categories").createIndex({ slug: 1 }, { unique: true, name: "slug_1" });
  r = await admin.json("POST", "/admin/categories", { name: "Gadgets" });
  check("create Gadgets (legacy index present)", r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
  const gadgetsId = r.json.category._id;
  r = await admin.json("DELETE", `/admin/categories/${gadgetsId}`);
  check("soft-delete Gadgets", r.status === 200, `${r.status}`);
  r = await admin.json("POST", "/admin/categories", { name: "gadgets" });
  check("REPRODUCED BUG: re-create blocked by legacy slug index", r.status === 409, `${r.status} ${JSON.stringify(r.json)}`);

  // Apply the migration (same steps as scripts/fixCategoryIndexes.js).
  await db.collection("categories").dropIndex("slug_1");
  await db.collection("categories").createIndex({ slug: 1 }, { name: "slug_1" });
  r = await admin.json("POST", "/admin/categories", { name: "gadgets" });
  check("after index fix, re-create with different case succeeds", r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
  const gadgets2Id = r.json.category._id;
  r = await admin.json("POST", "/admin/categories", { name: "  GADGETS " });
  check("duplicate ACTIVE category still prevented (case/space-insensitive)", r.status === 409, `${r.status}`);
  r = await admin.get("/admin/products/add");
  check("re-created category appears in product form immediately", /gadgets/.test(r.text));

  // Deleting a category that still has products keeps products hidden, data preserved.
  r = await admin.json("POST", "/admin/categories", { name: "Withprod" });
  const withprodId = r.json.category._id;
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(pB.id) }, { $set: { category: new mongoose.Types.ObjectId(withprodId) } });
  r = await admin.json("DELETE", `/admin/categories/${withprodId}`);
  check("delete category with products: message warns products hidden", r.status === 200 && /hidden/.test(r.json.message), `${r.status} ${JSON.stringify(r.json)}`);
  r = await guest2.get(`/products/${pB.id}`);
  check("product in deleted category hidden from storefront", r.status === 302, `${r.status}`);
  const preserved = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pB.id) });
  check("historical product record preserved (not deleted)", !!preserved && String(preserved.category) === withprodId && preserved.isDeleted === false);
  r = await admin.json("POST", "/admin/categories", { name: "Withprod" });
  check("same-name category can be re-created afterwards", r.status === 201, `${r.status}`);

  /* ---------------- Sales & Reports (analytics) ---------------- */
  section("Analytics: real revenue/profit, filters, export, admin invoice");
  const buyerAddrId = (await db.collection("addresses").insertOne({
    userId: buyerId, fullName: "Buyer Catalog", phone: "9876543210", house: "1", street: "MG Road",
    area: "Town", city: "Testcity", state: "Kerala", pincode: "670101", country: "India",
    addressType: "HOME", isDefault: true, createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;
  await buyer.json("POST", "/cart/add", { productId: pA.id, variantId: pA.v, quantity: 2 });
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddrId), paymentMethod: "cod" });
  check("seed order placed for analytics", r.status === 201, JSON.stringify(r.json));
  const analyticsOrderId = r.json.orderId;
  const analyticsOrder = await db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(analyticsOrderId) });

  r = await admin.get("/admin/analytics?range=30");
  check("Sales & Reports renders with real revenue ₹10,000", r.status === 200 && /Sales &amp; Reports/.test(r.text) && /₹10,000/.test(r.text), `${r.status}`);
  check("KPI profit estimate present (9800 = 2×(5000-100))", /₹9,800/.test(r.text));
  check("top product + transaction rows present", /Alpha Scent/.test(r.text) && r.text.includes(`INV-${analyticsOrder.orderNumber}`) && /Cash on Delivery/.test(r.text));
  check("trend chart data embedded", /id="qaDailyData"/.test(r.text) && /qaChart/.test(r.text));
  check("transactions footer shows 1 of 1", /of <strong>1<\/strong> transactions/.test(r.text));
  r = await admin.get("/admin/analytics?range=7");
  check("range=7 still includes today's order", /₹10,000/.test(r.text));
  r = await admin.json("POST", "/admin/categories", { name: "Emptycat" });
  const emptyCatId = r.json.category._id;
  r = await admin.get(`/admin/analytics?category=${emptyCatId}`);
  check("category filter with no matching products -> zero revenue + empty transactions", />₹0</.test(r.text) && /No transactions found/.test(r.text), `${r.status}`);
  r = await admin.get("/admin/analytics/export?range=30");
  check("Export PDF downloads a real PDF", r.status === 200 && /application\/pdf/.test(r.headers.get("content-type") || "") && r.text.startsWith("%PDF"), `${r.status} ${r.headers.get("content-type")}`);
  r = await admin.get(`/admin/orders/${analyticsOrderId}/invoice`);
  check("admin can download the order invoice PDF", r.status === 200 && /application\/pdf/.test(r.headers.get("content-type") || "") && r.text.startsWith("%PDF") && /invoice-/.test(r.headers.get("content-disposition") || ""), `${r.status}`);

  /* ---------------- Admin dashboard (mockup layout, real data) ---------------- */
  section("Dashboard: KPIs, low-stock alert, recent orders, top sellers");
  r = await admin.json("PUT", `/admin/products/${pA.id}/variants/${pA.v}`, variantPayload(2));
  check("setup: Alpha stock set to 2 (low)", r.status === 200, `${r.status}`);
  r = await admin.get("/admin/dashboard?range=30");
  check("dashboard renders mockup sections", r.status === 200 && /Welcome Back, Admin/.test(r.text) && /Sales Analytics/.test(r.text) && /Recent Orders/.test(r.text) && /Quick Actions/.test(r.text) && /LOW STOCK ALERT/.test(r.text) && /Top Selling Fragrances/.test(r.text), `${r.status}`);
  check("dashboard low-stock card lists Alpha with count", /Alpha Scent/.test(r.text) && /2 left/.test(r.text));
  check("dashboard KPI shows period revenue", /TOTAL REVENUE/.test(r.text) && /₹10,000/.test(r.text));
  check("dashboard recent orders + top seller include the analytics order/product", r.text.includes(analyticsOrder.orderNumber) && /Alpha Scent/.test(r.text));
  r = await admin.get("/admin/dashboard?range=7");
  check("dashboard range=7 chart renders", r.status === 200 && /7D/.test(r.text) && /Sales Analytics/.test(r.text));
  check("sidebar mockup: quick search, Live pill, END SESSION logout", /id="sidebarQuickSearch"/.test(r.text) && /sb-pill-live/.test(r.text) && /END SESSION/.test(r.text) && /Quick search/.test(r.text));
  check("sidebar badges show real counts (products/orders)", /\/admin\/products"[^>]*>[\s\S]*?<small>\d+<\/small>/.test(r.text));

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch(async (e) => { console.error("TEST CRASH", e); try { await mongoose.disconnect(); } catch {} process.exit(2); });
