const { Coupon } = require("../models");
const { round2 } = require("../utils/pricing");

const liveFilter = (now = new Date()) => ({
  isDeleted: false,
  isActive: true,
  startsAt: { $lte: now },
  expiresAt: { $gt: now },
});

/** Coupons that are currently usable (shown only when real data exists). */
const getLiveCoupons = async (limit = 5) =>
  Coupon.find(liveFilter()).sort({ createdAt: -1 }).limit(limit).lean();

const calculateDiscount = (coupon, subtotal) => {
  let discount =
    coupon.discountType === "percent" ? (subtotal * coupon.discountValue) / 100 : coupon.discountValue;

  if (coupon.discountType === "percent" && coupon.maxDiscount > 0) {
    discount = Math.min(discount, coupon.maxDiscount);
  }

  return round2(Math.min(discount, subtotal));
};

/**
 * Validates a coupon code against a (server calculated) amount.
 * Returns { valid, coupon, discount, message }.
 */
const validateCoupon = async (rawCode, amount) => {
  const code = String(rawCode || "").trim().toUpperCase();

  if (!/^[A-Z0-9]{3,20}$/.test(code)) {
    return { valid: false, message: "Enter a valid coupon code." };
  }

  const coupon = await Coupon.findOne({ code, ...liveFilter() }).lean();

  if (!coupon) return { valid: false, message: "This coupon is invalid or has expired." };

  if (amount < coupon.minPurchase) {
    return {
      valid: false,
      message: `Add ₹${(coupon.minPurchase - amount).toLocaleString("en-IN")} more to use this coupon (minimum ₹${coupon.minPurchase.toLocaleString("en-IN")}).`,
    };
  }

  return { valid: true, coupon, discount: calculateDiscount(coupon, amount), message: `Coupon ${coupon.code} applied.` };
};

module.exports = { getLiveCoupons, validateCoupon, calculateDiscount };
