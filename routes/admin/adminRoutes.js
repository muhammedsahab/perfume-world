const express = require("express");
const router = express.Router();

const authController = require("../../controllers/admin/authController");
const userController = require("../../controllers/admin/userController");
const categoryController = require("../../controllers/admin/categoryController");
const productController = require("../../controllers/admin/productController");
const variantController = require("../../controllers/admin/variantController");
const { noStore } = require("../../middlewares/cache");
const couponController = require("../../controllers/admin/couponController");
const fragranceFamilyController = require("../../controllers/admin/fragranceFamilyController");
const orderController = require("../../controllers/admin/orderController");
const insightsController = require("../../controllers/admin/insightsController");
const { productUpload } = require("../../middlewares/productUpload");
const {
  isAdminLoggedIn,
  isAdminGuest,
} = require("../../middlewares/adminAuth");

// Admin pages are never cached (Back button after logout must not show them)
router.use(noStore);

// Highlights the current section in the admin sidebar
router.use((req, res, next) => {
  res.locals.activeAdminPage = req.path.split("/")[1] || "";
  next();
});

// Real-data badges for the sidebar pills (only when an admin session exists)
const { Order, Product, Review } = require("../../models");
router.use(async (req, res, next) => {
  res.locals.sidebarBadges = {};
  if (!req.session?.adminId) return next();
  try {
    const since30 = new Date(Date.now() - 30 * 86400000);
    const prevSince30 = new Date(Date.now() - 60 * 86400000);
    const countedMatch = { status: { $nin: ["cancelled", "returned"] } };
    const [products, newOrders, returns, ratingAgg, offerHit, ordersCurr, ordersPrev] = await Promise.all([
      Product.countDocuments({ isDeleted: false }),
      Order.countDocuments({ status: "placed" }),
      Order.countDocuments({ status: "return_requested" }),
      Review.aggregate([{ $match: { isHidden: { $ne: true } } }, { $group: { _id: null, avg: { $avg: "$rating" } } }]),
      Product.find({ isDeleted: false, "variants.salePrice": { $ne: null } }).select("variants").lean(),
      Order.countDocuments({ ...countedMatch, createdAt: { $gte: since30 } }),
      Order.countDocuments({ ...countedMatch, createdAt: { $gte: prevSince30, $lt: since30 } }),
    ]);
    const avg = ratingAgg[0]?.avg;
    let analyticsDelta = "";
    if (ordersPrev > 0) {
      const pct = Math.round(((ordersCurr - ordersPrev) / ordersPrev) * 100);
      analyticsDelta = `${pct >= 0 ? "+" : "−"}${Math.abs(pct)}%`;
    }
    res.locals.sidebarBadges = {
      products,
      newOrders,
      returns,
      avgRating: avg ? avg.toFixed(1) : "",
      hasOffers: offerHit.some((p) => (p.variants || []).some((v) => v.salePrice !== null && v.salePrice !== undefined && v.salePrice < v.price)),
      analyticsDelta,
    };
  } catch {
    res.locals.sidebarBadges = {};
  }
  return next();
});

// ==========================================
// ADMIN AUTHENTICATION
// ==========================================

// Login
router.get("/login", isAdminGuest, authController.getAdminLoginPage);
router.post("/login", isAdminGuest, authController.postAdminLogin);

// Logout
router.post("/logout", isAdminLoggedIn, authController.getAdminLogout);

// Forgot Password
router.get("/forgot-password", isAdminGuest, authController.getForgotPasswordPage);
router.post("/forgot-password", isAdminGuest, authController.postForgotPassword);

// Verify OTP
router.get("/verify-otp", isAdminGuest, authController.getVerifyOtpPage);
router.post("/verify-otp", isAdminGuest, authController.postVerifyOtp);
router.post("/resend-otp", isAdminGuest, authController.postResendOtp);

// Reset Password
router.get("/reset-password", isAdminGuest, authController.getResetPasswordPage);
router.post("/reset-password", isAdminGuest, authController.postResetPassword);

// ==========================================
// ADMIN DASHBOARD
// ==========================================

router.get("/dashboard", isAdminLoggedIn, insightsController.getDashboardPage);

// ==========================================
// USER MANAGEMENT
// ==========================================

router.get("/users", isAdminLoggedIn, userController.getUsersPage);

router.post("/users/:id/block", isAdminLoggedIn, userController.postBlockUser);

