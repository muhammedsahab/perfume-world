const { z } = require("zod");

const objectId = z.string({ error: "Select a valid option." }).regex(/^[a-fA-F0-9]{24}$/, "Select a valid option.");

const booleanLike = z
  .union([z.boolean(), z.string()])
  .transform((value) => value === true || value === "true" || value === "on" || value === "1");

const optionalText = (max, label) =>
  z.string().trim().max(max, `${label} must be ${max} characters or fewer.`).optional().default("");

// "" / undefined / null -> default, anything else is validated as a number
const numeric = (label, { min, max, integer = false, optional = false, fallback = null }) => {
  let schema = z.coerce
    .number({ error: `${label} must be a number.` })
    .min(min, `${label} must be at least ${min}.`)
    .max(max, `${label} cannot be more than ${max.toLocaleString("en-IN")}.`);
  if (integer) schema = schema.int(`${label} must be a whole number.`);

  return z.preprocess(
    (value) => (value === "" || value === undefined || value === null ? (optional ? fallback : undefined) : value),
    optional ? schema.nullable() : schema
  );
};

const HAS_LETTER = /\p{L}/u;

const textField = (label, { min, max }) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be ${max} characters or fewer.`)
    .refine((v) => HAS_LETTER.test(v), `${label} must contain letters.`)
    .refine((v) => !/[<>{}]/.test(v), `${label} contains characters that are not allowed.`);

/** Fields shared by "add product" and "edit product" */
const productFields = {
  name: textField("Product name", { min: 2, max: 120 }),
  brand: textField("Brand", { min: 2, max: 80 }),
  shortDescription: z
    .string({ error: "Short description is required." })
    .trim()
    .min(10, "Short description must be at least 10 characters.")
    .max(200, "Short description must be 200 characters or fewer."),
  description: z
    .string({ error: "Full description is required." })
    .trim()
    .min(20, "Full description must be at least 20 characters.")
    .max(3000, "Full description must be 3000 characters or fewer."),
  category: objectId,
  gender: z.enum(["Men", "Women", "Unisex"], { error: "Choose Men, Women or Unisex." }).optional().default("Unisex"),
  // Admin-customizable: any short string shape-wise; existence in the
  // FragranceFamily collection is checked async in the controller.
  fragranceFamily: z.string().trim().max(40, "Fragrance family must be 40 characters or fewer.").optional().default(""),
  notesTop: optionalText(120, "Top notes"),
  notesHeart: optionalText(120, "Heart notes"),
  notesBase: optionalText(120, "Base notes"),
  concentration: z.string({ error: "Select a concentration." }).trim().min(2, "Select a concentration.").max(60, "Concentration must be 60 characters or fewer."),
  longevity: optionalText(60, "Longevity"),
  projection: optionalText(60, "Projection"),
  occasion: optionalText(60, "Occasion"),
  taxRate: numeric("Tax rate", { min: 0, max: 100, optional: true, fallback: 0 }),
  highlights: z
    .string()
    .optional()
    .default("")
    .transform((text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .refine((list) => list.length <= 8, "Add at most 8 highlights.")
    .refine((list) => list.every((line) => line.length <= 120), "Each highlight must be 120 characters or fewer."),
  isListed: booleanLike.optional().default(true),
  isFeatured: booleanLike.optional().default(false),
};

/** Price / stock fields – used for the first variant and for add/edit variant */
const variantFields = {
  size: numeric("Volume", { min: 1, max: 5000, integer: true }),
  price: numeric("Regular price", { min: 1, max: 10000000 }),
  salePrice: numeric("Sale price", { min: 1, max: 10000000, optional: true, fallback: null }),
  costPrice: numeric("Cost price", { min: 0, max: 10000000, optional: true, fallback: 0 }),
  stock: numeric("Stock", { min: 0, max: 1000000, integer: true }),
  lowStockThreshold: numeric("Low stock alert level", { min: 0, max: 100000, integer: true, optional: true, fallback: 5 }),
};

const priceRules = (data, ctx) => {
  if (data.salePrice !== null && data.salePrice !== undefined && data.salePrice >= data.price) {
    ctx.addIssue({ code: "custom", message: "Sale price must be lower than the regular price.", path: ["salePrice"] });
  }
  if (data.costPrice !== undefined && data.costPrice !== null && data.costPrice > data.price) {
    ctx.addIssue({ code: "custom", message: "Cost price cannot be higher than the regular price.", path: ["costPrice"] });
  }
};

// Add product = product fields + its first variant
const productSchema = z.object({ ...productFields, ...variantFields }).superRefine(priceRules);

// Edit product = product fields only (variants have their own pages)
const productUpdateSchema = z.object(productFields);

// Add / edit variant
const variantSchema = z
  .object({ ...variantFields, isAvailable: booleanLike.optional().default(true) })
  .superRefine(priceRules);

module.exports = { productSchema, productUpdateSchema, variantSchema, objectId };