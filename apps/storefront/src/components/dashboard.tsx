"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import OrderPricing, { type PricedItem } from "./order-pricing";
type Item = PricedItem;
type CustomerEmailKind = "summary" | "confirmation" | "receipt";
type EmailAction = "confirmation" | "notification" | "confirmation-email" | "summary-email" | "receipt-email";
type PaymentProof = { id: string; filename: string; size: number; sha256: string; uploadedAt: string; uploadedBy: string; confirmationNumber?: string; totalAtUpload: number };
type Order = {
  documentId: string; orderCode: string; status: string; customerName: string; customerPhone: string; customerEmail?: string;
  fulfillment: string; deliveryAddress?: string; items: Item[]; subtotal: number; deliveryFee: number;
  pricingRevision?: number; confirmationToken?: string; confirmationNumber?: string; confirmationIssuedAt?: string;
  confirmationVersions?: { confirmationNumber: string; confirmationToken: string; confirmationIssuedAt: string; total: number }[];
  notificationStatus?: string; notificationSentAt?: string; notificationAttempts?: number;
  confirmationEmailStatus?: string; confirmationEmailSentAt?: string; confirmationEmailAttempts?: number;
  summaryEmailStatus?: string; summaryEmailSentAt?: string; summaryEmailAttempts?: number;
  receiptEmailStatus?: string; receiptEmailSentAt?: string; receiptEmailAttempts?: number;
  paymentProofs?: PaymentProof[];
  total: number; createdAt: string; internalNotes?: string; cancelReason?: string; agreedDate?: string;
  paidAt?: string; deliveredAt?: string; receiptNumber?: string; receiptToken?: string; receiptIssuedAt?: string;
  statusHistory?: { status: string; at: string; note?: string; actor?: string; paymentProofIds?: string[]; paymentProof?: { id: string; sha256: string }; changes?: { before: { total: number }; after: { total: number } } }[]; refundStatus?: string;
};
type PageData = { data: Order[]; meta: { page: number; pageSize: number; total: number } };

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2 });
const labels: Record<string, string> = { pending: "Pendiente", confirmed: "Confirmado", paid: "Pagado", delivered: "Entregado", cancelled: "Cancelado" };
const date = (value?: string) => value ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";

