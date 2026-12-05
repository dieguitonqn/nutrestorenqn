"use strict";

const nodemailer = require("nodemailer");
const fs = require("node:fs/promises");
const path = require("node:path");
const { UID, decryptPassword } = require("../../../utils/email-settings");
const ORDER_UID = "api::order.order";
const inFlight = new Set();
const customerMailInFlight = new Set();
const money = (value) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(Number(value));

function smtpErrorMetadata(error) {
  const metadata = {};
  if (typeof error?.code === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(error.code)) {
    metadata.code = error.code;
  }
  if (Number.isInteger(error?.responseCode)) metadata.responseCode = error.responseCode;
  if (typeof error?.command === "string") {
    const command = error.command.replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 32).trim();
    if (command) metadata.command = command;
  }
  if (!Object.keys(metadata).length) metadata.code = "UNKNOWN";
  return metadata;
}

function transportOptions(settings) {
  return {
    host: settings.smtpHost, port: Number(settings.smtpPort),
    secure: settings.security === "ssl_tls",
    requireTLS: settings.security === "starttls",
    ignoreTLS: settings.security === "none",
    ...(settings.smtpUser ? { auth: { user: settings.smtpUser, pass: decryptPassword(settings.smtpPasswordEncrypted) } } : {}),
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  };
}
async function notifyOrder(strapi, documentId) {
  if (inFlight.has(documentId)) return;
  inFlight.add(documentId);
  let transport;
  try {
    const order = await strapi.documents(ORDER_UID).findOne({ documentId });
    if (!order || order.notificationStatus === "sent") return;
    const settings = await strapi.documents(UID).findFirst({});
    if (!settings?.enabled) {
      await strapi.documents(ORDER_UID).update({ documentId, data: { notificationStatus: "disabled", notificationNextAttemptAt: null } });
      return;
    }
    const attempts = Number(order.notificationAttempts ?? 0) + 1;
    // Schedule before sending so restarts also recover interrupted attempts.
    await strapi.documents(ORDER_UID).update({ documentId, data: {
      notificationStatus: "pending", notificationAttempts: attempts,
      notificationNextAttemptAt: new Date(Date.now() + Math.min(60, 2 ** attempts) * 60000).toISOString(),
    } });
    try {
      transport = nodemailer.createTransport(transportOptions(settings));
      const dashboard = new URL("/dashboard", process.env.FRONTEND_URL || "http://localhost:3000");
      dashboard.searchParams.set("order", order.orderCode);
      const result = await transport.sendMail({
        from: { name: settings.senderName || "Nutre Store NQN", address: settings.senderEmail },
        to: settings.notificationEmail,
        subject: `Nuevo pedido ${order.orderCode} - Nutre Store NQN`,
        messageId: `<order-${order.orderCode}@${settings.senderEmail.split("@")[1]}>`,
        text: [
          `Recibiste el pedido ${order.orderCode}.`, `Cliente: ${order.customerName}`, `Teléfono: ${order.customerPhone}`,
          ...(order.customerEmail ? [`Correo: ${order.customerEmail}`] : []),
          "", ...order.items.map((item) => `${item.title} (${item.variantName}) x ${item.quantity}: ${money(item.lineTotal)}`),
          "", `Entrega: ${money(order.deliveryFee)}`, `Total: ${money(order.total)}`,
          `Modalidad: ${order.fulfillment === "delivery" ? "Entrega a domicilio" : "Retiro"}`,
          "", `Abrir en el panel: ${dashboard}`, "Podés contactar al cliente desde el detalle, aunque no te haya escrito por WhatsApp.",
        ].join("\n"),
      });
      if (!result.accepted?.length) throw new Error("SMTP_REJECTED");
      await strapi.documents(ORDER_UID).update({ documentId, data: { notificationStatus: "sent", notificationSentAt: new Date().toISOString(), notificationNextAttemptAt: null } });
    } catch (error) {
      await strapi.documents(ORDER_UID).update({ documentId, data: { notificationStatus: "failed" } });
      // Nodemailer messages may contain addresses or server details; log only safe protocol metadata.
      strapi.log.warn(`No se pudo enviar el aviso del pedido ${order.orderCode}; intento ${attempts}/5; SMTP ${JSON.stringify(smtpErrorMetadata(error))}`);
    }
  } finally {
    transport?.close();
    inFlight.delete(documentId);
  }
}

