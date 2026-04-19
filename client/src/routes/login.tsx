import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { AlertTriangle, Gauge, ShieldCheck, User as UserIcon } from "lucide-react";

// Pre-seeded demo credentials. Created automatically on first button click
// (signup-then-login) so reviewers don't have to register.
const DEMO = {
  operator: { email: "operator@demo.app", password: "demo1234!" },
  rider: { email: "rider@demo.app", password: "demo1234!" },
};

export const Route = createFileRoute("/login")({
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const { user, role, loading, signIn, signUp } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [signupRole, setSignupRole] = useState<"operator" | "rider">("rider");
  const [tab, setTab] = useState<"signin" | "signup">("signin");

  useEffect(() => {
    document.title = "Sign in · Wrong-Way Watch";
  }, []);

  useEffect(() => {
    if (!loading && user && role) {
      void navigate({ to: role === "operator" ? "/operator" : "/" });
    }
  }, [loading, user, role, navigate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (tab === "signup") {
        await signUp(email, password, signupRole, email.split("@")[0]);
      } else {
        await signIn(email, password);
      }
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Click a demo button → try login; if that fails, sign up with the right
  // role, then login. Works offline of any external auth provider.
  const useDemo = async (which: "operator" | "rider") => {
    setBusy(true);
    setErr(null);
    const creds = DEMO[which];
    try {
      try {
        await signIn(creds.email, creds.password);
      } catch {
        await signUp(
          creds.email,
          creds.password,
          which,
          which === "operator" ? "Demo Operator" : "Demo Rider",
        );
      }
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background p-6">
      <div
        className="pointer-events-none absolute inset-0 opacity-40"
        style={{
          background:
            "radial-gradient(800px circle at 20% 20%, oklch(0.65 0.26 25 / 0.25), transparent 60%), radial-gradient(700px circle at 80% 80%, oklch(0.78 0.18 150 / 0.18), transparent 60%)",
        }}
      />
      <Card
        className="relative z-10 w-full max-w-md p-7 shadow-2xl backdrop-blur-md"
        style={{ background: "var(--gradient-panel)" }}
      >
        <div className="mb-6 flex items-center gap-3">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-lg"
            style={{ background: "var(--gradient-danger)" }}
          >
            <AlertTriangle className="h-5 w-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-semibold leading-tight">Wrong-Way Watch</h1>
            <p className="text-xs text-muted-foreground">
              Beyond ramps · OSM · live alerts
            </p>
          </div>
        </div>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "signin" | "signup")}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="signin">Sign in</TabsTrigger>
            <TabsTrigger value="signup">Sign up</TabsTrigger>
          </TabsList>
          <TabsContent value="signin" className="mt-4">
            <form onSubmit={submit} className="space-y-3">
              <Field id="email" label="Email" value={email} onChange={setEmail} type="email" />
              <Field
                id="password"
                label="Password"
                value={password}
                onChange={setPassword}
                type="password"
              />
              {err && <div className="text-xs text-destructive">{err}</div>}
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? "Signing in…" : "Sign in"}
              </Button>
            </form>
          </TabsContent>
          <TabsContent value="signup" className="mt-4">
            <form onSubmit={submit} className="space-y-3">
              <Field id="email-su" label="Email" value={email} onChange={setEmail} type="email" />
              <Field
                id="password-su"
                label="Password (min 6 chars)"
                value={password}
                onChange={setPassword}
                type="password"
              />
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">I am a…</Label>
                <div className="grid grid-cols-2 gap-2">
                  <RoleBtn
                    active={signupRole === "rider"}
                    onClick={() => setSignupRole("rider")}
                    icon={<UserIcon className="h-4 w-4" />}
                    title="Rider"
                    sub="See nearby alerts"
                  />
                  <RoleBtn
                    active={signupRole === "operator"}
                    onClick={() => setSignupRole("operator")}
                    icon={<ShieldCheck className="h-4 w-4" />}
                    title="Operator"
                    sub="City dashboard"
                  />
                </div>
              </div>
              {err && <div className="text-xs text-destructive">{err}</div>}
              <Button type="submit" disabled={busy} className="w-full">
                {busy ? "Creating…" : "Create account"}
              </Button>
            </form>
          </TabsContent>
        </Tabs>

        <div className="my-5 flex items-center gap-3 text-[10px] uppercase tracking-wider text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          Quick demo
          <span className="h-px flex-1 bg-border" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void useDemo("rider")}>
            <UserIcon className="mr-1.5 h-4 w-4" /> Demo Rider
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void useDemo("operator")}>
            <Gauge className="mr-1.5 h-4 w-4" /> Demo Operator
          </Button>
        </div>
        <p className="mt-3 text-center text-[11px] text-muted-foreground">
          Demo accounts are seeded automatically on first click.
        </p>
        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          <Link to="/" className="hover:text-foreground">
            ← back home
          </Link>
        </p>
      </Card>
    </div>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  type,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  type: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
      />
    </div>
  );
}

function RoleBtn({
  active,
  onClick,
  icon,
  title,
  sub,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  sub: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-all ${
        active
          ? "border-primary bg-primary/10"
          : "border-border bg-secondary/40 hover:border-primary/60"
      }`}
    >
      <div className="flex items-center gap-1.5 text-sm font-medium">
        {icon}
        {title}
      </div>
      <div className="text-[10px] text-muted-foreground">{sub}</div>
    </button>
  );
}
