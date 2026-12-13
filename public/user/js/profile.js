/* Profile pages: edit profile, change password, change email (+ its OTP page).
   All forms are validated in the browser (same rules as the server) and submitted with fetch,
   so success and error messages appear as toasts. The server still validates everything. */
(function () {
  "use strict";

  var notify = function (m, t) { if (window.pwNotify) window.pwNotify(m, t); };

  /* ---------- helpers ---------- */
  function errorBox(input) {
    var holder = input.closest(".profile-form-field, .change-password-field, .change-email-field, .auth-field-wrapper") || input.parentElement;
    var box = holder.querySelector(".field-error-text");
    if (!box) {
      box = document.createElement("div");
      box.className = "field-error-text";
      box.setAttribute("role", "alert");
      holder.appendChild(box);
    }
    return box;
  }
  function setError(input, message) {
    if (!input) return;
    errorBox(input).textContent = message || "";
    input.classList.toggle("pw-invalid", Boolean(message));
  }
  function clearErrors(form) {
    form.querySelectorAll(".field-error-text").forEach(function (b) { b.textContent = ""; });
    form.querySelectorAll(".pw-invalid").forEach(function (i) { i.classList.remove("pw-invalid"); });
  }

  async function send(url, options) {
    try {
      var res = await fetch(url, Object.assign({ headers: { Accept: "application/json" } }, options));
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      return { ok: res.ok && data.success !== false, status: res.status, data: data };
    } catch (e) {
      return { ok: false, status: 0, data: { message: "Network problem. Please check your connection and try again." } };
    }
  }

  function sessionEnded(result) {
    if (result.status === 401) {
      notify(result.data.message || "Your session has ended. Please log in again.", "error");
      setTimeout(function () { window.location.href = "/login"; }, 1500);
      return true;
    }
    return false;
  }

  var today = new Date().toISOString().slice(0, 10);

  /* ====================================================
     EDIT PROFILE
  ==================================================== */
  var editForm = document.getElementById("editProfileForm");
  if (editForm) {
    var nameInput = document.getElementById("fullName");
    var phoneInput = document.getElementById("profilePhone");
    var dobInput = document.getElementById("dateOfBirth");
    var photoInput = document.getElementById("profilePhotoInput");
    var removeFlag = document.getElementById("removeProfilePhotoFlag");
    var preview = document.getElementById("profilePhotoPreview");
    var initial = editForm.querySelector(".pw-avatar-initial");
    var saveButton = editForm.querySelector(".save-profile-btn");
    var saving = false;

    if (dobInput) { dobInput.max = today; dobInput.min = "1900-01-01"; }

    var rules = {
      name: function () {
        var v = nameInput.value.trim();
        if (v.length < 3) return "Name must contain at least 3 characters.";
        if (v.length > 50) return "Name cannot exceed 50 characters.";
      },
      phone: function () {
        var v = phoneInput.value.trim();
        if (v && !/^(?:\+91|0)?[6-9]\d{9}$/.test(v)) return "Enter a valid Indian mobile number.";
      },
      dob: function () {
        var v = dobInput.value;
        if (!v) return;
        if (Number.isNaN(new Date(v).getTime())) return "Enter a valid date of birth.";
        if (v > today) return "Date of birth cannot be in the future.";
        if (v < "1900-01-01") return "Enter a valid date of birth.";
      },
    };
    var inputs = { name: nameInput, phone: phoneInput, dob: dobInput };
    Object.keys(rules).forEach(function (key) {
      if (!inputs[key]) return;
      inputs[key].addEventListener("blur", function () { setError(inputs[key], rules[key]()); });
      inputs[key].addEventListener("input", function () { if (inputs[key].classList.contains("pw-invalid")) setError(inputs[key], rules[key]()); });
    });

    // photo: choose / preview / remove
    function showPhoto(src) {
      if (src) { preview.src = src; preview.hidden = false; if (initial) initial.hidden = true; }
      else { preview.removeAttribute("src"); preview.hidden = true; if (initial) initial.hidden = false; }
    }
    document.getElementById("uploadProfilePhoto").addEventListener("click", function () { photoInput.click(); });
    photoInput.addEventListener("change", function () {
      var file = photoInput.files[0];
      if (!file) return;
      if (["image/jpeg", "image/png", "image/webp"].indexOf(file.type) === -1) {
        notify("Only JPG, PNG or WEBP images can be used as a profile photo.", "error");
        photoInput.value = ""; return;
      }
      if (file.size > 2 * 1024 * 1024) {
        notify("Your photo is " + (file.size / 1024 / 1024).toFixed(1) + " MB. Profile photos must be 2 MB or smaller.", "error");
        photoInput.value = ""; return;
      }
      removeFlag.value = "false";
      showPhoto(URL.createObjectURL(file));
    });
    document.getElementById("removeProfilePhoto").addEventListener("click", function () {
      photoInput.value = ""; removeFlag.value = "true"; showPhoto("");
    });

    editForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (saving) return;
      clearErrors(editForm);

      var bad = null;
      Object.keys(rules).forEach(function (key) {
        var m = rules[key]();
        if (m) { setError(inputs[key], m); if (!bad) bad = inputs[key]; }
      });
      if (bad) { bad.focus(); notify("Please fix the highlighted fields.", "error"); return; }

      saving = true; saveButton.disabled = true;
      var label = saveButton.textContent; saveButton.textContent = "SAVING...";

      var result = await send(editForm.getAttribute("action"), { method: "POST", body: new FormData(editForm) });

      saving = false; saveButton.disabled = false; saveButton.textContent = label;

      if (sessionEnded(result)) return;

      if (result.ok) {
        notify(result.data.message || "Profile updated successfully.", "success");
        removeFlag.value = "false";
        photoInput.value = "";
        if (result.data.profileImage) showPhoto(result.data.profileImage); else showPhoto("");
        return;
      }

      var fe = result.data.fieldErrors || {};
      if (fe.name) setError(nameInput, fe.name);
      if (fe.phone) setError(phoneInput, fe.phone);
      if (fe.dateOfBirth) setError(dobInput, fe.dateOfBirth);
      notify(result.data.message || "We could not save your profile. Please try again.", "error");
    });
  }

  /* ====================================================
     CHANGE PASSWORD
  ==================================================== */
  var pwForm = document.getElementById("changePasswordForm");
  if (pwForm && document.getElementById("currentPassword") && !document.getElementById("ceOtpForm")) {
    var cur = document.getElementById("currentPassword");
    var nw = document.getElementById("newPassword");
    var cf = document.getElementById("confirmNewPassword");
    var strengthText = document.getElementById("passwordStrengthText");
    var strengthBar = document.getElementById("passwordStrengthBar");
    var req = {
      length: document.getElementById("reqLength"), upper: document.getElementById("reqUpper"),
      lower: document.getElementById("reqLower"), number: document.getElementById("reqNumber"),
      special: document.getElementById("reqSpecial"),
    };
    var submitting = false;

    document.querySelectorAll("[data-password-toggle]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = document.getElementById(b.dataset.passwordToggle);
        if (i) i.type = i.type === "password" ? "text" : "password";
      });
    });

    function strength() {
      var p = nw.value;
      req.length.checked = p.length >= 8; req.upper.checked = /[A-Z]/.test(p); req.lower.checked = /[a-z]/.test(p);
      req.number.checked = /[0-9]/.test(p); req.special.checked = /[^A-Za-z0-9]/.test(p);
      var score = Object.keys(req).filter(function (k) { return req[k].checked; }).length;
      strengthText.textContent = ["NONE", "WEAK", "FAIR", "GOOD", "STRONG"][Math.min(score, 4)] || "STRONG";
      strengthBar.style.width = score * 20 + "%";
      strengthBar.style.background = ["#e9e9e9", "#e05252", "#ed9d35", "#d5b52d", "#15964c", "#15964c"][score];
    }
    nw.addEventListener("input", strength);
    pwForm.addEventListener("reset", function () { setTimeout(strength, 0); clearErrors(pwForm); });
    strength();

    pwForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (submitting) return;
      clearErrors(pwForm);

      var problems = [];
      if (!cur.value) problems.push([cur, "Please enter your current password."]);
      if (Object.keys(req).some(function (k) { return !req[k].checked; })) problems.push([nw, "Password must have 8+ characters, an uppercase and lowercase letter, a number and a special character."]);
      else if (nw.value === cur.value) problems.push([nw, "New password must be different from your current password."]);
      if (nw.value !== cf.value) problems.push([cf, "New passwords do not match."]);

      if (problems.length) {
        problems.forEach(function (p) { setError(p[0], p[1]); });
        problems[0][0].focus();
        notify(problems[0][1], "error");
        return;
      }

      submitting = true;
      var button = pwForm.querySelector(".update-password-btn");
      button.disabled = true;
      var result = await send(pwForm.getAttribute("action") || "/change-password", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: cur.value, newPassword: nw.value, confirmNewPassword: cf.value }),
      });
      submitting = false; button.disabled = false;

      if (sessionEnded(result)) return;

      if (result.ok) {
        notify(result.data.message || "Password updated successfully.", "success");
        pwForm.reset();
        return;
      }

      var fe = result.data.fieldErrors || {};
      if (fe.currentPassword) setError(cur, fe.currentPassword);
      if (fe.newPassword) setError(nw, fe.newPassword);
      if (fe.confirmNewPassword) setError(cf, fe.confirmNewPassword);
      notify(result.data.message || "We could not update your password. Please try again.", "error");
    });
  }

  /* ====================================================
     CHANGE EMAIL  →  OTP page
  ==================================================== */
  var emailForm = document.getElementById("changeEmailForm");
  if (emailForm) {
    var ecur = document.getElementById("emailCurrentPassword");
    var enew = document.getElementById("newEmail");
    var econf = document.getElementById("confirmNewEmail");
    var current = (document.getElementById("currentAccountEmail") || {}).textContent;
    current = (current || "").trim().toLowerCase();
    var re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    var sending = false;

    var checks = { fmt: document.getElementById("validEmailFormat"), diff: document.getElementById("differentEmail"), match: document.getElementById("matchingEmails") };
    function refresh() {
      var a = enew.value.trim().toLowerCase(), b = econf.value.trim().toLowerCase();
      if (checks.fmt) checks.fmt.checked = re.test(a);
      if (checks.diff) checks.diff.checked = a !== "" && a !== current;
      if (checks.match) checks.match.checked = a !== "" && a === b;
    }
    enew.addEventListener("input", refresh); econf.addEventListener("input", refresh);
    emailForm.addEventListener("reset", function () { setTimeout(refresh, 0); clearErrors(emailForm); });

    document.querySelectorAll("[data-email-toggle]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = document.getElementById(b.dataset.emailToggle);
        if (i) i.type = i.type === "password" ? "text" : "password";
      });
    });

    emailForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (sending) return;
      clearErrors(emailForm); refresh();

      var a = enew.value.trim().toLowerCase(), b = econf.value.trim().toLowerCase();
      var problem = null;
      if (!ecur.value) problem = [ecur, "Please enter your current password."];
      else if (!re.test(a)) problem = [enew, "Please enter a valid email address."];
      else if (a === current) problem = [enew, "Your new email must be different from your current email."];
      else if (a !== b) problem = [econf, "The email addresses do not match."];

      if (problem) { setError(problem[0], problem[1]); problem[0].focus(); notify(problem[1], "error"); return; }

      sending = true;
      var button = emailForm.querySelector("button[type=submit]");
      if (button) { button.disabled = true; }

      var result = await send("/change-email", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: ecur.value, newEmail: a, confirmEmail: b }),
      });

      if (sessionEnded(result)) return;

      if (result.ok && result.data.redirect) {
        notify("We sent a 6-digit code to " + a + ".", "success");
        setTimeout(function () { window.location.href = result.data.redirect; }, 700);
        return;
      }

      sending = false;
      if (button) button.disabled = false;
      var fe = result.data.fieldErrors || {};
      if (fe.currentPassword) setError(ecur, fe.currentPassword);
      if (fe.newEmail) setError(enew, fe.newEmail);
      notify(result.data.message || result.data.error || "We could not send the verification code. Please try again.", "error");
    });

    refresh();
  }

  /* ====================================================
     CHANGE EMAIL – OTP PAGE
  ==================================================== */
  var otpForm = document.getElementById("ceOtpForm");
  if (otpForm) {
    var digits = Array.prototype.slice.call(otpForm.querySelectorAll("[data-otp-digit]"));
    var hidden = otpForm.querySelector('input[name="otp"]');
    var resend = document.getElementById("ceResendBtn");
    var timer = document.getElementById("ceOtpTimer");
    var cooldown = document.getElementById("ceResendCooldown");
    var verifying = false;
    var expiryLeft = Number(otpForm.dataset.expiry) || 0;
    var coolLeft = Number(otpForm.dataset.cooldown) || 0;

    function sync() { hidden.value = digits.map(function (d) { return d.value; }).join(""); }
    digits.forEach(function (input, i) {
      input.addEventListener("input", function () {
        input.value = input.value.replace(/\D/g, "").slice(0, 1);
        sync();
        if (input.value && digits[i + 1]) digits[i + 1].focus();
      });
      input.addEventListener("keydown", function (e) {
        if (e.key === "Backspace" && !input.value && digits[i - 1]) digits[i - 1].focus();
      });
      input.addEventListener("paste", function (e) {
        var text = (e.clipboardData || window.clipboardData).getData("text").replace(/\D/g, "").slice(0, 6);
        if (!text) return;
        e.preventDefault();
        digits.forEach(function (d, k) { d.value = text[k] || ""; });
        sync();
        (digits[Math.min(text.length, 5)] || digits[5]).focus();
      });
    });
    digits[0].focus();

    function fmt(sec) { return String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0"); }
    function tick() {
      if (timer) timer.textContent = expiryLeft > 0 ? fmt(expiryLeft) : "Expired";
      if (cooldown) cooldown.textContent = coolLeft > 0 ? " (" + coolLeft + "s)" : "";
      if (resend) resend.disabled = coolLeft > 0;
      if (expiryLeft > 0) expiryLeft -= 1;
      if (coolLeft > 0) coolLeft -= 1;
    }
    tick(); setInterval(tick, 1000);

    otpForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (verifying) return;
      sync();
      if (!/^\d{6}$/.test(hidden.value)) { notify("Please enter the complete 6-digit code.", "error"); return; }

      verifying = true;
      var button = otpForm.querySelector("button[type=submit]");
      button.disabled = true;
      var result = await send("/change-email-otp", {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ otp: hidden.value }),
      });

      if (sessionEnded(result)) return;

      if (result.ok) {
        notify(result.data.message || "Email address updated successfully.", "success");
        setTimeout(function () { window.location.href = result.data.redirect || "/dashboard"; }, 900);
        return;
      }

      verifying = false; button.disabled = false;
      notify(result.data.message || "Invalid OTP. Please try again.", "error");
      if (result.data.redirect) { setTimeout(function () { window.location.href = result.data.redirect; }, 1500); return; }
      digits.forEach(function (d) { d.value = ""; }); sync(); digits[0].focus();
    });

    if (resend) resend.addEventListener("click", async function () {
      if (coolLeft > 0) return;
      resend.disabled = true;
      var result = await send("/resend-change-email-otp", { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: "{}" });
      if (sessionEnded(result)) return;
      if (result.ok) {
        notify(result.data.message || "A new verification code has been sent.", "success");
        expiryLeft = 300; coolLeft = Number(result.data.remainingCooldown) || 60;
        digits.forEach(function (d) { d.value = ""; }); sync(); digits[0].focus();
      } else {
        notify(result.data.message || "We could not send a new code.", "error");
        coolLeft = Number(result.data.remainingCooldown) || 0;
        if (coolLeft === 0) resend.disabled = false;
      }
    });
  }
})();