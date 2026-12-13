const { FragranceFamily, Product } = require("../../models");
const { fragranceFamilySchema } = require("../../validators/admin/fragranceFamilyValidator");
const fragranceFamilyService = require("../../services/fragranceFamilyService");
const { isValidId } = require("../../utils/helpers");

const firstError = (result) => result.error.issues[0]?.message || "Invalid input.";

const fieldErrors = (result) => {
  const errors = {};
  result.error.issues.forEach((issue) => {
    const key = issue.path[0];
    if (key && !errors[key]) errors[key] = issue.message;
  });
  return errors;
};

const duplicateResponse = (res) =>
  res.status(409).json({
    success: false,
    message: "A fragrance family with this name already exists.",
    errors: { name: "A fragrance family with this name already exists." },
  });

// ------------------------------------------
// LIST (JSON for the Customize modal inside the product form)
// ------------------------------------------
const listFragranceFamilies = async (req, res, next) => {
  try {
    const families = await fragranceFamilyService.listFamilies();

    const counts = await Product.aggregate([
      { $match: { isDeleted: false, fragranceFamily: { $nin: ["", null] } } },
      { $group: { _id: "$fragranceFamily", count: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((c) => [String(c._id), c.count]));

    return res.json({
      success: true,
      families: families.map((f) => ({
        _id: String(f._id),
        name: f.name,
        productCount: countMap.get(f.name) || 0,
      })),
    });
  } catch (error) {
    next(error);
  }
};

// ------------------------------------------
// CREATE
// ------------------------------------------
const createFragranceFamily = async (req, res, next) => {
  try {
    const parsed = fragranceFamilySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: firstError(parsed), errors: fieldErrors(parsed) });
    }

    const nameKey = fragranceFamilyService.normalizeKey(parsed.data.name);
    if (await FragranceFamily.exists({ nameKey })) return duplicateResponse(res);

    const last = await FragranceFamily.findOne({}).sort({ sortOrder: -1 }).select("sortOrder").lean();
    const family = await FragranceFamily.create({
      name: parsed.data.name,
      sortOrder: (last?.sortOrder ?? -1) + 1,
    });

    return res.status(201).json({
      success: true,
      message: `Fragrance family "${family.name}" was added.`,
      family,
    });
  } catch (error) {
    if (error.code === 11000) return duplicateResponse(res);
    return next(error);
  }
};

// ------------------------------------------
// UPDATE (rename — also renames it on products so nothing is orphaned)
// ------------------------------------------
const updateFragranceFamily = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid fragrance family ID." });
    }

    const parsed = fragranceFamilySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, message: firstError(parsed), errors: fieldErrors(parsed) });
    }

    const family = await FragranceFamily.findById(req.params.id);
    if (!family) {
      return res.status(404).json({ success: false, message: "Fragrance family not found." });
    }

    const nameKey = fragranceFamilyService.normalizeKey(parsed.data.name);
    const duplicate = await FragranceFamily.exists({ nameKey, _id: { $ne: family._id } });
    if (duplicate) return duplicateResponse(res);

    const oldName = family.name;
    family.name = parsed.data.name;
    await family.save();

    let updatedProducts = 0;
    if (oldName !== family.name) {
      const result = await Product.updateMany(
        { fragranceFamily: oldName },
        { $set: { fragranceFamily: family.name } }
      );
      updatedProducts = result.modifiedCount;
    }

    return res.json({
      success: true,
      message: `Fragrance family renamed to "${family.name}".${updatedProducts ? ` ${updatedProducts} product(s) updated.` : ""}`,
      family,
      updatedProducts,
    });
  } catch (error) {
    if (error.code === 11000) return duplicateResponse(res);
    return next(error);
  }
};

// ------------------------------------------
// DELETE (blocked while products use this family)
// ------------------------------------------
const deleteFragranceFamily = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid fragrance family ID." });
    }

    const family = await FragranceFamily.findById(req.params.id);
    if (!family) {
      return res.status(404).json({ success: false, message: "Fragrance family not found." });
    }

    const inUse = await Product.countDocuments({ fragranceFamily: family.name, isDeleted: false });
    if (inUse > 0) {
      return res.status(409).json({
        success: false,
        message: `Cannot delete "${family.name}": ${inUse} product(s) still use this fragrance family. Change those products to another family first.`,
      });
    }

    await family.deleteOne();

    return res.json({ success: true, message: `Fragrance family "${family.name}" was deleted.` });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  listFragranceFamilies,
  createFragranceFamily,
  updateFragranceFamily,
  deleteFragranceFamily,
};
