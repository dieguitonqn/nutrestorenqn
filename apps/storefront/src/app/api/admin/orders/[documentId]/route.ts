import { NextRequest, NextResponse } from "next/server";
import { hasDashboardSession } from "@/lib/server/dashboard-auth";
import { strapiInternal } from "@/lib/server/orders";
import { isSameOrigin } from "@/lib/server/same-origin";
import { withApiAudit } from "@/lib/server/audit-log";

export const dynamic = "force-dynamic";

async function updateAdminOrder(request: NextRequest, context: { params: Promise<{ documentId: string }> }) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Solicitud no válida" }, { status: 403 });
  if (!(await hasDashboardSession())) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (Number(request.headers.get("content-length") ?? 0) > 4000) return NextResponse.json({ error: "Datos no válidos" }, { status: 413 });
  const { documentId } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(documentId)) return NextResponse.json({ error: "Identificador inválido" }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (!body || JSON.stringify(body).length > 4000) return NextResponse.json({ error: "Datos no válidos" }, { status: 400 });
  try {
    const response = await strapiInternal(`/api/internal/orders/${encodeURIComponent(documentId)}`, { method: "PATCH", body: JSON.stringify(body) });
    const result = await response.json();
    return NextResponse.json(result, { status: response.status });
  } catch {
    return NextResponse.json({ error: "No pudimos actualizar el pedido" }, { status: 503 });
  }
}

export const PATCH = withApiAudit(updateAdminOrder, "/api/admin/orders/[documentId]");
