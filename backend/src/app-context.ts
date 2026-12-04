import { DataSource } from "typeorm";
import type { AppConfig } from "./config.js";
import { AppError } from "./domain/errors.js";
import { YearRegistry } from "./database/entities.js";
import { initializeYearDatabase } from "./database/data-sources.js";
import { AuthenticationService } from "./auth/service.js";
import { RealtimeHub } from "./realtime/hub.js";

export class AppContext {
  yearDataSource: DataSource | null = null;
  activeYear: string | null = null;

  constructor(
    readonly config: AppConfig,
    readonly accountsDataSource: DataSource,
    readonly auth: AuthenticationService,
    readonly realtime: RealtimeHub,
  ) {}

  async loadActiveYear(): Promise<void> {
    const active = await this.accountsDataSource.getRepository(YearRegistry).findBy({ status: "active" });
    if (active.length > 1) {
      throw new AppError(500, "INTERNAL_ERROR", "More than one academic year is marked active.");
    }
    const record = active[0];
    if (!record) return;
    this.yearDataSource = await initializeYearDatabase(record.databasePath);
    this.activeYear = record.year;
  }

  getYearDataSource(): DataSource {
    if (!this.yearDataSource) {
      throw new AppError(503, "SERVICE_UNAVAILABLE", "No active academic year has been configured.");
    }
    return this.yearDataSource;
  }

  async replaceActiveYear(year: string, dataSource: DataSource): Promise<void> {
    const previous = this.yearDataSource;
    this.yearDataSource = dataSource;
    this.activeYear = year;
    if (previous?.isInitialized) {
      try {
        await previous.destroy();
      } catch (error) {
        console.error("Previous academic-year database connection could not be closed", error);
      }
    }
  }

  async close(): Promise<void> {
    await this.realtime.close();
    await this.closeDataSources();
  }

  async closeDataSources(): Promise<void> {
    if (this.yearDataSource?.isInitialized) await this.yearDataSource.destroy();
    if (this.accountsDataSource.isInitialized) await this.accountsDataSource.destroy();
  }
}
