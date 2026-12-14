import type { Tokens } from "../types";
import { clearTokens, getAccessToken, getRefreshToken, saveTokens, tokenExpiresAt } from "./token-storage";

const configuredBase = import.meta.env.VITE_API_BASE_URL?.trim();
export const apiBase = (configuredBase || "/api/v1").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  revision?: number;
  authenticated?: boolean;
  responseType?: "json" | "blob";
  signal?: AbortSignal;
}

let refreshInFlight: Promise<string | null> | null = null;

async function renewAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    clearTokens();
    return null;
  }
  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${apiBase}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) {
        if (response.status === 401) {
          clearTokens();
          return null;
        }
        throw await parseError(response);
      }
      const result = await response.json() as { tokens: Tokens };
      if (getRefreshToken() !== refreshToken) return null;
      saveTokens(result.tokens);
      return result.tokens.accessToken;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

async function currentAccessToken(): Promise<string | null> {
  const token = getAccessToken();
  const expiresAt = tokenExpiresAt(token);
  if (token && expiresAt && expiresAt > Date.now() + 60_000) return token;
  return renewAccessToken();
}

async function parseError(response: Response): Promise<ApiError> {
  const result = await response.json().catch(() => null) as
    | { error?: { code?: string; message?: string; details?: unknown } }
    | null;
  const code = result?.error?.code ?? "REQUEST_FAILED";
  const localizedMessage = code === "UNAUTHORIZED"
    ? "Credenziali non corrette o sessione scaduta. Accedi di nuovo."
    : code === "FORBIDDEN"
      ? "Non hai i permessi necessari per questa operazione."
      : code === "NOT_FOUND"
        ? "La risorsa richiesta non è disponibile."
        : code === "PRECONDITION_FAILED" && response.status === 412
          ? "I dati sono stati modificati da un altro amministratore. Aggiorna e riprova."
          : code === "PRECONDITION_FAILED"
            ? "Aggiorna i dati prima di salvare questa modifica."
            : code === "VALIDATION_ERROR"
              ? "Alcuni dati non sono validi. Controlla i campi, le date e gli orari."
              : code === "CONFLICT"
                ? "L'operazione non è compatibile con i dati o con l'orario attuale. Aggiorna e riprova."
                : code === "SERVICE_UNAVAILABLE"
                  ? "Il servizio non è temporaneamente disponibile. Riprova."
                  : "Si è verificato un errore. Riprova.";
  return new ApiError(
    localizedMessage,
    response.status,
    code,
    result?.error?.details,
  );
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const authenticated = options.authenticated !== false;
  const method = options.method ?? "GET";
  const send = async (token: string | null): Promise<Response> => {
    const headers = new Headers();
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    if (options.revision !== undefined) headers.set("If-Match", `"${options.revision}"`);
    if (authenticated && token) headers.set("Authorization", `Bearer ${token}`);
    return fetch(`${apiBase}${path.startsWith("/") ? path : `/${path}`}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
  };

  let token = authenticated ? await currentAccessToken() : null;
  let response = await send(token);
  if (authenticated && response.status === 401) {
    token = await renewAccessToken();
    if (token) response = await send(token);
  }
  if (!response.ok) {
    if (authenticated && response.status === 401) clearTokens();
    throw await parseError(response);
  }
  if (response.status === 204) return undefined as T;
  if (options.responseType === "blob") return await response.blob() as T;
  return await response.json() as T;
}

export function webSocketUrl(): string {
  const endpoint = new URL(`${apiBase}/events`, window.location.href);
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
  return endpoint.toString();
}
