(function () {
  var root = document.getElementById("adminOrder");
  var button = document.getElementById("updateStatus");
  if (!root || !button) return;

  /* Designed confirmation modal (replaces window.confirm) */
  var confirmResolver = null;
  function settleConfirm(value) {
    if (!confirmResolver) return;
    var resolve = confirmResolver;
    confirmResolver = null;
    window.pwModal?.close("orderConfirmModal");
    resolve(value);
  }
  function openConfirm(title, text, okText) {
    var modal = document.getElementById("orderConfirmModal");
    if (!modal || !window.pwModal) return Promise.resolve(window.confirm(text));
    document.getElementById("orderConfirmTitle").textContent = title;
    document.getElementById("orderConfirmText").textContent = text;
    document.getElementById("orderConfirmOk").textContent = okText || "Yes, continue";
    window.pwModal.open("orderConfirmModal");
    document.getElementById("orderConfirmOk").focus();
    return new Promise(function (resolve) { confirmResolver = resolve; });
  }
  document.getElementById("orderConfirmOk")?.addEventListener("click", function () { settleConfirm(true); });
  document.getElementById("orderConfirmCancel")?.addEventListener("click", function () { settleConfirm(false); });
  document.getElementById("orderConfirmClose")?.addEventListener("click", function () { settleConfirm(false); });
  document.getElementById("orderConfirmModal")?.addEventListener("click", function (event) {
    if (event.target.id === "orderConfirmModal") settleConfirm(false);
  });

  var busy = false;
  button.addEventListener("click", async function () {
    if (busy) return;
    var status = document.getElementById("newStatus").value;
    if (status === "cancelled" || status === "returned") {
      var confirmed = await openConfirm(
        status === "cancelled" ? "Cancel this order?" : "Approve this return?",
        status === "cancelled"
          ? "The active items in this order will go back in stock. This cannot be undone."
          : "The returned items will go back in stock. This cannot be undone.",
        status === "cancelled" ? "Yes, cancel order" : "Yes, approve return"
      );
      if (!confirmed) return;
    }
    busy = true;
    button.disabled = true;
    var origText = button.textContent;
    button.textContent = "Updating...";
    document.getElementById("statusError").textContent = "";
    var r = await pwRequest("/admin/orders/" + root.dataset.id + "/status", {
      method: "POST",
      body: { status: status, note: document.getElementById("statusNote").value },
    });
    if (r.ok) {
      pwToast(r.message, "success");
      setTimeout(function () { location.reload(); }, 700);
    } else {
      var err = r.message || "Unable to update the order.";
      document.getElementById("statusError").textContent = err;
      pwToast(err, "error");
      busy = false;
      button.disabled = false;
      button.textContent = origText;
    }
  });
})();
