import { createFileRoute, Outlet, useChildMatches } from "@tanstack/react-router";
import { SuppliersPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/suppliers")({ component: SuppliersRoute });

function SuppliersRoute() {
  const hasDetail = useChildMatches({ select: (matches) => matches.length > 0 });
  return hasDetail ? <Outlet /> : <SuppliersPage />;
}
