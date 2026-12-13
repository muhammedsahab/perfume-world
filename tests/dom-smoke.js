/* Runs the real storefront scripts (csrf.js + store.js) against server-rendered pages inside jsdom.
   Needs: npm i --no-save jsdom   (not a project dependency). */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const mongoose = require("mongoose");
require("dotenv").config();
const { Client, check, section, summary, BASE } = require("./helpers");

const load = async (client, urlPath, { beforeParse } = {}) => {
  const res = await client.get(urlPath);
  const dom = new JSDOM(res.text, { url: BASE + urlPath, runScripts: "outside-only", pretendToBeVisual: true, beforeParse(window) {
    window.fetch = async (u, init = {}) => {
      const headers = { ...(init.headers instanceof window.Headers ? Object.fromEntries(init.headers) : init.headers), Cookie: client.cookieHeader() };
      const res = await fetch(new URL(u, BASE), { ...init, redirect: "manual", headers });
      if (process.env.DEBUG_DOM) console.log("   fetch", init.method || "GET", u, res.status, JSON.stringify(headers).slice(0, 160));
      return res;
    };
    window.__navigations = [];
    if (beforeParse) beforeParse(window);
  } });
  const run = (file) => dom.window.eval(fs.readFileSync(path.join(process.cwd(), file), "utf8"));
  run("public/js/csrf.js"); run("public/user/js/store.js");
  return dom;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  const sauvage = await db.collection("products").findOne({ name: "Sauvage" });
  if (!sauvage) throw new Error("Run tests/e2e-store.js first to seed the catalogue.");
  // the cart needs a signed-in customer: create a verified one directly in the database and sign in through the real form
  const bcrypt = require("bcryptjs");
  await db.collection("users").deleteMany({ email: "test-dom@example.com" });
  await db.collection("users").insertOne({ name: "Dom Tester", username: "dom_t", email: "test-dom@example.com", password: await bcrypt.hash("Test@12345", 10), role: "customer", isVerified: true, isBlocked: false, createdAt: new Date(), updatedAt: new Date() });
  await db.collection("carts").deleteMany({});
  const client = new Client();
  await client.form("POST", "/login", { email: "test-dom@example.com", password: "Test@12345" });

  section("Product page script");
  let dom = await load(client, `/products/${sauvage._id}`);
  let d = dom.window.document;
  check("csrf.js read the meta token", typeof dom.window.getCsrfToken() === "string" && dom.window.getCsrfToken().length === 64);
  check("default variant is the first in-stock size (50ml, ₹7,000)", d.getElementById("productPrice").textContent === "₹7,000");
  check("stock text shown", /stock/i.test(d.getElementById("productStockText").textContent));
  const soldOut = d.querySelector('[data-variant-id].sold-out');
  check("sold-out size button is disabled (cannot be selected/bought)", soldOut.disabled === true && soldOut.dataset.stock === "0");
  soldOut.click();
  check("add to cart remains enabled for the default in-stock size", !d.getElementById("addProductToCart").disabled && /In stock|left in stock/.test(d.getElementById("productStockText").textContent));
  d.querySelector('[data-variant-id]:not(.sold-out)').click();
  check("selecting an in-stock size re-enables purchase", !d.getElementById("addProductToCart").disabled);
  for (let i = 0; i < 9; i += 1) d.getElementById("increaseQuantity").click();
  check("quantity stops at the per-item maximum (5)", d.getElementById("productQuantity").textContent === "5");
  d.getElementById("decreaseQuantity").click();
  d.querySelectorAll(".thumbnail")[1].click();
  check("thumbnail click swaps the main image", d.getElementById("mainProductImage").getAttribute("src") === d.querySelectorAll(".thumbnail")[1].dataset.image);
  d.getElementById("zoomContainer").dispatchEvent(new dom.window.MouseEvent("mouseenter"));
  check("zoom class toggles on hover", d.getElementById("zoomContainer").classList.contains("zooming"));
  d.getElementById("addProductToCart").click();
  await wait(700);
  check("add to cart POSTs with CSRF header and updates navbar badge", !!d.getElementById("cartBadge") && d.getElementById("cartBadge").textContent === "1", d.getElementById("productFeedback").textContent);
  const cart = await client.get("/cart");
  check("server cart contains quantity 4 (UI qty after one decrement)", /<span>4<\/span>/.test(cart.text));

  section("Cart page script");
  dom = await load(client, "/cart");
  d = dom.window.document;
  let reloads = 0;
  dom.window.confirm = () => true;
  const inc = d.querySelector('[data-cart-action="increment"]');
  inc.click(); await wait(500);
  const after = await client.get("/cart");
  check("increment button updates the server cart (4 -> 5)", /<span>5<\/span>/.test(after.text));
  dom = await load(client, "/cart"); d = dom.window.document;
  check("increment disabled at the maximum", d.querySelector('[data-cart-action="increment"]').disabled === true);
  dom.window.confirm = () => true;
  d.querySelector('[data-cart-action="remove"]').click(); await wait(200);
  d.getElementById("confirmRemoveItem").click(); await wait(500);
  const gone = await client.get("/cart");
  check("remove button removes the line on the server", !/data-product-id/.test(gone.text) && /Your Cart is Empty/.test(gone.text));

  section("Shop page script");
  dom = await load(client, "/shop?q=Bulk&category=women&sort=price-low");
  d = dom.window.document;
  check("sort select + filter form present", !!d.getElementById("shopSort") && !!d.getElementById("shopFilterForm"));
  const form = d.getElementById("shopFilterForm");
  let submitted = null;
  form.submit = () => { submitted = new dom.window.URLSearchParams(new dom.window.FormData(form)).toString(); };
  d.getElementById("shopSort").value = "name-desc";
  d.getElementById("shopSort").dispatchEvent(new dom.window.Event("change"));
  check("changing sort re-submits the whole form (search/category kept)", /q=Bulk/.test(submitted) && /category=women/.test(submitted) && /sort=name-desc/.test(submitted), submitted);
  const guestClient = new Client();
  dom = await load(guestClient, `/products/${sauvage._id}`); d = dom.window.document;
  d.getElementById("addProductToCart").click(); await wait(600);
  check("guest clicking Add to Cart is told to log in", /Please log in to add products to your cart/.test(d.getElementById("productFeedback").textContent) && /Please log in/.test(d.querySelector(".store-toast")?.textContent || ""), d.getElementById("productFeedback").textContent);
  dom = await load(guestClient, "/shop"); d = dom.window.document;
  d.querySelector("[data-wishlist-toggle]").click(); await wait(500);
  check("guest wishlist click is redirected to login (401 handled)", /Please log in/.test(d.querySelector(".store-toast")?.textContent || ""));

  const ok = summary();
  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error("TEST CRASH", e); process.exit(2); });