import { createFileRoute, Outlet, useChildMatches } from "@tanstack/react-router";
import { CustomersPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/customers")({ component: CustomersRoute });

function CustomersRoute() {
  const hasDetail = useChildMatches({ select: (matches) => matches.length > 0 });
  return hasDetail ? <Outlet /> : <CustomersPage />;
}
