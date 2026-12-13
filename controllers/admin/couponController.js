const { Coupon } = require("../../models");
const { couponSchema } = require("../../validators/admin/couponValidator");
const { isValidId, escapeRegex, single, toPositiveInt, buildQuery } = require("../../utils/helpers");

const issues = (result) =>
  result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));

const getCouponsPage = async (req, res, next) => {
  try {
    const q = String(single(req.query.q) || "").trim().slice(0, 60);
    const limit = 10;

    const filter = { isDeleted: false };
    if (q) filter.code = { $regex: escapeRegex(q), $options: "i" };

    const total = await Coupon.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(toPositiveInt(single(req.query.page), 1), totalPages);

    const coupons = await Coupon.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();

    const baseQuery = { q };

    return res.render("admin/coupons", {
      title: "Coupon Management | Perfume World",
      activeAdminPage: "coupons",
      coupons,
      filters: { q },
      clearUrl: "/admin/coupons",
      now: new Date(),
      pagination: {
        page,
        totalPages,
        total,
        start: total === 0 ? 0 : (page - 1) * limit + 1,
        end: Math.min(page * limit, total),
        hasPrev: page > 1,
        hasNext: page < totalPages,
        prevUrl: `/admin/coupons?${buildQuery({ ...baseQuery, page: page - 1 })}`,
        nextUrl: `/admin/coupons?${buildQuery({ ...baseQuery, page: page + 1 })}`,
        pageUrl: (n) => `/admin/coupons?${buildQuery({ ...baseQuery, page: n })}`,
      },
    });
  } catch (error) {
    next(error);
  }
};

const createCoupon = async (req, res, next) => {
  try {
    const parsed = couponSchema.safeParse({ ...req.body, allowPastStart: false });
    if (!parsed.success) {
      const list = issues(parsed);
      return res.status(400).json({ success: false, message: list[0].message, errors: list });
    }

    if (await Coupon.exists({ code: parsed.data.code, isDeleted: false })) {
      return res.status(409).json({ success: false, message: "This coupon code already exists." });
    }

    const { allowPastStart, ...couponData } = parsed.data;
    const coupon = await Coupon.create(couponData);
    return res.status(201).json({ success: true, message: `Coupon ${coupon.code} was created.` });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "This coupon code already exists." });
    }
    next(error);
  }
};

const updateCoupon = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid coupon ID." });
    }

    const current = await Coupon.findOne({ _id: req.params.id, isDeleted: false }).lean();
    if (!current) return res.status(404).json({ success: false, message: "Coupon not found." });

    // An already-running coupon keeps its original (past) start date; a changed date must not be in the past.
    const minute = (value) => Math.floor(new Date(value).getTime() / 60000);
    const startUnchanged = minute(req.body.startsAt) === minute(current.startsAt);

    const parsed = couponSchema.safeParse({ ...req.body, allowPastStart: startUnchanged });
    if (!parsed.success) {
      const list = issues(parsed);
      return res.status(400).json({ success: false, message: list[0].message, errors: list });
    }

    if (await Coupon.exists({ code: parsed.data.code, isDeleted: false, _id: { $ne: req.params.id } })) {
      return res.status(409).json({ success: false, message: "Another coupon already uses this code." });
    }

    const coupon = await Coupon.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      { $set: (({ allowPastStart, ...rest }) => rest)(parsed.data) },
      { returnDocument: "after", runValidators: true }
    );

    if (!coupon) return res.status(404).json({ success: false, message: "Coupon not found." });
    return res.json({ success: true, message: `Coupon ${coupon.code} was updated.` });
  } catch (error) {
    next(error);
  }
};

const toggleCoupon = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid coupon ID." });
    }

    const coupon = await Coupon.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      [{ $set: { isActive: { $not: "$isActive" } } }],
      { returnDocument: "after", updatePipeline: true }
    );

    if (!coupon) return res.status(404).json({ success: false, message: "Coupon not found." });
    return res.json({ success: true, message: `Coupon ${coupon.code} is now ${coupon.isActive ? "active" : "inactive"}.` });
  } catch (error) {
    next(error);
  }
};

const deleteCoupon = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, message: "Invalid coupon ID." });
    }

    const coupon = await Coupon.findOneAndUpdate(
      { _id: req.params.id, isDeleted: false },
      { $set: { isDeleted: true, deletedAt: new Date(), isActive: false } },
      { returnDocument: "after" }
    );

    if (!coupon) return res.status(404).json({ success: false, message: "Coupon not found." });
    return res.json({ success: true, message: `Coupon ${coupon.code} was deleted.` });
  } catch (error) {
    next(error);
  }
};

module.exports = { getCouponsPage, createCoupon, updateCoupon, toggleCoupon, deleteCoupon };