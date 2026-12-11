import { createFileRoute } from "@tanstack/react-router";
import { AdminPage } from "@/components/sbm/more";
import { BizProvider } from "@/components/sbm/provider";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/admin")({ component: AdminRoute });

function AdminRoute() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) return <main className="p-8 text-muted">…</main>;
  if (!user) return <RedirectToSignIn />;
  return (
    <BizProvider>
      <AdminPage />
    </BizProvider>
  );
}
