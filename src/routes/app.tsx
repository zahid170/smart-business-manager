import { createFileRoute } from "@tanstack/react-router";
import { BizProvider } from "@/components/sbm/provider";
import { Shell } from "@/components/sbm/shell";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/app")({ component: AppLayout });

function AppLayout() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) return <main className="p-8 text-muted">…</main>;
  if (!user) return <RedirectToSignIn />;
  return (
    <BizProvider>
      <Shell />
    </BizProvider>
  );
}