export default function Dashboard({ initialOrderCode = "" }: { initialOrderCode?: string }) {
  const [section, setSection] = useState("active");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState<PageData>({ data: [], meta: { page: 1, pageSize: 25, total: 0 } });
  const [selected, setSelected] = useState<Order | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reason, setReason] = useState("");
  const [refundDone, setRefundDone] = useState(false);
  const [pricingDirty, setPricingDirty] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch(`/api/admin/orders?status=${section}&page=${page}&pageSize=${pageSize}`, { cache: "no-store" });
      if (response.status === 401) { window.location.assign("/dashboard/login"); return; }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No pudimos cargar los pedidos");
      setData(result);
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos cargar los pedidos"); }
  }, [section, page, pageSize]);

  useEffect(() => { void load(); }, [load]);

  const mailPending = selected && selected.status !== "cancelled" && (["summary", "confirmation", "receipt"] as const).some((kind) => {
    const status = selected[`${kind}EmailStatus`];
    return status === "pending" || (status === "failed" && Number(selected[`${kind}EmailAttempts`] ?? 0) < 5);
  });
  const mailOrderCode = mailPending ? selected.orderCode : "";
  useEffect(() => {
    if (!mailOrderCode) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const response = await fetch(`/api/admin/orders?orderCode=${encodeURIComponent(mailOrderCode)}`, { cache: "no-store" });
        if (!response.ok) return;
        const result = await response.json();
        const order = result.data?.[0] as Order | undefined;
        if (!cancelled && order) setSelected((current) => current?.documentId === order.documentId && current.confirmationToken === order.confirmationToken ? {
          ...current, summaryEmailStatus: order.summaryEmailStatus, summaryEmailSentAt: order.summaryEmailSentAt, summaryEmailAttempts: order.summaryEmailAttempts,
          receiptEmailStatus: order.receiptEmailStatus, receiptEmailSentAt: order.receiptEmailSentAt, receiptEmailAttempts: order.receiptEmailAttempts,
          confirmationEmailStatus: order.confirmationEmailStatus,
          confirmationEmailSentAt: order.confirmationEmailSentAt, confirmationEmailAttempts: order.confirmationEmailAttempts,
        } : current);
      } catch { /* The normal refresh remains available after a connection failure. */ }
    }, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [mailOrderCode]);

  useEffect(() => {
    if (!initialOrderCode) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/admin/orders?orderCode=${encodeURIComponent(initialOrderCode)}`, { cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error("No pudimos abrir el pedido del correo");
        if (!cancelled && result.data?.[0]) setSelected(result.data[0]);
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : "No pudimos abrir el pedido"); }
    })();
    return () => { cancelled = true; };
  }, [initialOrderCode]);

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es-AR");
    if (!term) return data.data;
    return data.data.filter((order) => [order.orderCode, order.customerName, order.customerPhone, order.customerEmail, labels[order.status], ...order.items.map((item) => item.title)].join(" ").toLocaleLowerCase("es-AR").includes(term));
  }, [data.data, search]);

  const totalRevenue = data.data.filter((order) => order.status === "delivered").reduce((sum, order) => sum + Number(order.total), 0);
  const averageTicket = data.data.filter((order) => order.status === "delivered").length ? totalRevenue / data.data.filter((order) => order.status === "delivered").length : 0;

  async function transition(nextStatus: string) {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/orders/${selected.documentId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nextStatus, reason, refundCompleted: refundDone }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.error || "No pudimos actualizar el pedido");
      if (nextStatus === "paid") {
        setNotice(result.data?.receiptToken ? `Transferencia confirmada. El recibo ${result.data.receiptNumber} está listo${result.data.customerEmail ? " y quedó en cola para enviar por correo al cliente" : " para descargar"}.` : "Transferencia confirmada. Ya podés generar el comprobante PDF.");
        setSelected(result.data);
      } else if (nextStatus === "confirmed") {
        setSelected(result.data); setNotice(result.data.customerEmail ? "Pedido confirmado. El PDF con tus datos para transferir quedó en cola para enviarse al cliente por correo." : "Pedido confirmado. Compartí el PDF por WhatsApp; este pedido no tiene correo del cliente.");
      } else {
        setNotice(`Pedido actualizado: ${labels[nextStatus]}`); setSelected(null);
      }
      setPricingDirty(false);
      setReason(""); setRefundDone(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos actualizar el pedido"); }
    finally { setBusy(false); }
  }

  async function savePricing(pricing: { index: number; mode: "discount" | "final"; value: string }[]) {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/orders/${selected.documentId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pricing, expectedPricingRevision: selected.pricingRevision ?? 0 }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.error || "No pudimos guardar los precios");
      setSelected(result.data); setPricingDirty(false);
      setNotice(selected.status === "confirmed" ? (selected.customerEmail ? "Precios guardados. La nueva confirmación quedó en cola para enviarse al cliente por correo." : "Precios guardados. Compartí la nueva versión de la confirmación con el cliente.") : "Precios guardados.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos guardar los precios"); }
    finally { setBusy(false); }
  }

  async function orderAction(action: EmailAction) {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/orders/${selected.documentId}/${action}`, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.error || "No pudimos completar la acción");
      setSelected(result.data);
      if (action === "confirmation") {
        setNotice(result.data.customerEmail ? "Nueva confirmación emitida y en cola para enviar al cliente por correo." : "Nueva confirmación emitida con tus datos bancarios actuales.");
      } else {
        const prefix = action === "notification" ? "notification" : `${action.replace("-email", "")}Email`;
        setNotice(result.data[`${prefix}Status`] === "sent" ? "Correo enviado correctamente." : "El correo sigue pendiente o falló. Revisá el estado y la configuración SMTP en Strapi.");
      }
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos completar la acción"); }
    finally { setBusy(false); }
  }

  async function uploadPaymentProof(file: File) {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const body = new FormData(); body.append("file", file);
      const response = await fetch(`/api/admin/orders/${selected.documentId}/payment-proofs`, { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.error || "No pudimos guardar el comprobante");
      setSelected((current) => current && current.documentId === result.data.documentId ? { ...current, paymentProofs: result.data.paymentProofs, statusHistory: result.data.statusHistory } : current);
      setNotice(result.duplicate ? "Este comprobante ya estaba archivado; no se duplicó." : "Comprobante bancario archivado. La acreditación se verifica por separado.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos guardar el comprobante"); }
    finally { setBusy(false); }
  }

  function shareConfirmation(order: Order) {
    if (!order.confirmationToken) return;
    const url = new URL(`/api/confirmations/${order.confirmationToken}`, window.location.origin).toString();
    const message = `Hola ${order.customerName}, confirmamos tu pedido ${order.orderCode}. Total a transferir: ${money.format(Number(order.total))}. En este PDF están el resumen y mis datos bancarios: ${url}`;
    window.open(`https://wa.me/${order.customerPhone.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  }

  async function generateReceipt() {
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/orders/${selected.documentId}/receipt`, { method: "POST" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.error || "No pudimos emitir el comprobante");
      setSelected(result.data);
      setNotice("El comprobante está listo para descargar o compartir.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos emitir el comprobante"); }
    finally { setBusy(false); }
  }

  function shareReceipt(order: Order) {
    if (!order.receiptToken) return;
    const receiptUrl = new URL(`/api/receipts/${order.receiptToken}`, window.location.origin).toString();
    const phone = order.customerPhone.replace(/\D/g, "");
    const message = `Hola ${order.customerName}, te comparto el comprobante de pago de tu pedido ${order.orderCode}: ${receiptUrl}`;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  }

  async function saveNotes() {
    if (!selected) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/admin/orders/${selected.documentId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ internalNotes: selected.internalNotes ?? "", agreedDate: selected.agreedDate ?? "" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.error || "No pudimos guardar las notas");
      setSelected(result.data); setNotice("Nota interna guardada"); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos guardar las notas"); }
    finally { setBusy(false); }
  }

  async function logout() {
    await fetch("/api/admin/session", { method: "DELETE" });
    window.location.assign("/dashboard/login");
  }

  function exportCsv() {
    const values = filtered.map((order) => [order.orderCode, labels[order.status], order.customerName, order.items.map((item) => `${item.title} ${item.variantName} x${item.quantity}`).join("; "), order.fulfillment === "delivery" ? "Entrega" : "Retiro", order.total, new Date(order.createdAt).toLocaleDateString("es-AR")]);
    const quote = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [ ["Pedido", "Estado", "Cliente", "Productos", "Modalidad", "Total", "Fecha"], ...values ].map((row) => row.map(quote).join(",")).join("\r\n");
    const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" })); link.download = `pedidos-${section}-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(link.href);
  }

  return <main className="admin-page"><header className="admin-topbar"><a className="brand" href="/"><span className="brand-mark">N</span><span><strong>Nutre Store</strong><small>Gestión de pedidos</small></span></a><div className="admin-head-actions"><span className="admin-user">Panel privado</span><button className="secondary-button" onClick={logout}>Cerrar sesión</button></div></header>
    <section className="admin-content"><div className="admin-title-row"><div><span className="eyebrow">Nutre Store NQN</span><h1>Pedidos y ventas</h1><p>Revisá cada pedido y actualizá su estado desde el detalle.</p></div><button className="secondary-button" onClick={() => void load()}>Actualizar</button></div>
      <div className="metric-grid"><article><span>Pedidos en esta vista</span><strong>{data.meta.total}</strong></article><article><span>Ingresos entregados · página actual</span><strong>{money.format(totalRevenue)}</strong></article><article><span>Ticket promedio · página actual</span><strong>{money.format(averageTicket)}</strong></article></div>
      <div className="admin-tabs">{[["active", "En proceso"], ["delivered", "Entregados"], ["cancelled", "Cancelados"]].map(([id, label]) => <button key={id} className={section === id ? "active" : ""} onClick={() => { setSection(id); setPage(1); setSearch(""); }}>{label}</button>)}</div>
      <div className="table-toolbar"><input aria-label="Buscar pedidos" placeholder="Buscar pedido, cliente o producto…" value={search} onChange={(e) => setSearch(e.target.value)} /><select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} aria-label="Filas por página"><option value={10}>10 por página</option><option value={25}>25 por página</option><option value={50}>50 por página</option></select><button className="secondary-button" onClick={exportCsv}>Exportar vista CSV</button></div>
      {error && <p className="admin-alert" role="alert">{error}</p>}{notice && <p className="admin-notice" role="status">{notice}</p>}
      <div className="orders-table-wrap"><table className="orders-table"><thead><tr><th>Pedido</th><th>Fecha</th><th>Fecha acordada</th><th>Cliente</th><th>Productos</th><th>Modalidad</th><th>Total</th><th>Estado</th><th></th></tr></thead><tbody>{filtered.map((order) => <tr key={order.documentId}><td><strong>{order.orderCode}</strong></td><td>{date(order.createdAt)}</td><td>{order.agreedDate ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(`${order.agreedDate}T12:00:00`)) : "—"}</td><td>{order.customerName}<small>{order.customerPhone}</small></td><td>{order.items.map((item) => `${item.title} ×${item.quantity}`).join(", ")}</td><td>{order.fulfillment === "delivery" ? "Entrega" : "Retiro"}</td><td>{money.format(Number(order.total))}</td><td><span className={`status-pill ${order.status}`}>{labels[order.status]}</span></td><td><button className="detail-button" onClick={() => { setSelected(order); setReason(""); setRefundDone(false); setPricingDirty(false); setNotice(""); }}>Ver detalle</button>{order.confirmationToken && <a className="table-receipt-link" href={`/api/confirmations/${order.confirmationToken}?download=1`} download>Confirmación PDF ↓</a>}{order.receiptToken && <a className="table-receipt-link" href={`/api/receipts/${order.receiptToken}?download=1`} download>Descargar PDF ↓</a>}</td></tr>)}{!filtered.length && <tr><td colSpan={9} className="no-orders">{error ? "" : "No hay pedidos para mostrar."}</td></tr>}</tbody></table></div>
      <div className="table-pagination"><span>Mostrando {filtered.length} de {data.meta.total}</span><div><button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</button><span>Página {page} de {Math.max(1, Math.ceil(data.meta.total / pageSize))}</span><button disabled={page >= Math.ceil(data.meta.total / pageSize)} onClick={() => setPage((p) => p + 1)}>Siguiente</button></div></div>
    </section>
    {selected && <div className="admin-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) { setSelected(null); setPricingDirty(false); } }}><section className="order-modal" role="dialog" aria-modal="true" aria-labelledby="order-heading"><header className="order-modal-head"><div><span className="eyebrow">Detalle del pedido</span><h2 id="order-heading">{selected.orderCode}</h2></div><button className="icon-button" disabled={busy} onClick={() => { setSelected(null); setPricingDirty(false); }} aria-label="Cerrar detalle">×</button></header><div className="order-modal-body">{error && <p className="admin-alert" role="alert">{error}</p>}{notice && <p className="admin-notice" role="status">{notice}</p>}<ConfirmationActions order={selected} busy={busy || pricingDirty} onGenerate={() => void orderAction("confirmation")} onShare={() => shareConfirmation(selected)} onRetryEmail={() => void orderAction("confirmation-email")} /><section className="notification-status"><span>Aviso al titular por correo: {({ sent: "Enviado", failed: "Falló el envío", pending: "Pendiente de envío", disabled: "Desactivado" } as Record<string, string>)[selected.notificationStatus ?? "disabled"]}{selected.notificationSentAt ? ` · ${date(selected.notificationSentAt)}` : ""}</span>{selected.notificationStatus !== "sent" && <button className="secondary-button" disabled={busy} onClick={() => void orderAction("notification")}>Reintentar aviso al titular</button>}</section><CustomerEmailStatus order={selected} kind="summary" busy={busy} onRetry={() => void orderAction("summary-email")} /><PaymentProofs order={selected} busy={busy} onUpload={uploadPaymentProof} /><ReceiptActions order={selected} busy={busy} onRetryEmail={() => void orderAction("receipt-email")} onGenerate={() => void generateReceipt()} onShare={() => shareReceipt(selected)} /><div className="detail-grid"><div><small>Cliente</small><strong>{selected.customerName}</strong><a href={`https://wa.me/${selected.customerPhone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Escribir por WhatsApp ↗</a></div><div><small>Teléfono</small><strong>{selected.customerPhone}</strong></div><div><small>Correo del cliente</small>{selected.customerEmail ? <a href={`mailto:${selected.customerEmail}`}>{selected.customerEmail}</a> : <strong>Sin correo (pedido anterior)</strong>}</div><div><small>Fecha del pedido</small><strong>{date(selected.createdAt)}</strong></div><div><small>Fecha acordada</small><strong>{selected.agreedDate ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(`${selected.agreedDate}T12:00:00`)) : "—"}</strong></div><div><small>Fecha de pago</small><strong>{date(selected.paidAt)}</strong></div><div><small>Fecha de entrega</small><strong>{date(selected.deliveredAt)}</strong></div><div><small>Entrega o retiro</small><strong>{selected.fulfillment === "delivery" ? `Entrega · ${selected.deliveryAddress ?? ""}` : "Retiro"}</strong></div></div><OrderPricing key={`${selected.documentId}:${selected.pricingRevision ?? 0}`} items={selected.items} deliveryFee={Number(selected.deliveryFee)} editable={["pending", "confirmed"].includes(selected.status)} confirmed={selected.status === "confirmed"} busy={busy} onSave={savePricing} onDirty={setPricingDirty} /><label className="notes-field">Fecha acordada<input type="date" value={selected.agreedDate ?? ""} onChange={(e) => setSelected({ ...selected, agreedDate: e.target.value })}/></label><label className="notes-field">Nota interna<textarea value={selected.internalNotes ?? ""} onChange={(e) => setSelected({ ...selected, internalNotes: e.target.value })} maxLength={2000} placeholder="Solo visible en el panel"/><button className="secondary-button" disabled={busy} onClick={() => void saveNotes()}>Guardar nota</button></label><div className="history-list"><h3>Historial</h3>{(selected.statusHistory ?? []).map((entry, i) => <div key={i}><span className={`status-pill ${entry.status}`}>{labels[entry.status] ?? entry.status}</span><time>{date(entry.at)}</time>{entry.note && <p>{entry.note}</p>}{entry.paymentProof && <p>Archivo: {entry.paymentProof.id} · SHA-256: {entry.paymentProof.sha256}</p>}{entry.paymentProofIds && <p>Comprobantes archivados al verificar el pago: {entry.paymentProofIds.length}</p>}{entry.actor && <p>Registrado por: {entry.actor}</p>}{entry.changes && <p>Total anterior: {money.format(Number(entry.changes.before.total))} → nuevo: {money.format(Number(entry.changes.after.total))}</p>}</div>)}</div>{selected.status === "cancelled" && selected.cancelReason && <p className="cancel-reason"><b>Motivo de cancelación:</b> {selected.cancelReason}</p>}
        {selected.status !== "delivered" && selected.status !== "cancelled" && <div className="order-actions"><h3>Actualizar estado</h3>{selected.status === "pending" && <button className="primary-button" disabled={busy || pricingDirty} onClick={() => void transition("confirmed")}>Confirmar pedido y generar PDF</button>}{selected.status === "confirmed" && <button className="primary-button" disabled={busy || pricingDirty} onClick={() => void transition("paid")}>Marcar transferencia recibida</button>}{selected.status === "paid" && <button className="primary-button" disabled={busy || pricingDirty} onClick={() => void transition("delivered")}>Marcar como entregado</button>}<div className="cancel-box"><label>Cancelar pedido<textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="Motivo obligatorio" /></label>{selected.status === "paid" && <label className="check-line"><input type="checkbox" checked={refundDone} onChange={(e) => setRefundDone(e.target.checked)}/> Ya realicé manualmente la devolución del dinero</label>}<button className="danger-button" disabled={busy || reason.trim().length < 3 || (selected.status === "paid" && !refundDone)} onClick={() => void transition("cancelled")}>Cancelar pedido</button></div></div>}</div></section></div>}
  </main>;
}

