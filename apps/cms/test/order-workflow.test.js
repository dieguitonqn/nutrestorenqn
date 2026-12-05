"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { applyPricing } = require("../src/api/order/utils/pricing");
const { encryptPassword, decryptPassword, registerEmailSettings } = require("../src/utils/email-settings");
const { notifyOrder, notifyConfirmation, notifyCustomerSummary, notifyReceipt, customerEmailQueue, processNotifications, transportOptions } = require("../src/api/order/utils/notifications");
const { buildTransferReceipt, buildOrderConfirmation } = require("../src/api/order/utils/receipt");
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
function matches(entry, filters = {}) {
  return Object.entries(filters).every(([key, value]) => {
    if (key === "$or") return value.some((filter) => matches(entry, filter));
    if (value && typeof value === "object") return Object.entries(value).every(([operator, expected]) => {
      if (operator === "$eq") return entry[key] === expected;
      if (operator === "$ne") return entry[key] !== expected;
      if (operator === "$in") return expected.includes(entry[key]);
      if (operator === "$lt") return entry[key] < expected;
      if (operator === "$lte") return entry[key] != null && entry[key] <= expected;
      if (operator === "$null") return (entry[key] == null) === expected;
      throw new Error(`Unsupported test filter ${operator}`);
    });
    return entry[key] === value;
  });
}
async function waitFor(predicate) {
  const deadline = Date.now() + 2000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "Notification did not complete");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
function fakeStrapi(order = baseOrder()) {
  const state = { order, bank: bank(), email: { enabled: true, smtpHost: "smtp.test", smtpPort: 587, security: "starttls", senderEmail: "ventas@example.com", notificationEmail: "avisos@example.com" }, stock: 10, writes: 0 };
  const strapi = {
    contentType: () => ({ kind: "collectionType", uid: "api::order.order" }),
    log: { warn() {} },
    db: {
      transaction: async (callback) => callback(),
      query: () => ({ update: async ({ where, data }) => {
        if (!matches(state.order, where)) return null;
        state.writes++; Object.assign(state.order, structuredClone(data)); return structuredClone(state.order);
      } }),
    },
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
        findMany: async ({ filters } = {}) => [structuredClone(state.order)].filter((entry) => matches(entry, filters)),
        create: async ({ data }) => { state.writes++; state.order = { documentId: "o1", createdAt: new Date().toISOString(), ...structuredClone(data) }; return structuredClone(state.order); },
        update: async ({ data }) => { state.writes++; Object.assign(state.order, structuredClone(data)); return structuredClone(state.order); },
      };
    },
  };
  return { state, strapi, controller: controllerFactory({ strapi }) };
}
function context(body) {
  return { request: { body }, state: {}, params: { documentId: "o1" }, headers: {}, set(name, value) { this.headers[name] = value; }, get: (name) => name === "x-store-actor" ? "owner@example.com" : process.env.ORDERS_INTERNAL_SECRET,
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

const createInput = () => ({
  customerName: "Cliente nuevo", customerPhone: "5492991234567", customerEmail: " cliente@example.com ",
  fulfillment: "pickup", idempotencyKey: "11111111-1111-4111-8111-111111111111",
  items: [{ productId: "p1", variantId: 1, quantity: 1 }],
});

test("creating a pending order notifies both owner and customer before confirmation; duplicates do not resend", async (t) => {
  const { state, controller } = fakeStrapi(); const messages = [];
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (data) => { messages.push(data); return { accepted: [data.to] }; }, close() {} }));
  const ctx = context(createInput()); await controller.internalCreate(ctx);
  assert.equal(ctx.status, 201); assert.equal(state.order.status, "pending");
  assert.equal(state.order.customerEmail, "cliente@example.com"); assert.equal(state.stock, 10);
  await waitFor(() => state.order.notificationStatus === "sent" && state.order.summaryEmailStatus === "sent");
  assert.equal(messages.length, 2);
  const owner = messages.find((message) => typeof message.to === "string");
  const customer = messages.find((message) => message.to.address === "cliente@example.com");
  assert.equal(owner.to, state.email.notificationEmail);
  assert.match(owner.text, /cliente@example.com/); assert.equal(owner.attachments, undefined);
  assert.match(customer.text, /pendiente de revisión/); assert.match(customer.text, /Gel energético/);
  assert.equal(customer.attachments, undefined); assert.match(customer.text, /Esperá esa confirmación para transferir/);
  assert.equal(state.order.confirmationToken, undefined);
  const duplicate = context(createInput()); await controller.internalCreate(duplicate);
  assert.equal(duplicate.body.duplicate, true); assert.equal(messages.length, 2);
});

