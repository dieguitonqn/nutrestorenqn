import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function getConfirmation(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{64}$/.test(token)) return NextResponse.json({ error: "Confirmación no encontrada" }, { status: 404 });
  const base = process.env.STRAPI_URL;
  if (!base) return NextResponse.json({ error: "Confirmación no disponible" }, { status: 503 });

  try {
    const response = await fetch(new URL(`/uploads/confirmations/confirmation-${token}.pdf`, base), { cache: "no-store" });
    if (!response.ok || !response.body) return NextResponse.json({ error: "Confirmación no encontrada" }, { status: 404 });
    return new NextResponse(response.body, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${request.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline"}; filename="confirmacion-${token.slice(0, 12)}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "No pudimos abrir la confirmación" }, { status: 503 });
  }
}

export const GET = getConfirmation;
