import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const directory = path.join(root, "data", "test");
const names = [
  "accounts.sqlite",
  "accounts.sqlite-shm",
  "accounts.sqlite-wal",
  "academic-year-2026-2027.sqlite",
  "academic-year-2026-2027.sqlite-shm",
  "academic-year-2026-2027.sqlite-wal",
  "academic-year-2027-2028.sqlite",
  "academic-year-2027-2028.sqlite-shm",
  "academic-year-2027-2028.sqlite-wal",
];

await fs.mkdir(directory, { recursive: true });
for (const name of names) {
  await fs.rm(path.join(directory, name), { force: true });
}
console.info("Reset isolated test databases.");
