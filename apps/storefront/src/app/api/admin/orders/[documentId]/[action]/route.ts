import { NextRequest, NextResponse } from "next/server";
import { hasDashboardSession } from "@/lib/server/dashboard-auth";
import { strapiInternal } from "@/lib/server/orders";
import { isSameOrigin } from "@/lib/server/same-origin";
import { withApiAudit } from "@/lib/server/audit-log";

export const dynamic = "force-dynamic";

async function orderAction(request: NextRequest, context: { params: Promise<{ documentId: string; action: string }> }) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Solicitud no válida" }, { status: 403 });
  if (!(await hasDashboardSession())) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { documentId, action } = await context.params;
  if (!["confirmation", "notification", "confirmation-email", "summary-email", "receipt-email"].includes(action)) return NextResponse.json({ error: "Acción inválida" }, { status: 404 });
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(documentId)) return NextResponse.json({ error: "Identificador inválido" }, { status: 400 });
  try {
    const response = await strapiInternal(`/api/internal/orders/${documentId}/${action}`, { method: "POST" });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch {
    return NextResponse.json({ error: "No pudimos completar la acción" }, { status: 503 });
  }
}

export const POST = withApiAudit(orderAction, "/api/admin/orders/[documentId]/[action]");
