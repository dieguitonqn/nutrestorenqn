"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Item = { title: string; variantName: string; quantity: number; unitPrice: number; lineTotal: number };
type Order = {
  documentId: string; orderCode: string; status: string; customerName: string; customerPhone: string;
  fulfillment: string; deliveryAddress?: string; items: Item[]; subtotal: number; deliveryFee: number;
  total: number; createdAt: string; internalNotes?: string; cancelReason?: string; agreedDate?: string;
  paidAt?: string; deliveredAt?: string; receiptNumber?: string; receiptToken?: string; receiptIssuedAt?: string;
  statusHistory?: { status: string; at: string; note?: string }[]; refundStatus?: string;
};
type PageData = { data: Order[]; meta: { page: number; pageSize: number; total: number } };

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const labels: Record<string, string> = { pending: "Pendiente", confirmed: "Confirmado", paid: "Pagado", delivered: "Entregado", cancelled: "Cancelado" };
const date = (value?: string) => value ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";

export default function Dashboard() {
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

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("es-AR");
    if (!term) return data.data;
    return data.data.filter((order) => [order.orderCode, order.customerName, order.customerPhone, labels[order.status], ...order.items.map((item) => item.title)].join(" ").toLocaleLowerCase("es-AR").includes(term));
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
        setNotice(result.data?.receiptToken ? `Transferencia confirmada. El comprobante ${result.data.receiptNumber} está listo para descargar.` : "Transferencia confirmada. Ya podés generar el comprobante PDF.");
        setSelected(result.data);
      } else {
        setNotice(`Pedido actualizado: ${labels[nextStatus]}`); setSelected(null);
      }
      setReason(""); setRefundDone(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "No pudimos actualizar el pedido"); }
    finally { setBusy(false); }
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
      <div className="orders-table-wrap"><table className="orders-table"><thead><tr><th>Pedido</th><th>Fecha</th><th>Fecha acordada</th><th>Cliente</th><th>Productos</th><th>Modalidad</th><th>Total</th><th>Estado</th><th></th></tr></thead><tbody>{filtered.map((order) => <tr key={order.documentId}><td><strong>{order.orderCode}</strong></td><td>{date(order.createdAt)}</td><td>{order.agreedDate ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(`${order.agreedDate}T12:00:00`)) : "—"}</td><td>{order.customerName}<small>{order.customerPhone}</small></td><td>{order.items.map((item) => `${item.title} ×${item.quantity}`).join(", ")}</td><td>{order.fulfillment === "delivery" ? "Entrega" : "Retiro"}</td><td>{money.format(Number(order.total))}</td><td><span className={`status-pill ${order.status}`}>{labels[order.status]}</span></td><td><button className="detail-button" onClick={() => { setSelected(order); setReason(""); setRefundDone(false); }}>Ver detalle</button>{order.receiptToken && <a className="table-receipt-link" href={`/api/receipts/${order.receiptToken}?download=1`} download>Descargar PDF ↓</a>}</td></tr>)}{!filtered.length && <tr><td colSpan={9} className="no-orders">{error ? "" : "No hay pedidos para mostrar."}</td></tr>}</tbody></table></div>
      <div className="table-pagination"><span>Mostrando {filtered.length} de {data.meta.total}</span><div><button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Anterior</button><span>Página {page} de {Math.max(1, Math.ceil(data.meta.total / pageSize))}</span><button disabled={page >= Math.ceil(data.meta.total / pageSize)} onClick={() => setPage((p) => p + 1)}>Siguiente</button></div></div>
    </section>
    {selected && <div className="admin-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}><section className="order-modal" role="dialog" aria-modal="true" aria-labelledby="order-heading"><header className="order-modal-head"><div><span className="eyebrow">Detalle del pedido</span><h2 id="order-heading">{selected.orderCode}</h2></div><button className="icon-button" onClick={() => setSelected(null)} aria-label="Cerrar detalle">×</button></header><div className="order-modal-body">{error && <p className="admin-alert" role="alert">{error}</p>}{notice && <p className="admin-notice" role="status">{notice}</p>}<ReceiptActions order={selected} busy={busy} onGenerate={() => void generateReceipt()} onShare={() => shareReceipt(selected)} /><div className="detail-grid"><div><small>Cliente</small><strong>{selected.customerName}</strong><a href={`https://wa.me/${selected.customerPhone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Escribir por WhatsApp ↗</a></div><div><small>Teléfono</small><strong>{selected.customerPhone}</strong></div><div><small>Fecha del pedido</small><strong>{date(selected.createdAt)}</strong></div><div><small>Fecha acordada</small><strong>{selected.agreedDate ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(`${selected.agreedDate}T12:00:00`)) : "—"}</strong></div><div><small>Fecha de pago</small><strong>{date(selected.paidAt)}</strong></div><div><small>Fecha de entrega</small><strong>{date(selected.deliveredAt)}</strong></div><div><small>Entrega o retiro</small><strong>{selected.fulfillment === "delivery" ? `Entrega · ${selected.deliveryAddress ?? ""}` : "Retiro"}</strong></div></div><div className="detail-items"><h3>Productos</h3>{selected.items.map((item, i) => <div key={i}><span>{item.title} · {item.variantName} × {item.quantity}</span><strong>{money.format(Number(item.lineTotal))}</strong></div>)}<div><span>Subtotal</span><strong>{money.format(Number(selected.subtotal))}</strong></div>{Number(selected.deliveryFee) > 0 && <div><span>Entrega</span><strong>{money.format(Number(selected.deliveryFee))}</strong></div>}<div className="detail-total"><span>Total</span><strong>{money.format(Number(selected.total))}</strong></div></div><label className="notes-field">Fecha acordada<input type="date" value={selected.agreedDate ?? ""} onChange={(e) => setSelected({ ...selected, agreedDate: e.target.value })}/></label><label className="notes-field">Nota interna<textarea value={selected.internalNotes ?? ""} onChange={(e) => setSelected({ ...selected, internalNotes: e.target.value })} maxLength={2000} placeholder="Solo visible en el panel"/><button className="secondary-button" disabled={busy} onClick={() => void saveNotes()}>Guardar nota</button></label><div className="history-list"><h3>Historial</h3>{(selected.statusHistory ?? []).map((entry, i) => <div key={i}><span className={`status-pill ${entry.status}`}>{labels[entry.status] ?? entry.status}</span><time>{date(entry.at)}</time>{entry.note && <p>{entry.note}</p>}</div>)}</div>{selected.status === "cancelled" && selected.cancelReason && <p className="cancel-reason"><b>Motivo de cancelación:</b> {selected.cancelReason}</p>}
        {selected.status !== "delivered" && selected.status !== "cancelled" && <div className="order-actions"><h3>Actualizar estado</h3>{selected.status === "pending" && <button className="primary-button" disabled={busy} onClick={() => void transition("confirmed")}>Confirmar pedido y descontar stock</button>}{selected.status === "confirmed" && <button className="primary-button" disabled={busy} onClick={() => void transition("paid")}>Marcar transferencia recibida</button>}{selected.status === "paid" && <button className="primary-button" disabled={busy} onClick={() => void transition("delivered")}>Marcar como entregado</button>}<div className="cancel-box"><label>Cancelar pedido<textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="Motivo obligatorio" /></label>{selected.status === "paid" && <label className="check-line"><input type="checkbox" checked={refundDone} onChange={(e) => setRefundDone(e.target.checked)}/> Ya realicé manualmente la devolución del dinero</label>}<button className="danger-button" disabled={busy || reason.trim().length < 3 || (selected.status === "paid" && !refundDone)} onClick={() => void transition("cancelled")}>Cancelar pedido</button></div></div>}</div></section></div>}
  </main>;
}

