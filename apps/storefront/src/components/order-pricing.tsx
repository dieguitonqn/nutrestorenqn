"use client";
import { useState } from "react";

export type PricedItem = {
  title: string; variantName: string; quantity: number; unitPrice: number; lineTotal: number;
  originalUnitPrice?: number; priceAdjustment?: { mode: "discount" | "final"; value: number };
};
type Adjustment = { index: number; mode: "discount" | "final"; value: string };
const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2 });

export default function OrderPricing({ items, deliveryFee, editable, busy, confirmed, onSave, onDirty }: {
  items: PricedItem[]; deliveryFee: number; editable: boolean; busy: boolean; confirmed: boolean;
  onSave: (pricing: Adjustment[]) => Promise<void>; onDirty: (dirty: boolean) => void;
}) {
  const [adjustments, setAdjustments] = useState<Adjustment[]>(() => items.map((item, index) => ({
    index, mode: item.priceAdjustment?.mode ?? "final", value: String(item.priceAdjustment?.value ?? item.unitPrice),
  })));
  const [dirty, setDirty] = useState(false);
  function update(index: number, patch: Partial<Adjustment>) {
    setAdjustments((previous) => previous.map((entry, i) => i === index ? { ...entry, ...patch } : entry));
    setDirty(true); onDirty(true);
  }
  const finalPrices = items.map((item, i) => {
    const value = Number(adjustments[i].value);
    return adjustments[i].mode === "discount" ? Math.round(Number(item.originalUnitPrice ?? item.unitPrice) * 100 * (1 - value / 100)) / 100 : Math.round(value * 100) / 100;
  });
  const valid = adjustments.every((entry, i) => entry.value !== "" && Number.isFinite(finalPrices[i]) && finalPrices[i] >= 0 && finalPrices[i] <= 100000000 && (entry.mode !== "discount" || (Number(entry.value) >= 0 && Number(entry.value) <= 100)));
  const subtotalCents = items.reduce((sum, item, i) => sum + Math.round(finalPrices[i] * 100) * item.quantity, 0);
  return <section className="order-pricing">
    <h3>Productos y precios</h3>
    {items.map((item, i) => <article className="pricing-item" key={i}>
      <div className="pricing-item-heading"><strong>{item.title} · {item.variantName} × {item.quantity}</strong><span>{valid ? money.format(finalPrices[i] * item.quantity) : "—"}</span></div>
      <small>Precio original por unidad: {money.format(Number(item.originalUnitPrice ?? item.unitPrice))}</small>
      {editable ? <div className="pricing-fields">
        <label>Ajuste<select disabled={busy} value={adjustments[i].mode} onChange={(event) => update(i, { mode: event.target.value as Adjustment["mode"], value: event.target.value === "discount" ? "0" : String(item.unitPrice) })}><option value="discount">Descuento %</option><option value="final">Precio final por unidad</option></select></label>
        <label>{adjustments[i].mode === "discount" ? "Descuento (%)" : "Precio final ($)"}<input type="number" min="0" max={adjustments[i].mode === "discount" ? 100 : 100000000} step="0.01" value={adjustments[i].value} disabled={busy} onChange={(event) => update(i, { value: event.target.value })} /></label>
        <small>Final por unidad: {valid ? money.format(finalPrices[i]) : "—"}</small>
      </div> : <small>Final por unidad: {money.format(Number(item.unitPrice))}{item.priceAdjustment?.mode === "discount" ? ` · Descuento: ${item.priceAdjustment.value}%` : ""}</small>}
    </article>)}
    <div className="pricing-totals"><span>Subtotal</span><strong>{valid ? money.format(subtotalCents / 100) : "—"}</strong><span>Entrega</span><strong>{money.format(deliveryFee)}</strong><span>Total {dirty ? "a guardar" : "del pedido"}</span><strong>{valid ? money.format((subtotalCents + Math.round(deliveryFee * 100)) / 100) : "—"}</strong></div>
    {editable && <><p>Los porcentajes se aplican al precio original. {confirmed ? "Al guardar se emite una nueva versión de la confirmación PDF." : "Guardá los ajustes antes de confirmar el pedido."}</p><button type="button" className="secondary-button" disabled={busy || !dirty || !valid} onClick={() => void onSave(adjustments)}>Guardar precios{confirmed ? " y actualizar PDF" : ""}</button></>}
  </section>;
}
