"use strict";
const { randomBytes } = require("node:crypto");
const { generateOrderConfirmation } = require("./receipt");

async function prepareConfirmation(strapi, order, { reuseBank = false } = {}) {
  const raw = reuseBank && order.confirmationSnapshot?.bank
    ? order.confirmationSnapshot.bank
    : await strapi.documents("api::bank-setting.bank-setting").findFirst({});
  const bank = Object.fromEntries(["bankName", "accountHolder", "taxId", "alias", "cbuCvu", "accountNumber", "accountType", "instructions"].map((field) => [field, String(raw?.[field] ?? "").trim()]));
  if (![bank.bankName, bank.accountHolder, bank.taxId, bank.alias].every(Boolean) || !(bank.cbuCvu || bank.accountNumber)) {
    throw new Error("Completá tus datos bancarios en Strapi (banco, titular, CUIL/CUIT, alias y CBU/CVU o cuenta) antes de confirmar");
  }
  const revision = Number(order.confirmationRevision ?? 0) + 1;
  const confirmation = {
    confirmationRevision: revision,
    confirmationNumber: `CONF-${order.orderCode}-R${revision}`,
    confirmationToken: randomBytes(32).toString("hex"),
    confirmationIssuedAt: new Date().toISOString(),
  };
  const snapshot = {
    orderCode: order.orderCode, customerName: order.customerName, customerPhone: order.customerPhone,
    fulfillment: order.fulfillment, deliveryAddress: order.deliveryAddress, createdAt: order.createdAt,
    items: order.items, subtotal: order.subtotal, deliveryFee: order.deliveryFee, total: order.total, bank,
  };
  const filename = await generateOrderConfirmation(snapshot, confirmation, bank);
  return { filename, data: {
    ...confirmation, confirmationSnapshot: snapshot,
    confirmationVersions: [...(order.confirmationVersions ?? []), { ...confirmation, total: order.total }],
  } };
}
module.exports = { prepareConfirmation };
