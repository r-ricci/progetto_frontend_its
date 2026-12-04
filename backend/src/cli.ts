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

async function promptHidden(label: string): Promise<string> {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    throw new AppError(500, "INTERNAL_ERROR", "Password setup requires an interactive terminal.");
  }
  stdout.write(label);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.removeListener("data", onData);
    };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("Credential setup cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
        } else if (character >= " ") {
          value += character;
        }
      }
    };
    stdin.on("data", onData);
  });
}

async function promptVisible(label: string): Promise<string> {
  const prompt = readline.createInterface({ input: stdin, output: stdout });
  try {
    return await prompt.question(label);
  } finally {
    prompt.close();
  }
}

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
      const username = (await promptVisible(`Administrator ${index} username: `)).trim().toLowerCase();
      if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) {
        throw new AppError(400, "VALIDATION_ERROR", "Usernames must be 3-80 letters, digits, dots, underscores, or hyphens.");
      }
      const password = await promptHidden(`Administrator ${index} password (12+ characters): `);
      const confirmation = await promptHidden("Confirm password: ");
      if (password !== confirmation) {
        throw new AppError(400, "VALIDATION_ERROR", "The passwords did not match.");
      }
      users.push({ username, password });
    }
    if (new Set(users.map(({ username }) => username.toLocaleLowerCase("en-US"))).size !== 3) {
      throw new AppError(400, "VALIDATION_ERROR", "Administrator usernames must be distinct.");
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
  throw new AppError(400, "VALIDATION_ERROR", "Use bootstrap-admins, create-year, or migrate.");
}

run().catch((error: unknown) => {
  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error("Command failed.");
  }
  process.exitCode = 1;
});
