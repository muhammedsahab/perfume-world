"use strict";

/* ==========================================
   PERFUME WORLD - ADMIN JAVASCRIPT
========================================== */

/* ---------- COMMON HELPERS ---------- */

const $ = (selector, parent = document) =>
  parent.querySelector(selector);

const $$ = (selector, parent = document) =>
  [...parent.querySelectorAll(selector)];


async function postJSON(url, body = {}) {
  const csrfToken = document.querySelector(
    'meta[name="csrf-token"]'
  )?.content;

  if (!csrfToken) {
    throw new Error("CSRF token is missing. Please refresh the page.");
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(body),
  });

  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error("Invalid server response.");
  }

  if (!response.ok || !data.success) {
    throw new Error(data.error || data.message || "Request failed.");
  }

  return data;
}


function showMessage(element, message, success = false) {
  if (!element) return;

  element.textContent = message;
  element.style.color = success ? "#16844a" : "#dc2626";
}

/* ==========================================
   ADMIN LOGIN
========================================== */

const adminLoginForm = $("#adminLoginForm");

if (adminLoginForm) {
  const passwordInput = $("#adminPassword");
  const message = $("#adminLoginMessage");
  const toggle = $("#toggleAdminPassword");
  const submitButton = $(".admin-signin-btn", adminLoginForm);

  toggle?.addEventListener("click", () => {
    const hidden = passwordInput.type === "password";

    passwordInput.type = hidden ? "text" : "password";
    toggle.innerHTML = '<i data-lucide="' + (hidden ? "eye-off" : "eye") + '"></i>';
    if (window.lucide) window.lucide.createIcons();
    toggle.setAttribute(
      "aria-label",
      hidden ? "Hide password" : "Show password"
    );
  });

  adminLoginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = $("#adminEmail")?.value.trim() || "";
    const password = passwordInput?.value || "";
    const remember = $("#rememberAdmin")?.checked || false;

    if (!email || !password) {
      return showMessage(message, "Please enter your email and password.");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return showMessage(message, "Please enter a valid email address.");
    }

    try {
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Signing In...";
      }

      showMessage(message, "");

      const data = await postJSON("/admin/login", {
        email,
        password,
        remember,
      });

      window.location.href = data.redirect || "/admin/dashboard";
    } catch (error) {
      showMessage(message, error.message);

      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "Sign In →";
      }
    }
  });
}

/* ==========================================
   ADMIN FORGOT PASSWORD
========================================== */

const adminForgotForm = $("#adminForgotForm");

if (adminForgotForm) {
  const emailInput = $("#adminResetEmail");
  const message = $("#adminForgotMessage");
  const submitButton = $(".admin-forgot-submit", adminForgotForm);

  adminForgotForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = emailInput?.value.trim() || "";

    if (!email) {
      return showMessage(message, "Please enter your admin email.");
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return showMessage(message, "Please enter a valid email address.");
    }

    try {
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Sending Code...";
      }

      showMessage(message, "");

      const data = await postJSON("/admin/forgot-password", { email });

      sessionStorage.setItem("adminResetEmail", email);

      window.location.href = data.redirect || "/admin/verify-otp";
    } catch (error) {
      showMessage(message, error.message);

      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "SEND VERIFICATION CODE ▷";
      }
    }
  });
}

/* ==========================================
   ADMIN OTP VERIFICATION
========================================== */

const adminOtpForm = $("#adminOtpForm");
const adminOtpBoxes = $$(".admin-otp-box");

