import { redirect } from "next/navigation";
import { hasDashboardSession } from "@/lib/server/dashboard-auth";
import Dashboard from "@/components/dashboard";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  if (!(await hasDashboardSession())) redirect("/dashboard/login");
  return <Dashboard />;
}
