const express = require("express");
const passport = require("passport");

const authController = require("../../controllers/user/authController");
const { guestOnly } = require("../../middlewares/guestOnly");
const { noStore } = require("../../middlewares/cache");

const router = express.Router();

// LOGIN
router.get("/login", guestOnly, authController.getLoginPage);
router.post("/login", guestOnly, authController.postLogin);

// GOOGLE AUTHENTICATION
router.get(
  "/auth/google",
  passport.authenticate("google", {
    scope: ["profile", "email"],
  })
);

router.get(
  "/auth/google/callback",
  passport.authenticate("google", {
    failureRedirect: "/login",
    session: false,
  }),
  authController.googleAuthCallback
);

// SIGNUP
router.get("/signup", guestOnly, authController.getSignupPage);
router.post("/signup", guestOnly, authController.postSignup);

// REGISTRATION OTP
router.get("/verify-otp", guestOnly, authController.getVerifyOtpPage);
router.post("/verify-otp", guestOnly, authController.postVerifyOtp);
router.post("/resend-otp", guestOnly, authController.postResendOtp);

// FORGOT PASSWORD
router.get(
  "/forgot-password",
  guestOnly,
  authController.getForgotPasswordPage
);

router.post(
  "/forgot-password",
  guestOnly,
  authController.postForgotPassword
);

// PASSWORD RESET OTP
router.get("/reset-otp", guestOnly, authController.getResetOtpPage);
router.post("/reset-otp", guestOnly, authController.postResetOtp);
router.post("/reset-otp/resend", guestOnly, authController.postResendResetOtp);

// RESET PASSWORD
router.get(
  "/reset-password",
  guestOnly,
  authController.getResetPasswordPage
);

router.post(
  "/reset-password",
  guestOnly,
  authController.postResetPassword
);

// LOGOUT
router.post("/logout", authController.logout);

module.exports = router;