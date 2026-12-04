"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { applyPricing } = require("../src/api/order/utils/pricing");
const { encryptPassword, decryptPassword, registerEmailSettings } = require("../src/utils/email-settings");
const { notifyOrder, processNotifications, transportOptions } = require("../src/api/order/utils/notifications");
const controllerFactory = require("../src/api/order/controllers/order");
const nodemailer = require("nodemailer");
const temporary = require("node:fs").mkdtempSync(path.join(os.tmpdir(), "nutremax-orders-"));
const originalDirectory = process.cwd();
process.chdir(temporary);
after(async () => { process.chdir(originalDirectory); await fs.rm(temporary, { recursive: true, force: true }); });
process.env.EMAIL_SETTINGS_ENCRYPTION_KEY = "test-encryption-key-only-for-this-test-run";
process.env.ORDERS_INTERNAL_SECRET = "internal-test-secret";
const item = { productId: "p1", variantId: 1, variantIndex: 0, title: "Gel energético", variantName: "Frutilla", quantity: 3, unitPrice: 100.05, lineTotal: 300.15 };
const baseOrder = () => ({ documentId: "o1", orderCode: "NQN-TEST-12345678", idempotencyKey: "00000000-0000-0000-0000-000000000000", status: "pending", customerName: "Cliente de prueba", customerPhone: "5492991234567", fulfillment: "pickup", items: [structuredClone(item)], subtotal: 300.15, deliveryFee: 50, total: 350.15, createdAt: "2026-12-04T15:00:00Z", pricingRevision: 0, statusHistory: [], notificationStatus: "pending", notificationAttempts: 0 });
const bank = () => ({ bankName: "Banco de prueba", accountHolder: "Vendedor de prueba", taxId: "20-12345678-9", alias: "MI.ALIAS.TEST", cbuCvu: "0123456789012345678901" });
function fakeStrapi(order = baseOrder()) {
  const state = { order, bank: bank(), email: { enabled: true, smtpHost: "smtp.test", smtpPort: 587, security: "starttls", senderEmail: "ventas@example.com", notificationEmail: "avisos@example.com" }, stock: 10, writes: 0 };
  const strapi = {
    contentType: () => ({ kind: "collectionType", uid: "api::order.order" }),
    log: { warn() {} },
    db: { transaction: async (callback) => callback() },
    documents(uid) {
      if (uid === "api::bank-setting.bank-setting") return { findFirst: async () => structuredClone(state.bank) };
      if (uid === "api::email-setting.email-setting") return { findFirst: async () => structuredClone(state.email) };
      if (uid === "api::store-setting.store-setting") return { findFirst: async () => ({ deliveryEnabled: false }) };
      if (uid === "api::product.product") return {
        findOne: async () => ({ title: item.title, variants: [{ id: 1, name: item.variantName, stock: state.stock, price: item.unitPrice }] }),
        update: async ({ data }) => { state.stock = data.variants[0].stock; },
      };
      return {
        findOne: async () => structuredClone(state.order),
        findMany: async ({ filters } = {}) => {
          if (filters?.notificationStatus) return [state.order].filter((entry) => ["pending", "failed"].includes(entry.notificationStatus) && entry.notificationAttempts < 5);
          return [structuredClone(state.order)];
        },
        update: async ({ data }) => { state.writes++; Object.assign(state.order, structuredClone(data)); return structuredClone(state.order); },
      };
    },
  };
  return { state, strapi, controller: controllerFactory({ strapi }) };
}
function context(body) {
  return { request: { body }, params: { documentId: "o1" }, get: () => process.env.ORDERS_INTERNAL_SECRET,
    badRequest(message) { this.status = 400; this.body = { error: { message } }; }, notFound(message) { this.status = 404; this.body = { error: { message } }; },
    unauthorized() { this.status = 401; }, conflict(message) { this.status = 409; this.body = { error: { message } }; },
  };
}

