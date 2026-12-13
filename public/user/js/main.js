// Lucide icons: re-render <i data-lucide> elements (also used by store.js
// after dynamic DOM updates). Defined here as a fallback for pages whose
// footer/auth inline script has not run yet.
window.refreshIcons =
  window.refreshIcons ||
  function () {
    try {
      if (window.lucide) window.lucide.createIcons();
    } catch (e) {}
  };

document.addEventListener("DOMContentLoaded", function () {
  window.refreshIcons();
});

// login page---------------------

function togglePassword(inputId, icon) {
  const input = document.getElementById(inputId);
  if (!input || !icon) return;

  input.type = input.type === "password" ? "text" : "password";
  const showing = input.type === "text";

  const keptClasses = (icon.getAttribute("class") || "")
    .split(/\s+/)
    .filter(function (c) {
      return c && !c.startsWith("fa-") && c !== "lucide" && !c.startsWith("lucide-");
    });
  const replacement = document.createElement("i");
  replacement.setAttribute("data-lucide", showing ? "eye-off" : "eye");
  if (keptClasses.length) replacement.setAttribute("class", keptClasses.join(" "));
  replacement.setAttribute("onclick", "togglePassword('" + inputId + "', this)");
  icon.replaceWith(replacement);
  window.refreshIcons();
}

/* =========================
   OTP VERIFICATION UI
========================= */

const verifyOtpForm = document.getElementById("verifyOtpForm");

if (verifyOtpForm) {
  const otpInputs = document.querySelectorAll(".otp-inputs input");
  const resendButton = document.getElementById("resendOtpBtn");
  const timerDisplay = document.getElementById("otpTimer");
  const feedback = document.getElementById("otpFeedback");

  let timerInterval = null;
  const container = document.getElementById("otpResendContainer");
  let serverCooldown = container
    ? parseInt(container.getAttribute("data-cooldown"), 10)
    : 0;
  if (isNaN(serverCooldown) || serverCooldown < 0) {
    serverCooldown = 0;
  }

  // Show saved email if available
  const signupEmail = sessionStorage.getItem("signupEmail");

  if (signupEmail) {
    document.getElementById("otpEmail").textContent = signupEmail;
  }

  // Move to next input
  otpInputs.forEach((input, index) => {
    input.addEventListener("input", () => {
      input.value = input.value.replace(/\D/g, "");

      if (input.value && index < otpInputs.length - 1) {
        otpInputs[index + 1].focus();
      }
    });

    input.addEventListener("keydown", (event) => {
      if (event.key === "Backspace" && !input.value && index > 0) {
        otpInputs[index - 1].focus();
      }
    });

    input.addEventListener("paste", (event) => {
      event.preventDefault();

      const pasted = event.clipboardData
        .getData("text")
        .replace(/\D/g, "")
        .slice(0, 6);

      pasted.split("").forEach((digit, i) => {
        if (otpInputs[i]) {
          otpInputs[i].value = digit;
        }
      });

      otpInputs[Math.min(pasted.length, 5)].focus();
    });
  });

  // Server-synced Countdown: Does not reset on page refresh or multi-tab
  function startOtpTimer(seconds) {
    clearInterval(timerInterval);

    const remaining = typeof seconds === "number" ? seconds : serverCooldown;

    if (remaining <= 0) {
      resendButton.disabled = false;
      resendButton.textContent = "Resend OTP";
      return;
    }

    resendButton.disabled = true;
    resendButton.innerHTML = `Resend OTP (<span id="otpTimer">${remaining}</span>s)`;

    const targetEndTime = Date.now() + remaining * 1000;

    timerInterval = setInterval(() => {
      const currentRemaining = Math.max(
        0,
        Math.ceil((targetEndTime - Date.now()) / 1000),
      );
      const currentTimerDisplay = document.getElementById("otpTimer");

      if (currentRemaining <= 0) {
        clearInterval(timerInterval);
        resendButton.disabled = false;
        resendButton.textContent = "Resend OTP";
      } else {
        if (currentTimerDisplay) {
          currentTimerDisplay.textContent = currentRemaining;
        } else {
          resendButton.innerHTML = `Resend OTP (<span id="otpTimer">${currentRemaining}</span>s)`;
        }
      }
    }, 1000);
  }

  // OTP form validation
  verifyOtpForm.addEventListener("submit", (event) => {
    const otp = Array.from(otpInputs)
      .map((input) => input.value)
      .join("");

    if (otp.length !== 6 || !/^\d{6}$/.test(otp)) {
      event.preventDefault();
      feedback.textContent = "Please enter a valid 6-digit OTP.";
      return;
    }
  });

  // RESEND OTP - BACKEND CONNECTED WITH SERVER-ENFORCED COOLDOWN
  resendButton.addEventListener("click", async () => {
    resendButton.disabled = true;
    feedback.textContent = "Sending new OTP...";
    feedback.style.color = "#555";

    try {
      const emailInput = document.querySelector('input[name="email"]');
      const email = emailInput ? emailInput.value : "";

      const response = await fetch("/resend-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ email }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        // If server says cooldown is active, update timer with server's remaining time
        if (
          typeof data.remainingCooldown === "number" &&
          data.remainingCooldown > 0
        ) {
          startOtpTimer(data.remainingCooldown);
        } else {
          resendButton.disabled = false;
          resendButton.textContent = "Resend OTP";
        }
        throw new Error(data.message || "Failed to resend OTP");
      }

      otpInputs.forEach((input) => (input.value = ""));

      feedback.style.color = "#159447";
      feedback.textContent = data.message || "New OTP sent successfully!";

      if (otpInputs[0]) otpInputs[0].focus();

      const newCooldown =
        typeof data.remainingCooldown === "number"
          ? data.remainingCooldown
          : 60;
      startOtpTimer(newCooldown);
    } catch (error) {
      feedback.style.color = "#dc2626";
      feedback.textContent = error.message;
    }
  });

  // Initialize countdown with server-provided cooldown
  startOtpTimer(serverCooldown);
}

