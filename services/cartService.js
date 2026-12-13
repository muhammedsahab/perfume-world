const { Product, Cart, Wishlist } = require("../models");
const { effectivePrice, round2 } = require("../utils/pricing");
const { isValidId } = require("../utils/helpers");
const { runInTransaction } = require("../utils/transaction");
const { validateCoupon } = require("./couponService");

const MAX_QUANTITY_PER_ITEM = 5;
const MAX_CART_LINES = 20;

class CartError extends Error {
  constructor(message, statusCode = 400, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    Object.assign(this, extra);
  }
}

const sessionOpt = (session) => (session ? { session } : {});

// ------------------------------------------------------------
// Cart context: logged-in customer (database) or guest (session)
// ------------------------------------------------------------
const contextFromRequest = (req) => ({
  userId: req.session?.userId || null,
  session: req.session,
});

const readItems = async (ctx, session = null) => {
  if (ctx.userId) {
    const cart = await Cart.findOne({ user: ctx.userId }).session(session).lean();
    return (cart?.items || []).map((i) => ({
      itemId: i._id ? String(i._id) : "",
      productId: String(i.product),
      variantId: String(i.variantId),
      quantity: i.quantity,
    }));
  }
  return Array.isArray(ctx.session.cart) ? ctx.session.cart.map((i) => ({ ...i })) : [];
};

const writeGuestItems = (ctx, items) => {
  ctx.session.cart = items;
};

// ------------------------------------------------------------
// Product / variant availability
// ------------------------------------------------------------

/** Loads a product only if customers are allowed to buy it right now. */
const loadPurchasableProduct = async (productId, session = null) => {
  if (!isValidId(String(productId))) return null;

  const product = await Product.findOne({ _id: productId, isDeleted: false, isListed: true })
    .populate("category", "isListed isDeleted")
    .session(session)
    .lean();

  if (!product || !product.category || product.category.isDeleted || !product.category.isListed) return null;
  return product;
};

const findVariant = (product, variantId) =>
  product.variants.find((v) => String(v._id) === String(variantId));

const allowedQuantity = (variant) => Math.max(0, Math.min(variant.stock, MAX_QUANTITY_PER_ITEM));

// ------------------------------------------------------------
// Resolve cart lines with live prices, stock and status
// ------------------------------------------------------------
const resolveLines = async (items) => {
  const ids = [...new Set(items.map((i) => i.productId).filter(isValidId))];

  const products = ids.length
    ? await Product.find({ _id: { $in: ids } }).populate("category", "isListed isDeleted").lean()
    : [];
  const byId = new Map(products.map((p) => [String(p._id), p]));

  return items.map((item) => {
    const product = byId.get(item.productId);
    const base = {
      itemId: item.itemId || "",
      productId: item.productId,
      variantId: item.variantId,
      quantity: item.quantity,
      status: "ok",
      message: "",
      maxAllowed: 0,
    };

    const hidden =
      !product ||
      product.isDeleted ||
      !product.isListed ||
      !product.category ||
      product.category.isDeleted ||
      !product.category.isListed;

    if (hidden) {
      return {
        ...base, name: product?.name || "Product no longer available", brand: product?.brand || "",
        image: product?.images?.[0]?.url || "", size: 0, unitPrice: 0, mrp: 0, lineTotal: 0, lineMrp: 0,
        status: "unavailable", message: "This product is no longer available.",
      };
    }

    const variant = findVariant(product, item.variantId);
    const common = {
      ...base,
      name: product.name,
      brand: product.brand,
      image: product.images?.[0]?.thumbUrl || product.images?.[0]?.url || "",
      slugCategory: "",
    };

    if (!variant || !variant.isAvailable) {
      return {
        ...common, size: variant?.size || 0, sku: variant?.sku || "", unitPrice: 0, mrp: 0, lineTotal: 0, lineMrp: 0,
        status: "unavailable", message: "This size is no longer available.",
      };
    }

    const unitPrice = effectivePrice(variant);
    const maxAllowed = allowedQuantity(variant);
    const line = {
      ...common,
      size: variant.size,
      sku: variant.sku,
      unitPrice,
      mrp: variant.price,
      maxAllowed,
      stock: variant.stock,
      lineTotal: round2(unitPrice * item.quantity),
      lineMrp: round2(variant.price * item.quantity),
    };

    if (variant.stock <= 0) {
      return { ...line, status: "out_of_stock", message: "Out of stock." };
    }
    if (item.quantity > maxAllowed) {
      return {
        ...line,
        status: "insufficient_stock",
        message:
          variant.stock < MAX_QUANTITY_PER_ITEM
            ? `Only ${variant.stock} left in stock.`
            : `You can buy at most ${MAX_QUANTITY_PER_ITEM} units of one item.`,
      };
    }

    return line;
  });
};

