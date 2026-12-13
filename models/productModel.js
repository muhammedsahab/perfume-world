const mongoose = require("mongoose");

const variantSchema = new mongoose.Schema(
  {
    size: { type: Number, required: true, min: 1, max: 5000 }, // millilitres
    sku: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    price: { type: Number, required: true, min: 1 }, // regular price (MRP)
    costPrice: { type: Number, default: 0, min: 0 }, // what the shop pays (for margin)
    lowStockThreshold: { type: Number, default: 5, min: 0 },
    salePrice: { type: Number, default: null, min: 1 }, // optional discounted price
    stock: { type: Number, required: true, min: 0, default: 0 },
    isAvailable: { type: Boolean, default: true },
  },
  { _id: true }
);

const imageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    thumbUrl: { type: String, default: "" },
  },
  { _id: false }
);

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, default: "", trim: true },
    shortDescription: { type: String, default: "", trim: true, maxlength: 200 },
    taxRate: { type: Number, default: 0, min: 0, max: 100 },
    isFeatured: { type: Boolean, default: false },
    brand: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, required: true, trim: true, maxlength: 3000 },
    highlights: { type: [String], default: [] },

    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: true,
      index: true,
    },

    gender: {
      type: String,
      enum: ["Men", "Women", "Unisex"],
      default: "Unisex",
    },
    // Admin-customizable (FragranceFamily collection is the source of
    // truth for offered values; the name is stored for compatibility with
    // existing product data and shop filters).
    fragranceFamily: {
      type: String,
      default: "",
      trim: true,
      maxlength: 40,
    },
    notes: {
      top: { type: String, default: "", trim: true, maxlength: 120 },
      heart: { type: String, default: "", trim: true, maxlength: 120 },
      base: { type: String, default: "", trim: true, maxlength: 120 },
    },
    // lower-case concatenation of the notes, used by the Notes filter
    notesSearch: { type: String, default: "" },

    concentration: { type: String, default: "", trim: true, maxlength: 60 },
    longevity: { type: String, default: "", trim: true, maxlength: 60 },
    projection: { type: String, default: "", trim: true, maxlength: 60 },
    occasion: { type: String, default: "", trim: true, maxlength: 60 },

    images: { type: [imageSchema], default: [] },
    variants: { type: [variantSchema], default: [] },

    // Derived values (kept in sync in pre-validate) so that listing queries
    // can filter / sort in MongoDB without unwinding variants.
    minPrice: { type: Number, default: 0, index: true },
    totalStock: { type: Number, default: 0 },
    hasLowStock: { type: Boolean, default: false },
    variantSizes: { type: [Number], default: [] },

    ratingAverage: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },

    isListed: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

/** Price a customer actually pays for a variant. */
productSchema.statics.effectivePrice = function (variant) {
  if (
    variant.salePrice !== null &&
    variant.salePrice !== undefined &&
    variant.salePrice < variant.price
  ) {
    return variant.salePrice;
  }
  return variant.price;
};

productSchema.pre("validate", function () {
  const effective = this.constructor.effectivePrice;
  const purchasable = this.variants.filter((v) => v.isAvailable);
  const pool = purchasable.length ? purchasable : this.variants;

  this.minPrice = pool.length ? Math.min(...pool.map(effective)) : 0;
  this.totalStock = purchasable.reduce((sum, v) => sum + v.stock, 0);
  this.hasLowStock = purchasable.some((v) => v.stock > 0 && v.stock <= (v.lowStockThreshold ?? 5));
  if (this.name && (!this.slug || this.isModified("name"))) {
    this.slug = this.name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  this.variantSizes = [...new Set(this.variants.map((v) => v.size))];
  this.notesSearch = [this.notes?.top, this.notes?.heart, this.notes?.base]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
});

productSchema.index({ isDeleted: 1, isListed: 1, category: 1, createdAt: -1 });
productSchema.index({ isDeleted: 1, isListed: 1, brand: 1 });
productSchema.index({ "variants.sku": 1 }, { unique: true, sparse: true });
productSchema.index({ name: 1 });
productSchema.index({ isDeleted: 1, totalStock: 1 });

module.exports = mongoose.model("Product", productSchema);