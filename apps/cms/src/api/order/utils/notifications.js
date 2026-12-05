"use strict";

const nodemailer = require("nodemailer");
const { UID, decryptPassword } = require("../../../utils/email-settings");
const ORDER_UID = "api::order.order";
const inFlight = new Set();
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
async function processNotifications(strapi) {
  const orders = await strapi.documents(ORDER_UID).findMany({
    filters: { notificationStatus: { $in: ["pending", "failed"] }, notificationAttempts: { $lt: 5 },
      $or: [{ notificationNextAttemptAt: { $null: true } }, { notificationNextAttemptAt: { $lte: new Date().toISOString() } }] },
    sort: ["createdAt:asc"], limit: 20,
  });
  for (const order of orders) await notifyOrder(strapi, order.documentId);
}
module.exports = { notifyOrder, processNotifications, transportOptions };
