const bcrypt = require("bcryptjs");
const { randomInt } = require("crypto");
const mongoose = require("mongoose");

const Otp = require("../models/otpModel");
const { sendOtpEmail } = require("../config/mailer");

const OTP_EXPIRY_MINUTES = 5;
const OTP_COOLDOWN_SECONDS = 60;
const MAX_OTP_ATTEMPTS = 5;
const OTP_LENGTH = 6;

const ALLOWED_PURPOSES = [
  "registration",
  "login",
  "password-reset",
  "email-change",
  "admin-reset",
];

const generateOtp = () => {
  return randomInt(100000, 1000000).toString();
};

const hashOtp = async (otp) => {
  return bcrypt.hash(otp, 12);
};

const compareOtp = async (otp, hashedOtp) => {
  return bcrypt.compare(otp, hashedOtp);
};

const calculateRemainingSeconds = (expiryDate) => {
  const remaining = Math.ceil(
    (new Date(expiryDate).getTime() - Date.now()) / 1000
  );

  return Math.max(0, remaining);
};

// Get remaining OTP expiry time from database
const getRemainingOtpSeconds = async (email, purpose, userId = null) => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("Database connection is unavailable");
  }

  const query = {
    email: email.trim().toLowerCase(),
    purpose,
    isUsed: false,
    expiresAt: { $gt: new Date() },
  };

  if (userId) {
    query.userId = userId;
  }

  const latestOtp = await Otp.findOne(query)
    .sort({ createdAt: -1 })
    .select("expiresAt");

  if (!latestOtp) return 0;

  return calculateRemainingSeconds(latestOtp.expiresAt);
};

// Get resend cooldown from database
const getRemainingCooldown = async (email, purpose) => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("Database connection is unavailable");
  }

  const normalizedEmail = email.trim().toLowerCase();

  const query = {
    email: normalizedEmail,
    isUsed: false,
    resendAvailableAt: { $gt: new Date() },
  };

  if (purpose) {
    query.purpose = purpose;
  }

  const latestOtp = await Otp.findOne(query)
    .sort({ createdAt: -1 })
    .select("resendAvailableAt");

  if (!latestOtp) return 0;

  return calculateRemainingSeconds(latestOtp.resendAvailableAt);
};

const createAndSendOtp = async ({
  email,
  purpose = "registration",
  userId = null,
}) => {
  if (!email || typeof email !== "string") {
    throw new Error("Valid email address is required");
  }

  if (!ALLOWED_PURPOSES.includes(purpose)) {
    throw new Error("Invalid OTP purpose");
  }

  if (mongoose.connection.readyState !== 1) {
    throw new Error("Database connection is unavailable");
  }

  const normalizedEmail = email.trim().toLowerCase();

  const remainingCooldown = await getRemainingCooldown(
    normalizedEmail,
    purpose
  );

  if (remainingCooldown > 0) {
    return {
      success: false,
      message: `Please wait ${remainingCooldown} seconds before requesting another OTP.`,
      remainingCooldown,
    };
  }

  const otp = generateOtp();
  const otpHash = await hashOtp(otp);
  const now = new Date();

  const otpDocument = await Otp.create({
    userId,
    email: normalizedEmail,
    otpHash,
    purpose,
    expiresAt: new Date(
      now.getTime() + OTP_EXPIRY_MINUTES * 60 * 1000
    ),
    resendAvailableAt: new Date(
      now.getTime() + OTP_COOLDOWN_SECONDS * 1000
    ),
    attempts: 0,
    maxAttempts: MAX_OTP_ATTEMPTS,
    isUsed: false,
  });

  try {
    await sendOtpEmail(normalizedEmail, otp);
  } catch (emailError) {
    await Otp.deleteOne({ _id: otpDocument._id });
    throw new Error("Unable to send OTP email. Please try again.");
  }

  await Otp.updateMany(
    {
      email: normalizedEmail,
      purpose,
      _id: { $ne: otpDocument._id },
      isUsed: false,
    },
    { $set: { isUsed: true } }
  );

  return {
    success: true,
    message: "OTP sent successfully",
    expiresAt: otpDocument.expiresAt,
    resendAvailableAt: otpDocument.resendAvailableAt,
    remainingSeconds: OTP_EXPIRY_MINUTES * 60,
    remainingCooldown: OTP_COOLDOWN_SECONDS,
  };
};