// Reset OTP Verification

const resetOtpForm = document.getElementById("resetOtpForm");

if (resetOtpForm) {
  const otpInputs = document.querySelectorAll(".reset-otp-inputs input");
  const countdownElement = document.getElementById("resetOtpCountdown");
  const resendButton = document.getElementById("resetResendOtp");
  const resetContainer = document.getElementById("resetOtpTimerContainer");
  let serverResetCooldown = resetContainer
    ? parseInt(resetContainer.getAttribute("data-cooldown"), 10)
    : 0;
  if (isNaN(serverResetCooldown) || serverResetCooldown < 0) {
    serverResetCooldown = 0;
  }

  let timer = null;

  function startResetOtpTimer(seconds) {
    clearInterval(timer);

    const timeLeft =
      typeof seconds === "number" ? seconds : serverResetCooldown;
    if (timeLeft <= 0) {
      resendButton.disabled = false;
      return;
    }

    if (countdownElement) countdownElement.textContent = timeLeft;
    resendButton.disabled = true;

    const endTime = Date.now() + timeLeft * 1000;

    timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
      if (countdownElement) countdownElement.textContent = remaining;

      if (remaining <= 0) {
        clearInterval(timer);
        resendButton.disabled = false;
      }
    }, 1000);
  }

  otpInputs.forEach((input, index) => {
    input.addEventListener("input", () => {
      input.value = input.value.replace(/\D/g, "").slice(0, 1);

      if (input.value && index < otpInputs.length - 1) {
        otpInputs[index + 1].focus();
      }
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !input.value && index > 0) {
        otpInputs[index - 1].focus();
      }
    });

    input.addEventListener("paste", (e) => {
      e.preventDefault();

      const pastedValue = e.clipboardData
        .getData("text")
        .replace(/\D/g, "")
        .slice(0, 6);

      pastedValue.split("").forEach((digit, i) => {
        otpInputs[i].value = digit;
      });

      otpInputs[Math.min(pastedValue.length, 5)].focus();
    });
  });

  resetOtpForm.addEventListener("submit", (e) => {
    const otp = Array.from(otpInputs)
      .map((input) => input.value)
      .join("");

    if (otp.length !== 6) {
      e.preventDefault();
      alert("Please enter the complete 6-digit OTP.");
    }
  });

  startResetOtpTimer();
}

// Reset Password Page

const resetPasswordForm = document.getElementById("resetPasswordForm");

if (resetPasswordForm) {
  resetPasswordForm.addEventListener("submit", (e) => {
    const newPassword = document.getElementById("newPassword").value;
    const confirmPassword = document.getElementById("confirmNewPassword").value;

    if (newPassword.length < 8) {
      e.preventDefault();
      alert("Password must contain at least 8 characters.");
      return;
    }

    if (newPassword !== confirmPassword) {
      e.preventDefault();
      alert("Passwords do not match.");
    }
  });
}

