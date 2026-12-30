export type SqlValue = string | number | null;

/** The little that plans need from SQLite, so it can be a local file or Cloudflare D1. */
export type SqlDatabase = {
  get: <T>(sql: string, ...params: SqlValue[]) => Promise<T | null>;
  run: (sql: string, ...params: SqlValue[]) => Promise<{ changes: number }>;
};
