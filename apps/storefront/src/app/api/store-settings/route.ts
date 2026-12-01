import { NextResponse } from "next/server";
import { strapiInternal } from "@/lib/server/orders";
import { withApiAudit } from "@/lib/server/audit-log";

export const dynamic = "force-dynamic";

async function getStoreSettings() {
  try {
    const response = await strapiInternal("/api/internal/store-settings");
    if (!response.ok) throw new Error("CMS unavailable");
    const settings = await response.json();
    return NextResponse.json({ deliveryEnabled: settings.deliveryEnabled, deliveryFee: settings.deliveryFee, deliveryArea: settings.deliveryArea });
  } catch {
    return NextResponse.json({ deliveryEnabled: false, deliveryFee: 0, deliveryArea: "Neuquén capital, zona centro" }, { status: 200 });
  }
}

export const GET = withApiAudit(getStoreSettings, "/api/store-settings");
