import { createContext, useContext } from "react";

export type User = {
  id: string;
  username: string;
  email: string;
  genre?: string | null;
  createdAt?: string;
};

export type AuthState = {
  status: "loading" | "signed-in" | "signed-out";
  user: User | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (username: string, email: string, password: string) => Promise<void>;
  signOut: () => void;
};

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** Display name and initials for the signed-in user. */
export function useAccount() {
  const { user } = useAuth();
  const username = user?.username ?? "";
  const name = username ? username[0]!.toUpperCase() + username.slice(1) : "Your account";
  return { user, name, email: user?.email ?? "", initials: (username[0] ?? "?").toUpperCase() };
}
