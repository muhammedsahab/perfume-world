const mongoose = require("mongoose");
const { User, Cart, Wishlist } = require("../models");

/**
 * Makes the logged-in customer, cart/wishlist counters and flash messages
 * available to every storefront view (navbar, banners, ...).
 */
const storefrontLocals = async (req, res, next) => {
  res.locals.currentUser = undefined;
  res.locals.cartCount = 0;
  res.locals.wishlistCount = 0;
  res.locals.flash = null;

  req.flash = (type, message) => {
    req.session.flash = { type, message };
  };

  try {
    if (req.session?.flash) {
      res.locals.flash = req.session.flash;
      delete req.session.flash;
    }

    const userId = req.session?.userId;

    if (userId && mongoose.Types.ObjectId.isValid(userId)) {
      const user = await User.findById(userId).select("name profileImage isBlocked role").lean();

      if (user && !user.isBlocked && user.role === "customer") {
        res.locals.currentUser = user;

        // Pages shown to a signed-in customer must not be reused by Back/Forward
        res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");

        const [cart, wishlist] = await Promise.all([
          Cart.findOne({ user: user._id }).select("items").lean(),
          Wishlist.findOne({ user: user._id }).select("items").lean(),
        ]);

        res.locals.cartCount = cart?.items?.length || 0;
        res.locals.wishlistCount = wishlist?.items?.length || 0;
      }
    } else if (Array.isArray(req.session?.cart)) {
      res.locals.cartCount = req.session.cart.length;
    }

    next();
  } catch (error) {
    next(error);
  }
};

module.exports = storefrontLocals;