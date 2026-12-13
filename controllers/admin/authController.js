const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const path = require("path");

const User = require("../../models/userModel");
const otpService = require("../../services/otpService");

// ==========================================
// HELPERS
// ==========================================

const renderAdmin = (res, page, data = {}) => {
  return res.render(
    path.join(__dirname, "../../views/admin", `${page}.ejs`),
    data
  );
};

const isAjax = (req) => {
  return (
    req.xhr ||
    req.headers.accept?.includes("application/json")
  );
};

const isValidEmail = (email) => {
  if (!email || typeof email !== "string") return false;

  return /^[^\s@]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z]{2,})+$/.test(
    email.trim()
  );
};

const isStrongPassword = (password) => {
  if (!password || password.length < 8) return false;

  return (
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
};

const databaseAvailable = () => {
  return mongoose.connection.readyState === 1;
};

const sendError = (res, status, message) => {
  return res.status(status).json({
    success: false,
    error: message,
  });
};

// ==========================================
// ADMIN LOGIN
// ==========================================

// GET: Admin Login Page
exports.getAdminLoginPage = (req, res) => {
  renderAdmin(res, "login", {
    title: "Admin Login | Perfume World",
    error: req.query.error || null,
  });
};

// POST: Admin Login
exports.postAdminLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
      const message = "Please enter both admin email and password.";

      if (isAjax(req)) {
        return sendError(res, 400, message);
      }

      return renderAdmin(res.status(400), "login", {
        title: "Admin Login | Perfume World",
        error: message,
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    if (!isValidEmail(cleanEmail)) {
      const message = "Please enter a valid admin email address.";

      if (isAjax(req)) {
        return sendError(res, 400, message);
      }

      return renderAdmin(res.status(400), "login", {
        title: "Admin Login | Perfume World",
        error: message,
      });
    }

    if (!databaseAvailable()) {
      return sendError(res, 503, "Database connection is unavailable.");
    }

    const admin = await User.findOne({
      email: cleanEmail,
      role: "admin",
    });

    if (!admin) {
      const message = "Invalid admin credentials.";

      if (isAjax(req)) {
        return sendError(res, 401, message);
      }

      return renderAdmin(res.status(401), "login", {
        title: "Admin Login | Perfume World",
        error: message,
      });
    }

    if (admin.isBlocked) {
      const message = "This admin account is suspended.";

      if (isAjax(req)) {
        return sendError(res, 403, message);
      }

      return renderAdmin(res.status(403), "login", {
        title: "Admin Login | Perfume World",
        error: message,
      });
    }

    const isMatch = await bcrypt.compare(
      password,
      admin.password
    );

    if (!isMatch) {
      const message = "Invalid admin credentials.";

      if (isAjax(req)) {
        return sendError(res, 401, message);
      }

      return renderAdmin(res.status(401), "login", {
        title: "Admin Login | Perfume World",
        error: message,
      });
    }

    // Regenerate session to prevent session fixation
    req.session.regenerate((error) => {
      if (error) {
        console.error("Admin Session Error:", error);

        if (isAjax(req)) {
          return sendError(res, 500, "Unable to create admin session.");
        }

        return renderAdmin(res.status(500), "login", {
          title: "Admin Login | Perfume World",
          error: "Unable to create admin session.",
        });
      }

      req.session.adminId = admin._id.toString();
      req.session.adminName = admin.name;
      req.session.adminEmail = admin.email;
      req.session.adminRole = "admin";

      req.session.save((saveError) => {
        if (saveError) {
          console.error("Admin Session Save Error:", saveError);

          return sendError(
            res,
            500,
            "Unable to save admin session."
          );
        }

        if (isAjax(req)) {
          return res.json({
            success: true,
            redirect: "/admin/dashboard",
          });
        }

        return res.redirect("/admin/dashboard");
      });
    });
  } catch (error) {
    console.error("Admin Login Error:", error);

    if (isAjax(req)) {
      return sendError(res, 500, "Something went wrong. Please try again.");
    }

    return renderAdmin(res.status(500), "login", {
      title: "Admin Login | Perfume World",
      error: "Something went wrong. Please try again.",
    });
  }
};

// ==========================================
// ADMIN LOGOUT
// ==========================================

exports.getAdminLogout = (req, res) => {
  // The admin area has its own session cookie, so logging out simply
  // destroys it. Customer sessions are not affected.
  req.session.destroy((error) => {
    if (error) {
      console.error("Admin Logout Error:", error);
    }

    res.clearCookie("perfume.admin.sid", { path: "/admin" });
    return res.redirect("/admin/login");
  });
};

// ==========================================
// FORGOT PASSWORD
// ==========================================

// GET: Forgot Password Page
exports.getForgotPasswordPage = (req, res) => {
  renderAdmin(res, "forgot-password", {
    title: "Admin Forgot Password | Perfume World",
    error: null,
  });
};

// POST: Forgot Password
exports.postForgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email || !isValidEmail(email)) {
      return sendError(
        res,
        400,
        "Please enter a valid admin email address."
      );
    }

    if (!databaseAvailable()) {
      return sendError(res, 503, "Database connection is unavailable.");
    }

    const cleanEmail = email.trim().toLowerCase();

    const admin = await User.findOne({
      email: cleanEmail,
      role: "admin",
    });

    if (!admin) {
      return sendError(
        res,
        404,
        "No administrative account found with this email."
      );
    }

    const otpResult = await otpService.createAndSendOtp({
      email: cleanEmail,
      purpose: "admin-reset",
      userId: admin._id,
    });

    if (!otpResult.success) {
      return res.status(429).json({
        success: false,
        error: otpResult.message,
        remainingCooldown: otpResult.remainingCooldown || 0,
      });
    }

    req.session.adminResetEmail = cleanEmail;
    req.session.adminResetUserId = admin._id.toString();
    req.session.adminOtpVerified = false;

    req.session.save((error) => {
      if (error) {
        console.error("Admin Reset Session Error:", error);

        return sendError(res, 500, "Unable to start password reset.");
      }

      return res.json({
        success: true,
        redirect: "/admin/verify-otp",
      });
    });
  } catch (error) {
    console.error("Admin Forgot Password Error:", error);

    return sendError(
      res,
      500,
      "Failed to process recovery request. Please try again."
    );
  }
};

