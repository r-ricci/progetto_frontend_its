import path from "node:path";
import { AppError } from "./domain/errors.js";

export interface AppConfig {
  host: string;
  port: number;
  dataDirectory: string;
  accountsDatabasePath: string;
  accessTokenSecret: string;
  refreshTokenSecret: string;
  corsOrigin: string;
}

function requiredSecret(name: string): string {
  const value = process.env[name];
  if (!value || Buffer.byteLength(value, "utf8") < 32) {
    throw new AppError(500, "INTERNAL_ERROR", `${name} must be configured with at least 32 bytes.`);
  }
  return value;
}

export function loadConfig(): AppConfig {
  const storage = loadStorageConfig();
  const port = Number(process.env.API_PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new AppError(500, "INTERNAL_ERROR", "API_PORT must be a valid TCP port.");
  }
  const corsOrigin = process.env.CORS_ORIGIN ?? "http://localhost:5173";
  if (corsOrigin === "*" || corsOrigin.includes(",")) {
    throw new AppError(500, "INTERNAL_ERROR", "CORS_ORIGIN must be one explicit origin.");
  }
  try {
    if (new URL(corsOrigin).origin !== corsOrigin) {
      throw new AppError(500, "INTERNAL_ERROR", "CORS_ORIGIN must be an origin without a path.");
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(500, "INTERNAL_ERROR", "CORS_ORIGIN must be a valid origin.");
  }
  const accessTokenSecret = requiredSecret("JWT_ACCESS_SECRET");
  const refreshTokenSecret = requiredSecret("JWT_REFRESH_SECRET");
  if (accessTokenSecret === refreshTokenSecret) {
    throw new AppError(500, "INTERNAL_ERROR", "JWT access and refresh secrets must be different.");
  }
  return {
    ...storage,
    host: process.env.API_HOST ?? "127.0.0.1",
    port,
    accessTokenSecret,
    refreshTokenSecret,
    corsOrigin,
  };
}

export function loadStorageConfig(): Pick<AppConfig, "dataDirectory" | "accountsDatabasePath"> {
  const dataDirectory = path.resolve(process.env.DATA_DIRECTORY ?? "./data");
  return {
    dataDirectory,
    accountsDatabasePath: path.resolve(
      process.env.ACCOUNTS_DATABASE_PATH ?? path.join(dataDirectory, "accounts.sqlite"),
    ),
  };
}
