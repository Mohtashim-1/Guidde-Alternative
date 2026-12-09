import postgres from "postgres";
import { env } from "./env";

// One pool per server process (survives Next dev hot reloads).
const g = globalThis as unknown as { __sql?: postgres.Sql };

export const sql: postgres.Sql =
  g.__sql ??
  (g.__sql = postgres(env.databaseUrl, {
    max: 10,
    idle_timeout: 30,
    onnotice: () => {},
    transform: { undefined: null },
  }));
