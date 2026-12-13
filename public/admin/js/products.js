(function () {
  var table = document.querySelector(".um-users-table tbody");
  if (!table) return;

  table.addEventListener("click", async function (event) {
    var row = event.target.closest("tr[data-id]");
    if (!row) return;
    var id = row.dataset.id;

    if (event.target.closest(".toggle-product")) {
      var button = event.target.closest(".toggle-product");
      button.disabled = true;
      var result = await pwRequest("/admin/products/" + id + "/status", { method: "PATCH" });
      if (result.ok) {
        pwToast(result.message, "success");
        setTimeout(function () { location.reload(); }, 600);
      } else {
        pwToast(result.message || "Unable to change the product status.", "error");
        button.disabled = false;
      }
    }

    if (event.target.closest(".delete-product")) {
      pwDeleteModal.open({
        title: "Delete Product?",
        text: "“" + row.dataset.name + "” will be removed from your catalogue and customers will no longer be able to purchase it. Past orders keep their history.",
        alternative: {
          text: "Recommended alternative: hide this product instead. It keeps sales data and can be shown again.",
          label: "Hide Product Instead",
          onClick: async function () {
            var r = await pwRequest("/admin/products/" + id + "/hide", { method: "PATCH" });
            pwToast(r.message || (r.ok ? "Product hidden." : "Unable to hide the product."), r.ok ? "success" : "error");
            if (r.ok) setTimeout(function () { location.reload(); }, 700);
            return r;
          },
        },
        onConfirm: async function (confirmText) {
          var r = await pwRequest("/admin/products/" + id, { method: "DELETE", body: { confirm: confirmText } });
          if (r.ok) { pwToast(r.message, "success"); setTimeout(function () { location.reload(); }, 800); }
          return r;
        },
      });
    }
  });
})();