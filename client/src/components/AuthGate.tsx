// Guards routes by required role. Redirects to /login if anonymous, or to
// the other role's home if already signed in as the wrong role.
import { useEffect, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAuth, type AppRole } from "@/lib/auth";

export function AuthGate({
  children,
  require,
}: {
  children: ReactNode;
  require: AppRole;
}) {
  const { loading, user, role } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      void navigate({ to: "/login" });
      return;
    }
    if (role && role !== require) {
      void navigate({ to: role === "operator" ? "/operator" : "/" });
    }
  }, [loading, user, role, require, navigate]);

  if (loading || !user || (role && role !== require)) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }
  return <>{children}</>;
}
