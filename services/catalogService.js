const { Product, Category } = require("../models");
const fragranceFamilyService = require("./fragranceFamilyService");
const { effectivePrice, discountPercent } = require("../utils/pricing");
const { escapeRegex, single, multi, toPositiveInt, isValidId } = require("../utils/helpers");

const PAGE_SIZE = 12;

const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  "price-low": { minPrice: 1, _id: 1 },
  "price-high": { minPrice: -1, _id: 1 },
  "name-asc": { name: 1, _id: 1 },
  "name-desc": { name: -1, _id: -1 },
  rating: { ratingAverage: -1, ratingCount: -1, _id: 1 },
};

/** Categories customers may see (listed and not deleted). */
const getVisibleCategories = () =>
  Category.find({ isDeleted: false, isListed: true }).sort({ name: 1 }).select("name slug").lean();

/**
 * Base filter for every public product query. Blocked (unlisted), soft-deleted
 * products and products in hidden categories are never returned.
 */
const getPublicProductFilter = async () => {
  const categories = await getVisibleCategories();
  return {
    categories,
    filter: {
      isDeleted: false,
      isListed: true,
      category: { $in: categories.map((c) => c._id) },
    },
  };
};

/** Adds display-ready fields (prices, discount, availability) to a product. */
const decorateProduct = (product) => {
  const variants = (product.variants || []).map((variant) => ({
    ...variant,
    _id: String(variant._id),
    unitPrice: effectivePrice(variant),
    discountPercent: discountPercent(variant),
    inStock: variant.isAvailable && variant.stock > 0,
  }));

  const sellable = variants.filter((v) => v.inStock);
  const pool = sellable.length ? sellable : variants.filter((v) => v.isAvailable);
  const cheapest = pool.slice().sort((a, b) => a.unitPrice - b.unitPrice)[0] || null;
  const bestDiscount = pool.reduce((max, v) => Math.max(max, v.discountPercent), 0);

  return {
    ...product,
    variants,
    inStock: sellable.length > 0,
    startingPrice: cheapest ? cheapest.unitPrice : 0,
    startingMrp: cheapest ? cheapest.price : 0,
    bestDiscount,
    image: product.images?.[0]?.url || "/images/placeholder.svg",
    thumb: product.images?.[0]?.thumbUrl || product.images?.[0]?.url || "/images/placeholder.svg",
  };
};

/** Reads and sanitises the /shop query string. */
const parseShopQuery = (query) => {
  const q = single(query.q).trim().slice(0, 60);
  const category = single(query.category).trim().slice(0, 80);

  let minPrice = Number.parseFloat(single(query.minPrice));
  let maxPrice = Number.parseFloat(single(query.maxPrice));
  minPrice = Number.isFinite(minPrice) && minPrice >= 0 ? minPrice : null;
  maxPrice = Number.isFinite(maxPrice) && maxPrice >= 0 ? maxPrice : null;
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) [minPrice, maxPrice] = [maxPrice, minPrice];

  const sortKey = single(query.sort);

  return {
    q,
    category,
    minPrice,
    maxPrice,
    brands: multi(query.brand).slice(0, 20),
    // Admin-customizable families: accept any short names (a family that
    // no longer exists simply matches nothing); the offered list itself
    // comes from the FragranceFamily collection in getShopData.
    families: multi(query.family).map((f) => String(f).trim().slice(0, 40)).filter(Boolean).slice(0, 20),
    sizes: multi(query.size).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 5000).slice(0, 10),
    notes: multi(query.note).map((n) => n.toLowerCase().slice(0, 30)).slice(0, 10),
    sort: SORTS[sortKey] ? sortKey : "newest",
    page: toPositiveInt(single(query.page), 1),
  };
};

