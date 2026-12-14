import "reflect-metadata";
import fs from "node:fs/promises";
import path from "node:path";
import sqlite3 from "sqlite3";
import { DataSource } from "typeorm";
import { AppError } from "../domain/errors.js";
import { accountEntities, yearEntities } from "./entities.js";
import { InitialAccounts1700000000000 } from "./migrations/1700000000000-InitialAccounts.js";
import { InitialAcademicYear1700000000001 } from "./migrations/1700000000001-InitialAcademicYear.js";

export function createAccountsDataSource(databasePath: string): DataSource {
  return new DataSource({
    type: "sqlite",
    database: databasePath,
    entities: accountEntities,
    migrations: [InitialAccounts1700000000000],
    migrationsTableName: "accounts_migrations",
    synchronize: false,
    logging: false,
  });
}

export function createYearDataSource(databasePath: string, readOnly = false): DataSource {
  return new DataSource({
    type: "sqlite",
    database: databasePath,
    ...(readOnly ? { flags: sqlite3.OPEN_READONLY } : {}),
    entities: yearEntities,
    migrations: [InitialAcademicYear1700000000001],
    migrationsTableName: "academic_year_migrations",
    synchronize: false,
    logging: false,
  });
}

export async function initializeReadOnlyYearDatabase(databasePath: string): Promise<DataSource> {
  let file: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    file = await fs.lstat(databasePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new AppError(503, "SERVICE_UNAVAILABLE", "Archived academic-year database is unavailable.");
    }
    throw error;
  }
  if (file.isSymbolicLink() || !file.isFile()) {
    throw new AppError(409, "CONFLICT", "Academic-year database is not a regular file.");
  }
  const dataSource = createYearDataSource(databasePath, true);
  try {
    await dataSource.initialize();
    await dataSource.query("PRAGMA query_only = ON");
    return dataSource;
  } catch (error) {
    if (dataSource.isInitialized) await dataSource.destroy();
    throw error;
  }
}

async function configureSqlite(dataSource: DataSource): Promise<void> {
  await dataSource.query("PRAGMA foreign_keys = ON");
  await dataSource.query("PRAGMA busy_timeout = 5000");
  await dataSource.query("PRAGMA journal_mode = WAL");
}

export async function initializeAccountsDatabase(databasePath: string): Promise<DataSource> {
  await fs.mkdir(path.dirname(databasePath), { recursive: true, mode: 0o700 });
  const dataSource = createAccountsDataSource(databasePath);
  try {
    await dataSource.initialize();
    await configureSqlite(dataSource);
    await dataSource.runMigrations();
    await fs.chmod(databasePath, 0o600);
    return dataSource;
  } catch (error) {
    if (dataSource.isInitialized) await dataSource.destroy();
    throw error;
  }
}

export async function initializeYearDatabase(databasePath: string): Promise<DataSource> {
  await fs.mkdir(path.dirname(databasePath), { recursive: true, mode: 0o700 });
  const dataSource = createYearDataSource(databasePath);
  try {
    await dataSource.initialize();
    await configureSqlite(dataSource);
    await dataSource.runMigrations();
    await fs.chmod(databasePath, 0o600);
    return dataSource;
  } catch (error) {
    if (dataSource.isInitialized) await dataSource.destroy();
    throw error;
  }
}

export async function createAcademicYearFile(
  databasePath: string,
  startDate: string,
  endDate: string,
): Promise<DataSource> {
  try {
    await fs.access(databasePath);
    throw new AppError(409, "CONFLICT", "The academic-year database file already exists.");
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
  let dataSource: DataSource | null = null;
  try {
    dataSource = await initializeYearDatabase(databasePath);
    await dataSource.getRepository("SchoolYearSettings").insert({
      id: 1,
      startDate,
      endDate,
      timetableCompleted: false,
      timetableQuickEdit: false,
      revision: 1,
    });
    return dataSource;
  } catch (error) {
    if (dataSource?.isInitialized) await dataSource.destroy();
    for (const file of [databasePath, `${databasePath}-wal`, `${databasePath}-shm`]) {
      await fs.rm(file, { force: true });
    }
    throw error;
  }
}
