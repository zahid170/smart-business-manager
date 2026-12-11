import { createFileRoute } from "@tanstack/react-router";
import { UdhaarPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/udhaar")({ component: UdhaarPage });
