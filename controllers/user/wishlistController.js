const wishlistService = require("../../services/wishlistService");
const cartService = require("../../services/cartService");
const catalog = require("../../services/catalogService");

const handle = (res, next, error) => {
  if (error instanceof wishlistService.WishlistError || error instanceof cartService.CartError) {
    return res.status(error.statusCode).json({ success: false, message: error.message });
  }
  return next(error);
};

/** Wishlist needs a login: guests get a JSON 401 with the login URL. */
const requireLoginJson = (req, res, next) => {
  if (req.session?.userId) return next();
  return res.status(401).json({
    success: false,
    message: "Please log in to use your wishlist.",
    redirect: "/login",
  });
};

const getWishlistPage = async (req, res, next) => {
  try {
    const products = await wishlistService.getWishlistProducts(req.user._id);
    const recommended = await catalog.getRecommended(products.map((p) => p._id), 4);

    return res.render("user/wishlist", {
      title: "My Wishlist | Perfume World",
      activePage: "",
      products,
      recommended,
    });
  } catch (error) {
    next(error);
  }
};

const toggleWishlist = async (req, res, next) => {
  try {
    const { saved } = await wishlistService.toggle(req.user._id, req.body.productId);
    return res.json({
      success: true,
      saved,
      message: saved ? "Saved to your wishlist." : "Removed from your wishlist.",
    });
  } catch (error) {
    return handle(res, next, error);
  }
};

const removeFromWishlist = async (req, res, next) => {
  try {
    await wishlistService.remove(req.user._id, req.body.productId);
    return res.json({ success: true, message: "Removed from your wishlist." });
  } catch (error) {
    return handle(res, next, error);
  }
};

const moveAllToCart = async (req, res, next) => {
  try {
    const result = await wishlistService.moveAllToCart(cartService.contextFromRequest(req));
    const message =
      result.moved > 0
        ? `${result.moved} item(s) moved to your cart.` + (result.skipped.length ? ` Skipped: ${result.skipped.join("; ")}.` : "")
        : `Nothing could be moved.` + (result.skipped.length ? ` ${result.skipped.join("; ")}.` : "");
    return res.status(result.moved > 0 ? 200 : 409).json({ success: result.moved > 0, message, ...result });
  } catch (error) {
    return handle(res, next, error);
  }
};

module.exports = { requireLoginJson, getWishlistPage, toggleWishlist, removeFromWishlist, moveAllToCart };