test("new orders require a valid single customer email before saving or sending", async (t) => {
  t.mock.method(nodemailer, "createTransport", () => { throw new Error("Must not connect"); });
  for (const customerEmail of [undefined, "", "incorrecto", "a@example.com,b@example.com", "a@example.com\r\nBcc:b@example.com", { address: "a@example.com" }]) {
    const { state, controller } = fakeStrapi();
    const ctx = context({ ...createInput(), customerEmail }); await controller.internalCreate(ctx);
    assert.equal(ctx.status, 400); assert.match(ctx.body.error.message, /correo válido/); assert.equal(state.writes, 0);
  }
});

test("confirming and revising a sale automatically sends each exact PDF to the customer once", async (t) => {
  const { state, strapi, controller } = fakeStrapi({ ...baseOrder(), customerEmail: "cliente@example.com", internalNotes: "NOTA INTERNA PRIVADA" });
  const messages = [];
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (data) => { messages.push(data); return { accepted: [data.to.address] }; }, close() {} }));
  await notifyConfirmation(strapi, "o1"); assert.equal(messages.length, 0);
  const ctx = context({ nextStatus: "confirmed" }); await controller.internalTransition(ctx);
  assert.equal(state.order.status, "confirmed");
  await waitFor(() => state.order.confirmationEmailStatus === "sent");
  const first = messages[0];
  assert.equal(messages.length, 1); assert.equal(first.to.address, "cliente@example.com"); assert.equal(first.replyTo, state.email.senderEmail);
  assert.equal(first.attachments[0].contentType, "application/pdf");
  const pdf = await fs.readFile(path.join(temporary, "public/uploads/confirmations", `confirmation-${state.order.confirmationToken}.pdf`));
  assert.deepEqual(first.attachments[0].content, pdf); assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(!first.text.includes("NOTA INTERNA PRIVADA")); assert.equal(state.stock, 7);
  await notifyConfirmation(strapi, "o1"); assert.equal(messages.length, 1);
  const pricing = context({ pricing: [{ index: 0, mode: "discount", value: 5 }], expectedPricingRevision: 0 });
  await controller.internalTransition(pricing);
  await waitFor(() => state.order.confirmationEmailStatus === "sent");
  assert.equal(messages.length, 2); assert.notEqual(messages[1].messageId, first.messageId);
  assert.match(messages[1].attachments[0].filename, /R2\.pdf$/); assert.equal(state.order.total, 335.15);
  assert.notDeepEqual(messages[1].attachments[0].content, pdf);
  state.bank.alias = "CUENTA.ACTUALIZADA";
  await controller.internalIssueConfirmation(context({}));
  await waitFor(() => state.order.confirmationEmailStatus === "sent");
  assert.equal(messages.length, 3); assert.match(messages[2].attachments[0].filename, /R3\.pdf$/);
  assert.equal(state.order.confirmationSnapshot.bank.alias, "CUENTA.ACTUALIZADA");
});