/** All money values are calculated here — the browser never supplies prices. */
const computeTotals = async (lines, couponCode) => {
  const valid = lines.filter((l) => l.status === "ok");

  const subtotal = round2(valid.reduce((sum, l) => sum + l.lineMrp, 0));
  const offerDiscount = round2(valid.reduce((sum, l) => sum + (l.lineMrp - l.lineTotal), 0));
  const afterOffers = round2(subtotal - offerDiscount);

  let coupon = null;
  let couponDiscount = 0;
  let couponMessage = "";

  if (couponCode && afterOffers > 0) {
    const result = await validateCoupon(couponCode, afterOffers);
    if (result.valid) {
      coupon = { code: result.coupon.code, description: result.coupon.description };
      couponDiscount = result.discount;
    } else {
      couponMessage = result.message;
    }
  }

  const discount = round2(offerDiscount + couponDiscount);
  const total = round2(Math.max(0, subtotal - discount));

  return {
    itemCount: valid.reduce((sum, l) => sum + l.quantity, 0),
    subtotal,
    offerDiscount,
    couponDiscount,
    discount,
    shippingCharge: 0,
    total,
    coupon,
    couponMessage,
    hasIssues: lines.some((l) => l.status !== "ok"),
    canCheckout: lines.length > 0 && lines.every((l) => l.status === "ok"),
  };
};

const getCartView = async (ctx, couponCode = "") => {
  const items = await readItems(ctx);
  const lines = await resolveLines(items);
  const totals = await computeTotals(lines, couponCode);
  return { lines, totals };
};

// ------------------------------------------------------------
// Mutations
// ------------------------------------------------------------
const parseQuantity = (value, fallback = 1) => {
  const quantity = value === undefined || value === "" ? fallback : Number(value);
  if (!Number.isInteger(quantity) || quantity < 1) throw new CartError("Quantity must be a whole number of at least 1.");
  if (quantity > MAX_QUANTITY_PER_ITEM) {
    throw new CartError(`You can buy at most ${MAX_QUANTITY_PER_ITEM} units of one item.`);
  }
  return quantity;
};

const assertPurchasable = async (productId, variantId, session = null) => {
  if (!isValidId(String(productId)) || !isValidId(String(variantId))) {
    throw new CartError("Invalid product selection.");
  }

  const product = await loadPurchasableProduct(productId, session);
  if (!product) throw new CartError("This product is no longer available.", 404, { redirect: "/shop" });

  const variant = findVariant(product, variantId);
  if (!variant || !variant.isAvailable) throw new CartError("This size is not available.", 409);
  if (variant.stock <= 0) throw new CartError("This size is out of stock.", 409);

  return { product, variant };
};

/**
 * Adds a product variant. Adding the same variant again increases the
 * quantity of the existing line. A successful add removes the product from
 * the customer's wishlist (both writes succeed or fail together).
 */
