const { Wishlist } = require("../models");
const { decorateProduct } = require("./catalogService");
const { Product } = require("../models");
const { isValidId } = require("../utils/helpers");
const cartService = require("./cartService");

class WishlistError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

/** Visible wishlist products (hidden / deleted products are not shown). */
const getWishlistProducts = async (userId) => {
  const wishlist = await Wishlist.findOne({ user: userId }).lean();
  if (!wishlist?.items?.length) return [];

  const ids = wishlist.items.map((i) => i.product);
  const products = await Product.find({ _id: { $in: ids }, isDeleted: false, isListed: true })
    .populate("category", "isListed isDeleted")
    .lean();

  const addedAt = new Map(wishlist.items.map((i) => [String(i.product), i.addedAt]));

  return products
    .filter((p) => p.category && !p.category.isDeleted && p.category.isListed)
    .map((p) => ({ ...decorateProduct(p), addedAt: addedAt.get(String(p._id)) }))
    .sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt));
};

const getWishlistIds = async (userId) => {
  const wishlist = await Wishlist.findOne({ user: userId }).select("items.product").lean();
  return new Set((wishlist?.items || []).map((i) => String(i.product)));
};

/** Adds or removes a product. Returns { saved: boolean }. */
const toggle = async (userId, productId) => {
  if (!isValidId(String(productId))) throw new WishlistError("Invalid product.");

  const removed = await Wishlist.updateOne({ user: userId, "items.product": productId }, { $pull: { items: { product: productId } } });
  if (removed.modifiedCount > 0) return { saved: false };

  const product = await cartService.loadPurchasableProduct(productId);
  if (!product) throw new WishlistError("This product is no longer available.", 404);

  // Guarded push (same as add()): never duplicate an existing entry, even
  // under concurrent toggles (the upsert then hits the unique user index).
  await Wishlist.updateOne(
    { user: userId, "items.product": { $ne: productId } },
    { $push: { items: { product: productId, addedAt: new Date() } } },
    { upsert: true }
  ).catch((error) => {
    if (error.code !== 11000) throw error; // already present (concurrent request)
  });
  return { saved: true };
};

/** Adds (never removes) a product to the wishlist. */
const add = async (userId, productId) => {
  if (!isValidId(String(productId))) throw new WishlistError("Invalid product.");
  const product = await cartService.loadPurchasableProduct(productId);
  if (!product) throw new WishlistError("This product is no longer available.", 404);

  await Wishlist.updateOne(
    { user: userId, "items.product": { $ne: productId } },
    { $push: { items: { product: productId, addedAt: new Date() } } },
    { upsert: true }
  ).catch((error) => {
    if (error.code !== 11000) throw error; // already present (concurrent request)
  });
};

const remove = async (userId, productId) => {
  if (!isValidId(String(productId))) throw new WishlistError("Invalid product.");
  await Wishlist.updateOne({ user: userId }, { $pull: { items: { product: productId } } });
};

/** Moves every purchasable wishlist product to the cart (first in-stock size). */
const moveAllToCart = async (ctx) => {
  const products = await getWishlistProducts(ctx.userId);
  const result = { moved: 0, skipped: [] };

  for (const product of products) {
    const variant = product.variants.find((v) => v.inStock);
    if (!variant) {
      result.skipped.push(`${product.name} (out of stock)`);
      continue;
    }
    try {
      await cartService.addItem(ctx, { productId: String(product._id), variantId: variant._id, quantity: 1 });
      result.moved += 1;
    } catch (error) {
      if (!error.statusCode) throw error;
      result.skipped.push(`${product.name} (${error.message})`);
    }
  }
  return result;
};

module.exports = { WishlistError, getWishlistProducts, getWishlistIds, toggle, add, remove, moveAllToCart };