test("failed customer email preserves confirmed sale, retries after restart, then permits manual retry", async (t) => {
  const { state, strapi, controller } = fakeStrapi({ ...baseOrder(), customerEmail: "cliente@example.com", notificationStatus: "sent" });
  let fail = true; let sends = 0;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (data) => {
    sends++; if (fail) throw Object.assign(new Error("private SMTP details"), { code: "EAUTH", responseCode: 535 });
    return { accepted: [data.to.address] };
  }, close() {} }));
  await controller.internalTransition(context({ nextStatus: "confirmed" }));
  await waitFor(() => state.order.confirmationEmailStatus === "failed");
  assert.equal(state.order.status, "confirmed"); assert.equal(state.stock, 7); assert.ok(state.order.confirmationToken);
  assert.equal(state.order.confirmationEmailAttempts, 1); assert.ok(state.order.confirmationEmailNextAttemptAt);
  await processNotifications(strapi); assert.equal(sends, 1, "Do not retry before due time");
  state.order.confirmationEmailNextAttemptAt = new Date(0).toISOString();
  await processNotifications(strapi); assert.equal(sends, 2); assert.equal(state.order.confirmationEmailAttempts, 2);
  state.order.confirmationEmailAttempts = 5; state.order.confirmationEmailNextAttemptAt = null;
  await processNotifications(strapi); assert.equal(sends, 2, "Stop at five attempts");
  fail = false;
  await controller.internalRetryConfirmationEmail(context({}));
  assert.equal(state.order.confirmationEmailStatus, "sent"); assert.equal(state.order.confirmationEmailAttempts, 1);
  await controller.internalRetryConfirmationEmail(context({})); assert.equal(sends, 3);
});

test("legacy orders without email still confirm; disabled SMTP does not send to customers", async (t) => {
  let connections = 0;
  t.mock.method(nodemailer, "createTransport", () => { connections++; throw new Error("Must not connect"); });
  const legacy = fakeStrapi(); await legacy.controller.internalTransition(context({ nextStatus: "confirmed" }));
  await waitFor(() => legacy.state.order.confirmationEmailStatus === "missing_email");
  assert.equal(legacy.state.order.status, "confirmed"); assert.ok(legacy.state.order.confirmationToken);
  const disabled = fakeStrapi({ ...baseOrder(), documentId: "o2", customerEmail: "cliente@example.com" });
  disabled.state.email.enabled = false;
  const ctx = context({ nextStatus: "confirmed" }); ctx.params.documentId = "o2";
  await disabled.controller.internalTransition(ctx);
  await waitFor(() => disabled.state.order.confirmationEmailStatus === "disabled"); assert.equal(connections, 0);
});

test("completion of an older email cannot mark a newer PDF version as sent", async (t) => {
  const { state, strapi, controller } = fakeStrapi({ ...baseOrder(), customerEmail: "cliente@example.com" });
  let release; let sending = false;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (data) => {
    sending = true; await new Promise((resolve) => { release = resolve; }); return { accepted: [data.to.address] };
  }, close() {} }));
  await controller.internalTransition(context({ nextStatus: "confirmed" }));
  await waitFor(() => sending);
  const oldToken = state.order.confirmationToken;
  await controller.internalTransition(context({ pricing: [{ index: 0, mode: "discount", value: 5 }], expectedPricingRevision: 0 }));
  assert.notEqual(state.order.confirmationToken, oldToken);
  release(); await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.order.confirmationEmailStatus, "pending"); assert.equal(state.order.confirmationEmailSentAt, null);
  sending = false;
  const retry = notifyConfirmation(strapi, "o1"); await waitFor(() => sending); release(); await retry;
  assert.equal(state.order.confirmationEmailStatus, "sent");
});

test("customer summary retries retain original prices independently from the owner email", async (t) => {
  const { state, strapi, controller } = fakeStrapi(); let fail = true; const messages = [];
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (data) => {
    if (typeof data.to !== "string" && fail) throw Object.assign(new Error("SMTP rejection"), { code: "EAUTH" });
    messages.push(data); return { accepted: [data.to] };
  }, close() {} }));
  await controller.internalCreate(context(createInput()));
  await waitFor(() => state.order.summaryEmailStatus === "failed" && state.order.notificationStatus === "sent");
  const original = state.order.orderSummarySnapshot;
  state.order.items[0].lineTotal = 1; state.order.total = 1;
  await processNotifications(strapi); assert.equal(messages.length, 1, "Summary must wait until due");
  state.order.summaryEmailNextAttemptAt = new Date(0).toISOString(); fail = false;
  await processNotifications(strapi);
  assert.equal(state.order.summaryEmailStatus, "sent"); assert.equal(state.order.notificationAttempts, 1);
  assert.match(messages[1].text, /100,05/); assert.equal(original.total, 100.05);
  await notifyCustomerSummary(strapi, "o1"); assert.equal(messages.length, 2);
});

