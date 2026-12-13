const { z } = require("zod");

const booleanLike = z
  .union([z.boolean(), z.string()])
  .transform((value) => value === true || value === "true" || value === "on" || value === "1");

const categorySchema = z.object({
  name: z
    .string({ error: "Category name is required." })
    .trim()
    .min(2, "Category name must be at least 2 characters.")
    .max(60, "Category name must be 60 characters or fewer.")
    .regex(/^\p{L}[\p{L} &'\-.]*$/u, "Category name can only contain letters, spaces, & and hyphens (no numbers)."),
  description: z
    .string()
    .trim()
    .max(300, "Description must be 300 characters or fewer.")
    .optional()
    .default(""),
  isListed: booleanLike.optional().default(true),
});

const listQuerySchema = z.object({
  q: z.string().trim().max(60).optional().default(""),
  status: z.enum(["all", "listed", "unlisted"]).optional().default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().refine((n) => [5, 10, 20, 50].includes(n)).optional().default(10),
});

module.exports = { categorySchema, listQuerySchema };