const getShopData = async (query) => {
  const filters = parseShopQuery(query);
  const { categories, filter: base } = await getPublicProductFilter();
  const filter = { ...base };

  if (filters.category) {
    const match = categories.find((c) => c.slug === filters.category || String(c._id) === filters.category);
    // Unknown / hidden category -> empty result instead of ignoring the filter
    filter.category = match ? match._id : { $in: [] };
    filters.categoryName = match ? match.name : null;
    filters.category = match ? match.slug : filters.category;
  }

  const and = [];
  if (filters.q) {
    const pattern = { $regex: escapeRegex(filters.q), $options: "i" };
    and.push({ $or: [{ name: pattern }, { brand: pattern }] });
  }
  if (filters.brands.length) filter.brand = { $in: filters.brands };
  if (filters.families.length) filter.fragranceFamily = { $in: filters.families };
  if (filters.sizes.length) filter.variantSizes = { $in: filters.sizes };
  if (filters.notes.length) {
    and.push({ $or: filters.notes.map((n) => ({ notesSearch: { $regex: escapeRegex(n) } })) });
  }
  if (filters.minPrice !== null || filters.maxPrice !== null) {
    filter.minPrice = {};
    if (filters.minPrice !== null) filter.minPrice.$gte = filters.minPrice;
    if (filters.maxPrice !== null) filter.minPrice.$lte = filters.maxPrice;
  }
  if (and.length) filter.$and = and;

  const total = await Product.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(filters.page, totalPages);

  const [products, brands, sizes, priceBounds, families] = await Promise.all([
    Product.find(filter)
      .sort(SORTS[filters.sort])
      .collation({ locale: "en", strength: 2 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .select("-notesSearch")
      .lean(),
    Product.distinct("brand", base).then((list) => list.sort((a, b) => a.localeCompare(b))),
    Product.distinct("variantSizes", base).then((list) => list.sort((a, b) => a - b)),
    Product.aggregate([
      { $match: base },
      { $group: { _id: null, min: { $min: "$minPrice" }, max: { $max: "$minPrice" } } },
    ]),
    fragranceFamilyService.listFamilyNames(),
  ]);

  return {
    products: products.map(decorateProduct),
    total,
    totalPages,
    page,
    pageSize: PAGE_SIZE,
    filters: { ...filters, page },
    categories,
    brands,
    families,
    sizes,
    priceBounds: priceBounds[0] ? { min: Math.floor(priceBounds[0].min), max: Math.ceil(priceBounds[0].max) } : { min: 0, max: 0 },
  };
};

/**
 * Loads a product for the details page. Returns { product, reason } where
 * reason explains why it is unavailable (null when it can be shown).
 */
const getPublicProduct = async (id) => {
  if (!isValidId(String(id))) return { product: null, reason: "not-found" };

  const product = await Product.findById(id).populate("category", "name slug isListed isDeleted").lean();

  if (!product) return { product: null, reason: "not-found" };
  if (product.isDeleted) return { product: null, reason: "deleted" };
  if (!product.isListed) return { product: null, reason: "unlisted" };
  if (!product.category || product.category.isDeleted || !product.category.isListed) {
    return { product: null, reason: "category-hidden" };
  }

  return { product: decorateProduct(product), reason: null };
};

const getRelatedProducts = async (product, limit = 4) => {
  const { filter: base } = await getPublicProductFilter();
  const baseWithoutSelf = { ...base, _id: { $ne: product._id } };
  const categoryId = product.category._id || product.category;

  const sameCategory = await Product.find({ ...baseWithoutSelf, category: categoryId })
    .sort({ ratingAverage: -1, createdAt: -1 })
    .limit(limit)
    .lean();

  let related = sameCategory;

  if (related.length < limit) {
    // Fill with other visible products from the same brand / other categories
    const exclude = [product._id, ...related.map((p) => p._id)];
    const more = await Product.find({
      ...base,
      _id: { $nin: exclude },
      $or: [{ brand: product.brand }, { category: { $ne: categoryId } }],
    })
      .sort({ createdAt: -1 })
      .limit(limit - related.length)
      .lean();
    related = related.concat(more);
  }

  return related.map(decorateProduct);
};

const getRecommended = async (excludeIds = [], limit = 4) => {
  const { filter: base } = await getPublicProductFilter();
  const products = await Product.find({ ...base, _id: { $nin: excludeIds } })
    .sort({ ratingAverage: -1, createdAt: -1 })
    .limit(limit)
    .lean();
  return products.map(decorateProduct);
};

module.exports = {
  PAGE_SIZE,
  SORTS,
  getVisibleCategories,
  getPublicProductFilter,
  decorateProduct,
  parseShopQuery,
  getShopData,
  getPublicProduct,
  getRelatedProducts,
  getRecommended,
};
