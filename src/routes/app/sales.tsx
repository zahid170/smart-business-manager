import { createFileRoute } from "@tanstack/react-router";
import { SalesPage } from "@/components/sbm/sales";

export const Route = createFileRoute("/app/sales")({ component: SalesPage });
