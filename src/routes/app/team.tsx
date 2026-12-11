import { createFileRoute } from "@tanstack/react-router";
import { TeamPage } from "@/components/sbm/more";

export const Route = createFileRoute("/app/team")({ component: TeamPage });
