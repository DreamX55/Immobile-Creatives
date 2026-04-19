// Auth context. Talks to the Wrong-Way Watch backend (JWT + bcrypt).
// On mount, tries to restore session from the stored token.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { api, type AppRole, type Me } from "./api";

export type { AppRole };

export type AuthState = {
  user: Me | null;
  role: AppRole | null;
  loading: boolean;
  signOut: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
    role: AppRole,
    displayName?: string,
  ) => Promise<void>;
  refresh: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const me = await api.me();
      setUser(me);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    void refresh().finally(() => setLoading(false));
  }, [refresh]);

  const signIn = useCallback(async (email: string, password: string) => {
    const u = await api.login(email, password);
    setUser(u);
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, role: AppRole, displayName?: string) => {
      const u = await api.signup(email, password, role, displayName);
      setUser(u);
    },
    [],
  );

  const signOut = useCallback(async () => {
    api.signOut();
    setUser(null);
  }, []);

  return (
    <Ctx.Provider
      value={{
        user,
        role: user?.role ?? null,
        loading,
        signIn,
        signUp,
        signOut,
        refresh,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be inside AuthProvider");
  return v;
}