function ReceiptActions({ order, busy, onGenerate, onShare, onRetryEmail }: { order: Order; busy: boolean; onGenerate: () => void; onShare: () => void; onRetryEmail: () => void }) {
  if (!order.receiptToken && !["paid", "delivered"].includes(order.status)) return null;
  return <section className="receipt-actions" aria-label="Comprobante de pago">
    <h3>Comprobante de pago{order.receiptNumber ? ` · ${order.receiptNumber}` : ""}</h3>
    {order.receiptToken ? <>
      <a className="secondary-button receipt-download" href={`/api/receipts/${order.receiptToken}?download=1`} download>Descargar PDF ↓</a>
      <a className="secondary-button" href={`/api/receipts/${order.receiptToken}`} target="_blank" rel="noreferrer">Ver comprobante ↗</a>
      <button type="button" className="secondary-button" onClick={onShare}>Compartir por WhatsApp ↗</button>
      {["paid", "delivered"].includes(order.status) && <button type="button" className="secondary-button" disabled={busy} onClick={onGenerate}>{busy ? "Actualizando PDF…" : "Regenerar comprobante PDF"}</button>}
      <CustomerEmailStatus order={order} kind="receipt" busy={busy} onRetry={onRetryEmail} />
      <small>WhatsApp abrirá un mensaje con el enlace al comprobante. También podés descargar el PDF y adjuntarlo al cliente.</small>
    </> : <>
      <button type="button" className="secondary-button receipt-download" disabled={busy} onClick={onGenerate}>{busy ? "Generando comprobante…" : "Generar comprobante PDF"}</button>
      <small>La transferencia ya está registrada. Generá el PDF para descargarlo o compartirlo con el cliente.</small>
    </>}
  </section>;
}

