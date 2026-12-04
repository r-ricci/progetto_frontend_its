import fs from "node:fs/promises";
import sqlite3 from "sqlite3";

export async function createSqliteBackup(sourcePath: string, destinationPath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let source: sqlite3.Database;
    try {
      source = new sqlite3.Database(sourcePath, sqlite3.OPEN_READONLY, (openError) => {
        if (openError) {
          reject(openError);
          return;
        }
        const backupSource = source as sqlite3.Database & {
          backup(fileName: string): {
            step(pages: number, callback: (error: Error | null) => void): unknown;
            finish(callback: (error: Error | null) => void): unknown;
          };
        };
        const backup = backupSource.backup(destinationPath);
        backup.step(-1, (backupError) => {
          const closeSource = () => source.close((closeError) => {
            if (backupError) reject(backupError);
            else if (closeError) reject(closeError);
            else resolve();
          });
          if (backupError) backup.finish(() => closeSource());
          else closeSource();
        });
      });
    } catch (error) {
      reject(error);
    }
  });
  await fs.chmod(destinationPath, 0o600);
}
