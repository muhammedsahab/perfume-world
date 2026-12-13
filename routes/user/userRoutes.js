
const express = require("express");
const router = express.Router();

const userController = require("../../controllers/user/userController");
const shopController = require("../../controllers/user/shopController");
const cartController = require("../../controllers/user/cartController");
const wishlistController = require("../../controllers/user/wishlistController");
const orderController = require("../../controllers/user/orderController");

const { isAuthenticated } = require("../../middlewares/authMiddleware");
const upload = require("../../config/upload");

// ==========================================
// PUBLIC STOREFRONT PAGES
// ==========================================

router.get("/", userController.getHomePage);
router.get("/shop", shopController.getShopPage);
router.get("/collections", userController.getCollectionsPage);
router.get("/deals", userController.getDealsPage);

router.get("/products/:id", shopController.getProductDetailsPage);
router.get("/product-details", shopController.getProductDetailsPage);

router.post(
  "/products/:id/reviews",
  isAuthenticated,
  shopController.postReview
);

router.get("/about", userController.getAboutPage);

// ==========================================
// CART AND CHECKOUT
// ==========================================

router.get("/cart", isAuthenticated, cartController.getCartPage);

router.post("/cart/add", isAuthenticated, cartController.addToCart);
router.post("/cart/update", isAuthenticated, cartController.updateCartItem);
router.post("/cart/remove", isAuthenticated, cartController.removeCartItem);

router.post("/cart/coupon", isAuthenticated, cartController.applyCoupon);
router.post("/cart/coupon/remove", isAuthenticated, cartController.removeCoupon);

router.get("/checkout", isAuthenticated, cartController.getCheckoutPage);

router.post(
  "/checkout/validate",
  isAuthenticated,
  cartController.validateCheckout
);

router.post(
  "/checkout/place",
  isAuthenticated,
  orderController.placeOrder
);

// ==========================================
// ORDER MANAGEMENT
// ==========================================

router.get("/my-orders", isAuthenticated, orderController.getMyOrders);

router.get(
  "/orders/:id",
  isAuthenticated,
  orderController.getOrderDetails
);

// Invoice download
router.get(
  "/orders/:id/invoice",
  isAuthenticated,
  orderController.downloadInvoice
);

// Order success
router.get(
  "/orders/:id/success",
  isAuthenticated,
  orderController.getOrderSuccess
);

router.post(
  "/orders/:id/items/:itemIndex/cancel",
  isAuthenticated,
  orderController.cancelOrderItem
);

// Cancel complete order
router.post(
  "/orders/:id/cancel",
  isAuthenticated,
  orderController.cancelOrder
);

// Return order
router.post(
  "/orders/:id/return",
  isAuthenticated,
  orderController.returnOrder
);

// ==========================================
// WISHLIST
// ==========================================

router.get(
  "/wishlist",
  isAuthenticated,
  wishlistController.getWishlistPage
);

router.post(
  "/wishlist/toggle",
  isAuthenticated,
  wishlistController.toggleWishlist
);

router.post(
  "/wishlist/remove",
  isAuthenticated,
  wishlistController.removeFromWishlist
);

router.post(
  "/wishlist/move-all-to-cart",
  isAuthenticated,
  wishlistController.moveAllToCart
);

// ==========================================
// USER PROFILE AND ACCOUNT MANAGEMENT
// ==========================================

router.get("/dashboard", isAuthenticated, userController.getDashboard);

router.get(
  "/edit-profile",
  isAuthenticated,
  userController.getEditProfile
);

router.post(
  "/edit-profile",
  isAuthenticated,
  upload.single("profilePhoto"),
  userController.postEditProfile
);

router.get(
  "/profile-updated",
  isAuthenticated,
  userController.getProfileUpdatedPage
);

router.get(
  "/change-password",
  isAuthenticated,
  userController.getChangePasswordPage
);

router.post(
  "/change-password",
  isAuthenticated,
  userController.postChangePassword
);

router.get(
  "/change-email",
  isAuthenticated,
  userController.getChangeEmailPage
);

router.post(
  "/change-email",
  isAuthenticated,
  userController.postChangeEmail
);

router.get(
  "/change-email-otp",
  isAuthenticated,
  userController.getChangeEmailOtpPage
);

router.post(
  "/change-email-otp",
  isAuthenticated,
  userController.postVerifyChangeEmailOtp
);

router.post(
  "/resend-change-email-otp",
  isAuthenticated,
  userController.postResendChangeEmailOtp
);

router.get(
  "/email-updated",
  isAuthenticated,
  userController.getEmailUpdatedPage
);

router.get(
  "/delete-profile",
  isAuthenticated,
  userController.getDeleteProfilePage
);

module.exports = router;
