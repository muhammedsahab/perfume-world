
const PDFDocument = require("pdfkit");

const formatCurrency = (amount) =>
  `Rs. ${Number(amount || 0).toFixed(2)}`;

const formatDate = (date) =>
  new Date(date).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const cleanText = (value) =>
  String(value || "-").replace(/[^\x20-\x7E]/g, "");

const generateInvoicePdf = (order) => {
  return new Promise((resolve, reject) => {
    try {
      if (!order || !order.orderNumber) {
        throw new Error("Valid order details are required to generate an invoice.");
      }

      const doc = new PDFDocument({
        size: "A4",
        margin: 50,
        bufferPages: true,
      });

      const chunks = [];

      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const left = 50;
      const right = 545;
      const pageWidth = right - left;

      // Header
      doc
        .font("Helvetica-Bold")
        .fontSize(24)
        .fillColor("#171717")
        .text("PERFUME WORLD", left, 50);

      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor("#777777")
        .text("Aura Perfumes · Luxury Fragrances", left, 80)
        .text("support@perfumeworld.in · India", left, 93);

      doc
        .font("Helvetica-Bold")
        .fontSize(20)
        .fillColor("#171717")
        .text("INVOICE", 390, 50, {
          width: 155,
          align: "right",
        });

      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor("#555555")
        .text(`Invoice No: INV-${cleanText(order.orderNumber)}`, 330, 80, {
          width: 215,
          align: "right",
        });

      doc
        .text(`Invoice Date: ${formatDate(new Date())}`, 330, 93, {
          width: 215,
          align: "right",
        });

      doc
        .text(`Order Date: ${formatDate(order.createdAt)}`, 330, 106, {
          width: 215,
          align: "right",
        });

      doc.moveTo(left, 128).lineTo(right, 128).strokeColor("#d6c7a1").stroke();

      // Customer and delivery address
      let y = 145;

      doc
        .font("Helvetica-Bold")
        .fontSize(11)
        .fillColor("#171717")
        .text("BILL TO / DELIVER TO", left, y);

      doc
        .font("Helvetica")
        .fontSize(10)
        .fillColor("#444444");

      const address = order.address || {};
      const customerEmail = order.user && order.user.email ? order.user.email : "";

      const addressLines = [
        address.fullName || (order.user && order.user.name),
        customerEmail,
        address.phone,
        address.house,
        address.street,
        address.area,
        address.landmark,
        [address.city, address.state, address.pincode]
          .filter(Boolean)
          .join(", "),
        address.country,
      ].filter(Boolean);

      doc.text(
        addressLines.map(cleanText).join("\n") || "-",
        left,
        y + 20,
        { width: 250, lineGap: 3 }
      );

      doc
        .font("Helvetica-Bold")
        .fontSize(11)
        .fillColor("#171717")
        .text("ORDER DETAILS", 330, y);

      const paymentLabel =
        order.paymentMethod === "cod" ? "Cash on Delivery (COD)" : cleanText(order.paymentMethod).toUpperCase();
      const paymentStatusLabel =
        order.paymentStatus === "paid" ? "Paid" : "Pending";

      doc
        .font("Helvetica")
        .fontSize(10)
        .fillColor("#444444")
        .text(`Order ID: #${cleanText(order.orderNumber)}`, 330, y + 20)
        .text(`Payment Method: ${paymentLabel}`, 330, y + 36)
        .text(`Payment Status: ${paymentStatusLabel}`, 330, y + 52)
        .text(`Order Status: ${cleanText(order.status).replace(/_/g, " ").toUpperCase()}`, 330, y + 68);

      y = Math.max(doc.y, y + 115) + 20;

      // Items table
      const columns = {
        item: left,
        size: 315,
        qty: 375,
        price: 425,
        total: 490,
      };

      doc.rect(left, y, pageWidth, 28).fill("#171717");

      doc
        .font("Helvetica-Bold")
        .fontSize(9)
        .fillColor("#ffffff")
        .text("PRODUCT", columns.item + 8, y + 9)
        .text("SIZE", columns.size, y + 9)
        .text("QTY", columns.qty, y + 9)
        .text("PRICE", columns.price, y + 9)
        .text("TOTAL", columns.total, y + 9);

      y += 28;

      const items = Array.isArray(order.items) ? order.items : [];

      items.forEach((item, index) => {
        const rowHeight = 38;
        const isCancelled = item.status === "cancelled";
        const isReturned = item.status === "returned";
        const suffix = isCancelled ? " [Cancelled]" : isReturned ? " [Returned]" : "";

        if (index % 2 === 0) {
          doc.rect(left, y, pageWidth, rowHeight).fill("#f8f6f1");
        }

        doc
          .font("Helvetica")
          .fontSize(9)
          .fillColor(isCancelled ? "#888888" : "#333333")
          .text(cleanText(`${item.name}${suffix}`), columns.item + 8, y + 8, {
            width: 245,
            height: 24,
            ellipsis: true,
          })
          .text(`${Number(item.size || 0)} ml`, columns.size, y + 8)
          .text(String(item.quantity || 0), columns.qty, y + 8)
          .text(formatCurrency(item.unitPrice), columns.price, y + 8)
          .text(
            isCancelled ? formatCurrency(0) : formatCurrency(item.lineTotal),
            columns.total,
            y + 8
          );

        y += rowHeight;

        if (y > 650) {
          doc.addPage();
          y = 60;
        }
      });

      // Totals
      y += 20;

      const summary = [
        ["Subtotal", order.subtotal, false],
        ["Offer Discount", order.offerDiscount || 0, true],
        ["Coupon Discount", order.couponDiscount || 0, true],
        ["Shipping Charge", order.shippingCharge || 0, false],
      ];

      summary.forEach(([label, amount, isDiscount]) => {
        const num = Number(amount || 0);
        const formatted = isDiscount && num > 0 ? `-${formatCurrency(num)}` : formatCurrency(num);
        doc
          .font("Helvetica")
          .fontSize(10)
          .fillColor("#555555")
          .text(label, 340, y, { width: 110 })
          .text(formatted, 450, y, { width: 95, align: "right" });

        y += 20;
      });

      doc.moveTo(340, y).lineTo(right, y).strokeColor("#d6c7a1").stroke();

      y += 12;

      doc
        .font("Helvetica-Bold")
        .fontSize(13)
        .fillColor("#171717")
        .text("GRAND TOTAL", 340, y)
        .text(formatCurrency(order.total), 440, y, {
          width: 105,
          align: "right",
        });

      // Footer
      doc
        .font("Helvetica")
        .fontSize(9)
        .fillColor("#777777")
        .text(
          "Thank you for shopping with Perfume World!",
          left,
          755,
          { width: pageWidth, align: "center" }
        );

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
};

module.exports = { generateInvoicePdf };
