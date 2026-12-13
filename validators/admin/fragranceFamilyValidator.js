const { z } = require("zod");

// Same naming rules as categories: letters, spaces, &, ', hyphens, dots.
const fragranceFamilySchema = z.object({
  name: z
    .string({ error: "Fragrance family name is required." })
    .trim()
    .min(2, "Fragrance family name must be at least 2 characters.")
    .max(40, "Fragrance family name must be 40 characters or fewer.")
    .regex(/^\p{L}[\p{L} &'\-.]*$/u, "Fragrance family name can only contain letters, spaces, &, hyphens and dots (no numbers)."),
});

module.exports = { fragranceFamilySchema };