function ReceiptActions({ order, busy, onGenerate, onShare }: { order: Order; busy: boolean; onGenerate: () => void; onShare: () => void }) {
  if (!order.receiptToken && !["paid", "delivered"].includes(order.status)) return null;
  return <section className="receipt-actions" aria-label="Comprobante de pago">
    <h3>Comprobante de pago{order.receiptNumber ? ` · ${order.receiptNumber}` : ""}</h3>
    {order.receiptToken ? <>
      <a className="secondary-button receipt-download" href={`/api/receipts/${order.receiptToken}?download=1`} download>Descargar PDF ↓</a>
      <a className="secondary-button" href={`/api/receipts/${order.receiptToken}`} target="_blank" rel="noreferrer">Ver comprobante ↗</a>
      <button type="button" className="secondary-button" onClick={onShare}>Compartir por WhatsApp ↗</button>
      {["paid", "delivered"].includes(order.status) && <button type="button" className="secondary-button" disabled={busy} onClick={onGenerate}>{busy ? "Actualizando PDF…" : "Actualizar PDF con logo"}</button>}
      <small>WhatsApp abrirá un mensaje con el enlace al comprobante. También podés descargar el PDF y adjuntarlo al cliente.</small>
    </> : <>
      <button type="button" className="secondary-button receipt-download" disabled={busy} onClick={onGenerate}>{busy ? "Generando comprobante…" : "Generar comprobante PDF"}</button>
      <small>La transferencia ya está registrada. Generá el PDF para descargarlo o compartirlo con el cliente.</small>
    </>}
  </section>;
}