if (adminOtpForm && adminOtpBoxes.length === 6) {
  const timerElement = $("#adminOtpTimer");
  const resendButton = $("#adminResendOtp");
  const message = $("#adminOtpMessage");
  const emailElement = $("#adminOtpEmail");
  const verifyButton = $(".admin-otp-verify-btn", adminOtpForm);

  const email =
    document.body.dataset.adminEmail ||
    sessionStorage.getItem("adminResetEmail") ||
    "";

  if (emailElement) emailElement.textContent = email;

  let otpRemaining = Number(
    document.body.dataset.remainingSeconds || 0
  );

  let cooldownRemaining = Number(
    document.body.dataset.remainingCooldown || 0
  );

  let otpInterval = null;
  let cooldownInterval = null;

  function formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;

    return (
      String(minutes).padStart(2, "0") +
      ":" +
      String(remainingSeconds).padStart(2, "0")
    );
  }

  function updateOtpTimer() {
    if (!timerElement) return;

    timerElement.textContent =
      otpRemaining > 0 ? formatTime(otpRemaining) : "Expired";
  }

  function startOtpTimer(seconds) {
    clearInterval(otpInterval);

    otpRemaining = Math.max(0, Number(seconds) || 0);
    updateOtpTimer();

    if (otpRemaining <= 0) return;

    otpInterval = setInterval(() => {
      otpRemaining = Math.max(0, otpRemaining - 1);
      updateOtpTimer();

      if (otpRemaining <= 0) {
        clearInterval(otpInterval);
        showMessage(message, "OTP expired. Please request a new code.");
      }
    }, 1000);
  }

  function startCooldown(seconds) {
    clearInterval(cooldownInterval);

    cooldownRemaining = Math.max(0, Number(seconds) || 0);

    function updateCooldown() {
      if (!resendButton) return;

      if (cooldownRemaining <= 0) {
        resendButton.disabled = false;
        resendButton.textContent = "Resend Code";
        clearInterval(cooldownInterval);
        return;
      }

      resendButton.disabled = true;
      resendButton.textContent = `Resend in ${cooldownRemaining}s`;
    }

    updateCooldown();

    if (cooldownRemaining <= 0) return;

    cooldownInterval = setInterval(() => {
      cooldownRemaining = Math.max(0, cooldownRemaining - 1);
      updateCooldown();
    }, 1000);
  }

  // OTP input
  adminOtpBoxes.forEach((box, index) => {
    box.addEventListener("input", () => {
      box.value = box.value.replace(/\D/g, "").slice(0, 1);

      if (box.value && index < 5) {
        adminOtpBoxes[index + 1].focus();
      }

      showMessage(message, "");
    });

    box.addEventListener("keydown", (event) => {
      if (
        event.key === "Backspace" &&
        !box.value &&
        index > 0
      ) {
        adminOtpBoxes[index - 1].focus();
      }
    });
  });

  // Paste OTP
  adminOtpBoxes[0].addEventListener("paste", (event) => {
    event.preventDefault();

    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, 6);

    adminOtpBoxes.forEach((box, index) => {
      box.value = pasted[index] || "";
    });

    adminOtpBoxes[Math.min(pasted.length, 5)].focus();
  });

  startOtpTimer(otpRemaining);
  startCooldown(cooldownRemaining);

  // Resend OTP
  resendButton?.addEventListener("click", async () => {
    if (resendButton.disabled) return;

    if (!email) {
      return showMessage(message, "Admin email is missing. Please try again.");
    }

    adminOtpBoxes.forEach((box) => {
      box.value = "";
    });

    adminOtpBoxes[0].focus();

    resendButton.disabled = true;
    showMessage(message, "Requesting a new code...", true);

    try {
      const data = await postJSON("/admin/resend-otp", { email });

      startOtpTimer(data.remainingSeconds);
      startCooldown(data.remainingCooldown);

      showMessage(
        message,
        data.message || "A new code has been sent.",
        true
      );
    } catch (error) {
      showMessage(message, error.message);
      startCooldown(error.remainingCooldown || 0);
    }
  });

  // Verify OTP
  adminOtpForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const otp = adminOtpBoxes.map((box) => box.value).join("");

    if (otpRemaining <= 0) {
      return showMessage(message, "OTP expired. Please resend the code.");
    }

    if (!/^\d{6}$/.test(otp)) {
      return showMessage(message, "Please enter all 6 digits.");
    }

    try {
      if (verifyButton) {
        verifyButton.disabled = true;
        verifyButton.textContent = "Verifying...";
      }

      const data = await postJSON("/admin/verify-otp", {
        email,
        otp,
      });

      sessionStorage.setItem("adminOtpVerified", "true");

      window.location.href =
        data.redirect || "/admin/reset-password";
    } catch (error) {
      showMessage(message, error.message);

      if (verifyButton) {
        verifyButton.disabled = false;
        verifyButton.textContent = "VERIFY CODE →";
      }
    }
  });
}

