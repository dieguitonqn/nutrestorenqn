"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const PDFDocument = require("pdfkit");

const ORANGE = "#F18A00";
const INK = "#17211C";
const MUTED = "#647068";
const LEFT = 44;
const WIDTH = 507.28;
const money = (value) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2 }).format(Number(value ?? 0));
const date = (value) => new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(value));

function buildDocument(order, receipt, bank = null) {
  const confirmation = bank !== null;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: LEFT, bufferPages: true, info: { Title: `${confirmation ? "Confirmación de venta" : "Comprobante"} ${receipt.receiptNumber}`, Author: "Nutre Store NQN" } });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    let y;
    const text = (value, x, top, width, size = 10, bold = false, color = INK, align = "left") => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor(color).text(String(value ?? ""), x, top, { width, align, lineGap: 3 });
    };
    const rule = (top) => doc.moveTo(LEFT, top).lineTo(LEFT + WIDTH, top).lineWidth(.5).strokeColor("#DEE3DF").stroke();
    const header = () => {
      doc.rect(0, 0, doc.page.width, 112).fill(INK);
      // Same Lanín silhouette as the storefront, drawn as vectors for sharp printing.
      doc.save().translate(LEFT, 30).scale(1.15);
      doc.roundedRect(0, 0, 48, 48, 12).fill("#141917");
      doc.path("M5 37 12 28 18 17 21 11 26 9 29 15 34 27 43 37H5Z").fill(ORANGE);
      doc.path("m14.2 24 3.8-7 3-6 5-2 3 6 3.5 8.4-4.5-2.4-3 4-3-6-7.8 5Z").fill("#F2F5F1");
      doc.restore();
      text("Nutre Store", 111, 39, 190, 22, true, "#FFFFFF");
      text("NQN · Nutremax en Neuquén", 112, 68, 190, 9, false, "#D0D9D2");
      text(confirmation ? "CONFIRMACIÓN DE VENTA" : "COMPROBANTE DE PAGO", 322, 38, 229, 11, true, ORANGE, "right");
      text(receipt.receiptNumber, 322, 60, 229, 9, false, "#FFFFFF", "right");
      doc.rect(0, 112, doc.page.width, 3).fill(ORANGE);
      y = 139;
    };
    const ensure = (height) => {
      if (y + height > doc.page.height - 90) {
        doc.addPage();
        header();
        return true;
      }
      return false;
    };
    const line = (value, bold = false) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10);
      const height = doc.heightOfString(String(value), { width: WIDTH, lineGap: 3 });
      ensure(height + 9);
      text(value, LEFT, y, WIDTH, 10, bold);
      y += height + 9;
    };
    const tableHeader = () => {
      doc.rect(LEFT, y, WIDTH, 28).fill("#F0F3F0");
      text("PRODUCTO / PRESENTACIÓN", LEFT + 10, y + 9, 233, 8, true, MUTED);
      text("CANT.", 288, y + 9, 38, 8, true, MUTED, "right");
      text("PRECIO UNIT.", 334, y + 9, 90, 8, true, MUTED, "right");
      text("IMPORTE", 434, y + 9, 107, 8, true, MUTED, "right");
      y += 38;
    };

    header();
    text(confirmation ? "PEDIDO CONFIRMADO - PAGO PENDIENTE" : "TRANSFERENCIA RECIBIDA", LEFT, y, WIDTH, 10, true, confirmation ? ORANGE : "#3D7452");
    y += 27;
    line(`Pedido: ${order.orderCode}`, true);
    line(`Fecha del pedido: ${date(order.createdAt)}`);
    if (!confirmation) line(`Pago confirmado: ${date(order.paidAt || receipt.receiptIssuedAt)}`);
    line(`Emisión ${confirmation ? "de la confirmación" : "del comprobante"}: ${date(receipt.receiptIssuedAt)}`);
    y += 6;
    rule(y); y += 18;
    line(`Cliente: ${order.customerName}`, true);
    line(`Teléfono: ${order.customerPhone}`);
    line(`Modalidad: ${order.fulfillment === "delivery" ? "Entrega a domicilio" : "Retiro"}`);
    if (order.fulfillment === "delivery" && order.deliveryAddress) line(`Dirección: ${order.deliveryAddress}`);
    y += 12;
    ensure(100);
    tableHeader();
    for (const item of order.items ?? []) {
      doc.font("Helvetica-Bold").fontSize(10);
      const titleHeight = doc.heightOfString(String(item.title), { width: 228, lineGap: 3 });
      doc.font("Helvetica").fontSize(9);
      const variantHeight = doc.heightOfString(String(item.variantName), { width: 228, lineGap: 3 });
      const originalPrice = Number(item.originalUnitPrice ?? item.unitPrice);
      const adjusted = originalPrice !== Number(item.unitPrice);
      const adjustment = adjusted
        ? `Original: ${money(originalPrice)}${item.priceAdjustment?.mode === "discount" ? ` | Descuento: ${item.priceAdjustment.value}%` : " | Precio acordado"}`
        : "";
      doc.font("Helvetica").fontSize(8);
      const adjustmentHeight = adjusted ? doc.heightOfString(adjustment, { width: 228, lineGap: 3 }) + 5 : 0;
      const height = Math.max(43, titleHeight + variantHeight + adjustmentHeight + 18);
      if (ensure(height + 38)) tableHeader();
      text(item.title, LEFT + 10, y, 228, 10, true);
      text(item.variantName, LEFT + 10, y + titleHeight + 3, 228, 9, false, MUTED);
      if (adjusted) text(adjustment, LEFT + 10, y + titleHeight + variantHeight + 7, 228, 8, false, MUTED);
      text(item.quantity, 288, y + 2, 38, 10, false, INK, "right");
      text(money(item.unitPrice), 334, y + 2, 90, 10, false, INK, "right");
      text(money(item.lineTotal), 434, y + 2, 107, 10, true, INK, "right");
      y += height;
      rule(y - 9);
    }
    ensure(170);
    y += 8;
    text("Subtotal", 300, y, 100, 10, false, MUTED);
    text(money(order.subtotal), 410, y, 131, 10, false, INK, "right");
    y += 25;
    text("Entrega", 300, y, 100, 10, false, MUTED);
    text(money(order.deliveryFee), 410, y, 131, 10, false, INK, "right");
    y += 28;
    doc.roundedRect(LEFT, y, WIDTH, 48, 7).fill(INK);
    text(confirmation ? "TOTAL A TRANSFERIR" : "TOTAL PAGADO", LEFT + 14, y + 18, 220, 11, true, "#FFFFFF");
    text(money(order.total), 300, y + 14, 237, 18, true, ORANGE, "right");
    y += 68;
    if (confirmation) {
      ensure(235);
      line("DATOS DEL VENDEDOR PARA LA TRANSFERENCIA", true);
      line(`Banco / entidad: ${bank.bankName}`);
      line(`Titular: ${bank.accountHolder}`);
      line(`CUIL / CUIT: ${bank.taxId}`);
      line(`Alias: ${bank.alias}`, true);
      if (bank.cbuCvu) line(`CBU / CVU: ${bank.cbuCvu}`);
      if (bank.accountNumber) line(`Cuenta: ${bank.accountNumber}`);
      if (bank.accountType) line(`Tipo de cuenta: ${bank.accountType}`);
      if (bank.instructions) line(bank.instructions);
      line(`Una vez realizada la transferencia, enviá el comprobante bancario en formato PDF por WhatsApp indicando el pedido ${order.orderCode}.`, true);
      if (order.whatsappNumber) line(`WhatsApp de la tienda: +${order.whatsappNumber}`);
    }
    ensure(60);
    line("¡Gracias por elegir Nutre Store NQN!", true);
    text(confirmation
      ? "Confirmación de venta para realizar el pago. La transferencia se verifica manualmente. Este documento no reemplaza una factura fiscal."
      : "Constancia de pago por transferencia. Este documento no reemplaza una factura fiscal.", LEFT, y, WIDTH, 8, false, MUTED);

    const range = doc.bufferedPageRange();
    for (let index = range.start; index < range.start + range.count; index++) {
      doc.switchToPage(index);
      rule(doc.page.height - 72);
      text("Nutre Store NQN · Neuquén", LEFT, doc.page.height - 58, 330, 8, false, MUTED);
      text(`${index + 1} / ${range.count}`, 460, doc.page.height - 58, 91, 8, false, MUTED, "right");
    }
    doc.end();
  });
}

