import { NextRequest, NextResponse } from "next/server";
import { hasDashboardSession } from "@/lib/server/dashboard-auth";
import { strapiInternal } from "@/lib/server/orders";
import { withApiAudit } from "@/lib/server/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function downloadProof(_request: NextRequest, context: { params: Promise<{ documentId: string; proofId: string }> }) {
  if (!(await hasDashboardSession())) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { documentId, proofId } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(documentId) || !/^[a-f0-9-]{36}$/i.test(proofId)) return NextResponse.json({ error: "Comprobante no encontrado" }, { status: 404 });
  try {
    const response = await strapiInternal(`/api/internal/orders/${documentId}/payment-proofs/${proofId}`, { headers: { "x-store-actor": process.env.DASHBOARD_EMAIL || "dashboard-owner" } });
    if (!response.ok || !response.body) return NextResponse.json({ error: "No pudimos abrir o verificar el comprobante" }, { status: response.status });
    return new NextResponse(response.body, { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="comprobante-bancario-${proofId}.pdf"`,
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow",
    } });
  } catch { return NextResponse.json({ error: "No pudimos abrir el comprobante" }, { status: 503 }); }
}

export const GET = withApiAudit(downloadProof, "/api/admin/orders/[documentId]/payment-proofs/[proofId]");
