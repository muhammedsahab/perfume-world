const bcrypt = require("bcryptjs");
const { User } = require("../../models");
const otpService = require("../../services/otpService");
const cartService = require("../../services/cartService");
const { safeLocalPath } = require("../../utils/returnTo");

const {
  signupSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} = require("../../validators/user/authValidator");

const {
  otpSchema,
  resendOtpSchema,
} = require("../../validators/user/otpValidator");

// ------------------------------------------
// HELPERS
// ------------------------------------------

const getValidationError = (schema, data) => {
  const result = schema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data };
  }

  return {
    success: false,
    message: result.error.issues[0].message,
  };
};

const regenerateSession = (req) => {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      resolve();
    });
  });
};

const saveSession = (req) => {
  return new Promise((resolve, reject) => {
    req.session.save((error) => {
      if (error) return reject(error);
      resolve();
    });
  });
};

// ------------------------------------------
// LOGIN
// ------------------------------------------

// Only these codes can be shown on the login page (?error=code), so nobody
// can put arbitrary text on it through the URL.
const LOGIN_ERROR_MESSAGES = {
  blocked: "Your account has been blocked. Please contact support.",
  admin: "Administrator accounts cannot sign in here. Please use the admin login page.",
  google: "We could not sign you in with Google. Please try again.",
};

const getLoginPage = (req, res) => {
  const code = typeof req.query.error === "string" ? req.query.error : "";

  res.render("user/login", {
    title: "Login | Perfume World",
    error: LOGIN_ERROR_MESSAGES[code] || null,
  });
};

const postLogin = async (req, res) => {
  try {
    const validation = getValidationError(loginSchema, req.body);

    if (!validation.success) {
      return res.status(400).render("user/login", {
        title: "Login | Perfume World",
        error: validation.message,
      });
    }

    const { email, password } = validation.data;

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(401).render("user/login", {
        title: "Login | Perfume World",
        error: "Invalid email or password.",
      });
    }

    if (!user.isVerified) {
      return res.status(403).render("user/login", {
        title: "Login | Perfume World",
        error: "Please verify your email before logging in.",
      });
    }

    if (user.isBlocked) {
      return res.status(403).render("user/login", {
        title: "Login | Perfume World",
        error: "Your account has been blocked. Please contact support.",
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).render("user/login", {
        title: "Login | Perfume World",
        error: "Invalid email or password.",
      });
    }

    // Admin accounts live in the same collection but must use the admin login.
    // (Checked after the password so this does not reveal which emails are admins.)
    if (user.role !== "customer") {
      return res.status(403).render("user/login", {
        title: "Login | Perfume World",
        error: LOGIN_ERROR_MESSAGES.admin,
      });
    }

    // Keep the guest cart / return target through the session regeneration
    const guestCart = Array.isArray(req.session.cart) ? req.session.cart : [];
    const returnTo = safeLocalPath(req.session.returnTo);

    await regenerateSession(req);

    req.session.userId = user._id.toString();
    req.session.userName = user.name;

    await saveSession(req);

    try {
      const merged = await cartService.mergeGuestCart(user._id, guestCart);
      if (merged.skipped > 0) {
        req.session.flash = {
          type: "error",
          message: `${merged.skipped} item(s) from your guest cart were unavailable and were not added.`,
        };
      }
    } catch (mergeError) {
      console.error("Guest cart merge failed:", mergeError);
    }

    return res.redirect(returnTo || "/");
  } catch (error) {
    console.error("Login Error:", error);

    return res.status(500).render("user/login", {
      title: "Login | Perfume World",
      error: "Something went wrong. Please try again.",
    });
  }
};

// ------------------------------------------
// GOOGLE AUTH CALLBACK
// ------------------------------------------

const googleAuthCallback = async (req, res) => {
  try {
    if (!req.user) {
      return res.redirect("/login");
    }

    if (req.user.isBlocked) {
      return res.redirect("/login?error=blocked");
    }

    if (req.user.role !== "customer") {
      return res.redirect("/login?error=admin");
    }

    const guestCart = Array.isArray(req.session.cart) ? req.session.cart : [];

    await regenerateSession(req);

    req.session.userId = req.user._id.toString();
    req.session.userName = req.user.name;

    await saveSession(req);

    try {
      await cartService.mergeGuestCart(req.user._id, guestCart);
    } catch (mergeError) {
      console.error("Guest cart merge failed:", mergeError);
    }

    return res.redirect("/");
  } catch (error) {
    console.error("Google Login Session Error:", error);
    return res.redirect("/login?error=google");
  }
};

// ------------------------------------------
// SIGNUP
// ------------------------------------------

const getSignupPage = (req, res) => {
  res.render("user/signup", {
    title: "Signup | Perfume World",
    error: null,
    formData: {},
  });
};

