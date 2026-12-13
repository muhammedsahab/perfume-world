
const crypto = require("crypto");
const { Order, Product, Address, Cart } = require("../models");
const cartService = require("./cartService");
const { runInTransaction } = require("../utils/transaction");
const { isValidId } = require("../utils/helpers");
const { round2 } = require("../utils/pricing");

class OrderError extends Error {
  constructor(message, statusCode = 400, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.expose = true;
    Object.assign(this, extra);
  }
}

const TRANSITIONS = {
  placed: ["confirmed", "shipped", "cancelled"],
  confirmed: ["shipped", "cancelled"],
  shipped: ["out_for_delivery", "delivered"],
  out_for_delivery: ["delivered"],
  delivered: ["return_requested"],
  return_requested: ["returned", "delivered"],
  cancelled: [],
  returned: [],
};

const sessionOpt = (session) => (session ? { session } : {});

const newOrderNumber = () => {
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  return `PW${date}-${crypto.randomInt(10000, 99999)}`;
};

/**
 * Refresh product-derived fields after stock changes.
 */
const refreshDerived = async (productIds) => {
  for (const id of [...new Set(productIds.map(String))]) {
    const product = await Product.findById(id);
    if (!product) continue;

    product.markModified("variants");
    await product.save();
  }
};

/**
 * Deduct stock only if sufficient stock is available.
 */
const takeStock = async (productId, variantId, quantity, session) => {
  const result = await Product.updateOne(
    {
      _id: productId,
      isDeleted: false,
      isListed: true,
      variants: {
        $elemMatch: {
          _id: variantId,
          isAvailable: true,
          stock: { $gte: quantity },
        },
      },
    },
    {
      $inc: {
        "variants.$.stock": -quantity,
      },
    },
    sessionOpt(session)
  );

  return result.modifiedCount === 1;
};

/**
 * Restore stock for active order items.
 */
const returnStock = async (items, session) => {
  for (const item of items) {
    if (item.status === "cancelled" || item.status === "returned") {
      continue;
    }

    await Product.updateOne(
      {
        _id: item.product,
        "variants._id": item.variantId,
      },
      {
        $inc: {
          "variants.$.stock": item.quantity,
        },
      },
      sessionOpt(session)
    );
  }
};

// ---------------------------------------------------------------
// PLACE ORDER - CASH ON DELIVERY
// ---------------------------------------------------------------

const SHIPPING = {
  standard: 0,
  express: 199,
};


