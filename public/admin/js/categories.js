(function () {
  const form = document.getElementById("categoryForm");
  if (!form) return;

  const idInput = document.getElementById("categoryId");
  const nameInput = document.getElementById("categoryName");
  const descInput = document.getElementById("categoryDescription");
  const submitButton = document.getElementById("categorySubmit");
  const formError = document.getElementById("categoryFormError");

  let submitting = false;
  let pendingDeleteId = null;

  // Letters only (plus spaces, & ' - .). Numbers are not allowed.
  function categoryNameProblem(name) {
    if (name.length < 2) return "Category name must be at least 2 characters.";
    if (name.length > 60) return "Category name must be 60 characters or fewer.";
    if (!/^\p{L}[\p{L} &'\-.]*$/u.test(name)) {
      return "Category name can only contain letters, spaces, & and hyphens (no numbers).";
    }
    return "";
  }

  nameInput.addEventListener("input", () => {
    const problem = nameInput.value.trim() ? categoryNameProblem(nameInput.value.trim()) : "";
    form.querySelector('[data-error-for="name"]').textContent = problem;
    nameInput.classList.toggle("invalid", Boolean(problem));
  });

  const clearErrors = () => {
    formError.hidden = true;
    formError.textContent = "";
    form.querySelectorAll("[data-error-for]").forEach((el) => (el.textContent = ""));
    nameInput.classList.remove("invalid");
  };

  const openForm = (category) => {
    clearErrors();
    idInput.value = category ? category.id : "";
    nameInput.value = category ? category.name : "";
    descInput.value = category ? category.description : "";
    document.getElementById("categoryModalTitle").textContent = category ? "Edit Category" : "Add Category";
    document.getElementById("categoryModalEyebrow").textContent = category ? "EDIT CATEGORY" : "NEW CATEGORY";
    pwModal.open("categoryModal");
    nameInput.focus();
  };

  document.getElementById("addCategoryButton")?.addEventListener("click", () => openForm(null));

  const rowData = (row) => ({
    id: row.dataset.id,
    name: row.dataset.name,
    description: row.dataset.description,
    listed: row.dataset.listed === "true",
  });

  document.querySelector(".um-users-table tbody")?.addEventListener("click", async (event) => {
    const row = event.target.closest("tr[data-id]");
    if (!row) return;

    if (event.target.closest(".edit-category")) {
      openForm(rowData(row));
    }

    if (event.target.closest(".toggle-category")) {
      const button = event.target.closest(".toggle-category");
      button.disabled = true;
      const result = await pwRequest(`/admin/categories/${row.dataset.id}/status`, { method: "PATCH" });
      if (result.ok) {
        pwToast(result.message, "success");
        setTimeout(() => location.reload(), 600);
      } else {
        pwToast(result.message || "Unable to change the category status.", "error");
        button.disabled = false;
      }
    }

    if (event.target.closest(".delete-category")) {
      pendingDeleteId = row.dataset.id;
      const productCount = Number(row.dataset.productCount || 0);
      document.getElementById("categoryDeleteText").textContent =
        `“${row.dataset.name}” will be archived and hidden from the store. It is not permanently erased.` +
        (productCount > 0
          ? ` ${productCount} product(s) are in this category and will be hidden from the store until they are moved to another category.`
          : " No products are in this category.");
      pwModal.open("categoryDeleteModal");
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return; // prevent duplicate submissions

    clearErrors();
    const name = nameInput.value.trim();

    var nameError = categoryNameProblem(name);
    if (nameError) {
      form.querySelector('[data-error-for="name"]').textContent = nameError;
      nameInput.classList.add("invalid");
      return;
    }

    submitting = true;
    submitButton.disabled = true;
    submitButton.textContent = "Saving...";

    const id = idInput.value;
    const result = await pwRequest(id ? `/admin/categories/${id}` : "/admin/categories", {
      method: id ? "PUT" : "POST",
      body: {
  name,
  description: descInput.value.trim(),
  isListed: true,
},
    });

    submitting = false;
    submitButton.disabled = false;
    submitButton.textContent = "Save category";

    if (result.ok) {
      pwModal.close("categoryModal");
      pwToast(result.message, "success");
      setTimeout(() => location.reload(), 700);
      return;
    }

    const errors = result.data.errors || {};
    Object.keys(errors).forEach((field) => {
      const target = form.querySelector(`[data-error-for="${field}"]`);
      if (target) target.textContent = errors[field];
    });

    if (!Object.keys(errors).length) {
      formError.textContent = result.message || "Unable to save the category.";
      formError.hidden = false;
    }
  });

  document.getElementById("confirmCategoryDelete")?.addEventListener("click", async (event) => {
    if (!pendingDeleteId) return;
    const button = event.currentTarget;
    button.disabled = true;

    const result = await pwRequest(`/admin/categories/${pendingDeleteId}`, { method: "DELETE" });
    button.disabled = false;
    pwModal.close("categoryDeleteModal");

    if (result.ok) {
      pwToast(result.message, "success");
      setTimeout(() => location.reload(), 900);
    } else {
      pwToast(result.message || "Unable to delete the category.", "error");
    }
    pendingDeleteId = null;
  });
})();