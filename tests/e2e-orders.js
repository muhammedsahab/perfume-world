/* E2E tests for the order workflows (tasks 1-10).
   Runs against an ISOLATED test database (name must contain "Test") and a
   server already running with that same MONGO_URI, e.g.:
     MONGO_URI=mongodb://127.0.0.1:27017/perfumeWorldTestOrders PORT=3100 node app.js &
     TEST_MONGO_URI=mongodb://127.0.0.1:27017/perfumeWorldTestOrders node tests/e2e-orders.js
   Users/products are seeded directly in MongoDB (no OTP e-mail needed). */
require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { Client, check, section, summary } = require("../utils/helpers");

const BASE = process.env.TEST_BASE_URL || "http://localhost:3100";
process.env.TEST_BASE_URL = BASE;

const testUri = () => {
  if (process.env.TEST_MONGO_URI) return process.env.TEST_MONGO_URI;
  const u = new URL(process.env.MONGO_URI);
  u.pathname = "/perfumeWorldTestOrders";
  return u.toString();
};

const PASS = "Test@12345";
const ADMIN_PASS = "Admin@12345";
let db;
let catId, pA, pB, buyerDoc, otherDoc, adminDoc, buyerAddr, otherAddr;

const stockOf = async (pid) =>
  (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(pid) })).variants[0].stock;
const orderDoc = async (id) => db.collection("orders").findOne({ _id: new mongoose.Types.ObjectId(id) });
const cartItems = async (uid) => {
  const c = await db.collection("carts").findOne({ user: new mongoose.Types.ObjectId(uid) });
  return c ? c.items : [];
};

