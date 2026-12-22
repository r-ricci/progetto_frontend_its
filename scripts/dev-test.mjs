import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = path.join(root, "data", "test");
const accountsDatabasePath = path.join(dataDirectory, "accounts.sqlite");

function portFromEnvironment(name, fallback) {
  const port = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be a valid TCP port.`);
  }
  return port;
}

function runSetup(environment) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.join(root, "dist", "backend", "src", "cli.js"), "test-fixtures"],
      { cwd: root, env: environment, stdio: "inherit" },
    );
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Test fixture setup failed (${signal ?? `exit code ${code}`}).`));
    });
  });
}

async function main() {
  const apiPort = portFromEnvironment("TEST_API_PORT", 3001);
  const webPort = portFromEnvironment("TEST_WEB_PORT", 5174);
  const environment = {
    ...process.env,
    NODE_ENV: "test",
    DATA_DIRECTORY: dataDirectory,
    ACCOUNTS_DATABASE_PATH: accountsDatabasePath,
    JWT_ACCESS_SECRET: "local-test-access-secret-not-for-production-2026",
    JWT_REFRESH_SECRET: "local-test-refresh-secret-not-for-production-2026",
    API_HOST: "127.0.0.1",
    API_PORT: String(apiPort),
    CORS_ORIGIN: `http://localhost:${webPort}`,
    VITE_API_BASE_URL: "",
    VITE_DEV_API_TARGET: `http://127.0.0.1:${apiPort}`,
  };

  await runSetup(environment);
  if (process.argv[2] === "setup") return;

  const children = [
    spawn(process.execPath, [path.join(root, "dist", "backend", "src", "server.js")], {
      cwd: root,
      env: environment,
      stdio: "inherit",
    }),
    spawn(process.execPath, [
      path.join(root, "node_modules", "vite", "bin", "vite.js"),
      "--host",
      "localhost",
      "--port",
      String(webPort),
      "--strictPort",
      "--bypass-lock",
    ], {
      cwd: root,
      env: environment,
      stdio: "inherit",
    }),
  ];

  console.info(`Local test app: http://localhost:${webPort}`);
  let stopping = false;
  const stopChildren = (signal) => {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    }
  };
  const handleInterrupt = () => {
    process.exitCode = 130;
    stopChildren("SIGINT");
  };
  const handleTermination = () => {
    process.exitCode = 143;
    stopChildren("SIGTERM");
  };
  process.once("SIGINT", handleInterrupt);
  process.once("SIGTERM", handleTermination);

  await Promise.all(children.map((child) => new Promise((resolve) => {
    child.once("error", (error) => {
      console.error("Could not start a development service:", error.message);
      process.exitCode = 1;
      stopChildren("SIGTERM");
      resolve();
    });
    child.once("exit", (code, signal) => {
      if (!stopping) {
        process.exitCode = code ?? 1;
        if (signal) process.exitCode = 1;
        stopChildren("SIGTERM");
      }
      resolve();
    });
  })));
  process.removeListener("SIGINT", handleInterrupt);
  process.removeListener("SIGTERM", handleTermination);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Local test app failed to start.");
  process.exitCode = 1;
});
