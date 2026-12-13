
const { z } = require("zod");

// ------------------------------------------
// PASSWORD SCHEMA
// ------------------------------------------

const passwordSchema = z
  .string()
  .min(8, "Password must contain at least 8 characters")
  .regex(/[A-Z]/, "Password must contain one uppercase letter")
  .regex(/[a-z]/, "Password must contain one lowercase letter")
  .regex(/[0-9]/, "Password must contain one number")
  .regex(/[^A-Za-z0-9]/, "Password must contain one special character");

// ------------------------------------------
// SIGNUP SCHEMA
// ------------------------------------------

const signupSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(3, "Name must contain at least 3 characters")
      .max(50, "Name cannot exceed 50 characters"),

    username: z
      .string()
      .trim()
      .min(3, "Username must contain at least 3 characters")
      .max(30, "Username cannot exceed 30 characters")
      .regex(
        /^[a-zA-Z0-9_]+$/,
        "Username can contain only letters, numbers and underscores"
      ),

    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Please enter a valid email address"),

    password: passwordSchema,

    confirmPassword: z
      .string()
      .min(1, "Please confirm your password"),

    terms: z.literal("accepted", {
      error: "Please accept the Terms & Privacy Policy",
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

// ------------------------------------------
// PROFILE SCHEMA
// ------------------------------------------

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
    .refine((value) => {
      if (!value) return true;

      const date = new Date(value);

      return !Number.isNaN(date.getTime()) && date <= new Date();
    }, "Enter a valid date of birth"),

  gender: z.enum([
    "Male",
    "Female",
    "Non-binary",
    "Prefer not to say",
    "",
  ]),
});

// ------------------------------------------
// CHANGE PASSWORD SCHEMA
// ------------------------------------------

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

// ------------------------------------------
// CHANGE EMAIL SCHEMA
// ------------------------------------------

const changeEmailSchema = z.object({
  newEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address"),
});

// ------------------------------------------
// LOGIN SCHEMA
// ------------------------------------------

const loginSchema = z.object({
  email: z
    .string({ error: "Please enter your email address" })
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address"),
  password: z.string({ error: "Please enter your password" }).min(1, "Please enter your password"),
});

// ------------------------------------------
// FORGOT / RESET PASSWORD SCHEMAS
// ------------------------------------------

const forgotPasswordSchema = z.object({
  email: z
    .string({ error: "Please enter your email address" })
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address"),
});

const resetPasswordSchema = z
  .object({
    newPassword: passwordSchema,
    confirmPassword: z.string({ error: "Please confirm your password" }).min(1, "Please confirm your password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

// ------------------------------------------
// EXPORTS
// ------------------------------------------

module.exports = {
  signupSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  passwordSchema,
  profileSchema,
  changePasswordSchema,
  changeEmailSchema,
};
