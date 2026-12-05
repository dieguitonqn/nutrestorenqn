"use strict";

const { factories } = require("@strapi/strapi");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { generateTransferReceipt } = require("../utils/receipt");
const { prepareConfirmation } = require("../utils/confirmation");
const { applyPricing, cents } = require("../utils/pricing");
const { notifyOrder, notifyConfirmation, notifyCustomerSummary, notifyReceipt, notifyCustomer, customerEmailQueue, CUSTOMER_MAIL } = require("../utils/notifications");
const { preparePaymentProof, readPaymentProof } = require("../utils/payment-proofs");

const ORDER_UID = "api::order.order";
const PRODUCT_UID = "api::product.product";
const SETTINGS_UID = "api::store-setting.store-setting";
const activeTransitions = new Set();

function isInternal(ctx) {
  const expected = process.env.ORDERS_INTERNAL_SECRET || "";
  const supplied = ctx.get("x-store-service-secret");
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireInternal(ctx) {
  if (!isInternal(ctx)) {
    ctx.unauthorized("Unauthorized service request");
    return false;
  }
  return true;
}

function normalizePhone(value) {
  return String(value ?? "").replace(/[^\d+]/g, "");
}

function publicSettings(raw) {
  return {
    deliveryEnabled: raw?.deliveryEnabled === true,
    deliveryFee: Math.max(0, Number(raw?.deliveryFee ?? 0)),
    deliveryArea: String(raw?.deliveryArea ?? "Neuquén capital, zona centro"),
    lowStockThreshold: Math.max(1, Number(raw?.lowStockThreshold ?? 2)),
  };
}

async function getSettings(strapi) {
  return strapi.documents(SETTINGS_UID).findFirst({});
}

async function findProduct(strapi, documentId, status = "published") {
  return strapi.documents(PRODUCT_UID).findOne({
    documentId,
    status,
    populate: { category: true, variants: true },
  });
}

function assertCustomer(data) {
  if (!data || typeof data !== "object") throw new Error("Datos del pedido inválidos");
  const name = String(data.customerName ?? "").trim();
  const phone = normalizePhone(data.customerPhone);
  const email = typeof data.customerEmail === "string" ? data.customerEmail.trim() : "";
  const fulfillment = data.fulfillment;
  const address = String(data.deliveryAddress ?? "").trim();
  if (name.length < 2 || name.length > 100) throw new Error("Revisá el nombre del comprador");
  if (!/^\+?\d{8,15}$/.test(phone)) throw new Error("Revisá el teléfono del comprador");
  if (email.length > 254 || !/^[^\s@<>(),;:"\\\u0000-\u001f\u007f]+@[^\s@<>(),;:"\\\u0000-\u001f\u007f]+\.[^\s@<>(),;:"\\\u0000-\u001f\u007f]+$/.test(email)) {
    throw new Error("Ingresá un correo válido para recibir la confirmación del pedido");
  }
  if (!["pickup", "delivery"].includes(fulfillment)) throw new Error("Elegí retiro o entrega");
  if (fulfillment === "delivery" && (address.length < 5 || address.length > 300)) {
    throw new Error("La dirección de entrega no es válida");
  }
  return { name, phone, email, fulfillment, address };
}

async function currentItems(strapi, requested) {
  if (!Array.isArray(requested) || requested.length < 1 || requested.length > 20) {
    throw new Error("El carrito no tiene un formato válido");
  }
  const normalized = new Map();
  for (const line of requested) {
    const documentId = String(line?.productId ?? "");
    const variantId = Number(line?.variantId);
    const requestedVariantIndex = Number.isInteger(line?.variantIndex) && line.variantIndex >= 0
      ? line.variantIndex
      : null;
    const requestedVariantName = typeof line?.variantName === "string" ? line.variantName.trim() : "";
    const quantity = Number(line?.quantity);
    if (!documentId || !Number.isInteger(variantId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new Error("Hay un producto o una cantidad inválida en el carrito");
    }
    const key = requestedVariantIndex === null
      ? `${documentId}:id:${variantId}`
      : `${documentId}:index:${requestedVariantIndex}`;
    const current = normalized.get(key);
    const totalQuantity = (current?.quantity ?? 0) + quantity;
    if (totalQuantity > 99) throw new Error("La cantidad de un producto supera el límite permitido");
    normalized.set(key, { documentId, variantId, variantIndex: requestedVariantIndex, variantName: requestedVariantName, quantity: totalQuantity });
  }
  const result = [];
  for (const { documentId, variantId, variantIndex: requestedIndex, variantName, quantity } of normalized.values()) {
    const product = await findProduct(strapi, documentId);
    const variants = product?.variants ?? [];
    const indexedVariant = requestedIndex === null ? null : variants[requestedIndex];
    const indexMatchesName = !variantName || String(indexedVariant?.name ?? "Unidad") === variantName;
    let variantIndex = indexedVariant && indexedVariant.active !== false && indexMatchesName
      ? requestedIndex
      : -1;
    if (variantIndex < 0 && variantName) {
      const matches = variants
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => entry.active !== false && String(entry.name ?? "Unidad") === variantName);
      if (matches.length === 1) variantIndex = matches[0].index;
    }
    if (variantIndex < 0) {
      variantIndex = variants.findIndex((entry) => Number(entry.id) === variantId && entry.active !== false);
    }
    const variant = variantIndex >= 0 ? product.variants[variantIndex] : null;
    if (!product || !variant) throw new Error("Un producto ya no está disponible. Actualizá el catálogo");
    const stock = Number(variant.stock ?? 0);
    if (stock < quantity) throw new Error(`No hay disponibilidad suficiente para ${product.title}`);
    const price = cents(variant.price) / 100;
    if (!Number.isFinite(price) || price < 0) throw new Error("El precio de un producto no es válido");
    result.push({
      productId: documentId,
      variantId: Number(variant.id),
      variantIndex,
      variantSku: String(variant.sku ?? ""),
      title: String(product.title),
      variantName: String(variant.name ?? "Unidad"),
      quantity,
      unitPrice: price,
      lineTotal: cents(price) * quantity / 100,
    });
  }
  return result;
}

async function setInventory(strapi, order, direction) {
  const byProduct = new Map();
  for (const item of order.items) {
    if (!byProduct.has(item.productId)) byProduct.set(item.productId, []);
    byProduct.get(item.productId).push(item);
  }
  const snapshots = [];
  try {
    for (const [documentId, items] of byProduct) {
      const [publishedProduct, draftProduct] = await Promise.all([
        findProduct(strapi, documentId, "published"),
        findProduct(strapi, documentId, "draft"),
      ]);
      if (!publishedProduct || !draftProduct) throw new Error(`El producto ${items[0].title} ya no está publicado`);
      const publishedVariants = publishedProduct.variants ?? [];
      const variants = (draftProduct.variants ?? []).map((variant) => ({ ...variant }));
      for (const item of items) {
        // Orders created before variantIndex was added are resolved against the
        // published component id, then mapped by position to the draft component.
        let publishedIndex = Number.isInteger(item.variantIndex)
          ? item.variantIndex
          : publishedVariants.findIndex((entry) => Number(entry.id) === Number(item.variantId));
        if (publishedIndex < 0) {
          publishedIndex = publishedVariants.findIndex((entry) => String(entry.name ?? "Unidad") === item.variantName);
        }
        const publishedVariant = publishedVariants[publishedIndex];
        const draftVariant = (item.variantSku
          ? variants.find((entry) => String(entry.sku ?? "") === item.variantSku)
          : null) ?? variants[publishedIndex];
        const variant = draftVariant;
        if (!publishedVariant || !variant) throw new Error(`La presentación ${item.variantName} ya no existe`);
        const nextStock = Number(publishedVariant.stock ?? 0) + direction * Number(item.quantity);
        if (nextStock < 0) throw new Error(`No hay stock suficiente para ${item.title} · ${item.variantName}`);
        variant.stock = nextStock;
      }
      snapshots.push({ documentId, variants: draftProduct.variants ?? [] });
      await strapi.documents(PRODUCT_UID).update({
        documentId,
        status: "published",
        data: { variants },
      });
    }
  } catch (error) {
    for (const snapshot of snapshots.reverse()) {
      await strapi.documents(PRODUCT_UID).update({
        documentId: snapshot.documentId,
        status: "published",
        data: { variants: snapshot.variants },
      }).catch(() => {});
    }
    throw error;
  }
}

function historyEntry(status, note) {
  return { status, at: new Date().toISOString(), note: note || "", actor: "dashboard-owner" };
}

function sendConfirmation(strapi, documentId) {
  void notifyConfirmation(strapi, documentId).catch(() => strapi.log.warn("Confirmación por correo pendiente de procesar"));
}

function sendReceipt(strapi, documentId) {
  void notifyReceipt(strapi, documentId).catch(() => strapi.log.warn("Recibo por correo pendiente de procesar"));
}

async function retryCustomerEmail(strapi, ctx, kind) {
  if (!requireInternal(ctx)) return;
  const order = await strapi.documents(ORDER_UID).findOne({ documentId: ctx.params.documentId });
  if (!order) return ctx.notFound("No encontramos el pedido");
  if (!order.customerEmail) return ctx.badRequest("Este pedido no tiene correo del cliente");
  const { prefix, token, states } = CUSTOMER_MAIL[kind];
  if (!states.includes(order.status) || (token && !order[token])) return ctx.badRequest("El pedido todavía no tiene el documento o estado necesario para este envío");
  const settings = await strapi.documents("api::email-setting.email-setting").findFirst({});
  if (!settings?.enabled) return ctx.badRequest("Activá y configurá el correo en Strapi");
  if (order[`${prefix}Status`] !== "sent") {
    await strapi.db.query(ORDER_UID).update({
      where: { documentId: order.documentId, status: { $in: states }, ...(token ? { [token]: order[token] } : {}) },
      data: customerEmailQueue(kind, order.customerEmail),
    });
    await notifyCustomer(strapi, order.documentId, kind);
  }
  ctx.body = { data: await strapi.documents(ORDER_UID).findOne({ documentId: order.documentId }) };
}

module.exports = factories.createCoreController(ORDER_UID, ({ strapi }) => ({
  async internalSettings(ctx) {
    if (!requireInternal(ctx)) return;
    const raw = await getSettings(strapi);
    ctx.body = {
      ...publicSettings(raw),
      whatsappNumber: String(raw?.whatsappNumber ?? ""),
      bankTransferInstructions: String(raw?.bankTransferInstructions ?? ""),
    };
  },

  async internalCreate(ctx) {
    if (!requireInternal(ctx)) return;
    try {
      const body = ctx.request.body ?? {};
      const customer = assertCustomer(body);
      const key = String(body.idempotencyKey ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(key)) throw new Error("No pudimos validar este envío. Volvé a intentarlo");
      const existing = await strapi.documents(ORDER_UID).findMany({ filters: { idempotencyKey: { $eq: key } }, limit: 1 });
      if (existing.length) {
        const duplicate = existing[0];
        ctx.body = { data: { orderCode: duplicate.orderCode, status: duplicate.status, subtotal: duplicate.subtotal, deliveryFee: duplicate.deliveryFee, total: duplicate.total, items: duplicate.items }, duplicate: true };
        return;
      }
      const settings = await getSettings(strapi);
      const config = publicSettings(settings);
      if (customer.fulfillment === "delivery" && !config.deliveryEnabled) throw new Error("La entrega no está disponible por el momento");
      const items = await currentItems(strapi, body.items);
      const subtotal = items.reduce((sum, item) => sum + cents(item.lineTotal), 0) / 100;
      const deliveryFee = customer.fulfillment === "delivery" ? config.deliveryFee : 0;
      const emailSettings = await strapi.documents("api::email-setting.email-setting").findFirst({});
      const orderCode = `NQN-${Date.now().toString(36).toUpperCase()}-${require("node:crypto").randomBytes(4).toString("hex").toUpperCase()}`;
      const order = await strapi.documents(ORDER_UID).create({
        data: {
          orderCode,
          idempotencyKey: key,
          status: "pending",
          customerName: customer.name,
          customerPhone: customer.phone,
          customerEmail: customer.email,
          fulfillment: customer.fulfillment,
          deliveryAddress: customer.fulfillment === "delivery" ? customer.address : null,
          items,
          subtotal,
          deliveryFee,
          total: (cents(subtotal) + cents(deliveryFee)) / 100,
          orderSummarySnapshot: { items: structuredClone(items), subtotal, deliveryFee, total: (cents(subtotal) + cents(deliveryFee)) / 100, fulfillment: customer.fulfillment },
          ...customerEmailQueue("summary", customer.email),
          notificationStatus: emailSettings?.enabled ? "pending" : "disabled",
          notificationAttempts: 0,
          pricingRevision: 0,
          inventoryAdjusted: false,
          refundStatus: "none",
          statusHistory: [{ ...historyEntry("pending", "Pedido recibido desde la tienda"), actor: "storefront" }],
        },
      });
      if (emailSettings?.enabled) void notifyOrder(strapi, order.documentId).catch(() => strapi.log.warn(`Aviso pendiente del pedido ${order.orderCode}`));
      void notifyCustomerSummary(strapi, order.documentId).catch(() => strapi.log.warn("Resumen por correo pendiente de procesar"));
      ctx.status = 201;
      ctx.body = {
        data: {
          documentId: order.documentId,
          orderCode: order.orderCode,
          status: order.status,
          subtotal: order.subtotal,
          deliveryFee: order.deliveryFee,
          total: order.total,
          items: order.items,
        },
      };
    } catch (error) {
      ctx.badRequest(error.message || "No pudimos crear el pedido");
    }
  },

  async internalGetWhatsApp(ctx) {
    if (!requireInternal(ctx)) return;
    const orderCode = String(ctx.params.orderCode ?? "");
    const [order] = await strapi.documents(ORDER_UID).findMany({ filters: { orderCode: { $eq: orderCode } }, limit: 1 });
    const settings = await getSettings(strapi);
    if (!order || !settings?.whatsappNumber) return ctx.notFound("No encontramos el destino de WhatsApp para este pedido");
    ctx.body = { whatsappNumber: String(settings.whatsappNumber), order };
  },

  async internalList(ctx) {
    if (!requireInternal(ctx)) return;
    const page = Math.max(1, Number(ctx.query.page ?? 1));
    const pageSize = Math.min(50, Math.max(10, Number(ctx.query.pageSize ?? 25)));
    const status = String(ctx.query.status ?? "");
    let filters = status === "active"
      ? { status: { $in: ["pending", "confirmed", "paid"] } }
      : status && ["pending", "confirmed", "paid", "delivered", "cancelled"].includes(status)
        ? { status: { $eq: status } }
        : undefined;
    if (ctx.query.orderCode) filters = { orderCode: { $eq: String(ctx.query.orderCode) } };
    const result = await strapi.documents(ORDER_UID).findMany({
      filters,
      sort: [status === "delivered" || status === "cancelled" ? "createdAt:desc" : "createdAt:asc"],
      start: (page - 1) * pageSize,
      limit: pageSize,
    });
    const count = await strapi.documents(ORDER_UID).count({ filters });
    ctx.body = { data: result, meta: { page, pageSize, total: count } };
  },

  async internalIssueConfirmation(ctx) {
    if (!requireInternal(ctx)) return;
    const { documentId } = ctx.params;
    if (activeTransitions.has(documentId)) return ctx.conflict("El pedido ya se está actualizando");
    activeTransitions.add(documentId);
    let generatedPath;
    try {
      const order = await strapi.documents(ORDER_UID).findOne({ documentId });
      if (!order) return ctx.notFound("No encontramos el pedido");
      if (order.status !== "confirmed") throw new Error("Solo podés emitir una confirmación antes del pago y con el pedido confirmado");
      const confirmation = await prepareConfirmation(strapi, order);
      generatedPath = path.join(process.cwd(), "public", "uploads", "confirmations", confirmation.filename);
      const updated = await strapi.documents(ORDER_UID).update({ documentId, data: {
        ...confirmation.data,
        statusHistory: [...(order.statusHistory ?? []), historyEntry(order.status, `Confirmación ${confirmation.data.confirmationNumber} emitida con los datos bancarios actuales`)],
      } });
      ctx.body = { data: updated };
      sendConfirmation(strapi, documentId);
    } catch (error) {
      if (generatedPath) await fs.rm(generatedPath, { force: true }).catch(() => {});
      ctx.badRequest(error.message || "No pudimos emitir la confirmación");
    } finally { activeTransitions.delete(documentId); }
  },

  async internalRetryNotification(ctx) {
    if (!requireInternal(ctx)) return;
    const order = await strapi.documents(ORDER_UID).findOne({ documentId: ctx.params.documentId });
    if (!order) return ctx.notFound("No encontramos el pedido");
    const settings = await strapi.documents("api::email-setting.email-setting").findFirst({});
    if (!settings?.enabled) return ctx.badRequest("Activá y configurá el correo en Strapi");
    if (order.notificationStatus !== "sent") {
      await strapi.documents(ORDER_UID).update({ documentId: order.documentId, data: { notificationAttempts: 0, notificationStatus: "pending", notificationNextAttemptAt: null } });
      await notifyOrder(strapi, order.documentId);
    }
    ctx.body = { data: await strapi.documents(ORDER_UID).findOne({ documentId: order.documentId }) };
  },

  async internalRetryConfirmationEmail(ctx) { return retryCustomerEmail(strapi, ctx, "confirmation"); },
  async internalRetrySummaryEmail(ctx) { return retryCustomerEmail(strapi, ctx, "summary"); },
  async internalRetryReceiptEmail(ctx) { return retryCustomerEmail(strapi, ctx, "receipt"); },

  async internalUploadPaymentProof(ctx) {
    if (!requireInternal(ctx)) return;
    const { documentId } = ctx.params;
    if (activeTransitions.has(documentId)) return ctx.conflict("El pedido ya se está actualizando");
    activeTransitions.add(documentId);
    let prepared;
    try {
      const order = await strapi.documents(ORDER_UID).findOne({ documentId });
      if (!order) return ctx.notFound("No encontramos el pedido");
      const actor = ctx.get("x-store-actor") || "dashboard-owner";
      ctx.state.businessActor = actor;
      const files = ctx.request.files?.files;
      prepared = await preparePaymentProof(order, Array.isArray(files) && files.length === 1 ? files[0] : files, actor);
      ctx.state.paymentProofId = prepared.proof.id;
      ctx.state.duplicateProof = prepared.duplicate;
      if (prepared.duplicate) { ctx.body = { data: order, duplicate: true }; return; }
      const entry = historyEntry(order.status, "Comprobante bancario recibido por WhatsApp y archivado");
      entry.actor = actor;
      entry.paymentProof = { id: prepared.proof.id, sha256: prepared.proof.sha256 };
      const updated = await strapi.documents(ORDER_UID).update({ documentId, data: {
        paymentProofs: [...(order.paymentProofs || []), prepared.proof], statusHistory: [...(order.statusHistory || []), entry],
      } });
      ctx.status = 201; ctx.body = { data: updated };
    } catch (error) {
      if (prepared?.filepath) await fs.rm(prepared.filepath, { force: true }).catch(() => {});
      ctx.badRequest(error.message || "No pudimos guardar el comprobante");
    } finally { activeTransitions.delete(documentId); }
  },

  async internalDownloadPaymentProof(ctx) {
    if (!requireInternal(ctx)) return;
    ctx.state.businessActor = ctx.get("x-store-actor") || "dashboard-owner";
    const order = await strapi.documents(ORDER_UID).findOne({ documentId: ctx.params.documentId });
    if (!order) return ctx.notFound("No encontramos el pedido");
    try {
      const result = await readPaymentProof(order, String(ctx.params.proofId));
      if (!result) return ctx.notFound("No encontramos el comprobante");
      ctx.set("Content-Type", "application/pdf");
      ctx.set("Content-Disposition", `attachment; filename="comprobante-bancario-${result.proof.id}.pdf"`);
      ctx.set("Cache-Control", "private, no-store");
      ctx.set("X-Content-Type-Options", "nosniff");
      ctx.body = result.buffer;
    } catch { ctx.badRequest("No pudimos leer o verificar la integridad del comprobante"); }
  },

  async internalIssueReceipt(ctx) {
    if (!requireInternal(ctx)) return;
    const { documentId } = ctx.params;
    if (activeTransitions.has(documentId)) {
      ctx.status = 409;
      ctx.body = { error: { message: "El pedido ya se está actualizando. Esperá un momento." } };
      return;
    }
    activeTransitions.add(documentId);
    let generatedPath = "";
    try {
      const order = await strapi.documents(ORDER_UID).findOne({ documentId });
      if (!order) return ctx.notFound("No encontramos el pedido");
      if (!["paid", "delivered"].includes(order.status) || !order.paidAt) {
        throw new Error("Primero marcá la transferencia como recibida para emitir el comprobante");
      }
      if (order.receiptToken) {
        await generateTransferReceipt(order, order, { replace: true });
        ctx.body = { data: order };
        sendReceipt(strapi, documentId);
        return;
      }
      const receipt = {
        receiptNumber: `REC-${order.orderCode}`,
        receiptToken: randomBytes(32).toString("hex"),
        receiptIssuedAt: new Date().toISOString(),
      };
      const filename = await generateTransferReceipt(order, receipt);
      generatedPath = path.join(process.cwd(), "public", "uploads", "receipts", filename);
      const updated = await strapi.documents(ORDER_UID).update({
        documentId,
        data: {
          ...receipt,
          ...customerEmailQueue("receipt", order.customerEmail),
          statusHistory: [...(order.statusHistory ?? []), historyEntry(order.status, `Comprobante ${receipt.receiptNumber} emitido`)],
        },
      });
      ctx.body = { data: updated };
      sendReceipt(strapi, documentId);
    } catch (error) {
      if (generatedPath) await fs.rm(generatedPath, { force: true }).catch(() => {});
      ctx.badRequest(error.message || "No pudimos emitir el comprobante");
    } finally {
      activeTransitions.delete(documentId);
    }
  },

  async internalTransition(ctx) {
    if (!requireInternal(ctx)) return;
    const { documentId } = ctx.params;
    const { nextStatus, reason, refundCompleted, internalNotes, agreedDate, pricing, expectedPricingRevision } = ctx.request.body ?? {};
    const inventoryLock = nextStatus === "confirmed" || nextStatus === "cancelled";
    if (activeTransitions.has(documentId) || (inventoryLock && activeTransitions.has("__inventory__"))) {
      ctx.status = 409;
      ctx.body = { error: { message: "Este pedido ya se está actualizando. Esperá un momento y recargá." } };
      return;
    }
    activeTransitions.add(documentId);
    if (inventoryLock) activeTransitions.add("__inventory__");
    let generatedReceiptPath = "";
    let generatedConfirmationPath = "";
    try {
      const order = await strapi.documents(ORDER_UID).findOne({ documentId });
      if (!order) return ctx.notFound("No encontramos el pedido");
      const current = order.status;
      if (pricing !== undefined) {
        if (nextStatus) throw new Error("Guardá los precios antes de cambiar el estado");
        const adjusted = applyPricing(order, pricing, expectedPricingRevision);
        let confirmation = null;
        if (current === "confirmed") {
          confirmation = await prepareConfirmation(strapi, { ...order, ...adjusted }, { reuseBank: true });
          generatedConfirmationPath = path.join(process.cwd(), "public", "uploads", "confirmations", confirmation.filename);
        }
        const entry = historyEntry(current, confirmation ? `Precios actualizados · confirmación ${confirmation.data.confirmationNumber} emitida` : "Precios actualizados");
        entry.changes = { before: { items: order.items, subtotal: order.subtotal, total: order.total }, after: adjusted };
        const updated = await strapi.documents(ORDER_UID).update({ documentId, data: {
          ...adjusted, ...(confirmation?.data ?? {}), statusHistory: [...(order.statusHistory ?? []), entry],
        } });
        ctx.body = { data: updated };
        if (confirmation) sendConfirmation(strapi, documentId);
        return;
      }
      if (!nextStatus && (typeof internalNotes === "string" || agreedDate !== undefined)) {
        const parsedDate = agreedDate === "" || agreedDate === null ? null : String(agreedDate);
        if (parsedDate && !/^\d{4}-\d{2}-\d{2}$/.test(parsedDate)) throw new Error("La fecha acordada no es válida");
        const noteParts = [];
        if (typeof internalNotes === "string" && internalNotes.slice(0, 2000) !== (order.internalNotes ?? "")) noteParts.push("Se actualizaron las notas internas");
        if (agreedDate !== undefined && parsedDate !== (order.agreedDate ?? null)) noteParts.push(`Fecha acordada: ${parsedDate || "sin fecha"}`);
        const updatedNotes = await strapi.documents(ORDER_UID).update({
          documentId,
          data: {
            ...(typeof internalNotes === "string" ? { internalNotes: internalNotes.slice(0, 2000) } : {}),
            ...(agreedDate !== undefined ? { agreedDate: parsedDate } : {}),
            statusHistory: noteParts.length ? [...(order.statusHistory ?? []), historyEntry(current, noteParts.join(" · "))] : order.statusHistory,
          },
        });
        ctx.body = { data: updatedNotes };
        return;
      }
      const allowed = {
        pending: ["confirmed", "cancelled"],
        confirmed: ["paid", "cancelled"],
        paid: ["delivered", "cancelled"],
        delivered: [],
        cancelled: [],
      };
      if (!allowed[current]?.includes(nextStatus)) throw new Error("Ese cambio de estado no está permitido");
      if (nextStatus === "cancelled" && String(reason ?? "").trim().length < 3) throw new Error("Indicá el motivo de cancelación");
      if (current === "paid" && nextStatus === "cancelled" && refundCompleted !== true) {
        throw new Error("Confirmá que ya resolviste manualmente la devolución del dinero");
      }
      const note = nextStatus === "cancelled" ? String(reason).trim() : String(internalNotes ?? "").trim();
      const paidAt = nextStatus === "paid" ? new Date().toISOString() : order.paidAt;
      let receipt = null;
      let confirmation = null;
      if (nextStatus === "confirmed") {
        confirmation = await prepareConfirmation(strapi, order);
        generatedConfirmationPath = path.join(process.cwd(), "public", "uploads", "confirmations", confirmation.filename);
      }
      if (nextStatus === "paid") {
        receipt = {
          receiptNumber: `REC-${order.orderCode}`,
          receiptToken: randomBytes(32).toString("hex"),
          receiptIssuedAt: paidAt,
        };
        const filename = await generateTransferReceipt(order, receipt);
        generatedReceiptPath = path.join(process.cwd(), "public", "uploads", "receipts", filename);
      }
      const historyNote = receipt ? `Transferencia recibida · comprobante ${receipt.receiptNumber} emitido`
        : confirmation ? `Pedido confirmado · ${confirmation.data.confirmationNumber} emitida` : note;
      const transitionEntry = historyEntry(nextStatus, historyNote);
      if (receipt) transitionEntry.paymentProofIds = (order.paymentProofs || []).map((proof) => proof.id);
      const updated = await strapi.db.transaction(async () => {
        if (nextStatus === "confirmed") await setInventory(strapi, order, -1);
        if (nextStatus === "cancelled" && order.inventoryAdjusted) await setInventory(strapi, order, 1);
        return strapi.documents(ORDER_UID).update({
          documentId,
          data: {
            status: nextStatus,
            inventoryAdjusted: nextStatus === "confirmed" ? true : nextStatus === "cancelled" ? false : order.inventoryAdjusted,
            cancelReason: nextStatus === "cancelled" ? note : order.cancelReason,
            refundStatus: current === "paid" && nextStatus === "cancelled" ? "completed" : order.refundStatus,
            paidAt,
            ...(receipt ?? {}),
            ...(receipt ? customerEmailQueue("receipt", order.customerEmail) : {}),
            ...(confirmation?.data ?? {}),
            deliveredAt: nextStatus === "delivered" ? new Date().toISOString() : order.deliveredAt,
            refundAt: current === "paid" && nextStatus === "cancelled" ? new Date().toISOString() : order.refundAt,
            internalNotes: nextStatus === "cancelled" ? order.internalNotes : note || order.internalNotes,
            statusHistory: [...(order.statusHistory ?? []), transitionEntry],
          },
        });
      });
      ctx.body = { data: updated };
      if (confirmation) sendConfirmation(strapi, documentId);
      if (receipt) sendReceipt(strapi, documentId);
    } catch (error) {
      if (generatedReceiptPath) await fs.rm(generatedReceiptPath, { force: true }).catch(() => {});
      if (generatedConfirmationPath) await fs.rm(generatedConfirmationPath, { force: true }).catch(() => {});
      ctx.badRequest(error.message || "No pudimos actualizar el pedido");
    } finally {
      activeTransitions.delete(documentId);
      if (inventoryLock) activeTransitions.delete("__inventory__");
    }
  },
}));
