const PDFDocument = require("pdfkit");

const inr = (n) => `Rs. ${Number(n || 0).toLocaleString("en-IN")}`;
const clean = (v) => String(v ?? "-").replace(/[^\x20-\x7E]/g, "");

/** One-page Sales & Reports summary PDF for the admin Export button. */
const generateAnalyticsPdf = (report) => {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true });
      const chunks = [];
      doc.on("data", (c) => chunks.push(c));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const left = 50;
      const right = 545;

      doc.font("Helvetica-Bold").fontSize(22).fillColor("#171717").text("PERFUME WORLD", left, 50);
      doc.font("Helvetica").fontSize(10).fillColor("#555555")
        .text("Sales & Reports", left, 80)
        .text(`Period: Last ${report.rangeDays} days (${report.sinceLabel} to ${report.untilLabel})`, left, 96)
        .text(`Generated: ${new Date().toLocaleString("en-IN")}`, left, 112);

      let y = 140;
      doc.moveTo(left, y).lineTo(right, y).strokeColor("#d6c7a1").stroke();
      y += 22;

      const line = (label, value) => {
        doc.font("Helvetica").fontSize(11).fillColor("#333333")
          .text(label, left, y, { width: 220 })
          .text(value, 300, y, { width: 245, align: "right" });
        y += 20;
      };
      doc.font("Helvetica-Bold").fontSize(13).fillColor("#171717").text("Summary", left, y);
      y += 24;
      line("Total Revenue", inr(report.revenue));
      line("Total Orders", String(report.ordersCount));
      line("Average Order Value", inr(report.aov));
      line("Estimated Net Profit", inr(report.profit));

      y += 14;
      doc.font("Helvetica-Bold").fontSize(13).fillColor("#171717").text("Revenue by Category", left, y);
      y += 24;
      if (!report.categoryRevenue.length) { line("No counted orders in this period", "-"); }
      report.categoryRevenue.forEach((c) => line(c.name, `${inr(c.revenue)} (${c.share}%)`));

      y += 14;
      doc.font("Helvetica-Bold").fontSize(13).fillColor("#171717").text("Top Selling Products", left, y);
      y += 24;
      if (!report.topProducts.length) { line("No products sold in this period", "-"); }
      report.topProducts.forEach((p, i) => line(`${i + 1}. ${p.name} (${p.brand || "-"})`, `${p.units} units - ${inr(p.revenue)}`));

      y += 14;
      doc.font("Helvetica-Bold").fontSize(13).fillColor("#171717").text("Recent Transactions", left, y);
      y += 24;
      if (!report.transactions.length) { line("No transactions in this period", "-"); }
      report.transactions.slice(0, 15).forEach((t) => line(`INV-${clean(t.orderNumber)} - ${clean(t.customerName)}`, `${inr(t.total)} (${clean(t.statusLabel)})`));

      doc.font("Helvetica").fontSize(9).fillColor("#777777")
        .text("Cancelled and returned orders are excluded from revenue and profit. Profit uses current variant costs.", left, 755, { width: right - left, align: "center" });

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
};

module.exports = { generateAnalyticsPdf };
