const { z } = require("zod");
const catalog = require("../../services/catalogService");
const reviewService = require("../../services/reviewService");
const couponService = require("../../services/couponService");
const wishlistService = require("../../services/wishlistService");
const cartService = require("../../services/cartService");
const { buildQuery, isValidId, isAjax } = require("../../utils/helpers");

const UNAVAILABLE_MESSAGES = {
  "not-found": "That product could not be found.",
  deleted: "That product is no longer available.",
  unlisted: "That product is currently unavailable.",
  "category-hidden": "That product is currently unavailable.",
};

const getWishlistIdsFor = async (req) =>
  req.session?.userId ? wishlistService.getWishlistIds(req.session.userId) : new Set();

// ------------------------------------------
// SHOP: search + filters + sorting + pagination (all in MongoDB)
// ------------------------------------------
const getShopPage = async (req, res, next) => {
  try {
    const data = await catalog.getShopData(req.query);
    const { filters } = data;

    // Query string that keeps every active filter, minus the overrides
    const paramsFrom = (overrides = {}) => {
      const params = {
        q: filters.q,
        category: filters.category,
        minPrice: filters.minPrice,
        maxPrice: filters.maxPrice,
        brand: filters.brands,
        family: filters.families,
        size: filters.sizes,
        note: filters.notes,
        sort: filters.sort === "newest" ? "" : filters.sort,
        page: filters.page > 1 ? filters.page : "",
        ...overrides,
      };
      return buildQuery(params);
    };

    const urlFor = (overrides) => {
      const query = paramsFrom(overrides);
      return query ? `/shop?${query}` : "/shop";
    };

    const hasFilters = Boolean(
      filters.q || filters.category || filters.minPrice !== null || filters.maxPrice !== null ||
      filters.brands.length || filters.families.length || filters.sizes.length || filters.notes.length
    );

    return res.render("user/shop", {
      title: "Shop | Perfume World",
      activePage: "shop",
      ...data,
      hasFilters,
      wishlistIds: await getWishlistIdsFor(req),
      pageUrl: (n) => urlFor({ page: n > 1 ? n : "" }),
      removeUrl: (key, value) => {
        const current = { brand: filters.brands, family: filters.families, size: filters.sizes, note: filters.notes }[key];
        return urlFor({ [key]: Array.isArray(current) ? current.filter((v) => String(v) !== String(value)) : "", page: "" });
      },
      clearUrl: "/shop",
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// PRODUCT DETAILS
// ------------------------------------------
const getProductDetailsPage = async (req, res, next) => {
  try {
    const id = req.params.id || req.query.id;

    if (!id) {
      req.flash("error", "Choose a product from the shop to see its details.");
      return res.redirect("/shop");
    }

    const { product, reason } = await catalog.getPublicProduct(id);

    if (!product) {
      req.flash("error", UNAVAILABLE_MESSAGES[reason] || "That product is unavailable.");
      return res.redirect("/shop");
    }

    const [related, reviewData, coupons, wishlistIds] = await Promise.all([
      catalog.getRelatedProducts(product, 4),
      reviewService.getReviewSummary(product._id),
      couponService.getLiveCoupons(3),
      getWishlistIdsFor(req),
    ]);

    return res.render("user/product-details", {
      title: `${product.name} | Perfume World`,
      activePage: "shop",
      product,
      related,
      reviewData,
      coupons,
      maxQuantity: cartService.MAX_QUANTITY_PER_ITEM,
      inWishlist: wishlistIds.has(String(product._id)),
      wishlistIds,
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// REVIEWS (logged-in customers)
// ------------------------------------------
const reviewSchema = z.object({
  rating: z.coerce.number().int().min(1, "Choose a rating from 1 to 5.").max(5, "Choose a rating from 1 to 5."),
  comment: z.string().trim().min(10, "Review must be at least 10 characters.").max(1000, "Review must be 1000 characters or fewer."),
});

const postReview = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid product." });

    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: parsed.error.issues[0].message });
    }

    const { product } = await catalog.getPublicProduct(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: "This product is no longer available." });

    await reviewService.saveReview({
      productId: req.params.id,
      userId: req.user._id,
      rating: parsed.data.rating,
      comment: parsed.data.comment,
    });

    return res.json({ success: true, message: "Thank you! Your review has been saved." });
  } catch (error) {
    next(error);
  }
};

module.exports = { getShopPage, getProductDetailsPage, postReview };