const CUSTOMER_MAIL = {
  summary: { prefix: "summaryEmail", states: ["pending", "confirmed", "paid", "delivered"] },
  confirmation: { prefix: "confirmationEmail", token: "confirmationToken", states: ["confirmed", "paid", "delivered"] },
  receipt: { prefix: "receiptEmail", token: "receiptToken", states: ["paid", "delivered"] },
};

function customerEmailQueue(kind, email) {
  const { prefix } = CUSTOMER_MAIL[kind];
  return {
    [`${prefix}Status`]: email ? "pending" : "missing_email", [`${prefix}Attempts`]: 0,
    [`${prefix}SentAt`]: null, [`${prefix}NextAttemptAt`]: null,
  };
}

// A completed send only updates the document version and state that it actually used.
function updateCustomerEmail(strapi, order, kind, data) {
  const { token, states } = CUSTOMER_MAIL[kind];
  return strapi.db.query(ORDER_UID).update({
    where: { documentId: order.documentId, status: { $in: states }, ...(token ? { [token]: order[token] } : {}) }, data,
  });
}

async function customerMessage(order, kind) {
  if (kind === "summary") {
    const snapshot = order.orderSummarySnapshot || order;
    return {
      subject: `Recibimos tu pedido ${order.orderCode} - Nutre Store NQN`,
      id: `summary-${order.orderCode}`,
      text: [
        `Hola ${order.customerName}, recibimos tu pedido ${order.orderCode}.`,
        "Este es el resumen inicial del pedido que realizaste:", "",
        ...snapshot.items.map((item) => `${item.title} (${item.variantName}) x ${item.quantity}: ${money(item.lineTotal)}`),
        "", `Subtotal: ${money(snapshot.subtotal)}`, `Entrega: ${money(snapshot.deliveryFee)}`, `Total estimado inicial: ${money(snapshot.total)}`,
        `Modalidad: ${snapshot.fulfillment === "delivery" ? "Entrega a domicilio" : "Retiro"}`,
        "", "El pedido queda pendiente de revisión de disponibilidad y confirmación por parte de la tienda.",
        "Cuando confirmemos la venta, recibirás otro correo con el PDF, el importe final y nuestros datos bancarios. Esperá esa confirmación para transferir.",
        "Si ya recibiste la confirmación, utilizá los importes de su versión más reciente.",
        "Podés responder a este correo o contactarnos por WhatsApp para coordinar.",
      ].join("\n"),
    };
  }
  const confirmation = kind === "confirmation";
  const token = confirmation ? order.confirmationToken : order.receiptToken;
  const number = confirmation ? order.confirmationNumber : order.receiptNumber;
  if (!/^[0-9a-f]{64}$/.test(token)) throw Object.assign(new Error(), { code: "INVALID_PDF_TOKEN" });
  const pdf = await fs.readFile(path.join(process.cwd(), "public", "uploads", confirmation ? "confirmations" : "receipts", `${kind}-${token}.pdf`));
  const snapshot = confirmation ? (order.confirmationSnapshot || order) : order;
  return {
    subject: `${confirmation ? "Confirmación de tu pedido" : "Pago recibido de tu pedido"} ${order.orderCode} - Nutre Store NQN`,
    id: `${kind}-${token}`,
    text: confirmation ? [
      `Hola ${order.customerName}, confirmamos tu pedido ${order.orderCode}.`, "", `Total confirmado: ${money(snapshot.total)}.`,
      `Adjuntamos la confirmación de venta ${number} con el resumen de productos, los precios finales y nuestros datos bancarios para la transferencia.`,
      "Si recibiste una versión anterior, utilizá esta confirmación actualizada.",
      `Una vez realizada la transferencia, enviá el comprobante bancario en formato PDF por WhatsApp indicando el pedido ${order.orderCode}.`,
      "Si ya realizaste el pago, no vuelvas a transferir. La acreditación se verifica manualmente.",
      "", "Podés responder a este correo para coordinar el pago y la entrega o el retiro.", "Gracias por tu pedido.",
    ].join("\n") : [
      `Hola ${order.customerName}, verificamos la acreditación de la transferencia de tu pedido ${order.orderCode}.`,
      "", `Total pagado: ${money(order.total)}.`,
      `Adjuntamos tu recibo de pago ${number} en formato PDF.`,
      "Conservá este recibo como constancia del pago. Seguiremos coordinando la entrega o el retiro.",
      "Este correo confirma el pago; la entrega se registra por separado.", "", "Gracias por elegir Nutre Store NQN.",
    ].join("\n"),
    attachments: [{ filename: `${String(number).replace(/[^A-Za-z0-9_-]/g, "")}.pdf`, content: pdf, contentType: "application/pdf" }],
  };
}

