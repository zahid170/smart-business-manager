import { createFileRoute } from "@tanstack/react-router";
import { ExpensesPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/expenses")({ component: ExpensesPage });
