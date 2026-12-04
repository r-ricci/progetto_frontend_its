import { createHash, randomUUID } from "node:crypto";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { AppError } from "../domain/errors.js";

const ACCESS_LIFETIME_SECONDS = 10 * 60;
const REFRESH_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const ISSUER = "music-school-timetable";
const AUDIENCE = "music-school-timetable-admin";

export interface TokenConfig {
  accessTokenSecret: string;
  refreshTokenSecret: string;
}

export interface AuthClaims extends JwtPayload {
  sub: string;
  type: "access" | "refresh";
  jti?: string;
}

export interface RefreshClaims extends AuthClaims {
  type: "refresh";
  jti: string;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  accessExpiresIn: number;
  refreshExpiresIn: number;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function issueTokens(accountId: string, sessionId: string, config: TokenConfig): IssuedTokens {
  return {
    accessToken: jwt.sign({ type: "access" }, config.accessTokenSecret, {
      algorithm: "HS256",
      subject: accountId,
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: ACCESS_LIFETIME_SECONDS,
    }),
    refreshToken: jwt.sign({ type: "refresh" }, config.refreshTokenSecret, {
      algorithm: "HS256",
      subject: accountId,
      jwtid: sessionId,
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: REFRESH_LIFETIME_SECONDS,
    }),
    accessExpiresIn: ACCESS_LIFETIME_SECONDS,
    refreshExpiresIn: REFRESH_LIFETIME_SECONDS,
  };
}

function claimsFrom(value: string | JwtPayload): AuthClaims {
  if (typeof value === "string" || typeof value.sub !== "string" || (value.type !== "access" && value.type !== "refresh")) {
    throw new AppError(401, "UNAUTHORIZED", "Token is invalid.");
  }
  return value as AuthClaims;
}

export function verifyAccessToken(token: string, config: TokenConfig): AuthClaims {
  try {
    const claims = claimsFrom(jwt.verify(token, config.accessTokenSecret, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
    }));
    if (claims.type !== "access") {
      throw new AppError(401, "UNAUTHORIZED", "Access token is required.");
    }
    return claims;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(401, "UNAUTHORIZED", "Access token is invalid or expired.");
  }
}

export function verifyRefreshToken(token: string, config: TokenConfig): RefreshClaims {
  try {
    const claims = claimsFrom(jwt.verify(token, config.refreshTokenSecret, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
    }));
    if (claims.type !== "refresh" || typeof claims.jti !== "string") {
      throw new AppError(401, "UNAUTHORIZED", "Refresh token is invalid.");
    }
    return claims as RefreshClaims;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(401, "UNAUTHORIZED", "Refresh token is invalid or expired.");
  }
}

export function newSessionId(): string {
  return randomUUID();
}

export function refreshExpiresAt(): Date {
  return new Date(Date.now() + REFRESH_LIFETIME_SECONDS * 1000);
}
