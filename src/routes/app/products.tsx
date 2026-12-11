import { createFileRoute } from "@tanstack/react-router";
import { ProductsPage } from "@/components/sbm/records";

export const Route = createFileRoute("/app/products")({ component: ProductsPage });
