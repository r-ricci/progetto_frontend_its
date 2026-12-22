import fs from "node:fs/promises";
import path from "node:path";
import { makeAccount } from "../auth/service.js";
import { createAcademicYearFile, initializeAccountsDatabase } from "../database/data-sources.js";
import { AdminAccount, YearRegistry } from "../database/entities.js";
import { AppError } from "../domain/errors.js";

const testYear = "2026-2027";
const testUsers = [
  { username: "test-admin-1", password: "TestSchool-2026!" },
  { username: "test-admin-2", password: "TestSchool-2026!" },
  { username: "test-admin-3", password: "TestSchool-2026!" },
];

export async function createLocalTestFixtures(): Promise<void> {
  const dataDirectory = path.resolve("data/test");
  if (
    process.env.NODE_ENV !== "test"
    || path.resolve(process.env.DATA_DIRECTORY ?? "") !== dataDirectory
    || path.resolve(process.env.ACCOUNTS_DATABASE_PATH ?? "") !== path.join(dataDirectory, "accounts.sqlite")
  ) {
    throw new AppError(400, "VALIDATION_ERROR", "Test fixtures can only be created in the isolated data/test directory.");
  }

  await fs.mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  const directoryInfo = await fs.lstat(dataDirectory);
  if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) {
    throw new AppError(409, "CONFLICT", "The isolated test data path must be a regular directory.");
  }
  const expectedFiles = new Set([
    "accounts.sqlite",
    "accounts.sqlite-shm",
    "accounts.sqlite-wal",
    `academic-year-${testYear}.sqlite`,
    `academic-year-${testYear}.sqlite-shm`,
    `academic-year-${testYear}.sqlite-wal`,
  ]);
  const entries = await fs.readdir(dataDirectory, { withFileTypes: true });
  const unexpected = entries.filter((entry) => !expectedFiles.has(entry.name) || !entry.isFile());
  if (unexpected.length > 0) {
    throw new AppError(409, "CONFLICT", "The isolated test data directory contains unexpected files.");
  }
  const hasAccounts = entries.some((entry) => entry.name === "accounts.sqlite");
  const hasYear = entries.some((entry) => entry.name === `academic-year-${testYear}.sqlite`);
  if (hasAccounts && hasYear) {
    process.stdout.write("Existing local test databases found; leaving them unchanged.\n");
    return;
  }
  if (hasAccounts || hasYear || entries.length > 0) {
    throw new AppError(409, "CONFLICT", "The local test database setup is incomplete; existing files were left unchanged.");
  }

  const accountsPath = path.join(dataDirectory, "accounts.sqlite");
  const yearPath = path.join(dataDirectory, `academic-year-${testYear}.sqlite`);
  let accounts: Awaited<ReturnType<typeof initializeAccountsDatabase>> | null = null;
  let year: Awaited<ReturnType<typeof createAcademicYearFile>> | null = null;
  let setupSucceeded = false;
  try {
    accounts = await initializeAccountsDatabase(accountsPath);
    const accountRepository = accounts.getRepository(AdminAccount);
    const yearRepository = accounts.getRepository(YearRegistry);
    if (await accountRepository.count() || await yearRepository.count()) {
      throw new AppError(409, "CONFLICT", "The isolated test database is not empty.");
    }

    const testAccounts = await Promise.all(testUsers.map(({ username, password }) => makeAccount(username, password)));
    year = await createAcademicYearFile(yearPath, "2026-09-01", "2027-06-30");
    await accounts.transaction(async (manager) => {
      await manager.getRepository(AdminAccount).insert(testAccounts);
      await manager.getRepository(YearRegistry).insert({
        year: testYear,
        databasePath: yearPath,
        status: "active",
        createdAt: new Date(),
      });
    });
    setupSucceeded = true;
    process.stdout.write(`Created three local test administrators and academic year ${testYear}.\n`);
    process.stdout.write("This year has no reference data; populate it through the web UI.\n");
  } finally {
    if (year?.isInitialized) await year.destroy();
    if (accounts?.isInitialized) await accounts.destroy();
    if (!setupSucceeded) {
      for (const file of [accountsPath, `${accountsPath}-wal`, `${accountsPath}-shm`, yearPath, `${yearPath}-wal`, `${yearPath}-shm`]) {
        await fs.rm(file, { force: true });
      }
    }
  }
}
