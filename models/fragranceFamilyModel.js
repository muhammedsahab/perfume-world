const mongoose = require("mongoose");

/**
 * Admin-customizable fragrance families (replaces the previously hardcoded
 * enum in the product model/validator/forms). Products store the family
 * NAME in `Product.fragranceFamily` (existing data convention); this
 * collection is the source of truth for which names are offered.
 * Renaming a family here also renames it on products (see the admin
 * controller); deleting is blocked while products use the family.
 */
const fragranceFamilySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 40 },

    // Lower-cased, whitespace-collapsed name for case-insensitive uniqueness.
    nameKey: { type: String, required: true },

    sortOrder: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

fragranceFamilySchema.pre("validate", function () {
  if (this.name) {
    this.nameKey = this.name.toLowerCase().replace(/\s+/g, " ").trim();
  }
});

fragranceFamilySchema.index({ nameKey: 1 }, { unique: true });
fragranceFamilySchema.index({ sortOrder: 1, name: 1 });

module.exports = mongoose.model("FragranceFamily", fragranceFamilySchema);
