/**
 * Creates (or promotes) an admin account. It never deletes data.
 *
 *   ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD='Str0ng!Pass' ADMIN_NAME='Admin' node scripts/createAdmin.js
 *
 * If a user with that email already exists it is promoted to admin and its
 * password is left unchanged unless ADMIN_RESET_PASSWORD=true is set.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { User } = require("../models");

const run = async () => {
  const email = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = String(process.env.ADMIN_PASSWORD || "");
  const name = String(process.env.ADMIN_NAME || "Admin").trim();

  if (!email || !password) {
    console.error("Set ADMIN_EMAIL and ADMIN_PASSWORD (and optionally ADMIN_NAME).");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("ADMIN_PASSWORD must be at least 8 characters.");
    process.exit(1);
  }
  if (!process.env.MONGO_URI) {
    console.error("MONGO_URI is not set.");
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);

  const existing = await User.findOne({ email });

  if (existing) {
    existing.role = "admin";
    existing.isVerified = true;
    existing.isBlocked = false;
    if (process.env.ADMIN_RESET_PASSWORD === "true") existing.password = await bcrypt.hash(password, 12);
    await existing.save();
    console.log(`Existing user ${email} is now an admin.`);
  } else {
    await User.create({
      name,
      email,
      password: await bcrypt.hash(password, 12),
      role: "admin",
      isVerified: true,
    });
    console.log(`Admin ${email} created.`);
  }

  await mongoose.disconnect();
};

run().catch((error) => {
  console.error("Failed to create admin:", error.message);
  process.exit(1);
});