test("discounts round once per unit and preserve the original price", () => {
  const order = baseOrder();
  const result = applyPricing(order, [{ index: 0, mode: "discount", value: 5 }], 0);
  assert.equal(result.items[0].unitPrice, 95.05);
  assert.equal(result.items[0].lineTotal, 285.15);
  assert.equal(result.total, 335.15);
  const second = applyPricing({ ...order, ...result }, [{ index: 0, mode: "discount", value: 10 }], 1);
  assert.equal(second.items[0].unitPrice, 90.05);
  assert.equal(second.items[0].originalUnitPrice, 100.05);
});
test("manual price and shipping use cents without floating point drift", () => {
  const result = applyPricing(baseOrder(), [{ index: 0, mode: "final", value: "99.99" }], 0);
  assert.equal(result.subtotal, 299.97); assert.equal(result.total, 349.97);
});
test("invalid, stale and paid edits are rejected", () => {
  for (const value of ["", null, -1, 101, "not-a-number", true]) assert.throws(() => applyPricing(baseOrder(), [{ index: 0, mode: "discount", value }], 0));
  assert.throws(() => applyPricing(baseOrder(), [{ index: 0, mode: "final", value: 5 }], 2), /cambiaron/);
  assert.throws(() => applyPricing({ ...baseOrder(), status: "paid" }, [{ index: 0, mode: "final", value: 5 }], 0), /antes de registrar el pago/);
});
test("SMTP password uses authenticated reversible encryption", () => {
  const encrypted = encryptPassword("smtp-test-password");
  assert.ok(!encrypted.includes("smtp-test-password"));
  assert.equal(decryptPassword(encrypted), "smtp-test-password");
  assert.notEqual(encrypted, encryptPassword("smtp-test-password"));
  assert.throws(() => decryptPassword(encrypted.replace(/.$/, "X")));
});
test("Strapi password is input-only; an empty edit preserves the saved password", async () => {
  let middleware; let saved = {};
  const documents = () => ({ findFirst: async () => saved });
  documents.use = (callback) => { middleware = callback; };
  registerEmailSettings({ documents });
  const context = { uid: "api::email-setting.email-setting", action: "create", params: { data: { smtpPassword: "smtp-password", smtpPasswordEncrypted: "forged" } } };
  await middleware(context, async () => { saved = { ...context.params.data }; });
  assert.equal(saved.smtpPassword, undefined); assert.equal(decryptPassword(saved.smtpPasswordEncrypted), "smtp-password");
  const previous = saved.smtpPasswordEncrypted;
  context.action = "update"; context.params.data = { smtpPassword: "", smtpPasswordEncrypted: "forged" };
  await middleware(context, async () => { saved = { ...saved, ...context.params.data }; });
  assert.equal(saved.smtpPasswordEncrypted, previous);
});
test("encrypted credential is removed from Content Manager responses", async () => {
  const middleware = require("../src/middlewares/email-secrets")();
  const ctx = { path: "/content-manager/single-types/api%3A%3Aemail-setting.email-setting", body: { data: { smtpPasswordEncrypted: "secret", smtpPassword: "plaintext", smtpHost: "smtp.test" } } };
  await middleware(ctx, async () => {});
  assert.deepEqual(ctx.body.data, { smtpHost: "smtp.test" });
});
test("the password field definition remains available in the Strapi editor", async () => {
  const middleware = require("../src/middlewares/email-secrets")();
  const ctx = { path: "/content-manager/content-types/api::email-setting.email-setting/configuration", body: { data: { attributes: { smtpPassword: { type: "password" } } } } };
  await middleware(ctx, async () => {});
  assert.equal(ctx.body.data.attributes.smtpPassword.type, "password");
});
test("SMTP SSL and STARTTLS options match the selected mode", () => {
  assert.equal(transportOptions({ security: "ssl_tls", smtpPort: 465 }).secure, true);
  const tls = transportOptions({ security: "starttls", smtpPort: 587 });
  assert.equal(tls.secure, false); assert.equal(tls.requireTLS, true); assert.equal(tls.ignoreTLS, false);
});
test("notification succeeds once and carries the order link", async (t) => {
  const { state, strapi } = fakeStrapi(); let message; let sends = 0;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (data) => { sends++; message = data; return { accepted: [data.to] }; }, close() {} }));
  await Promise.all([notifyOrder(strapi, "o1"), notifyOrder(strapi, "o1")]);
  await notifyOrder(strapi, "o1");
  assert.equal(sends, 1); assert.equal(state.order.notificationStatus, "sent");
  assert.match(message.text, /dashboard\?order=NQN-TEST-12345678/);
});
test("SMTP failure keeps the order and persists a retry; exhausted attempts stop", async (t) => {
  const { state, strapi } = fakeStrapi(); let sends = 0;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async () => { sends++; throw new Error("SMTP failed"); }, close() {} }));
  await notifyOrder(strapi, "o1");
  assert.equal(state.order.status, "pending"); assert.equal(state.order.notificationStatus, "failed");
  assert.equal(state.order.notificationAttempts, 1); assert.ok(state.order.notificationNextAttemptAt);
  state.order.notificationAttempts = 5;
  await processNotifications(strapi); assert.equal(sends, 1);
});
test("disabled mail does not create an SMTP connection", async (t) => {
  const { state, strapi } = fakeStrapi(); state.email.enabled = false;
  t.mock.method(nodemailer, "createTransport", () => { throw new Error("Should not send"); });
  await notifyOrder(strapi, "o1"); assert.equal(state.order.notificationStatus, "disabled");
});
test("missing seller banking data prevents confirmation and stock changes", async () => {
  const { state, controller } = fakeStrapi(); state.bank.alias = "";
  const ctx = context({ nextStatus: "confirmed" }); await controller.internalTransition(ctx);
  assert.equal(ctx.status, 400); assert.equal(state.order.status, "pending"); assert.equal(state.stock, 10);
});
test("confirmation, price revision, payment and receipt preserve correct totals and documents", async () => {
  const { state, controller } = fakeStrapi();
  let ctx = context({ nextStatus: "confirmed" }); await controller.internalTransition(ctx);
  assert.ok(!ctx.body.error, JSON.stringify(ctx.body));
  assert.equal(state.stock, 7); assert.equal(state.order.status, "confirmed"); assert.ok(state.order.confirmationToken);
  const originalToken = state.order.confirmationToken;
  const originalPdf = await fs.readFile(path.join(temporary, "public/uploads/confirmations", `confirmation-${originalToken}.pdf`));
  assert.equal(originalPdf.subarray(0, 4).toString(), "%PDF");
  state.bank.alias = "NUEVO.ALIAS";
  ctx = context({ pricing: [{ index: 0, mode: "discount", value: 5 }], expectedPricingRevision: 0 });
  await controller.internalTransition(ctx); assert.ok(!ctx.body.error, JSON.stringify(ctx.body));
  assert.equal(state.order.total, 335.15); assert.equal(state.order.confirmationSnapshot.bank.alias, "MI.ALIAS.TEST");
  assert.notEqual(state.order.confirmationToken, originalToken); assert.equal(state.order.confirmationVersions.length, 2);
  assert.deepEqual(await fs.readFile(path.join(temporary, "public/uploads/confirmations", `confirmation-${originalToken}.pdf`)), originalPdf);
  assert.equal(state.stock, 7);
  ctx = context({ nextStatus: "paid" }); await controller.internalTransition(ctx);
  assert.equal(state.order.status, "paid"); assert.ok(state.order.receiptToken); assert.ok(state.order.paidAt);
  const receipt = await fs.readFile(path.join(temporary, "public/uploads/receipts", `receipt-${state.order.receiptToken}.pdf`));
  assert.equal(receipt.subarray(0, 4).toString(), "%PDF");
  ctx = context({ pricing: [{ index: 0, mode: "final", value: 1 }], expectedPricingRevision: 1 });
  await controller.internalTransition(ctx); assert.equal(ctx.status, 400); assert.equal(state.order.total, 335.15);
});
