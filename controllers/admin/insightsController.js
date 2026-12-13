const { Order, Product, User, Review, Category } = require("../../models");
const reviewService = require("../../services/reviewService");
const { isValidId, single, toPositiveInt, buildQuery, escapeRegex } = require("../../utils/helpers");

const days = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
const COUNTED = { status: { $nin: ["cancelled", "returned"] } };

// ---------------- DASHBOARD ----------------
const pctDeltaDash = (curr, prev) => {
  if (!prev && !curr) return { text: "—", direction: "flat" };
  if (!prev) return { text: "New", direction: "up" };
  const pct = Math.round(((curr - prev) / Math.abs(prev)) * 100);
  if (pct === 0) return { text: "0%", direction: "flat" };
  return { text: `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`, direction: pct > 0 ? "up" : "down" };
};

const getDashboardPage = async (req, res, next) => {
  try {
    const requestedRange = Number(single(req.query.range));
    const rangeDays = [7, 30, 365].includes(requestedRange) ? requestedRange : 30;
    const now = new Date();
    const since = days(rangeDays);
    const prevSince = days(rangeDays * 2);
    const counted = (o) => o.status !== "cancelled" && o.status !== "returned";
    const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

    const [users, products, orders, revenueAgg, recentOrders, lowStock, rangeOrders, recentUsers, recentReviews, productDates, userDates] = await Promise.all([
      User.countDocuments({ role: "customer" }),
      Product.countDocuments({ isDeleted: false }),
      Order.countDocuments({}),
      Order.aggregate([{ $match: COUNTED }, { $group: { _id: null, total: { $sum: "$total" } } }]),
      Order.find({}).sort({ createdAt: -1, _id: -1 }).limit(5).populate("user", "name").lean(),
      Product.find({ isDeleted: false, $or: [{ hasLowStock: true }, { totalStock: 0 }] }).sort({ totalStock: 1, createdAt: -1 }).limit(4).select("name totalStock").lean(),
      Order.find({ createdAt: { $gte: prevSince, $lte: now } }).select("status total createdAt items").lean(),
      User.find({ role: "customer" }).sort({ createdAt: -1 }).limit(3).select("name createdAt").lean(),
      Review.find({ rating: 5, isHidden: false }).sort({ createdAt: -1 }).limit(3).populate("product", "name").lean(),
      Product.find({ isDeleted: false, createdAt: { $gte: days(Math.max(rangeDays, 56)) } }).select("createdAt").lean(),
      User.find({ role: "customer", createdAt: { $gte: prevSince } }).select("createdAt").lean(),
    ]);

    const currOrders = rangeOrders.filter((o) => new Date(o.createdAt) >= since && counted(o));
    const prevOrders = rangeOrders.filter((o) => new Date(o.createdAt) < since && counted(o));
    const sumTotal = (list) => round2(list.reduce((s, o) => s + Number(o.total || 0), 0));
    const revenueCurr = sumTotal(currOrders);
    const revenuePrev = sumTotal(prevOrders);

    const newCurr = userDates.filter((u) => new Date(u.createdAt) >= since).length;
    const newPrev = userDates.length - newCurr;
    const addedCurr = productDates.filter((p) => new Date(p.createdAt) >= since).length;
    const addedPrev = productDates.filter((p) => new Date(p.createdAt) >= prevSince && new Date(p.createdAt) < since).length;

    const deltas = {
      revenue: pctDeltaDash(revenueCurr, revenuePrev),
      orders: pctDeltaDash(currOrders.length, prevOrders.length),
      customers: pctDeltaDash(newCurr, newPrev),
      products: pctDeltaDash(addedCurr, addedPrev),
    };

    // Sparklines: last 14 days (daily revenue / orders / new customers)
    const last14 = [];
    const revByDay = new Map();
    const ordByDay = new Map();
    for (const o of currOrders) {
      const k = dayKey(o.createdAt);
      if (days(14) <= new Date(o.createdAt)) {
        revByDay.set(k, (revByDay.get(k) || 0) + Number(o.total || 0));
        ordByDay.set(k, (ordByDay.get(k) || 0) + 1);
      }
    }
    const custByDay = new Map();
    for (const u of userDates) {
      const k = dayKey(u.createdAt);
      if (days(14) <= new Date(u.createdAt)) custByDay.set(k, (custByDay.get(k) || 0) + 1);
    }
    for (let i = 13; i >= 0; i -= 1) {
      const k = dayKey(new Date(Date.now() - i * 86400000));
      last14.push({ revenue: round2(revByDay.get(k) || 0), orders: ordByDay.get(k) || 0, customers: custByDay.get(k) || 0 });
    }
    const sparklines = {
      revenue: last14.map((d) => d.revenue),
      orders: last14.map((d) => d.orders),
      customers: last14.map((d) => d.customers),
    };

    // Products mini bars: additions per week, last 8 weeks
    const productWeeks = new Array(8).fill(0);
    for (const p of productDates) {
      const ageDays = Math.floor((now - new Date(p.createdAt)) / 86400000);
      const weekIdx = 7 - Math.floor(ageDays / 7);
      if (weekIdx >= 0 && weekIdx < 8) productWeeks[weekIdx] += 1;
    }

    // Sales chart series for the selected range
    let chartSeries = [];
    if (rangeDays === 365) {
      for (let w = 51; w >= 0; w -= 1) {
        const start = new Date(now.getTime() - (w + 1) * 7 * 86400000);
        const end = new Date(now.getTime() - w * 7 * 86400000);
        const value = round2(currOrders.filter((o) => new Date(o.createdAt) > start && new Date(o.createdAt) <= end).reduce((s, o) => s + Number(o.total || 0), 0));
        chartSeries.push({
          label: start.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
          value,
        });
      }
    } else {
      const byDay = new Map();
      for (const o of currOrders) byDay.set(dayKey(o.createdAt), (byDay.get(dayKey(o.createdAt)) || 0) + Number(o.total || 0));
      for (let i = rangeDays - 1; i >= 0; i -= 1) {
        const d = new Date(Date.now() - i * 86400000);
        chartSeries.push({
          label: rangeDays === 7
            ? d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })
            : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
          value: round2(byDay.get(dayKey(d)) || 0),
        });
      }
    }

    // Top selling fragrances (current period, by revenue)
    const prodAgg = new Map();
    for (const o of currOrders) {
      for (const i of o.items || []) {
        if (i.status !== "active") continue;
        const key = String(i.product);
        const agg = prodAgg.get(key) || { _id: key, name: i.name, brand: i.brand || "", image: i.image || "", units: 0, revenue: 0 };
        agg.units += Number(i.quantity || 0);
        agg.revenue = round2(agg.revenue + Number(i.lineTotal || 0));
        prodAgg.set(key, agg);
      }
    }
    const topSelling = [...prodAgg.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 3);

    const activity = [
      ...recentOrders.map((o) => ({ kind: "order", text: `New Order from ${o.user?.name || "a customer"}`, at: o.createdAt })),
      ...recentUsers.map((u) => ({ kind: "user", text: "New Customer registered", at: u.createdAt })),
      ...recentReviews.map((r) => ({ kind: "review", text: `${r.rating}-Star Review for ${r.product?.name || "a product"}`, at: r.createdAt })),
    ]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 4);

    return res.render("admin/dashboard", {
      title: "Admin Dashboard | Perfume World",
      activeAdminPage: "dashboard",
      stats: { users, products, orders, revenue: revenueAgg[0]?.total || 0 },
      kpis: { revenue: revenueCurr, orders: currOrders.length, customers: users, products },
      deltas,
      sparklines,
      productWeeks,
      chartSeries,
      chartRange: rangeDays,
      recentOrders,
      lowStock,
      activity,
      topSelling,
    });
  } catch (error) {
    next(error);
  }
};

