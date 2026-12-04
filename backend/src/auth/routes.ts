import { Router } from "express";
import type { AppContext } from "../app-context.js";
import { requireAdmin, validateBody } from "../http/middleware.js";

export function authRouter(context: AppContext): Router {
  const router = Router();
  const protectedRoute = requireAdmin(context.auth, context.config);

  router.post("/login", validateBody("login"), async (request, response) => {
    const result = await context.auth.login(request.body.username as string, request.body.password as string);
    response.json(result);
  });

  router.post("/refresh", validateBody("refresh"), async (request, response) => {
    response.json({ tokens: await context.auth.refresh(request.body.refreshToken as string) });
  });

  router.post("/logout", validateBody("refresh"), async (request, response) => {
    await context.auth.logout(request.body.refreshToken as string);
    response.status(204).end();
  });

  router.get("/me", protectedRoute, (request, response) => {
    response.json({ account: request.admin });
  });

  return router;
}
