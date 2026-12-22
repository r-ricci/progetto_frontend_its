import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function runNode(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, script)], {
      cwd: root,
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${script} failed (${signal ?? `exit code ${code}`}).`));
    });
  });
}

function runPlaywright() {
  return new Promise((resolve, reject) => {
    const executable = process.platform === "win32" ? "npx.cmd" : "npx";
    const child = spawn(executable, ["playwright", "test"], {
      cwd: root,
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      resolve({ code: code ?? 1, signal });
    });
  });
}

let exitCode = 0;
try {
  await runNode("scripts/reset-test.mjs");
  const result = await runPlaywright();
  exitCode = result.code;
} catch (error) {
  console.error(error instanceof Error ? error.message : "End-to-end tests failed.");
  exitCode = 1;
} finally {
  await runNode("scripts/reset-test.mjs").catch((error) => {
    console.error(error instanceof Error ? error.message : "Test reset failed.");
    exitCode = 1;
  });
}
process.exitCode = exitCode;