// ---------------- SALES & REPORTS (ANALYTICS) ----------------
const { generateAnalyticsPdf } = require("../../utils/analyticsPdf");

const REPORT_RANGES = [7, 30, 90, 365];
const TXN_PAGE_SIZE = 5;
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const pctDelta = (curr, prev) => {
  if (!prev && !curr) return { text: "—", direction: "flat" };
  if (!prev) return { text: "New", direction: "up" };
  const pct = Math.round(((curr - prev) / Math.abs(prev)) * 100);
  if (pct === 0) return { text: "0%", direction: "flat" };
  return { text: `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`, direction: pct > 0 ? "up" : "down" };
};

const dateKey = (d) => d.toISOString().slice(0, 10);

/**
 * Builds the Sales & Reports dataset from real orders.
 * Revenue/profit exclude cancelled + returned orders (and cancelled items).
 * Profit is estimated from CURRENT variant costs (orders store no cost snapshot).
 */
const buildReport = async (req) => {
  const requestedRange = Number(single(req.query.range));
  const rangeDays = REPORT_RANGES.includes(requestedRange) ? requestedRange : 30;
  const categoryId = isValidId(single(req.query.category)) ? String(single(req.query.category)) : "";
  const brand = String(single(req.query.brand) || "").trim().slice(0, 80);
  const paymentMethod = single(req.query.paymentMethod) === "cod" ? "cod" : "";
  const hasItemFilter = Boolean(categoryId || brand);

  const since = days(rangeDays);
  const prevSince = days(rangeDays * 2);
  const match = { createdAt: { $gte: prevSince, $lte: new Date() } };
  if (paymentMethod) match.paymentMethod = paymentMethod;

  const [ordersRaw, products, categories, brands] = await Promise.all([
    Order.find(match).populate("user", "name email").sort({ createdAt: -1 }).lean(),
    Product.find({}).select("name brand category variants").lean(),
    Category.find({}).select("name isDeleted").lean(),
    Product.distinct("brand", { isDeleted: false }),
  ]);

  const productMap = new Map();
  for (const p of products) {
    const costs = new Map((p.variants || []).map((v) => [String(v._id), Number(v.costPrice || 0)]));
    productMap.set(String(p._id), { name: p.name, brand: p.brand, category: String(p.category), costs });
  }
  const categoryNames = new Map(categories.map((c) => [String(c._id), c.name]));
  const activeCategories = categories
    .filter((c) => !c.isDeleted)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({ _id: String(c._id), name: c.name }));

  const filterProductIds = new Set();
  if (hasItemFilter) {
    for (const p of products) {
      if (categoryId && String(p.category) !== categoryId) continue;
      if (brand && p.brand !== brand) continue;
      filterProductIds.add(String(p._id));
    }
  }
  const applyFilter = (list) =>
    hasItemFilter ? list.filter((o) => (o.items || []).some((i) => filterProductIds.has(String(i.product)))) : list;

  const currAll = applyFilter(ordersRaw.filter((o) => new Date(o.createdAt) >= since));
  const prevAll = applyFilter(ordersRaw.filter((o) => new Date(o.createdAt) < since));

  const compute = (list) => {
    const counted = list.filter((o) => o.status !== "cancelled" && o.status !== "returned");
    let revenue = 0;
    let profit = 0;
    for (const o of counted) {
      revenue += Number(o.total || 0);
      for (const i of o.items || []) {
        if (i.status !== "active") continue;
        const cost = productMap.get(String(i.product))?.costs.get(String(i.variantId)) || 0;
        profit += Number(i.lineTotal || 0) - cost * Number(i.quantity || 0);
      }
    }
    revenue = round2(revenue);
    return {
      revenue,
      ordersCount: counted.length,
      aov: counted.length ? Math.round(revenue / counted.length) : 0,
      profit: round2(profit),
    };
  };

  const curr = compute(currAll);
  const prev = compute(prevAll);
  const deltas = {
    revenue: pctDelta(curr.revenue, prev.revenue),
    orders: pctDelta(curr.ordersCount, prev.ordersCount),
    aov: pctDelta(curr.aov, prev.aov),
    profit: pctDelta(curr.profit, prev.profit),
  };

  // Daily series (last rangeDays days, UTC dates like the old aggregate)
  const seriesByDate = new Map();
  for (const o of currAll) {
    if (o.status === "cancelled" || o.status === "returned") continue;
    const key = dateKey(new Date(o.createdAt));
    seriesByDate.set(key, (seriesByDate.get(key) || 0) + Number(o.total || 0));
  }
  const dailySeries = [];
  for (let i = rangeDays - 1; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 86400000);
    const key = dateKey(d);
    dailySeries.push({
      date: key,
      label: d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" }),
      dayLabel: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
      revenue: round2(seriesByDate.get(key) || 0),
    });
  }

  // Category revenue + top products + best brand from counted orders
  const catRevenue = new Map();
  const prodAgg = new Map();
  const brandRevenue = new Map();
  for (const o of currAll) {
    if (o.status === "cancelled" || o.status === "returned") continue;
    for (const i of o.items || []) {
      if (i.status !== "active") continue;
      if (hasItemFilter && !filterProductIds.has(String(i.product))) continue;
      const meta = productMap.get(String(i.product));
      const catName = (meta && categoryNames.get(meta.category)) || "Uncategorized";
      catRevenue.set(catName, (catRevenue.get(catName) || 0) + Number(i.lineTotal || 0));
      brandRevenue.set(i.brand || meta?.brand || "Unknown", (brandRevenue.get(i.brand || meta?.brand || "Unknown") || 0) + Number(i.lineTotal || 0));
      const key = String(i.product);
      const agg = prodAgg.get(key) || { _id: key, name: i.name, brand: i.brand || meta?.brand || "", image: i.image || "", units: 0, revenue: 0 };
      agg.units += Number(i.quantity || 0);
      agg.revenue = round2(agg.revenue + Number(i.lineTotal || 0));
      prodAgg.set(key, agg);
    }
  }
  const categoryTotal = [...catRevenue.values()].reduce((a, b) => a + b, 0) || 1;
  const categoryRevenue = [...catRevenue.entries()]
    .map(([name, revenue]) => ({ name, revenue: round2(revenue), share: Math.round((revenue / categoryTotal) * 100) }))
    .sort((a, b) => b.revenue - a.revenue);
  const topProducts = [...prodAgg.values()].sort((a, b) => b.units - a.units || b.revenue - a.revenue).slice(0, 5);
  const bestBrand = [...brandRevenue.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "—";

  // New vs returning customers (first-ever order before the period = returning)
  const firstOrderAgg = await Order.aggregate([{ $group: { _id: "$user", firstAt: { $min: "$createdAt" } } }]);
  const firstOrderAt = new Map(firstOrderAgg.map((r) => [String(r._id), new Date(r.firstAt)]));
  const currUserIds = [...new Set(currAll.map((o) => String(o.user?._id || o.user)))];
  let newCustomers = 0;
  let returningCustomers = 0;
  for (const uid of currUserIds) {
    const first = firstOrderAt.get(uid);
    if (first && first >= since) newCustomers += 1;
    else returningCustomers += 1;
  }
  const totalCustomers = currUserIds.length;
  const customerSplit = totalCustomers
    ? {
        newPct: Math.round((newCustomers / totalCustomers) * 100),
        returningPct: Math.round((returningCustomers / totalCustomers) * 100),
      }
    : { newPct: 0, returningPct: 0 };

  const insight = {
    topCategory: categoryRevenue[0] || null,
    bestBrand,
    returningPct: customerSplit.returningPct,
  };

  // Recent transactions (all statuses, newest first, server pagination)
  const txnTotal = currAll.length;
  const txnTotalPages = Math.max(1, Math.ceil(txnTotal / TXN_PAGE_SIZE));
  const txnPage = Math.min(toPositiveInt(single(req.query.txnPage), 1), txnTotalPages);
  const statusLabelFor = (o) => {
    if (o.status === "cancelled") return { text: "Cancelled", cls: "out" };
    if (o.status === "returned") return { text: "Returned", cls: "out" };
    if (o.status === "return_requested") return { text: "Return requested", cls: "low" };
    if (o.paymentStatus === "paid") return { text: "Completed", cls: "ok" };
    return { text: "Pending", cls: "low" };
  };
  const transactions = currAll.slice((txnPage - 1) * TXN_PAGE_SIZE, txnPage * TXN_PAGE_SIZE).map((o) => ({
    _id: String(o._id),
    invoiceNo: `INV-${o.orderNumber}`,
    orderNumber: o.orderNumber,
    customerName: o.user?.name || o.address?.fullName || "Customer",
    customerEmail: o.user?.email || "",
    total: o.total,
    methodLabel: o.paymentMethod === "cod" ? "Cash on Delivery" : String(o.paymentMethod || "").toUpperCase(),
    statusLabel: statusLabelFor(o),
  }));

  const filterParams = {
    range: rangeDays === 30 ? "" : String(rangeDays),
    category: categoryId,
    brand,
    paymentMethod,
  };
  const totalCustomersAll = await User.countDocuments({ role: "customer" });

  return {
    rangeDays,
    sinceLabel: since.toLocaleDateString("en-IN"),
    untilLabel: new Date().toLocaleDateString("en-IN"),
    filters: { range: rangeDays, category: categoryId, brand, paymentMethod },
    hasFilters: Boolean(categoryId || brand || paymentMethod || rangeDays !== 30),
    categories: activeCategories,
    brands: brands.sort((a, b) => String(a).localeCompare(String(b))),
    revenue: curr.revenue,
    ordersCount: curr.ordersCount,
    aov: curr.aov,
    profit: curr.profit,
    deltas,
    dailySeries,
    defaultBucket: rangeDays > 45 ? "weekly" : "daily",
    categoryRevenue,
    topCategory: categoryRevenue[0] || null,
    topProducts,
    insight,
    customers: { newCount: newCustomers, returningCount: returningCustomers, totalInPeriod: totalCustomers, totalAll: totalCustomersAll, ...customerSplit },
    transactions,
    txnPagination: {
      page: txnPage,
      totalPages: txnTotalPages,
      total: txnTotal,
      start: txnTotal === 0 ? 0 : (txnPage - 1) * TXN_PAGE_SIZE + 1,
      end: Math.min(txnPage * TXN_PAGE_SIZE, txnTotal),
      hasPrev: txnPage > 1,
      hasNext: txnPage < txnTotalPages,
      prevUrl: `/admin/analytics?${buildQuery({ ...filterParams, txnPage: txnPage - 1 })}`,
      nextUrl: `/admin/analytics?${buildQuery({ ...filterParams, txnPage: txnPage + 1 })}`,
    },
    exportParams: buildQuery(filterParams),
  };
};