function ConfirmationActions({ order, busy, onGenerate, onShare, onRetryEmail }: { order: Order; busy: boolean; onGenerate: () => void; onShare: () => void; onRetryEmail: () => void }) {
  if (!order.confirmationToken && order.status !== "confirmed") return null;
  return <section className="receipt-actions" aria-label="Confirmación de venta">
    <h3>Confirmación de venta{order.confirmationNumber ? ` · ${order.confirmationNumber}` : ""}</h3>
    {order.confirmationToken && <>
      <a className="secondary-button receipt-download" href={`/api/confirmations/${order.confirmationToken}?download=1`} download>Descargar confirmación PDF ↓</a>
      <a className="secondary-button" href={`/api/confirmations/${order.confirmationToken}`} target="_blank" rel="noreferrer">Ver confirmación ↗</a>
      <button type="button" className="secondary-button" disabled={busy} onClick={onShare}>Compartir por WhatsApp ↗</button>
    </>}
    {order.status === "confirmed" && <button className="secondary-button" disabled={busy} onClick={onGenerate}>{order.confirmationToken ? "Emitir versión con datos bancarios actuales" : "Generar confirmación PDF"}</button>}
    {order.confirmationToken && <CustomerEmailStatus order={order} kind="confirmation" busy={busy} onRetry={onRetryEmail} />}
    <small>Incluye tus datos para recibir la transferencia. Podés compartir el enlace o descargar el PDF y adjuntarlo al chat.</small>
    {Number(order.confirmationVersions?.length) > 1 && <details className="confirmation-versions"><summary>Versiones anteriores (reemplazadas)</summary>{order.confirmationVersions?.slice(0, -1).map((version) => <a key={version.confirmationToken} href={`/api/confirmations/${version.confirmationToken}`} target="_blank" rel="noreferrer">{version.confirmationNumber} · {date(version.confirmationIssuedAt)} · {money.format(Number(version.total))}</a>)}<small>Compartí siempre la versión actual para indicar el importe y los datos vigentes.</small></details>}
  </section>;
}