/* ==========================================
   ADMIN RESET PASSWORD
========================================== */

const adminResetForm = $("#adminResetForm");

if (adminResetForm) {
  const newPassword = $("#adminNewPassword");
  const confirmPassword = $("#adminConfirmPassword");
  const message = $("#adminResetMessage");
  const strengthBar = $("#adminStrengthBar");
  const strengthText = $("#adminStrengthText");
  const submitButton = $(".admin-reset-submit", adminResetForm);

  const rules = {
    ruleLength: (value) => value.length >= 8,
    ruleUpper: (value) => /[A-Z]/.test(value),
    ruleLower: (value) => /[a-z]/.test(value),
    ruleNumber: (value) => /\d/.test(value),
    ruleSpecial: (value) => /[^A-Za-z0-9]/.test(value),
  };

  function checkPasswordStrength() {
    const password = newPassword.value;
    let score = 0;

    Object.entries(rules).forEach(([id, check]) => {
      const element = document.getElementById(id);
      if (!element) return;

      const passed = check(password);
      score += passed ? 1 : 0;

      const originalText = element.dataset.originalText ||
        element.textContent.replace(/^[✓○]\s*/, "");

      element.dataset.originalText = originalText;
      element.classList.toggle("valid", passed);
      element.textContent = `${passed ? "✓" : "○"} ${originalText}`;
    });

    const levels = ["Not entered", "Weak", "Fair", "Good", "Strong"];

    if (strengthBar) strengthBar.style.width = `${score * 20}%`;

    if (strengthText) {
      strengthText.textContent = password
        ? levels[score]
        : "Not entered";
    }
  }

  newPassword?.addEventListener("input", () => {
    checkPasswordStrength();
    showMessage(message, "");
  });

  $$(".admin-reset-toggle").forEach((button) => {
    button.addEventListener("click", () => {
      const target = document.getElementById(button.dataset.target);
      if (!target) return;

      const hidden = target.type === "password";
      target.type = hidden ? "text" : "password";
      button.textContent = hidden ? "Hide" : "Show";
    });
  });

  adminResetForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const password = newPassword.value;
    const confirm = confirmPassword.value;

    const strong = Object.values(rules).every((check) =>
      check(password)
    );

    if (!strong) {
      return showMessage(message, "Please meet all password requirements.");
    }

    if (password !== confirm) {
      return showMessage(message, "Passwords do not match.");
    }

    try {
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Updating Password...";
      }

      const data = await postJSON("/admin/reset-password", {
        newPassword: password,
        confirmPassword: confirm,
      });

      showMessage(message, "Password updated successfully.", true);

      sessionStorage.removeItem("adminResetEmail");
      sessionStorage.removeItem("adminOtpVerified");

      setTimeout(() => {
        window.location.href = data.redirect || "/admin/login";
      }, 1000);
    } catch (error) {
      showMessage(message, error.message);

      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "UPDATE PASSWORD ▷";
      }
    }
  });

  checkPasswordStrength();
}

/* ==========================================
   SIDEBAR
========================================== */

const dashboardSidebar = $("#dashboardSidebar");
const dashboardMenu = $("#dashboardMenu");
const dashboardClose = $("#dashboardClose");
const dashboardOverlay = $("#dashboardOverlay");

function closeDashboardSidebar() {
  dashboardSidebar?.classList.remove("open");
  dashboardOverlay?.classList.remove("show");
}

dashboardMenu?.addEventListener("click", () => {
  dashboardSidebar?.classList.add("open");
  dashboardOverlay?.classList.add("show");
});

dashboardClose?.addEventListener("click", closeDashboardSidebar);
dashboardOverlay?.addEventListener("click", closeDashboardSidebar);

const sidebar = $("#sidebar");
const mobileMenuButton = $("#mobileMenuButton");
const sidebarClose = $("#sidebarClose");
const sidebarOverlay = $("#sidebarOverlay");