const postSignup = async (req, res) => {
  const formData = {
    name: req.body.name || "",
    username: req.body.username || "",
    email: req.body.email || "",
  };

  try {
    const validation = getValidationError(signupSchema, req.body);

    if (!validation.success) {
      return res.status(400).render("user/signup", {
        title: "Signup | Perfume World",
        error: validation.message,
        formData,
      });
    }

    const { name, username, email, password } = validation.data;

    const existingUser = await User.findOne({ email });

    // An account that never completed OTP verification may sign up again:
    // refresh its details and send a new OTP instead of blocking the email.
    if (existingUser && !existingUser.isVerified && !existingUser.googleId) {
      existingUser.name = name;
      existingUser.username = username;
      existingUser.password = await bcrypt.hash(password, 12);
      await existingUser.save();

      try {
        await otpService.createAndSendOtp({
          email: existingUser.email,
          userId: existingUser._id,
          purpose: "registration",
        });
      } catch (emailError) {
        console.error("Signup OTP Error:", emailError);
        return res.status(500).render("user/signup", {
          title: "Signup | Perfume World",
          error: "We could not send the OTP email. Please try again in a moment.",
          formData,
        });
      }

      return res.redirect(`/verify-otp?email=${encodeURIComponent(existingUser.email)}`);
    }

    if (existingUser) {
      return res.status(409).render("user/signup", {
        title: "Signup | Perfume World",
        error:
          "This email is already registered. Please sign in or use another email.",
        formData,
      });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const newUser = await User.create({
      name,
      username,
      email,
      password: hashedPassword,
    });

    try {
      await otpService.createAndSendOtp({
        email: newUser.email,
        userId: newUser._id,
        purpose: "registration",
      });
    } catch (emailError) {
      console.error("Signup OTP Error:", emailError);

      return res.status(500).render("user/signup", {
        title: "Signup | Perfume World",
        error:
          "Your account was created, but OTP email could not be sent. Please try again from the verification page.",
        formData,
      });
    }

    return res.redirect(
      `/verify-otp?email=${encodeURIComponent(newUser.email)}`
    );
  } catch (error) {
    console.error("Signup Error:", error);

    return res.status(500).render("user/signup", {
      title: "Signup | Perfume World",
      error: "Signup failed. Please try again.",
      formData,
    });
  }
};

// ------------------------------------------
// REGISTRATION OTP
// ------------------------------------------

const getVerifyOtpPage = async (req, res) => {
  try {
    const email = String(typeof req.query.email === "string" ? req.query.email : "").trim().toLowerCase();

    const remainingCooldown = email
      ? await otpService.getRemainingCooldown(email, "registration")
      : 0;

    return res.render("user/verify-otp", {
      title: "Verify Email | Perfume World",
      email,
      remainingCooldown,
      error: null,
    });
  } catch (error) {
    console.error("Get Verify OTP Error:", error);

    return res.status(503).render("user/verify-otp", {
      title: "Verify Email | Perfume World",
      email: req.query.email || "",
      remainingCooldown: 0,
      error: "Unable to load verification details. Please try again.",
    });
  }
};

const postVerifyOtp = async (req, res) => {
  const email = String(typeof req.body.email === "string" ? req.body.email : "").trim().toLowerCase();

  try {
    const validation = getValidationError(otpSchema, req.body);

    const remainingCooldown = await otpService.getRemainingCooldown(
      email,
      "registration"
    );

    if (!validation.success) {
      return res.status(400).render("user/verify-otp", {
        title: "Verify Email | Perfume World",
        email,
        remainingCooldown,
        error: validation.message,
      });
    }

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).render("user/verify-otp", {
        title: "Verify Email | Perfume World",
        email,
        remainingCooldown,
        error: "Account not found. Please sign up again.",
      });
    }

    if (user.isVerified) {
      return res.redirect("/login");
    }

    const result = await otpService.verifyOtp({
      email,
      otp: validation.data.otp,
      purpose: "registration",
      userId: user._id,
    });

    if (!result.success) {
      return res.status(400).render("user/verify-otp", {
        title: "Verify Email | Perfume World",
        email,
        remainingCooldown,
        error: result.message,
      });
    }

    user.isVerified = true;
    await user.save();

    req.flash("success", "Email verified successfully. You can now sign in.");

    return res.redirect("/login");
  } catch (error) {
    console.error("OTP Verification Error:", error);

    return res.status(500).render("user/verify-otp", {
      title: "Verify Email | Perfume World",
      email,
      remainingCooldown: 0,
      error: "Something went wrong. Please try again.",
    });
  }
};

// ------------------------------------------
// RESEND REGISTRATION OTP
// ------------------------------------------