const getAnalyticsPage = async (req, res, next) => {
  try {
    const report = await buildReport(req);
    return res.render("admin/analytics", {
      title: "Sales & Reports | Perfume World",
      activeAdminPage: "analytics",
      report,
    });
  } catch (error) {
    next(error);
  }
};

const exportAnalyticsPdf = async (req, res, next) => {
  try {
    const report = await buildReport(req);
    const pdfBuffer = await generateAnalyticsPdf({ ...report, transactions: report.transactions });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="sales-report-${report.rangeDays}d.pdf"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    return res.send(pdfBuffer);
  } catch (error) {
    next(error);
  }
};

// ---------------- OFFERS (products with a sale price) ----------------
const getOffersPage = async (req, res, next) => {
  try {
    const products = await Product.find({
      isDeleted: false,
      "variants.salePrice": { $exists: true, $ne: null },
    })
      .sort({ updatedAt: -1 })
      .limit(100)
      .select("name brand images variants isListed")
      .lean();

    const offers = products
      .map((p) => ({
        ...p,
        deals: p.variants.filter((v) => v.salePrice && v.salePrice < v.price).map((v) => ({
          _id: v._id, size: v.size, price: v.price, salePrice: v.salePrice, percent: Math.round(((v.price - v.salePrice) / v.price) * 100),
        })),
      }))
      .filter((p) => p.deals.length);

    return res.render("admin/offers", { title: "Offers | Perfume World", activeAdminPage: "offers", offers });
  } catch (error) {
    next(error);
  }
};

