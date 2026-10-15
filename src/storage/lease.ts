import { randomUUID } from "node:crypto";
import type { SqlExecutor } from "./database.js";

export interface LeaseDatabase extends SqlExecutor {
  withConnection<T>(run: (client: SqlExecutor) => Promise<T>): Promise<T>;
}

export interface DatabaseLease {
  renew(): Promise<boolean>;
  release(): Promise<void>;
}

/**
 * Acquire a short-lived database lease without holding a PostgreSQL connection
 * while the caller performs network or model work.
 */
export async function acquireDatabaseLease(
  database: LeaseDatabase,
  key: string,
  ttlMs: number,
  waitMs = 0,
): Promise<DatabaseLease | undefined> {
  const owner = randomUUID();
  const deadline = Date.now() + Math.max(0, waitMs);
  while (true) {
    const acquired = await database.withConnection(async client => {
      const result = await client.query<{ owner: string }>(`
        INSERT INTO relay_leases (lease_key, owner, leased_until)
        VALUES ($1, $2, now() + ($3::double precision * interval '1 millisecond'))
        ON CONFLICT (lease_key) DO UPDATE
          SET owner = EXCLUDED.owner, leased_until = EXCLUDED.leased_until
          WHERE relay_leases.leased_until <= now()
        RETURNING owner`, [key, owner, ttlMs]);
      return result.rows[0]?.owner === owner;
    });
    if (acquired) {
      return {
        renew: async () => database.withConnection(async client => {
          const result = await client.query(
            `UPDATE relay_leases SET leased_until = now() + ($3::double precision * interval '1 millisecond')
             WHERE lease_key = $1 AND owner = $2`, [key, owner, ttlMs]);
          return Boolean(result.rowCount);
        }),
        release: async () => {
          await database.query("DELETE FROM relay_leases WHERE lease_key = $1 AND owner = $2", [key, owner]);
        },
      };
    }
    if (Date.now() >= deadline) return undefined;
    await new Promise<void>(resolve => setTimeout(resolve, Math.min(50, Math.max(1, deadline - Date.now()))));
  }
}
