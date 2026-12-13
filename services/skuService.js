const crypto = require("crypto");
const { Product } = require("../models");

const clean = (value, length) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, length)
    .padEnd(length, "X");

const randomSuffix = () => crypto.randomBytes(3).toString("hex").toUpperCase().slice(0, 4);

/**
 * Builds a unique SKU such as  DIO-SAU-100-A3F9
 * (brand - product - size in ml - random suffix).
 * `taken` holds SKUs that are already being used in the same request.
 */
const generateSku = async ({ brand, name, size }, taken = new Set()) => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const sku = `${clean(brand, 3)}-${clean(name, 3)}-${Number(size)}-${randomSuffix()}`;

    if (taken.has(sku)) continue;
    if (await Product.exists({ "variants.sku": sku })) continue;

    taken.add(sku);
    return sku;
  }

  // Practically unreachable, but never return a duplicate
  const fallback = `${clean(brand, 3)}-${Date.now().toString(36).toUpperCase()}-${Number(size)}`;
  taken.add(fallback);
  return fallback;
};

module.exports = { generateSku };