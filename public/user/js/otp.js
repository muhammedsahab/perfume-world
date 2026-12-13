/**
 * OTP pages (signup verification + password reset).
 *
 *  - Combines the six digit boxes into the single hidden "otp" field, so the
 *    server receives one 6-digit string (not otp=1&otp=2&...).
 *  - Shows friendly inline messages instead of browser alerts.
 *  - Prevents double submits.
 *  - Password-reset "Resend OTP" button + countdown (the signup page keeps its
 *    own resend logic in main.js).
 */
(function () {
  "use strict";

  var form = document.getElementById("verifyOtpForm") || document.getElementById("resetOtpForm");
  if (!form) return;

  var isReset = form.id === "resetOtpForm";
  var digits = Array.prototype.slice.call(form.querySelectorAll("[data-otp-digit]"));
  var hidden = form.querySelector('input[type="hidden"][name="otp"]');
  var feedback = document.getElementById("otpFeedback");
  var submitButton = form.querySelector('button[type="submit"]');
  var submitted = false;

  if (!digits.length || !hidden) return;

  function say(message, type) {
    if (!feedback) return;
    feedback.textContent = message || "";
    feedback.hidden = !message;
    feedback.classList.remove("is-success", "is-info");
    if (type === "success") feedback.classList.add("is-success");
    if (type === "info") feedback.classList.add("is-info");
    if (feedback.style) feedback.style.color = ""; // let the CSS class decide
  }

  function code() {
    return digits.map(function (input) { return input.value; }).join("");
  }

  function sync() {
    hidden.value = code();
    digits.forEach(function (input) { input.classList.remove("otp-invalid"); });
  }

  digits.forEach(function (input) {
    input.addEventListener("input", sync);
    input.addEventListener("paste", function () { setTimeout(sync, 0); });
    input.addEventListener("keyup", sync);
  });

  // Capture phase + stopImmediatePropagation: runs before the older handlers
  // in main.js, which would otherwise show a browser alert.
  form.addEventListener("submit", function (event) {
    sync();

    if (submitted) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (!/^\d{6}$/.test(hidden.value)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      say("Please enter the complete 6-digit OTP.");
      digits.forEach(function (input) {
        if (!input.value) input.classList.add("otp-invalid");
      });
      var firstEmpty = digits.filter(function (input) { return !input.value; })[0];
      if (firstEmpty) firstEmpty.focus();
      return;
    }

    submitted = true;
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "Verifying...";
    }
  }, true);

  // A fresh page (e.g. after a wrong code) should start clean.
  sync();
  if (digits[0]) digits[0].focus();

  /* ---------- password-reset resend ---------- */
  if (!isReset) return;

  var resendButton = document.getElementById("resetResendOtp");
  var countdown = document.getElementById("resetOtpCountdown");
  var timerBox = document.getElementById("resetOtpTimerContainer");
  var emailInput = form.querySelector('input[name="email"]');
  var timerId = null;

  function startTimer(seconds) {
    clearInterval(timerId);

    if (!resendButton) return;
    if (seconds <= 0) {
      resendButton.disabled = false;
      if (countdown) countdown.textContent = "0";
      return;
    }

    var end = Date.now() + seconds * 1000;
    resendButton.disabled = true;
    if (countdown) countdown.textContent = String(seconds);

    timerId = setInterval(function () {
      var left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      if (countdown) countdown.textContent = String(left);
      if (left <= 0) {
        clearInterval(timerId);
        resendButton.disabled = false;
      }
    }, 1000);
  }

  if (resendButton) {
    // main.js only starts the initial countdown; resending is handled here.
    resendButton.addEventListener("click", async function () {
      if (resendButton.disabled) return;

      resendButton.disabled = true;
      say("Sending a new OTP...", "info");

      try {
        var response = await fetch("/reset-otp/resend", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ email: emailInput ? emailInput.value : "" }),
        });
        var data = {};
        try { data = await response.json(); } catch (e) { /* not JSON */ }

        if (response.ok && data.success !== false) {
          digits.forEach(function (input) { input.value = ""; });
          sync();
          digits[0].focus();
          say(data.message || "A new OTP has been sent to your email.", "success");
          startTimer(typeof data.remainingCooldown === "number" ? data.remainingCooldown : 60);
        } else {
          say(data.message || "We could not send a new OTP. Please try again.");
          startTimer(typeof data.remainingCooldown === "number" ? data.remainingCooldown : 0);
        }
      } catch (error) {
        say("Network problem. Please check your connection and try again.");
        resendButton.disabled = false;
      }
    });
  }

  // main.js starts the initial countdown from data-cooldown; nothing to do here
  // unless the cooldown element is missing.
  if (!timerBox && resendButton) resendButton.disabled = false;
})();