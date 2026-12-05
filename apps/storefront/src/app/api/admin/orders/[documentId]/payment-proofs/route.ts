import { NextRequest, NextResponse } from "next/server";
import { hasDashboardSession } from "@/lib/server/dashboard-auth";
import { strapiInternal } from "@/lib/server/orders";
import { isSameOrigin } from "@/lib/server/same-origin";
import { withApiAudit } from "@/lib/server/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_PDF = 5 * 1024 * 1024;
const MAX_BODY = MAX_PDF + 64 * 1024;

async function uploadProof(request: NextRequest, context: { params: Promise<{ documentId: string }> }) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Solicitud no válida" }, { status: 403 });
  if (!(await hasDashboardSession())) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { documentId } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(documentId)) return NextResponse.json({ error: "Identificador inválido" }, { status: 400 });
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) return NextResponse.json({ error: "Adjuntá un archivo PDF" }, { status: 415 });
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY) return NextResponse.json({ error: "El PDF debe pesar como máximo 5 MB" }, { status: 413 });
  let file: File;
  try {
    const chunks: Uint8Array[] = []; let size = 0;
    const reader = request.body?.getReader();
    if (!reader) throw new Error();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); return NextResponse.json({ error: "El PDF debe pesar como máximo 5 MB" }, { status: 413 }); }
      chunks.push(value);
    }
    const data = await new Response(Buffer.concat(chunks), { headers: { "content-type": contentType } }).formData();
    const files = data.getAll("file");
    if (files.length !== 1 || !(files[0] instanceof File)) throw new Error();
    file = files[0];
    if (file.size < 8 || file.size > MAX_PDF || !/\.pdf$/i.test(file.name)) throw new Error();
  } catch { return NextResponse.json({ error: "Seleccioná un único comprobante PDF válido de hasta 5 MB" }, { status: 400 }); }
  try {
    const data = new FormData(); data.append("files", file);
    const response = await strapiInternal(`/api/internal/orders/${documentId}/payment-proofs`, {
      method: "POST", body: data, headers: { "x-store-actor": process.env.DASHBOARD_EMAIL || "dashboard-owner" },
    });
    return NextResponse.json(await response.json(), { status: response.status });
  } catch { return NextResponse.json({ error: "No pudimos guardar el comprobante. Podés reintentar sin duplicarlo." }, { status: 503 }); }
}

export const POST = withApiAudit(uploadProof, "/api/admin/orders/[documentId]/payment-proofs");
