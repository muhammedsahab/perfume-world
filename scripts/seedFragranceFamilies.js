/**
 * Seeds the FragranceFamily collection with the legacy default families
 * (Woody, Floral, Fresh, Oriental, Citrus) if it is empty. Existing
 * product fragranceFamily values are not touched. The app also seeds
 * lazily on first use, so running this is optional — it just makes the
 * collection visible in MongoDB right away.
 *
 *   node scripts/seedFragranceFamilies.js
 */
require("dotenv").config();
const mongoose = require("mongoose");
const fragranceFamilyService = require("../services/fragranceFamilyService");

const run = async () => {
  if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set.");
  await mongoose.connect(process.env.MONGO_URI);
  const names = await fragranceFamilyService.listFamilyNames();
  console.log(`Fragrance families (${names.length}): ${names.join(", ")}`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error("seedFragranceFamilies failed:", error.message);
  try { await mongoose.disconnect(); } catch {}
  process.exit(1);
});
