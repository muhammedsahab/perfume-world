const { z } = require("zod");

const dateField = (label) =>
  z
    .string({ error: `${label} is required.` })
    .min(1, `${label} is required.`)
    .transform((value, ctx) => {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) {
        ctx.addIssue({ code: "custom", message: `${label} is not a valid date.` });
        return z.NEVER;
      }
      return date;
    });

const couponSchema = z
  .object({
    code: z
      .string({ error: "Coupon code is required." })
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{3,20}$/, "Coupon code must be 3-20 letters or numbers."),
    description: z.string().trim().max(200, "Description must be 200 characters or fewer.").optional().default(""),
    discountType: z.enum(["percent", "flat"], { error: "Choose a discount type." }),
    discountValue: z.coerce.number({ error: "Discount value must be a number." }).min(1, "Discount value must be at least 1."),
    minPurchase: z.coerce.number().min(0, "Minimum purchase cannot be negative.").optional().default(0),
    maxDiscount: z.coerce.number().min(0, "Maximum discount cannot be negative.").optional().default(0),
    startsAt: dateField("Start date"),
    expiresAt: dateField("Expiry date"),
    allowPastStart: z.boolean().optional().default(false),
    isActive: z
      .union([z.boolean(), z.string()])
      .transform((v) => v === true || v === "true" || v === "on")
      .optional()
      .default(true),
  })
  .superRefine((data, ctx) => {
    if (data.discountType === "percent" && data.discountValue > 90) {
      ctx.addIssue({ code: "custom", message: "A percentage discount cannot exceed 90%.", path: ["discountValue"] });
    }
    if (data.expiresAt <= data.startsAt) {
      ctx.addIssue({ code: "custom", message: "Expiry date must be after the start date.", path: ["expiresAt"] });
    }

    const twoYears = 2 * 365 * 24 * 60 * 60 * 1000;
    if (data.expiresAt.getTime() - data.startsAt.getTime() > twoYears) {
      ctx.addIssue({ code: "custom", message: "A coupon cannot be valid for more than 2 years.", path: ["expiresAt"] });
    }

    // Dates in the past are rejected (a 5 minute grace covers the time the form was open).
    // When editing, an unchanged start date is allowed (see controller: allowPastStart).
    const grace = Date.now() - 5 * 60 * 1000;
    if (!data.allowPastStart && data.startsAt.getTime() < grace) {
      ctx.addIssue({ code: "custom", message: "Start date cannot be in the past.", path: ["startsAt"] });
    }
    if (data.expiresAt.getTime() < Date.now()) {
      ctx.addIssue({ code: "custom", message: "Expiry date must be in the future.", path: ["expiresAt"] });
    }
  });

module.exports = { couponSchema };