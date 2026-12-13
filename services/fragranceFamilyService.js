const { FragranceFamily } = require("../models");

// The families that existed as a hardcoded enum before this collection.
// Seeded automatically the first time the collection is empty so existing
// deployments (and products already using these names) keep working.
const DEFAULT_FAMILIES = ["Woody", "Floral", "Fresh", "Oriental", "Citrus"];

const normalizeKey = (name) =>
  String(name || "").toLowerCase().replace(/\s+/g, " ").trim();

const ensureSeeded = async () => {
  const count = await FragranceFamily.countDocuments({});
  if (count > 0) return;
  await FragranceFamily.insertMany(
    DEFAULT_FAMILIES.map((name, index) => ({ name, sortOrder: index }))
  ).catch((error) => {
    if (error.code !== 11000) throw error; // concurrent seeding: fine
  });
};

/** All families in display order (seeds the legacy defaults when empty). */
const listFamilies = async () => {
  await ensureSeeded();
  return FragranceFamily.find({}).sort({ sortOrder: 1, name: 1 }).lean();
};

const listFamilyNames = async () => (await listFamilies()).map((f) => f.name);

/**
 * Is `name` an offered family? Empty is always allowed (not specified).
 * `allowName` (e.g. a product's current family when editing) is preserved
 * even if it is no longer in the collection, so old data never breaks.
 */
const isKnownFamily = async (name, allowName = "") => {
  const key = normalizeKey(name);
  if (!key) return true;
  if (allowName && normalizeKey(allowName) === key) return true;
  await ensureSeeded();
  return Boolean(await FragranceFamily.exists({ nameKey: key }));
};

module.exports = {
  DEFAULT_FAMILIES,
  normalizeKey,
  ensureSeeded,
  listFamilies,
  listFamilyNames,
  isKnownFamily,
};