const placeOrder = async ({
  userId,
  addressId,
  paymentMethod,
  deliveryOption = "standard",
  couponCode,
  notes = "",
}) => {
  if (paymentMethod !== "cod") {
    throw new OrderError(
      "Only Cash on Delivery is available right now. Please choose Cash on Delivery."
    );
  }

  if (!Object.prototype.hasOwnProperty.call(SHIPPING, deliveryOption)) {
    throw new OrderError("Please choose a valid delivery option.");
  }

  if (!isValidId(String(addressId))) {
    throw new OrderError("Please select a delivery address.");
  }

  const address = await Address.findOne({
    _id: addressId,
    userId,
  }).lean();

  if (!address) {
    throw new OrderError(
      "That delivery address could not be found. Please select another."
    );
  }

  const addressSnapshot = {
    fullName: address.fullName,
    phone: address.phone,
    house: address.house,
    street: address.street,
    area: address.area,
    landmark: address.landmark,
    city: address.city,
    state: address.state,
    pincode: address.pincode,
    country: address.country,
  };

  const orderNotes = String(notes || "").trim().slice(0, 300);

  let order;
  let orderItems = [];
  let usedStandaloneFallback = false;
  let claimedCart = null;
  let createdOrderId = null;
  const taken = [];

  for (let attempt = 0; attempt < 3; attempt += 1) {
    usedStandaloneFallback = false;
    claimedCart = null;
    createdOrderId = null;
    taken.length = 0;

    try {
      order = await runInTransaction(async (session) => {
        // A null session means standalone MongoDB fallback.
        if (!session) {
          usedStandaloneFallback = true;
        }

        // Atomically claim and clear the non-empty cart so concurrent double-clicks
        // cannot create duplicate orders.
        claimedCart = await Cart.findOneAndUpdate(
          { user: userId, "items.0": { $exists: true } },
          { $set: { items: [], couponCode: "" } },
          { returnDocument: "before", ...sessionOpt(session) }
        ).lean();

        if (!claimedCart || !Array.isArray(claimedCart.items) || !claimedCart.items.length) {
          throw new OrderError("Your cart is empty.", 400, {
            redirect: "/cart",
          });
        }

        const cartItems = claimedCart.items.map((i) => ({
          itemId: i._id ? String(i._id) : "",
          productId: String(i.product),
          variantId: String(i.variantId),
          quantity: i.quantity,
        }));

        const lines = await cartService.resolveLines(cartItems);
        const totals = await cartService.computeTotals(
          lines,
          couponCode || claimedCart.couponCode || ""
        );

        if (!totals.canCheckout) {
          throw new OrderError(
            "Some items are unavailable or out of stock. Please review your cart.",
            409,
            { redirect: "/cart" }
          );
        }

        const items = lines.map((line) => ({
          product: line.productId,
          variantId: line.variantId,
          name: line.name,
          brand: line.brand,
          image: line.image,
          size: line.size,
          sku: line.sku || "",
          unitPrice: line.unitPrice,
          mrp: line.mrp,
          quantity: line.quantity,
          lineTotal: line.lineTotal,
        }));

        orderItems = items;

        // Deduct stock for every item.
        for (const item of items) {
          const available = await takeStock(
            item.product,
            item.variantId,
            item.quantity,
            session
          );

          if (!available) {
            throw new OrderError(
              `"${item.name}" (${item.size} ml) has insufficient stock. Please review your cart.`,
              409,
              { redirect: "/cart" }
            );
          }

          taken.push(item);
        }

        const [created] = await Order.create(
          [
            {
              orderNumber: newOrderNumber(),
              user: userId,
              items,
              address: addressSnapshot,
              paymentMethod: "cod",
              paymentStatus: "pending",
              subtotal: totals.subtotal,
              offerDiscount: totals.offerDiscount,
              couponCode: totals.coupon
                ? totals.coupon.code
                : "",
              couponDiscount: totals.couponDiscount,
              deliveryOption,
              shippingCharge: SHIPPING[deliveryOption],
              total: round2(totals.total + SHIPPING[deliveryOption]),
              status: "placed",
              notes: orderNotes,
              statusHistory: [
                {
                  status: "placed",
                  note: "Order placed (Cash on Delivery)",
                },
              ],
            },
          ],
          session ? { session } : {}
        );

        createdOrderId = created._id;

        return created;
      });

      break;
    } catch (error) {
      // Transaction-supported MongoDB already rolls back cart and stock changes.
      // Only compensate manually when standalone fallback was used.
      if (usedStandaloneFallback) {
        try {
          if (createdOrderId) {
            await Order.deleteOne({ _id: createdOrderId });
          }

          if (taken.length) {
            await returnStock(taken, null);
          }

          if (claimedCart && Array.isArray(claimedCart.items) && claimedCart.items.length) {
            await Cart.updateOne(
              { user: userId, "items.0": { $exists: false } },
              {
                $set: {
                  items: claimedCart.items,
                  couponCode: claimedCart.couponCode || "",
                },
              }
            );
          }
        } catch (restoreError) {
          console.error(
            "Order compensation failed:",
            restoreError
          );
        }
      }

      if (error.code === 11000 && attempt < 2) {
        continue;
      }

      throw error;
    }
  }

  if (!order) {
    throw new OrderError(
      "Unable to place your order. Please try again.",
      500
    );
  }

  await refreshDerived(orderItems.map((item) => item.product));

  return order;
};


// ---------------------------------------------------------------
// STATUS CHANGES
// ---------------------------------------------------------------

