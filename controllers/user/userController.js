const path = require("path");
const fs = require("fs");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");

const { User, Otp, Address, Order, Wishlist } = require("../../models");
const otpService = require("../../services/otpService");
const { normalizeOtpInput } = require("../../validators/user/otpValidator");

const {
  profileSchema,
  changePasswordSchema,
  changeEmailSchema,
} = require("../../validators/user/profileValidator");

// ------------------------------------------
// HELPERS
// ------------------------------------------

const isAjax = (req) =>
  req.xhr ||
  req.headers.accept?.includes("application/json") ||
  Boolean(req.headers["x-csrf-token"]);

const saveSession = (req) =>
  new Promise((resolve, reject) => {
    req.session.save((error) => {
      if (error) reject(error);
      else resolve();
    });
  });

const deleteProfileImage = async (imageUrl) => {
  if (!imageUrl || !imageUrl.startsWith("/uploads/")) return;

  const uploadDirectory = path.resolve(__dirname, "../../public/uploads");

  const imagePath = path.resolve(
    uploadDirectory,
    path.basename(imageUrl)
  );

  if (!imagePath.startsWith(uploadDirectory + path.sep)) return;

  try {
    await fs.promises.unlink(imagePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.error("Profile Image Deletion Error:", error.message);
    }
  }
};

const getUser = async (req) => {
  if (!mongoose.Types.ObjectId.isValid(req.session.userId)) {
    return null;
  }

  return User.findById(req.session.userId);
};

const getValidationErrors = (result) => {
  const errors = {};

  for (const issue of result.error.issues) {
    const field = issue.path[0];

    if (field && !errors[field]) {
      errors[field] = issue.message;
    }
  }

  return errors;
};

// ------------------------------------------
// DASHBOARD
// ------------------------------------------

const getDashboard = async (req, res, next) => {
  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return res.redirect("/login");
    }

    const [defaultAddress, addressCount, orderCount, wishlist] = await Promise.all([
      Address.findOne({ userId: user._id }).sort({ isDefault: -1, createdAt: -1 }).lean(),
      Address.countDocuments({ userId: user._id }),
      Order.countDocuments({ user: user._id }),
      Wishlist.findOne({ user: user._id }).select("items").lean(),
    ]);

    return res.render("user/dashboard", {
      title: "My Dashboard | Perfume World",
      activePage: "dashboard",
      user,
      defaultAddress,
      addressCount,
      orderCount,
      wishlistCount: wishlist?.items?.length || 0,
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// EDIT PROFILE
// ------------------------------------------

const getEditProfile = async (req, res, next) => {
  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return res.redirect("/login");
    }

    return res.render("user/edit-profile", {
      title: "Edit Profile | Perfume World",
      activePage: "account",
      user,
      error: null,
      fieldErrors: {},
    });
  } catch (error) {
    next(error);
  }
};

const postEditProfile = async (req, res, next) => {
  const ajax = isAjax(req);
  const newUploadedImage = req.file ? `/uploads/${req.file.filename}` : null;

  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      if (req.file) await deleteProfileImage(newUploadedImage);

      return ajax
        ? res.status(401).json({ success: false, message: "Your session has ended. Please log in again." })
        : res.redirect("/login");
    }

    const validation = profileSchema.safeParse({
      ...req.body,
      gender: req.body.gender || "",
    });

    if (!validation.success) {
      if (req.file) await deleteProfileImage(newUploadedImage);

      const fieldErrors = getValidationErrors(validation);
      const message = Object.values(fieldErrors)[0];

      if (ajax) {
        return res.status(400).json({ success: false, message, fieldErrors });
      }

      return res.status(400).render("user/edit-profile", {
        title: "Edit Profile | Perfume World",
        activePage: "account",
        user: { ...user.toObject(), ...req.body },
        error: message,
        fieldErrors,
      });
    }

    const data = validation.data;
    const oldImage = user.profileImage;

    user.name = data.name;
    user.phone = data.phone || "";
    user.dateOfBirth = data.dateOfBirth || null;
    user.gender = data.gender || "";

    if (newUploadedImage) {
      user.profileImage = newUploadedImage;
    } else if (req.body.removeProfilePhoto === "true") {
      user.profileImage = "";
    }

    await user.save();

    req.session.userName = user.name;
    await saveSession(req);

    if (oldImage && oldImage !== user.profileImage) {
      await deleteProfileImage(oldImage);
    }

    if (ajax) {
      return res.json({
        success: true,
        message: "Profile updated successfully.",
        profileImage: user.profileImage || "",
        name: user.name,
      });
    }

    req.flash("success", "Profile updated successfully.");
    return res.redirect("/profile-updated");
  } catch (error) {
    if (newUploadedImage) await deleteProfileImage(newUploadedImage);
    next(error);
  }
};