const verifyOtp = async ({
  email,
  otp,
  purpose = "registration",
  userId = null,
}) => {
  if (!email || typeof email !== "string") {
    return { success: false, code: "INVALID_INPUT", message: "Please enter a valid email address." };
  }

  if (typeof otp !== "string" || !/^\d{6}$/.test(otp)) {
    return { success: false, code: "INVALID_INPUT", message: "Please enter the 6-digit code we emailed you." };
  }

  if (!ALLOWED_PURPOSES.includes(purpose)) {
    return { success: false, code: "INVALID_INPUT", message: "Something went wrong. Please try again." };
  }

  if (mongoose.connection.readyState !== 1) {
    throw new Error("Database connection is unavailable");
  }

  const base = {
    email: email.trim().toLowerCase(),
    purpose,
    isUsed: false,
  };

  if (userId) {
    base.userId = userId;
  }

  const now = new Date();

  // Only the newest, unused, unexpired OTP can ever be accepted.
  const activeOtp = await Otp.findOne({ ...base, expiresAt: { $gt: now } })
    .sort({ createdAt: -1 })
    .select("_id");

  if (!activeOtp) {
    const expiredOtp = await Otp.findOne({ ...base, expiresAt: { $lte: now } })
      .sort({ createdAt: -1 })
      .select("_id");

    return expiredOtp
      ? { success: false, code: "EXPIRED", message: "Your OTP has expired. Request a new OTP." }
      : { success: false, code: "NOT_FOUND", message: "We could not find an active OTP. Request a new OTP." };
  }

  // Count this attempt atomically *before* comparing, so parallel guesses
  // cannot exceed the attempt limit.
  const claimed = await Otp.findOneAndUpdate(
    {
      _id: activeOtp._id,
      isUsed: false,
      $expr: { $lt: ["$attempts", "$maxAttempts"] },
    },
    { $inc: { attempts: 1 } },
    { returnDocument: "after" }
  );

  if (!claimed) {
    await Otp.updateOne({ _id: activeOtp._id }, { $set: { isUsed: true } });

    return {
      success: false,
      code: "LOCKED",
      message: "Too many incorrect attempts. Request a new OTP.",
    };
  }

  const isValid = await compareOtp(otp, claimed.otpHash);

  if (!isValid) {
    const attemptsRemaining = Math.max(0, claimed.maxAttempts - claimed.attempts);

    if (attemptsRemaining === 0) {
      await Otp.updateOne({ _id: claimed._id }, { $set: { isUsed: true } });

      return {
        success: false,
        code: "LOCKED",
        message: "Too many incorrect attempts. Request a new OTP.",
        attemptsRemaining: 0,
      };
    }

    return {
      success: false,
      code: "INVALID",
      message: `Invalid OTP. Please try again. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} remaining.`,
      attemptsRemaining,
    };
  }

  // Mark as used exactly once (guards against two parallel correct submissions).
  const consumed = await Otp.findOneAndUpdate(
    { _id: claimed._id, isUsed: false },
    { $set: { isUsed: true } }
  );

  if (!consumed) {
    return { success: false, code: "INVALID", message: "Invalid OTP. Please try again." };
  }

  return {
    success: true,
    message: "OTP verified successfully",
  };
};

// Invalidates every unused OTP for an email + purpose (e.g. after a password reset).
const invalidateOtps = async (email, purpose) => {
  if (!email || typeof email !== "string") return;

  await Otp.updateMany(
    { email: email.trim().toLowerCase(), purpose, isUsed: false },
    { $set: { isUsed: true } }
  );
};

module.exports = {
  generateOtp,
  hashOtp,
  compareOtp,
  calculateRemainingSeconds,
  getRemainingOtpSeconds,
  getRemainingCooldown,
  createAndSendOtp,
  verifyOtp,
  invalidateOtps,
  OTP_EXPIRY_MINUTES,
  OTP_COOLDOWN_SECONDS,
  MAX_OTP_ATTEMPTS,
};