async function notifyCustomer(strapi, documentId, kind) {
  const key = `${kind}:${documentId}`;
  if (customerMailInFlight.has(key)) return;
  customerMailInFlight.add(key);
  const { prefix, token, states } = CUSTOMER_MAIL[kind];
  let transport;
  try {
    const order = await strapi.documents(ORDER_UID).findOne({ documentId });
    if (!order || !states.includes(order.status) || (token && !order[token]) || order[`${prefix}Status`] === "sent") return;
    if (!order.customerEmail) {
      await updateCustomerEmail(strapi, order, kind, { [`${prefix}Status`]: "missing_email", [`${prefix}NextAttemptAt`]: null });
      return;
    }
    const settings = await strapi.documents(UID).findFirst({});
    if (!settings?.enabled) {
      await updateCustomerEmail(strapi, order, kind, { [`${prefix}Status`]: "disabled", [`${prefix}NextAttemptAt`]: null });
      return;
    }
    const attempts = Number(order[`${prefix}Attempts`] ?? 0) + 1;
    const scheduled = await updateCustomerEmail(strapi, order, kind, {
      [`${prefix}Status`]: "pending", [`${prefix}Attempts`]: attempts,
      [`${prefix}NextAttemptAt`]: new Date(Date.now() + Math.min(60, 2 ** attempts) * 60000).toISOString(),
    });
    if (!scheduled) return;
    try {
      const message = await customerMessage(order, kind);
      transport = nodemailer.createTransport(transportOptions(settings));
      const { id, ...content } = message;
      const result = await transport.sendMail({
        ...content, from: { name: settings.senderName || "Nutre Store NQN", address: settings.senderEmail },
        to: { address: order.customerEmail }, replyTo: settings.senderEmail,
        messageId: `<${id}@${settings.senderEmail.split("@")[1]}>`,
      });
      if (!result.accepted?.length) throw Object.assign(new Error(), { code: "SMTP_REJECTED" });
      await updateCustomerEmail(strapi, order, kind, {
        [`${prefix}Status`]: "sent", [`${prefix}SentAt`]: new Date().toISOString(), [`${prefix}NextAttemptAt`]: null,
      });
    } catch (error) {
      await updateCustomerEmail(strapi, order, kind, { [`${prefix}Status`]: "failed" });
      strapi.log.warn(`No se pudo enviar el correo ${kind} del pedido ${order.orderCode}; intento ${attempts}/5; SMTP ${JSON.stringify(smtpErrorMetadata(error))}`);
    }
  } finally {
    transport?.close(); customerMailInFlight.delete(key);
  }
}
const notifyCustomerSummary = (strapi, documentId) => notifyCustomer(strapi, documentId, "summary");
const notifyConfirmation = (strapi, documentId) => notifyCustomer(strapi, documentId, "confirmation");
const notifyReceipt = (strapi, documentId) => notifyCustomer(strapi, documentId, "receipt");

async function processNotifications(strapi) {
  const orders = await strapi.documents(ORDER_UID).findMany({
    filters: { notificationStatus: { $in: ["pending", "failed"] }, notificationAttempts: { $lt: 5 },
      $or: [{ notificationNextAttemptAt: { $null: true } }, { notificationNextAttemptAt: { $lte: new Date().toISOString() } }] },
    sort: ["createdAt:asc"], limit: 20,
  });
  for (const order of orders) await notifyOrder(strapi, order.documentId);
  for (const [kind, { prefix, states }] of Object.entries(CUSTOMER_MAIL)) {
    const customers = await strapi.documents(ORDER_UID).findMany({
      filters: {
        status: { $in: states }, [`${prefix}Status`]: { $in: ["pending", "failed"] }, [`${prefix}Attempts`]: { $lt: 5 },
        $or: [{ [`${prefix}NextAttemptAt`]: { $null: true } }, { [`${prefix}NextAttemptAt`]: { $lte: new Date().toISOString() } }],
      },
      sort: ["createdAt:asc"], limit: 20,
    });
    for (const order of customers) await notifyCustomer(strapi, order.documentId, kind);
  }
}
module.exports = { notifyOrder, notifyConfirmation, notifyCustomerSummary, notifyReceipt, notifyCustomer, customerEmailQueue, CUSTOMER_MAIL, processNotifications, transportOptions };
