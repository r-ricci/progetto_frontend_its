import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../src/services/api";
import { getAccessToken, getRefreshToken, saveTokens } from "../src/services/token-storage";

function tokenWithExpiry(expiresAt: number): string {
  const payload = btoa(JSON.stringify({ exp: Math.floor(expiresAt / 1000) }));
  return `header.${payload}.signature`;
}

describe("API client", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renews an expired access token before the authenticated request", async () => {
    saveTokens({ accessToken: tokenWithExpiry(Date.now() - 1000), refreshToken: "refresh-before" });
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith("/auth/refresh")) {
        expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: "refresh-before" });
        return Response.json({
          tokens: {
            accessToken: tokenWithExpiry(Date.now() + 10 * 60_000),
            refreshToken: "refresh-after",
          },
        });
      }
      expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${getAccessToken()}`);
      return Response.json([{ id: "student-1" }]);
    });
    vi.stubGlobal("fetch", fetchMock);

    const students = await apiRequest<{ id: string }[]>("/students");

    expect(students).toEqual([{ id: "student-1" }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getRefreshToken()).toBe("refresh-after");
  });

  it("sends the revision precondition and preserves structured API errors", async () => {
    saveTokens({ accessToken: tokenWithExpiry(Date.now() + 10 * 60_000), refreshToken: "refresh-valid" });
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("If-Match")).toBe('"7"');
      return Response.json(
        { error: { code: "PRECONDITION_FAILED", message: "English server message." } },
        { status: 412 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/students/student-1", {
      method: "PUT",
      revision: 7,
      body: { name: "Ada" },
    })).rejects.toMatchObject({
      status: 412,
      code: "PRECONDITION_FAILED",
      message: "I dati sono stati modificati da un altro amministratore. Aggiorna e riprova.",
    });
  });

  it("keeps refresh credentials after a temporary server failure", async () => {
    const expiredToken = tokenWithExpiry(Date.now() - 1000);
    saveTokens({ accessToken: expiredToken, refreshToken: "refresh-retry" });
    const fetchMock = vi.fn(async () => Response.json(
      { error: { code: "SERVICE_UNAVAILABLE", message: "Temporary backend error." } },
      { status: 503 },
    ));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiRequest("/students")).rejects.toMatchObject({
      status: 503,
      message: "Il servizio non è temporaneamente disponibile. Riprova.",
    });

    expect(getAccessToken()).toBe(expiredToken);
    expect(getRefreshToken()).toBe("refresh-retry");
  });
});
