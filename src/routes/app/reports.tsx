import { createFileRoute } from "@tanstack/react-router";
import { ReportsPage } from "@/components/sbm/more";

export const Route = createFileRoute("/app/reports")({ component: ReportsPage });
