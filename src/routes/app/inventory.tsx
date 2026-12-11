import { createFileRoute } from "@tanstack/react-router";
import { InventoryPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/inventory")({ component: InventoryPage });
