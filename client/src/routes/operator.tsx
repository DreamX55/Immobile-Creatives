import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { AuthGate } from "@/components/AuthGate";

const WrongWayMap = lazy(() =>
  import("@/components/WrongWayMap").then((m) => ({ default: m.WrongWayMap })),
);

export const Route = createFileRoute("/operator")({
  component: OperatorPage,
});

function OperatorPage() {
  return (
    <AuthGate require="operator">
      <Suspense
        fallback={
          <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
            Loading dashboard…
          </div>
        }
      >
        <WrongWayMap />
      </Suspense>
    </AuthGate>
  );
}