function openSidebar() {
  sidebar?.classList.add("open");
  sidebarOverlay?.classList.add("show");
}

function closeSidebar() {
  sidebar?.classList.remove("open");
  sidebarOverlay?.classList.remove("show");
}

mobileMenuButton?.addEventListener("click", openSidebar);
sidebarClose?.addEventListener("click", closeSidebar);
sidebarOverlay?.addEventListener("click", closeSidebar);

/* ==========================================
   DASHBOARD BUTTONS
========================================== */

$$(".period-buttons button").forEach((button) => {
  button.addEventListener("click", () => {
    $$(".period-buttons button").forEach((item) => {
      item.classList.remove("selected");
    });

    button.classList.add("selected");

    // Actual sales filtering requires a backend analytics endpoint.
  });
});

$(".notification-button")?.addEventListener("click", () => {
  alert("No new notifications.");
});

$(".export-button")?.addEventListener("click", () => {
  alert("Report export is not connected yet.");
});

$(".insights-button")?.addEventListener("click", () => {
  alert("Analytics insights are not connected yet.");
});

$(".stock-alert button")?.addEventListener("click", () => {
  alert("Stock reorder is not connected yet.");
});

/* ==========================================
   USER MANAGEMENT
========================================== */

document.addEventListener("DOMContentLoaded", () => {
  const tableBody = $("#usersTableBody");

  if (!tableBody) return;

  const searchInput = $("#userSearch");
  const statusFilter = $("#statusFilter");
  const tierFilter = $("#tierFilter");
  const dateFilter = $("#dateFilter");
  const selectAll = $("#selectAllUsers");
  const bulkToolbar = $("#bulkToolbar");
  const selectedCount = $("#selectedCount");
  const selectedNames = $("#selectedNames");
  const rowsPerPage = $("#rowsPerPage");
  const previousPage = $("#previousPage");
  const nextPage = $("#nextPage");
  const currentPage = $("#currentPage");

  let allRows = [...tableBody.querySelectorAll("tr")];
  let filteredRows = [...allRows];
  let currentPageNumber = 1;
  let pendingBlockRows = [];
  let pendingBlockAction = "Block";

  function openModal(id) {
    document.getElementById(id)?.classList.add("show");
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.remove("show");
  }

  $$("[data-close-modal]").forEach((button) => {
    button.addEventListener("click", () => {
      button.closest(".um-modal-overlay")?.classList.remove("show");
    });
  });

  $$(".um-modal-overlay").forEach((modal) => {
    modal.addEventListener("click", (event) => {
      if (event.target === modal) modal.classList.remove("show");
    });
  });

  function applyFilters() {
    const search = searchInput?.value.trim().toLowerCase() || "";
    const status = statusFilter?.value || "all";
    const tier = tierFilter?.value || "all";
    const year = dateFilter?.value || "all";

    filteredRows = allRows.filter((row) => {
      const name = (row.dataset.name || "").toLowerCase();
      const email = (row.dataset.email || "").toLowerCase();
      const phone = (row.dataset.phone || "").toLowerCase();
      const id = (row.dataset.id || "").toLowerCase();

      const matchesSearch =
        name.includes(search) ||
        email.includes(search) ||
        phone.includes(search) ||
        id.includes(search);

      const matchesStatus =
        status === "all" || row.dataset.status === status;

      const matchesTier =
        tier === "all" || row.dataset.tier === tier;

      const matchesYear =
        year === "all" || (row.dataset.date || "").startsWith(year);

      return (
        matchesSearch &&
        matchesStatus &&
        matchesTier &&
        matchesYear
      );
    });

    currentPageNumber = 1;
    renderTable();
  }

  $("#applyFiltersButton")?.addEventListener("click", applyFilters);
  searchInput?.addEventListener("input", applyFilters);
  statusFilter?.addEventListener("change", applyFilters);
  tierFilter?.addEventListener("change", applyFilters);
  dateFilter?.addEventListener("change", applyFilters);

  $("#clearSearch")?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    applyFilters();
    searchInput?.focus();
  });

  $("#resetFiltersButton")?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    if (statusFilter) statusFilter.value = "all";
    if (tierFilter) tierFilter.value = "all";
    if (dateFilter) dateFilter.value = "all";
    applyFilters();
  });

  function getSelectedRows() {
    return allRows.filter((row) =>
      $(".user-checkbox", row)?.checked
    );
  }

  function updateSelection() {
    const selected = getSelectedRows();

    if (selectedCount) selectedCount.textContent = selected.length;

    if (selectedNames) {
      selectedNames.textContent = selected.length
        ? selected.map((row) => row.dataset.name).join(", ")
        : "Select users from the table";
    }

    bulkToolbar?.classList.toggle("visible", selected.length > 0);

    const visibleRows = filteredRows.filter(
      (row) => row.style.display !== "none"
    );

    if (selectAll) {
      selectAll.checked =
        visibleRows.length > 0 &&
        visibleRows.every((row) => $(".user-checkbox", row)?.checked);

      selectAll.indeterminate =
        visibleRows.some((row) => $(".user-checkbox", row)?.checked) &&
        !selectAll.checked;
    }
  }

  selectAll?.addEventListener("change", () => {
    filteredRows
      .filter((row) => row.style.display !== "none")
      .forEach((row) => {
        const checkbox = $(".user-checkbox", row);
        if (checkbox) checkbox.checked = selectAll.checked;
      });

    updateSelection();
  });

  tableBody.addEventListener("change", (event) => {
    if (event.target.classList.contains("user-checkbox")) {
      updateSelection();
    }
  });

  function renderTable() {
    const perPage = Number(rowsPerPage?.value || 7);
    const totalPages = Math.max(
      1,
      Math.ceil(filteredRows.length / perPage)
    );

    currentPageNumber = Math.min(currentPageNumber, totalPages);

    const startIndex = (currentPageNumber - 1) * perPage;
    const endIndex = Math.min(
      startIndex + perPage,
      filteredRows.length
    );

    allRows.forEach((row) => {
      row.style.display = "none";
    });

    filteredRows.slice(startIndex, endIndex).forEach((row) => {
      row.style.display = "";
    });

    const emptyState = $("#emptyState");
    if (emptyState) emptyState.hidden = filteredRows.length !== 0;

    const showingRange = $("#showingRange");
    if (showingRange) {
      showingRange.textContent = filteredRows.length
        ? `${startIndex + 1}-${endIndex}`
        : "0";
    }

    const totalShowing = $("#totalShowing");
    if (totalShowing) {
      totalShowing.textContent = filteredRows.length.toLocaleString("en-IN");
    }

    if (currentPage) currentPage.textContent = currentPageNumber;

    if (previousPage) previousPage.disabled = currentPageNumber <= 1;
    if (nextPage) nextPage.disabled = currentPageNumber >= totalPages;

    updateSelection();
  }

  previousPage?.addEventListener("click", () => {
    if (currentPageNumber > 1) {
      currentPageNumber--;
      renderTable();
    }
  });

  nextPage?.addEventListener("click", () => {
    const totalPages = Math.ceil(
      filteredRows.length / Number(rowsPerPage?.value || 7)
    );

    if (currentPageNumber < totalPages) {
      currentPageNumber++;
      renderTable();
    }
  });

  rowsPerPage?.addEventListener("change", () => {
    currentPageNumber = 1;
    renderTable();
  });

  /* ---------- BLOCK / UNBLOCK ---------- */

  function showBlockModal(rows, action) {
    pendingBlockRows = rows;
    pendingBlockAction = action;

    const title = $("#blockModalTitle");
    const description = $("#blockModalDescription");
    const user = $("#blockModalUser");
    const confirmButton = $("#confirmBlockButton");

    if (title) {
      title.textContent =
        action === "Block" ? "Block User Account?" : "Unblock User Account?";
    }

    if (description) {
      description.textContent =
        action === "Block"
          ? "This user will lose access to their account until unblocked."
          : "This user will regain access to their account.";
    }

    if (user) {
      user.textContent = rows.map((row) => row.dataset.name).join(", ");
    }

    if (confirmButton) {
      confirmButton.textContent =
        action === "Block" ? "Block Account" : "Unblock Account";

      confirmButton.className =
        action === "Block" ? "modal-danger" : "modal-primary";
    }

    openModal("blockModal");
  }

  tableBody.addEventListener("click", (event) => {
    const button = event.target.closest(".block-user");
    if (!button) return;

    const row = button.closest("tr");
    if (!row) return;

    const action =
      row.dataset.status === "Blocked" ? "Unblock" : "Block";

    showBlockModal([row], action);
  });

  $("#blockSelectedButton")?.addEventListener("click", () => {
    const rows = getSelectedRows().filter(
      (row) => row.dataset.status !== "Blocked"
    );

    if (!rows.length) {
      alert("No eligible users selected for blocking.");
      return;
    }

    showBlockModal(rows, "Block");
  });

  $("#unblockSelectedButton")?.addEventListener("click", () => {
    const rows = getSelectedRows().filter(
      (row) => row.dataset.status === "Blocked"
    );

    if (!rows.length) {
      alert("No blocked users selected.");
      return;
    }

    showBlockModal(rows, "Unblock");
  });

  $("#confirmBlockButton")?.addEventListener("click", async () => {
    const button = $("#confirmBlockButton");
    const originalText = button.textContent;

    button.disabled = true;
    button.textContent = "Processing...";

    const endpoint =
      pendingBlockAction === "Block" ? "block" : "unblock";

    const errors = [];

    for (const row of pendingBlockRows) {
      try {
        await postJSON(
          `/admin/users/${encodeURIComponent(row.dataset.id)}/${endpoint}`
        );

        const blocked = endpoint === "block";
        row.dataset.status = blocked ? "Blocked" : "Active";

        const status = $(".um-status", row);

        if (status) {
          status.className =
            "um-status " +
            (blocked ? "blocked-status" : "active-status");

          status.textContent = blocked ? "● Blocked" : "● Active";
        }

        const blockButton = $(".block-user", row);

        if (blockButton) {
          blockButton.title = blocked ? "Unblock user" : "Block user";
        }
      } catch (error) {
        errors.push(`${row.dataset.name}: ${error.message}`);
      }
    }

    button.disabled = false;
    button.textContent = originalText;

    closeModal("blockModal");
    applyFilters();

    if (errors.length) {
      alert("Some actions failed:\n" + errors.join("\n"));
    }
  });

  /* ---------- PROFILE NAVIGATION ---------- */

  tableBody.addEventListener("click", (event) => {
    const row = event.target.closest("tr");
    if (!row) return;

    if (
      event.target.closest("input") ||
      event.target.closest(".edit-user") ||
      event.target.closest(".block-user")
    ) {
      return;
    }

    const clickedUser = event.target.closest(".um-user-cell");
    const clickedView = event.target.closest(".view-user");

    if (!clickedUser && !clickedView) return;

    // Matches GET /admin/users/:id
    window.location.href =
      `/admin/users/${encodeURIComponent(row.dataset.id)}`;
  });

  /* ---------- EXPORT CSV ---------- */

  function exportRows(rows) {
    const headers = [
      "User ID",
      "Name",
      "Email",
      "Phone",
      "Status",
      "Tier",
      "Joined Date",
    ];

    const data = rows.map((row) => [
      row.dataset.id,
      row.dataset.name,
      row.dataset.email,
      row.dataset.phone,
      row.dataset.status,
      row.dataset.tier,
      row.dataset.date,
    ]);

    const csv = [headers, ...data]
      .map((values) =>
        values
          .map((value) =>
            `"${String(value || "").replace(/"/g, '""')}"`
          )
          .join(",")
      )
      .join("\n");

    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8;",
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "perfume-world-users.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }

  $("#exportUsersButton")?.addEventListener("click", () => {
    exportRows(filteredRows);
  });

  $("#exportSelectedButton")?.addEventListener("click", () => {
    const selected = getSelectedRows();

    if (!selected.length) {
      alert("Select users to export.");
      return;
    }

    exportRows(selected);
  });

  /* ---------- ACTIONS NOT YET CONNECTED ---------- */

  $("#deleteSelectedButton")?.addEventListener("click", () => {
    alert("Delete User backend route is not available yet.");
  });

  $("#addUserButton")?.addEventListener("click", () => {
    alert("Add User backend route is not available yet.");
  });

  $("#addUserForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    alert("Add User backend route is not available yet.");
  });

  $("#editUserForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    alert("Edit User backend route is not available yet.");
  });

  $("#importUsersButton")?.addEventListener("click", () => {
    alert("User import is not connected yet.");
  });

  $("#emailUsersButton")?.addEventListener("click", () => {
    alert("Broadcast email is not connected yet.");
  });

  $("#pushAlertsButton")?.addEventListener("click", () => {
    alert("Push notifications are not connected yet.");
  });

  $("#analyticsButton")?.addEventListener("click", () => {
    alert("User analytics is not connected yet.");
  });

  renderTable();
});

