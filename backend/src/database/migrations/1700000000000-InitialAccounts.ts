import type { MigrationInterface, QueryRunner } from "typeorm";

export class InitialAccounts1700000000000 implements MigrationInterface {
  name = "InitialAccounts1700000000000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE admin_accounts (
        id varchar(36) PRIMARY KEY NOT NULL,
        username varchar(80) NOT NULL UNIQUE,
        passwordHash varchar(255) NOT NULL,
        createdAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query(`
      CREATE TABLE refresh_sessions (
        id varchar(36) PRIMARY KEY NOT NULL,
        accountId varchar(36) NOT NULL REFERENCES admin_accounts(id) ON DELETE CASCADE,
        tokenHash varchar(64) NOT NULL UNIQUE,
        expiresAt datetime NOT NULL,
        createdAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_refresh_sessions_account ON refresh_sessions(accountId)");
    await queryRunner.query("CREATE INDEX IDX_refresh_sessions_expiry ON refresh_sessions(expiresAt)");
    await queryRunner.query(`
      CREATE TABLE year_registry (
        year varchar(9) PRIMARY KEY NOT NULL,
        databasePath varchar(1024) NOT NULL UNIQUE,
        status varchar(16) NOT NULL CHECK (status IN ('active', 'archived')),
        createdAt datetime NOT NULL DEFAULT (datetime('now'))
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_year_registry_status ON year_registry(status)");
    await queryRunner.query("CREATE UNIQUE INDEX IDX_year_registry_single_active ON year_registry(status) WHERE status = 'active'");
    await queryRunner.query(`
      CREATE TABLE admin_operations (
        id varchar(36) PRIMARY KEY NOT NULL,
        kind varchar(40) NOT NULL CHECK (kind IN ('complete-timetable', 'delete-year-database')),
        targetYear varchar(9) NOT NULL,
        confirmedBy varchar(36) NOT NULL REFERENCES admin_accounts(id),
        createdAt datetime NOT NULL DEFAULT (datetime('now')),
        UNIQUE (kind, targetYear, confirmedBy)
      )
    `);
    await queryRunner.query("CREATE INDEX IDX_admin_operations_target ON admin_operations(kind, targetYear)");
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE admin_operations");
    await queryRunner.query("DROP TABLE year_registry");
    await queryRunner.query("DROP TABLE refresh_sessions");
    await queryRunner.query("DROP TABLE admin_accounts");
  }
}
