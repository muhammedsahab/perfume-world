/** Price a customer pays for one variant (sale price when valid, else regular price). */
const effectivePrice = (variant) =>
  variant.salePrice !== null && variant.salePrice !== undefined && variant.salePrice < variant.price
    ? variant.salePrice
    : variant.price;

const discountPercent = (variant) => {
  const price = effectivePrice(variant);
  if (price >= variant.price) return 0;
  return Math.round(((variant.price - price) / variant.price) * 100);
};

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

module.exports = { effectivePrice, discountPercent, round2 };