// ------------------------------------------
// PROFILE UPDATED PAGE
// ------------------------------------------

const getProfileUpdatedPage = async (req, res, next) => {
  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return res.redirect("/login");
    }

    return res.render("user/profile-updated", {
      title: "Profile Updated | Perfume World",
      user,
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// CHANGE PASSWORD
// ------------------------------------------

const getChangePasswordPage = async (req, res, next) => {
  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return res.redirect("/login");
    }

    return res.render("user/change-password", {
      title: "Change Password | Perfume World",
      activePage: "account",
      user,
      error: null,
      success: null,
    });
  } catch (error) {
    next(error);
  }
};

const postChangePassword = async (req, res, next) => {
  const ajax = isAjax(req);

  const fail = (status, user, message, fieldErrors = {}) =>
    ajax
      ? res.status(status).json({ success: false, message, fieldErrors })
      : res.status(status).render("user/change-password", {
          title: "Change Password | Perfume World",
          activePage: "account",
          user,
          error: message,
          success: null,
        });

  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return ajax
        ? res.status(401).json({ success: false, message: "Your session has ended. Please log in again." })
        : res.redirect("/login");
    }

    const validation = changePasswordSchema.safeParse(req.body);

    if (!validation.success) {
      const fieldErrors = getValidationErrors(validation);
      return fail(400, user, Object.values(fieldErrors)[0], fieldErrors);
    }

    const { currentPassword, newPassword } = validation.data;

    // Accounts created with Google have no password to compare against
    if (!user.password || !(await bcrypt.compare(currentPassword, user.password))) {
      return fail(400, user, "Your current password is incorrect.", {
        currentPassword: "Your current password is incorrect.",
      });
    }

    user.password = await bcrypt.hash(newPassword, 12);
    await user.save();

    if (ajax) {
      return res.json({ success: true, message: "Password updated successfully." });
    }

    return res.render("user/change-password", {
      title: "Change Password | Perfume World",
      activePage: "account",
      user,
      error: null,
      success: "Password updated successfully.",
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// CHANGE EMAIL
// ------------------------------------------

const getChangeEmailPage = async (req, res, next) => {
  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return res.redirect("/login");
    }

    return res.render("user/change-email", {
      title: "Change Email | Perfume World",
      activePage: "account",
      user,
      error: null,
      newEmailValue: "",
    });
  } catch (error) {
    next(error);
  }
};

