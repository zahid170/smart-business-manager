import { createFileRoute } from "@tanstack/react-router";
import { PurchasesPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/purchases")({ component: PurchasesPage });
