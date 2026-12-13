const mongoose = require("mongoose");
const { User } = require("../models");

const isApiRequest = (req) => {
  return req.xhr || req.headers.accept?.includes("application/json");
};

// Clear admin session
const clearAdminSession = (req, res, redirect = true) => {
  req.session.destroy(() => {
    res.clearCookie("perfume.admin.sid", { path: "/admin" });

    if (isApiRequest(req)) {
      return res.status(401).json({
        success: false,
        error: "Admin session expired. Please login again.",
      });
    }

    if (redirect) {
      return res.redirect("/admin/login");
    }
  });
};

// Protect Admin Routes
const isAdminLoggedIn = async (req, res, next) => {
  try {
    const adminId = req.session?.adminId;
    const adminRole = req.session?.adminRole;

    // Check admin session
    if (!adminId || adminRole !== "admin") {
      if (isApiRequest(req)) {
        return res.status(401).json({
          success: false,
          error: "Unauthorized: Admin session required.",
        });
      }

      return res.redirect("/admin/login");
    }

    // Validate MongoDB connection
    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        success: false,
        error: "Service temporarily unavailable. Please try again later.",
      });
    }

    // Verify admin from database
    const admin = await User.findById(adminId).select("-password");

    if (!admin || admin.role !== "admin" || admin.isBlocked) {
      return clearAdminSession(req, res);
    }

    // Make admin available to controllers and views
    req.admin = admin;
    res.locals.currentAdmin = admin;

    return next();
  } catch (error) {
    return next(error);
  }
};

// Guest-only Admin Routes
const isAdminGuest = async (req, res, next) => {
  try {
    const adminId = req.session?.adminId;
    const adminRole = req.session?.adminRole;

    if (!adminId || adminRole !== "admin") {
      return next();
    }

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).send(
        "Service temporarily unavailable. Please try again later."
      );
    }

    const admin = await User.findById(adminId).select("-password");

    if (!admin || admin.role !== "admin" || admin.isBlocked) {
      return clearAdminSession(req, res);
    }

    return res.redirect("/admin/dashboard");
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  isAdminLoggedIn,
  isAdminGuest,
};