function CustomerEmailStatus({ order, kind, busy, onRetry }: { order: Order; kind: CustomerEmailKind; busy: boolean; onRetry: () => void }) {
  const status = order[`${kind}EmailStatus`] ?? "disabled";
  const sentAt = order[`${kind}EmailSentAt`];
  const title = { summary: "Resumen inicial al cliente", confirmation: "Confirmación al cliente", receipt: "Recibo al cliente" }[kind];
  const statusLabel = ({ sent: kind === "summary" ? "Enviado" : "Enviado con PDF adjunto", failed: "Falló el envío", pending: "Pendiente de envío", disabled: "Sin envío programado o correo desactivado", missing_email: "Sin correo registrado" } as Record<string, string>)[status];
  return <div className="confirmation-email-status" role="status">
    <span>{title}: {!order.customerEmail ? "Sin correo registrado" : statusLabel}{sentAt ? ` · ${date(sentAt)}` : ""}</span>
    {order.customerEmail && <small>{order.customerEmail}</small>}
    {order.customerEmail && order.status !== "cancelled" && status !== "sent" && <button type="button" className="secondary-button" disabled={busy} onClick={onRetry}>{status === "failed" ? "Reintentar" : "Enviar"} {kind === "summary" ? "resumen inicial" : kind === "receipt" ? "recibo PDF" : "confirmación PDF"} por correo</button>}
  </div>;
}