test("payment verification sends the exact paid receipt and regeneration does not send duplicates", async (t) => {
  const { state, strapi, controller } = fakeStrapi({ ...baseOrder(), customerEmail: "cliente@example.com" }); const messages = [];
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async (data) => { messages.push(data); return { accepted: [data.to.address] }; }, close() {} }));
  await notifyReceipt(strapi, "o1"); assert.equal(messages.length, 0);
  await controller.internalTransition(context({ nextStatus: "confirmed" }));
  await waitFor(() => state.order.confirmationEmailStatus === "sent");
  assert.equal(state.order.receiptEmailStatus, undefined);
  await controller.internalTransition(context({ nextStatus: "paid" }));
  await waitFor(() => state.order.receiptEmailStatus === "sent");
  assert.equal(messages.length, 2); const message = messages[1];
  assert.equal(message.to.address, "cliente@example.com"); assert.match(message.subject, /Pago recibido/);
  assert.match(message.text, /verificamos la acreditación/); assert.match(message.text, /entrega se registra por separado/);
  assert.deepEqual(message.attachments[0].content, await fs.readFile(path.join(temporary, "public/uploads/receipts", `receipt-${state.order.receiptToken}.pdf`)));
  assert.equal(state.order.status, "paid"); assert.equal(state.order.deliveredAt, undefined);
  await notifyReceipt(strapi, "o1");
  await controller.internalIssueReceipt(context({}));
  await new Promise((resolve) => setImmediate(resolve)); assert.equal(messages.length, 2);
});

test("failed receipt email keeps the verified payment and supports persisted and manual retries", async (t) => {
  const { state, strapi, controller } = fakeStrapi();
  await controller.internalTransition(context({ nextStatus: "confirmed" }));
  await controller.internalTransition(context({ nextStatus: "paid" }));
  await new Promise((resolve) => setImmediate(resolve));
  state.order.notificationStatus = "sent";
  state.order.customerEmail = "cliente@example.com";
  Object.assign(state.order, customerEmailQueue("receipt", state.order.customerEmail));
  let fail = true; let sends = 0;
  t.mock.method(nodemailer, "createTransport", () => ({ sendMail: async () => { sends++; if (fail) throw new Error("SMTP failure"); return { accepted: ["cliente@example.com"] }; }, close() {} }));
  await notifyReceipt(strapi, "o1"); assert.equal(state.order.receiptEmailStatus, "failed");
  assert.equal(state.order.status, "paid"); const token = state.order.receiptToken;
  await processNotifications(strapi); assert.equal(sends, 1);
  state.order.receiptEmailNextAttemptAt = new Date(0).toISOString();
  await processNotifications(strapi); assert.equal(sends, 2);
  state.order.receiptEmailAttempts = 5; await processNotifications(strapi); assert.equal(sends, 2);
  fail = false;
  await controller.internalRetryReceiptEmail(context({}));
  assert.equal(state.order.receiptEmailStatus, "sent"); assert.equal(state.order.receiptToken, token);
});

async function proofUploadContext(buffer, filename = "banco.pdf", mime = "application/pdf") {
  const filepath = path.join(temporary, `upload-${require("node:crypto").randomUUID()}.pdf`);
  await fs.writeFile(filepath, buffer);
  const ctx = context({}); ctx.request.files = { files: { filepath, originalFilename: filename, mimetype: mime, size: buffer.length } };
  return ctx;
}
const bankPdf = () => buildTransferReceipt(baseOrder(), { receiptNumber: "BANCO-TEST", receiptIssuedAt: baseOrder().createdAt });

