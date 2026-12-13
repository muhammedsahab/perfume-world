const { z } = require("zod");

/**
 * The OTP screens show six separate boxes. Browsers submit them as
 * otp=1&otp=2&... which Express parses into an array. The client script now
 * joins the boxes into one hidden "otp" field, and this preprocessor also
 * accepts an array of single digits (older cached pages, no-JS browsers) by
 * joining it into one string. Anything else (objects, numbers, wrong length)
 * is still rejected by the checks below.
 */
const normalizeOtpInput = (value) => {
  if (Array.isArray(value)) {
    if (value.length === 0 || !value.every((item) => typeof item === "string")) return value;
    return value.join("");
  }

  return value;
};

const emailField = z
  .string({ error: "Please enter a valid email address." })
  .trim()
  .toLowerCase()
  .email("Please enter a valid email address.");

const otpSchema = z.object({
  email: emailField,

  otp: z.preprocess(
    (value) => (typeof normalizeOtpInput(value) === "string" ? normalizeOtpInput(value).replace(/\s+/g, "") : normalizeOtpInput(value)),
    z
      .string({ error: "Please enter the 6-digit code we emailed you." })
      .regex(/^\d{6}$/, "Please enter the 6-digit code we emailed you.")
  ),
});

const resendOtpSchema = z.object({
  email: emailField,
});

module.exports = {
  otpSchema,
  resendOtpSchema,
  normalizeOtpInput,
};