(function () {
  var root = document.getElementById("productDetails");
  if (!root) return;
  var productId = root.dataset.id;

  document.querySelectorAll(".pw-gallery-thumbs img").forEach(function (thumb) {
    thumb.addEventListener("click", function () {
      document.getElementById("detailMainImage").src = thumb.dataset.full;
    });
  });

  document.getElementById("deleteProductBtn").addEventListener("click", function () {
    pwDeleteModal.open({
      title: "Delete Product?",
      text: "“" + root.dataset.name + "” will be removed from your catalogue and customers will no longer be able to purchase it.",
      alternative: {
        text: "Recommended alternative: hide this product instead. It keeps sales data and can be shown again.",
        label: "Hide Product Instead",
        onClick: async function () {
          var r = await pwRequest("/admin/products/" + productId + "/hide", { method: "PATCH" });
          pwToast(r.message || "Done.", r.ok ? "success" : "error");
          if (r.ok) setTimeout(function () { location.reload(); }, 700);
          return r;
        },
      },
      onConfirm: async function (confirmText) {
        var r = await pwRequest("/admin/products/" + productId, { method: "DELETE", body: { confirm: confirmText } });
        if (r.ok) { pwToast(r.message, "success"); setTimeout(function () { location.href = r.data.redirect || "/admin/products"; }, 800); }
        return r;
      },
    });
  });

  document.getElementById("variantTable").addEventListener("click", async function (event) {
    var row = event.target.closest("tr[data-variant]");
    if (!row) return;
    var base = "/admin/products/" + productId + "/variants/" + row.dataset.variant;

    if (event.target.closest(".toggle-variant")) {
      var btn = event.target.closest(".toggle-variant");
      btn.disabled = true;
      var r = await pwRequest(base + "/status", { method: "PATCH" });
      pwToast(r.message || (r.ok ? "Updated." : "Unable to update the variant."), r.ok ? "success" : "error");
      if (r.ok) setTimeout(function () { location.reload(); }, 600); else btn.disabled = false;
    }

    if (event.target.closest(".delete-variant")) {
      pwDeleteModal.open({
        title: "Delete Product Variant?",
        text: "The " + row.dataset.size + " ml variant will be permanently removed from this product. Customers will no longer be able to buy it.",
        alternative: {
          text: "Don't want to permanently delete it? Hide the variant instead.",
          label: "Hide Variant Instead",
          onClick: async function () {
            var h = await pwRequest(base + "/hide", { method: "PATCH" });
            pwToast(h.message || "Done.", h.ok ? "success" : "error");
            if (h.ok) setTimeout(function () { location.reload(); }, 600);
            return h;
          },
        },
        onConfirm: async function (confirmText) {
          var d = await pwRequest(base, { method: "DELETE", body: { confirm: confirmText } });
          if (d.ok) { pwToast(d.message, "success"); setTimeout(function () { location.reload(); }, 700); }
          return d;
        },
      });
    }
  });
})();