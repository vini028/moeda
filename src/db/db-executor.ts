import { NodePgDatabase } from 'drizzle-orm/node-postgres';

/**
 * Either the root Drizzle database or an open transaction. Repositories accept
 * it so a whole business operation can share one atomic transaction.
 */
export type DbExecutor =
  | NodePgDatabase
  | Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];
