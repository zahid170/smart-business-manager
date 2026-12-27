import { createFileRoute, Outlet, useChildMatches } from "@tanstack/react-router";
import { SalesPage } from "@/components/sbm/sales";

export const Route = createFileRoute("/app/sales")({ component: SalesRoute });

function SalesRoute() {
  const hasDetail = useChildMatches({ select: (matches) => matches.length > 0 });
  return hasDetail ? <Outlet /> : <SalesPage />;
}