const addItem = async (ctx, { productId, variantId, quantity }) => {
  const requested = parseQuantity(quantity, 1);

  if (!ctx.userId) {
    const { variant } = await assertPurchasable(productId, variantId);
    const items = await readItems(ctx);
    const existing = items.find((i) => i.productId === String(productId) && i.variantId === String(variantId));
    const max = allowedQuantity(variant);
    const next = (existing?.quantity || 0) + requested;

    if (next > max) {
      throw new CartError(
        existing
          ? `You already have ${existing.quantity} in your cart. Only ${max} can be bought.`
          : `Only ${max} available for this size.`,
        409
      );
    }

    if (existing) existing.quantity = next;
    else {
      if (items.length >= MAX_CART_LINES) throw new CartError(`Your cart can hold at most ${MAX_CART_LINES} different items.`);
      items.push({ productId: String(productId), variantId: String(variantId), quantity: requested });
    }
    writeGuestItems(ctx, items);
    return { quantity: next };
  }

  return runInTransaction(async (session) => {
    const { variant } = await assertPurchasable(productId, variantId, session);
    const max = allowedQuantity(variant);

    let cart = await Cart.findOne({ user: ctx.userId }).session(session);
    if (!cart) cart = new Cart({ user: ctx.userId, items: [] });

    const existing = cart.items.find(
      (i) => String(i.product) === String(productId) && String(i.variantId) === String(variantId)
    );
    const next = (existing?.quantity || 0) + requested;

    if (next > max) {
      throw new CartError(
        existing
          ? `You already have ${existing.quantity} in your cart. Only ${max} can be bought.`
          : `Only ${max} available for this size.`,
        409
      );
    }

    if (existing) existing.quantity = next;
    else {
      if (cart.items.length >= MAX_CART_LINES) throw new CartError(`Your cart can hold at most ${MAX_CART_LINES} different items.`);
      cart.items.push({ product: productId, variantId, quantity: requested });
    }

    await cart.save(sessionOpt(session));
    await Wishlist.updateOne({ user: ctx.userId }, { $pull: { items: { product: productId } } }, sessionOpt(session));

    return { quantity: next };
  });
};

/** action: "increment" | "decrement" | "set" (with quantity) */
const updateItem = async (ctx, { productId, variantId, action, quantity }) => {
  if (!isValidId(String(productId)) || !isValidId(String(variantId))) throw new CartError("Invalid cart item.");

  const compute = (current) => {
    if (action === "increment") return current + 1;
    if (action === "decrement") return current - 1;
    if (action === "set") return parseQuantity(quantity);
    throw new CartError("Unknown cart action.");
  };

  const validateNext = async (next, session = null) => {
    if (next < 1) throw new CartError("Quantity cannot be lower than 1. Use remove to delete the item.");
    if (next > MAX_QUANTITY_PER_ITEM) throw new CartError(`You can buy at most ${MAX_QUANTITY_PER_ITEM} units of one item.`, 409);

    const { variant } = await assertPurchasable(productId, variantId, session);
    if (next > variant.stock) throw new CartError(`Only ${variant.stock} left in stock.`, 409);
  };

  if (!ctx.userId) {
    const items = await readItems(ctx);
    const item = items.find((i) => i.productId === String(productId) && i.variantId === String(variantId));
    if (!item) throw new CartError("Item not found in your cart.", 404);

    const next = compute(item.quantity);
    // decrementing is always allowed down to 1, even if stock dropped
    if (action !== "decrement") await validateNext(next);
    else if (next < 1) await validateNext(next);

    item.quantity = next;
    writeGuestItems(ctx, items);
    return { quantity: next };
  }

  return runInTransaction(async (session) => {
    const cart = await Cart.findOne({ user: ctx.userId }).session(session);
    const item = cart?.items.find(
      (i) => String(i.product) === String(productId) && String(i.variantId) === String(variantId)
    );
    if (!item) throw new CartError("Item not found in your cart.", 404);

    const next = compute(item.quantity);
    if (action !== "decrement") await validateNext(next, session);
    else if (next < 1) await validateNext(next, session);

    item.quantity = next;
    await cart.save(sessionOpt(session));
    return { quantity: next };
  });
};


