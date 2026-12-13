(function () {
  const form = document.getElementById("couponForm");
  if (!form) return;

  const $ = (id) => document.getElementById(id);
  const errorBox = $("couponFormError");
  let submitting = false;
  let pendingDelete = null;

  const toLocalInput = (date) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  function dateWindow(isEdit) {
    // datetime-local needs "YYYY-MM-DDTHH:mm" in local time
    $("couponStarts").min = isEdit ? "" : toLocalInput(new Date());
    $("couponExpires").min = toLocalInput(new Date());
  }

  function dateProblem(isEdit) {
    var s = new Date($("couponStarts").value), e = new Date($("couponExpires").value);
    if (Number.isNaN(s.getTime())) return "Choose a start date.";
    if (Number.isNaN(e.getTime())) return "Choose an expiry date.";
    if (!isEdit && s.getTime() < Date.now() - 5 * 60 * 1000) return "Start date cannot be in the past.";
    if (e.getTime() < Date.now()) return "Expiry date must be in the future.";
    if (e <= s) return "Expiry date must be after the start date.";
    if (e.getTime() - s.getTime() > 2 * 365 * 864e5) return "A coupon cannot be valid for more than 2 years.";
    return "";
  }

  function openForm(data) {
    errorBox.hidden = true;
    $("couponId").value = data ? data.id : "";
    $("couponCode").value = data ? data.code : "";
    $("couponDescription").value = data ? data.description : "";
    $("couponType").value = data ? data.type : "percent";
    $("couponValue").value = data ? data.value : "";
    $("couponMin").value = data ? data.min : 0;
    $("couponMax").value = data ? data.max : 0;
    const now = new Date();
    const later = new Date(now.getTime() + 30 * 86400000);
    // stored values are UTC ISO strings (yyyy-MM-ddTHH:mm); convert to local for the input
    $("couponStarts").value = data ? toLocalInput(new Date(data.starts + "Z")) : toLocalInput(now);
    $("couponExpires").value = data ? toLocalInput(new Date(data.expires + "Z")) : toLocalInput(later);
    $("couponActive").checked = data ? data.active === "true" : true;
    $("couponModalTitle").textContent = data ? "Edit Coupon" : "Add Coupon";
    dateWindow(Boolean(data));
    pwModal.open("couponModal");
  }

  $("addCouponButton").addEventListener("click", () => openForm(null));

  document.querySelector(".um-users-table tbody").addEventListener("click", async (event) => {
    const row = event.target.closest("tr[data-id]");
    if (!row) return;

    if (event.target.closest(".edit-coupon")) openForm({ ...row.dataset });

    if (event.target.closest(".toggle-coupon")) {
      const result = await pwRequest(`/admin/coupons/${row.dataset.id}/status`, { method: "PATCH" });
      if (result.ok) { pwToast(result.message, "success"); setTimeout(() => location.reload(), 600); }
      else pwToast(result.message || "Unable to change the coupon.", "error");
    }

    if (event.target.closest(".delete-coupon")) {
      pendingDelete = row.dataset.id;
      $("couponDeleteText").textContent = `Coupon ${row.dataset.code} will be archived and can no longer be used.`;
      pwModal.open("couponDeleteModal");
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    errorBox.hidden = true;

    var isEdit = Boolean($("couponId").value);
    var problem = dateProblem(isEdit);
    if (problem) { errorBox.textContent = problem; errorBox.hidden = false; return; }

    const startsAt = new Date($("couponStarts").value);
    const expiresAt = new Date($("couponExpires").value);

    submitting = true;
    $("couponSubmit").disabled = true;

    const id = $("couponId").value;
    const result = await pwRequest(id ? `/admin/coupons/${id}` : "/admin/coupons", {
      method: id ? "PUT" : "POST",
      body: {
        code: $("couponCode").value.trim(),
        description: $("couponDescription").value.trim(),
        discountType: $("couponType").value,
        discountValue: $("couponValue").value,
        minPurchase: $("couponMin").value || 0,
        maxDiscount: $("couponMax").value || 0,
        startsAt: Number.isNaN(startsAt.getTime()) ? "" : startsAt.toISOString(),
        expiresAt: Number.isNaN(expiresAt.getTime()) ? "" : expiresAt.toISOString(),
        isActive: $("couponActive").checked,
      },
    });

    submitting = false;
    $("couponSubmit").disabled = false;

    if (result.ok) {
      pwModal.close("couponModal");
      pwToast(result.message, "success");
      setTimeout(() => location.reload(), 700);
    } else {
      errorBox.textContent = result.message || "Unable to save the coupon.";
      errorBox.hidden = false;
    }
  });

  $("confirmCouponDelete").addEventListener("click", async () => {
    if (!pendingDelete) return;
    const result = await pwRequest(`/admin/coupons/${pendingDelete}`, { method: "DELETE" });
    pwModal.close("couponDeleteModal");
    if (result.ok) { pwToast(result.message, "success"); setTimeout(() => location.reload(), 700); }
    else pwToast(result.message || "Unable to delete the coupon.", "error");
    pendingDelete = null;
  });
})();