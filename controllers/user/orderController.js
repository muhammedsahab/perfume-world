
const { Order } = require("../../models");
const orderService = require("../../services/orderService");
const { generateInvoicePdf } = require("../../utils/invoicePdf");
const {
  isValidId,
  toPositiveInt,
  single,
  escapeRegex,
} = require("../../utils/helpers");

const PAGE_SIZE = 8;

const wantsJson = (req) =>
  req.xhr ||
  req.headers.accept?.includes("application/json") ||
  req.headers["content-type"]?.includes("application/json") ||
  Boolean(req.headers["x-csrf-token"]);

// =====================================================
// PLACE ORDER
// =====================================================

const placeOrder = async (req, res, next) => {
  try {
    const order = await orderService.placeOrder({
      userId: req.user._id,
      addressId: req.body.addressId,
      paymentMethod: req.body.paymentMethod,
      deliveryOption: req.body.deliveryOption || "standard",
      couponCode: req.session.couponCode || "",
      notes: req.body.notes || "",
    });

    delete req.session.couponCode;

    return res.status(201).json({
      success: true,
      message: "Your order has been placed successfully!",
      redirect: `/orders/${order._id}/success`,
      orderId: order._id,
      orderNumber: order.orderNumber,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
    });
  } catch (error) {
    if (error instanceof orderService.OrderError) {
      return res.status(error.statusCode || 400).json({
        success: false,
        message: error.message,
        redirect: error.redirect || null,
      });
    }

    return next(error);
  }
};


// =====================================================
// MY ORDERS - SEARCH, FILTER AND PAGINATION
// =====================================================

