import { createFileRoute } from "@tanstack/react-router";
import { SuppliersPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/suppliers")({ component: SuppliersPage });