async function seed() {
  await mongoose.connect(testUri());
  db = mongoose.connection.db;
  const dbName = db.databaseName;
  if (!/test/i.test(dbName)) throw new Error(`Refusing to run against non-test DB "${dbName}". Set TEST_MONGO_URI.`);
  await db.dropDatabase();

  const adminHash = await bcrypt.hash(ADMIN_PASS, 12);
  const passHash = await bcrypt.hash(PASS, 12);
  adminDoc = (await db.collection("users").insertOne({
    name: "Admin Tester", username: "admin_tester", email: "admin-orders@test.local",
    password: adminHash, role: "admin", isVerified: true, isBlocked: false,
    createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;
  buyerDoc = (await db.collection("users").insertOne({
    name: "Buyer One", username: "buyer_one", email: "buyer-orders@test.local",
    password: passHash, role: "customer", isVerified: true, isBlocked: false, phone: "9876543210",
    createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;
  otherDoc = (await db.collection("users").insertOne({
    name: "Other One", username: "other_one", email: "other-orders@test.local",
    password: passHash, role: "customer", isVerified: true, isBlocked: false, phone: "9876543211",
    createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;

  catId = (await db.collection("categories").insertOne({
    name: "Men", slug: "men", isListed: true, isDeleted: false, createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;

  const mkProduct = async (name, sku, price, salePrice, stock) => {
    const variantId = new mongoose.Types.ObjectId();
    const id = (await db.collection("products").insertOne({
      name, brand: "Dior", slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      description: `${name} description`, category: catId, images: [],
      variants: [{ _id: variantId, size: 100, sku, price, salePrice, costPrice: 100, stock, lowStockThreshold: 2, isAvailable: true }],
      minPrice: salePrice || price, totalStock: stock, hasLowStock: false, variantSizes: [100],
      ratingAverage: 0, ratingCount: 0, isListed: true, isDeleted: false,
      createdAt: new Date(), updatedAt: new Date(),
    })).insertedId;
    return { id: String(id), v: String(variantId), stock };
  };
  pA = await mkProduct("Alpha Scent", "ALPHA100", 5000, 4000, 10);
  pB = await mkProduct("Bravo Scent", "BRAVO100", 3000, null, 5);

  const mkAddr = async (uid, fullName) => (await db.collection("addresses").insertOne({
    userId: uid, fullName, phone: "9876543210", house: "1", street: "MG Road", area: "Town",
    landmark: "", city: "Tellicherry", state: "Kerala", pincode: "670101", country: "India",
    addressType: "HOME", isDefault: true, createdAt: new Date(), updatedAt: new Date(),
  })).insertedId;
  buyerAddr = await mkAddr(buyerDoc, "Buyer Home");
  otherAddr = await mkAddr(otherDoc, "Other Home");
}

(async () => {
  await seed();
  const buyer = new Client();
  const other = new Client();
  const admin = new Client();

  let r = await buyer.form("POST", "/login", { email: "buyer-orders@test.local", password: PASS });
  check("buyer logs in", r.status === 302, `${r.status} ${r.location}`);
  r = await other.form("POST", "/login", { email: "other-orders@test.local", password: PASS });
  check("other customer logs in", r.status === 302, `${r.status}`);
  r = await admin.form("POST", "/admin/login", { email: "admin-orders@test.local", password: ADMIN_PASS });
  check("admin logs in", r.status === 302 || r.status === 200, `${r.status} ${r.location}`);

  /* ---------- 1. Cart product removal ---------- */
  section("1. Cart removal");
  r = await buyer.json("POST", "/cart/add", { productId: pA.id, variantId: pA.v, quantity: 2 });
  check("add Alpha x2", r.status === 200 && r.json.success, JSON.stringify(r.json));
  r = await buyer.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 1 });
  check("add Bravo x1", r.status === 200, JSON.stringify(r.json));
  check("cart has 2 lines in DB", (await cartItems(buyerDoc)).length === 2);

  r = await buyer.json("POST", "/cart/remove", { productId: pA.id, variantId: pA.v });
  check("remove Alpha by product+variant", r.status === 200 && r.json.lines.length === 1 && String(r.json.lines[0].productId) === pB.id, JSON.stringify(r.json));
  check("DB cart now only Bravo", (await cartItems(buyerDoc)).length === 1);

  r = await buyer.json("POST", "/cart/remove", { productId: pA.id, variantId: pA.v });
  check("removing again -> 404", r.status === 404, `${r.status}`);
  r = await buyer.json("POST", "/cart/remove", { productId: "not-an-id", variantId: pA.v });
  check("invalid id -> 400", r.status === 400, `${r.status}`);
  r = await buyer.json("POST", "/cart/remove", {});
  check("missing identifiers -> 400", r.status === 400, `${r.status}`);

  const bravoItemId = (await cartItems(buyerDoc))[0]._id;
  r = await buyer.json("POST", "/cart/remove", { itemId: String(bravoItemId) });
  check("remove Bravo by itemId", r.status === 200 && r.json.lines.length === 0, JSON.stringify(r.json));
  check("cart empty + stock untouched by cart ops", (await cartItems(buyerDoc)).length === 0 && (await stockOf(pA.id)) === 10 && (await stockOf(pB.id)) === 5);

  /* ---------- 2. COD order placement ---------- */
  section("2. Place order (COD)");
  await buyer.json("POST", "/cart/add", { productId: pA.id, variantId: pA.v, quantity: 2 });
  await buyer.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 1 });

  r = await buyer.json("POST", "/checkout/place", { addressId: String(otherAddr), paymentMethod: "cod" });
  check("someone else's address refused", r.status === 400 && /address/i.test(r.json.message), JSON.stringify(r.json));
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "upi" });
  check("non-COD payment refused", r.status === 400 && /Cash on Delivery/.test(r.json.message), JSON.stringify(r.json));
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "cod", deliveryOption: "teleport" });
  check("bad delivery option refused", r.status === 400, `${r.status}`);
  check("failed attempts created no order and kept cart", (await db.collection("orders").countDocuments({})) === 0 && (await cartItems(buyerDoc)).length === 2);

  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "cod", deliveryOption: "express" });
  check("COD order placed (201 + success redirect)", r.status === 201 && new RegExp(`/orders/[a-f0-9]{24}/success`).test(r.json.redirect || ""), JSON.stringify(r.json));
  const order1Id = r.json.orderId;
  const o1 = await orderDoc(order1Id);
  // MRP 5000x2+3000=13000, offer 2000, express 199 => 11199
  check("server-side totals", o1.total === 11199 && o1.subtotal === 13000 && o1.offerDiscount === 2000 && o1.shippingCharge === 199, JSON.stringify({ t: o1.total, s: o1.subtotal, d: o1.offerDiscount, sh: o1.shippingCharge }));
  check("COD/pending/placed + snapshot", o1.paymentMethod === "cod" && o1.paymentStatus === "pending" && o1.status === "placed" && o1.address.fullName === "Buyer Home" && /^PW\d{8}-\d{5}$/.test(o1.orderNumber));
  check("stock deducted once", (await stockOf(pA.id)) === 8 && (await stockOf(pB.id)) === 4);
  check("cart emptied after order", (await cartItems(buyerDoc)).length === 0);
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "cod" });
  check("double-submit on empty cart refused", r.status === 400 && /empty/i.test(r.json.message), JSON.stringify(r.json));

  /* ---------- 3. Success page ---------- */
  section("3. Order success page");
  r = await buyer.get(`/orders/${order1Id}/success`);
  check("owner sees success page", r.status === 200 && r.text.includes(o1.orderNumber) && /Cash on Delivery/.test(r.text) && /11,199/.test(r.text), `${r.status}`);
  r = await other.get(`/orders/${order1Id}/success`);
  check("other customer blocked from success page", r.status === 302 && /my-orders/.test(r.location || ""), `${r.status} ${r.location}`);

  /* ---------- 4 + 9. My orders, details, search ---------- */
  section("4/9. My orders + search");
  r = await buyer.get("/my-orders");
  check("my-orders lists order1", r.status === 200 && r.text.includes(o1.orderNumber));
  r = await buyer.get(`/my-orders?q=${encodeURIComponent("Alpha")}`);
  check("search by product name", r.text.includes(o1.orderNumber));
  r = await buyer.get(`/my-orders?q=${encodeURIComponent(o1.orderNumber)}`);
  check("search by order number", r.text.includes(o1.orderNumber));
  r = await buyer.get(`/my-orders?q=${encodeURIComponent("NoSuchProductZZZ")}`);
  check("search no match -> empty state, order hidden", !r.text.includes(o1.orderNumber) && /No orders/.test(r.text));
  r = await buyer.get("/my-orders?status=pending");
  check("pending filter includes placed order", r.text.includes(o1.orderNumber));
  r = await buyer.get("/my-orders?status=delivered");
  check("delivered filter excludes placed order", !r.text.includes(o1.orderNumber));
  r = await buyer.get(`/orders/${o1._id}`);
  check("order details (owner)", r.status === 200 && /Alpha Scent/.test(r.text) && /Buyer Home/.test(r.text) && /CANCEL ORDER/.test(r.text));
  r = await other.get(`/orders/${o1._id}`);
  check("order details blocked for other", r.status === 302 && /my-orders/.test(r.location || ""));
  r = await other.json("POST", `/orders/${o1._id}/cancel`, {});
  check("other cannot cancel", r.status === 404, `${r.status}`);

  /* ---------- 8. Invoice PDF ---------- */
  section("8. Invoice PDF");
  r = await buyer.get(`/orders/${o1._id}/invoice`);
  check("invoice is a PDF download", r.status === 200 && /application\/pdf/.test(r.headers.get("content-type") || "") && /invoice-/.test(r.headers.get("content-disposition") || "") && r.text.startsWith("%PDF"), `${r.status} ${r.headers.get("content-type")}`);
  r = await other.get(`/orders/${o1._id}/invoice`);
  check("invoice blocked for other customer", r.status === 302, `${r.status} ${r.location}`);

  /* ---------- 5 + 6. Individual cancel, restore once ---------- */
  section("5/6. Individual item cancellation + stock restore-once");
  const bravoIndex = o1.items.findIndex((i) => String(i.product) === pB.id);
  check("found Bravo item index", bravoIndex >= 0, String(bravoIndex));
  r = await buyer.json("POST", `/orders/${o1._id}/items/${bravoIndex}/cancel`, { reason: "Changed my mind" });
  check("cancel Bravo item", r.status === 200 && r.json.success, JSON.stringify(r.json));
  let od = await orderDoc(o1._id);
  check("Bravo stock restored, Alpha still deducted", (await stockOf(pB.id)) === 5 && (await stockOf(pA.id)) === 8);
  check("item marked cancelled + totals recomputed (remaining Alpha, express kept)", od.items[bravoIndex].status === "cancelled" && od.total === 8199, JSON.stringify({ t: od.total, sub: od.subtotal }));
  r = await buyer.json("POST", `/orders/${o1._id}/items/${bravoIndex}/cancel`, { reason: "again" });
  check("cancelling same item twice refused", r.status === 409, `${r.status}`);
  check("stock NOT restored twice", (await stockOf(pB.id)) === 5);

  /* ---------- 10 (part). Admin transitions + full cancel ---------- */
  section("10a. Admin status + full cancellation");
  r = await admin.json("POST", `/admin/orders/${o1._id}/status`, { status: "delivered" });
  check("invalid jump placed->delivered refused", r.status === 409, `${r.status}`);
  r = await admin.json("POST", `/admin/orders/${o1._id}/status`, { status: "confirmed" });
  check("admin confirms order1", r.status === 200 && r.json.status === "confirmed", JSON.stringify(r.json));
  r = await buyer.json("POST", `/orders/${o1._id}/cancel`, { reason: "No longer need it" });
  check("customer full-cancels confirmed order", r.status === 200, JSON.stringify(r.json));
  check("full cancel restores only still-active items (Alpha back, Bravo not doubled)", (await stockOf(pA.id)) === 10 && (await stockOf(pB.id)) === 5, `${await stockOf(pA.id)}/${await stockOf(pB.id)}`);
  r = await buyer.json("POST", `/orders/${o1._id}/cancel`, {});
  check("second full cancel refused", r.status === 409);
  check("stock still not doubled after 2nd cancel attempt", (await stockOf(pA.id)) === 10);

  /* ---------- 7. Returns ---------- */
  section("7. Returns");
  await buyer.json("POST", "/cart/add", { productId: pA.id, variantId: pA.v, quantity: 1 });
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "cod" });
  check("order2 placed (standard free)", r.status === 201, JSON.stringify(r.json));
  const order2Id = r.json.orderId;
  const o2 = await orderDoc(order2Id);
  check("order2 totals", o2.total === 4000 && o2.shippingCharge === 0 && (await stockOf(pA.id)) === 9);
  r = await buyer.json("POST", `/orders/${o2._id}/return`, { reason: "Trying to return too early" });
  check("return before delivery refused", r.status === 409, `${r.status}`);
  r = await admin.json("POST", `/admin/orders/${o2._id}/status`, { status: "return_requested" });
  check("admin cannot fake a return request", r.status === 409, `${r.status}`);
  for (const st of ["confirmed", "shipped", "delivered"]) {
    r = await admin.json("POST", `/admin/orders/${o2._id}/status`, { status: st });
    check(`admin -> ${st}`, r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  }
  check("COD marked paid on delivery", (await orderDoc(o2._id)).paymentStatus === "paid");
  r = await buyer.json("POST", `/orders/${o2._id}/return`, { reason: "short" });
  check("return reason <10 chars refused", r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
  r = await buyer.json("POST", `/orders/${o2._id}/return`, {});
  check("missing return reason refused", r.status === 400, `${r.status}`);
  r = await buyer.json("POST", `/orders/${o2._id}/return`, { reason: "The bottle arrived damaged." });
  check("valid return request", r.status === 200 && r.json.order.status === "return_requested", JSON.stringify(r.json));
  check("no restock yet on return_requested", (await stockOf(pA.id)) === 9);
  r = await buyer.json("POST", `/orders/${o2._id}/return`, { reason: "The bottle arrived damaged again" });
  check("duplicate return request refused", r.status === 409, `${r.status}`);
  // admin rejects return (back to delivered) -> no restock
  r = await admin.json("POST", `/admin/orders/${o2._id}/status`, { status: "delivered" });
  check("admin rejects return", r.status === 200 && r.json.status === "delivered", JSON.stringify(r.json));
  check("rejected return does not restock", (await stockOf(pA.id)) === 9);
  // customer re-requests, admin approves -> restock once
  r = await buyer.json("POST", `/orders/${o2._id}/return`, { reason: "The bottle arrived damaged." });
  check("re-request after rejection", r.status === 200, `${r.status}`);
  r = await admin.get("/admin/returns");
  check("admin returns page lists request", r.status === 200 && r.text.includes(o2.orderNumber));
  r = await admin.json("POST", `/admin/orders/${o2._id}/status`, { status: "returned", note: "Approved" });
  check("admin approves return", r.status === 200 && r.json.status === "returned", JSON.stringify(r.json));
  check("approved return restocks once", (await stockOf(pA.id)) === 10);
  check("items marked returned", (await orderDoc(o2._id)).items[0].status === "returned");
  r = await admin.json("POST", `/admin/orders/${o2._id}/status`, { status: "delivered" });
  check("finished order cannot change", r.status === 409);
  check("stock not restored again", (await stockOf(pA.id)) === 10);
  r = await buyer.json("POST", `/orders/${o2._id}/cancel`, {});
  check("returned order cannot be cancelled", r.status === 409, `${r.status}`);

  /* ---------- 10b. Admin list: sort/filter/search/pagination/permissions ---------- */
  section("10b. Admin order management");
  // Seed 12 deterministic orders directly (distinct dates/totals/customers)
  const seeded = [];
  const baseAddr = { fullName: "Buyer Home", phone: "9876543210", house: "1", street: "MG Road", area: "Town", city: "Tellicherry", state: "Kerala", pincode: "670101", country: "India" };
  for (let i = 0; i < 12; i += 1) {
    const isBuyer = i % 2 === 0;
    const oid = (await db.collection("orders").insertOne({
      orderNumber: `PWSEED${String(i).padStart(4, "0")}`,
      user: isBuyer ? buyerDoc : otherDoc,
      items: [{ product: new mongoose.Types.ObjectId(pA.id), variantId: new mongoose.Types.ObjectId(pA.v), name: "Alpha Scent", brand: "Dior", image: "", size: 100, sku: "ALPHA100", unitPrice: 4000, mrp: 5000, quantity: 1, lineTotal: 4000, status: "active", cancellationReason: "" }],
      address: { ...baseAddr, fullName: isBuyer ? "Buyer Home" : "Other Home" },
      paymentMethod: "cod", paymentStatus: i === 3 ? "paid" : "pending",
      subtotal: 5000, offerDiscount: 1000, couponCode: "", couponDiscount: 0,
      deliveryOption: "standard", shippingCharge: 0, total: 1000 + i * 100,
      status: i === 5 ? "cancelled" : "placed", statusHistory: [{ status: "placed", note: "", at: new Date() }],
      returnReason: "", returnRequestedAt: null, cancellationReason: "", cancelledAt: null, deliveredAt: null, notes: "",
      createdAt: new Date(Date.now() + (i + 1) * 24 * 60 * 60 * 1000), updatedAt: new Date(),
    })).insertedId;
    seeded.push({ id: oid, n: `PWSEED${String(i).padStart(4, "0")}`, total: 1000 + i * 100, isBuyer });
  }
  const totalOrders = await db.collection("orders").countDocuments({});
  check("seeded total orders = 14", totalOrders === 14, String(totalOrders));

  r = await admin.get("/admin/orders");
  check("admin orders page 200", r.status === 200);
  const newestFirst = r.text.indexOf(seeded[11].n) !== -1 && r.text.indexOf(seeded[11].n) < r.text.indexOf(seeded[10].n);
  check("default sort is newest-first (seed11 before seed10)", newestFirst);
  check("page 1 shows first 10 of 14", /Showing <strong>1-10<\/strong>/.test(r.text) && /of <strong>14<\/strong>/.test(r.text), (r.text.match(/Showing.*?<\/div>/) || [""])[0]);
  check("clear filters NOT shown when no filters", !/Clear Filters/.test(r.text));
  r = await admin.get("/admin/orders?page=2");
  check("page 2 shows remaining 4 incl oldest seeded", /Showing <strong>11-14<\/strong>/.test(r.text) && r.text.includes(seeded[0].n), `${r.status}`);

  r = await admin.get(`/admin/orders?q=${encodeURIComponent("Buyer One")}`);
  check("admin search by customer name (buyer only)", r.text.includes(seeded[0].n) && !r.text.includes(seeded[1].n));
  check("Clear Filters link shown with filters", /Clear Filters/.test(r.text) && /href="\/admin\/orders"/.test(r.text));
  r = await admin.get(`/admin/orders?q=${encodeURIComponent(seeded[4].n)}`);
  check("admin search by order number", r.text.includes(seeded[4].n) && !r.text.includes(seeded[5].n));
  r = await admin.get("/admin/orders?status=cancelled");
  check("admin status filter cancelled", r.text.includes(o1.orderNumber) && r.text.includes(seeded[5].n) && !r.text.includes(seeded[4].n));
  r = await admin.get("/admin/orders?status=pending");
  check("admin pending filter = placed+confirmed", r.text.includes(seeded[4].n) && !r.text.includes(o1.orderNumber));
  r = await admin.get("/admin/orders?paymentStatus=paid");
  check("admin paymentStatus filter", r.text.includes(o2.orderNumber) && r.text.includes(seeded[3].n) && !r.text.includes(seeded[4].n));
  r = await admin.get("/admin/orders?sort=amount-high");
  check("sort amount-high puts largest total first", r.text.indexOf(seeded[11].n) !== -1 && r.text.indexOf(seeded[11].n) < r.text.indexOf(seeded[10].n));
  r = await admin.get("/admin/orders?sort=amount-low");
  check("sort amount-low: smallest seeded total first, largest seeded pushed off page 1", r.text.includes(seeded[0].n) && r.text.indexOf(seeded[0].n) < r.text.indexOf(seeded[9].n) && !r.text.includes(seeded[11].n));

  r = await admin.get(`/admin/orders/${o2._id}`);
  check("admin details: customer+address+return reason+update UI", r.status === 200 && /Buyer One/.test(r.text) && /Buyer Home/.test(r.text) && /arrived damaged/.test(r.text), `${r.status}`);
  r = await admin.get(`/admin/orders/not-an-id`);
  check("admin details bad id redirects", r.status === 302, `${r.status} ${r.location}`);
  r = await buyer.get("/admin/orders");
  check("customer cannot open admin orders", r.status === 302 && /admin\/login/.test(r.location || ""), `${r.status} ${r.location}`);
  r = await buyer.json("POST", `/admin/orders/${o2._id}/status`, { status: "delivered" });
  check("customer cannot update admin status", r.status !== 200, `${r.status}`);
  r = await admin.json("POST", `/admin/orders/${o2._id}/status`, { status: "nonsense" });
  check("admin unknown status -> 400", r.status === 400, `${r.status}`);

  // Invoice for returned order still downloads
  r = await buyer.get(`/orders/${o2._id}/invoice`);
  check("invoice for returned order downloads", r.status === 200 && r.text.startsWith("%PDF"), `${r.status}`);

  /* ---------- Coupon + concurrency (before admin seeding counts) ---------- */
  section("Coupon at checkout + double-submit safety");
  await db.collection("coupons").insertOne({
    code: "TEST10", description: "Test flat 500", discountType: "flat", discountValue: 500,
    minPurchase: 0, maxDiscount: 0, startsAt: new Date(Date.now() - 864e5),
    expiresAt: new Date(Date.now() + 864e5 * 30), isActive: true, isDeleted: false,
    createdAt: new Date(), updatedAt: new Date(),
  });
  await buyer.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 2 });
  r = await buyer.json("POST", "/cart/coupon", { code: "TEST10" });
  check("coupon applied to cart", r.status === 200 && r.json.totals.couponDiscount === 500 && r.json.totals.total === 5500, JSON.stringify(r.json.totals));
  const placeResults = await Promise.all([
    buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "cod" }),
    buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "cod" }),
  ]);
  const wins = placeResults.filter((x) => x.status === 201).length;
  check("concurrent double place: exactly one order", wins === 1 && placeResults.every((x) => x.status !== 500), JSON.stringify(placeResults.map((x) => x.status)));
  check("stock deducted exactly once for the winning order", (await stockOf(pB.id)) === 3, String(await stockOf(pB.id)));
  const order3 = await db.collection("orders").findOne({ user: buyerDoc, status: "placed", "items.product": new mongoose.Types.ObjectId(pB.id) });
  check("coupon stored on order (server totals)", !!order3 && order3.couponDiscount === 500 && order3.couponCode === "TEST10" && order3.total === 5500, JSON.stringify(order3 && { t: order3.total, c: order3.couponDiscount, code: order3.couponCode }));
  const cancelResults = await Promise.all([
    buyer.json("POST", `/orders/${order3._id}/cancel`, {}),
    buyer.json("POST", `/orders/${order3._id}/cancel`, {}),
  ]);
  check("concurrent double cancel: exactly one succeeds", cancelResults.filter((x) => x.status === 200).length === 1 && cancelResults.every((x) => x.status !== 500), JSON.stringify(cancelResults.map((x) => x.status)));
  check("concurrent cancel restocks only once", (await stockOf(pB.id)) === 5, String(await stockOf(pB.id)));

  /* ---------- Failed checkout must restore the claimed cart ---------- */
  section("Failed placement restores cart (standalone fallback)");
  await buyer.json("POST", "/cart/add", { productId: pB.id, variantId: pB.v, quantity: 1 });
  const ordersBeforeFail = await db.collection("orders").countDocuments({ user: buyerDoc });
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(pB.id) }, { $set: { "variants.0.stock": 0 } });
  r = await buyer.json("POST", "/checkout/place", { addressId: String(buyerAddr), paymentMethod: "cod" });
  check("sold-out item -> 409 with redirect to cart", r.status === 409 && r.json.redirect === "/cart", JSON.stringify(r.json));
  check("no order created for failed attempt", (await db.collection("orders").countDocuments({ user: buyerDoc })) === ordersBeforeFail);
  check("cart restored after failed attempt (not lost)", (await cartItems(buyerDoc)).length === 1);
  await db.collection("products").updateOne({ _id: new mongoose.Types.ObjectId(pB.id) }, { $set: { "variants.0.stock": 5 } });
  r = await buyer.json("POST", "/cart/remove", { productId: pB.id, variantId: pB.v });
  check("cleanup remove works after restore", r.status === 200 && (await cartItems(buyerDoc)).length === 0);

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch(async (e) => { console.error("TEST CRASH", e); try { await mongoose.disconnect(); } catch {} process.exit(2); });
