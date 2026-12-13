const mongoose = require("mongoose");
const path = require("path");

const { User } = require("../../models");

// Render admin EJS pages
const renderAdmin = (res, page, data = {}, status = 200) => {
  return res.status(status).render(
    path.join(__dirname, "../../views/admin", `${page}.ejs`),
    data
  );
};

// Check MongoDB connection
const isDatabaseConnected = () => {
  return mongoose.connection.readyState === 1;
};

// GET: Admin Dashboard

// GET: Admin Dashboard
exports.getDashboardPage = async (req, res) => {
  try {
    if (!isDatabaseConnected()) {
      return renderAdmin(
        res,
        "dashboard",
        {
          title: "Admin Dashboard | Perfume World",
          adminName: req.session.adminName || "Admin",
          dashboardError: "Database connection unavailable.",
          stats: {
            totalCustomers: 0,
            newCustomers: 0
          },
          recentCustomers: [],
          currentDate: new Date()
        },
        503
      );
    }

    const now = new Date();

    const monthStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      1
    );

    const [totalCustomers, newCustomers, recentCustomers] =
      await Promise.all([
        User.countDocuments({ role: "customer" }),

        User.countDocuments({
          role: "customer",
          createdAt: { $gte: monthStart }
        }),

        User.find({ role: "customer" })
          .select("name email createdAt")
          .sort({ createdAt: -1 })
          .limit(5)
          .lean()
      ]);

    return renderAdmin(res, "dashboard", {
      title: "Admin Dashboard | Perfume World",
      adminName: req.session.adminName || "Admin",
      currentDate: now,
      stats: {
        totalCustomers,
        newCustomers
      },
      recentCustomers
    });

  } catch (error) {
    console.error("Admin Dashboard Error:", error);

    return renderAdmin(
      res,
      "dashboard",
      {
        title: "Admin Dashboard | Perfume World",
        adminName: req.session.adminName || "Admin",
        dashboardError: "Unable to load dashboard data.",
        stats: {
          totalCustomers: 0,
          newCustomers: 0
        },
        recentCustomers: [],
        currentDate: new Date()
      },
      500
    );
  }
};


// GET: User Management
exports.getUsersPage = async (req, res) => {
  try {
    if (!isDatabaseConnected()) {
      return renderAdmin(
        res,
        "user-management",
        {
          title: "User Management | Perfume World",
          currentPage: "users",
          users: [],
          stats: {
            total: 0,
            active: 0,
            blocked: 0,
            newThisMonth: 0,
          },
          error: "Database connection unavailable.",
        },
        503
      );
    }

    const dbUsers = await User.find({ role: "customer" })
      .sort({ createdAt: -1 })
      .lean();

    const users = dbUsers.map((user) => ({
      _id: user._id.toString(),
      name: user.name,
      email: user.email,
      phone: user.phone || "—",
      isBlocked: Boolean(user.isBlocked),
      createdAt: user.createdAt,
      tier: "Regular",
      ordersCount: 0,
      totalSpent: "₹0",
      walletBalance: "₹0",
    }));

    const totalCount = users.length;
    const activeCount = users.filter(
      (user) => !user.isBlocked
    ).length;

    const blockedCount = users.filter(
      (user) => user.isBlocked
    ).length;

    const oneMonthAgo = new Date(
      Date.now() - 30 * 24 * 60 * 60 * 1000
    );

    const newThisMonthCount = users.filter(
      (user) =>
        user.createdAt &&
        new Date(user.createdAt) >= oneMonthAgo
    ).length;

    return renderAdmin(res, "user-management", {
      title: "User Management | Perfume World",
      currentPage: "users",
      users,
      stats: {
        total: totalCount,
        active: activeCount,
        blocked: blockedCount,
        newThisMonth: newThisMonthCount,
      },
    });
  } catch (error) {
    console.error("Admin Users Page Error:", error);

    return renderAdmin(
      res,
      "user-management",
      {
        title: "User Management | Perfume World",
        currentPage: "users",
        users: [],
        stats: {
          total: 0,
          active: 0,
          blocked: 0,
          newThisMonth: 0,
        },
        error: "Unable to load users. Please try again.",
      },
      500
    );
  }
};

// POST: Block User
exports.postBlockUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        error: "Valid User ID is required.",
      });
    }

    // Prevent admin from blocking their own account
    if (req.session.adminId?.toString() === id) {
      return res.status(400).json({
        success: false,
        error: "Administrators cannot block their own account.",
      });
    }

    if (!isDatabaseConnected()) {
      return res.status(503).json({
        success: false,
        error: "Database connection unavailable.",
      });
    }

    const user = await User.findById(id);

    if (!user) {
      return res.status(404).json({
        success: false,
        error: "User account not found.",
      });
    }

    if (user.role === "admin") {
      return res.status(403).json({
        success: false,
        error: "Cannot block an administrator account.",
      });
    }

    user.isBlocked = true;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "User account has been blocked successfully.",
      user: {
        id,
        isBlocked: true,
      },
    });
  } catch (error) {
    console.error("Block User Error:", error);

    return res.status(500).json({
      success: false,
      error: "Server error blocking user.",
    });
  }
};

// POST: Unblock User
exports.postUnblockUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        error: "Valid User ID is required.",
      });
    }

    if (!isDatabaseConnected()) {
      return res.status(503).json({
        success: false,
        error: "Database connection unavailable.",
      });
    }

    const user = await User.findById(id);

    if (!user) {
      return res.status(404).json({
        success: false,
        error: "User account not found.",
      });
    }

    if (user.role === "admin") {
      return res.status(403).json({
        success: false,
        error: "Cannot modify an administrator account.",
      });
    }

    user.isBlocked = false;
    await user.save();

    return res.status(200).json({
      success: true,
      message: "User account has been unblocked successfully.",
      user: {
        id,
        isBlocked: false,
      },
    });
  } catch (error) {
    console.error("Unblock User Error:", error);

    return res.status(500).json({
      success: false,
      error: "Server error unblocking user.",
    });
  }
};

// GET: User Profile Details (read-only: admins can view, block or unblock, never edit)
exports.getUserProfile = async (req, res, next) => {
  try {
    const id = req.params.id || req.params.userId;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.redirect("/admin/users");
    }

    const { Address, Order, Wishlist } = require("../../models");

    const user = await User.findOne({
      _id: id,
      role: "customer",
    })
      .select("-password")
      .lean();

    if (!user) {
      return res.redirect("/admin/users");
    }

    const [addresses, orders, orderStats, wishlist] = await Promise.all([
      Address.find({ userId: user._id }).sort({ createdAt: -1 }).lean(),
      Order.find({ user: user._id }).sort({ createdAt: -1 }).limit(5).lean(),
      Order.aggregate([
        { $match: { user: user._id, status: { $nin: ["cancelled", "returned"] } } },
        { $group: { _id: null, count: { $sum: 1 }, spent: { $sum: "$total" } } },
      ]),
      Wishlist.findOne({ user: user._id }).select("items").lean(),
    ]);

    return renderAdmin(res, "user-profile", {
      title: "User Profile | Perfume World",
      currentPage: "users",
      activeAdminPage: "users",
      user,
      addresses,
      orders,
      stats: {
        orders: orderStats[0]?.count || 0,
        spent: orderStats[0]?.spent || 0,
        wishlist: wishlist?.items?.length || 0,
      },
    });
  } catch (error) {
    next(error);
  }
};