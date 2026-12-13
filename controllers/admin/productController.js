const mongoose = require("mongoose");
const { Product, Category, Order } = require("../../models");
const { productSchema, productUpdateSchema } = require("../../validators/admin/productValidator");
const { saveProductImage, deleteProductImages } = require("../../services/imageService");
const fragranceFamilyService = require("../../services/fragranceFamilyService");
const { generateSku } = require("../../services/skuService");
const { MAX_FILES } = require("../../middlewares/productUpload");
const { isValidId, escapeRegex, single, toPositiveInt, buildQuery } = require("../../utils/helpers");

const MIN_IMAGES = 3;
const LIMITS = [5, 10, 20, 50];
const CONCENTRATIONS = ["Eau de Cologne", "Eau de Toilette", "Eau de Parfum", "Extrait de Parfum", "Parfum"];
const VOLUMES = [30, 50, 75, 100, 150, 200];

const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  "name-asc": { name: 1, _id: 1 },
  "price-low": { minPrice: 1, _id: 1 },
  "price-high": { minPrice: -1, _id: 1 },
  "stock-low": { totalStock: 1, _id: 1 },
};

// ------------------------------------------------------------
// helpers
// ------------------------------------------------------------
const sendValidationError = (res, result) => {
  const errors = result.error.issues.map((issue) => ({
    field: String(issue.path[0] ?? ""),
    message: issue.message,
  }));

  return res.status(400).json({
    success: false,
    message: errors[0]?.message || "Please check the highlighted fields.",
    errors,
  });
};

const parseJsonArray = (value) => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch (error) {
    return null;
  }
};

const productFieldsFrom = (data) => ({
  name: data.name,
  brand: data.brand,
  shortDescription: data.shortDescription,
  description: data.description,
  highlights: data.highlights,
  category: data.category,
  gender: data.gender,
  fragranceFamily: data.fragranceFamily,
  notes: { top: data.notesTop, heart: data.notesHeart, base: data.notesBase },
  concentration: data.concentration,
  longevity: data.longevity,
  projection: data.projection,
  occasion: data.occasion,
  taxRate: data.taxRate ?? 0,
  isListed: data.isListed,
  isFeatured: data.isFeatured,
});

const getAssignableCategories = (includeId) =>
  Category.find({
    isDeleted: false,
    $or: [{ isListed: true }, ...(includeId ? [{ _id: includeId }] : [])],
  })
    .sort({ name: 1 })
    .select("name isListed")
    .lean();

const effectivePriceExpr = {
  $cond: [
    { $and: [{ $ne: ["$$v.salePrice", null] }, { $lt: ["$$v.salePrice", "$$v.price"] }] },
    "$$v.salePrice",
    "$$v.price",
  ],
};