test("bank proof is private, immutable, deduplicated and audited without verifying payment", async () => {
  const { state, controller } = fakeStrapi(); const pdf = await bankPdf();
  const ctx = await proofUploadContext(pdf); await controller.internalUploadPaymentProof(ctx);
  assert.equal(ctx.status, 201); assert.equal(state.order.status, "pending"); assert.equal(state.stock, 10);
  const proof = state.order.paymentProofs[0];
  assert.equal(proof.uploadedBy, "owner@example.com"); assert.equal(proof.orderCode, state.order.orderCode);
  assert.equal(proof.sha256, require("node:crypto").createHash("sha256").update(pdf).digest("hex"));
  assert.equal(state.order.statusHistory.at(-1).paymentProof.id, proof.id);
  const destination = path.join(temporary, "private/payment-proofs", `${proof.id}.pdf`);
  assert.deepEqual(await fs.readFile(destination), pdf);
  await assert.rejects(fs.access(path.join(temporary, "public/uploads/payment-proofs", `${proof.id}.pdf`)));
  assert.equal((await fs.stat(destination)).mode & 0o777, 0o600);
  const duplicate = await proofUploadContext(pdf); await controller.internalUploadPaymentProof(duplicate);
  assert.equal(duplicate.body.duplicate, true); assert.equal(state.order.paymentProofs.length, 1); assert.equal(state.order.statusHistory.length, 1);
  const download = context({}); download.params.proofId = proof.id;
  await controller.internalDownloadPaymentProof(download);
  assert.deepEqual(download.body, pdf); assert.equal(download.headers["Cache-Control"], "private, no-store");
  await controller.internalTransition(context({ nextStatus: "confirmed" }));
  await controller.internalTransition(context({ nextStatus: "paid" }));
  assert.deepEqual(state.order.statusHistory.at(-1).paymentProofIds, [proof.id]);
  await controller.internalTransition(context({ nextStatus: "cancelled", reason: "Reintegro de prueba", refundCompleted: true }));
  assert.equal(state.order.status, "cancelled");
  await controller.internalDownloadPaymentProof(download); assert.deepEqual(download.body, pdf);
  await fs.appendFile(destination, "tampered");
  const tampered = context({}); tampered.params.proofId = proof.id;
  await controller.internalDownloadPaymentProof(tampered); assert.equal(tampered.status, 400);
});

test("bank proof rejects invalid PDF, oversize, wrong file types and unauthenticated access", async () => {
  const { state, controller } = fakeStrapi();
  for (const [buffer, filename, mime] of [
    [Buffer.from("this is not a PDF"), "fake.pdf", "application/pdf"],
    [Buffer.alloc(5 * 1024 * 1024 + 1), "large.pdf", "application/pdf"],
    [await bankPdf(), "bank.html", "text/html"],
  ]) {
    const ctx = await proofUploadContext(buffer, filename, mime); await controller.internalUploadPaymentProof(ctx);
    assert.equal(ctx.status, 400); assert.equal(state.order.paymentProofs, undefined);
  }
  const blocked = await proofUploadContext(await bankPdf()); blocked.get = () => "wrong-secret";
  await controller.internalUploadPaymentProof(blocked); assert.equal(blocked.status, 401);
  const read = context({}); read.params.proofId = "../escape";
  await controller.internalDownloadPaymentProof(read); assert.equal(read.status, 404);
  read.get = () => "wrong-secret"; await controller.internalDownloadPaymentProof(read); assert.equal(read.status, 401);
});

test("failed proof persistence removes only its new file and leaves existing audit records intact", async () => {
  const { state, strapi, controller } = fakeStrapi();
  const first = await proofUploadContext(await bankPdf()); await controller.internalUploadPaymentProof(first);
  const saved = structuredClone(state.order.paymentProofs);
  const before = await fs.readdir(path.join(temporary, "private/payment-proofs"));
  const original = strapi.documents.bind(strapi);
  strapi.documents = (uid) => { const documents = original(uid); return uid === "api::order.order" ? { ...documents, update: async () => { throw new Error("DB failure"); } } : documents; };
  const second = await proofUploadContext(Buffer.concat([await bankPdf(), Buffer.from("\n")]));
  await controller.internalUploadPaymentProof(second); assert.equal(second.status, 400);
  assert.deepEqual(state.order.paymentProofs, saved);
  assert.deepEqual(await fs.readdir(path.join(temporary, "private/payment-proofs")), before);
});
