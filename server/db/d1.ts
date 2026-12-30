import type { SqlDatabase } from "./types";

type D1Statement = {
  bind: (...params: unknown[]) => D1Statement;
  first: <T>() => Promise<T | null>;
  run: () => Promise<{ meta: { changes: number } }>;
};

export type D1Binding = { prepare: (sql: string) => D1Statement };

export function createD1Database(d1: D1Binding): SqlDatabase {
  return {
    get: <T>(sql: string, ...params: unknown[]) => d1.prepare(sql).bind(...params).first<T>(),
    run: async (sql, ...params) => {
      const { meta } = await d1.prepare(sql).bind(...params).run();
      return { changes: meta.changes };
    },
  };
}
