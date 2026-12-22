import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import path from "node:path";
import fs from "node:fs/promises";
import { AdminAccount, YearRegistry } from "./database/entities.js";
import { createAcademicYearFile, initializeAccountsDatabase, initializeYearDatabase } from "./database/data-sources.js";
import { loadStorageConfig } from "./config.js";
import { makeAccount } from "./auth/service.js";
import { AppError } from "./domain/errors.js";
import { parseDate } from "./domain/time.js";
import { promptAdminCredentials } from "./cli/admin-prompts.js";
import { createLocalTestFixtures } from "./cli/test-fixtures.js";

async function bootstrapAdmins(): Promise<void> {
  const { accountsDatabasePath } = loadStorageConfig();
  const accounts = await initializeAccountsDatabase(accountsDatabasePath);
  try {
    const repository = accounts.getRepository(AdminAccount);
    if (await repository.count() !== 0) {
      throw new AppError(409, "CONFLICT", "Administrator accounts have already been initialized.");
    }
    const users: { username: string; password: string }[] = [];
    for (let index = 1; index <= 3; index += 1) {
      users.push(await promptAdminCredentials(index, users.map(({ username }) => username)));
    }
    const accountsToSave = await Promise.all(users.map(({ username, password }) => makeAccount(username, password)));
    await accounts.transaction(async (manager) => {
      if (await manager.getRepository(AdminAccount).count() !== 0) {
        throw new AppError(409, "CONFLICT", "Administrator accounts were initialized concurrently.");
      }
      await manager.getRepository(AdminAccount).insert(accountsToSave);
    });
    stdout.write("Created three administrator accounts.\n");
  } finally {
    await accounts.destroy();
  }
}

async function createFirstYear(): Promise<void> {
  const { dataDirectory, accountsDatabasePath } = loadStorageConfig();
  const accounts = await initializeAccountsDatabase(accountsDatabasePath);
  let yearDataSource: Awaited<ReturnType<typeof createAcademicYearFile>> | null = null;
  let databasePath: string | null = null;
  try {
    if (await accounts.getRepository(YearRegistry).count() !== 0) {
      throw new AppError(409, "CONFLICT", "An academic year already exists; create subsequent years through the rollover API.");
    }
    const prompt = readline.createInterface({ input: stdin, output: stdout });
    let year: string;
    let startDate: string;
    let endDate: string;
    try {
      year = (await prompt.question("Academic year (YYYY-YYYY): ")).trim();
      startDate = (await prompt.question("Start date (YYYY-MM-DD): ")).trim();
      endDate = (await prompt.question("End date (YYYY-MM-DD): ")).trim();
    } finally {
      prompt.close();
    }
    const match = /^(\d{4})-(\d{4})$/.exec(year);
    if (!match || Number(match[2]) !== Number(match[1]) + 1) {
      throw new AppError(400, "VALIDATION_ERROR", "Academic year must be consecutive years, such as 2026-2027.");
    }
    parseDate(startDate);
    parseDate(endDate);
    if (startDate > endDate || !startDate.startsWith(match[1]!) || !endDate.startsWith(match[2]!)) {
      throw new AppError(400, "VALIDATION_ERROR", "Academic-year dates do not match the selected year.");
    }
    const newDatabasePath = path.join(dataDirectory, `academic-year-${year}.sqlite`);
    databasePath = newDatabasePath;
    yearDataSource = await createAcademicYearFile(newDatabasePath, startDate, endDate);
    await accounts.transaction(async (manager) => {
      if (await manager.getRepository(YearRegistry).count() !== 0) {
        throw new AppError(409, "CONFLICT", "An academic year was created concurrently.");
      }
      await manager.getRepository(YearRegistry).insert({
        year,
        databasePath: newDatabasePath,
        status: "active",
        createdAt: new Date(),
      });
    });
    stdout.write(`Created and activated academic year ${year}.\n`);
  } catch (error) {
    if (yearDataSource?.isInitialized) await yearDataSource.destroy();
    if (databasePath) {
      for (const file of [databasePath, `${databasePath}-wal`, `${databasePath}-shm`]) {
        await fs.rm(file, { force: true });
      }
    }
    throw error;
  } finally {
    await accounts.destroy();
  }
}

async function migrateDatabases(): Promise<void> {
  const { accountsDatabasePath } = loadStorageConfig();
  const accounts = await initializeAccountsDatabase(accountsDatabasePath);
  try {
    const active = await accounts.getRepository(YearRegistry).findOneBy({ status: "active" });
    if (active) {
      const year = await initializeYearDatabase(active.databasePath);
      await year.destroy();
    }
    stdout.write("Database migrations are up to date.\n");
  } finally {
    await accounts.destroy();
  }
}

async function run(): Promise<void> {
  const command = process.argv[2];
  if (command === "bootstrap-admins") {
    await bootstrapAdmins();
    return;
  }
  if (command === "create-year") {
    await createFirstYear();
    return;
  }
  if (command === "migrate") {
    await migrateDatabases();
    return;
  }
  if (command === "test-fixtures") {
    await createLocalTestFixtures();
    return;
  }
  throw new AppError(400, "VALIDATION_ERROR", "Use bootstrap-admins, create-year, migrate, or test-fixtures.");
}

run().catch((error: unknown) => {
  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error("Command failed.");
  }
  process.exitCode = 1;
});