const changeStatus = async (order, nextStatus, note = "", extraFields = {}) => {
  if (!TRANSITIONS[order.status]?.includes(nextStatus)) {
    throw new OrderError(
      `This order cannot be moved from "${order.status.replace(/_/g, " ")}" to "${nextStatus.replace(/_/g, " ")}".`,
      409
    );
  }

  const restock =
    nextStatus === "cancelled" || nextStatus === "returned";

  let updatedOrder;
  let usedStandaloneFallback = false;
  let prevSnapshot = null;
  let restockedItems = [];

  await runInTransaction(async (session) => {
    if (!session) usedStandaloneFallback = true;

    const current = await Order.findById(order._id).session(session);
    if (!current) {
      throw new OrderError("Order not found.", 404);
    }

    if (!TRANSITIONS[current.status]?.includes(nextStatus)) {
      throw new OrderError(
        `This order cannot be moved from "${current.status.replace(/_/g, " ")}" to "${nextStatus.replace(/_/g, " ")}".`,
        409
      );
    }

    const activeItems = current.items.filter((i) => i.status === "active");
    const nextItems = restock
      ? current.items.map((item) => {
          const obj = item.toObject ? item.toObject() : { ...item };
          if (obj.status === "active") {
            obj.status = nextStatus === "returned" ? "returned" : "cancelled";
          }
          return obj;
        })
      : current.items;

    const now = new Date();
    const setFields = {
      status: nextStatus,
      ...extraFields,
    };

    if (restock) {
      setFields.items = nextItems;
    }
    if (nextStatus === "cancelled") {
      setFields.cancelledAt = now;
      if (order.cancellationReason && !setFields.cancellationReason) {
        setFields.cancellationReason = order.cancellationReason;
      }
    }
    if (nextStatus === "delivered") {
      setFields.paymentStatus = "paid";
      setFields.deliveredAt = current.deliveredAt || now;
    }
    if (nextStatus === "return_requested") {
      setFields.returnRequestedAt = now;
      if (order.returnReason && !setFields.returnReason) {
        setFields.returnReason = order.returnReason;
      }
    }

    prevSnapshot = await Order.findOneAndUpdate(
      { _id: current._id, status: current.status },
      {
        $set: setFields,
        $push: {
          statusHistory: {
            status: nextStatus,
            note,
            at: now,
          },
        },
      },
      { returnDocument: "before", ...sessionOpt(session) }
    );

    if (!prevSnapshot) {
      throw new OrderError(
        "This order was updated concurrently. Please refresh and try again.",
        409
      );
    }

    if (restock && activeItems.length) {
      try {
        restockedItems = activeItems.map((i) => (i.toObject ? i.toObject() : { ...i }));
        await returnStock(restockedItems, session);
      } catch (err) {
        if (usedStandaloneFallback) {
          await Order.updateOne(
            { _id: current._id },
            {
              $set: {
                status: prevSnapshot.status,
                items: prevSnapshot.items,
                paymentStatus: prevSnapshot.paymentStatus,
                cancelledAt: prevSnapshot.cancelledAt,
                cancellationReason: prevSnapshot.cancellationReason,
                returnRequestedAt: prevSnapshot.returnRequestedAt,
                returnReason: prevSnapshot.returnReason,
                statusHistory: prevSnapshot.statusHistory,
              },
            }
          ).catch(() => {});
        }
        throw err;
      }
    }

    updatedOrder = await Order.findById(current._id).session(session);
  });

  if (restock && restockedItems.length) {
    await refreshDerived(restockedItems.map((item) => item.product));
  }

  return updatedOrder;
};

// ---------------------------------------------------------------
// CUSTOMER - CANCEL FULL ORDER
// ---------------------------------------------------------------

const cancelOwnOrder = async (userId, orderId, reason = "") => {
  if (!isValidId(String(orderId))) {
    throw new OrderError("Order not found.", 404);
  }

  const order = await Order.findOne({
    _id: orderId,
    user: userId,
  });

  if (!order) {
    throw new OrderError("Order not found.", 404);
  }

  if (!["placed", "confirmed"].includes(order.status)) {
    throw new OrderError(
      order.status === "cancelled"
        ? "This order is already cancelled."
        : "This order can no longer be cancelled because it has already been shipped.",
      409
    );
  }

  const note = String(reason || "").trim().slice(0, 300);

  return changeStatus(
    order,
    "cancelled",
    note
      ? `Cancelled by customer: ${note}`
      : "Cancelled by customer",
    { cancellationReason: note }
  );
};

// ---------------------------------------------------------------
// CUSTOMER - CANCEL INDIVIDUAL PRODUCT
// ---------------------------------------------------------------

