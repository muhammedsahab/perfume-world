/* End-to-end tests: auth, CSRF, admin categories, products, variants, coupons, users, order/return/review/offer/analytics pages.
   Run with the app and MongoDB running:  node tests/e2e-admin.js
   Needs an admin account: ADMIN_EMAIL / ADMIN_PASSWORD (default admin@test.com / Admin@12345). */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const sharp = require("sharp");
const { Client, check, section, summary, makeImage } = require("./helpers");

const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@test.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Admin@12345";

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  for (const c of ["categories", "products", "coupons", "orders", "carts", "wishlists", "reviews"]) await db.collection(c).deleteMany({});

  const anon = new Client();
  const admin = new Client();

  section("CSRF, logout and error pages");
  let r = await anon.raw("POST", "/login", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "email=a@b.com&password=x" });
  check("POST without CSRF token -> friendly 403 page (not raw text)", r.status === 403 && /<html/i.test(r.text) && /try that again|session/i.test(r.text), r.text.slice(0, 80));
  check("403 page shows no stack trace / paths", !/at .*\.js|node_modules|\/home\//.test(r.text));
  r = await anon.get("/logout");
  check("GET /logout does not exist -> custom 404 page", r.status === 404 && /404/.test(r.text) && /<html/i.test(r.text));
  r = await anon.get("/this/page/does/not/exist");
  check("unknown URL shows the custom 404 page", r.status === 404 && /PAGE NOT FOUND/.test(r.text));
  r = await anon.get("/admin/nope");
  check("unknown admin URL redirects to login or shows 404 (never a raw error)", [302, 404].includes(r.status) && !/Cannot GET/.test(r.text));
  r = await anon.get("/login");
  check("login page contains injected CSRF hidden input + meta + script", /name="_csrf"/.test(r.text) && /name="csrf-token"/.test(r.text) && /\/js\/csrf\.js/.test(r.text));
  check("login/auth pages are never cached (Back-button safe)", /no-store/.test(r.headers.get("cache-control") || ""), r.headers.get("cache-control"));
  r = await anon.json("POST", "/cart/add", { productId: "x" });
  check("API errors are JSON, not HTML", /application\/json/.test(r.headers.get("content-type") || ""));

  section("Admin authentication");
  r = await anon.get("/admin/categories");
  check("unauthenticated admin page redirects to login", r.status === 302 && /admin\/login/.test(r.location), `${r.status} ${r.location}`);
  r = await admin.form("POST", "/admin/login", { email: ADMIN_EMAIL, password: "wrong-password" });
  check("wrong admin password -> 401", r.status === 401, r.status);
  r = await admin.raw("POST", "/admin/login", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `email[$ne]=x&password[$ne]=x&_csrf=${admin.tokens.admin}` });
  check("NoSQL operator object in login is rejected cleanly (400, not 500)", r.status === 400, r.status);
  r = await admin.form("POST", "/admin/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  check("admin login redirects to dashboard", r.status === 302 && /dashboard/.test(r.location), `${r.status} ${r.location}`);
  check("admin session uses its own cookie (perfume.admin.sid)", Boolean(admin.cookies["perfume.admin.sid"]) && !admin.cookies["perfume.sid"]);
  r = await admin.get("/admin/dashboard");
  check("dashboard renders with real stat cards", r.status === 200 && /CUSTOMERS/.test(r.text) && /REVENUE/.test(r.text));
  check("admin pages are not cacheable", /no-store/.test(r.headers.get("cache-control") || ""));
  for (const [label, href] of [["Dashboard", "/admin/dashboard"], ["Products", "/admin/products"], ["Categories", "/admin/categories"], ["Orders", "/admin/orders"], ["Return", "/admin/returns"], ["Reviews", "/admin/reviews"], ["Offers", "/admin/offers"], ["Coupons", "/admin/coupons"], ["Users", "/admin/users"], ["Analytics", "/admin/analytics"]]) {
    const page = await admin.get(href);
    check(`sidebar page "${label}" opens (${href})`, page.status === 200 && new RegExp(`href="${href}"`).test(page.text), page.status);
  }
  check("sidebar logout is a POST form", /action="\/admin\/logout" method="POST"/.test(r.text));

  section("Category CRUD + validation");
  r = await admin.json("POST", "/admin/categories", { name: "Men", description: "Fragrances for men" });
  check("create category", r.status === 201 && r.json.success, JSON.stringify(r.json));
  const menId = r.json.category._id;
  for (const bad of ["Men 2", "123", "Oud!", "A", "<b>x</b>", "x".repeat(61)]) {
    r = await admin.json("POST", "/admin/categories", { name: bad });
    check(`category name "${bad.slice(0, 12)}" rejected`, r.status === 400, r.status);
  }
  r = await admin.json("POST", "/admin/categories", { name: "Men 2" });
  check("digits in a category name give a clear message", /no numbers/.test(r.json.errors.name || r.json.message), JSON.stringify(r.json));
  r = await admin.json("POST", "/admin/categories", { name: "  men  " });
  check("duplicate name (case/space-insensitive) -> 409", r.status === 409);
  r = await admin.json("POST", "/admin/categories", { name: { $ne: "x" } });
  check("object as name -> 400", r.status === 400);
  r = await admin.json("PUT", `/admin/categories/${menId}`, { name: "Men's Perfumes", description: "Updated", isListed: true });
  check("edit category", r.status === 200 && r.json.category.name === "Men's Perfumes");
  r = await admin.json("POST", "/admin/categories", { name: "Women" });
  const womenId = r.json.category._id;
  r = await admin.json("PUT", `/admin/categories/${womenId}`, { name: "men's perfumes" });
  check("rename to existing name -> 409", r.status === 409);
  r = await admin.json("PUT", `/admin/categories/${womenId}`, { name: "Women 3" });
  check("edit with digits -> 400", r.status === 400);
  r = await admin.json("PUT", "/admin/categories/not-an-id", { name: "Zed" });
  check("invalid ObjectId -> 400", r.status === 400);
  r = await admin.json("PATCH", `/admin/categories/${womenId}/status`);
  check("unlist category", r.status === 200 && r.json.isListed === false);
  r = await admin.json("PATCH", `/admin/categories/${womenId}/status`);
  check("list category again", r.status === 200 && r.json.isListed === true);
  r = await admin.json("POST", "/admin/categories", { name: "Temp Cat" });
  const tempId = r.json.category._id;
  r = await admin.json("DELETE", `/admin/categories/${tempId}`);
  check("soft delete category", r.status === 200);
  const rawDeleted = await db.collection("categories").findOne({ _id: new mongoose.Types.ObjectId(tempId) });
  check("deleted category still exists with isDeleted=true", rawDeleted && rawDeleted.isDeleted === true);

  section("Category list: search + status + pagination + sort");
  const letters = "ABCDEFGHIJKL".split("");
  for (const l of letters) await admin.json("POST", "/admin/categories", { name: `Series ${l}` });
  r = await admin.get("/admin/categories?limit=5");
  const names = [...r.text.matchAll(/data-name="([^"]*)"/g)].map((m) => m[1]);
  check("page 1 shows 5 rows, newest first", names.length === 5 && names[0] === "Series L" && names[4] === "Series H", names.join(","));
  r = await admin.get("/admin/categories?limit=5&page=3");
  const n3 = [...r.text.matchAll(/data-name="([^"]*)"/g)].map((m) => m[1]);
  check("page 3 continues the descending order", n3[0] === "Series B", n3.join(","));
  r = await admin.get("/admin/categories?limit=5&page=999");
  check("page beyond last is clamped", r.status === 200 && /of\s*<strong>\s*3\s*<\/strong>/.test(r.text));
  r = await admin.get("/admin/categories?page=abc&limit=zzz&page[$gt]=1&q[$ne]=a");
  check("garbage / operator parameters handled safely", r.status === 200);
  r = await admin.get("/admin/categories?q=series&limit=5&page=2");
  const sn = [...r.text.matchAll(/data-name="([^"]*)"/g)].map((m) => m[1]);
  check("search + pagination together", sn.length === 5 && sn[0] === "Series G", sn.join(","));
  r = await admin.get("/admin/categories?q=zzzz");
  check("empty search result message + clear link", /No categories match/.test(r.text));

  section("Add-product page: categories come from MongoDB");
  r = await admin.get("/admin/products/add");
  check("add-product form lists the real categories", /Men&#39;s Perfumes/.test(r.text) && /Series A/.test(r.text) && /Women/.test(r.text));
  check("deleted category is not offered", !/Temp Cat/.test(r.text));
  check("form offers 'Add new category'", /Add new category/.test(r.text));
  check("SKU field is automatic (read-only)", /Generated automatically/.test(r.text) && !/name="sku"/.test(r.text));
  check("cropper + dropzone present", /cropper/i.test(r.text) && /id="dropzone"/.test(r.text));

  section("Product creation: validation");
  const f = (name, buf, type = "image/jpeg") => ({ field: "images", buffer: buf, name, type });
  const three = async () => [f("a.jpg", await makeImage(600, { r: 200, g: 20, b: 20 })), f("b.jpg", await makeImage(700, { r: 20, g: 200, b: 20 })), f("c.jpg", await makeImage(800, { r: 20, g: 20, b: 200 }))];
  const base = { name: "Sauvage Eau de Parfum", brand: "Dior", shortDescription: "A fresh and woody scent for men.", description: "A fresh and woody fragrance for men with a long lasting trail.", category: menId, gender: "Men", fragranceFamily: "Woody", concentration: "Eau de Parfum", notesTop: "Bergamot", notesHeart: "Pepper", notesBase: "Ambroxan", highlights: "Long lasting\nAuthentic", taxRate: "18", isListed: "true", isFeatured: "false", size: "100", price: "12000", salePrice: "10000", costPrice: "6000", stock: "10", lowStockThreshold: "3" };
  const errField = (res, field) => (res.json && res.json.errors || []).some((e) => e.field === field);

  r = await admin.multipart("POST", "/admin/products", {}, []);
  check("empty form: every required field gets its own message", r.status === 400 && ["name", "brand", "shortDescription", "description", "category", "concentration", "size", "price", "stock"].every((x) => errField(r, x)), JSON.stringify(r.json && r.json.errors && r.json.errors.map((e) => e.field)));
  for (const [label, patch, field] of [
    ["name only digits", { name: "12345" }, "name"], ["name too short", { name: "A" }, "name"], ["brand with html", { brand: "<b>x</b>" }, "brand"],
    ["short description too short", { shortDescription: "short" }, "shortDescription"], ["description too short", { description: "too short" }, "description"],
    ["category malformed", { category: "bad" }, "category"], ["concentration missing", { concentration: "" }, "concentration"],
    ["price zero", { price: "0" }, "price"], ["price text", { price: "abc" }, "price"], ["sale >= price", { salePrice: "12000" }, "salePrice"],
    ["cost > price", { costPrice: "13000" }, "costPrice"], ["negative stock", { stock: "-1" }, "stock"], ["fractional stock", { stock: "2.5" }, "stock"],
    ["volume 0", { size: "0" }, "size"], ["tax > 100", { taxRate: "150" }, "taxRate"], ["gender invalid", { gender: "Robot" }, "gender"],
  ]) {
    r = await admin.multipart("POST", "/admin/products", { ...base, ...patch }, await three());
    check(`${label} -> error on field "${field}"`, r.status === 400 && errField(r, field), JSON.stringify(r.json && r.json.errors));
  }
  r = await admin.multipart("POST", "/admin/products", { ...base, category: "507f1f77bcf86cd799439011" }, await three());
  check("non-existent category rejected on the category field", r.status === 400 && errField(r, "category"));
  r = await admin.multipart("POST", "/admin/products", { ...base, category: tempId }, await three());
  check("soft-deleted category rejected", r.status === 400 && errField(r, "category"));

  section("Product creation: images");
  const dir = path.join(process.cwd(), "public/uploads/products");
  const files0 = fs.readdirSync(dir).length;
  r = await admin.multipart("POST", "/admin/products", base, (await three()).slice(0, 2));
  check("2 images -> message on the images field", r.status === 400 && errField(r, "images") && /at least 3/.test(r.json.message));
  r = await admin.multipart("POST", "/admin/products", base, []);
  check("0 images rejected", r.status === 400 && errField(r, "images"));
  r = await admin.multipart("POST", "/admin/products", base, [...(await three()).slice(0, 2), f("fake.jpg", Buffer.from("not an image"))]);
  check("fake image rejected with the file name", r.status === 400 && /fake\.jpg/.test(r.json.message), r.json && r.json.message);
  r = await admin.multipart("POST", "/admin/products", base, [...(await three()).slice(0, 2), f("x.gif", await makeImage(600, { r: 1, g: 2, b: 3 }, "gif"), "image/gif")]);
  check("GIF rejected by type", r.status === 400, r.status);
  r = await admin.multipart("POST", "/admin/products", base, [...(await three()).slice(0, 2), f("tiny.jpg", await makeImage(100))]);
  check("tiny image rejected with a size message", r.status === 400 && /too small/.test(r.json.message));
  const big = Buffer.concat([await makeImage(600), Buffer.alloc(6 * 1024 * 1024, 1)]);
  r = await admin.multipart("POST", "/admin/products", base, [...(await three()).slice(0, 2), f("big.jpg", big)]);
  check("image over 5 MB rejected", r.status === 400 && /5 MB/.test(r.json.message), r.json && r.json.message);
  const nine = []; for (let i = 0; i < 9; i += 1) nine.push(f(`n${i}.jpg`, await makeImage(400)));
  r = await admin.multipart("POST", "/admin/products", base, nine);
  check("more than 8 images rejected", r.status === 400);
  check("failed uploads leave no orphan files or products", fs.readdirSync(dir).length === files0 && (await db.collection("products").countDocuments()) === 0);

  section("Product creation: success + automatic SKU");
  r = await admin.multipart("POST", "/admin/products", { ...base, sku: "HACKED-SKU" }, await three());
  check("product created", r.status === 201 && r.json.success, JSON.stringify(r.json));
  const productId = r.json.productId;
  check("redirects to the product details page", r.json.redirect === `/admin/products/${productId}`);
  let doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(productId) });
  check("SKU is generated (BRAND-NAME-SIZE-XXXX) and a client-sent SKU is ignored", /^DIO-SAU-100-[A-F0-9]{4}$/.test(doc.variants[0].sku), doc.variants[0].sku);
  check("variant fields stored (price, sale, cost, stock, threshold)", doc.variants[0].price === 12000 && doc.variants[0].salePrice === 10000 && doc.variants[0].costPrice === 6000 && doc.variants[0].stock === 10 && doc.variants[0].lowStockThreshold === 3);
  check("derived values (minPrice, totalStock, slug) set", doc.minPrice === 10000 && doc.totalStock === 10 && doc.slug === "sauvage-eau-de-parfum");
  check("3 images stored as webp with thumbnails", doc.images.length === 3 && doc.images.every((i) => /^\/uploads\/products\/[\w-]+\.webp$/.test(i.url) && /-thumb\.webp$/.test(i.thumbUrl)));
  const meta = await sharp(path.join(process.cwd(), "public", doc.images[0].url)).metadata();
  check("image resized to 1000x1000", meta.width === 1000 && meta.height === 1000);
  r = await admin.multipart("POST", "/admin/products", { ...base, name: "Sauvage Eau de Parfum" }, await three());
  const secondSku = (await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(r.json.productId) })).variants[0].sku;
  check("same brand/name/size gets a DIFFERENT unique SKU", secondSku !== doc.variants[0].sku, secondSku);
  const skuSet = new Set(); const dup = [];
  for (const p of await db.collection("products").find({}).toArray()) for (const v of p.variants) { if (skuSet.has(v.sku)) dup.push(v.sku); skuSet.add(v.sku); }
  check("all SKUs in the database are unique", dup.length === 0);
  await admin.json("DELETE", `/admin/products/${r.json.productId}`, { confirm: "DELETE" });

  section("Product details + variants (add / edit / delete)");
  r = await admin.get(`/admin/products/${productId}`);
  check("details page: name, pricing, inventory, variant table, pyramid", r.status === 200 && /Sauvage Eau de Parfum/.test(r.text) && /Variant Management/.test(r.text) && /Olfactory Pyramid/.test(r.text) && /Bergamot/.test(r.text));
  check("details page lists the first variant's SKU", r.text.includes(doc.variants[0].sku));
  r = await admin.get(`/admin/products/${productId}/variants/add`);
  check("add-variant page renders", r.status === 200 && /Generated automatically/.test(r.text));
  const v50 = { size: "50", price: "7000", salePrice: "", costPrice: "3000", stock: "4", lowStockThreshold: "5", isAvailable: true };
  r = await admin.json("POST", `/admin/products/${productId}/variants`, { ...v50, size: "100" });
  check("duplicate size -> 409 on the size field", r.status === 409 && errField(r, "size"), JSON.stringify(r.json));
  r = await admin.json("POST", `/admin/products/${productId}/variants`, { ...v50, price: "-1" });
  check("variant with bad price -> field error", r.status === 400 && errField(r, "price"));
  r = await admin.json("POST", `/admin/products/${productId}/variants`, { ...v50, salePrice: "9000" });
  check("variant sale >= price -> field error", r.status === 400 && errField(r, "salePrice"));
  r = await admin.json("POST", `/admin/products/${productId}/variants`, { ...v50, sku: "MY-OWN-SKU" });
  check("add 50 ml variant", r.status === 201 && r.json.success, JSON.stringify(r.json));
  doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(productId) });
  const var50 = doc.variants.find((v) => v.size === 50);
  check("variant SKU auto-generated, client SKU ignored", /^DIO-SAU-50-[A-F0-9]{4}$/.test(var50.sku), var50.sku);
  check("product derived values updated (minPrice 7000, stock 14, 2 sizes)", doc.minPrice === 7000 && doc.totalStock === 14 && doc.variantSizes.length === 2);
  r = await admin.get(`/admin/products/${productId}/variants/${var50._id}/edit`);
  check("edit-variant page renders with the SKU read-only", r.status === 200 && r.text.includes(var50.sku));
  r = await admin.json("PUT", `/admin/products/${productId}/variants/${var50._id}`, { ...v50, stock: "20", price: "7500", sku: "CHANGED" });
  check("edit variant (price/stock)", r.status === 200);
  doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(productId) });
  const var50b = doc.variants.find((v) => v.size === 50);
  check("SKU never changes on edit", var50b.sku === var50.sku && var50b.price === 7500 && var50b.stock === 20);
  r = await admin.json("PUT", `/admin/products/${productId}/variants/${var50._id}`, { ...v50, size: "100" });
  check("editing a size to one that exists -> 409", r.status === 409);
  r = await admin.json("PATCH", `/admin/products/${productId}/variants/${var50._id}/status`);
  check("toggle variant availability", r.status === 200 && r.json.isAvailable === false);
  r = await admin.json("PATCH", `/admin/products/${productId}/variants/${var50._id}/hide`);
  check("hide variant (stays hidden)", r.status === 200);
  r = await admin.json("DELETE", `/admin/products/${productId}/variants/${var50._id}`, {});
  check("delete variant needs typing DELETE", r.status === 400 && /DELETE/.test(r.json.message));
  r = await admin.json("DELETE", `/admin/products/${productId}/variants/${var50._id}`, { confirm: "delete" });
  check("lower-case 'delete' is not accepted", r.status === 400);
  r = await admin.json("DELETE", `/admin/products/${productId}/variants/${var50._id}`, { confirm: "DELETE" });
  check("delete variant with confirmation", r.status === 200);
  doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(productId) });
  check("variant removed; product stats recalculated", doc.variants.length === 1 && doc.totalStock === 10 && doc.minPrice === 10000);
  r = await admin.json("DELETE", `/admin/products/${productId}/variants/${doc.variants[0]._id}`, { confirm: "DELETE" });
  check("the last variant cannot be deleted", r.status === 409, JSON.stringify(r.json));
  r = await admin.json("DELETE", `/admin/products/${productId}/variants/507f1f77bcf86cd799439011`, { confirm: "DELETE" });
  check("unknown variant -> 404", r.status === 404);
  r = await admin.json("POST", `/admin/products/${productId}/variants`, { ...v50, size: "75" });
  r = await admin.json("POST", `/admin/products/${productId}/variants`, { ...v50, size: "30" });

  section("Product editing: details + images");
  doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(productId) });
  r = await admin.get(`/admin/products/${productId}/edit`);
  check("edit form pre-filled; variants are managed elsewhere", r.status === 200 && /value="Sauvage Eau de Parfum"/.test(r.text) && /Manage variants/.test(r.text) && !/name="sizeChoice"/.test(r.text));
  const before = doc.images.map((i) => i.url);
  const editFields = { name: "Sauvage EDP (Edited)", brand: "Dior", shortDescription: "A fresh and woody scent for men.", description: "A fresh and woody fragrance for men with a long lasting trail.", category: menId, gender: "Men", fragranceFamily: "Woody", concentration: "Eau de Parfum", taxRate: "18", isListed: "true", isFeatured: "true", highlights: "One\nTwo" };
  r = await admin.multipart("PUT", `/admin/products/${productId}`, { ...editFields, removeImages: JSON.stringify([before[0], before[1]]), replaceTargets: "[]" }, []);
  check("removing images below 3 rejected", r.status === 400 && errField(r, "images"));
  r = await admin.multipart("PUT", `/admin/products/${productId}`, { ...editFields, name: "", removeImages: "[]", replaceTargets: "[]" }, []);
  check("edit validates fields too (empty name)", r.status === 400 && errField(r, "name"));
  r = await admin.multipart("PUT", `/admin/products/${productId}`, { ...editFields, removeImages: JSON.stringify(["/uploads/products/evil.webp"]), replaceTargets: "[]" }, []);
  check("removing a foreign image path rejected", r.status === 400);
  r = await admin.multipart("PUT", `/admin/products/${productId}`, { ...editFields, removeImages: JSON.stringify([before[2]]), replaceTargets: JSON.stringify([before[0]]) }, [
    { field: "replaceImages", buffer: await makeImage(650, { r: 255, g: 255, b: 0 }), name: "rep.jpg", type: "image/jpeg" },
    { field: "images", buffer: await makeImage(650, { r: 0, g: 255, b: 255 }), name: "add1.jpg", type: "image/jpeg" },
    { field: "images", buffer: await makeImage(650, { r: 255, g: 0, b: 255 }), name: "add2.jpg", type: "image/jpeg" },
  ]);
  check("replace + remove + add images succeeds", r.status === 200, JSON.stringify(r.json));
  doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(productId) });
  check("4 images; replaced one keeps position; variants untouched", doc.images.length === 4 && doc.images[0].url !== before[0] && doc.images[1].url === before[1] && doc.variants.length === 3);
  check("featured flag and name saved", doc.isFeatured === true && doc.name === "Sauvage EDP (Edited)");
  const gone = await admin.get(before[0]); const gone2 = await admin.get(before[2]);
  check("replaced and removed image files deleted from disk", gone.status === 404 && gone2.status === 404);

  section("Product list: stats, search, sort, pagination, hide, delete");
  for (let i = 1; i <= 7; i += 1) {
    const created = await admin.multipart("POST", "/admin/products", { ...base, name: `Bulk Scent ${["A", "B", "C", "D", "E", "F", "G"][i - 1]}`, brand: i % 2 ? "Chanel" : "Tom Ford", price: String(1000 * i + 500), salePrice: "", costPrice: "100", stock: String(i === 7 ? 0 : i + 10) }, await three());
    if (created.status !== 201) console.log("   bulk create failed:", created.status, created.text.slice(0, 200));
  }
  r = await admin.get("/admin/products?limit=5");
  const pn = [...r.text.matchAll(/data-name="([^"]*)"/g)].map((m) => m[1]);
  check("list: 5 per page, newest first", pn.length === 5 && pn[0] === "Bulk Scent G", pn.join(","));
  const statVal = (label) => { const m = r.text.match(new RegExp(label + "<\\/span><strong>\\s*(\\d+)")); return m ? m[1] : "?"; };
  check("stat cards (total / active / out of stock / low stock)", statVal("TOTAL PRODUCTS") === "8" && statVal("OUT OF STOCK") === "1" && statVal("ACTIVE PRODUCTS") === "8", `total=${statVal("TOTAL PRODUCTS")} active=${statVal("ACTIVE PRODUCTS")} oos=${statVal("OUT OF STOCK")} low=${statVal("LOW STOCK")}`);
  check("inventory value card is computed", /Inventory Value/.test(r.text) && /₹[\d,]{4,}/.test(r.text));
  check("restock card lists the sold-out product", /Restock Needed/.test(r.text) && /Bulk Scent G/.test(r.text));
  r = await admin.get("/admin/products?q=chanel&limit=5");
  check("search by brand", [...r.text.matchAll(/data-name="([^"]*)"/g)].length === 4);
  r = await admin.get(`/admin/products?q=${doc.variants[0].sku}`);
  check("search by SKU", /Sauvage EDP/.test(r.text));
  r = await admin.get("/admin/products?sort=price-low&limit=50");
  const priceOrder = [...r.text.matchAll(/data-name="([^"]*)"/g)].map((m) => m[1]);
  check("sort by price low-high", priceOrder[0] === "Bulk Scent A" || /Sauvage/.test(priceOrder[0]), priceOrder.join(","));
  r = await admin.get("/admin/products?status=out-of-stock");
  check("status filter: out of stock", /Bulk Scent G/.test(r.text) && [...r.text.matchAll(/data-name=/g)].length === 1);
  r = await admin.get(`/admin/products?category=${menId}&limit=5&page=2`);
  check("category filter + pagination", r.status === 200 && [...r.text.matchAll(/data-name=/g)].length === 3);
  r = await admin.json("PATCH", `/admin/products/${productId}/status`);
  check("hide product (toggle)", r.status === 200 && r.json.isListed === false);
  r = await admin.json("PATCH", `/admin/products/${productId}/hide`);
  check("hide endpoint", r.status === 200);
  r = await admin.json("DELETE", `/admin/products/${productId}`, {});
  check("delete product needs the DELETE confirmation", r.status === 400 && /DELETE/.test(r.json.message));
  r = await admin.json("DELETE", `/admin/products/${productId}`, { confirm: "DELETE" });
  check("soft delete product", r.status === 200 && r.json.redirect === "/admin/products");
  doc = await db.collection("products").findOne({ _id: new mongoose.Types.ObjectId(productId) });
  check("deleted product remains in MongoDB (isDeleted, images kept)", doc && doc.isDeleted === true && doc.images.length === 4);
  r = await admin.get(`/admin/products/${productId}`);
  check("details of a deleted product redirect", r.status === 302);

  section("Coupons: date validation");
  const now = Date.now(); const iso = (ms) => new Date(now + ms).toISOString(); const DAY = 864e5;
  const coupon = { code: "save10", description: "10% off", discountType: "percent", discountValue: 10, minPurchase: 500, maxDiscount: 100, startsAt: iso(60 * 1000), expiresAt: iso(10 * DAY) };
  r = await admin.json("POST", "/admin/coupons", { ...coupon, startsAt: iso(-3 * DAY) });
  check("start date in the past rejected", r.status === 400 && /Start date cannot be in the past/.test(r.json.message), JSON.stringify(r.json));
  r = await admin.json("POST", "/admin/coupons", { ...coupon, startsAt: iso(2 * DAY), expiresAt: iso(1 * DAY) });
  check("expiry before start rejected", r.status === 400 && /after the start/.test(r.json.message));
  r = await admin.json("POST", "/admin/coupons", { ...coupon, startsAt: iso(-2 * DAY), expiresAt: iso(-1 * DAY) });
  check("both dates in the past rejected", r.status === 400);
  r = await admin.json("POST", "/admin/coupons", { ...coupon, expiresAt: iso(800 * DAY) });
  check("validity longer than 2 years rejected", r.status === 400 && /2 years/.test(r.json.message));
  r = await admin.json("POST", "/admin/coupons", { ...coupon, startsAt: "not a date" });
  check("invalid date rejected", r.status === 400);
  r = await admin.json("POST", "/admin/coupons", { ...coupon, discountValue: 95 });
  check("percentage above 90 rejected", r.status === 400);
  r = await admin.json("POST", "/admin/coupons", { ...coupon, allowPastStart: true, startsAt: iso(-3 * DAY) });
  check("client cannot bypass the date rule with allowPastStart", r.status === 400);
  r = await admin.json("POST", "/admin/coupons", coupon);
  check("valid coupon created (code upper-cased)", r.status === 201);
  const cdoc = await db.collection("coupons").findOne({ code: "SAVE10" });
  r = await admin.json("POST", "/admin/coupons", coupon);
  check("duplicate code -> 409", r.status === 409);
  r = await admin.json("PUT", `/admin/coupons/${cdoc._id}`, { ...coupon, expiresAt: iso(-1 * DAY) });
  check("editing: expiry in the past rejected", r.status === 400);
  r = await admin.json("PUT", `/admin/coupons/${cdoc._id}`, { ...coupon, startsAt: iso(-5 * DAY) });
  check("editing: moving the start date into the past rejected", r.status === 400);
  await db.collection("coupons").updateOne({ _id: cdoc._id }, { $set: { startsAt: new Date(now - 2 * DAY) } });
  r = await admin.json("PUT", `/admin/coupons/${cdoc._id}`, { ...coupon, startsAt: new Date(now - 2 * DAY).toISOString(), discountValue: 15 });
  check("editing a running coupon keeps its original start date", r.status === 200, JSON.stringify(r.json));
  r = await admin.get("/admin/coupons");
  check("coupon form sets min dates (browser) via coupons.js", /coupons\.js/.test(r.text));

  section("Users: view only");
  const cust = await db.collection("users").insertOne({ name: "View Only", email: "test-viewonly@example.com", password: "x", role: "customer", isVerified: true, isBlocked: false, createdAt: new Date() });
  r = await admin.get("/admin/users");
  check("user list has no add / edit / delete-selected controls", !/id="addUserButton"|class="edit-user"|id="deleteSelectedButton"|addUserModal|editUserModal/.test(r.text));
  check("each user links to a profile page", new RegExp(`href="/admin/users/${cust.insertedId}"`).test(r.text));
  r = await admin.get(`/admin/users/${cust.insertedId}`);
  const nonSearchForms = (r.text.match(/<form/g) || []).length - (r.text.includes("topbar-search") ? 1 : 0) - (r.text.includes("sidebar-search") ? 1 : 0);
  check("profile page shows real data, read-only", r.status === 200 && /View Only/.test(r.text) && /test-viewonly@example\.com/.test(r.text) && /read-only/.test(r.text) && nonSearchForms === 1, `forms=${nonSearchForms}`);
  check("no demo data on the profile page", !/Arav Menon/.test(r.text));
  r = await admin.json("PUT", `/admin/users/${cust.insertedId}`, { name: "Hacked" });
  check("there is no admin route to edit a user", r.status === 404 || r.status === 405, r.status);
  r = await admin.json("POST", `/admin/users/${cust.insertedId}/block`);
  check("block a user", r.status === 200 && (r.json.success !== false));
  r = await admin.json("POST", `/admin/users/${cust.insertedId}/unblock`);
  check("unblock a user", r.status === 200);
  r = await admin.get("/admin/users/not-an-id");
  check("invalid user id redirects safely", r.status === 302);
  await db.collection("users").deleteOne({ _id: cust.insertedId });

  section("Logout");
  r = await admin.form("POST", "/admin/logout", {});
  check("admin logout (POST) redirects to login", r.status === 302 && /admin\/login/.test(r.location));
  r = await admin.get("/admin/categories");
  check("after logout admin pages are protected again", r.status === 302);
  const stale = new Client();
  await stale.form("POST", "/admin/login", { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  await stale.get("/admin/dashboard");
  const oldToken = stale.tokens.admin;
  await stale.form("POST", "/admin/logout", {});
  r = await stale.raw("POST", "/admin/logout", { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `_csrf=${oldToken}` });
  check("logout with a stale CSRF token still goes to the login page (no error page)", r.status === 302 && /admin\/login/.test(r.location), `${r.status} ${r.location}`);

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });