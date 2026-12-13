/**
 * Perfume World - Authentication & Form Validation Module
 * Handles Login and Create Account (Registration) validation with inline red error messages.
 */

(function () {
  "use strict";

  // ==========================================
  // HELPER FUNCTIONS FOR DISPLAYING ERRORS
  // ==========================================

  function showError(fieldWrapper, errorElement, message) {
    if (fieldWrapper) {
      fieldWrapper.classList.add("has-error");
    }
    if (errorElement) {
      errorElement.innerHTML = `<i data-lucide="circle-alert" class="ic ic-sm"></i> <span>${escapeHtml(
        message
      )}</span>`;
      errorElement.classList.add("visible");
    }
  }

  function clearError(fieldWrapper, errorElement) {
    if (fieldWrapper) {
      fieldWrapper.classList.remove("has-error");
    }
    if (errorElement) {
      errorElement.textContent = "";
      errorElement.classList.remove("visible");
    }
  }

  function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = text;
    return div.innerHTML;
  }

  // ==========================================
  // VALIDATION RULES
  // ==========================================

  /**
   * Validate Email Address
   * @param {string} email
   * @param {boolean} isLogin
   * @returns {{isValid: boolean, message: string}}
   */
  function validateEmail(email, isLogin = false) {
    if (!email || email.trim() === "") {
      return { isValid: false, message: "Email address is required." };
    }

    const trimmed = email.trim();

    // 1. Must contain '@' symbol
    if (!trimmed.includes("@")) {
      return { isValid: false, message: "Email must contain an '@' symbol." };
    }

    // Only one '@' allowed
    const atParts = trimmed.split("@");
    if (atParts.length > 2) {
      return { isValid: false, message: "Please enter a valid email address." };
    }

    const username = atParts[0];
    const domainPart = atParts[1];

    // 2. Check username before '@'
    if (!username || username.trim() === "") {
      return { isValid: false, message: "Email username is missing." };
    }

    if (/\s/.test(username)) {
      return { isValid: false, message: "Please enter a valid email address." };
    }

    // 3. Check domain part
    if (!domainPart || domainPart.trim() === "") {
      return {
        isValid: false,
        message: isLogin
          ? "Please enter a valid email domain."
          : "Email domain is missing.",
      };
    }

    // Check if domain starts with dot (e.g. john@.com)
    if (domainPart.startsWith(".")) {
      return {
        isValid: false,
        message: isLogin
          ? "Please enter a valid email domain."
          : "Email domain is missing.",
      };
    }

    // Check for dot separator in domain
    if (!domainPart.includes(".")) {
      return {
        isValid: false,
        message: "Email domain extension is missing (e.g., .com or .in).",
      };
    }

    const domainSubParts = domainPart.split(".");
    const domainName = domainSubParts[0];
    const lastExtensionPart = domainSubParts[domainSubParts.length - 1];

    if (!domainName || domainName.trim() === "") {
      return {
        isValid: false,
        message: isLogin
          ? "Please enter a valid email domain."
          : "Email domain is missing.",
      };
    }

    // Check if domain ends with dot (e.g. john@gmail.)
    if (domainPart.endsWith(".") || !lastExtensionPart || lastExtensionPart.trim() === "") {
      return {
        isValid: false,
        message: "Email domain extension is missing (e.g., .com or .in).",
      };
    }

    // Check domain extension letters (e.g. com, in, org, net, etc. - at least 2 alpha characters)
    if (!/^[a-zA-Z]{2,}$/.test(lastExtensionPart)) {
      return {
        isValid: false,
        message: "Email domain extension is missing (e.g., .com or .in).",
      };
    }

    // Full standard format check
    const emailPattern =
      /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;
    if (!emailPattern.test(trimmed)) {
      return { isValid: false, message: "Please enter a valid email address." };
    }

    return { isValid: true, message: "" };
  }

  /**
   * Validate Full Name
   * @param {string} name
   * @returns {{isValid: boolean, message: string}}
   */
  function validateFullName(name) {
    if (!name || name.trim() === "") {
      return { isValid: false, message: "Full name is required." };
    }

    const trimmed = name.trim();

    if (trimmed.length < 2) {
      return { isValid: false, message: "Full name must contain at least 2 characters." };
    }

    // Letters and standard spacing allowed
    if (!/^[a-zA-Z\s'-]+$/.test(trimmed)) {
      return { isValid: false, message: "Please enter a valid full name." };
    }

    return { isValid: true, message: "" };
  }

  /**
   * Validate Username
   * Exact rule: /^[A-Za-z][A-Za-z0-9]{2,19}$/
   * @param {string} username
   * @returns {{isValid: boolean, message: string}}
   */
  function validateUsername(username) {
    if (username === undefined || username === null || username === "") {
      return { isValid: false, message: "Username is required." };
    }

    // Check if contains spaces
    if (/\s/.test(username)) {
      return { isValid: false, message: "Username cannot contain spaces." };
    }

    // Check if contains underscores
    if (/_/.test(username)) {
      return { isValid: false, message: "Underscores are not allowed in username." };
    }

    // Check starting character
    if (/^[0-9]/.test(username)) {
      return { isValid: false, message: "Username must start with a letter." };
    }

    if (!/^[A-Za-z]/.test(username)) {
      return { isValid: false, message: "Username must start with a letter." };
    }

    // Check length
    if (username.length < 3) {
      return { isValid: false, message: "Username must be at least 3 characters." };
    }

    if (username.length > 20) {
      return { isValid: false, message: "Username cannot exceed 20 characters." };
    }

    // Check for special characters or emojis (only English letters and numbers allowed)
    if (/[^A-Za-z0-9]/.test(username)) {
      return { isValid: false, message: "Only letters and numbers are allowed." };
    }

    // Verify against exact regex rule
    const exactRegex = /^[A-Za-z][A-Za-z0-9]{2,19}$/;
    if (!exactRegex.test(username)) {
      return { isValid: false, message: "Only letters and numbers are allowed." };
    }

    return { isValid: true, message: "" };
  }

  /**
   * Validate Password for Registration
   * @param {string} password
   * @returns {{isValid: boolean, message: string}}
   */
  function validatePassword(password) {
    if (!password || password.length === 0) {
      return { isValid: false, message: "Password is required." };
    }

    if (password.length < 8) {
      return { isValid: false, message: "Password must contain at least 8 characters." };
    }

    if (!/[A-Z]/.test(password)) {
      return { isValid: false, message: "Password must contain at least one uppercase letter." };
    }

    if (!/[a-z]/.test(password)) {
      return { isValid: false, message: "Password must contain at least one lowercase letter." };
    }

    if (!/[0-9]/.test(password)) {
      return { isValid: false, message: "Password must contain at least one number." };
    }

    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?~`]/.test(password)) {
      return { isValid: false, message: "Password must contain at least one special character." };
    }

    return { isValid: true, message: "" };
  }

  /**
   * Validate Confirm Password
   * @param {string} confirmPassword
   * @param {string} originalPassword
   * @returns {{isValid: boolean, message: string}}
   */
  function validateConfirmPassword(confirmPassword, originalPassword) {
    if (!confirmPassword || confirmPassword.length === 0) {
      return { isValid: false, message: "Please confirm your password." };
    }

    if (confirmPassword !== originalPassword) {
      return { isValid: false, message: "Passwords do not match." };
    }

    return { isValid: true, message: "" };
  }

  /**
   * Validate Login Password
   * @param {string} password
   * @returns {{isValid: boolean, message: string}}
   */
  function validateLoginPassword(password) {
    if (!password || password.trim() === "") {
      return { isValid: false, message: "Password is required." };
    }
    return { isValid: true, message: "" };
  }

  // ==========================================
  // INITIALIZE LOGIN FORM VALIDATION
  // ==========================================
  function initLoginForm() {
    const loginForm = document.getElementById("loginForm");
    if (!loginForm) return;

    const emailInput = document.getElementById("loginEmail");
    const passwordInput = document.getElementById("loginPassword");
    const emailWrapper = document.getElementById("loginEmailWrapper");
    const passwordWrapper = document.getElementById("loginPasswordWrapper");
    const emailError = document.getElementById("loginEmailError");
    const passwordError = document.getElementById("loginPasswordError");

    function checkEmail() {
      const res = validateEmail(emailInput.value, true);
      if (!res.isValid) {
        showError(emailWrapper, emailError, res.message);
        return false;
      } else {
        clearError(emailWrapper, emailError);
        return true;
      }
    }

    function checkPassword() {
      const res = validateLoginPassword(passwordInput.value);
      if (!res.isValid) {
        showError(passwordWrapper, passwordError, res.message);
        return false;
      } else {
        clearError(passwordWrapper, passwordError);
        return true;
      }
    }

    // Real-time validation on user input and blur
    let emailTouched = false;
    let passwordTouched = false;

    if (emailInput) {
      emailInput.addEventListener("input", function () {
        if (emailTouched) checkEmail();
      });
      emailInput.addEventListener("blur", function () {
        emailTouched = true;
        checkEmail();
      });
    }

    if (passwordInput) {
      passwordInput.addEventListener("input", function () {
        if (passwordTouched) checkPassword();
      });
      passwordInput.addEventListener("blur", function () {
        passwordTouched = true;
        checkPassword();
      });
    }

    // Submit handler
    loginForm.addEventListener("submit", function (e) {
      emailTouched = true;
      passwordTouched = true;

      const isEmailValid = checkEmail();
      const isPasswordValid = checkPassword();

      if (!isEmailValid || !isPasswordValid) {
        e.preventDefault();
        // Focus first field with error
        if (!isEmailValid && emailInput) {
          emailInput.focus();
        } else if (!isPasswordValid && passwordInput) {
          passwordInput.focus();
        }
      }
    });
  }

  // ==========================================
  // INITIALIZE SIGNUP FORM VALIDATION
  // ==========================================
  function initSignupForm() {
    const signupForm = document.getElementById("signupForm");
    if (!signupForm) return;

    const nameInput = document.getElementById("signupName");
    const usernameInput = document.getElementById("signupUsername");
    const emailInput = document.getElementById("signupEmail");
    const passwordInput = document.getElementById("signupPassword");
    const confirmInput = document.getElementById("confirmPassword");
    const termsInput = document.getElementById("terms");

    const nameWrapper = document.getElementById("nameWrapper");
    const usernameWrapper = document.getElementById("usernameWrapper");
    const emailWrapper = document.getElementById("emailWrapper");
    const passwordWrapper = document.getElementById("passwordWrapper");
    const confirmWrapper = document.getElementById("confirmWrapper");
    const termsWrapper = document.getElementById("termsWrapper");

    const nameError = document.getElementById("nameError");
    const usernameError = document.getElementById("usernameError");
    const emailError = document.getElementById("emailError");
    const passwordError = document.getElementById("passwordError");
    const confirmError = document.getElementById("confirmError");
    const termsError = document.getElementById("termsError");

    // Password criteria elements for real-time visual checklist
    const reqLength = document.getElementById("reqLength");
    const reqUpper = document.getElementById("reqUpper");
    const reqLower = document.getElementById("reqLower");
    const reqNumber = document.getElementById("reqNumber");
    const reqSpecial = document.getElementById("reqSpecial");

    function updatePasswordRequirements(pwd) {
      const criteria = [
        { el: reqLength, met: pwd.length >= 8 },
        { el: reqUpper, met: /[A-Z]/.test(pwd) },
        { el: reqLower, met: /[a-z]/.test(pwd) },
        { el: reqNumber, met: /[0-9]/.test(pwd) },
        { el: reqSpecial, met: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?~`]/.test(pwd) },
      ];

      criteria.forEach((item) => {
        if (!item.el) return;
        const icon = item.el.querySelector("i");
        if (item.met) {
          item.el.classList.add("met");
          item.el.classList.remove("unmet");
          if (icon) {
            icon.outerHTML = '<i data-lucide="check" class="ic ic-sm"></i>';
            if (window.refreshIcons) window.refreshIcons();
          }
        } else {
          item.el.classList.remove("met");
          item.el.classList.add("unmet");
          if (icon) {
            icon.outerHTML = '<i data-lucide="circle" class="ic ic-sm"></i>';
            if (window.refreshIcons) window.refreshIcons();
          }
        }
      });
    }

    function checkName() {
      const res = validateFullName(nameInput ? nameInput.value : "");
      if (!res.isValid) {
        showError(nameWrapper, nameError, res.message);
        return false;
      } else {
        clearError(nameWrapper, nameError);
        return true;
      }
    }

    function checkUsername() {
      const res = validateUsername(usernameInput ? usernameInput.value : "");
      if (!res.isValid) {
        showError(usernameWrapper, usernameError, res.message);
        return false;
      } else {
        clearError(usernameWrapper, usernameError);
        return true;
      }
    }

    function checkEmail() {
      const res = validateEmail(emailInput ? emailInput.value : "", false);
      if (!res.isValid) {
        showError(emailWrapper, emailError, res.message);
        return false;
      } else {
        clearError(emailWrapper, emailError);
        return true;
      }
    }

    function checkPassword() {
      const pwd = passwordInput ? passwordInput.value : "";
      updatePasswordRequirements(pwd);

      const res = validatePassword(pwd);
      if (!res.isValid) {
        showError(passwordWrapper, passwordError, res.message);
        return false;
      } else {
        clearError(passwordWrapper, passwordError);
        return true;
      }
    }

    function checkConfirmPassword() {
      const pwd = passwordInput ? passwordInput.value : "";
      const confirmPwd = confirmInput ? confirmInput.value : "";
      const res = validateConfirmPassword(confirmPwd, pwd);
      if (!res.isValid) {
        showError(confirmWrapper, confirmError, res.message);
        return false;
      } else {
        clearError(confirmWrapper, confirmError);
        return true;
      }
    }

    function checkTerms() {
      if (termsInput && !termsInput.checked) {
        showError(termsWrapper, termsError, "You must agree to the Terms & Privacy Policy.");
        return false;
      } else {
        clearError(termsWrapper, termsError);
        return true;
      }
    }

    // Touch flags
    let nameTouched = false;
    let usernameTouched = false;
    let emailTouched = false;
    let passwordTouched = false;
    let confirmTouched = false;

    if (nameInput) {
      nameInput.addEventListener("input", function () {
        if (nameTouched) checkName();
      });
      nameInput.addEventListener("blur", function () {
        nameTouched = true;
        checkName();
      });
    }

    if (usernameInput) {
      usernameInput.addEventListener("input", function () {
        if (usernameTouched) checkUsername();
      });
      usernameInput.addEventListener("blur", function () {
        usernameTouched = true;
        checkUsername();
      });
    }

    if (emailInput) {
      emailInput.addEventListener("input", function () {
        if (emailTouched) checkEmail();
      });
      emailInput.addEventListener("blur", function () {
        emailTouched = true;
        checkEmail();
      });
    }

    if (passwordInput) {
      passwordInput.addEventListener("input", function () {
        updatePasswordRequirements(passwordInput.value);
        if (passwordTouched) checkPassword();
        // Revalidate confirm password whenever original password changes
        if (confirmTouched || (confirmInput && confirmInput.value.length > 0)) {
          checkConfirmPassword();
        }
      });
      passwordInput.addEventListener("blur", function () {
        passwordTouched = true;
        checkPassword();
      });
    }

    if (confirmInput) {
      confirmInput.addEventListener("input", function () {
        if (confirmTouched) checkConfirmPassword();
      });
      confirmInput.addEventListener("blur", function () {
        confirmTouched = true;
        checkConfirmPassword();
      });
    }

    if (termsInput) {
      termsInput.addEventListener("change", function () {
        checkTerms();
      });
    }

    // Submit handler
    signupForm.addEventListener("submit", function (e) {
      nameTouched = true;
      usernameTouched = true;
      emailTouched = true;
      passwordTouched = true;
      confirmTouched = true;

      const isNameValid = checkName();
      const isUsernameValid = checkUsername();
      const isEmailValid = checkEmail();
      const isPasswordValid = checkPassword();
      const isConfirmValid = checkConfirmPassword();
      const isTermsValid = checkTerms();

      if (
        !isNameValid ||
        !isUsernameValid ||
        !isEmailValid ||
        !isPasswordValid ||
        !isConfirmValid ||
        !isTermsValid
      ) {
        e.preventDefault();

        // Focus first field with an error
        if (!isNameValid && nameInput) {
          nameInput.focus();
        } else if (!isUsernameValid && usernameInput) {
          usernameInput.focus();
        } else if (!isEmailValid && emailInput) {
          emailInput.focus();
        } else if (!isPasswordValid && passwordInput) {
          passwordInput.focus();
        } else if (!isConfirmValid && confirmInput) {
          confirmInput.focus();
        } else if (!isTermsValid && termsInput) {
          termsInput.focus();
        }
      }
    });
  }

  // Initialize on DOM Ready
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      initLoginForm();
      initSignupForm();
    });
  } else {
    initLoginForm();
    initSignupForm();
  }
})();

