const mongoose = require("mongoose");
const { User } = require("../models");
const { noStore } = require("./cache");
const { safeLocalPath, pathFromReferer } = require("../utils/returnTo");

const wantsJson = (req) =>
  req.xhr ||
  req.headers.accept?.includes("application/json") ||
  req.headers["content-type"]?.includes("application/json") ||
  Boolean(req.headers["x-csrf-token"]);

/**
 * Protects customer pages / actions.
 *  - signed-out visitors are sent to the login page (and brought back afterwards)
 *  - blocked / deleted / admin accounts lose the customer session
 *  - pages are never cached, so Back after logout cannot show them
 */
const isAuthenticated = async (req, res, next) => {
  noStore(req, res, async () => {
    try {
      const userId = req.session?.userId;

      if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
        const returnTo = req.method === "GET" ? safeLocalPath(req.originalUrl) : pathFromReferer(req);
        if (returnTo && req.session) req.session.returnTo = returnTo;

        if (wantsJson(req)) {
          return res.status(401).json({
            success: false,
            message: "Please log in to continue.",
            redirect: "/login",
          });
        }

        req.flash?.("warning", "Please log in to continue.");
        return res.redirect("/login");
      }

      // Fail closed if MongoDB is disconnected
      if (mongoose.connection.readyState !== 1) {
        const error = new Error("Database unavailable");
        error.statusCode = 503;
        return next(error);
      }

      const user = await User.findById(userId).select("-password");

      if (!user || user.isBlocked || user.role !== "customer") {
        const blocked = Boolean(user && user.isBlocked);
        return req.session.destroy(() => {
          res.clearCookie("perfume.sid", { path: "/" });
          if (wantsJson(req)) {
            return res.status(401).json({ success: false, message: "Please log in to continue.", redirect: "/login" });
          }
          return res.redirect(blocked ? "/login?error=blocked" : "/login");
        });
      }

      req.user = user;
      res.locals.currentUser = user;

      next();
    } catch (error) {
      next(error);
    }
  });
};

module.exports = {
  isAuthenticated,
};