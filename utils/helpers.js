/* Tiny HTTP client with cookie jar + CSRF support for the end-to-end tests. */
const sharp = require("sharp");

const BASE = process.env.TEST_BASE_URL || "http://localhost:3100";

const scopeOf = (path) => (path === "/admin" || path.startsWith("/admin/") ? "admin" : "user");
const COOKIE = { user: "perfume.sid", admin: "perfume.admin.sid" };

class Client {
  constructor() { this.cookies = {}; this.tokens = { user: null, admin: null }; }

  get csrf() { return this.tokens.user; }
  set csrf(value) { this.tokens.user = value; }

  cookieHeader() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; "); }

  storeCookies(response) {
    const list = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    list.forEach((line) => {
      const [pair] = line.split(";");
      const idx = pair.indexOf("=");
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      if (/expires=Thu, 01 Jan 1970/i.test(line) || value === "") delete this.cookies[name];
      else this.cookies[name] = value;
    });
  }

  async raw(method, path, { headers = {}, body } = {}) {
    const scope = scopeOf(path);
    const before = this.cookies[COOKIE[scope]];
    const response = await fetch(BASE + path, {
      method, redirect: "manual", body,
      headers: { Cookie: this.cookieHeader(), ...headers },
    });
    this.storeCookies(response);
    // a new session (login / logout) has a new CSRF token
    if (this.cookies[COOKIE[scope]] !== before) this.tokens[scope] = null;
    const text = await response.text();
    const match = text.match(/name="csrf-token" content="([a-f0-9]+)"/);
    if (match) this.tokens[scope] = match[1];
    let json = null;
    try { json = JSON.parse(text); } catch (e) { /* html */ }
    return { status: response.status, headers: response.headers, text, json, location: response.headers.get("location") };
  }

  get(path) { return this.raw("GET", path); }

  async ensureCsrf(path = "/") {
    const scope = scopeOf(path);
    if (!this.tokens[scope]) {
      // a signed-in session gets its token from any page; guests from the login page
      const signedIn = Boolean(this.cookies[COOKIE[scope]]);
      await this.get(scope === "admin" ? (signedIn ? "/admin/dashboard" : "/admin/login") : (signedIn ? "/shop" : "/login"));
      if (!this.tokens[scope]) await this.get(scope === "admin" ? "/admin/login" : "/login");
    }
    return this.tokens[scope];
  }

  async form(method, path, fields) {
    const token = await this.ensureCsrf(path);
    const body = new URLSearchParams({ ...fields, _csrf: token }).toString();
    return this.raw(method, path, { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  }

  async json(method, path, data = {}) {
    const token = await this.ensureCsrf(path);
    return this.raw(method, path, {
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-CSRF-Token": token },
      body: JSON.stringify(data),
    });
  }

  async multipart(method, path, fields, files = []) {
    const token = await this.ensureCsrf(path);
    const form = new FormData();
    Object.entries(fields).forEach(([k, v]) => form.append(k, v));
    files.forEach(({ field, buffer, name, type }) => form.append(field, new Blob([buffer], { type }), name));
    return this.raw(method, path, { headers: { "X-CSRF-Token": token, Accept: "application/json" }, body: form });
  }
}

let passed = 0;
let failed = 0;
const failures = [];

const check = (name, condition, detail = "") => {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; failures.push(name); console.log(`  FAIL  ${name} ${detail}`); }
};

const section = (title) => console.log(`\n== ${title}`);
const summary = () => {
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) console.log("Failed:\n - " + failures.join("\n - "));
  return failed === 0;
};

const makeImage = (size = 600, color = { r: 120, g: 60, b: 160 }, format = "jpeg") =>
  sharp({ create: { width: size, height: size, channels: 3, background: color } })[format]().toBuffer();

// Application helper functions

const mongoose = require("mongoose");

const isValidId = (id) =>
  mongoose.Types.ObjectId.isValid(id) &&
  String(new mongoose.Types.ObjectId(id)) === String(id);

const escapeRegex = (value = "") =>
  String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const single = (value) =>
  Array.isArray(value) ? (value[0] ?? "") : (value ?? "");

const multi = (value) =>
  value === undefined || value === null
    ? []
    : Array.isArray(value)
      ? value
      : [value];

const toPositiveInt = (value, fallback = 1) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0
    ? number
    : fallback;
};

const buildQuery = (params = {}) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .map(([key, value]) => [key, String(value)])
  ).toString();

const isAjax = (req) =>
  req.xhr ||
  req.get("X-Requested-With") === "XMLHttpRequest" ||
  req.get("Accept")?.includes("application/json");

// Preserve existing E2E test helpers
module.exports = {
  Client,
  check,
  section,
  summary,
  makeImage,
  BASE,

  // Application helpers
  isValidId,
  escapeRegex,
  single,
  multi,
  toPositiveInt,
  buildQuery,
  isAjax,
};