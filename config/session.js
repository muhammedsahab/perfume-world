const session = require("express-session");
const connectMongo = require("connect-mongo");
const MongoStore = connectMongo.default || connectMongo;

if (!process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET is missing in environment variables");
}

if (!process.env.MONGO_URI) {
  throw new Error("MONGO_URI is missing in environment variables");
}

const ONE_DAY = 24 * 60 * 60;

/**
 * Customers and administrators use two completely separate session cookies:
 *   perfume.sid        – storefront (path "/")
 *   perfume.admin.sid  – admin area (path "/admin" only)
 * A customer logging in / out (or resetting a password) can therefore never
 * destroy or replace an admin session in the same browser, and vice versa.
 */
const buildSession = ({ name, cookiePath }) =>
  session({
    name,
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,

    store: MongoStore.create({
      mongoUrl: process.env.MONGO_URI,
      collectionName: "sessions",
      ttl: ONE_DAY,
      autoRemove: "native",
    }),

    cookie: {
      path: cookiePath,
      maxAge: ONE_DAY * 1000,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    },
  });

const USER_COOKIE = "perfume.sid";
const ADMIN_COOKIE = "perfume.admin.sid";

const userSession = buildSession({ name: USER_COOKIE, cookiePath: "/" });
const adminSession = buildSession({ name: ADMIN_COOKIE, cookiePath: "/admin" });

const isAdminPath = (req) => req.path === "/admin" || req.path.startsWith("/admin/");

// Picks the right session for the request.
const sessionMiddleware = (req, res, next) =>
  isAdminPath(req) ? adminSession(req, res, next) : userSession(req, res, next);

sessionMiddleware.USER_COOKIE = USER_COOKIE;
sessionMiddleware.ADMIN_COOKIE = ADMIN_COOKIE;
sessionMiddleware.isAdminPath = isAdminPath;

module.exports = sessionMiddleware;