const postChangeEmail = async (req, res, next) => {
  const ajax = isAjax(req);

  try {
    const user = await getUser(req);

    if (!user || user.isBlocked) {
      if (ajax) {
        return res.status(401).json({
          success: false,
          error: "Session expired. Please log in.",
        });
      }

      return res.redirect("/login");
    }

    const validation = changeEmailSchema.safeParse(req.body);

    if (!validation.success) {
      const message = Object.values(
        getValidationErrors(validation)
      )[0];

      if (ajax) {
        return res.status(400).json({
          success: false,
          message,
          error: message,
        });
      }

      return res.status(400).render("user/change-email", {
        title: "Change Email | Perfume World",
        activePage: "account",
        user,
        error: message,
        newEmailValue: req.body.newEmail || "",
      });
    }

    const normalizedEmail = validation.data.newEmail;

    // Changing the sign-in email requires the current password (accounts that
    // signed up with Google have no password, so they skip this check).
    if (user.password) {
      const passwordOk =
        validation.data.currentPassword &&
        (await bcrypt.compare(validation.data.currentPassword, user.password));

      if (!passwordOk) {
        const message = "Your current password is incorrect.";

        if (ajax) {
          return res.status(400).json({
            success: false,
            message,
            fieldErrors: { currentPassword: message },
          });
        }

        return res.status(400).render("user/change-email", {
          title: "Change Email | Perfume World",
          activePage: "account",
          user,
          error: message,
          newEmailValue: normalizedEmail,
        });
      }
    }

    if (normalizedEmail === user.email.toLowerCase()) {
      const message = "This is already your current email address.";

      if (ajax) {
        return res.status(400).json({
          success: false,
          message,
          error: message,
        });
      }

      return res.status(400).render("user/change-email", {
        title: "Change Email | Perfume World",
        activePage: "account",
        user,
        error: message,
        newEmailValue: normalizedEmail,
      });
    }

    const existingUser = await User.findOne({
      email: normalizedEmail,
      _id: { $ne: user._id },
    });

    if (existingUser) {
      const message =
        "This email address is already registered with another account.";

      if (ajax) {
        return res.status(409).json({
          success: false,
          message,
          error: message,
        });
      }

      return res.status(409).render("user/change-email", {
        title: "Change Email | Perfume World",
        activePage: "account",
        user,
        error: message,
        newEmailValue: normalizedEmail,
      });
    }

    const otpResult = await otpService.createAndSendOtp({
      email: normalizedEmail,
      purpose: "email-change",
      userId: user._id,
    });

    if (!otpResult.success && req.session.pendingEmailChange === normalizedEmail) {
      // A code for this address was just sent: continue to the OTP page
      return ajax
        ? res.json({ success: true, redirect: "/change-email-otp" })
        : res.redirect("/change-email-otp");
    }

    if (!otpResult.success) {
      const message =
        otpResult.message || "Unable to send verification code.";

      if (ajax) {
        return res.status(429).json({
          success: false,
          message,
          error: message,
          remainingCooldown: otpResult.remainingCooldown,
        });
      }

      return res.status(429).render("user/change-email", {
        title: "Change Email | Perfume World",
        activePage: "account",
        user,
        error: message,
        newEmailValue: normalizedEmail,
      });
    }

    req.session.pendingEmailChange = normalizedEmail;
    await saveSession(req);

    if (ajax) {
      return res.json({
        success: true,
        redirect: "/change-email-otp",
      });
    }

    return res.redirect("/change-email-otp");
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// CHANGE EMAIL OTP PAGE
// ------------------------------------------

const getChangeEmailOtpPage = async (req, res, next) => {
  try {
    const email = req.session.pendingEmailChange;

    if (!email) {
      return res.redirect("/change-email");
    }

    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return res.redirect("/login");
    }

    const otpRecord = await Otp.findOne({
      email,
      userId: user._id,
      purpose: "email-change",
      isUsed: false,
    }).sort({ createdAt: -1 });

    const remainingSeconds = otpRecord
      ? Math.max(
          0,
          Math.ceil(
            (new Date(otpRecord.expiresAt).getTime() - Date.now()) /
              1000
          )
        )
      : 0;

    const remainingCooldown =
      await otpService.getRemainingCooldown(email, "email-change");

    return res.render("user/change-email-otp", {
      title: "Verify New Email | Perfume World",
      activePage: "account",
      user,
      email,
      remainingSeconds,
      remainingCooldown,
      error: null,
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// VERIFY CHANGE EMAIL OTP
// ------------------------------------------

const postVerifyChangeEmailOtp = async (req, res, next) => {
  const ajax = isAjax(req);

  // Shows the OTP page again with a friendly message
  const renderOtp = async (status, user, email, message) => {
    if (ajax) {
      return res.status(status).json({
        success: false,
        message,
        remainingCooldown: await otpService.getRemainingCooldown(email, "email-change"),
      });
    }

    return res.status(status).render("user/change-email-otp", {
      title: "Verify New Email | Perfume World",
      activePage: "account",
      user,
      email,
      remainingSeconds: 0,
      remainingCooldown: await otpService.getRemainingCooldown(email, "email-change"),
      error: message,
    });
  };

  try {
    const pendingEmail = req.session.pendingEmailChange;

    if (!pendingEmail) {
      if (ajax) {
        return res.status(400).json({
          success: false,
          message: "Your email change session has expired. Please start again.",
          redirect: "/change-email",
        });
      }

      req.flash("warning", "Your email change session has expired. Please start again.");
      return res.redirect("/change-email");
    }

    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return ajax
        ? res.status(401).json({ success: false, message: "Your session has ended. Please log in again." })
        : res.redirect("/login");
    }

    // The six boxes may arrive as one string or as an array of digits
    let otp = normalizeOtpInput(req.body.otp);
    otp = typeof otp === "string" ? otp.replace(/\s+/g, "") : "";

    if (!/^\d{6}$/.test(otp)) {
      return renderOtp(400, user, pendingEmail, "Please enter the 6-digit code we emailed you.");
    }

    const verifyResult = await otpService.verifyOtp({
      email: pendingEmail,
      otp,
      purpose: "email-change",
      userId: user._id,
    });

    if (!verifyResult.success) {
      return renderOtp(400, user, pendingEmail, verifyResult.message);
    }

    const conflict = await User.findOne({ email: pendingEmail, _id: { $ne: user._id } });

    if (conflict) {
      delete req.session.pendingEmailChange;
      await saveSession(req);

      if (ajax) {
        return res.status(409).json({
          success: false,
          message: "This email is already registered. Please choose another.",
          redirect: "/change-email",
        });
      }

      req.flash("error", "This email is already registered. Please choose another.");
      return res.redirect("/change-email");
    }

    user.email = pendingEmail;
    await user.save();

    await otpService.invalidateOtps(pendingEmail, "email-change");

    req.session.userEmail = pendingEmail;
    delete req.session.pendingEmailChange;
    req.flash("success", "Email address updated successfully.");

    await saveSession(req);

    return ajax
      ? res.json({ success: true, message: "Email address updated successfully.", redirect: "/dashboard" })
      : res.redirect("/dashboard");
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// RESEND CHANGE EMAIL OTP
// ------------------------------------------

const postResendChangeEmailOtp = async (req, res, next) => {
  const ajax = isAjax(req);

  try {
    const email = req.session.pendingEmailChange;

    if (!email) {
      if (ajax) {
        return res.status(400).json({
          success: false,
          message: "Your email change session has expired. Please start again.",
          redirect: "/change-email",
        });
      }

      return res.redirect("/change-email");
    }

    const user = await getUser(req);

    if (!user || user.isBlocked) {
      return ajax
        ? res.status(401).json({ success: false, message: "Your session has ended. Please log in again." })
        : res.redirect("/login");
    }

    const otpResult = await otpService.createAndSendOtp({
      email,
      purpose: "email-change",
      userId: user._id,
    });

    if (!otpResult.success) {
      if (ajax) {
        return res.status(429).json({
          success: false,
          message: otpResult.message,
          remainingCooldown: otpResult.remainingCooldown,
        });
      }

      req.flash("warning", otpResult.message);
      return res.redirect("/change-email-otp");
    }

    if (ajax) {
      return res.json({
        success: true,
        message: "A new verification code has been sent.",
        remainingCooldown: otpResult.remainingCooldown,
      });
    }

    return res.redirect("/change-email-otp");
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// EMAIL UPDATED PAGE
// ------------------------------------------

const getEmailUpdatedPage = async (req, res) => {
  // The confirmation is shown as a notice on the dashboard
  return res.redirect("/dashboard");
};

// ------------------------------------------
// DELETE PROFILE PAGE
// ------------------------------------------

const getDeleteProfilePage = (req, res) => {
  return res.render("user/delete-profile", {
    title: "Delete Profile | Perfume World",
  });
};

// ------------------------------------------
// PUBLIC STOREFRONT PAGES
// ------------------------------------------

const getHomePage = (req, res) => {
  return res.render("user/home", {
    title: "Home | Perfume World",
    activePage: "home",
  });
};

const getCollectionsPage = (req, res) => {
  return res.render("user/collection", {
    title: "Collections | Perfume World",
    activePage: "collections",
  });
};

const getDealsPage = (req, res) => {
  return res.render("user/deals", {
    title: "Deals | Perfume World",
    activePage: "deals",
  });
};

const getAboutPage = (req, res) => {
  return res.render("user/about", {
    title: "About Us | Perfume World",
    activePage: "about",
  });
};

// ------------------------------------------
// EXPORTS
// ------------------------------------------

module.exports = {
  getDashboard,
  getEditProfile,
  postEditProfile,
  getProfileUpdatedPage,
  getChangePasswordPage,
  postChangePassword,
  getChangeEmailPage,
  postChangeEmail,
  getChangeEmailOtpPage,
  postVerifyChangeEmailOtp,
  postResendChangeEmailOtp,
  getEmailUpdatedPage,
  getDeleteProfilePage,
  getHomePage,
  getCollectionsPage,
  getDealsPage,
  getAboutPage,
};