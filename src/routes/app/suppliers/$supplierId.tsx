import { createFileRoute } from "@tanstack/react-router";
import { StatementPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/suppliers/$supplierId")({
  component: SupplierRoute,
});

function SupplierRoute() {
  const { supplierId } = Route.useParams();
  return <StatementPage kind="supplier" id={supplierId} />;
}
