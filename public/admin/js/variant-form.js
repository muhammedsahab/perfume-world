(function () {
  "use strict";
  var form = document.getElementById("variantForm");
  if (!form) return;

  var editing = form.dataset.mode === "edit";
  var $ = function (id) { return document.getElementById(id); };
  var num = function (id) { var v = $(id).value.trim(); return v === "" ? null : Number(v); };

  function setError(field, message) {
    var box = form.querySelector('[data-error-for="' + field + '"]');
    if (box) box.textContent = message || "";
    if ($(field)) $(field).classList.toggle("invalid", Boolean(message));
  }

  var rules = {
    size: function () {
      var n = num("size");
      if (n === null) return "Choose a volume.";
      if (!Number.isInteger(n) || n < 1 || n > 5000) return "Volume must be a whole number between 1 and 5000 ml.";
    },
    price: function () {
      var n = num("price");
      if (n === null) return "Regular price is required.";
      if (Number.isNaN(n) || n < 1) return "Regular price must be at least ₹1.";
      if (n > 10000000) return "Regular price is too large.";
    },
    salePrice: function () {
      var n = num("salePrice"), p = num("price");
      if (n === null) return;
      if (Number.isNaN(n) || n < 1) return "Sale price must be at least ₹1.";
      if (p !== null && n >= p) return "Sale price must be lower than the regular price.";
    },
    costPrice: function () {
      var n = num("costPrice"), p = num("price");
      if (n === null) return;
      if (Number.isNaN(n) || n < 0) return "Cost price cannot be negative.";
      if (p !== null && n > p) return "Cost price cannot be higher than the regular price.";
    },
    stock: function () {
      var n = num("stock");
      if (n === null) return "Enter the available stock.";
      if (!Number.isInteger(n) || n < 0) return "Stock must be a whole number (0 or more).";
    },
    lowStockThreshold: function () {
      var n = num("lowStockThreshold");
      if (n !== null && (!Number.isInteger(n) || n < 0)) return "Low stock level must be a whole number (0 or more).";
    },
  };

  function validate(id) { var m = rules[id](); setError(id, m || ""); return !m; }
  Object.keys(rules).forEach(function (id) {
    $(id).addEventListener("blur", function () { validate(id); });
    $(id).addEventListener("input", function () { if ($(id).classList.contains("invalid")) validate(id); refresh(); });
  });

  function refresh() {
    var price = num("price"), sale = num("salePrice"), cost = num("costPrice") || 0;
    var shown = sale && price && sale < price ? sale : price;
    $("previewPrice").textContent = shown ? "₹" + Number(shown).toLocaleString("en-IN") : "—";
    $("previewSize").textContent = num("size") ? num("size") + " ml" : "";
    if (shown && shown > 0) {
      var profit = shown - cost;
      $("marginPct").textContent = Math.round((profit / shown) * 1000) / 10 + "%";
      $("marginAmount").textContent = "₹" + profit.toLocaleString("en-IN", { maximumFractionDigits: 2 });
    } else { $("marginPct").textContent = "—"; $("marginAmount").textContent = "—"; }
  }

  var chips = document.querySelectorAll("#volumeChips .pw-chip");
  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      var input = chip.querySelector("input");
      chips.forEach(function (c) { c.classList.remove("selected"); });
      chip.classList.add("selected");
      if (input.value === "custom") { $("size").hidden = false; $("size").value = ""; $("size").focus(); }
      else { $("size").hidden = true; $("size").value = input.value; }
      validate("size"); refresh();
    });
  });

  var submitting = false;
  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (submitting) return;
    $("variantFormError").hidden = true;

    var bad = null;
    Object.keys(rules).forEach(function (id) { if (!validate(id) && !bad) bad = $(id); });
    if (bad) {
      bad.scrollIntoView({ behavior: "smooth", block: "center" }); bad.focus();
      $("variantFormError").textContent = "Please fix the highlighted fields before saving.";
      $("variantFormError").hidden = false;
      return;
    }

    submitting = true;
    $("variantSubmit").disabled = true;
    var label = $("variantSubmit").textContent;
    $("variantSubmit").textContent = "Saving...";

    var base = "/admin/products/" + form.dataset.product + "/variants";
    var result = await pwRequest(editing ? base + "/" + form.dataset.variant : base, {
      method: editing ? "PUT" : "POST",
      body: {
        size: $("size").value, price: $("price").value, salePrice: $("salePrice").value, costPrice: $("costPrice").value,
        stock: $("stock").value, lowStockThreshold: $("lowStockThreshold").value, isAvailable: $("isAvailable").checked,
      },
    });

    if (result.ok) {
      pwToast(result.message, "success");
      setTimeout(function () { location.href = result.data.redirect; }, 700);
      return;
    }

    submitting = false;
    $("variantSubmit").disabled = false;
    $("variantSubmit").textContent = label;
    (result.data.errors || []).forEach(function (e) { setError(e.field, e.message); });
    $("variantFormError").textContent = result.message || "Unable to save the variant.";
    $("variantFormError").hidden = false;
  });

  refresh();
})();