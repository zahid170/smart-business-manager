import { createFileRoute } from "@tanstack/react-router";
import { StatementPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/customers/$customerId")({
  component: CustomerRoute,
});

function CustomerRoute() {
  const { customerId } = Route.useParams();
  return <StatementPage kind="customer" id={customerId} />;
}