const cancelOwnOrderItem = async (
  userId,
  orderId,
  itemIndex,
  reason = ""
) => {
  if (!isValidId(String(orderId))) {
    throw new OrderError("Order not found.", 404);
  }

  const index = Number(itemIndex);
  if (!Number.isInteger(index) || index < 0) {
    throw new OrderError("Order item not found.", 404);
  }

  const note = String(reason || "").trim().slice(0, 300);
  let cancelledProductId = null;
  let resultOrder = null;

  await runInTransaction(async (session) => {
    const prev = await Order.findOneAndUpdate(
      {
        _id: orderId,
        user: userId,
        status: { $in: ["placed", "confirmed"] },
        [`items.${index}.status`]: "active",
      },
      {
        $set: {
          [`items.${index}.status`]: "cancelled",
          [`items.${index}.cancellationReason`]: note,
        },
      },
      { returnDocument: "before", ...sessionOpt(session) }
    );

    if (!prev) {
      const existing = await Order.findOne({ _id: orderId, user: userId }).session(session);
      if (!existing) throw new OrderError("Order not found.", 404);
      if (!["placed", "confirmed"].includes(existing.status)) {
        throw new OrderError(
          "Products can only be cancelled before the order is shipped.",
          409
        );
      }
      if (index >= existing.items.length) {
        throw new OrderError("Order item not found.", 404);
      }
      throw new OrderError("This product is already cancelled or returned.", 409);
    }

    const item = prev.items[index];
    cancelledProductId = item.product;

    try {
      await returnStock([item], session);
    } catch (err) {
      if (!session) {
        await Order.updateOne(
          { _id: orderId },
          {
            $set: {
              [`items.${index}.status`]: "active",
              [`items.${index}.cancellationReason`]: item.cancellationReason || "",
            },
          }
        ).catch(() => {});
      }
      throw err;
    }

    const order = await Order.findById(orderId).session(session);

    const remaining = order.items.filter(
      (entry) => entry.status === "active"
    );

    const remainingMrpSubtotal = round2(
      remaining.reduce((sum, entry) => sum + entry.mrp * entry.quantity, 0)
    );
    const remainingSellingTotal = round2(
      remaining.reduce((sum, entry) => sum + entry.lineTotal, 0)
    );
    const remainingOfferDiscount = round2(
      Math.max(0, remainingMrpSubtotal - remainingSellingTotal)
    );

    const prevSellingTotal = round2(order.subtotal - order.offerDiscount);
    const ratio =
      prevSellingTotal > 0
        ? remainingSellingTotal / prevSellingTotal
        : 0;

    order.subtotal = remainingMrpSubtotal;
    order.offerDiscount = remainingOfferDiscount;
    order.couponDiscount =
      remaining.length === 0
        ? 0
        : Math.min(
            remainingSellingTotal,
            round2(order.couponDiscount * ratio)
          );

    if (remaining.length === 0) {
      order.status = "cancelled";
      order.cancellationReason = note || order.cancellationReason;
      order.cancelledAt = new Date();
      order.shippingCharge = 0;
    }

    order.total = Math.max(
      0,
      round2(
        order.subtotal -
          order.offerDiscount -
          order.couponDiscount +
          order.shippingCharge
      )
    );

    order.statusHistory.push({
      status: order.status,
      note: `Item cancelled: ${item.name}${note ? ` — ${note}` : ""}`,
      at: new Date(),
    });

    await order.save(sessionOpt(session));
    resultOrder = order;
  });

  if (cancelledProductId) {
    await refreshDerived([cancelledProductId]);
  }

  return resultOrder;
};

// ---------------------------------------------------------------
// CUSTOMER - REQUEST RETURN
// ---------------------------------------------------------------

const requestReturn = async (userId, orderId, reason) => {
  if (!isValidId(String(orderId))) {
    throw new OrderError("Order not found.", 404);
  }

  const text = String(reason || "").trim();

  if (text.length < 10) {
    throw new OrderError(
      "Please tell us why you want to return this order (at least 10 characters)."
    );
  }

  if (text.length > 300) {
    throw new OrderError(
      "The return reason must be 300 characters or fewer."
    );
  }

  const order = await Order.findOne({
    _id: orderId,
    user: userId,
  });

  if (!order) {
    throw new OrderError("Order not found.", 404);
  }

  if (order.status === "return_requested") {
    throw new OrderError(
      "A return request has already been submitted for this order.",
      409
    );
  }

  if (order.status === "returned") {
    throw new OrderError(
      "This order has already been returned.",
      409
    );
  }

  if (order.status !== "delivered") {
    throw new OrderError(
      "Only delivered orders can be returned.",
      409
    );
  }

  return changeStatus(order, "return_requested", text, {
    returnReason: text,
    returnRequestedAt: new Date(),
  });
};

module.exports = {
  SHIPPING,
  OrderError,
  TRANSITIONS,
  placeOrder,
  changeStatus,
  cancelOwnOrder,
  cancelOwnOrderItem,
  requestReturn,
  refreshDerived,
};