// ==========================================
// VERIFY ADMIN OTP
// ==========================================

// GET: Admin Verify OTP Page
exports.getVerifyOtpPage = async (req, res) => {
  try {
    const email = req.session.adminResetEmail || req.query.email || "";

    if (!email) {
      return res.redirect("/admin/forgot-password");
    }

    const [remainingSeconds, remainingCooldown] = await Promise.all([
      otpService.getRemainingOtpSeconds(email, "admin-reset"),
      otpService.getRemainingCooldown(email, "admin-reset"),
    ]);

    return renderAdmin(res, "verify-otp", {
      title: "Admin OTP Verification | Perfume World",
      email,
      remainingSeconds,
      remainingCooldown,
      error: null,
    });
  } catch (error) {
    console.error("Get Admin Verify OTP Error:", error);

    return res.status(500).send(
      "Unable to load OTP verification page."
    );
  }
};

// POST: Admin Verify OTP
exports.postVerifyOtp = async (req, res) => {
  try {
    const email = req.session.adminResetEmail;
    let { otp } = req.body;

    if (Array.isArray(otp)) {
      otp = otp.join("");
    }

    if (!email) {
      return sendError(
        res,
        400,
        "Session expired. Please restart the password reset process."
      );
    }

    const verifyResult = await otpService.verifyOtp({
      email,
      otp,
      purpose: "admin-reset",
      userId: req.session.adminResetUserId || null,
    });

    if (!verifyResult.success) {
      return sendError(
        res,
        400,
        verifyResult.message || "OTP verification failed."
      );
    }

    req.session.adminOtpVerified = true;

    req.session.save((error) => {
      if (error) {
        console.error("OTP Session Save Error:", error);

        return sendError(res, 500, "Unable to save verification session.");
      }

      return res.json({
        success: true,
        redirect: "/admin/reset-password",
      });
    });
  } catch (error) {
    console.error("Admin Verify OTP Error:", error);

    return sendError(
      res,
      500,
      "Error verifying OTP. Please try again."
    );
  }
};

