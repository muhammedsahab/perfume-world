const mongoose = require("mongoose");

const slugify = (value) =>
  String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const categorySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },

    // Lower-cased name used for case-insensitive uniqueness.
    nameKey: { type: String, required: true },

    // Slugs are deliberately NOT unique: soft-deleted categories keep their
    // slug, and it must not block re-creating an active category with the
    // same name. Uniqueness among ACTIVE categories is enforced by the
    // partial unique index on nameKey below. (Databases created by older
    // model versions may still carry a unique slug_1 index — run
    // scripts/fixCategoryIndexes.js to drop it.)
    slug: { type: String, required: true, index: true },

    description: { type: String, default: "", trim: true, maxlength: 300 },

    // true  => visible on the storefront ("listed")
    // false => blocked / unlisted
    isListed: { type: Boolean, default: true },

    // Soft delete
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

categorySchema.pre("validate", function () {
  if (this.name) {
    this.nameKey = this.name.toLowerCase().replace(/\s+/g, " ").trim();
    if (!this.slug || this.isModified("name")) {
      this.slug = slugify(this.name);
    }
  }
});

// A name can only exist once among categories that are not deleted.
categorySchema.index(
  { nameKey: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
);
categorySchema.index({ isDeleted: 1, createdAt: -1 });

categorySchema.statics.slugify = slugify;

module.exports = mongoose.model("Category", categorySchema);
