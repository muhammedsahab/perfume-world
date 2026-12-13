
const mongoose = require("mongoose");

const otpSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },

    otpHash: {
      type: String,
      required: true,
    },

    purpose: {
      type: String,
      enum: [
        "registration",
        "login",
        "password-reset",
        "email-change",
        "admin-reset",
      ],
      default: "registration",
    },

    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },

    resendAvailableAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 60 * 1000),
    },

    attempts: {
      type: Number,
      default: 0,
    },

    maxAttempts: {
      type: Number,
      default: 5,
    },

    isUsed: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Otp", otpSchema);