const postResendOtp = async (req, res) => {
  try {
    const validation = getValidationError(resendOtpSchema, req.body);

    if (!validation.success) {
      return res.status(400).json({
        success: false,
        message: validation.message,
      });
    }

    const { email } = validation.data;

    const user = await User.findOne({ email });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User account not found.",
      });
    }

    if (user.isVerified) {
      return res.status(400).json({
        success: false,
        message: "Email is already verified. Please sign in.",
      });
    }

    const result = await otpService.createAndSendOtp({
      email: user.email,
      userId: user._id,
      purpose: "registration",
    });

    if (!result.success) {
      return res.status(429).json(result);
    }

    return res.status(200).json({
      success: true,
      message: result.message,
      remainingCooldown: result.remainingCooldown,
    });
  } catch (error) {
    console.error("Resend OTP Error:", error);

    return res.status(500).json({
      success: false,
      message: "We could not send a new OTP. Please try again.",
    });
  }
};

// ------------------------------------------
// FORGOT PASSWORD
// ------------------------------------------

const getForgotPasswordPage = (req, res) => {
  res.render("user/forgot-password", {
    title: "Forgot Password | Perfume World",
  });
};

const postForgotPassword = async (req, res) => {
  try {
    const validation = getValidationError(
      forgotPasswordSchema,
      req.body
    );

    if (!validation.success) {
      return res.status(400).render("user/forgot-password", {
        title: "Forgot Password | Perfume World",
        error: validation.message,
        email: typeof req.body.email === "string" ? req.body.email.trim().slice(0, 254) : "",
      });
    }

    const { email } = validation.data;

    const user = await User.findOne({ email });

    // Avoid revealing whether an email is registered.
    if (user && user.isVerified && !user.isBlocked) {
      try {
        await otpService.createAndSendOtp({
          email: user.email,
          userId: user._id,
          purpose: "password-reset",
        });
      } catch (otpError) {
        console.error("Password Reset OTP Error:", otpError);
      }
    }

    return res.redirect(
      `/reset-otp?email=${encodeURIComponent(email)}`
    );
  } catch (error) {
    console.error("Forgot Password Error:", error);

    return res.status(500).render("user/forgot-password", {
      title: "Forgot Password | Perfume World",
      error: "Unable to process your request. Please try again.",
    });
  }
};

// ------------------------------------------
// RESET OTP PAGE
// ------------------------------------------

const getResetOtpPage = async (req, res) => {
  try {
    const email = String(typeof req.query.email === "string" ? req.query.email : "").trim().toLowerCase();

    const remainingCooldown = email
      ? await otpService.getRemainingCooldown(email, "password-reset")
      : 0;

    return res.render("user/reset-otp", {
      title: "Reset OTP | Perfume World",
      email,
      remainingCooldown,
      error: null,
    });
  } catch (error) {
    console.error("Get Reset OTP Error:", error);

    return res.status(503).render("user/reset-otp", {
      title: "Reset OTP | Perfume World",
      email: req.query.email || "",
      remainingCooldown: 0,
      error: "Unable to load OTP details. Please try again.",
    });
  }
};

// ------------------------------------------
// VERIFY RESET OTP
// ------------------------------------------

const RESET_OTP_PAGE = "user/reset-otp";
const RESET_SESSION_MINUTES = 10;

const renderResetOtp = async (res, status, email, error) => {
  let remainingCooldown = 0;

  try {
    remainingCooldown = email
      ? await otpService.getRemainingCooldown(email, "password-reset")
      : 0;
  } catch (cooldownError) {
    console.error("Reset OTP cooldown lookup failed:", cooldownError);
  }

  return res.status(status).render(RESET_OTP_PAGE, {
    title: "Reset OTP | Perfume World",
    email,
    remainingCooldown,
    error,
  });
};

const postResetOtp = async (req, res) => {
  const email = String(typeof req.body.email === "string" ? req.body.email : "")
    .trim()
    .toLowerCase();

  try {
    const validation = getValidationError(otpSchema, req.body);

    if (!validation.success) {
      return renderResetOtp(res, 400, email, validation.message);
    }

    const { otp } = validation.data;
    const user = await User.findOne({ email: validation.data.email });

    // Same message for unknown / unverified / blocked accounts so the form
    // does not reveal which emails are registered.
    if (!user || !user.isVerified || user.isBlocked) {
      return renderResetOtp(res, 400, email, "Invalid OTP. Please try again.");
    }

    const result = await otpService.verifyOtp({
      email: validation.data.email,
      otp,
      purpose: "password-reset",
      userId: user._id,
    });

    if (!result.success) {
      return renderResetOtp(res, 400, email, result.message);
    }

    await regenerateSession(req);

    req.session.resetUserId = user._id.toString();
    req.session.resetVerifiedAt = Date.now();

    await saveSession(req);

    return res.redirect("/reset-password");
  } catch (error) {
    console.error("Reset OTP Error:", error);
    return renderResetOtp(res, 500, email, "Something went wrong. Please try again.");
  }
};

