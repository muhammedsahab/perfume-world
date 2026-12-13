
(() => {
  "use strict";

  const page = document.getElementById("orderPage");

  if (!page) return;

  const orderId = page.dataset.id;
  const messageBox = document.getElementById("orderMessage");

  const getCsrfToken = () => {
    return (
      document.querySelector('meta[name="csrf-token"]')?.content ||
      document.querySelector('input[name="_csrf"]')?.value ||
      ""
    );
  };

  const showMessage = (message, type = "success") => {
    if (!messageBox) return;

    messageBox.textContent = message;
    messageBox.className = `otp-inline-message pw-notice pw-notice-${type}`;
    messageBox.hidden = false;

    messageBox.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  };

  const request = async (url, body = {}) => {
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    const csrf = getCsrfToken();

    if (csrf) {
      headers["X-CSRF-Token"] = csrf;
    }

    const response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify(body),
    });

    let result;

    try {
      result = await response.json();
    } catch {
      throw new Error("Unexpected server response. Please try again.");
    }

    if (!response.ok || !result.success) {
      throw new Error(
        result.message || result.error || "Something went wrong."
      );
    }

    return result;
  };

  /* ---------- Designed confirmation modal (replaces window.confirm/prompt) ----------
     Resolves with the reason text ("" when no reason field) on confirm,
     or null when cancelled/closed. */
  const confirmModal = document.getElementById("orderConfirmModal");
  const confirmBox = document.getElementById("pwConfirmBox");
  let confirmResolver = null;

  const settleConfirm = (value) => {
    if (!confirmResolver) return;
    const resolve = confirmResolver;
    confirmResolver = null;
    if (confirmModal) confirmModal.hidden = true;
    resolve(value);
  };

  const openConfirm = ({
    title,
    message,
    confirmText = "Yes, continue",
    cancelText = "Keep order",
    danger = false,
    reasonLabel = null,
    reasonPlaceholder = "",
  } = {}) => {
    if (!confirmModal) return Promise.resolve(window.confirm(message) ? "" : null);

    document.getElementById("pwConfirmTitle").textContent = title || "Are you sure?";
    document.getElementById("pwConfirmText").textContent = message || "";
    confirmBox.classList.toggle("danger", danger);

    const okBtn = document.getElementById("pwConfirmOk");
    okBtn.textContent = confirmText;
    okBtn.classList.toggle("danger", danger);
    document.getElementById("pwConfirmCancel").textContent = cancelText;

    const field = document.getElementById("pwConfirmField");
    const reasonInput = document.getElementById("pwConfirmReason");
    field.hidden = !reasonLabel;
    document.getElementById("pwConfirmReasonLabel").textContent = reasonLabel || "";
    reasonInput.value = "";
    reasonInput.placeholder = reasonPlaceholder;

    confirmModal.hidden = false;
    (reasonLabel ? reasonInput : okBtn).focus();

    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  };

  document.getElementById("pwConfirmOk")?.addEventListener("click", () => {
    const reasonInput = document.getElementById("pwConfirmReason");
    settleConfirm(reasonInput && !document.getElementById("pwConfirmField").hidden ? reasonInput.value.trim() : "");
  });
  document.getElementById("pwConfirmCancel")?.addEventListener("click", () => settleConfirm(null));
  document.getElementById("pwConfirmClose")?.addEventListener("click", () => settleConfirm(null));
  confirmModal?.addEventListener("click", (event) => {
    if (event.target === confirmModal) settleConfirm(null);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && confirmModal && !confirmModal.hidden) settleConfirm(null);
  });

  // FULL ORDER CANCELLATION
  const cancelButton = document.getElementById("cancelOrderBtn");
  const cancelBox = document.getElementById("cancelReasonBox");
  const confirmCancelButton = document.getElementById("confirmCancelBtn");

  cancelButton?.addEventListener("click", () => {
    if (cancelBox) {
      cancelBox.hidden = !cancelBox.hidden;
      cancelBox.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  });

  confirmCancelButton?.addEventListener("click", async () => {
    const reason =
      document.getElementById("cancelReason")?.value.trim() || "";

    const confirmed = await openConfirm({
      title: "Cancel this order?",
      message: "This order will be cancelled and its items will go back in stock. This cannot be undone.",
      confirmText: "Yes, cancel order",
      cancelText: "Keep order",
      danger: true,
    });
    if (confirmed === null) return;

    confirmCancelButton.disabled = true;
    const origText = confirmCancelButton.innerHTML;
    confirmCancelButton.textContent = "CANCELLING...";

    try {
      const result = await request(
        `/orders/${encodeURIComponent(orderId)}/cancel`,
        { reason }
      );

      showMessage(result.message || "Order cancelled successfully.");

      window.setTimeout(() => {
        window.location.reload();
      }, 900);
    } catch (error) {
      showMessage(error.message, "error");
      confirmCancelButton.disabled = false;
      confirmCancelButton.innerHTML = origText;
    }
  });

  // INDIVIDUAL ITEM CANCELLATION
  document.querySelectorAll(".pw-cancel-item").forEach((button) => {
    button.addEventListener("click", async () => {
      const itemIndex = button.dataset.itemIndex;

      if (!Number.isInteger(Number(itemIndex))) {
        showMessage("Invalid order item.", "error");
        return;
      }

      const reason = await openConfirm({
        title: "Cancel this item?",
        message: "Only this product will be removed from your order and go back in stock. Your other items stay unchanged, and the total is recalculated.",
        confirmText: "Yes, cancel item",
        cancelText: "Keep item",
        danger: true,
        reasonLabel: "Cancellation reason (optional)",
        reasonPlaceholder: "Tell us why (optional)",
      });

      if (reason === null) return;

      if (reason.length > 300) {
        showMessage("Reason must be 300 characters or fewer.", "error");
        return;
      }

      button.disabled = true;
      const origItemText = button.innerHTML;
      button.textContent = "CANCELLING...";

      try {
        const result = await request(
          `/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemIndex)}/cancel`,
          { reason: reason.trim() }
        );

        showMessage(
          result.message || "Product cancelled successfully."
        );

        window.setTimeout(() => {
          window.location.reload();
        }, 900);
      } catch (error) {
        showMessage(error.message, "error");
        button.disabled = false;
        button.innerHTML = origItemText;
      }
    });
  });

  // RETURN REQUEST
  const showReturnButton = document.getElementById("showReturnBtn");
  const returnBox = document.getElementById("returnBox");
  const submitReturnButton = document.getElementById("submitReturnBtn");

  showReturnButton?.addEventListener("click", () => {
    if (!returnBox) return;

    returnBox.hidden = !returnBox.hidden;

    returnBox.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  });

  submitReturnButton?.addEventListener("click", async () => {
    const reason =
      document.getElementById("returnReason")?.value.trim() || "";

    if (reason.length < 10) {
      showMessage(
        "Please enter a return reason with at least 10 characters.",
        "error"
      );
      return;
    }

    if (reason.length > 300) {
      showMessage(
        "Return reason must be 300 characters or fewer.",
        "error"
      );
      return;
    }

    const confirmed = await openConfirm({
      title: "Submit return request?",
      message: "Our team will review your request. Please keep the item safe until the return is approved.",
      confirmText: "Submit request",
      cancelText: "Keep order",
      danger: false,
    });
    if (confirmed === null) return;

    submitReturnButton.disabled = true;
    const origRetText = submitReturnButton.innerHTML;
    submitReturnButton.textContent = "SUBMITTING...";

    try {
      const result = await request(
        `/orders/${encodeURIComponent(orderId)}/return`,
        { reason }
      );

      showMessage(
        result.message || "Return request submitted successfully."
      );

      window.setTimeout(() => {
        window.location.reload();
      }, 900);
    } catch (error) {
      showMessage(error.message, "error");
      submitReturnButton.disabled = false;
      submitReturnButton.innerHTML = origRetText;
    }
  });
})();