const getMyOrders = async (req, res, next) => {
  try {
    const userId = req.user._id;

    const rawStatus = single(req.query.status);
    const status = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
    const rawQ = single(req.query.q);
    const q = typeof rawQ === "string" ? rawQ.trim().slice(0, 60) : "";

    const page = Math.max(
      1,
      toPositiveInt(single(req.query.page), 1)
    );

    const filter = { user: userId };
    let activeStatus = "";

    if (status === "pending") {
      filter.status = { $in: ["placed", "confirmed"] };
      activeStatus = "pending";
    } else if (status && Order.STATUSES.includes(status)) {
      filter.status = status;
      activeStatus = status;
    }

    if (q) {
      const normalizedQ = q.replace(/^#/, "");
      const escapedQuery = escapeRegex(normalizedQ || q);
      const regex = new RegExp(escapedQuery, "i");

      filter.$or = [
        { orderNumber: regex },
        { "items.name": regex },
      ];
    }

    const total = await Order.countDocuments(filter);

    const totalPages = Math.max(
      1,
      Math.ceil(total / PAGE_SIZE)
    );

    const currentPage = Math.min(page, totalPages);

    const orders = await Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((currentPage - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean();

    const pageUrl = (nextPage) => {
      const params = new URLSearchParams();

      if (activeStatus) params.set("status", activeStatus);
      if (q) params.set("q", q);

      params.set("page", nextPage);

      return `/my-orders?${params.toString()}`;
    };

    return res.render("user/my-orders", {
      title: "My Orders | Perfume World",
      activePage: "orders",
      orders,
      status: activeStatus,
      statuses: Order.STATUSES,
      q,
      page: currentPage,
      totalPages,
      total,
      pageUrl,
    });
  } catch (error) {
    return next(error);
  }
};

// =====================================================
// FIND CUSTOMER'S OWN ORDER
// =====================================================

const findOwnOrder = async (req, res) => {
  const orderId = req.params.id;

  if (!isValidId(orderId)) {
    req.flash("error", "Order not found.");
    res.redirect("/my-orders");
    return null;
  }

  const order = await Order.findOne({
    _id: orderId,
    user: req.user._id,
  })
    .populate("user", "name email phone")
    .lean();

  if (!order) {
    req.flash("error", "Order not found.");
    res.redirect("/my-orders");
    return null;
  }

  return order;
};

// =====================================================
// ORDER DETAILS
// =====================================================

const getOrderDetails = async (req, res, next) => {
  try {
    const order = await findOwnOrder(req, res);

    if (!order) return;

    return res.render("user/order-details", {
      title: `Order #${order.orderNumber} | Perfume World`,
      activePage: "orders",
      order,
    });
  } catch (error) {
    return next(error);
  }
};

// =====================================================
// ORDER SUCCESS PAGE
// =====================================================

const getOrderSuccess = async (req, res, next) => {
  try {
    const order = await findOwnOrder(req, res);

    if (!order) return;

    return res.render("user/order-success", {
      title: "Order Placed Successfully | Perfume World",
      activePage: "orders",
      order,
    });
  } catch (error) {
    return next(error);
  }
};

// =====================================================
// DOWNLOAD INVOICE
// =====================================================

const downloadInvoice = async (req, res, next) => {
  try {
    if (!isValidId(req.params.id)) {
      req.flash("error", "Order not found.");
      return res.redirect("/my-orders");
    }

    const order = await Order.findOne({
      _id: req.params.id,
      user: req.user._id,
    })
      .populate("user", "name email")
      .lean();

    if (!order) {
      req.flash("error", "Order not found.");
      return res.redirect("/my-orders");
    }

    const pdfBuffer = await generateInvoicePdf(order);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="invoice-${order.orderNumber}.pdf"`
    );
    res.setHeader("Content-Length", pdfBuffer.length);

    return res.send(pdfBuffer);
  } catch (error) {
    return next(error);
  }
};

// =====================================================
// CANCEL FULL ORDER
// =====================================================

const cancelOrder = async (req, res, next) => {
  try {
    const reason = String(req.body.reason || "").trim();

    const order = await orderService.cancelOwnOrder(
      req.user._id,
      req.params.id,
      reason
    );

    if (wantsJson(req)) {
      return res.json({
        success: true,
        message: "Your order has been cancelled.",
        order,
      });
    }

    req.flash("success", "Your order has been cancelled.");

    return res.redirect(`/orders/${req.params.id}`);
  } catch (error) {
    if (error instanceof orderService.OrderError) {
      if (wantsJson(req)) {
        return res.status(error.statusCode || 400).json({
          success: false,
          message: error.message,
        });
      }
      req.flash("error", error.message);
      return res.redirect(
        error.statusCode === 404 ? "/my-orders" : `/orders/${req.params.id}`
      );
    }

    return next(error);
  }
};

// =====================================================
// CANCEL INDIVIDUAL ORDER ITEM
// =====================================================

const cancelOrderItem = async (req, res, next) => {
  try {
    const itemIndex = Number(req.params.itemIndex);
    const reason = String(req.body.reason || "").trim();

    if (
      !Number.isInteger(itemIndex) ||
      itemIndex < 0
    ) {
      if (wantsJson(req)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order item.",
        });
      }
      req.flash("error", "Invalid order item.");
      return res.redirect(`/orders/${req.params.id}`);
    }

    const order = await orderService.cancelOwnOrderItem(
      req.user._id,
      req.params.id,
      itemIndex,
      reason
    );

    if (wantsJson(req)) {
      return res.json({
        success: true,
        message: "The selected item has been cancelled.",
        order,
      });
    }

    req.flash("success", "The selected item has been cancelled.");

    return res.redirect(`/orders/${req.params.id}`);
  } catch (error) {
    if (error instanceof orderService.OrderError) {
      if (wantsJson(req)) {
        return res.status(error.statusCode || 400).json({
          success: false,
          message: error.message,
        });
      }
      req.flash("error", error.message);
      return res.redirect(
        error.statusCode === 404 ? "/my-orders" : `/orders/${req.params.id}`
      );
    }

    return next(error);
  }
};

// =====================================================
// REQUEST RETURN
// =====================================================

const returnOrder = async (req, res, next) => {
  try {
    const reason = String(req.body.reason || "").trim();

    const order = await orderService.requestReturn(
      req.user._id,
      req.params.id,
      reason
    );

    if (wantsJson(req)) {
      return res.json({
        success: true,
        message: "Your return request has been submitted.",
        order,
      });
    }

    req.flash(
      "success",
      "Your return request has been submitted."
    );

    return res.redirect(`/orders/${req.params.id}`);
  } catch (error) {
    if (error instanceof orderService.OrderError) {
      if (wantsJson(req)) {
        return res.status(error.statusCode || 400).json({
          success: false,
          message: error.message,
        });
      }
      req.flash("error", error.message);
      return res.redirect(
        error.statusCode === 404 ? "/my-orders" : `/orders/${req.params.id}`
      );
    }

    return next(error);
  }
};

// =====================================================
// EXPORTS
// =====================================================

module.exports = {
  placeOrder,
  getMyOrders,
  getOrderDetails,
  getOrderSuccess,
  downloadInvoice,
  cancelOrder,
  cancelOrderItem,
  returnOrder,
};
