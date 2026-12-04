import express, { type Express, type NextFunction, type Request, type Response } from "express";
import type { AppContext } from "./app-context.js";
import { authRouter } from "./auth/routes.js";
import { errorHandler } from "./http/middleware.js";
import { resourceRouter } from "./resources/routes.js";

export function createApp(context: AppContext): Express {
  const app = express();
  let requestTail = Promise.resolve();
  app.disable("x-powered-by");
  app.use((request: Request, response: Response, next: NextFunction) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "no-store");
    const origin = request.header("origin");
    if (origin && origin !== context.config.corsOrigin) {
      response.status(403).json({ error: { code: "FORBIDDEN", message: "Origin is not allowed." } });
      return;
    }
    if (origin) {
      response.setHeader("Access-Control-Allow-Origin", context.config.corsOrigin);
      response.setHeader("Vary", "Origin");
      response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, If-Match");
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    }
    if (request.method === "OPTIONS") {
      response.status(204).end();
      return;
    }
    next();
  });
  app.use("/api/v1", (request, response, next) => {
    const previous = requestTail;
    let release!: () => void;
    requestTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    void previous.then(() => {
      let completed = false;
      const finish = () => {
        if (completed) return;
        completed = true;
        release();
      };
      response.once("finish", finish);
      next();
    });
  });
  app.use(express.json({ limit: "256kb", strict: true }));
  app.get("/health", (_request, response) => response.json({ status: "ok" }));
  app.use("/api/v1/auth", authRouter(context));
  app.use("/api/v1", resourceRouter(context));
  app.use((_request, response) => {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found." } });
  });
  app.use(errorHandler);
  return app;
}
