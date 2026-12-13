
const cartService = require("../../services/cartService");
const catalog = require("../../services/catalogService");
const couponService = require("../../services/couponService");
const { Address } = require("../../models");
const wishlistService = require("../../services/wishlistService");

const ctx = (req) => cartService.contextFromRequest(req);
const couponOf = (req) => req.session.couponCode || "";

/**
 * Handle known cart errors.
 * Pass unknown errors to the global error handler.
 */
const handle = (res, next, error) => {
  if (error instanceof cartService.CartError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      redirect: error.redirect,
    });
  }

  return next(error);
};

/**
 * Get current cart summary.
 */
const summary = async (req) => {
  const { lines, totals } = await cartService.getCartView(
    ctx(req),
    couponOf(req)
  );

  return { lines, totals };
};

// =====================================================
// CART PAGE
// =====================================================

const getCartPage = async (req, res, next) => {
  try {
    const { lines, totals } = await summary(req);

    const [coupons, recommended, wishlistIds] = await Promise.all([
      couponService.getLiveCoupons(4),
      catalog.getRecommended(
        lines.map((line) => line.productId),
        4
      ),
      wishlistService.getWishlistIds(req.session.userId),
    ]);

    if (req.session.couponCode && !totals.coupon) {
      delete req.session.couponCode;
    }

    return res.render("user/cart", {
      title: "Shopping Cart | Perfume World",
      activePage: "",
      lines,
      totals,
      coupons,
      recommended,
      wishlistIds,
      maxQuantity: cartService.MAX_QUANTITY_PER_ITEM,
    });
  } catch (error) {
    return next(error);
  }
};

// =====================================================
// CHECKOUT PAGE
// =====================================================

const getCheckoutPage = async (req, res, next) => {
  try {
    if (!req.session.userId) {
      req.flash("error", "Please log in to continue to checkout.");
      return res.redirect("/login");
    }

    const { lines, totals } = await summary(req);

    if (!lines.length) {
      req.flash("error", "Your cart is empty.");
      return res.redirect("/cart");
    }

    if (!totals.canCheckout) {
      req.flash(
        "error",
        "Some items in your cart are unavailable or out of stock. Review your cart before checking out."
      );

      return res.redirect("/cart");
    }

    const addresses = await Address.find({
      userId: req.session.userId,
    })
      .sort({ isDefault: -1, createdAt: -1 })
      .lean();

    return res.render("user/checkout", {
      title: "Secure Checkout | Perfume World",
      activePage: "",
      lines,
      totals,
      addresses,
    });
  } catch (error) {
    return next(error);
  }
};

// =====================================================
// CHECKOUT VALIDATION
// =====================================================

const validateCheckout = async (req, res, next) => {
  try {
    const { lines, totals } = await summary(req);

    if (!lines.length || !totals.canCheckout) {
      return res.status(409).json({
        success: false,
        message:
          "Your cart is empty or some items are unavailable. Please review your cart.",
        redirect: "/cart",
      });
    }

    return res.json({
      success: true,
      totals,
      message: "Your cart is valid.",
    });
  } catch (error) {
    return handle(res, next, error);
  }
};

// =====================================================
// ADD TO CART
// =====================================================

const addToCart = async (req, res, next) => {
  try {
    const result = await cartService.addItem(ctx(req), {
      productId: req.body.productId,
      variantId: req.body.variantId,
      quantity: req.body.quantity,
    });

    const { lines, totals } = await summary(req);

    return res.json({
      success: true,
      message: "Added to your cart.",
      quantity: result.quantity,
      cartCount: lines.length,
      totals,
    });
  } catch (error) {
    return handle(res, next, error);
  }
};

// =====================================================
// COMMON CART RESPONSE
// =====================================================

const respondWithCart = async (req, res, message) => {
  const { lines, totals } = await summary(req);

  if (req.session.couponCode && (lines.length === 0 || !totals.coupon)) {
    delete req.session.couponCode;
    if (lines.length === 0) {
      totals.couponMessage = "";
    }
  }

  return res.json({
    success: true,
    message,
    lines,
    totals,
    cartCount: lines.length,
  });
};

// =====================================================
// UPDATE CART ITEM
// =====================================================

const updateCartItem = async (req, res, next) => {
  try {
    await cartService.updateItem(ctx(req), {
      productId: req.body.productId,
      variantId: req.body.variantId,
      action: req.body.action,
      quantity: req.body.quantity,
    });

    return await respondWithCart(req, res, "Cart updated.");
  } catch (error) {
    return handle(res, next, error);
  }
};

// =====================================================
// REMOVE CART ITEM
// =====================================================

const removeCartItem = async (req, res, next) => {
  try {
    await cartService.removeItem(ctx(req), {
      itemId: req.body.itemId,
      productId: req.body.productId,
      variantId: req.body.variantId,
    });

    return await respondWithCart(
      req,
      res,
      "Item removed from your cart."
    );
  } catch (error) {
    return handle(res, next, error);
  }
};

// =====================================================
// MOVE CART ITEM TO WISHLIST
// =====================================================

const moveToWishlist = async (req, res, next) => {
  try {
    if (!req.session.userId) {
      return res.status(401).json({
        success: false,
        message: "Please log in to use your wishlist.",
        redirect: "/login",
      });
    }

    await wishlistService.add(
      req.session.userId,
      req.body.productId
    );

    await cartService.removeItem(ctx(req), {
      productId: req.body.productId,
      variantId: req.body.variantId,
    });

    return await respondWithCart(
      req,
      res,
      "Moved to your wishlist."
    );
  } catch (error) {
    if (error instanceof wishlistService.WishlistError) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    return handle(res, next, error);
  }
};

// =====================================================
// APPLY COUPON
// =====================================================

const applyCoupon = async (req, res, next) => {
  try {
    const code = String(req.body.code || "")
      .trim()
      .toUpperCase();

    if (!code) {
      return res.status(400).json({
        success: false,
        message: "Please enter a coupon code.",
      });
    }

    const { lines, totals } = await cartService.getCartView(ctx(req));

    if (!lines.length) {
      return res.status(400).json({
        success: false,
        message: "Your cart is empty.",
      });
    }

    const eligibleAmount = Math.max(
      0,
      totals.subtotal - totals.offerDiscount
    );

    const check = await couponService.validateCoupon(
      code,
      eligibleAmount
    );

    if (!check.valid) {
      return res.status(400).json({
        success: false,
        message: check.message,
      });
    }

    req.session.couponCode = check.coupon.code;

    return await respondWithCart(req, res, check.message);
  } catch (error) {
    return handle(res, next, error);
  }
};

// =====================================================
// REMOVE COUPON
// =====================================================

const removeCoupon = async (req, res, next) => {
  try {
    delete req.session.couponCode;

    return await respondWithCart(
      req,
      res,
      "Coupon removed."
    );
  } catch (error) {
    return handle(res, next, error);
  }
};

// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  getCartPage,
  getCheckoutPage,
  validateCheckout,
  addToCart,
  updateCartItem,
  removeCartItem,
  moveToWishlist,
  applyCoupon,
  removeCoupon,
};
