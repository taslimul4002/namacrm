"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { authClient } from "@/lib/auth/client";
import { DEFAULT_CURRENCY } from "@/lib/currency";
import {
  canEditSettings as canEditSettingsFor,
  canManageMembers as canManageMembersFor,
  canSendMessages as canSendMessagesFor,
  isAccountRole,
  type AccountRole,
} from "@/lib/auth/roles";

interface AuthUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  created_at: string;
}

interface Profile {
  id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
  role: null;
  beta_features: string[];
  account_id: string;
  account_role: AccountRole;
}

interface AccountSummary {
  id: string;
  name: string;
  default_currency: string;
}

export type AccountStatus = "loading" | "ready" | "unlinked" | "error";

interface AuthContextValue {
  user: AuthUser | null;
  profile: Profile | null;
  loading: boolean;
  profileLoading: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  accountStatus: AccountStatus;
  accountStatusDetail: string | null;
  accountId: string | null;
  accountRole: AccountRole | null;
  account: AccountSummary | null;
  defaultCurrency: string;
  isOwner: boolean;
  isAdmin: boolean;
  isAgent: boolean;
  isViewer: boolean;
  canManageMembers: boolean;
  canEditSettings: boolean;
  canSendMessages: boolean;
}

interface AccountContextResponse {
  user: AuthUser;
  accountId: string;
  role: string;
  account: { id: string; name: string; default_currency?: string };
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const sessionState = authClient.useSession();
  const sessionUser = sessionState.data?.user;
  const user = useMemo(
    () =>
      sessionUser
        ? {
            id: sessionUser.id,
            email: sessionUser.email,
            name: sessionUser.name,
            image: sessionUser.image ?? null,
            created_at: sessionUser.createdAt.toISOString(),
          }
        : null,
    [sessionUser],
  );

  const [profile, setProfile] = useState<Profile | null>(null);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [statusDetail, setStatusDetail] = useState<string | null>(null);

  const refreshProfile = useCallback(async () => {
    if (!user) {
      setProfile(null);
      setAccount(null);
      setProfileLoading(false);
      return;
    }

    setProfileLoading(true);
    setStatusDetail(null);
    try {
      const response = await fetch("/api/account/context", {
        cache: "no-store",
      });
      if (!response.ok) {
        const detail =
          response.status === 403 ? "no account membership" : `HTTP ${response.status}`;
        setProfile(null);
        setAccount(null);
        setStatusDetail(detail);
        return;
      }

      const data = (await response.json()) as AccountContextResponse;
      if (!isAccountRole(data.role) || !data.accountId || !data.account?.id) {
        throw new Error("The account context response is incomplete");
      }

      setProfile({
        id: data.user.id,
        full_name: data.user.name,
        email: data.user.email,
        avatar_url: data.user.image,
        role: null,
        beta_features: [],
        account_id: data.accountId,
        account_role: data.role,
      });
      setAccount({
        id: data.account.id,
        name: data.account.name,
        default_currency: data.account.default_currency ?? DEFAULT_CURRENCY,
      });
    } catch (error) {
      console.error("[AuthProvider] account context lookup failed", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
      setProfile(null);
      setAccount(null);
      setStatusDetail(
        error instanceof Error ? error.message : "account context lookup failed",
      );
    } finally {
      setProfileLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (sessionState.isPending) return;
    if (!user) {
      setProfile(null);
      setAccount(null);
      setStatusDetail(null);
      setProfileLoading(false);
      return;
    }
    void refreshProfile();
  }, [sessionState.isPending, user, refreshProfile]);

  const signOut = useCallback(async () => {
    await authClient.signOut();
    // Reload so server-side session checks observe the cleared auth cookie.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- refresh the server session state after sign-out
    window.location.href = "/login";
  }, []);

  const derived = useMemo(() => {
    const role = profile?.account_role ?? null;
    return {
      accountRole: role,
      accountId: profile?.account_id ?? null,
      isOwner: role === "owner",
      isAdmin: role === "admin",
      isAgent: role === "agent",
      isViewer: role === "viewer",
      canManageMembers: role ? canManageMembersFor(role) : false,
      canEditSettings: role ? canEditSettingsFor(role) : false,
      canSendMessages: role ? canSendMessagesFor(role) : false,
    };
  }, [profile?.account_role, profile?.account_id]);

  const loading = sessionState.isPending;
  const accountStatus: AccountStatus = loading || !user
    ? "loading"
    : profileLoading
      ? "loading"
      : profile
        ? "ready"
        : statusDetail === "no account membership"
          ? "unlinked"
          : "error";

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        profileLoading,
        signOut,
        refreshProfile,
        account,
        defaultCurrency: account?.default_currency ?? DEFAULT_CURRENCY,
        accountStatus,
        accountStatusDetail: statusDetail,
        ...derived,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (ctx) return ctx;

  return {
    user: null,
    profile: null,
    loading: false,
    profileLoading: false,
    signOut: async () => {
      // This fallback runs outside AuthProvider; force a top-level login navigation.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- fallback navigation when no provider is mounted
      window.location.href = "/login";
    },
    refreshProfile: async () => {},
    account: null,
    defaultCurrency: DEFAULT_CURRENCY,
    accountStatus: "loading",
    accountStatusDetail: null,
    accountId: null,
    accountRole: null,
    isOwner: false,
    isAdmin: false,
    isAgent: false,
    isViewer: false,
    canManageMembers: false,
    canEditSettings: false,
    canSendMessages: false,
  };
}
