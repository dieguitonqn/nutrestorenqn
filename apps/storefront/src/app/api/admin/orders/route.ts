import { NextRequest, NextResponse } from "next/server";
import { hasDashboardSession } from "@/lib/server/dashboard-auth";
import { strapiInternal } from "@/lib/server/orders";
import { withApiAudit } from "@/lib/server/audit-log";

export const dynamic = "force-dynamic";

async function listAdminOrders(request: NextRequest) {
  if (!(await hasDashboardSession())) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const params = new URLSearchParams();
  for (const key of ["status", "page", "pageSize", "orderCode"]) {
    const value = request.nextUrl.searchParams.get(key);
    if (value) params.set(key, value);
  }
  try {
    const response = await strapiInternal(`/api/internal/orders?${params}`);
    const body = await response.json();
    return NextResponse.json(body, { status: response.status });
  } catch {
    return NextResponse.json({ error: "No pudimos cargar los pedidos" }, { status: 503 });
  }
}

export const GET = withApiAudit(listAdminOrders, "/api/admin/orders");