// ==========================================
// RESEND ADMIN OTP
// ==========================================

exports.postResendOtp = async (req, res) => {
  try {
    const email = req.session.adminResetEmail;
    const userId = req.session.adminResetUserId;

    if (!email || !userId) {
      return sendError(
        res,
        400,
        "Admin email session expired. Restart password recovery."
      );
    }

    if (!databaseAvailable()) {
      return sendError(res, 503, "Database connection is unavailable.");
    }

    const admin = await User.findOne({
      _id: userId,
      email,
      role: "admin",
    });

    if (!admin || admin.isBlocked) {
      return sendError(res, 404, "Admin account not found.");
    }

    const otpResult = await otpService.createAndSendOtp({
      email,
      purpose: "admin-reset",
      userId: admin._id,
    });

    if (!otpResult.success) {
      return res.status(429).json({
        success: false,
        error: otpResult.message,
        remainingCooldown: otpResult.remainingCooldown || 0,
      });
    }

    return res.json({
      success: true,
      message: "A new verification code has been sent to your email.",
      remainingSeconds: otpResult.remainingSeconds,
      remainingCooldown: otpResult.remainingCooldown,
    });
  } catch (error) {
    console.error("Admin Resend OTP Error:", error);

    return sendError(res, 500, "Failed to resend OTP.");
  }
};

// ==========================================
// RESET PASSWORD
// ==========================================

// GET: Reset Password Page
exports.getResetPasswordPage = (req, res) => {
  if (
    !req.session.adminResetEmail ||
    !req.session.adminOtpVerified
  ) {
    return res.redirect("/admin/forgot-password");
  }

  return renderAdmin(res, "reset-password", {
    title: "Admin Reset Password | Perfume World",
    error: null,
  });
};

// POST: Reset Password
exports.postResetPassword = async (req, res) => {
  try {
    const email = req.session.adminResetEmail;
    const userId = req.session.adminResetUserId;

    if (!email || !userId || !req.session.adminOtpVerified) {
      return sendError(
        res,
        403,
        "Unauthorized reset attempt. Please verify OTP first."
      );
    }

    const { newPassword, confirmPassword } = req.body;

    if (!newPassword || !confirmPassword) {
      return sendError(res, 400, "All password fields are required.");
    }

    if (newPassword !== confirmPassword) {
      return sendError(res, 400, "Passwords do not match.");
    }

    if (!isStrongPassword(newPassword)) {
      return sendError(
        res,
        400,
        "Password must be at least 8 characters and include uppercase, lowercase, number, and special character."
      );
    }

    if (!databaseAvailable()) {
      return sendError(res, 503, "Database connection is unavailable.");
    }

    const admin = await User.findOne({
      _id: userId,
      email,
      role: "admin",
    });

    if (!admin || admin.isBlocked) {
      return sendError(res, 404, "Admin account not found.");
    }

    admin.password = await bcrypt.hash(newPassword, 12);
    await admin.save();

    req.session.adminResetEmail = null;
    req.session.adminResetUserId = null;
    req.session.adminOtpVerified = false;

    req.session.save((error) => {
      if (error) {
        console.error("Reset Session Save Error:", error);
      }

      return res.json({
        success: true,
        redirect: "/admin/login?success=Password+reset+successful",
      });
    });
  } catch (error) {
    console.error("Admin Reset Password Error:", error);

    return sendError(
      res,
      500,
      "Failed to update admin password."
    );
  }
};