function PaymentProofs({ order, busy, onUpload }: { order: Order; busy: boolean; onUpload: (file: File) => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError("");
    if (!file || !/\.pdf$/i.test(file.name) || file.size > 5 * 1024 * 1024) { setError("Seleccioná un PDF de hasta 5 MB."); return; }
    await onUpload(file);
  }
  return <section className="payment-proofs" aria-label="Comprobantes bancarios del cliente">
    <h3>Comprobantes bancarios del cliente</h3>
    <p>Adjuntá el PDF que recibiste por WhatsApp. Cada archivo queda vinculado a este pedido; archivarlo no confirma la acreditación.</p>
    <form onSubmit={submit}>
      <label>Comprobante recibido por WhatsApp<input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] || null); setError(""); }} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="secondary-button" disabled={busy || !file}>Archivar comprobante PDF</button>
    </form>
    {(order.paymentProofs || []).map((proof) => <article key={proof.id}>
      <a href={`/api/admin/orders/${order.documentId}/payment-proofs/${proof.id}`}>{proof.filename}</a>
      <small>{date(proof.uploadedAt)} · {(proof.size / 1024).toFixed(0)} KB · {proof.uploadedBy}</small>
      <small>{proof.confirmationNumber ? `Confirmación: ${proof.confirmationNumber} · ` : ""}Total al cargar: {money.format(Number(proof.totalAtUpload))}</small>
      <details><summary>Identificación e integridad del archivo</summary><code>SHA-256: {proof.sha256}</code></details>
    </article>)}
    {!order.paymentProofs?.length && <small>Todavía no hay comprobantes bancarios archivados.</small>}
  </section>;
}
