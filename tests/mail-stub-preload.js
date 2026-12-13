/* TEST ONLY: preload with `node -r ./tests/mail-stub-preload.js app.js`.
   Replaces the real SMTP sender with an append to TEST_MAIL_LOG
   (/tmp/mails.log by default) in the format the e2e suites parse:
   one JSON line per mail: {"to": "...", "html": "...<h1>123456</h1>..."}.
   Must be loaded before the app so services/otpService destructures the stub. */
const fs = require("fs");
const path = require("path");

const mailer = require(path.join(__dirname, "..", "config", "mailer"));

mailer.sendOtpEmail = async (email, otp) => {
  const log = process.env.TEST_MAIL_LOG || "/tmp/mails.log";
  const html = `<div style="font-family: Arial, sans-serif; padding: 20px;"><h2>Aura Perfumes</h2><p>Your verification code is:</p><h1 style="letter-spacing: 5px;">${otp}</h1><p>This OTP is valid for 5 minutes.</p></div>`;
  fs.appendFileSync(log, JSON.stringify({ to: email, html }) + "\n");
  return { messageId: "mail-stub" };
};
