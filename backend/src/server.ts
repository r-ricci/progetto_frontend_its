import "reflect-metadata";
import { createServer } from "node:http";
import { loadConfig } from "./config.js";
import { initializeAccountsDatabase } from "./database/data-sources.js";
import { AppContext } from "./app-context.js";
import { AuthenticationService } from "./auth/service.js";
import { RealtimeHub } from "./realtime/hub.js";
import { createApp } from "./app.js";

async function start(): Promise<void> {
  const config = loadConfig();
  const accounts = await initializeAccountsDatabase(config.accountsDatabasePath);
  const auth = new AuthenticationService(accounts, config);
  const httpServer = createServer();
  const realtime = new RealtimeHub(httpServer, config, config.corsOrigin);
  const context = new AppContext(config, accounts, auth, realtime);
  try {
    await context.loadActiveYear();
    httpServer.on("request", createApp(context));
    await new Promise<void>((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(config.port, config.host, resolve);
    });
    console.info(`Backend listening on ${config.host}:${config.port}`);
  } catch (error) {
    await context.close();
    throw error;
  }
  const shutdown = () => {
    void context.realtime.close()
      .then(() => new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }))
      .then(() => context.closeDataSources())
      .catch((error: unknown) => {
        console.error("Server shutdown failed", error instanceof Error ? error.name : "UnknownError");
        process.exitCode = 1;
      });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Server startup failed.");
  process.exitCode = 1;
});
