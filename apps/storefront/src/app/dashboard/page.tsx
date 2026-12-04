import { redirect } from "next/navigation";
import { hasDashboardSession } from "@/lib/server/dashboard-auth";
import Dashboard from "@/components/dashboard";

export const dynamic = "force-dynamic";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const params = await searchParams;
  const order = /^NQN-[A-Z0-9-]{8,40}$/.test(params.order ?? "") ? params.order! : "";
  if (!(await hasDashboardSession())) redirect(`/dashboard/login${order ? `?order=${encodeURIComponent(order)}` : ""}`);
  return <Dashboard initialOrderCode={order} />;
}