router.post("/users/:id/unblock", isAdminLoggedIn, userController.postUnblockUser);

router.get("/users/:id", isAdminLoggedIn, userController.getUserProfile);

// ==========================================
// CATEGORY MANAGEMENT
// ==========================================

router.get("/categories", isAdminLoggedIn, categoryController.getCategoriesPage);
router.post("/categories", isAdminLoggedIn, categoryController.createCategory);
router.put("/categories/:id", isAdminLoggedIn, categoryController.updateCategory);
router.patch("/categories/:id/status", isAdminLoggedIn, categoryController.toggleCategoryStatus);
router.delete("/categories/:id", isAdminLoggedIn, categoryController.deleteCategory);

// ==========================================
// FRAGRANCE FAMILY MANAGEMENT
// ==========================================

router.get("/fragrance-families", isAdminLoggedIn, fragranceFamilyController.listFragranceFamilies);
router.post("/fragrance-families", isAdminLoggedIn, fragranceFamilyController.createFragranceFamily);
router.put("/fragrance-families/:id", isAdminLoggedIn, fragranceFamilyController.updateFragranceFamily);
router.delete("/fragrance-families/:id", isAdminLoggedIn, fragranceFamilyController.deleteFragranceFamily);

// ==========================================
// PRODUCT MANAGEMENT
// ==========================================

router.get("/products", isAdminLoggedIn, productController.getProductsPage);
router.get("/products/add", isAdminLoggedIn, productController.getAddProductPage);
router.post("/products", isAdminLoggedIn, productUpload, productController.createProduct);
router.get("/products/:id", isAdminLoggedIn, productController.getProductDetailsPage);
router.get("/products/:id/edit", isAdminLoggedIn, productController.getEditProductPage);
router.put("/products/:id", isAdminLoggedIn, productUpload, productController.updateProduct);
router.patch("/products/:id/status", isAdminLoggedIn, productController.toggleProductStatus);
router.patch("/products/:id/hide", isAdminLoggedIn, productController.hideProduct);
router.delete("/products/:id", isAdminLoggedIn, productController.deleteProduct);

// Variants
router.get("/products/:id/variants/add", isAdminLoggedIn, variantController.getAddVariantPage);
router.post("/products/:id/variants", isAdminLoggedIn, variantController.createVariant);
router.get("/products/:id/variants/:variantId/edit", isAdminLoggedIn, variantController.getEditVariantPage);
router.put("/products/:id/variants/:variantId", isAdminLoggedIn, variantController.updateVariant);
router.patch("/products/:id/variants/:variantId/status", isAdminLoggedIn, variantController.toggleVariant);
router.patch("/products/:id/variants/:variantId/hide", isAdminLoggedIn, variantController.hideVariant);
router.delete("/products/:id/variants/:variantId", isAdminLoggedIn, variantController.deleteVariant);

// ==========================================
// COUPON MANAGEMENT
// ==========================================

router.get("/coupons", isAdminLoggedIn, couponController.getCouponsPage);
router.post("/coupons", isAdminLoggedIn, couponController.createCoupon);
router.put("/coupons/:id", isAdminLoggedIn, couponController.updateCoupon);
router.patch("/coupons/:id/status", isAdminLoggedIn, couponController.toggleCoupon);
router.delete("/coupons/:id", isAdminLoggedIn, couponController.deleteCoupon);

// ==========================================
// ORDERS, RETURNS, REVIEWS, OFFERS, ANALYTICS
// ==========================================

router.get("/orders", isAdminLoggedIn, orderController.getOrdersPage);
router.get("/orders/:id/invoice", isAdminLoggedIn, orderController.downloadInvoice);
router.get("/orders/:id", isAdminLoggedIn, orderController.getOrderDetails);
router.post("/orders/:id/status", isAdminLoggedIn, orderController.updateOrderStatus);
router.get("/returns", isAdminLoggedIn, orderController.getReturnsPage);

router.get("/reviews", isAdminLoggedIn, insightsController.getReviewsPage);
router.patch("/reviews/:id/hide", isAdminLoggedIn, insightsController.toggleReview);
router.get("/offers", isAdminLoggedIn, insightsController.getOffersPage);
router.get("/analytics/export", isAdminLoggedIn, insightsController.exportAnalyticsPdf);
router.get("/analytics", isAdminLoggedIn, insightsController.getAnalyticsPage);

module.exports = router;