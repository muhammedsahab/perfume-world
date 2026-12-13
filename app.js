require("dotenv").config();

const express = require("express");
const path = require("path");
const passport = require("./config/passport");

const connectDB = require("./config/db");
const sessionMiddleware = require("./config/session");

// Routes
const authRoutes = require("./routes/user/authRoutes");
const userRoutes = require("./routes/user/userRoutes");
const addressRoutes = require("./routes/user/addressRoutes");
const adminRoutes = require("./routes/admin/adminRoutes");

// Middleware
const errorMiddleware = require("./middlewares/errorMiddleware");
const { notFoundMiddleware } = errorMiddleware;
const { csrfProtection } = require("./middlewares/csrf");
const storefrontLocals = require("./middlewares/storefront");

const app = express();

// ==========================================
// BASIC MIDDLEWARE
// ==========================================

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ==========================================
// EJS CONFIGURATION
// ==========================================

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// ==========================================
// STATIC FILES
// ==========================================

app.use(express.static(path.join(__dirname, "public")));

// ==========================================
// SESSION CONFIGURATION
// ==========================================

app.use(sessionMiddleware);

// ==========================================
// PASSPORT CONFIGURATION
// ==========================================

app.use(passport.initialize());
app.use(passport.session());

// ==========================================
// CSRF PROTECTION + STOREFRONT LOCALS
// ==========================================

app.use(csrfProtection);

// Logged-in customer, cart / wishlist counters and flash messages
// (the admin area has its own session checks and does not need them)
app.use((req, res, next) => {
  if (req.path.startsWith("/admin")) return next();
  return storefrontLocals(req, res, next);
});

// ==========================================
// ROUTES
// ==========================================

// User authentication
app.use("/", authRoutes);

// User pages
app.use("/", userRoutes);

// Address management
app.use("/", addressRoutes);

// Admin pages
app.use("/admin", adminRoutes);

// ==========================================
// ERROR HANDLING
// ==========================================

app.use(notFoundMiddleware);
app.use(errorMiddleware);



// ==========================================
// SERVER
// ==========================================

const PORT = process.env.PORT || 3000;

const startServer = async () => {
  try {
    await connectDB();

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Application startup failed:", error.message);
    process.exit(1);
  }
};



startServer();



module.exports = app;