function buildTransferReceipt(order, receipt) { return buildDocument(order, receipt); }
function buildOrderConfirmation(order, confirmation, bank) {
  return buildDocument(order, { receiptNumber: confirmation.confirmationNumber, receiptIssuedAt: confirmation.confirmationIssuedAt }, bank);
}
async function generateOrderConfirmation(order, confirmation, bank) {
  const directory = path.join(process.cwd(), "public", "uploads", "confirmations");
  const filename = `confirmation-${confirmation.confirmationToken}.pdf`;
  const pdf = await buildOrderConfirmation(order, confirmation, bank);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, filename), pdf, { flag: "wx", mode: 0o644 });
  return filename;
}
async function generateTransferReceipt(order, receipt, { replace = false } = {}) {
  const directory = path.join(process.cwd(), "public", "uploads", "receipts");
  const filename = `receipt-${receipt.receiptToken}.pdf`;
  const pdf = await buildTransferReceipt(order, receipt);
  await fs.mkdir(directory, { recursive: true });
  const destination = path.join(directory, filename);
  if (replace) {
    const temporary = path.join(directory, `.receipt-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, pdf, { flag: "wx", mode: 0o644 });
      await fs.rename(temporary, destination);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  } else {
    await fs.writeFile(destination, pdf, { flag: "wx", mode: 0o644 });
  }
  return filename;
}

module.exports = { generateTransferReceipt, buildTransferReceipt, generateOrderConfirmation, buildOrderConfirmation };
