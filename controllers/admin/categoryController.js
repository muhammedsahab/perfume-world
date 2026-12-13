const { Category, Product } = require("../../models");
const { categorySchema } = require("../../validators/admin/categoryValidator");
const { isValidId, escapeRegex, single, toPositiveInt, buildQuery } = require("../../utils/helpers");

const LIMITS = [5, 10, 20, 50];

const firstError = (result) => result.error.issues[0]?.message || "Invalid input.";

const fieldErrors = (result) => {
  const errors = {};
  result.error.issues.forEach((issue) => {
    const key = issue.path[0];
    if (key && !errors[key]) errors[key] = issue.message;
  });
  return errors;
};

// ------------------------------------------
// LIST (search + status filter + pagination, newest first)
// ------------------------------------------
const getCategoriesPage = async (req, res, next) => {
  try {
    const q = String(single(req.query.q) || "").trim().slice(0, 60);
    const status = ["listed", "unlisted"].includes(single(req.query.status))
      ? single(req.query.status)
      : "all";
    const requestedLimit = toPositiveInt(single(req.query.limit), 10);
    const limit = LIMITS.includes(requestedLimit) ? requestedLimit : 10;

    const filter = { isDeleted: false };
    if (q) filter.name = { $regex: escapeRegex(q), $options: "i" };
    if (status === "listed") filter.isListed = true;
    if (status === "unlisted") filter.isListed = false;

    const total = await Category.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(toPositiveInt(single(req.query.page), 1), totalPages);

    const categories = await Category.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    const counts = await Product.aggregate([
      { $match: { category: { $in: categories.map((c) => c._id) }, isDeleted: false } },
      { $group: { _id: "$category", count: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
    categories.forEach((c) => {
      c.productCount = countMap.get(String(c._id)) || 0;
    });

    const baseQuery = { q, status: status === "all" ? "" : status, limit: limit === 10 ? "" : limit };

    return res.render("admin/categories", {
      title: "Category Management | Perfume World",
      activeAdminPage: "categories",
      categories,
      filters: { q, status, limit },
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
        prevUrl: `/admin/categories?${buildQuery({ ...baseQuery, page: page - 1 || "" })}`,
        nextUrl: `/admin/categories?${buildQuery({ ...baseQuery, page: page + 1 })}`,
        pageUrl: (n) => `/admin/categories?${buildQuery({ ...baseQuery, page: n })}`,
      },
      clearUrl: "/admin/categories",
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// CREATE
// ------------------------------------------
const createCategory = async (req, res, next) => {
  try {
    const parsed = categorySchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ success: false, message: firstError(parsed), errors: fieldErrors(parsed) });
    }

    const nameKey = parsed.data.name.toLowerCase().replace(/\s+/g, " ").trim();
    const exists = await Category.exists({ nameKey, isDeleted: false });

    if (exists) {
      return res.status(409).json({
        success: false,
        message: "A category with this name already exists.",
        errors: { name: "A category with this name already exists." },
      });
    }

    const category = await Category.create(parsed.data);

    return res.status(201).json({
      success: true,
      message: `Category "${category.name}" was created.`,
      category,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "A category with this name already exists.",
        errors: { name: "A category with this name already exists." },
      });
    }
    next(error);
  }
};

// ------------------------------------------
// UPDATE
// ------------------------------------------
const updateCategory = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid category ID." });
    }

    const parsed = categorySchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ success: false, message: firstError(parsed), errors: fieldErrors(parsed) });
    }

    const category = await Category.findOne({ _id: req.params.id, isDeleted: false });

    if (!category) {
      return res.status(404).json({ success: false, message: "Category not found." });
    }

    const nameKey = parsed.data.name.toLowerCase().replace(/\s+/g, " ").trim();
    const duplicate = await Category.exists({ nameKey, isDeleted: false, _id: { $ne: category._id } });

    if (duplicate) {
      return res.status(409).json({
        success: false,
        message: "Another category already uses this name.",
        errors: { name: "Another category already uses this name." },
      });
    }

    category.name = parsed.data.name;
    category.description = parsed.data.description;
    category.isListed = parsed.data.isListed;
    await category.save();

    return res.json({ success: true, message: `Category "${category.name}" was updated.`, category });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "Another category already uses this name." });
    }
    next(error);
  }
};

// ------------------------------------------
// LIST / UNLIST
// ------------------------------------------
const toggleCategoryStatus = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid category ID." });
    }

    const category = await Category.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      [{ $set: { isListed: { $not: "$isListed" } } }],
      { returnDocument: "after", updatePipeline: true }
    );

    if (!category) {
      return res.status(404).json({ success: false, message: "Category not found." });
    }

    return res.json({
      success: true,
      isListed: category.isListed,
      message: `Category "${category.name}" is now ${category.isListed ? "listed" : "unlisted"}.`,
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// SOFT DELETE
// ------------------------------------------
const deleteCategory = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid category ID." });
    }

    const category = await Category.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      { $set: { isDeleted: true, deletedAt: new Date() } },
      { returnDocument: "after" }
    );

    if (!category) {
      return res.status(404).json({ success: false, message: "Category not found." });
    }

    const affected = await Product.countDocuments({ category: category._id, isDeleted: false });

    return res.json({
      success: true,
      message:
        affected > 0
          ? `Category "${category.name}" was deleted. ${affected} product(s) in it are now hidden from the store until moved to another category.`
          : `Category "${category.name}" was deleted.`,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getCategoriesPage,
  createCategory,
  updateCategory,
  toggleCategoryStatus,
  deleteCategory,
};
