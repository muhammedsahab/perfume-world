const multer = require("multer");
const mongoose = require("mongoose");

const wantsJson = (req) =>
  req.xhr ||
  req.headers.accept?.includes("application/json") ||
  req.headers["content-type"]?.includes("application/json") ||
  Boolean(req.headers["x-csrf-token"]);

const inAdmin = (req) => req.originalUrl === "/admin" || req.originalUrl.startsWith("/admin/");

/** Renders the friendly error page (never shows technical details). */
const sendErrorPage = (req, res, status, view, extra = {}) =>
  res.status(status).render(`errors/${view}`, {
    homeUrl: inAdmin(req) ? "/admin/dashboard" : "/",
    homeLabel: inAdmin(req) ? "BACK TO DASHBOARD" : "BACK TO HOME",
    ...extra,
  });

// 404 – used for unknown URLs
const notFoundMiddleware = (req, res) => {
  if (wantsJson(req)) {
    return res.status(404).json({ success: false, message: "We could not find what you were looking for." });
  }

  return sendErrorPage(req, res, 404, "404");
};

const errorMiddleware = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  // Full details go to the server log only – never to the customer.
  console.error("Application Error:", err);

  let statusCode = err.statusCode || err.status || 500;
  let message = "Something went wrong. Please try again.";

  if (err instanceof multer.MulterError) {
    statusCode = 400;

    switch (err.code) {
      case "LIMIT_FILE_SIZE":
        message = `Each image must be ${err.field === "profilePhoto" ? 2 : 5} MB or smaller.`;
        break;
      case "LIMIT_FILE_COUNT":
      case "LIMIT_UNEXPECTED_FILE":
        message = "You uploaded more images than are allowed, or used an unexpected upload field.";
        break;
      default:
        message = "File upload failed. Please try again.";
    }
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = "That request wasn't valid. Please try again.";
  } else if (err.code === 11000) {
    statusCode = 409;
    message = "This information already exists.";
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = "Some of the information you entered isn't valid. Please check it and try again.";
  } else if (err.type === "entity.parse.failed") {
    statusCode = 400;
    message = "That request could not be read. Please try again.";
  } else if (err.expose === true || (statusCode >= 400 && statusCode < 500 && err.userMessage)) {
    // Only errors that explicitly carry a customer-safe message are shown.
    message = err.userMessage || err.message;
  } else if (err.statusCode && err.statusCode < 500 && err.message && err.isUserFacing) {
    message = err.message;
  }

  if (statusCode < 400 || statusCode > 599) statusCode = 500;

  if (wantsJson(req)) {
    return res.status(statusCode).json({ success: false, message });
  }

  if (statusCode === 404) return sendErrorPage(req, res, 404, "404");
  if (statusCode === 403) return sendErrorPage(req, res, 403, "403", { message });

  if (statusCode >= 500) return sendErrorPage(req, res, statusCode, "500");

  // other 4xx (e.g. failed upload): friendly page with the safe message
  return sendErrorPage(req, res, statusCode, "error", {
    code: statusCode,
    eyebrow: "REQUEST PROBLEM",
    heading: "We couldn't process that",
    message,
  });
};

module.exports = errorMiddleware;
module.exports.notFoundMiddleware = notFoundMiddleware;