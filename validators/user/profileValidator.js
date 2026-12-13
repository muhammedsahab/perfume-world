const { z } = require("zod");

const passwordSchema = z
  .string()
  .min(8, "Password must contain at least 8 characters")
  .regex(/[A-Z]/, "Password must contain one uppercase letter")
  .regex(/[a-z]/, "Password must contain one lowercase letter")
  .regex(/[0-9]/, "Password must contain one number")
  .regex(/[^A-Za-z0-9]/, "Password must contain one special character");

const profileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(3, "Name must contain at least 3 characters")
    .max(50, "Name cannot exceed 50 characters"),

  phone: z
    .string()
    .trim()
    .optional()
    .or(z.literal(""))
    .refine(
      (value) => !value || /^(?:\+91|0)?[6-9]\d{9}$/.test(value),
      "Enter a valid Indian mobile number"
    ),

  dateOfBirth: z
    .string()
    .optional()
    .or(z.literal(""))
    .superRefine((value, ctx) => {
      if (!value) return;

      const date = new Date(value);

      if (Number.isNaN(date.getTime())) {
        ctx.addIssue({ code: "custom", message: "Enter a valid date of birth." });
        return;
      }

      if (date > new Date()) {
        ctx.addIssue({ code: "custom", message: "Date of birth cannot be in the future." });
        return;
      }

      if (date < new Date("1900-01-01")) {
        ctx.addIssue({ code: "custom", message: "Enter a valid date of birth." });
      }
    }),

  gender: z.enum([
    "Male",
    "Female",
    "Non-binary",
    "Prefer not to say",
    "",
  ]),
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: passwordSchema,
    confirmNewPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: "New passwords do not match",
    path: ["confirmNewPassword"],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "New password must be different from current password",
    path: ["newPassword"],
  });

const changeEmailSchema = z
  .object({
    currentPassword: z.string().optional().default(""),
    newEmail: z
      .string({ error: "Please enter a valid email address" })
      .trim()
      .toLowerCase()
      .email("Please enter a valid email address"),
    confirmEmail: z.string().trim().toLowerCase().optional(),
  })
  .refine((data) => data.confirmEmail === undefined || data.confirmEmail === data.newEmail, {
    message: "The email addresses do not match",
    path: ["confirmEmail"],
  });

module.exports = {
  profileSchema,
  changePasswordSchema,
  changeEmailSchema,
};