// ------------------------------------------------------------
// LIST (+ stats cards, search, filter, sort, pagination)
// ------------------------------------------------------------
const getProductsPage = async (req, res, next) => {
  try {
    const q = String(single(req.query.q) || "").trim().slice(0, 60);
    const categoryId = isValidId(single(req.query.category)) ? single(req.query.category) : "";
    const status = ["listed", "unlisted", "out-of-stock", "low-stock"].includes(single(req.query.status))
      ? single(req.query.status)
      : "all";
    const sort = SORTS[single(req.query.sort)] ? single(req.query.sort) : "newest";
    const requestedLimit = toPositiveInt(single(req.query.limit), 10);
    const limit = LIMITS.includes(requestedLimit) ? requestedLimit : 10;

    const filter = { isDeleted: false };

    if (q) {
      const pattern = { $regex: escapeRegex(q), $options: "i" };
      filter.$or = [{ name: pattern }, { brand: pattern }, { "variants.sku": pattern }];
    }
    if (categoryId) filter.category = categoryId;
    if (status === "listed") filter.isListed = true;
    if (status === "unlisted") filter.isListed = false;
    if (status === "out-of-stock") filter.totalStock = 0;
    if (status === "low-stock") filter.hasLowStock = true;

    const total = await Product.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(toPositiveInt(single(req.query.page), 1), totalPages);

    const notDeleted = { isDeleted: false };

    const [products, categories, totalProducts, activeProducts, outOfStock, lowStock, valueAgg, bestSeller, restock] =
      await Promise.all([
        Product.find(filter)
          .sort(SORTS[sort])
          .collation({ locale: "en", strength: 2 })
          .skip((page - 1) * limit)
          .limit(limit)
          .populate("category", "name isListed isDeleted")
          .lean(),
        Category.find({ isDeleted: false }).sort({ name: 1 }).select("name").lean(),
        Product.countDocuments(notDeleted),
        Product.countDocuments({ ...notDeleted, isListed: true }),
        Product.countDocuments({ ...notDeleted, totalStock: 0 }),
        Product.countDocuments({ ...notDeleted, hasLowStock: true }),
        Product.aggregate([
          { $match: notDeleted },
          {
            $project: {
              value: {
                $sum: {
                  $map: { input: "$variants", as: "v", in: { $multiply: ["$$v.stock", effectivePriceExpr] } },
                },
              },
            },
          },
          { $group: { _id: null, total: { $sum: "$value" } } },
        ]),
        Order.aggregate([
          { $match: { status: { $nin: ["cancelled", "returned"] } } },
          { $unwind: "$items" },
          { $group: { _id: "$items.product", units: { $sum: "$items.quantity" }, revenue: { $sum: "$items.lineTotal" } } },
          { $sort: { units: -1 } },
          { $limit: 1 },
          { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "product" } },
          { $unwind: "$product" },
        ]),
        Product.find({ ...notDeleted, $or: [{ hasLowStock: true }, { totalStock: 0 }] })
          .sort({ totalStock: 1 })
          .limit(3)
          .select("name totalStock images")
          .lean(),
      ]);

    const baseQuery = {
      q,
      category: categoryId,
      status: status === "all" ? "" : status,
      sort: sort === "newest" ? "" : sort,
      limit: limit === 10 ? "" : limit,
    };

    return res.render("admin/products", {
      title: "Product Management | Perfume World",
      activeAdminPage: "products",
      products,
      categories,
      stats: { totalProducts, activeProducts, outOfStock, lowStock },
      inventoryValue: valueAgg[0]?.total || 0,
      bestSeller: bestSeller[0] || null,
      restock,
      filters: { q, category: categoryId, status, sort, limit },
      limits: LIMITS,
      pagination: {
        page,
        totalPages,
        total,
        limit,
        start: total === 0 ? 0 : (page - 1) * limit + 1,
        end: Math.min(page * limit, total),
        hasPrev: page > 1,
        hasNext: page < totalPages,
        prevUrl: `/admin/products?${buildQuery({ ...baseQuery, page: page - 1 })}`,
        nextUrl: `/admin/products?${buildQuery({ ...baseQuery, page: page + 1 })}`,
        pageUrl: (n) => `/admin/products?${buildQuery({ ...baseQuery, page: n })}`,
      },
      clearUrl: "/admin/products",
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------------------------
// DETAILS PAGE (pricing, inventory, variants, orders)
// ------------------------------------------------------------
const getProductDetailsPage = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.redirect("/admin/products");

    const product = await Product.findOne({ _id: req.params.id, isDeleted: false })
      .populate("category", "name")
      .lean();
    if (!product) return res.redirect("/admin/products");

    const [sales, recentOrders] = await Promise.all([
      Order.aggregate([
        { $match: { status: { $nin: ["cancelled", "returned"] } } },
        { $unwind: "$items" },
        { $match: { "items.product": product._id } },
        { $group: { _id: null, units: { $sum: "$items.quantity" }, revenue: { $sum: "$items.lineTotal" } } },
      ]),
      Order.find({ "items.product": product._id })
        .sort({ createdAt: -1 })
        .limit(3)
        .populate("user", "name")
        .lean(),
    ]);

    return res.render("admin/product-details", {
      title: `${product.name} | Product Details`,
      activeAdminPage: "products",
      product,
      sales: sales[0] || { units: 0, revenue: 0 },
      recentOrders,
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------------------------
// FORM PAGES
// ------------------------------------------------------------
const formData = async (product) => {
  const families = await fragranceFamilyService.listFamilyNames();
  // Preserve a legacy/current family that is no longer in the collection
  // so editing a product never silently drops its value.
  if (product?.fragranceFamily && !families.includes(product.fragranceFamily)) {
    families.push(product.fragranceFamily);
  }
  return {
    product,
    categories: await getAssignableCategories(product ? product.category : null),
    families,
    concentrations: CONCENTRATIONS,
    volumes: VOLUMES,
    limits: { minImages: MIN_IMAGES, maxImages: MAX_FILES },
  };
};

const familyValidationError = (res) =>
  res.status(400).json({
    success: false,
    message: "Choose a fragrance family from the list.",
    errors: [{ field: "fragranceFamily", message: "Choose a fragrance family from the list." }],
  });

const getAddProductPage = async (req, res, next) => {
  try {
    return res.render("admin/product-form", {
      title: "Add Product | Perfume World",
      activeAdminPage: "products",
      ...(await formData(null)),
    });
  } catch (error) {
    next(error);
  }
};

const getEditProductPage = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.redirect("/admin/products");

    const product = await Product.findOne({ _id: req.params.id, isDeleted: false }).lean();
    if (!product) return res.redirect("/admin/products");

    return res.render("admin/product-form", {
      title: "Edit Product | Perfume World",
      activeAdminPage: "products",
      ...(await formData(product)),
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------------------------
// CREATE
// ------------------------------------------------------------
const createProduct = async (req, res, next) => {
  const savedImages = [];

  try {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, parsed);

    const files = req.files?.images || [];

    if (files.length < MIN_IMAGES) {
      return res.status(400).json({
        success: false,
        message: `Upload at least ${MIN_IMAGES} product images (you added ${files.length}).`,
        errors: [{ field: "images", message: `Upload at least ${MIN_IMAGES} product images (you added ${files.length}).` }],
      });
    }
    if (files.length > MAX_FILES) {
      return res.status(400).json({
        success: false,
        message: `You can upload at most ${MAX_FILES} images.`,
        errors: [{ field: "images", message: `You can upload at most ${MAX_FILES} images.` }],
      });
    }

    const data = parsed.data;

    const category = await Category.findOne({ _id: data.category, isDeleted: false }).select("_id").lean();
    if (!category) {
      return res.status(400).json({
        success: false,
        message: "The selected category does not exist.",
        errors: [{ field: "category", message: "The selected category does not exist." }],
      });
    }

    if (!(await fragranceFamilyService.isKnownFamily(data.fragranceFamily))) {
      return familyValidationError(res);
    }

    for (const file of files) {
      try {
        savedImages.push(await saveProductImage(file.buffer, file.originalname));
      } catch (imageError) {
        // An image failed validation: remove the ones already written for this request
        await deleteProductImages(savedImages);
        return res.status(400).json({
          success: false,
          message: imageError.message,
          errors: [{ field: "images", message: imageError.message }],
        });
      }
    }

    // SKU is generated by the server and is always unique
    const sku = await generateSku({ brand: data.brand, name: data.name, size: data.size });

    let product;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        product = await Product.create({
          ...productFieldsFrom(data),
          images: savedImages,
          variants: [
            {
              size: data.size,
              sku: attempt === 0 ? sku : await generateSku({ brand: data.brand, name: data.name, size: data.size }),
              price: data.price,
              salePrice: data.salePrice,
              costPrice: data.costPrice ?? 0,
              stock: data.stock,
              lowStockThreshold: data.lowStockThreshold ?? 5,
              isAvailable: true,
            },
          ],
        });
        break;
      } catch (error) {
        if (error.code !== 11000 || attempt === 2) throw error; // duplicate SKU: regenerate and retry
      }
    }

    return res.status(201).json({
      success: true,
      message: `Product "${product.name}" was created.`,
      redirect: `/admin/products/${product._id}`,
      productId: product._id,
    });
  } catch (error) {
    await deleteProductImages(savedImages);
    next(error);
  }
};

// ------------------------------------------------------------
// UPDATE (details + images; variants have their own pages)
// ------------------------------------------------------------
const updateProduct = async (req, res, next) => {
  const newlySaved = [];

  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const product = await Product.findOne({ _id: req.params.id, isDeleted: false });
    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    const parsed = productUpdateSchema.safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, parsed);
    const data = parsed.data;

    const category = await Category.findOne({ _id: data.category, isDeleted: false }).select("_id").lean();
    if (!category) {
      return res.status(400).json({
        success: false,
        message: "The selected category does not exist.",
        errors: [{ field: "category", message: "The selected category does not exist." }],
      });
    }

    if (!(await fragranceFamilyService.isKnownFamily(data.fragranceFamily, product.fragranceFamily))) {
      return familyValidationError(res);
    }

    const removeUrls = parseJsonArray(req.body.removeImages);
    const replaceTargets = parseJsonArray(req.body.replaceTargets);
    if (removeUrls === null || replaceTargets === null) {
      return res.status(400).json({ success: false, message: "Image data is malformed." });
    }

    const addFiles = req.files?.images || [];
    const replaceFiles = req.files?.replaceImages || [];
    const existingUrls = new Set(product.images.map((image) => image.url));

    const imageProblem = (message) =>
      res.status(400).json({ success: false, message, errors: [{ field: "images", message }] });

    if (replaceTargets.length !== replaceFiles.length) return imageProblem("Each replacement image needs a target image.");
    if ([...removeUrls, ...replaceTargets].some((url) => !existingUrls.has(url))) {
      return imageProblem("One of the selected images does not belong to this product.");
    }
    if (new Set(replaceTargets).size !== replaceTargets.length) return imageProblem("An image can only be replaced once.");

    const finalCount =
      product.images.length - new Set([...removeUrls, ...replaceTargets]).size + replaceFiles.length + addFiles.length;

    if (finalCount < MIN_IMAGES) {
      return imageProblem(`A product must keep at least ${MIN_IMAGES} images (this change leaves ${finalCount}).`);
    }
    if (finalCount > MAX_FILES) return imageProblem(`A product can have at most ${MAX_FILES} images.`);

    const replacementMap = new Map();
    try {
      for (let i = 0; i < replaceFiles.length; i += 1) {
        const saved = await saveProductImage(replaceFiles[i].buffer, replaceFiles[i].originalname);
        newlySaved.push(saved);
        replacementMap.set(replaceTargets[i], saved);
      }
      var added = [];
      for (const file of addFiles) {
        const saved = await saveProductImage(file.buffer, file.originalname);
        newlySaved.push(saved);
        added.push(saved);
      }
    } catch (imageError) {
      await deleteProductImages(newlySaved);
      return imageProblem(imageError.message);
    }

    const removeSet = new Set(removeUrls);
    const nextImages = [];
    const discarded = [];

    product.images.forEach((image) => {
      if (replacementMap.has(image.url)) {
        nextImages.push(replacementMap.get(image.url));
        discarded.push(image);
      } else if (removeSet.has(image.url)) {
        discarded.push(image);
      } else {
        nextImages.push({ url: image.url, thumbUrl: image.thumbUrl });
      }
    });
    nextImages.push(...added);

    product.set({ ...productFieldsFrom(data), images: nextImages });
    await product.save();

    await deleteProductImages(discarded);

    return res.json({
      success: true,
      message: `Product "${product.name}" was updated.`,
      redirect: `/admin/products/${product._id}`,
    });
  } catch (error) {
    await deleteProductImages(newlySaved);
    next(error);
  }
};

// ------------------------------------------------------------
// LIST / UNLIST / HIDE + SOFT DELETE
// ------------------------------------------------------------
const toggleProductStatus = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      [{ $set: { isListed: { $not: "$isListed" } } }],
      { returnDocument: "after", updatePipeline: true }
    );

    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    return res.json({
      success: true,
      isListed: product.isListed,
      message: `"${product.name}" is now ${product.isListed ? "visible in the store" : "hidden from the store"}.`,
    });
  } catch (error) {
    next(error);
  }
};

const hideProduct = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      { $set: { isListed: false } },
      { returnDocument: "after" }
    );

    if (!product) return res.status(404).json({ success: false, message: "Product not found." });
    return res.json({ success: true, message: `"${product.name}" is now hidden from the store.` });
  } catch (error) {
    next(error);
  }
};

const deleteProduct = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid product ID." });
    }

    if (req.body?.confirm !== "DELETE") {
      return res.status(400).json({ success: false, message: 'Type DELETE to confirm that you want to delete this product.' });
    }

    const product = await Product.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      { $set: { isDeleted: true, deletedAt: new Date(), isListed: false } },
      { returnDocument: "after" }
    );

    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    // Images stay on disk so the record (and past orders) can still be shown.
    return res.json({ success: true, message: `"${product.name}" was deleted.`, redirect: "/admin/products" });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getProductsPage,
  getProductDetailsPage,
  getAddProductPage,
  getEditProductPage,
  createProduct,
  updateProduct,
  toggleProductStatus,
  hideProduct,
  deleteProduct,
};