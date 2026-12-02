"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const LEFT = 54;
const RIGHT = 541;

function currency(value) {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(Number(value ?? 0));
}

function winAnsiHex(value) {
  const replacements = { "—": "-", "–": "-", "×": "x", "•": "-", "’": "'", "‘": "'", "“": '"', "”": '"' };
  const bytes = [];
  for (const character of String(value ?? "")) {
    const normalized = replacements[character] ?? character;
    const code = normalized.codePointAt(0);
    bytes.push((code <= 255 ? code : 63).toString(16).padStart(2, "0"));
  }
  return bytes.join("").toUpperCase();
}

function addWrapped(rows, value, options = {}) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  const size = options.size ?? 10;
  const maxChars = Math.max(28, Math.floor(480 / (size * 0.54)));
  const words = text.split(" ");
  let current = "";
  for (const word of words) {
    if (current && current.length + word.length + 1 > maxChars) {
      rows.push({ text: current, size, bold: options.bold === true, gapAfter: 0 });
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) rows.push({ text: current, size, bold: options.bold === true, gapAfter: options.gapAfter ?? 5 });
}

function receiptRows(order, receipt) {
  const rows = [];
  addWrapped(rows, "NUTREMAX · NEUQUÉN", { size: 21, bold: true, gapAfter: 10 });
  addWrapped(rows, "COMPROBANTE DE PAGO", { size: 14, bold: true, gapAfter: 12 });
  addWrapped(rows, `Comprobante: ${receipt.receiptNumber}`, { size: 10 });
  addWrapped(rows, `Pedido: ${order.orderCode}`, { size: 10 });
  const issuedAt = new Intl.DateTimeFormat("es-AR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date(receipt.receiptIssuedAt));
  addWrapped(rows, `Fecha de emisión: ${issuedAt}`, { size: 10, gapAfter: 12 });
  rows.push({ rule: true, gapAfter: 12 });
  addWrapped(rows, `Cliente: ${order.customerName}`, { size: 11, bold: true });
  addWrapped(rows, "Medio de pago: Transferencia bancaria", { size: 10 });
  addWrapped(rows, `Pago confirmado: ${issuedAt}`, { size: 10, gapAfter: 12 });
  rows.push({ rule: true, gapAfter: 10 });
  addWrapped(rows, "DETALLE DE LA COMPRA", { size: 11, bold: true, gapAfter: 8 });

  for (const item of order.items ?? []) {
    addWrapped(rows, `${item.title} · ${item.variantName} · cantidad ${item.quantity}`, { size: 10, bold: true, gapAfter: 2 });
    addWrapped(rows, `${currency(item.unitPrice)} c/u     Importe: ${currency(item.lineTotal)}`, { size: 9, gapAfter: 7 });
  }

  rows.push({ rule: true, gapAfter: 8 });
  addWrapped(rows, `Subtotal: ${currency(order.subtotal)}`, { size: 10 });
  if (Number(order.deliveryFee) > 0) addWrapped(rows, `Entrega: ${currency(order.deliveryFee)}`, { size: 10 });
  addWrapped(rows, `TOTAL PAGADO: ${currency(order.total)}`, { size: 14, bold: true, gapAfter: 12 });
  addWrapped(rows, `Modalidad: ${order.fulfillment === "delivery" ? "Entrega" : "Retiro"}`, { size: 10 });
  if (order.fulfillment === "delivery" && order.deliveryAddress) {
    addWrapped(rows, `Dirección de entrega: ${order.deliveryAddress}`, { size: 10 });
  }
  rows.push({ rule: true, gapAfter: 10 });
  addWrapped(rows, "Constancia de pago emitida por Nutremax. Este documento no reemplaza una factura o comprobante fiscal.", { size: 8, gapAfter: 0 });
  return rows;
}

function buildPdf(rows) {
  const pages = [];
  let page = [];
  let y = PAGE_HEIGHT - 54;
  for (const row of rows) {
    const height = row.rule ? 1 : row.size * 1.45;
    const gap = row.gapAfter ?? 0;
    if (y - height - gap < 58 && page.length) {
      pages.push(page);
      page = [];
      y = PAGE_HEIGHT - 54;
    }
    page.push({ ...row, y });
    y -= height + gap;
  }
  if (page.length) pages.push(page);

  const objects = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  const pageIds = [];
  pages.forEach((pageRows, index) => {
    const pageId = 5 + index * 2;
    const contentId = pageId + 1;
    pageIds.push(`${pageId} 0 R`);
    let content = "BT /F1 8 Tf 54 34 Td <4E757472656D6178202D204E65757175E96E> Tj ET\n";
    for (const row of pageRows) {
      if (row.rule) {
        content += `0.6 w ${LEFT} ${row.y.toFixed(2)} m ${RIGHT} ${row.y.toFixed(2)} l S\n`;
      } else {
        const font = row.bold ? "F2" : "F1";
        content += `BT /${font} ${row.size} Tf ${LEFT} ${row.y.toFixed(2)} Td <${winAnsiHex(row.text)}> Tj ET\n`;
      }
    }
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(content, "ascii")} >>\nstream\n${content}endstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${pageIds.join(" ")}] /Count ${pages.length} >>`;

  const chunks = [Buffer.from("%PDF-1.4\n%Nutremax receipt\n", "ascii")];
  const offsets = [0];
  for (let id = 1; id < objects.length; id++) {
    if (!objects[id]) continue;
    offsets[id] = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    chunks.push(Buffer.from(`${id} 0 obj\n${objects[id]}\nendobj\n`, "ascii"));
  }
  const xrefOffset = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  let xref = `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    xref += offsets[id] === undefined ? "0000000000 00000 f \n" : `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`, "ascii"));
  return Buffer.concat(chunks);
}

async function generateTransferReceipt(order, receipt) {
  const directory = path.join(process.cwd(), "public", "uploads", "receipts");
  const filename = `receipt-${receipt.receiptToken}.pdf`;
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, filename), buildPdf(receiptRows(order, receipt)), { flag: "wx", mode: 0o644 });
  return filename;
}

module.exports = { generateTransferReceipt };
