/**
 * Fixes the category delete + re-create bug caused by a LEGACY unique,
 * non-partial index on `slug` (created by an older model version).
 * Soft-deleted categories keep their slug, so the legacy unique slug_1
 * index blocks creating a new active category with the same name/slug.
 *
 * This script drops that legacy index and re-creates the indexes the
 * current model declares (non-unique slug + partial-unique nameKey among
 * active categories). It never touches documents.
 *
 *   node scripts/fixCategoryIndexes.js
 */
require("dotenv").config();
const mongoose = require("mongoose");
const { Category } = require("../models");

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set.");
  await mongoose.connect(process.env.MONGO_URI);
  const collection = mongoose.connection.db.collection("categories");

  const before = await collection.indexes();
  const legacy = before.find((i) => i.name === "slug_1" && i.unique && !i.partialFilterExpression);

  if (legacy) {
    console.log("Dropping legacy unique slug_1 index (blocks category re-creation)...");
    await collection.dropIndex("slug_1");
  } else {
    console.log("No legacy unique slug_1 index found.");
  }

  await Category.ensureIndexes();

  const after = await collection.indexes();
  console.log("Category indexes now:");
  after.forEach((i) => {
    console.log(
      `  ${i.name}: ${JSON.stringify(i.key)}${i.unique ? " UNIQUE" : ""}${
        i.partialFilterExpression ? ` partial=${JSON.stringify(i.partialFilterExpression)}` : ""
      }`
    );
  });

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error("fixCategoryIndexes failed:", error.message);
  try { await mongoose.disconnect(); } catch {}
  process.exit(1);
});
