import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { SqlDatabase } from "./types";

export function openSqliteDatabase(dbPath: string, schemaPath: string): SqlDatabase {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(fs.readFileSync(schemaPath, "utf-8"));

  // Files created by early versions are missing these columns.
  const columns = db.prepare("PRAGMA table_info(plans)").all() as Array<{ name: string }>;
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("updated_at")) db.exec("ALTER TABLE plans ADD COLUMN updated_at INTEGER");
  if (!names.has("edit_token_hash")) db.exec("ALTER TABLE plans ADD COLUMN edit_token_hash TEXT");

  return {
    get: async <T>(sql: string, ...params: unknown[]) =>
      (db.prepare(sql).get(...params) as T | undefined) ?? null,
    run: async (sql, ...params) => ({ changes: db.prepare(sql).run(...params).changes }),
  };
}
