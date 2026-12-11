import { createFileRoute } from "@tanstack/react-router";
import { InvoicePage } from "@/components/sbm/sales";

export const Route = createFileRoute("/app/sales/$saleId")({
  component: SaleRoute,
});

function SaleRoute() {
  const { saleId } = Route.useParams();
  return <InvoicePage saleId={saleId} />;
}
