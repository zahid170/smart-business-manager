import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "@/components/sbm/more";

export const Route = createFileRoute("/app/settings")({ component: SettingsPage });
