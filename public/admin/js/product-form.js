(function () {
  "use strict";
  var form = document.getElementById("productForm");
  if (!form) return;

  var MIN_IMAGES = Number(form.dataset.minImages);
  var MAX_IMAGES = Number(form.dataset.maxImages);
  var MAX_BYTES = 5 * 1024 * 1024;
  var MIN_DIM = 300;
  var OUTPUT_SIZE = 1000;
  var ALLOWED = ["image/jpeg", "image/png", "image/webp"];

  var editing = form.dataset.mode === "edit";
  var existing = JSON.parse(document.getElementById("existingImages").textContent || "[]");

  var $ = function (id) { return document.getElementById(id); };
  var val = function (id) { return ($(id) ? $(id).value : "").trim(); };

  /* ====================================================
     FIELD VALIDATION (mirrors the server rules)
  ==================================================== */
  function setError(field, message) {
    var box = form.querySelector('[data-error-for="' + field + '"]');
    if (box) box.textContent = message || "";
    var input = $(field);
    if (input && input.classList) input.classList.toggle("invalid", Boolean(message));
  }
  function clearErrors() {
    form.querySelectorAll("[data-error-for]").forEach(function (el) { el.textContent = ""; });
    form.querySelectorAll(".invalid").forEach(function (el) { el.classList.remove("invalid"); });
    $("productFormError").hidden = true;
    $("imageErrors").innerHTML = "";
  }

  var hasLetter = function (s) { return /\p{L}/u.test(s); };
  var num = function (id) { var v = val(id); return v === "" ? null : Number(v); };

  var rules = {
    name: function (v) {
      if (!v) return "Product name is required.";
      if (v.length < 2) return "Product name must be at least 2 characters.";
      if (v.length > 120) return "Product name must be 120 characters or fewer.";
      if (!hasLetter(v)) return "Product name must contain letters.";
      if (/[<>{}]/.test(v)) return "Product name contains characters that are not allowed.";
    },
    brand: function (v) {
      if (!v) return "Brand is required.";
      if (v.length < 2) return "Brand must be at least 2 characters.";
      if (!hasLetter(v)) return "Brand must contain letters.";
      if (/[<>{}]/.test(v)) return "Brand contains characters that are not allowed.";
    },
    category: function (v) { if (!v || v === "__new__") return "Select a category."; },
    shortDescription: function (v) {
      if (v.length < 10) return "Short description must be at least 10 characters.";
      if (v.length > 200) return "Short description must be 200 characters or fewer.";
    },
    description: function (v) {
      if (v.length < 20) return "Full description must be at least 20 characters.";
      if (v.length > 3000) return "Full description must be 3000 characters or fewer.";
    },
    concentration: function (v) { if (!v) return "Select a concentration."; },
    highlights: function (v) {
      var lines = v.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      if (lines.length > 8) return "Add at most 8 highlights.";
      if (lines.some(function (l) { return l.length > 120; })) return "Each highlight must be 120 characters or fewer.";
    },
    taxRate: function () {
      var n = num("taxRate");
      if (n !== null && (Number.isNaN(n) || n < 0 || n > 100)) return "Tax rate must be between 0 and 100.";
    },
  };

  if (!editing) {
    rules.size = function () {
      var n = num("size");
      if (n === null) return "Choose a volume.";
      if (!Number.isInteger(n) || n < 1 || n > 5000) return "Volume must be a whole number between 1 and 5000 ml.";
    };
    rules.price = function () {
      var n = num("price");
      if (n === null) return "Regular price is required.";
      if (Number.isNaN(n) || n < 1) return "Regular price must be at least ₹1.";
      if (n > 10000000) return "Regular price is too large.";
    };
    rules.salePrice = function () {
      var n = num("salePrice"), p = num("price");
      if (n === null) return;
      if (Number.isNaN(n) || n < 1) return "Sale price must be at least ₹1.";
      if (p !== null && n >= p) return "Sale price must be lower than the regular price.";
    };
    rules.costPrice = function () {
      var n = num("costPrice"), p = num("price");
      if (n === null) return;
      if (Number.isNaN(n) || n < 0) return "Cost price cannot be negative.";
      if (p !== null && n > p) return "Cost price cannot be higher than the regular price.";
    };
    rules.stock = function () {
      var n = num("stock");
      if (n === null) return "Enter the stock on hand.";
      if (!Number.isInteger(n) || n < 0) return "Stock must be a whole number (0 or more).";
    };
    rules.lowStockThreshold = function () {
      var n = num("lowStockThreshold");
      if (n !== null && (!Number.isInteger(n) || n < 0)) return "Low stock level must be a whole number (0 or more).";
    };
  }

  function validateField(id) {
    if (!rules[id]) return true;
    var message = rules[id](val(id));
    setError(id, message || "");
    return !message;
  }

  Object.keys(rules).forEach(function (id) {
    var el = $(id);
    if (!el) return;
    el.addEventListener("blur", function () { validateField(id); });
    el.addEventListener("input", function () { if (el.classList.contains("invalid")) validateField(id); });
    el.addEventListener("change", function () { validateField(id); });
  });

  /* ====================================================
     LIVE: slug, preview card, profit margin
  ==================================================== */
  function slugify(s) { return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }

  function updatePreview() {
    if (!editing || !$("slug").value) $("slug").value = slugify(val("name"));
    else if (editing) $("slug").value = slugify(val("name"));
    $("previewName").textContent = val("name") || "Product name";
    $("previewBrand").textContent = (val("brand") || "BRAND").toUpperCase();

    var price = num("price"), sale = num("salePrice");
    if (!editing) {
      var shown = sale && price && sale < price ? sale : price;
      $("previewPrice").textContent = shown ? "₹" + Number(shown).toLocaleString("en-IN") : "—";
      var cost = num("costPrice") || 0;
      if (shown && shown > 0) {
        var profit = shown - cost;
        $("marginPct").textContent = Math.round((profit / shown) * 1000) / 10 + "%";
        $("marginAmount").textContent = "₹" + profit.toLocaleString("en-IN", { maximumFractionDigits: 2 });
      } else {
        $("marginPct").textContent = "—"; $("marginAmount").textContent = "—";
      }
    } else {
      $("previewPrice").textContent = "";
    }
  }
  ["name", "brand", "price", "salePrice", "costPrice"].forEach(function (id) {
    if ($(id)) $(id).addEventListener("input", updatePreview);
  });

  /* volume chips (create only) */
  var chips = document.querySelectorAll("#volumeChips .pw-chip");
  chips.forEach(function (chip) {
    chip.addEventListener("click", function () {
      var input = chip.querySelector("input");
      chips.forEach(function (c) { c.classList.remove("selected"); });
      chip.classList.add("selected");
      if (input.value === "custom") {
        $("size").hidden = false; $("size").value = ""; $("size").focus();
      } else {
        $("size").hidden = true; $("size").value = input.value;
      }
      validateField("size");
    });
  });
  if ($("size")) $("size").addEventListener("input", function () { validateField("size"); });

  /* ====================================================
     CATEGORY: add a new one without leaving the page
  ==================================================== */
  var categorySelect = $("category");
  var lastCategory = categorySelect.value;
  categorySelect.addEventListener("focus", function () { lastCategory = categorySelect.value === "__new__" ? lastCategory : categorySelect.value; });
  categorySelect.addEventListener("change", function () {
    if (categorySelect.value === "__new__") {
      $("newCategoryName").value = ""; $("newCategoryDescription").value = "";
      $("newCategoryNameError").textContent = ""; $("newCategoryError").hidden = true;
      pwModal.open("newCategoryModal");
      $("newCategoryName").focus();
    }
  });
  $("cancelNewCategory").addEventListener("click", function () { categorySelect.value = lastCategory || ""; });
  document.getElementById("newCategoryModal").addEventListener("click", function (e) {
    if (e.target.hasAttribute("data-close-modal") || e.target.classList.contains("um-modal-overlay") || e.target.classList.contains("um-modal-close")) {
      if (categorySelect.value === "__new__") categorySelect.value = lastCategory || "";
    }
  });

  var savingCategory = false;
  $("saveNewCategory").addEventListener("click", async function () {
    if (savingCategory) return;
    var name = val("newCategoryName");
    $("newCategoryNameError").textContent = "";
    $("newCategoryError").hidden = true;

    if (name.length < 2) { $("newCategoryNameError").textContent = "Category name must be at least 2 characters."; return; }
    if (!/^\p{L}[\p{L} &'\-.]*$/u.test(name)) { $("newCategoryNameError").textContent = "Category name can only contain letters, spaces, & and hyphens (no numbers)."; return; }

    savingCategory = true; this.disabled = true;
    var result = await pwRequest("/admin/categories", { method: "POST", body: { name: name, description: val("newCategoryDescription"), isListed: true } });
    savingCategory = false; this.disabled = false;

    if (result.ok) {
      var option = document.createElement("option");
      option.value = result.data.category._id;
      option.textContent = result.data.category.name;
      categorySelect.insertBefore(option, categorySelect.querySelector('option[value="__new__"]'));
      categorySelect.value = option.value;
      lastCategory = option.value;
      setError("category", "");
      pwModal.close("newCategoryModal");
      pwToast("Category “" + result.data.category.name + "” added.", "success");
    } else {
      var errors = result.data.errors || {};
      if (errors.name) $("newCategoryNameError").textContent = errors.name;
      else { $("newCategoryError").textContent = result.message || "Unable to add the category."; $("newCategoryError").hidden = false; }
    }
  });

  /* ====================================================
     FRAGRANCE FAMILY: Customize modal inside this form.
     Add / rename / delete families without leaving the page; the
     dropdown is kept in sync live and the current selection is
     preserved across open/close.
  ==================================================== */
  var familySelect = $("fragranceFamily");
  if (familySelect) {
    var familyListEl = $("familyList");
    var familyErrorEl = $("manageFamiliesError");
    var familyAddRow = $("familyAddRow");
    var familyBusy = false;

    function showFamilyError(message) {
      familyErrorEl.textContent = message || "";
      familyErrorEl.hidden = !message;
    }

    function familyNameProblem(name) {
      if (name.length < 2) return "Fragrance family name must be at least 2 characters.";
      if (name.length > 40) return "Fragrance family name must be 40 characters or fewer.";
      if (!/^\p{L}[\p{L} &'\-.]*$/u.test(name)) return "Fragrance family name can only contain letters, spaces, &, hyphens and dots (no numbers).";
      return "";
    }

    function syncFamilySelect(families) {
      var current = familySelect.value;
      var names = families.map(function (f) { return f.name; });
      // Keep a legacy/current value that is not in the collection (edit form)
      var keepLegacy = current && !names.includes(current);
      familySelect.innerHTML = "";
      var blank = document.createElement("option");
      blank.value = "";
      blank.textContent = "Not specified";
      familySelect.appendChild(blank);
      names.concat(keepLegacy ? [current] : []).forEach(function (name) {
        var option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        familySelect.appendChild(option);
      });
      familySelect.value = names.includes(current) || keepLegacy ? current : "";
    }

    function renderFamilyRows(families) {
      familyListEl.innerHTML = "";
      families.forEach(function (family) {
        var li = document.createElement("li");
        li.dataset.id = family._id;
        li.dataset.name = family.name;

        var nameSpan = document.createElement("span");
        nameSpan.className = "pw-family-name";
        nameSpan.textContent = family.name;
        li.appendChild(nameSpan);

        if (family.productCount > 0) {
          var countSpan = document.createElement("span");
          countSpan.className = "pw-family-count";
          countSpan.textContent = family.productCount + " product(s)";
          li.appendChild(countSpan);
        }

        var actions = document.createElement("span");
        actions.className = "pw-family-actions";

        var editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "pw-family-edit";
        editBtn.textContent = "Edit";
        editBtn.addEventListener("click", function () { startEditFamily(li, family); });

        var deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "danger pw-family-delete";
        deleteBtn.textContent = "Delete";
        deleteBtn.addEventListener("click", function () { startDeleteFamily(li, family); });

        actions.appendChild(editBtn);
        actions.appendChild(deleteBtn);
        li.appendChild(actions);
        familyListEl.appendChild(li);
      });
      if (!families.length) {
        var empty = document.createElement("li");
        empty.textContent = "No fragrance families yet.";
        familyListEl.appendChild(empty);
      }
    }

    async function loadFamilies() {
      var result = await pwRequest("/admin/fragrance-families");
      if (!result.ok) {
        showFamilyError(result.message || "Unable to load fragrance families.");
        return null;
      }
      renderFamilyRows(result.data.families || []);
      syncFamilySelect(result.data.families || []);
      return result.data.families || [];
    }

    function startEditFamily(li, family) {
      showFamilyError("");
      li.innerHTML = "";
      var input = document.createElement("input");
      input.type = "text";
      input.maxLength = 40;
      input.value = family.name;
      li.appendChild(input);

      var saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.textContent = "Save";
      saveBtn.addEventListener("click", async function () {
        if (familyBusy) return;
        var name = input.value.trim();
        var problem = familyNameProblem(name);
        if (problem) { showFamilyError(problem); return; }
        familyBusy = true; saveBtn.disabled = true;
        var result = await pwRequest("/admin/fragrance-families/" + family._id, { method: "PUT", body: { name: name } });
        familyBusy = false; saveBtn.disabled = false;
        if (result.ok) {
          showFamilyError("");
          var wasSelected = familySelect.value === family.name;
          pwToast(result.message || "Fragrance family renamed.", "success");
          await loadFamilies();
          if (wasSelected) familySelect.value = result.data.family.name;
        } else {
          showFamilyError(result.data.errors?.name || result.message || "Unable to rename this fragrance family.");
        }
      });

      var cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", function () { loadFamilies(); });

      li.appendChild(saveBtn);
      li.appendChild(cancelBtn);
      input.focus();
      input.select();
    }

    function startDeleteFamily(li, family) {
      showFamilyError("");
      li.innerHTML = "";
      var text = document.createElement("span");
      text.className = "pw-family-confirm-text";
      text.textContent = "Delete “" + family.name + "” permanently?";
      li.appendChild(text);

      var yesBtn = document.createElement("button");
      yesBtn.type = "button";
      yesBtn.className = "danger";
      yesBtn.textContent = "Yes, delete";
      yesBtn.addEventListener("click", async function () {
        if (familyBusy) return;
        familyBusy = true; yesBtn.disabled = true;
        var result = await pwRequest("/admin/fragrance-families/" + family._id, { method: "DELETE" });
        familyBusy = false; yesBtn.disabled = false;
        if (result.ok) {
          if (familySelect.value === family.name) familySelect.value = "";
          pwToast(result.message || "Fragrance family deleted.", "success");
          await loadFamilies();
        } else {
          showFamilyError(result.message || "Unable to delete this fragrance family.");
          await loadFamilies();
        }
      });

      var noBtn = document.createElement("button");
      noBtn.type = "button";
      noBtn.textContent = "Keep";
      noBtn.addEventListener("click", function () { loadFamilies(); });

      li.appendChild(yesBtn);
      li.appendChild(noBtn);
    }

    $("customizeFamilyBtn")?.addEventListener("click", async function () {
      showFamilyError("");
      familyAddRow.hidden = true;
      pwModal.open("manageFamiliesModal");
      await loadFamilies();
    });

    $("showAddFamily")?.addEventListener("click", function () {
      showFamilyError("");
      familyAddRow.hidden = false;
      $("newFamilyName").value = "";
      $("newFamilyName").focus();
    });

    $("cancelNewFamily")?.addEventListener("click", function () {
      familyAddRow.hidden = true;
    });

    $("saveNewFamily")?.addEventListener("click", async function () {
      if (familyBusy) return;
      var name = $("newFamilyName").value.trim();
      var problem = familyNameProblem(name);
      if (problem) { showFamilyError(problem); return; }
      familyBusy = true; this.disabled = true;
      var result = await pwRequest("/admin/fragrance-families", { method: "POST", body: { name: name } });
      familyBusy = false; this.disabled = false;
      if (result.ok) {
        showFamilyError("");
        familyAddRow.hidden = true;
        setError("fragranceFamily", "");
        await loadFamilies();
        familySelect.value = result.data.family.name;
        pwToast("Fragrance family “" + result.data.family.name + "” added.", "success");
      } else {
        showFamilyError(result.data.errors?.name || result.message || "Unable to add this fragrance family.");
      }
    });
  }

  /* ====================================================
     IMAGES: preview, validation messages, crop, replace, remove
  ==================================================== */
  var grid = $("imageGrid");
  var removed = new Set();
  var replacements = new Map();
  var added = [];

  function totalImages() { return existing.filter(function (i) { return !removed.has(i.url); }).length + added.length; }
  function revoke(item) { if (item && item.preview) URL.revokeObjectURL(item.preview); }

  function imageProblem(message) {
    var div = document.createElement("div");
    div.textContent = message;
    $("imageErrors").appendChild(div);
    pwToast(message, "error");
  }

  function tile(opts) {
    var el = document.createElement("div");
    el.className = "pw-image-tile" + (opts.isNew ? " is-new" : "");
    var img = document.createElement("img");
    img.src = opts.src; img.alt = "Product image";
    el.appendChild(img);
    var bar = document.createElement("div");
    bar.className = "pw-tile-actions";
    opts.actions.forEach(function (a) {
      var b = document.createElement("button");
      b.type = "button"; b.textContent = a[0];
      b.addEventListener("click", a[1]);
      bar.appendChild(b);
    });
    el.appendChild(bar);
    return el;
  }

  function renderImages() {
    grid.innerHTML = "";
    existing.forEach(function (image) {
      if (removed.has(image.url)) return;
      var rep = replacements.get(image.url);
      grid.appendChild(tile({
        src: rep ? rep.preview : (image.thumbUrl || image.url), isNew: Boolean(rep),
        actions: [["Replace", function () { startReplace(image.url); }], ["Remove", function () {
          revoke(replacements.get(image.url)); replacements.delete(image.url); removed.add(image.url); renderImages();
        }]],
      }));
    });
    added.forEach(function (item, index) {
      grid.appendChild(tile({
        src: item.preview, isNew: true,
        actions: [["Remove", function () { revoke(item); added.splice(index, 1); renderImages(); }]],
      }));
    });
    var first = grid.querySelector(".pw-image-tile");
    if (first) { var badge = document.createElement("span"); badge.className = "pw-tile-badge"; badge.textContent = "Main"; first.appendChild(badge); }

    var n = totalImages();
    $("imageCounter").textContent = n + " image" + (n === 1 ? "" : "s") + " (minimum " + MIN_IMAGES + ", maximum " + MAX_IMAGES + ")";
    var firstSrc = grid.querySelector("img");
    $("previewImage").src = firstSrc ? firstSrc.src : "";
  }

  function loadImage(url) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error("could not be read as an image")); };
      img.src = url;
    });
  }

  // Shows a clear message for every rejected file
  async function checkFile(file) {
    if (ALLOWED.indexOf(file.type) === -1) return '"' + file.name + '" is not allowed. Only JPG, PNG and WEBP images can be uploaded.';
    if (file.size > MAX_BYTES) return '"' + file.name + '" is ' + (file.size / 1024 / 1024).toFixed(1) + " MB. Each image must be 5 MB or smaller.";
    var url = URL.createObjectURL(file);
    try {
      var img = await loadImage(url);
      if (img.naturalWidth < MIN_DIM || img.naturalHeight < MIN_DIM) {
        return '"' + file.name + '" is too small (' + img.naturalWidth + "×" + img.naturalHeight + "). Minimum is " + MIN_DIM + "×" + MIN_DIM + " pixels.";
      }
    } catch (e) {
      return '"' + file.name + '" is not a valid image file.';
    } finally { URL.revokeObjectURL(url); }
    return null;
  }

  var cropper = null, cropQueue = [], cropState = null, cropUrl = null;

  function canvasToBlob(canvas) { return new Promise(function (r) { canvas.toBlob(r, "image/jpeg", 0.92); }); }

  async function autoCrop(file) {
    var url = URL.createObjectURL(file);
    try {
      var img = await loadImage(url);
      var side = Math.min(img.naturalWidth, img.naturalHeight);
      var canvas = document.createElement("canvas");
      canvas.width = canvas.height = Math.min(OUTPUT_SIZE, side);
      canvas.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
      return canvasToBlob(canvas);
    } finally { URL.revokeObjectURL(url); }
  }

  function nextCrop() {
    if (cropper) { cropper.destroy(); cropper = null; }
    if (cropUrl) { URL.revokeObjectURL(cropUrl); cropUrl = null; }
    var file = cropQueue.shift();
    if (!file) { pwModal.close("cropModal"); renderImages(); return; }
    cropUrl = URL.createObjectURL(file);
    $("cropFileName").textContent = file.name;
    $("cropImage").src = cropUrl;
    $("cropImage").onload = function () { cropper = new window.Cropper($("cropImage"), { aspectRatio: 1, viewMode: 1, autoCropArea: 1, background: false }); };
    cropState.current = file;
    pwModal.open("cropModal");
  }

  async function processFiles(files, onCropped) {
    $("imageErrors").innerHTML = "";
    var valid = [];
    for (var i = 0; i < files.length; i += 1) {
      var problem = await checkFile(files[i]);
      if (problem) imageProblem(problem); else valid.push(files[i]);
    }
    if (!valid.length) return;

    if (!window.Cropper) {
      for (var j = 0; j < valid.length; j += 1) {
        try { onCropped(await autoCrop(valid[j]), valid[j]); } catch (e) { imageProblem('"' + valid[j].name + '" could not be processed.'); }
      }
      renderImages();
      return;
    }
    cropQueue = valid.slice();
    cropState = { onCropped: onCropped, current: null };
    nextCrop();
  }

  $("cropConfirm").addEventListener("click", async function () {
    if (!cropper) return;
    var canvas = cropper.getCroppedCanvas({ width: OUTPUT_SIZE, height: OUTPUT_SIZE, imageSmoothingQuality: "high" });
    var blob = await canvasToBlob(canvas);
    cropState.onCropped(blob, cropState.current);
    renderImages();
    nextCrop();
  });
  $("cropSkip").addEventListener("click", function () { nextCrop(); });

  var wrap = function (blob, name) { return new File([blob], name.replace(/\.[^.]+$/, "") + "-cropped.jpg", { type: "image/jpeg" }); };

  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList);
    var room = MAX_IMAGES - totalImages();
    if (files.length > room) imageProblem("You can add " + Math.max(room, 0) + " more image(s). The maximum is " + MAX_IMAGES + " images.");
    processFiles(files.slice(0, Math.max(room, 0)), function (blob, file) {
      added.push({ blob: wrap(blob, file.name), preview: URL.createObjectURL(blob) });
    });
  }

  $("dropzone").addEventListener("click", function () { $("imageInput").click(); });
  $("dropzone").addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("imageInput").click(); } });
  ["dragenter", "dragover"].forEach(function (t) { $("dropzone").addEventListener(t, function (e) { e.preventDefault(); $("dropzone").classList.add("dragover"); }); });
  ["dragleave", "drop"].forEach(function (t) { $("dropzone").addEventListener(t, function (e) { e.preventDefault(); $("dropzone").classList.remove("dragover"); }); });
  $("dropzone").addEventListener("drop", function (e) { if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  $("imageInput").addEventListener("change", function () { var f = $("imageInput").files; addFiles(f); $("imageInput").value = ""; });

  var replaceTarget = null;
  function startReplace(url) { replaceTarget = url; $("replaceInput").click(); }
  $("replaceInput").addEventListener("change", function () {
    var file = $("replaceInput").files[0]; $("replaceInput").value = "";
    if (!file || !replaceTarget) return;
    var target = replaceTarget;
    processFiles([file], function (blob, original) {
      revoke(replacements.get(target));
      replacements.set(target, { blob: wrap(blob, original.name), preview: URL.createObjectURL(blob) });
    });
  });

  /* ====================================================
     SUBMIT
  ==================================================== */
  var submitting = false;

  function showFormError(message) {
    $("productFormError").textContent = message;
    $("productFormError").hidden = false;
    $("productFormError").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (submitting) return;
    clearErrors();

    var firstBad = null;
    Object.keys(rules).forEach(function (id) {
      if (!validateField(id) && !firstBad) firstBad = $(id);
    });

    var imageMessage = "";
    if (totalImages() < MIN_IMAGES) {
      imageMessage = "Add at least " + MIN_IMAGES + " images (you have " + totalImages() + ").";
      setError("images", imageMessage);
      if (!firstBad) firstBad = $("dropzone");
    }

    if (firstBad) {
      firstBad.scrollIntoView({ behavior: "smooth", block: "center" });
      if (firstBad.focus) firstBad.focus();
      showFormError("Please fix the highlighted fields before saving.");
      return;
    }

    var data = new FormData();
    ["name", "brand", "category", "gender", "fragranceFamily", "shortDescription", "description", "highlights",
      "notesTop", "notesHeart", "notesBase", "concentration", "longevity", "projection", "occasion", "taxRate"]
      .forEach(function (id) { data.append(id, $(id).value); });
    if (!editing) ["size", "price", "salePrice", "costPrice", "stock", "lowStockThreshold"].forEach(function (id) { data.append(id, $(id).value); });
    data.append("isListed", $("isListed").checked ? "true" : "false");
    data.append("isFeatured", $("isFeatured").checked ? "true" : "false");

    added.forEach(function (item) { data.append("images", item.blob); });

    if (editing) {
      data.append("removeImages", JSON.stringify(Array.from(removed)));
      var targets = [];
      replacements.forEach(function (item, url) { targets.push(url); data.append("replaceImages", item.blob); });
      data.append("replaceTargets", JSON.stringify(targets));
    }

    submitting = true;
    $("productSubmit").disabled = true;
    var label = $("productSubmit").textContent;
    $("productSubmit").textContent = "Saving...";

    var url = editing ? "/admin/products/" + form.dataset.id : "/admin/products";
    var result = await pwRequest(url, { method: editing ? "PUT" : "POST", body: data });

    if (result.ok) {
      pwToast(result.message, "success");
      setTimeout(function () { window.location.href = result.data.redirect || "/admin/products"; }, 700);
      return;
    }

    submitting = false;
    $("productSubmit").disabled = false;
    $("productSubmit").textContent = label;

    if (result.status === 401 || result.status === 403) {
      showFormError(result.status === 401
        ? "Your admin session has ended. Please sign in again; your entries on this page were not saved."
        : "The page security token expired. Please refresh the page and try again.");
      return;
    }

    var errors = result.data.errors;
    if (Array.isArray(errors)) {
      errors.forEach(function (e) { setError(e.field, e.message); });
      var bad = errors[0] && ($(errors[0].field) || $("dropzone"));
      if (bad && bad.scrollIntoView) bad.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    showFormError(result.message || "Unable to save the product. Please try again.");
  });

  renderImages();
  updatePreview();
})();