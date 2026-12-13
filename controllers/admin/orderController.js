const { Order, User } = require("../../models");
const orderService = require("../../services/orderService");
const { generateInvoicePdf } = require("../../utils/invoicePdf");
const { isValidId, escapeRegex, single, toPositiveInt, buildQuery } = require("../../utils/helpers");

const PAGE_SIZE = 10;

const SORTS = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  "amount-high": { total: -1, createdAt: -1, _id: -1 },
  "amount-low": { total: 1, createdAt: -1, _id: -1 },
};

const STATUS_LABELS = {
  placed: "Pending (Placed)",
  confirmed: "Confirmed",
  shipped: "Shipped",
  out_for_delivery: "Out for Delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
  return_requested: "Return Requested",
  returned: "Returned",
};

const normalizeStatusInput = (raw) => {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, "_");
  if (cleaned === "pending") return "placed";
  return cleaned;
};

const strParam = (val) => (typeof val === "string" ? val.trim() : "");

const buildList = async (req, baseFilter, baseUrl) => {
  const q = strParam(single(req.query.q)).slice(0, 60);
  const rawStatus = strParam(single(req.query.status)).toLowerCase();
  const rawPayStatus = strParam(single(req.query.paymentStatus)).toLowerCase();
  const rawPayMethod = strParam(single(req.query.paymentMethod)).toLowerCase();
  const rawSort = strParam(single(req.query.sort)).toLowerCase();

  const status =
    rawStatus === "pending" && !baseFilter.status
      ? "pending"
      : Order.STATUSES.includes(rawStatus)
        ? rawStatus
        : "";
  const paymentStatus = ["pending", "paid"].includes(rawPayStatus) ? rawPayStatus : "";
  const paymentMethod = ["cod"].includes(rawPayMethod) ? rawPayMethod : "";
  const sortKey = Object.prototype.hasOwnProperty.call(SORTS, rawSort) ? rawSort : "newest";

  const filter = { ...baseFilter };

  if (status === "pending" && !baseFilter.status) {
    filter.status = { $in: ["placed", "confirmed"] };
  } else if (status && (!baseFilter.status || baseFilter.status.$in.includes(status))) {
    filter.status = status;
  }

  if (paymentStatus) filter.paymentStatus = paymentStatus;
  if (paymentMethod) filter.paymentMethod = paymentMethod;

  if (q) {
    const normalizedQ = q.replace(/^#/, "");
    const pattern = { $regex: escapeRegex(normalizedQ || q), $options: "i" };
    const users = await User.find({
      role: "customer",
      $or: [{ email: pattern }, { name: pattern }],
    })
      .select("_id")
      .limit(200)
      .lean();
    filter.$or = [
      { orderNumber: pattern },
      { "address.fullName": pattern },
      ...(users.length ? [{ user: { $in: users.map((u) => u._id) } }] : []),
    ];
  }

  const total = await Order.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(toPositiveInt(single(req.query.page), 1), totalPages);

  const orders = await Order.find(filter)
    .sort(SORTS[sortKey])
    .skip((page - 1) * PAGE_SIZE)
    .limit(PAGE_SIZE)
    .populate("user", "name email")
    .lean();

  const params = {
    q,
    status,
    paymentStatus,
    paymentMethod,
    sort: sortKey !== "newest" ? sortKey : "",
  };

  const hasFilters = Boolean(q || status || paymentStatus || paymentMethod || sortKey !== "newest");

  return {
    orders,
    filters: { q, status, paymentStatus, paymentMethod, sort: sortKey },
    hasFilters,
    statusLabels: STATUS_LABELS,
    clearUrl: baseUrl,
    pagination: {
      page,
      totalPages,
      total,
      start: total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1,
      end: Math.min(page * PAGE_SIZE, total),
      hasPrev: page > 1,
      hasNext: page < totalPages,
      prevUrl: `${baseUrl}?${buildQuery({ ...params, page: page - 1 })}`,
      nextUrl: `${baseUrl}?${buildQuery({ ...params, page: page + 1 })}`,
      pageUrl: (p) => `${baseUrl}?${buildQuery({ ...params, page: p })}`,
    },
  };
};

const getOrdersPage = async (req, res, next) => {
  try {
    return res.render("admin/orders", {
      title: "Orders | Perfume World",
      activeAdminPage: "orders",
      statuses: Order.STATUSES,
      ...(await buildList(req, {}, "/admin/orders")),
    });
  } catch (error) {
    next(error);
  }
};

const getReturnsPage = async (req, res, next) => {
  try {
    return res.render("admin/returns", {
      title: "Returns | Perfume World",
      activeAdminPage: "returns",
      statuses: ["return_requested", "returned"],
      ...(await buildList(req, { status: { $in: ["return_requested", "returned"] } }, "/admin/returns")),
    });
  } catch (error) {
    next(error);
  }
};

const getOrderDetails = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.redirect("/admin/orders");

    const order = await Order.findById(req.params.id).populate("user", "name email phone").lean();
    if (!order) return res.redirect("/admin/orders");

    return res.render("admin/order-details", {
      title: `Order #${order.orderNumber} | Perfume World`,
      activeAdminPage: "orders",
      order,
      statusLabels: STATUS_LABELS,
      nextStatuses: orderService.TRANSITIONS[order.status] || [],
    });
  } catch (error) {
    next(error);
  }
};

const updateOrderStatus = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid order." });

    const status = normalizeStatusInput(req.body.status);
    if (!Order.STATUSES.includes(status)) return res.status(400).json({ success: false, message: "Choose a valid status." });

    const note = String(req.body.note || "").trim().slice(0, 200);
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: "Order not found." });

    // Customer-only step
    if (status === "return_requested") {
      return res.status(409).json({ success: false, message: "A return can only be requested by the customer." });
    }

    const updated = await orderService.changeStatus(
      order,
      status,
      note || "Updated by admin",
      status === "cancelled" && note ? { cancellationReason: note } : {}
    );
    return res.json({
      success: true,
      message: `Order is now ${STATUS_LABELS[updated.status] || updated.status.replace(/_/g, " ")}.`,
      status: updated.status,
      paymentStatus: updated.paymentStatus,
    });
  } catch (error) {
    if (error instanceof orderService.OrderError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    next(error);
  }
};

const downloadInvoice = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) return res.redirect("/admin/orders");

    const order = await Order.findById(req.params.id).populate("user", "name email").lean();
    if (!order) return res.redirect("/admin/orders");

    const pdfBuffer = await generateInvoicePdf(order);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="invoice-${order.orderNumber}.pdf"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    return res.send(pdfBuffer);
  } catch (error) {
    return next(error);
  }
};

module.exports = { getOrdersPage, getReturnsPage, getOrderDetails, updateOrderStatus, downloadInvoice };