// ------------------------------------------
// RESEND RESET OTP (JSON)
// ------------------------------------------

const postResendResetOtp = async (req, res) => {
  try {
    const validation = getValidationError(resendOtpSchema, req.body);

    if (!validation.success) {
      return res.status(400).json({ success: false, message: validation.message });
    }

    const { email } = validation.data;
    const user = await User.findOne({ email });

    // Do not reveal whether the account exists.
    if (!user || !user.isVerified || user.isBlocked) {
      return res.status(200).json({
        success: true,
        message: "If this email is registered, a new OTP has been sent.",
        remainingCooldown: otpService.OTP_COOLDOWN_SECONDS,
      });
    }

    const result = await otpService.createAndSendOtp({
      email: user.email,
      userId: user._id,
      purpose: "password-reset",
    });

    if (!result.success) {
      return res.status(429).json(result);
    }

    return res.status(200).json({
      success: true,
      message: "A new OTP has been sent to your email.",
      remainingCooldown: result.remainingCooldown,
    });
  } catch (error) {
    console.error("Resend Reset OTP Error:", error);

    return res.status(500).json({
      success: false,
      message: "We could not send a new OTP. Please try again.",
    });
  }
};

// ------------------------------------------
// RESET PASSWORD
// ------------------------------------------

const hasValidResetSession = (req) =>
  Boolean(req.session.resetUserId) &&
  Number.isFinite(req.session.resetVerifiedAt) &&
  Date.now() - req.session.resetVerifiedAt <= RESET_SESSION_MINUTES * 60 * 1000;

const clearResetSession = (req) => {
  delete req.session.resetUserId;
  delete req.session.resetVerifiedAt;
};

const getResetPasswordPage = (req, res) => {
  if (!hasValidResetSession(req)) {
    clearResetSession(req);
    req.flash("warning", "Please verify your OTP first to reset your password.");
    return res.redirect("/forgot-password");
  }

  return res.render("user/reset-password", {
    title: "Reset Password | Perfume World",
    error: null,
  });
};

const postResetPassword = async (req, res) => {
  try {
    if (!hasValidResetSession(req)) {
      clearResetSession(req);
      req.flash("warning", "Your password reset session has expired. Please start again.");
      return res.redirect("/forgot-password");
    }

    // Existing EJS form uses "password".
    // Zod schema uses "newPassword".
    const validation = getValidationError(resetPasswordSchema, {
      newPassword: req.body.password,
      confirmPassword: req.body.confirmPassword,
    });

    if (!validation.success) {
      return res.status(400).render("user/reset-password", {
        title: "Reset Password | Perfume World",
        error: validation.message,
      });
    }

    const user = await User.findById(req.session.resetUserId);

    if (!user || user.isBlocked) {
      clearResetSession(req);
      req.flash("error", "We could not reset this password. Please start again.");
      return res.redirect("/forgot-password");
    }

    user.password = await bcrypt.hash(
      validation.data.newPassword,
      12
    );

    await user.save();

    // Any reset codes still outstanding must not work any more.
    await otpService.invalidateOtps(user.email, "password-reset");

    clearResetSession(req);
    req.flash("success", "Password updated successfully. Please sign in with your new password.");

    await saveSession(req);

    return res.redirect("/login");
  } catch (error) {
    console.error("Reset Password Error:", error);

    return res.status(500).render("user/reset-password", {
      title: "Reset Password | Perfume World",
      error: "We could not update your password. Please try again.",
    });
  }
};

// ------------------------------------------
// LOGOUT
// ------------------------------------------

const logout = (req, res) => {
  // Customers have their own session cookie, so destroying it never affects
  // an administrator signed in elsewhere in the same browser.
  req.session.destroy((error) => {
    if (error) {
      console.error("Logout Error:", error);
    }

    res.clearCookie("perfume.sid", {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });

    return res.redirect("/login");
  });
};

// ------------------------------------------
// EXPORTS
// ------------------------------------------

module.exports = {
  getLoginPage,
  postLogin,
  googleAuthCallback,
  getSignupPage,
  postSignup,
  getVerifyOtpPage,
  postVerifyOtp,
  postResendOtp,
  getForgotPasswordPage,
  postForgotPassword,
  getResetOtpPage,
  postResetOtp,
  postResendResetOtp,
  getResetPasswordPage,
  postResetPassword,
  logout,
};