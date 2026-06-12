/**
 * Auth context: holds "am I signed in?" for the whole app and exposes
 * login / register / logout. Expo Router's root layout uses this to gate
 * the (auth) group vs. the (tabs) group.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, setOnSessionExpired, tokenStore } from "./api";

type AuthStatus = "loading" | "signedIn" | "signedOut";

interface AuthContextValue {
  status: AuthStatus;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("loading");

  // On cold start: signed in iff we have a stored refresh token. (If it's
  // stale, the first API call will fail to refresh and sign us out below.)
  useEffect(() => {
    tokenStore.get().then(({ refresh }) => setStatus(refresh ? "signedIn" : "signedOut"));
    setOnSessionExpired(() => setStatus("signedOut"));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const tokens = await api<TokenPair>("/api/auth/login", {
      method: "POST",
      body: { email, password },
      auth: false,
    });
    await tokenStore.set(tokens.accessToken, tokens.refreshToken);
    setStatus("signedIn");
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    const tokens = await api<TokenPair>("/api/auth/register", {
      method: "POST",
      body: { email, password },
      auth: false,
    });
    await tokenStore.set(tokens.accessToken, tokens.refreshToken);
    setStatus("signedIn");
  }, []);

  const logout = useCallback(async () => {
    const { refresh } = await tokenStore.get();
    if (refresh) {
      // Best effort — revoke server-side, but sign out locally regardless.
      api("/api/auth/logout", { method: "POST", body: { refreshToken: refresh }, auth: false }).catch(
        () => {},
      );
    }
    await tokenStore.clear();
    setStatus("signedOut");
  }, []);

  const value = useMemo(
    () => ({ status, login, register, logout }),
    [status, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
