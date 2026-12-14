import { computed, onScopeDispose, ref } from "vue";
import { defineStore } from "pinia";
import { apiRequest } from "../services/api";
import { clearTokens, getAccessToken, getRefreshToken, saveTokens, tokenExpiresAt } from "../services/token-storage";
import type { AdminAccount, Tokens } from "../types";

interface LoginResponse {
  account: AdminAccount;
  tokens: Tokens;
}

export const useAuthStore = defineStore("auth", () => {
  const accessToken = ref(getAccessToken());
  const account = ref<AdminAccount | null>(null);
  const initialized = ref(false);
  const authenticated = computed(() => Boolean(accessToken.value));
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let initialization: Promise<void> | null = null;

  const updateFromStorage = () => {
    accessToken.value = getAccessToken();
    scheduleRenewal();
  };
  const expireSession = () => {
    accessToken.value = null;
    account.value = null;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
  };

  function scheduleRenewal(): void {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = null;
    const expiry = tokenExpiresAt(accessToken.value);
    if (!expiry) return;
    const delay = Math.max(1000, expiry - Date.now() - 60_000);
    const renew = () => {
      void apiRequest<never>("/auth/me").catch(() => {
        if (!getAccessToken() && !getRefreshToken()) {
          expireSession();
          return;
        }
        refreshTimer = setTimeout(renew, 15_000);
      });
    };
    refreshTimer = setTimeout(renew, delay);
  }

  async function initialize(): Promise<void> {
    if (initialization) return initialization;
    initialization = (async () => {
      window.addEventListener("auth:tokens", updateFromStorage);
      window.addEventListener("auth:expired", expireSession);
      if (getAccessToken() || getRefreshToken()) {
        try {
          const result = await apiRequest<{ account: AdminAccount }>("/auth/me");
          account.value = result.account;
          updateFromStorage();
        } catch {
          if (!getAccessToken() && !getRefreshToken()) expireSession();
        }
      }
      initialized.value = true;
    })();
    return initialization;
  }

  async function login(username: string, password: string): Promise<void> {
    const result = await apiRequest<LoginResponse>("/auth/login", {
      method: "POST",
      body: { username, password },
      authenticated: false,
    });
    saveTokens(result.tokens);
    accessToken.value = result.tokens.accessToken;
    account.value = result.account;
    scheduleRenewal();
    initialized.value = true;
  }

  async function logout(): Promise<void> {
    const refreshToken = getRefreshToken();
    try {
      if (refreshToken) {
        await apiRequest<void>("/auth/logout", {
          method: "POST",
          body: { refreshToken },
          authenticated: false,
        });
      }
    } finally {
      clearTokens();
      expireSession();
    }
  }

  onScopeDispose(() => {
    if (refreshTimer) clearTimeout(refreshTimer);
    window.removeEventListener("auth:tokens", updateFromStorage);
    window.removeEventListener("auth:expired", expireSession);
  });

  return { accessToken, account, initialized, authenticated, initialize, login, logout };
});