/* ==========================================
   USER PROFILE PAGE
   UI-only actions until backend routes exist
========================================== */

document.addEventListener("DOMContentLoaded", () => {
  const profile = $(".up-dashboard");
  if (!profile) return;

  const open = (id) => document.getElementById(id)?.classList.add("show");
  const close = (id) => document.getElementById(id)?.classList.remove("show");

  $$("[data-close]").forEach((button) => {
    button.addEventListener("click", () => close(button.dataset.close));
  });

  $$(".up-modal").forEach((modal) => {
    modal.addEventListener("click", (event) => {
      if (event.target === modal) modal.classList.remove("show");
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      $$(".up-modal.show").forEach((modal) => modal.classList.remove("show"));
    }
  });

  // Edit profile is not persisted until an admin update route is added.
  const editButton = $("#upEditBtn");
  const personalEdit = $("#upPersonalEdit");

  const openEdit = () => {
    const name = $("#upDisplayName");
    const email = $("#upEmail");
    const phone = $("#upPhone");

    if ($("#upEditName") && name) $("#upEditName").value = name.textContent.trim();
    if ($("#upEditEmail") && email) $("#upEditEmail").value = email.textContent.trim();
    if ($("#upEditPhone") && phone) $("#upEditPhone").value = phone.textContent.trim();

    open("upEditModal");
  };

  editButton?.addEventListener("click", openEdit);
  personalEdit?.addEventListener("click", openEdit);

  $("#upEditForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    alert("Profile editing needs an admin update backend route.");
  });

  // Block/unblock is handled from the User Management page.
  $("#upBlockBtn")?.addEventListener("click", () => {
    alert("Use the User Management page to block or unblock this account.");
  });

  // Email sending needs a mail service endpoint.
  const openEmail = () => {
    const email = $("#upEmail");
    if ($("#upEmailRecipient") && email) {
      $("#upEmailRecipient").value = email.textContent.trim();
    }

    open("upEmailModal");
  };

  $("#upSendEmailHeader")?.addEventListener("click", openEmail);
  $("#upSendEmail")?.addEventListener("click", openEmail);

  $("#upEmailForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    alert("Email sending backend route is not available yet.");
  });

  $("#upSendPush")?.addEventListener("click", () => {
    alert("Push notification service is not connected yet.");
  });

  $("#upForceReset")?.addEventListener("click", () => {
    alert("Admin-triggered password reset route is not available yet.");
  });

  $("#upForceResetCommand")?.addEventListener("click", () => {
    alert("Admin-triggered password reset route is not available yet.");
  });

  $("#upTerminateAccount")?.addEventListener("click", () => {
    alert("Account deletion needs a protected backend route.");
  });

  // Export visible profile information.
  $("#upExportDossier")?.addEventListener("click", () => {
    const data = {
      name: $("#upDisplayName")?.textContent.trim() || "",
      email: $("#upEmail")?.textContent.trim() || "",
      phone: $("#upPhone")?.textContent.trim() || "",
      exportedAt: new Date().toISOString(),
    };

    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      })
    );

    const link = document.createElement("a");
    link.href = url;
    link.download = "customer-profile.json";
    link.click();

    URL.revokeObjectURL(url);
  });
});

// Initialize Lucide icons on all admin pages
document.addEventListener("DOMContentLoaded", () => {
  if (window.lucide) {
    window.lucide.createIcons();
  }
});