"use strict";

const MAX_PRICE = 100000000;
function cents(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > MAX_PRICE) throw new Error("El precio no es válido");
  return Math.round((number + Number.EPSILON) * 100);
}
function applyPricing(order, pricing, expectedRevision) {
  if (!["pending", "confirmed"].includes(order.status)) throw new Error("Solo podés ajustar precios antes de registrar el pago");
  if (Number(expectedRevision) !== Number(order.pricingRevision ?? 0)) throw new Error("Los precios cambiaron. Recargá el pedido antes de editarlo");
  if (!Array.isArray(pricing) || pricing.length !== order.items.length) throw new Error("Revisá los ajustes de todos los productos");
  const items = order.items.map((item, index) => {
    const adjustment = pricing[index];
    if (adjustment?.index !== index || !["discount", "final"].includes(adjustment.mode)) throw new Error("El ajuste de un producto no es válido");
    if (adjustment.value === "" || adjustment.value === null || adjustment.value === undefined || typeof adjustment.value === "boolean") throw new Error("Completá el valor de cada ajuste");
    const originalCents = cents(item.originalUnitPrice ?? item.unitPrice);
    const value = Number(adjustment.value);
    if (!Number.isFinite(value) || value < 0 || (adjustment.mode === "discount" && value > 100)) throw new Error("El descuento debe estar entre 0 y 100 %");
    const unitCents = adjustment.mode === "discount" ? Math.round(originalCents * (1 - value / 100)) : cents(value);
    return {
      ...item, originalUnitPrice: originalCents / 100,
      priceAdjustment: { mode: adjustment.mode, value },
      unitPrice: unitCents / 100, lineTotal: unitCents * item.quantity / 100,
    };
  });
  const subtotal = items.reduce((sum, item) => sum + cents(item.lineTotal), 0) / 100;
  return { items, subtotal, total: (cents(subtotal) + cents(order.deliveryFee)) / 100, pricingRevision: Number(order.pricingRevision ?? 0) + 1 };
}
module.exports = { cents, applyPricing };