// Show / Hide Password

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-toggle-password]");

  if (!button) return;

  const inputId = button.dataset.togglePassword;
  const input = document.getElementById(inputId);

  if (!input) return;

  if (input.type === "password") {
    input.type = "text";
    button.textContent = "Hide";
  } else {
    input.type = "password";
    button.textContent = "Show";
  }
});

const menuToggle = document.getElementById("menuToggle");
const mobileMenu = document.getElementById("mobileMenu");

if (menuToggle && mobileMenu) {
  menuToggle.addEventListener("click", () => {
    mobileMenu.classList.toggle("show");

    const open = mobileMenu.classList.contains("show");
    menuToggle.innerHTML = '<i data-lucide="' + (open ? "x" : "menu") + '" class="ic"></i>';
    menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    menuToggle.setAttribute("aria-expanded", String(open));
    window.refreshIcons();
  });
}

const homeNewsletterForm = document.getElementById("homeNewsletterForm");
const newsletterFeedback = document.getElementById("newsletterFeedback");

if (homeNewsletterForm) {
  homeNewsletterForm.addEventListener("submit", (event) => {
    event.preventDefault();

    newsletterFeedback.textContent = "Thank you for joining Perfume World!";

    homeNewsletterForm.reset();
  });
}

/* SHOP NEWSLETTER */

const shopNewsletterForm = document.getElementById("shopNewsletterForm");
const shopNewsletterFeedback = document.getElementById(
  "shopNewsletterFeedback",
);

if (shopNewsletterForm) {
  shopNewsletterForm.addEventListener("submit", (event) => {
    event.preventDefault();

    shopNewsletterFeedback.textContent =
      "Thank you for subscribing to Perfume World!";

    shopNewsletterForm.reset();
  });
}

/* =========================
   DEAL PAGE FUNCTIONALITY
========================= */

// Coupon copy
document.querySelectorAll(".copy-coupon-btn").forEach((button) => {
  button.addEventListener("click", async () => {
    const code = button.dataset.code;
    const feedback = document.getElementById("couponFeedback");

    try {
      await navigator.clipboard.writeText(code);

      feedback.textContent = `${code} copied successfully!`;

      button.textContent = "COPIED ✓";

      setTimeout(() => {
        button.textContent = "COPY CODE";
      }, 2000);
    } catch (error) {
      feedback.textContent = `Your coupon code is ${code}`;
    }
  });
});

// Countdown timer
function startDealCountdown(elementId, hours) {
  const element = document.getElementById(elementId);

  if (!element) return;

  let remainingSeconds = hours * 60 * 60;

  function updateCountdown() {
    const days = Math.floor(remainingSeconds / 86400);
    const hrs = Math.floor((remainingSeconds % 86400) / 3600);
    const mins = Math.floor((remainingSeconds % 3600) / 60);
    const secs = remainingSeconds % 60;

    if (elementId === "heroDealCountdown") {
      element.innerHTML = `
        <div><strong>${String(days).padStart(2, "0")}</strong><small>DAYS</small></div>
        <b>:</b>
        <div><strong>${String(hrs).padStart(2, "0")}</strong><small>HOURS</small></div>
        <b>:</b>
        <div><strong>${String(mins).padStart(2, "0")}</strong><small>MINS</small></div>
      `;
    } else if (elementId === "flashSaleCountdown") {
      element.innerHTML = `<strong>${String(hrs).padStart(2, "0")} : ${String(mins).padStart(2, "0")} : ${String(secs).padStart(2, "0")}</strong>`;
    } else {
      element.innerHTML = `
        <div><strong>${String(days).padStart(2, "0")}</strong><small>DAYS</small></div>
        <div><strong>${String(hrs).padStart(2, "0")}</strong><small>HOURS</small></div>
        <div><strong>${String(mins).padStart(2, "0")}</strong><small>MINUTES</small></div>
      `;
    }

    if (remainingSeconds > 0) {
      remainingSeconds--;
    }
  }

  updateCountdown();
  setInterval(updateCountdown, 1000);
}

startDealCountdown("heroDealCountdown", 63);
startDealCountdown("flashSaleCountdown", 38);
startDealCountdown("midnightCountdown", 72);

