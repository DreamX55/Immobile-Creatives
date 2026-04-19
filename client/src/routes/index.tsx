import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { AuthGate } from "@/components/AuthGate";

const RiderView = lazy(() =>
  import("@/components/RiderView").then((m) => ({ default: m.RiderView })),
);

export const Route = createFileRoute("/")({
  component: Index,
});

function Index() {
  return (
    <AuthGate require="rider">
      <Suspense
        fallback={
          <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
            Loading map…
          </div>
        }
      >
        <RiderView />
      </Suspense>
    </AuthGate>
  );
}