// ---------------- REVIEWS ----------------
const getReviewsPage = async (req, res, next) => {
  try {
    const q = String(single(req.query.q) || "").trim().slice(0, 60);
    const rating = [1, 2, 3, 4, 5].includes(Number(single(req.query.rating))) ? Number(single(req.query.rating)) : 0;
    const visibility = ["visible", "hidden"].includes(single(req.query.visibility)) ? single(req.query.visibility) : "";

    const filter = {};
    if (rating) filter.rating = rating;
    if (visibility) filter.isHidden = visibility === "hidden";
    if (q) {
      const products = await Product.find({ name: { $regex: escapeRegex(q), $options: "i" } }).select("_id").limit(50).lean();
      filter.product = { $in: products.map((p) => p._id) };
    }

    const limit = 10;
    const total = await Review.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(toPositiveInt(single(req.query.page), 1), totalPages);

    const reviews = await Review.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
      .populate("product", "name").populate("user", "name email").lean();

    const params = { q, rating: rating || "", visibility };

    return res.render("admin/reviews", {
      title: "Reviews | Perfume World",
      activeAdminPage: "reviews",
      reviews,
      filters: { q, rating, visibility },
      clearUrl: "/admin/reviews",
      pagination: {
        page, totalPages, total, hasPrev: page > 1, hasNext: page < totalPages,
        prevUrl: `/admin/reviews?${buildQuery({ ...params, page: page - 1 })}`,
        nextUrl: `/admin/reviews?${buildQuery({ ...params, page: page + 1 })}`,
      },
    });
  } catch (error) {
    next(error);
  }
};

const toggleReview = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid review." });

    const review = await Review.findById(req.params.id);
    if (!review) return res.status(404).json({ success: false, message: "Review not found." });

    review.isHidden = !review.isHidden;
    await review.save();
    await reviewService.refreshProductRating(review.product);

    return res.json({ success: true, message: review.isHidden ? "Review hidden from the store." : "Review is visible again." });
  } catch (error) {
    next(error);
  }
};

module.exports = { getDashboardPage, getAnalyticsPage, exportAnalyticsPdf, getOffersPage, getReviewsPage, toggleReview };