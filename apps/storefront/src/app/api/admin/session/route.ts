import { NextRequest, NextResponse } from "next/server";
import { createSession, dashboardCookieLifetime, dashboardCookieName, isDashboardConfigured, verifyCredentials } from "@/lib/server/dashboard-auth";
import { isSameOrigin } from "@/lib/server/same-origin";
import { withApiAudit } from "@/lib/server/audit-log";

export const runtime = "nodejs";
const failedLogins = new Map<string, { count: number; resetAt: number }>();

async function createAdminSession(request: NextRequest) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Solicitud no válida" }, { status: 403 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const now = Date.now();
  for (const [key, value] of failedLogins) if (value.resetAt <= now) failedLogins.delete(key);
  const attempts = failedLogins.get(ip);
  if (attempts && attempts.count >= 8) return NextResponse.json({ error: "Demasiados intentos. Esperá unos minutos y volvé a intentar." }, { status: 429 });
  if (Number(request.headers.get("content-length") ?? 0) > 2000) return NextResponse.json({ error: "Solicitud no válida" }, { status: 413 });
  if (!isDashboardConfigured()) return NextResponse.json({ error: "Configurá DASHBOARD_EMAIL y DASHBOARD_PASSWORD en .env para activar el panel." }, { status: 503 });
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Solicitud no válida" }, { status: 400 });
  const data = body as Record<string, unknown>;
  const email = String(data.email ?? "");
  const password = String(data.password ?? "");
  if (email.length > 200 || password.length > 300 || !verifyCredentials(email, password)) {
    const current = failedLogins.get(ip);
    if (!current || current.resetAt <= now) failedLogins.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
    else current.count += 1;
    return NextResponse.json({ error: "Correo o contraseña incorrectos" }, { status: 401 });
  }
  failedLogins.delete(ip);
  try {
    const session = createSession();
    const response = NextResponse.json({ ok: true });
    response.cookies.set(dashboardCookieName, session.value, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: dashboardCookieLifetime,
    });
    return response;
  } catch {
    return NextResponse.json({ error: "El acceso al panel no está configurado en el servidor" }, { status: 503 });
  }
}

async function deleteAdminSession(request: NextRequest) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Solicitud no válida" }, { status: 403 });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(dashboardCookieName, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 0 });
  return response;
}

export const POST = withApiAudit(createAdminSession, "/api/admin/session");
export const DELETE = withApiAudit(deleteAdminSession, "/api/admin/session");
