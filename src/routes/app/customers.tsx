import { createFileRoute } from "@tanstack/react-router";
import { CustomersPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/customers")({ component: CustomersPage });