/* =========================
   ABOUT PAGE NEWSLETTER
========================= */

const aboutNewsletterForm = document.getElementById("aboutNewsletterForm");

if (aboutNewsletterForm) {
  aboutNewsletterForm.addEventListener("submit", function (event) {
    event.preventDefault();

    const email = document.getElementById("aboutNewsletterEmail");
    const feedback = document.getElementById("aboutNewsletterFeedback");

    if (email.value.trim() === "") {
      feedback.textContent = "Please enter your email address.";
      return;
    }

    feedback.textContent = "Thank you for joining Perfume World!";

    aboutNewsletterForm.reset();
  });
}

/* =================================
   ADD ADDRESS PAGE FUNCTIONALITY
================================= */

const addAddressForm = document.getElementById("addAddressForm");

if (addAddressForm) {
  /* FORM FIELD HELPERS */

  function getAddressField(id) {
    return document.getElementById(id).value.trim();
  }

  function setPreview(id, value, fallback) {
    document.getElementById(id).textContent = value || fallback;
  }

  /* LIVE ADDRESS PREVIEW */

  function updateAddressPreview() {
    const fullName = getAddressField("addressFullName");
    const phone = getAddressField("addressPhone");
    const house = getAddressField("addressHouse");
    const street = getAddressField("addressStreet");
    const area = getAddressField("addressArea");
    const landmark = getAddressField("addressLandmark");
    const city = getAddressField("addressCity");
    const state = getAddressField("addressState");
    const pincode = getAddressField("addressPincode");

    const selectedType = document.querySelector(
      'input[name="addressType"]:checked',
    );

    const isDefault = document.getElementById("addressIsDefault").checked;

    setPreview("previewFullName", fullName, "Your Full Name");

    setPreview("previewHouse", house, "House / Building");

    setPreview("previewStreet", street, "Street Address");

    setPreview(
      "previewArea",
      [area, landmark].filter(Boolean).join(", "),
      "Area / Locality",
    );

    setPreview(
      "previewCity",
      [city, state].filter(Boolean).join(", ") +
        (pincode ? " - " + pincode : ""),
      "City, State - Pincode",
    );

    setPreview("previewPhone", phone, "Phone Number");

    document.getElementById("previewAddressType").textContent =
      selectedType?.value || "HOME";

    document.getElementById("previewDefaultBadge").hidden = !isDefault;

    document.querySelectorAll(".address-type-option").forEach((option) => {
      option.classList.toggle("active", option.querySelector("input").checked);
    });
  }

  /* LISTEN FOR FORM CHANGES */

  addAddressForm.addEventListener("input", updateAddressPreview);
  addAddressForm.addEventListener("change", updateAddressPreview);

  /* ADDRESS VALIDATION & ERROR HANDLING */

  function clearAddressFieldError(inputEl) {
    const group = inputEl.closest(".address-form-group");
    if (group) {
      group.classList.remove("has-error");
      const errEl = group.querySelector(".field-error-msg");
      if (errEl) errEl.textContent = "";
    }
  }

  function showAddressFieldError(inputEl, message) {
    const group = inputEl.closest(".address-form-group");
    if (group) {
      group.classList.add("has-error");
      const errEl = group.querySelector(".field-error-msg");
      if (errEl) errEl.textContent = message;
    }
  }

  // Clear errors dynamically when user types or selects
  [
    "addressFullName",
    "addressEmail",
    "addressPhone",
    "addressAlternatePhone",
    "addressHouse",
    "addressStreet",
    "addressArea",
    "addressLandmark",
    "addressCity",
    "addressState",
    "addressPincode",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("input", () => clearAddressFieldError(el));
      el.addEventListener("change", () => clearAddressFieldError(el));
    }
  });

  /* SAVE / EDIT ADDRESS WITH CLIENT VALIDATION & DUPLICATE SUBMIT PREVENTION */

  let addressSubmitting = false;

  addAddressForm.addEventListener("submit", (event) => {
    let isValid = true;
    let firstInvalidInput = null;

    const fullNameInput = document.getElementById("addressFullName");
    const emailInput = document.getElementById("addressEmail");
    const phoneInput = document.getElementById("addressPhone");
    const altPhoneInput = document.getElementById("addressAlternatePhone");
    const houseInput = document.getElementById("addressHouse");
    const streetInput = document.getElementById("addressStreet");
    const areaInput = document.getElementById("addressArea");
    const landmarkInput = document.getElementById("addressLandmark");
    const cityInput = document.getElementById("addressCity");
    const stateInput = document.getElementById("addressState");
    const pincodeInput = document.getElementById("addressPincode");

    // Full Name
    const fullNameVal = fullNameInput ? fullNameInput.value.trim() : "";
    if (!fullNameVal) {
      showAddressFieldError(fullNameInput, "Full name is required.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = fullNameInput;
    } else if (fullNameVal.length < 2 || fullNameVal.length > 50) {
      showAddressFieldError(
        fullNameInput,
        "Full name must be between 2 and 50 characters.",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = fullNameInput;
    } else if (!/^[A-Za-z\s.'-]+$/.test(fullNameVal)) {
      showAddressFieldError(
        fullNameInput,
        "Full name contains invalid characters. Use letters and spaces only.",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = fullNameInput;
    }

    // Email (optional)
    if (emailInput && emailInput.value.trim()) {
      const emailVal = emailInput.value.trim();
      const emailRegex =
        /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
      if (!emailRegex.test(emailVal)) {
        showAddressFieldError(
          emailInput,
          "Please enter a valid email address.",
        );
        isValid = false;
        if (!firstInvalidInput) firstInvalidInput = emailInput;
      }
    }

    // Phone
    const phoneVal = phoneInput ? phoneInput.value.trim() : "";
    if (!phoneVal) {
      showAddressFieldError(phoneInput, "Phone number is required.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = phoneInput;
    } else if (!/^[6-9]\d{9}$/.test(phoneVal)) {
      showAddressFieldError(
        phoneInput,
        "Enter a valid 10-digit Indian mobile number starting with 6-9.",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = phoneInput;
    }

    // Alternate Phone (optional)
    if (altPhoneInput && altPhoneInput.value.trim()) {
      const altVal = altPhoneInput.value.trim();
      if (!/^[6-9]\d{9}$/.test(altVal)) {
        showAddressFieldError(
          altPhoneInput,
          "Alternate phone must be a valid 10-digit number.",
        );
        isValid = false;
        if (!firstInvalidInput) firstInvalidInput = altPhoneInput;
      } else if (altVal === phoneVal) {
        showAddressFieldError(
          altPhoneInput,
          "Alternate phone cannot be the same as primary phone.",
        );
        isValid = false;
        if (!firstInvalidInput) firstInvalidInput = altPhoneInput;
      }
    }

    // House
    const houseVal = houseInput ? houseInput.value.trim() : "";
    if (!houseVal) {
      showAddressFieldError(houseInput, "House / Flat / Building is required.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = houseInput;
    } else if (houseVal.length > 100) {
      showAddressFieldError(
        houseInput,
        "House details must be under 100 characters.",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = houseInput;
    }

    // Street
    const streetVal = streetInput ? streetInput.value.trim() : "";
    if (!streetVal) {
      showAddressFieldError(streetInput, "Street address is required.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = streetInput;
    } else if (streetVal.length < 3 || streetVal.length > 100) {
      showAddressFieldError(
        streetInput,
        "Street address must be between 3 and 100 characters.",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = streetInput;
    }

    // Area
    const areaVal = areaInput ? areaInput.value.trim() : "";
    if (!areaVal) {
      showAddressFieldError(areaInput, "Area / Locality is required.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = areaInput;
    } else if (areaVal.length < 2 || areaVal.length > 100) {
      showAddressFieldError(
        areaInput,
        "Area must be between 2 and 100 characters.",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = areaInput;
    }

    // Landmark (optional)
    if (landmarkInput && landmarkInput.value.trim()) {
      if (landmarkInput.value.trim().length > 100) {
        showAddressFieldError(
          landmarkInput,
          "Landmark must be under 100 characters.",
        );
        isValid = false;
        if (!firstInvalidInput) firstInvalidInput = landmarkInput;
      }
    }

    // City
    const cityVal = cityInput ? cityInput.value.trim() : "";
    if (!cityVal) {
      showAddressFieldError(cityInput, "City is required.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = cityInput;
    } else if (
      cityVal.length < 2 ||
      cityVal.length > 50 ||
      !/^[A-Za-z\s.'-]+$/.test(cityVal)
    ) {
      showAddressFieldError(
        cityInput,
        "Enter a valid city name (letters only).",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = cityInput;
    }

    // State
    const stateVal = stateInput ? stateInput.value.trim() : "";
    if (!stateVal) {
      showAddressFieldError(stateInput, "Please select a state.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = stateInput;
    }

    // Pincode
    const pinVal = pincodeInput ? pincodeInput.value.trim() : "";
    if (!pinVal) {
      showAddressFieldError(pincodeInput, "Pincode is required.");
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = pincodeInput;
    } else if (!/^[1-9][0-9]{5}$/.test(pinVal)) {
      showAddressFieldError(
        pincodeInput,
        "Enter a valid 6-digit Indian PIN code (cannot start with 0).",
      );
      isValid = false;
      if (!firstInvalidInput) firstInvalidInput = pincodeInput;
    }

    if (!isValid) {
      event.preventDefault();
      if (firstInvalidInput) {
        firstInvalidInput.focus();
      }
      return false;
    }

    // Prevent duplicate accidental clicks
    if (addressSubmitting) {
      event.preventDefault();
      return false;
    }

    addressSubmitting = true;
    const submitBtn = addAddressForm.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.dataset.originalText = submitBtn.textContent;
      submitBtn.textContent = "SAVING...";
    }
  });

  /* INITIAL PREVIEW */

  updateAddressPreview();
}

// USER DASHBOARD MODALS

const signoutModal = document.getElementById("signoutModal");
const openSignoutModal = document.getElementById("openSignoutModal");

// Open Sign Out Modal
if (openSignoutModal && signoutModal) {
  openSignoutModal.addEventListener("click", () => {
    signoutModal.classList.add("active");
  });
}

// Close Modal Buttons
document.querySelectorAll("[data-close-modal]").forEach((button) => {
  button.addEventListener("click", () => {
    const modal = button.closest(".dashboard-modal");

    if (modal) {
      modal.classList.remove("active");
    }
  });
});

// Close Modal When Clicking Outside
document.querySelectorAll(".dashboard-modal").forEach((modal) => {
  modal.addEventListener("click", (event) => {
    if (event.target === modal) {
      modal.classList.remove("active");
    }
  });
});

// Confirm Sign Out
const confirmSignout = document.getElementById("confirmSignout");

if (confirmSignout) {
  confirmSignout.addEventListener("click", () => {
    const logoutForm = document.createElement("form");
    logoutForm.method = "POST";
    logoutForm.action = "/logout";

    const csrfInput = document.createElement("input");
    csrfInput.type = "hidden";
    csrfInput.name = "_csrf";
    csrfInput.value = window.getCsrfToken ? window.getCsrfToken() : "";
    logoutForm.appendChild(csrfInput);

    document.body.appendChild(logoutForm);
    logoutForm.submit();
  });
}

// DELETE PROFILE CONFIRMATION

const deleteConfirm = document.getElementById("deleteConfirm");
const deleteAccountBtn = document.getElementById("deleteAccountBtn");

if (deleteConfirm && deleteAccountBtn) {
  deleteConfirm.addEventListener("change", () => {
    deleteAccountBtn.disabled = !deleteConfirm.checked;
  });

  deleteAccountBtn.addEventListener("click", () => {
    if (!deleteConfirm.checked) return;

    alert("Account deletion will be available after backend integration.");
  });
}

/* =========================
   DELETE ADDRESS: designed confirmation modal
========================= */
(function () {
  var modal = document.getElementById("deleteAddressModal");
  var forms = document.querySelectorAll(".address-delete-form");
  if (!modal || !forms.length) return;

  var preview = document.getElementById("deleteAddressPreview");
  var pendingForm = null;

  forms.forEach(function (form) {
    form.addEventListener("submit", function (event) {
      if (form.dataset.confirmed === "true") return; // confirmed via modal: submit for real
      event.preventDefault();
      pendingForm = form;
      if (preview) preview.textContent = form.dataset.addressLabel || "";
      modal.hidden = false;
    });
  });

  var close = function () {
    modal.hidden = true;
    pendingForm = null;
  };
  document.getElementById("closeAddressModal")?.addEventListener("click", close);
  document.getElementById("cancelAddressDelete")?.addEventListener("click", close);
  modal.addEventListener("click", function (event) {
    if (event.target === modal) close();
  });
  document.getElementById("confirmAddressDelete")?.addEventListener("click", function () {
    if (!pendingForm) return;
    pendingForm.dataset.confirmed = "true";
    modal.hidden = true;
    pendingForm.requestSubmit();
  });
})();