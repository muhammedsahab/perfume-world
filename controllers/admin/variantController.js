const { Product } = require("../../models");
const { variantSchema } = require("../../validators/admin/productValidator");
const { generateSku } = require("../../services/skuService");
const { isValidId } = require("../../utils/helpers");

const VOLUMES = [30, 50, 75, 100, 150, 200];
const MAX_VARIANTS = 8;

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

const loadProduct = (id) =>
  isValidId(String(id)) ? Product.findOne({ _id: id, isDeleted: false }) : null;

// ---------------- pages ----------------
const getAddVariantPage = async (req, res, next) => {
  try {
    const product = await loadProduct(req.params.id);
    if (!product) return res.redirect("/admin/products");

    return res.render("admin/variant-form", {
      title: "Add Variant | Perfume World",
      activeAdminPage: "products",
      product: product.toObject(),
      variant: null,
      volumes: VOLUMES,
    });
  } catch (error) {
    next(error);
  }
};

const getEditVariantPage = async (req, res, next) => {
  try {
    const product = await loadProduct(req.params.id);
    if (!product) return res.redirect("/admin/products");

    const variant = isValidId(req.params.variantId) ? product.variants.id(req.params.variantId) : null;
    if (!variant) return res.redirect(`/admin/products/${product._id}`);

    return res.render("admin/variant-form", {
      title: "Edit Variant | Perfume World",
      activeAdminPage: "products",
      product: product.toObject(),
      variant: variant.toObject(),
      volumes: VOLUMES,
    });
  } catch (error) {
    next(error);
  }
};

// ---------------- create ----------------
const createVariant = async (req, res, next) => {
  try {
    const product = await loadProduct(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    const parsed = variantSchema.safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, parsed);
    const data = parsed.data;

    if (product.variants.length >= MAX_VARIANTS) {
      return res.status(400).json({ success: false, message: `A product can have at most ${MAX_VARIANTS} variants.` });
    }
    if (product.variants.some((v) => v.size === data.size)) {
      return res.status(409).json({
        success: false,
        message: `A ${data.size} ml variant already exists for this product.`,
        errors: [{ field: "size", message: `A ${data.size} ml variant already exists for this product.` }],
      });
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        product.variants.push({
          size: data.size,
          sku: await generateSku({ brand: product.brand, name: product.name, size: data.size }),
          price: data.price,
          salePrice: data.salePrice,
          costPrice: data.costPrice ?? 0,
          stock: data.stock,
          lowStockThreshold: data.lowStockThreshold ?? 5,
          isAvailable: data.isAvailable,
        });
        await product.save();
        break;
      } catch (error) {
        product.variants.pop();
        if (error.code !== 11000 || attempt === 2) throw error;
      }
    }

    return res.status(201).json({
      success: true,
      message: `The ${data.size} ml variant was added.`,
      redirect: `/admin/products/${product._id}`,
    });
  } catch (error) {
    next(error);
  }
};

// ---------------- update ----------------
const updateVariant = async (req, res, next) => {
  try {
    const product = await loadProduct(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    const variant = isValidId(req.params.variantId) ? product.variants.id(req.params.variantId) : null;
    if (!variant) return res.status(404).json({ success: false, message: "Variant not found." });

    const parsed = variantSchema.safeParse(req.body);
    if (!parsed.success) return sendValidationError(res, parsed);
    const data = parsed.data;

    if (product.variants.some((v) => v.size === data.size && String(v._id) !== String(variant._id))) {
      return res.status(409).json({
        success: false,
        message: `A ${data.size} ml variant already exists for this product.`,
        errors: [{ field: "size", message: `A ${data.size} ml variant already exists for this product.` }],
      });
    }

    // The SKU is never edited by hand: it stays the same for the life of the variant.
    variant.size = data.size;
    variant.price = data.price;
    variant.salePrice = data.salePrice;
    variant.costPrice = data.costPrice ?? 0;
    variant.stock = data.stock;
    variant.lowStockThreshold = data.lowStockThreshold ?? 5;
    variant.isAvailable = data.isAvailable;

    await product.save();

    return res.json({
      success: true,
      message: "Variant updated.",
      redirect: `/admin/products/${product._id}`,
    });
  } catch (error) {
    next(error);
  }
};

// ---------------- availability toggle / hide ----------------
const toggleVariant = async (req, res, next) => {
  try {
    const product = await loadProduct(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    const variant = isValidId(req.params.variantId) ? product.variants.id(req.params.variantId) : null;
    if (!variant) return res.status(404).json({ success: false, message: "Variant not found." });

    variant.isAvailable = !variant.isAvailable;
    await product.save();

    return res.json({
      success: true,
      isAvailable: variant.isAvailable,
      message: `The ${variant.size} ml variant is now ${variant.isAvailable ? "available for purchase" : "hidden from purchase"}.`,
    });
  } catch (error) {
    next(error);
  }
};

const hideVariant = async (req, res, next) => {
  try {
    const product = await loadProduct(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    const variant = isValidId(req.params.variantId) ? product.variants.id(req.params.variantId) : null;
    if (!variant) return res.status(404).json({ success: false, message: "Variant not found." });

    variant.isAvailable = false;
    await product.save();

    return res.json({ success: true, message: `The ${variant.size} ml variant is now hidden from purchase.` });
  } catch (error) {
    next(error);
  }
};

// ---------------- delete ----------------
const deleteVariant = async (req, res, next) => {
  try {
    const product = await loadProduct(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: "Product not found." });

    const variant = isValidId(req.params.variantId) ? product.variants.id(req.params.variantId) : null;
    if (!variant) return res.status(404).json({ success: false, message: "Variant not found." });

    if (req.body?.confirm !== "DELETE") {
      return res.status(400).json({ success: false, message: "Type DELETE to confirm that you want to delete this variant." });
    }

    if (product.variants.length <= 1) {
      return res.status(409).json({
        success: false,
        message: "A product needs at least one variant. Delete the product instead, or hide this variant.",
      });
    }

    const size = variant.size;
    product.variants.pull(variant._id);
    await product.save();

    return res.json({ success: true, message: `The ${size} ml variant was deleted.` });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getAddVariantPage,
  getEditVariantPage,
  createVariant,
  updateVariant,
  toggleVariant,
  hideVariant,
  deleteVariant,
};