import type { NextFunction, Request, Response } from "express";
import { verifyAccessToken, type TokenConfig } from "../auth/tokens.js";
import { AuthenticationService } from "../auth/service.js";
import { AppError } from "../domain/errors.js";
import { validatePayload } from "../validation/schemas.js";

declare global {
  namespace Express {
    interface Request {
      admin?: { id: string; username: string };
    }
  }
}

export function requireAdmin(auth: AuthenticationService, tokenConfig: TokenConfig) {
  return async (request: Request, _response: Response, next: NextFunction) => {
    try {
      const header = request.header("authorization");
      if (!header?.startsWith("Bearer ")) {
        throw new AppError(401, "UNAUTHORIZED", "A bearer access token is required.");
      }
      const claims = verifyAccessToken(header.slice(7), tokenConfig);
      const account = await auth.accountForToken(claims.sub);
      request.admin = { id: account.id, username: account.username };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function validateBody(schemaName: string) {
  return (request: Request, _response: Response, next: NextFunction) => {
    try {
      validatePayload(schemaName, request.body);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function errorHandler(error: unknown, _request: Request, response: Response, next: NextFunction): void {
  if (response.headersSent) {
    next(error);
    return;
  }
  const driverCode = typeof error === "object" && error !== null && "driverError" in error
    ? (error as { driverError?: { code?: string } }).driverError?.code
    : undefined;
  const appError = error instanceof AppError
    ? error
    : error instanceof Error && "status" in error
      && typeof (error as { status: unknown }).status === "number"
      && (error as { status: number }).status >= 400
      && (error as { status: number }).status < 500
      ? new AppError(
        (error as { status: number }).status,
        "VALIDATION_ERROR",
        (error as { status: number }).status === 413 ? "Request body is too large." : "Request could not be parsed.",
      )
    : driverCode?.startsWith("SQLITE_CONSTRAINT")
      ? new AppError(409, "CONFLICT", "The operation conflicts with stored data.")
      : driverCode === "SQLITE_BUSY" || driverCode === "SQLITE_LOCKED"
        ? new AppError(409, "CONFLICT", "Another change is in progress. Refresh the data and retry.")
        : null;
  if (!appError) {
    console.error("Unhandled request error", error instanceof Error ? error.name : "UnknownError");
    response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." } });
    return;
  }
  response.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details === undefined ? {} : { details: appError.details }),
    },
  });
}
