import { NextRequest, NextResponse } from "next/server";
import { strapiInternal, verifyTurnstile } from "@/lib/server/orders";
import { isSameOrigin } from "@/lib/server/same-origin";
import { withApiAudit } from "@/lib/server/audit-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const attempts = new Map<string, { count: number; resetAt: number }>();
const WINDOW = 15 * 60_000;
const MAX_REQUESTS = 8;

function clientKey(request: NextRequest) {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

function rateLimited(key: string) {
  const now = Date.now();
  for (const [candidate, entry] of attempts) if (entry.resetAt <= now) attempts.delete(candidate);
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_REQUESTS;
}

async function postOrder(request: NextRequest) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Solicitud no válida" }, { status: 403 });
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) return NextResponse.json({ error: "Solicitud no válida" }, { status: 415 });
  const ip = clientKey(request);
  if (rateLimited(ip)) return NextResponse.json({ error: "Probaste varias veces. Esperá unos minutos y volvé a intentar." }, { status: 429 });

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > 16_000) return NextResponse.json({ error: "El pedido es demasiado grande" }, { status: 413 });
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16_000) { await reader.cancel(); return NextResponse.json({ error: "El pedido es demasiado grande" }, { status: 413 }); }
      chunks.push(value);
    }
  }
  const raw = new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid body");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "No pudimos leer los datos del pedido" }, { status: 400 });
  }
  if (body.website !== undefined && String(body.website).trim()) return NextResponse.json({ error: "Solicitud no válida" }, { status: 400 });
  const token = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
  if (!(await verifyTurnstile(token, ip))) return NextResponse.json({ error: "No pudimos verificar la protección anti-spam. Actualizá el control e intentá otra vez." }, { status: 400 });

  const payload = {
    idempotencyKey: body.idempotencyKey,
    customerName: body.customerName,
    customerPhone: body.customerPhone,
    customerEmail: body.customerEmail,
    fulfillment: body.fulfillment,
    deliveryAddress: body.deliveryAddress,
    items: body.items,
  };
  try {
    const response = await strapiInternal("/api/internal/orders", { method: "POST", body: JSON.stringify(payload) });
    const result = await response.json();
    if (!response.ok) return NextResponse.json({ error: result?.error?.message || "No pudimos guardar el pedido. Revisá disponibilidad e intentá de nuevo." }, { status: response.status });
    return NextResponse.json(result.data, { status: response.status });
  } catch {
    return NextResponse.json({ error: "No pudimos conectar con la tienda. El carrito sigue guardado; intentá nuevamente." }, { status: 503 });
  }
}

export const POST = withApiAudit(postOrder, "/api/orders");