const removeItem = async (ctx, { itemId, productId, variantId }) => {
  const hasItemId = itemId !== undefined && itemId !== null && String(itemId).trim() !== "";
  const hasProductId = productId !== undefined && productId !== null && String(productId).trim() !== "";
  const hasVariantId = variantId !== undefined && variantId !== null && String(variantId).trim() !== "";

  if (hasItemId && !isValidId(String(itemId))) {
    throw new CartError("Invalid cart item.", 400);
  }
  if (hasProductId && !isValidId(String(productId))) {
    throw new CartError("Invalid cart item.", 400);
  }
  if (hasVariantId && !isValidId(String(variantId))) {
    throw new CartError("Invalid cart item.", 400);
  }
  if (!hasItemId && (!hasProductId || !hasVariantId)) {
    throw new CartError("Invalid cart item.", 400);
  }

  // Guest cart
  if (!ctx.userId) {
    const items = await readItems(ctx);

    const next = items.filter((item) => {
      if (hasItemId && item.itemId) {
        return String(item.itemId) !== String(itemId);
      }
      return !(
        String(item.productId) === String(productId) &&
        String(item.variantId) === String(variantId)
      );
    });

    if (next.length === items.length) {
      throw new CartError("Item not found in your cart.", 404);
    }

    writeGuestItems(ctx, next);
    return;
  }

  // Logged-in user's cart
  await runInTransaction(async (session) => {
    const cart = await Cart.findOne({ user: ctx.userId }).session(session);

    if (!cart || cart.items.length === 0) {
      throw new CartError("Item not found in your cart.", 404);
    }

    const targetItem = cart.items.find((item) => {
      if (hasItemId) {
        const idMatches = String(item._id) === String(itemId);
        if (!idMatches) return false;
        if (hasProductId && String(item.product) !== String(productId)) return false;
        if (hasVariantId && String(item.variantId) !== String(variantId)) return false;
        return true;
      }
      return (
        String(item.product) === String(productId) &&
        String(item.variantId) === String(variantId)
      );
    });

    if (!targetItem) {
      throw new CartError("Item not found in your cart.", 404);
    }

    cart.items.pull({ _id: targetItem._id });

    if (cart.items.length === 0) {
      cart.couponCode = "";
    }

    await cart.save(sessionOpt(session));
  });
};


/**
 * Merges the guest (session) cart into the customer's database cart after
 * login. Duplicates are combined, quantities are clamped to stock / the
 * per-item limit and unavailable products are skipped.
 */
const mergeGuestCart = async (userId, guestItems) => {
  const summary = { merged: 0, skipped: 0 };
  if (!Array.isArray(guestItems) || guestItems.length === 0) return summary;

  await runInTransaction(async (session) => {
    summary.merged = 0;
    summary.skipped = 0;

    let cart = await Cart.findOne({ user: userId }).session(session);
    if (!cart) cart = new Cart({ user: userId, items: [] });

    for (const guest of guestItems) {
      try {
        if (!isValidId(String(guest.productId)) || !isValidId(String(guest.variantId))) throw new Error("bad id");
        const quantity = Number(guest.quantity);
        if (!Number.isInteger(quantity) || quantity < 1) throw new Error("bad quantity");

        const product = await loadPurchasableProduct(guest.productId, session);
        const variant = product && findVariant(product, guest.variantId);
        if (!variant || !variant.isAvailable || variant.stock <= 0) throw new Error("unavailable");

        const max = allowedQuantity(variant);
        const existing = cart.items.find(
          (i) => String(i.product) === String(guest.productId) && String(i.variantId) === String(guest.variantId)
        );

        const next = Math.min((existing?.quantity || 0) + quantity, max);

        if (existing) {
          existing.quantity = next;
        } else if (cart.items.length < MAX_CART_LINES) {
          cart.items.push({ product: guest.productId, variantId: guest.variantId, quantity: next });
        } else {
          throw new Error("cart full");
        }

        summary.merged += 1;
        await Wishlist.updateOne({ user: userId }, { $pull: { items: { product: guest.productId } } }, sessionOpt(session));
      } catch (error) {
        summary.skipped += 1;
      }
    }

    if (cart.items.length) await cart.save(sessionOpt(session));
  });

  return summary;
};

module.exports = {
  MAX_QUANTITY_PER_ITEM,
  MAX_CART_LINES,
  CartError,
  contextFromRequest,
  getCartView,
  resolveLines,
  computeTotals,
  addItem,
  updateItem,
  removeItem,
  mergeGuestCart,
  loadPurchasableProduct,
  findVariant,
};