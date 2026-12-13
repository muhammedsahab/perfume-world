/* Storefront behaviour: filters, wishlist, cart, product page, reviews, checkout.
   Server remains the source of truth for price, stock and totals.
*/

(function () {
  "use strict";

  /* ---------- helpers ---------- */

  function toast(message, type) {
    var el = document.createElement("div");
    el.className = "store-toast " + (type === "error" ? "error" : "");
    el.setAttribute("role", "status");
    el.textContent = message;
    document.body.appendChild(el);

    setTimeout(function () {
      el.remove();
    }, 3800);
  }

  async function post(url, body) {
    try {
      const token =
        window.getCsrfToken?.() ||
        document.querySelector('meta[name="csrf-token"]')?.content ||
        "";

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-CSRF-Token": token,
        },
        credentials: "same-origin",
        body: JSON.stringify(body || {}),
      });

      let data = {};

      try {
        data = await response.json();
      } catch (error) {
        console.error("Response JSON error:", error);
      }

      return {
        ok: response.ok && data.success !== false,
        status: response.status,
        data,
      };
    } catch (error) {
      console.error("POST request failed:", error);

      return {
        ok: false,
        status: 0,
        data: {
          message: "Network error. Please check your connection and try again.",
        },
      };
    }
  }

  function guard(result, message) {
    if (
      (result.status === 401 || result.status === 403) &&
      result.data?.redirect
    ) {
      toast(
        message || result.data.message || "Please log in to continue.",
        "error",
      );

      setTimeout(function () {
        window.location.href = result.data.redirect;
      }, 900);

      return true;
    }

    return false;
  }

  function setBadge(id, count) {
    var link = document.querySelector(
      id === "cartBadge" ? 'a[href="/cart"]' : 'a[href="/wishlist"]',
    );

    if (!link) return;

    var badge = document.getElementById(id);

    if (count > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "icon-count";
        badge.id = id;
        link.appendChild(badge);
      }

      badge.textContent = count;
    } else if (badge) {
      badge.remove();
    }
  }

  /* ---------- shop filters ---------- */

  document.querySelectorAll(".filter-toggle").forEach(function (button) {
    button.addEventListener("click", function () {
      var target = document.getElementById(button.dataset.filterTarget);
      if (target) target.hidden = !target.hidden;
    });
  });

  var sortSelect = document.getElementById("shopSort");
  var filterForm = document.getElementById("shopFilterForm");

  if (sortSelect && filterForm) {
    sortSelect.addEventListener("change", function () {
      var mirror = document.getElementById("shopSortMirror");
      if (mirror) mirror.value = sortSelect.value;
      filterForm.submit();
    });

    filterForm.addEventListener("submit", function () {
      filterForm
        .querySelectorAll("input[type=number], input[type=search]")
        .forEach(function (input) {
          if (!input.value) input.disabled = true;
        });
    });
  }

  /* ---------- wishlist heart ---------- */

  document.addEventListener("click", async function (event) {
    var button = event.target.closest("[data-wishlist-toggle]");
    if (!button || button.disabled) return;

    event.preventDefault();
    event.stopPropagation();

    button.disabled = true;

    var result = await post("/wishlist/toggle", {
      productId: button.dataset.wishlistToggle,
    });

    button.disabled = false;

    if (guard(result)) return;

    if (!result.ok) {
      toast(result.data.message || "Unable to update your wishlist.", "error");
      return;
    }

    if (button.hasAttribute("data-wishlist-label")) {
      button.innerHTML =
        '<i data-lucide="heart" class="ic ic-sm"></i> ' + (result.data.saved ? "In Wishlist" : "Add to Wishlist");
    } else {
      button.innerHTML = '<i data-lucide="heart" class="ic"></i>';
    }
    if (window.refreshIcons) window.refreshIcons();

    button.setAttribute("aria-pressed", String(result.data.saved));
    toast(result.data.message || "Wishlist updated.");

    var badge = document.getElementById("wishlistBadge");
    var current = badge ? Number(badge.textContent) : 0;

    setBadge(
      "wishlistBadge",
      Math.max(0, current + (result.data.saved ? 1 : -1)),
    );
  });

  /* ---------- product details ---------- */

  var page = document.getElementById("productPage");

  if (page) {
    var productId = page.dataset.productId;
    var maxQty = Number(page.dataset.maxQuantity) || 5;

    var variantBox = document.getElementById("variantOptions");
    var qtyEl = document.getElementById("productQuantity");
    var feedback = document.getElementById("productFeedback");
    var addBtn = document.getElementById("addProductToCart");
    var buyBtn = document.getElementById("buyProductNow");
    var stockBox = document.getElementById("productStock");
    var stockText = document.getElementById("productStockText");
    var decreaseBtn = document.getElementById("decreaseQuantity");
    var increaseBtn = document.getElementById("increaseQuantity");

    var quantity = 1;
    var busy = false;

    var fmt = function (value) {
      return "₹" + Number(value || 0).toLocaleString("en-IN");
    };

    function selectedVariant() {
      return variantBox
        ? variantBox.querySelector("button.selected[data-variant-id]")
        : null;
    }

    function showProductMessage(message, type) {
      if (feedback) feedback.textContent = message;
      if (message) toast(message, type || "error");
    }

    function refreshProduct() {
      var variant = selectedVariant();
      var stock = variant ? Number(variant.dataset.stock) || 0 : 0;
      var limit = Math.min(stock, maxQty);

      if (variant) {
        var priceEl = document.getElementById("productPrice");
        var mrpEl = document.getElementById("productMrp");
        var discountEl = document.getElementById("productDiscount");
        var badgeEl = document.getElementById("discountBadge");

        var price = Number(variant.dataset.price) || 0;
        var mrp = Number(variant.dataset.mrp) || price;
        var discount = Number(variant.dataset.discount) || 0;

        if (priceEl) priceEl.textContent = fmt(price);

        if (mrpEl) {
          mrpEl.textContent = fmt(mrp);
          mrpEl.hidden = discount <= 0;
        }

        if (discountEl) {
          discountEl.hidden = discount <= 0;
          discountEl.textContent = discount + "% OFF";
        }

        if (badgeEl) {
          badgeEl.hidden = discount <= 0;
          badgeEl.textContent = discount + "% OFF";
        }
      }

      if (stockBox) {
        stockBox.classList.toggle("out", stock <= 0);
        stockBox.classList.toggle("low", stock > 0 && stock <= 5);
      }

      if (stockText) {
        stockText.textContent = !variant
          ? "Please select a volume."
          : stock <= 0
            ? "Sold out: this size is currently unavailable."
            : stock <= 5
              ? "Only " + stock + " left in stock."
              : "In stock: ready for immediate dispatch.";
      }

      if (quantity > limit) quantity = Math.max(1, limit);
      if (quantity < 1) quantity = 1;

      if (qtyEl) qtyEl.textContent = quantity;

      var disabled = !variant || stock <= 0 || busy;

      if (addBtn) {
        addBtn.disabled = disabled;
        addBtn.innerHTML = stock <= 0 ? "SOLD OUT" : '<i data-lucide="shopping-cart" class="ic"></i> ADD TO CART';
        if (window.refreshIcons) window.refreshIcons();
      }

      if (buyBtn) buyBtn.disabled = disabled;
      if (decreaseBtn) decreaseBtn.disabled = quantity <= 1 || busy;

      if (increaseBtn) {
        increaseBtn.disabled = disabled || quantity >= limit;
      }
    }

    if (variantBox) {
      variantBox.addEventListener("click", function (event) {
        var button = event.target.closest("button[data-variant-id]");

        if (!button || button.disabled) return;

        variantBox
          .querySelectorAll("button[data-variant-id]")
          .forEach(function (item) {
            item.classList.remove("selected");
          });

        button.classList.add("selected");
        quantity = 1;

        if (feedback) feedback.textContent = "";

        refreshProduct();
      });
    }

    if (decreaseBtn) {
      decreaseBtn.addEventListener("click", function () {
        if (busy) return;

        quantity = Math.max(1, quantity - 1);
        refreshProduct();
      });
    }

    if (increaseBtn) {
      increaseBtn.addEventListener("click", function () {
        if (busy) return;

        var variant = selectedVariant();
        if (!variant) return;

        var stock = Number(variant.dataset.stock) || 0;
        var limit = Math.min(stock, maxQty);

        if (quantity >= limit) {
          showProductMessage(
            stock < maxQty
              ? "Only " + stock + " available."
              : "You can buy at most " + maxQty + " per order.",
          );
          return;
        }

        quantity += 1;

        if (feedback) feedback.textContent = "";

        refreshProduct();
      });
    }

    // Product gallery
    var mainImage = document.getElementById("mainProductImage");
    var zoomBox = document.getElementById("zoomContainer");

    document.querySelectorAll(".thumbnail").forEach(function (thumb) {
      thumb.addEventListener("click", function () {
        if (!mainImage || !thumb.dataset.image) return;

        document.querySelectorAll(".thumbnail").forEach(function (item) {
          item.classList.remove("active");
        });

        thumb.classList.add("active");
        mainImage.src = thumb.dataset.image;
      });
    });

    // Image zoom
    if (zoomBox && mainImage) {
      zoomBox.addEventListener("mouseenter", function () {
        zoomBox.classList.add("zooming");
      });

      zoomBox.addEventListener("mouseleave", function () {
        zoomBox.classList.remove("zooming");
        mainImage.style.transformOrigin = "center";
      });

      zoomBox.addEventListener("mousemove", function (event) {
        var rect = zoomBox.getBoundingClientRect();

        if (!rect.width || !rect.height) return;

        mainImage.style.transformOrigin =
          ((event.clientX - rect.left) / rect.width) * 100 +
          "% " +
          ((event.clientY - rect.top) / rect.height) * 100 +
          "%";
      });

      zoomBox.addEventListener("click", function () {
        zoomBox.classList.toggle("zooming");
      });
    }

    async function addToCart(goCheckout) {
      var variant = selectedVariant();

      if (!variant || busy) return;

      var stock = Number(variant.dataset.stock) || 0;

      if (!productId || !variant.dataset.variantId) {
        showProductMessage("Product information is missing.");
        return;
      }

      if (stock < 1) {
        showProductMessage("This volume is out of stock.");
        return;
      }

      if (quantity > stock || quantity > maxQty) {
        showProductMessage("Requested quantity is not available.");
        return;
      }

      busy = true;
      refreshProduct();

      if (feedback) feedback.textContent = "Adding to your cart...";

      try {
        var result = await post("/cart/add", {
          productId: productId,
          variantId: variant.dataset.variantId,
          quantity: quantity,
        });

        if (guard(result, "Please log in to add products to your cart.")) {
          if (feedback) feedback.textContent = "Please log in to add products to your cart.";
          return;
        }

        if (!result.ok) {
          showProductMessage(
            result.data.message || "Unable to add this product.",
          );

          if (result.data.redirect) {
            window.location.href = result.data.redirect;
          }

          return;
        }

        if (feedback) feedback.textContent = "Added to your cart.";

        setBadge("cartBadge", result.data.cartCount || 0);
        toast("Added to your cart.", "success");

        if (goCheckout) {
          window.location.href = "/checkout";
          return;
        }
      } catch (error) {
        console.error("Add to cart error:", error);
        showProductMessage("Something went wrong. Please try again.");
      } finally {
        busy = false;
        refreshProduct();
      }
    }

    if (addBtn) {
      addBtn.addEventListener("click", function () {
        addToCart(false);
      });
    }

    if (buyBtn) {
      buyBtn.addEventListener("click", function () {
        addToCart(true);
      });
    }

    refreshProduct();

    // Reviews
    var submitReview = document.getElementById("submitReview");

    if (submitReview) {
      submitReview.addEventListener("click", async function () {
        var ratingEl = document.getElementById("reviewRating");
        var commentEl = document.getElementById("reviewComment");
        var reviewFeedback = document.getElementById("reviewFeedback");

        var comment = commentEl ? commentEl.value.trim() : "";

        if (!comment || comment.length < 10) {
          if (reviewFeedback) {
            reviewFeedback.textContent =
              "Review must be at least 10 characters.";
          }
          return;
        }

        submitReview.disabled = true;

        try {
          var result = await post("/products/" + productId + "/reviews", {
            rating: ratingEl ? ratingEl.value : "",
            comment: comment,
          });

          if (reviewFeedback) {
            reviewFeedback.textContent =
              result.data.message ||
              (result.ok ? "Review saved." : "Unable to save your review.");
          }

          if (result.ok) {
            window.location.reload();
          } else {
            submitReview.disabled = false;
          }
        } catch (error) {
          console.error("Review error:", error);
          if (reviewFeedback) {
            reviewFeedback.textContent = "Unable to submit your review.";
          }
          submitReview.disabled = false;
        }
      });
    }
  }

  /* ---------- cart page ---------- */

  var cartList = document.getElementById("cartProducts");

  if (cartList) {
    var cartBusy = false;
    var cartFeedback = document.getElementById("cartFeedback");
    var fmtInr = function (value) {
      return "₹" + Number(value || 0).toLocaleString("en-IN");
    };

    function showCartFeedback(text, type) {
      if (!cartFeedback) return;
      if (!text) {
        cartFeedback.hidden = true;
        cartFeedback.textContent = "";
        return;
      }
      cartFeedback.className = "flash-banner " + (type === "error" ? "error" : "success");
      cartFeedback.textContent = text;
      cartFeedback.hidden = false;
    }

    function syncCartUI(data, action, itemEl) {
      var lines = Array.isArray(data.lines) ? data.lines : [];
      var totals = data.totals || {};

      if (action === "remove" && itemEl) {
        itemEl.remove();
      }

      cartList.querySelectorAll(".cart-item").forEach(function (row) {
        var line = lines.find(function (l) {
          return (
            String(l.productId) === String(row.dataset.productId) &&
            String(l.variantId) === String(row.dataset.variantId)
          );
        });

        if (!line) {
          row.remove();
          return;
        }

        row.classList.toggle("is-unavailable", line.status !== "ok");

        var qtySpan = row.querySelector(".cart-item-quantity span");
        var decBtn = row.querySelector('[data-cart-action="decrement"]');
        var incBtn = row.querySelector('[data-cart-action="increment"]');
        if (qtySpan) qtySpan.textContent = line.quantity;
        if (decBtn) decBtn.disabled = line.quantity <= 1;
        if (incBtn) incBtn.disabled = line.quantity >= line.maxAllowed;

        var stockEl = row.querySelector(".cart-stock-status");
        if (stockEl) {
          if (line.status === "ok") {
            stockEl.className = "cart-stock-status stock-ok";
            stockEl.innerHTML = '<i data-lucide="circle-check" class="ic ic-sm"></i> In Stock';
          } else if (line.status === "insufficient_stock") {
            stockEl.className = "cart-stock-status stock-warn";
            stockEl.innerHTML = '<i data-lucide="triangle-alert" class="ic ic-sm"></i> ' + line.message;
          } else {
            stockEl.className = "cart-stock-status stock-bad";
            stockEl.innerHTML = '<i data-lucide="circle-x" class="ic ic-sm"></i> ' + line.message;
          }
          if (window.refreshIcons) window.refreshIcons();
        }

        var priceBox = row.querySelector(".cart-item-price");
        if (priceBox) {
          if (line.status === "ok" || line.status === "insufficient_stock") {
            priceBox.innerHTML =
              "<strong>" +
              fmtInr(line.lineTotal) +
              "</strong>" +
              (line.mrp > line.unitPrice
                ? '<del style="display:block;opacity:.6;font-size:.85em;">' + fmtInr(line.lineMrp) + "</del>"
                : "");
          } else {
            priceBox.innerHTML = "";
          }
        }
      });

      var countEl = document.getElementById("cartItemCount");
      if (countEl) {
        var count = Number(totals.itemCount || 0);
        countEl.textContent = count + " Item" + (count === 1 ? "" : "s");
      }

      var subEl = document.getElementById("cartSubtotal");
      if (subEl) subEl.textContent = fmtInr(totals.subtotal);

      var discEl = document.getElementById("cartDiscount");
      if (discEl) discEl.textContent = "−" + fmtInr(totals.discount);

      var shipEl = document.getElementById("cartShipping");
      if (shipEl) {
        var shipFee = Number(totals.shippingCharge || 0);
        shipEl.textContent = shipFee > 0 ? fmtInr(shipFee) : "FREE";
      }

      var totalEl = document.getElementById("cartTotal");
      if (totalEl) totalEl.textContent = fmtInr(totals.total);

      setBadge("cartBadge", typeof data.cartCount === "number" ? data.cartCount : lines.length);

      var emptyEl = document.getElementById("cartEmpty");
      if (emptyEl) emptyEl.hidden = lines.length > 0;

      var listHead = document.getElementById("cartListHeading");
      if (listHead) listHead.hidden = lines.length === 0;

      var couponSection = document.getElementById("cartCouponSection");
      if (couponSection) couponSection.hidden = lines.length === 0;

      var issuesBanner = document.getElementById("cartIssuesBanner");
      if (issuesBanner) issuesBanner.hidden = !totals.hasIssues;

      var checkoutBtn = document.getElementById("cartCheckoutBtn");
      if (checkoutBtn) {
        if (totals.canCheckout) {
          checkoutBtn.setAttribute("href", "/checkout");
          checkoutBtn.removeAttribute("aria-disabled");
          checkoutBtn.style.opacity = "";
          checkoutBtn.style.pointerEvents = "";
        } else {
          checkoutBtn.setAttribute("href", "#");
          checkoutBtn.setAttribute("aria-disabled", "true");
          checkoutBtn.style.opacity = ".55";
          checkoutBtn.style.pointerEvents = "none";
        }
      }

      var cFeedback = document.getElementById("cartCouponFeedback");
      if (cFeedback) {
        if (totals.coupon) {
          cFeedback.innerHTML =
            "Coupon <strong>" +
            totals.coupon.code +
            "</strong> applied — you save " +
            fmtInr(totals.couponDiscount) +
            '. <button type="button" id="removeCartCoupon" style="margin-left:8px;text-decoration:underline;background:none;border:0;cursor:pointer;">Remove</button>';
        } else {
          cFeedback.textContent = totals.couponMessage || "";
        }
      }
    }

    async function doCartRequest(url, payload, action, item, button) {
      cartBusy = true;
      if (button) button.disabled = true;

      try {
        var result = await post(url, payload);

        if (guard(result)) return;

        if (result.ok) {
          var hadRemoveCouponBtn = Boolean(document.getElementById("removeCartCoupon"));
          syncCartUI(result.data, action, item);
          var msg = result.data.message || (action === "remove" ? "Item removed from your cart." : "Cart updated.");
          toast(msg);
          showCartFeedback(msg, "success");
          if (hadRemoveCouponBtn && !result.data.totals?.coupon && result.data.lines?.length) {
            window.location.reload();
          }
          return;
        }

        var errMsg = result.data.message || "Unable to update your cart.";
        toast(errMsg, "error");
        showCartFeedback(errMsg, "error");

        if (button) button.disabled = false;

        if (result.status === 404 || result.status === 409) {
          setTimeout(function () {
            window.location.reload();
          }, 1000);
        }
      } catch (error) {
        console.error("Cart update error:", error);
        toast("Unable to update your cart.", "error");
        showCartFeedback("Unable to update your cart.", "error");
        if (button) button.disabled = false;
      } finally {
        cartBusy = false;
      }
    }

    // Remove-item confirmation modal (views/user/cart.ejs)
    var removeModal = document.getElementById("removeItemModal");
    var removeModalProduct = document.getElementById("removeModalProduct");
    var moveToWishlistBox = document.getElementById("moveToWishlist");
    var pendingRemove = null;

    function closeRemoveModal() {
      if (removeModal) removeModal.hidden = true;
      if (moveToWishlistBox) moveToWishlistBox.checked = false;
      pendingRemove = null;
    }

    document.getElementById("closeRemoveModal")?.addEventListener("click", closeRemoveModal);
    document.getElementById("keepShopping")?.addEventListener("click", closeRemoveModal);
    removeModal?.addEventListener("click", function (event) {
      if (event.target === removeModal) closeRemoveModal();
    });

    document.getElementById("confirmRemoveItem")?.addEventListener("click", async function () {
      if (!pendingRemove || cartBusy) return;
      var pending = pendingRemove;
      var moveToWishlist = Boolean(moveToWishlistBox && moveToWishlistBox.checked);
      closeRemoveModal();
      await pending.run(moveToWishlist);
    });

    cartList.addEventListener("click", async function (event) {
      var button = event.target.closest("[data-cart-action]");

      if (!button || button.disabled || cartBusy) return;

      event.preventDefault();

      var item = button.closest(".cart-item");

      if (!item) {
        toast("Cart item not found. Refresh the page.", "error");
        return;
      }

      var action = button.dataset.cartAction;

      if (!["increment", "decrement", "remove"].includes(action)) {
        return;
      }

      var payload = {
        itemId: item.dataset.itemId || undefined,
        productId: item.dataset.productId,
        variantId: item.dataset.variantId,
      };

      if (!payload.productId || !payload.variantId) {
        toast("Product information is missing.", "error");
        return;
      }

      if (action === "remove") {
        if (!removeModal) {
          if (!window.confirm("Remove this item from your cart?")) return;
          return doCartRequest("/cart/remove", payload, action, item, button);
        }
        var nameEl = item.querySelector("h3");
        if (removeModalProduct) {
          removeModalProduct.textContent = nameEl ? nameEl.textContent : "";
        }
        if (moveToWishlistBox) moveToWishlistBox.checked = false;
        pendingRemove = {
          run: async function (moveToWishlist) {
            if (moveToWishlist) {
              var wishlistBtn = item.querySelector("[data-wishlist-toggle]");
              var alreadySaved = wishlistBtn && wishlistBtn.getAttribute("aria-pressed") === "true";
              if (!alreadySaved) {
                var wishResult = await post("/wishlist/toggle", { productId: payload.productId });
                if (!wishResult.ok) {
                  toast(wishResult.data.message || "Unable to move this item to your wishlist.", "error");
                  showCartFeedback(wishResult.data.message || "Unable to move this item to your wishlist.", "error");
                  return;
                }
              }
            }
            return doCartRequest("/cart/remove", payload, action, item, button);
          },
        };
        removeModal.hidden = false;
        return;
      }

      payload.action = action;
      return doCartRequest("/cart/update", payload, action, item, button);
    });

    // Apply coupon
    var apply = document.getElementById("applyCartCoupon");
    var couponInput = document.getElementById("cartCouponInput");
    var couponFeedback = document.getElementById("cartCouponFeedback");

    if (apply && couponInput) {
      async function submitCoupon() {
        var code = couponInput.value.trim();

        if (!code) {
          if (couponFeedback) {
            couponFeedback.textContent = "Please enter a coupon code.";
          }
          return;
        }

        apply.disabled = true;

        try {
          var result = await post("/cart/coupon", { code: code });

          if (guard(result)) return;

          if (result.ok) {
            window.location.reload();
            return;
          }

          if (couponFeedback) {
            couponFeedback.textContent =
              result.data.message || "Unable to apply coupon.";
          }
        } catch (error) {
          console.error("Coupon error:", error);
          toast("Unable to apply coupon.", "error");
        } finally {
          apply.disabled = false;
        }
      }

      apply.addEventListener("click", submitCoupon);

      couponInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          event.preventDefault();
          submitCoupon();
        }
      });

      document.querySelectorAll("[data-coupon]").forEach(function (button) {
        button.addEventListener("click", function () {
          couponInput.value = button.dataset.coupon;
          submitCoupon();
        });
      });
    }

    // Remove coupon
    var removeCoupon = document.getElementById("removeCartCoupon");

    if (removeCoupon) {
      removeCoupon.addEventListener("click", async function () {
        removeCoupon.disabled = true;

        try {
          var result = await post("/cart/coupon/remove");

          if (guard(result)) return;

          if (result.ok) {
            window.location.reload();
            return;
          }

          toast(result.data.message || "Unable to remove coupon.", "error");
        } catch (error) {
          console.error("Remove coupon error:", error);
          toast("Unable to remove coupon.", "error");
        } finally {
          removeCoupon.disabled = false;
        }
      });
    }

    // Newsletter
    var newsletter = document.getElementById("cartNewsletter");

    if (newsletter) {
      newsletter.addEventListener("submit", function (event) {
        event.preventDefault();

        var feedback = document.getElementById("cartNewsletterFeedback");

        if (feedback) {
          feedback.textContent = "Newsletter sign-up is not connected yet.";
        }
      });
    }
  }

  /* ---------- wishlist page ---------- */

  var wishGrid = document.getElementById("wishlistProducts");

  if (wishGrid) {
    wishGrid.addEventListener("click", async function (event) {
      var remove = event.target.closest("[data-wishlist-remove]");
      var cart = event.target.closest("[data-wishlist-cart]");

      if (remove) {
        remove.disabled = true;

        var result = await post("/wishlist/remove", {
          productId: remove.dataset.wishlistRemove,
        });

        if (guard(result)) return;

        if (result.ok) {
          window.location.reload();
          return;
        }

        remove.disabled = false;
        toast(result.data.message || "Unable to remove this item.", "error");
      }

      if (cart) {
        cart.disabled = true;

        var cartResult = await post("/cart/add", {
          productId: cart.dataset.wishlistCart,
          variantId: cart.dataset.variantId,
          quantity: 1,
        });

        if (guard(cartResult)) return;

        if (cartResult.ok) {
          window.location.href = "/cart";
          return;
        }

        cart.disabled = false;
        toast(cartResult.data.message || "Unable to add this item.", "error");
      }
    });

    var moveAll = document.getElementById("moveAllToCart");

    if (moveAll) {
      moveAll.addEventListener("click", async function () {
        moveAll.disabled = true;

        var result = await post("/wishlist/move-all-to-cart");

        if (guard(result)) return;

        toast(
          result.data.message || "Wishlist action completed.",
          result.ok ? "" : "error",
        );

        if (result.ok) {
          window.location.href = "/cart";
        } else {
          moveAll.disabled = false;
        }
      });
    }

    var search = document.getElementById("wishlistSearch");
    var sort = document.getElementById("wishlistSort");

    var cards = Array.prototype.slice.call(
      wishGrid.querySelectorAll(".wishlist-product-card"),
    );

    var applyWishlistView = function () {
      var term = search ? search.value.trim().toLowerCase() : "";

      var order = {
        recent: function (a, b) {
          return Number(b.dataset.added) - Number(a.dataset.added);
        },
        low: function (a, b) {
          return Number(a.dataset.price) - Number(b.dataset.price);
        },
        high: function (a, b) {
          return Number(b.dataset.price) - Number(a.dataset.price);
        },
        name: function (a, b) {
          return a.dataset.name.localeCompare(b.dataset.name);
        },
      }[sort ? sort.value : "recent"];

      if (order) cards.sort(order);

      cards.forEach(function (card) {
        var name = (card.dataset.name || "").toLowerCase();
        var brand = (card.dataset.brand || "").toLowerCase();

        card.hidden = !!term && !name.includes(term) && !brand.includes(term);
        wishGrid.appendChild(card);
      });

      var noMatch = document.getElementById("wishlistNoMatch");

      if (noMatch) {
        noMatch.hidden = cards.some(function (card) {
          return !card.hidden;
        });
      }
    };

    if (search) search.addEventListener("input", applyWishlistView);
    if (sort) sort.addEventListener("change", applyWishlistView);
  }

  /* ---------- checkout option highlighting ---------- */

  function selectable(name, labelClass) {
    document
      .querySelectorAll('input[name="' + name + '"]')
      .forEach(function (input) {
        input.addEventListener("change", function () {
          document.querySelectorAll("." + labelClass).forEach(function (label) {
            label.classList.remove("selected");
          });

          var label = input.closest("." + labelClass);
          if (label) label.classList.add("selected");

          if (name === "paymentMethod") {
            ["upi", "razorpay", "wallet", "cod"].forEach(function (method) {
              var box = document.getElementById(method + "Details");
              if (box) box.hidden = method !== input.value;
            });
          }
        });
      });
  }

  selectable("deliveryAddress", "checkout-address-option");
  selectable("deliveryOption", "delivery-option");
  selectable("paymentMethod", "payment-method");

  /* ---------- checkout ---------- */

  var placeOrder = document.getElementById("placeOrderBtn");

  if (placeOrder && document.getElementById("checkoutProducts")) {
    var message = document.getElementById("checkoutMessage");
    var total = document.getElementById("checkoutTotal");
    var shipping = document.getElementById("checkoutShipping");
    var placing = false;

    var shippingFees = {
      standard: 0,
      express: 199,
    };

    function checkoutMessage(text) {
      if (!message) return;

      message.textContent = text || "";
      message.hidden = !text;
    }

    function updateShipping() {
      var delivery = document.querySelector(
        'input[name="deliveryOption"]:checked',
      );

      var fee = shippingFees[delivery ? delivery.value : "standard"] || 0;

      if (shipping) {
        shipping.textContent =
          fee === 0 ? "FREE" : "₹" + fee.toLocaleString("en-IN");
      }

      if (total) {
        var base = Number(total.dataset.base) || 0;
        total.textContent = "₹" + (base + fee).toLocaleString("en-IN");
      }
    }

    document
      .querySelectorAll('input[name="deliveryOption"]')
      .forEach(function (input) {
        input.addEventListener("change", updateShipping);
      });

    updateShipping();

    placeOrder.addEventListener("click", async function () {
      if (placing) return;

      checkoutMessage("");

      const address = document.querySelector(
        'input[name="deliveryAddress"]:checked',
      );

      const payment = document.querySelector(
        'input[name="paymentMethod"]:checked',
      );

      const delivery = document.querySelector(
        'input[name="deliveryOption"]:checked',
      );

      const notesEl = document.getElementById("checkoutNotes");

      if (!address) {
        var hasAnyAddress = document.querySelectorAll('input[name="deliveryAddress"]').length > 0;
        var addressMsg = hasAnyAddress
          ? "Please select a delivery address."
          : "Please add a delivery address first — Cash on Delivery needs somewhere to deliver your order.";
        checkoutMessage(addressMsg);
        toast(addressMsg, "error");
        var addrList = document.querySelector(".checkout-address-list");
        if (addrList) addrList.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      if (!payment || payment.value !== "cod") {
        checkoutMessage("Please select Cash on Delivery.");
        toast("Please select Cash on Delivery.", "error");
        return;
      }

      placing = true;
      placeOrder.disabled = true;

      const originalText = placeOrder.textContent;
      placeOrder.textContent = "PLACING ORDER...";

      try {
        const result = await post("/checkout/place", {
          addressId: address.value,
          paymentMethod: "cod",
          deliveryOption: delivery ? delivery.value : "standard",
          notes: notesEl ? notesEl.value.trim() : "",
        });

        if (result.ok && result.data.success) {
          window.location.href = result.data.redirect;
          return;
        }

        if (guard(result)) return;

        const errMsg = result.data.message || "Unable to place your order.";
        checkoutMessage(errMsg);
        toast(errMsg, "error");

        if (result.data.redirect) {
          setTimeout(function () {
            window.location.href = result.data.redirect;
          }, 1200);
          return;
        }

        placing = false;
        placeOrder.disabled = false;
        placeOrder.textContent = originalText;
      } catch (error) {
        console.error("Place order error:", error);
        checkoutMessage("Something went wrong. Please try again.");
        toast("Something went wrong. Please try again.", "error");
        placing = false;
        placeOrder.disabled = false;
        placeOrder.textContent = originalText;
      }
    });

    // Checkout coupon apply / remove
    var checkoutApplyBtn = document.getElementById("checkoutApplyCoupon");
    var checkoutCouponInput = document.getElementById("checkoutCoupon");
    var checkoutCouponFeedback = document.getElementById("checkoutCouponFeedback");
    var removeCheckoutCouponBtn = document.getElementById("removeCheckoutCoupon");

    function updateCheckoutTotals(totals) {
      if (!totals) return;
      var subEl = document.getElementById("checkoutSubtotal");
      var discEl = document.getElementById("checkoutDiscount");
      if (subEl) subEl.textContent = "₹" + Number(totals.subtotal || 0).toLocaleString("en-IN");
      if (discEl) discEl.textContent = "−₹" + Number(totals.discount || 0).toLocaleString("en-IN");
      if (total) {
        total.dataset.base = Number(totals.total || 0);
        updateShipping();
      }
    }

    if (checkoutApplyBtn && checkoutCouponInput) {
      checkoutApplyBtn.addEventListener("click", async function () {
        var code = checkoutCouponInput.value.trim();
        if (!code) {
          if (checkoutCouponFeedback) checkoutCouponFeedback.textContent = "Please enter a coupon code.";
          return;
        }
        checkoutApplyBtn.disabled = true;
        try {
          var res = await post("/cart/coupon", { code: code });
          if (guard(res)) return;
          if (res.ok) {
            updateCheckoutTotals(res.data.totals);
            if (checkoutCouponFeedback) {
              checkoutCouponFeedback.textContent = res.data.message || "Coupon applied.";
            }
            toast(res.data.message || "Coupon applied.");
            setTimeout(function () {
              window.location.reload();
            }, 500);
            return;
          }
          if (checkoutCouponFeedback) {
            checkoutCouponFeedback.textContent = res.data.message || "Invalid coupon.";
          }
        } catch (err) {
          if (checkoutCouponFeedback) checkoutCouponFeedback.textContent = "Unable to apply coupon.";
        } finally {
          checkoutApplyBtn.disabled = false;
        }
      });
    }

    if (removeCheckoutCouponBtn) {
      removeCheckoutCouponBtn.addEventListener("click", async function () {
        removeCheckoutCouponBtn.disabled = true;
        try {
          var res = await post("/cart/coupon/remove");
          if (guard(res)) return;
          if (res.ok) {
            updateCheckoutTotals(res.data.totals);
            toast("Coupon removed.");
            window.location.reload();
            return;
          }
          toast(res.data.message || "Unable to remove coupon.", "error");
        } finally {
          removeCheckoutCouponBtn.disabled = false;
        }
      });
    }
  }
})();

// customer 5 star option

// Figma-style interactive star rating
const ratingInput = document.getElementById("reviewRating");
const ratingStars = document.querySelectorAll(".rating-star");
const openReviewButton = document.getElementById("openReviewForm");
const reviewForm = document.getElementById("reviewForm");

function updateStars(rating) {
  ratingStars.forEach((star) => {
    const value = Number(star.dataset.rating);
    const selected = value <= rating;

    star.classList.toggle("active", selected);
    star.setAttribute("aria-checked", value === rating ? "true" : "false");
  });
}

if (ratingInput && ratingStars.length) {
  updateStars(Number(ratingInput.value) || 5);

  ratingStars.forEach((star) => {
    star.addEventListener("click", () => {
      const rating = Number(star.dataset.rating);

      ratingInput.value = rating;
      updateStars(rating);
    });
  });
}

if (openReviewButton && reviewForm) {
  openReviewButton.addEventListener("click", () => {
    reviewForm.hidden = !reviewForm.hidden;

    if (!reviewForm.hidden) {
      reviewForm.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  });
}
