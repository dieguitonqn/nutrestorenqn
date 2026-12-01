import { NextResponse } from "next/server";
import { strapiInternal } from "@/lib/server/orders";
import { withApiAudit } from "@/lib/server/audit-log";

export const dynamic = "force-dynamic";

async function getWhatsApp(_request: Request, context: { params: Promise<{ orderCode: string }> }) {
  const { orderCode } = await context.params;
  if (!/^NQN-[A-Z0-9-]{8,40}$/.test(orderCode)) return NextResponse.json({ error: "Pedido inválido" }, { status: 400 });
  try {
    const response = await strapiInternal(`/api/internal/orders/whatsapp/${encodeURIComponent(orderCode)}`);
    if (!response.ok) return NextResponse.json({ error: "No está configurado el WhatsApp de la tienda. Podés copiar el resumen y contactarnos por otro medio." }, { status: 503 });
    const { whatsappNumber, order } = await response.json();
    const phone = String(whatsappNumber).replace(/\D/g, "");
    if (phone.length < 8 || phone.length > 15) return NextResponse.json({ error: "El destino de WhatsApp todavía no está configurado" }, { status: 503 });
    const lines = (order.items ?? []).map((item: { title: string; variantName: string; quantity: number; lineTotal: number }) => `• ${item.title} (${item.variantName}) × ${item.quantity}: $${Number(item.lineTotal).toLocaleString("es-AR")}`);
    const message = [`Hola, quiero coordinar el pedido ${order.orderCode}.`, "", ...lines, "", `Total: $${Number(order.total).toLocaleString("es-AR")}`, `Modalidad: ${order.fulfillment === "delivery" ? "entrega a coordinar" : "retiro"}`, "Estado: pendiente"].join("\n");
    return NextResponse.redirect(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, 303);
  } catch {
    return NextResponse.json({ error: "No pudimos abrir WhatsApp. Copiá el resumen e intentá de nuevo." }, { status: 503 });
  }
}

export const GET = withApiAudit(getWhatsApp, "/api/orders/[orderCode]/whatsapp");
