/* Shared helpers for the category / product / coupon admin pages */
(function () {
  const stack = () => document.getElementById("toastStack");

  window.pwToast = function (message, type) {
    const container = stack();
    if (!container) return;

    const toast = document.createElement("div");
    toast.className = "pw-toast " + (type || "success");
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4500);
  };

  window.pwModal = {
    open(id) { document.getElementById(id)?.classList.add("show"); },
    close(id) { document.getElementById(id)?.classList.remove("show"); },
  };

  document.addEventListener("click", (event) => {
    const closer = event.target.closest("[data-close-modal]");
    if (closer) closer.closest(".um-modal-overlay")?.classList.remove("show");
    if (event.target.classList?.contains("um-modal-overlay")) event.target.classList.remove("show");
  });

  /** JSON request helper. Never swallows errors: failures return {ok:false,message}. */
  
window.pwRequest = async function (url, options) {
  options = options || {};

  const token = document.querySelector('meta[name="csrf-token"]')?.content;

  const headers = Object.assign(
    { Accept: "application/json" },
    options.headers || {}
  );

  if (token) {
    headers["X-CSRF-Token"] = token;
  }

  let body = options.body;

  if (body && !(body instanceof FormData) && typeof body === "object") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }

  try {
    const response = await fetch(url, {
      method: options.method || "GET",
      headers,
      body,
      credentials: "same-origin",
    });

    let data = {};
    try {
      data = await response.json();
    } catch (e) {
      // Non-JSON response
    }

    return {
      ok: response.ok && data.success !== false,
      status: response.status,
      data,
      message: data.message || "",
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: {},
      message: "Network error. Please check your connection and try again.",
    };
  }
};

})();

/* Shared "type DELETE" confirmation modal (views/admin/partials/delete-modal.ejs) */
(function () {
  var modal = document.getElementById("pwDeleteModal");
  if (!modal) return;

  // var typeInput = document.getElementById("pwDeleteType");
  var understand = document.getElementById("pwDeleteUnderstand");
  var confirmBtn = document.getElementById("pwDeleteConfirm");
  var errorBox = document.getElementById("pwDeleteError");
  var altBox = document.getElementById("pwDeleteAlt");
  var altBtn = document.getElementById("pwDeleteAltBtn");
  var current = null;
  var busy = false;

  function refresh() {
    confirmBtn.disabled = busy || !understand.checked;
  }
  // typeInput.addEventListener("input", refresh);
  understand.addEventListener("change", refresh);

  window.pwDeleteModal = {
    open: function (options) {
      current = options;
      busy = false;
      // typeInput.value = "";
      understand.checked = false;
      errorBox.textContent = "";
      document.getElementById("pwDeleteTitle").textContent = options.title || "Delete?";
      document.getElementById("pwDeleteText").textContent = options.text || "";
      confirmBtn.textContent = options.confirmLabel || "Permanently Delete";
      altBox.hidden = !options.alternative;
      if (options.alternative) {
        document.getElementById("pwDeleteAltText").textContent = options.alternative.text;
        altBtn.textContent = options.alternative.label;
      }
      refresh();
      pwModal.open("pwDeleteModal");
      understand.focus();
    },
  };

  confirmBtn.addEventListener("click", async function () {
    if (!current || busy) return;
    busy = true; refresh();
    confirmBtn.textContent = "Deleting...";
    var result = await current.onConfirm("DELETE");
    busy = false;
    confirmBtn.textContent = current.confirmLabel || "Permanently Delete";
    if (result && result.ok) {
      pwModal.close("pwDeleteModal");
    } else {
      errorBox.textContent = (result && result.message) || "Unable to delete. Please try again.";
      refresh();
    }
  });

  altBtn.addEventListener("click", async function () {
    if (!current || !current.alternative) return;
    altBtn.disabled = true;
    var result = await current.alternative.onClick();
    altBtn.disabled = false;
    if (result && result.ok) pwModal.close("pwDeleteModal");
    else errorBox.textContent = (result && result.message) || "Unable to complete that action.";
  });
})();