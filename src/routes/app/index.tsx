import { createFileRoute } from "@tanstack/react-router";
import { DashboardPage } from "@/components/sbm/dashboard";

export const Route = createFileRoute("/app/")({ component: DashboardPage });
