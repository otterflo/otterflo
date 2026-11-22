import type { DataSourceOptions } from 'typeorm';
import { SnakeNamingStrategy } from './naming-strategy.js';

/**
 * Connection options shared by DatabaseModule (runtime) and data-source.ts (TypeORM CLI).
 * The API owns the `public` schema only; the storage service owns `storage`, and neither
 * queries the other's tables. Migrations run through the CLI (`pnpm db:migrate`), never on boot.
 */
export function buildDataSourceOptions(url: string | undefined): DataSourceOptions {
  if (!url) {
    throw new Error('DATABASE_URL is not set (see apps/api/.env.example)');
  }
  return {
    type: 'postgres',
    url,
    schema: 'public',
    // Postgres' built-in gen_random_uuid() instead of the uuid-ossp extension.
    uuidExtension: 'pgcrypto',
    // snake_case columns and readable constraint names.
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    migrationsTableName: 'migrations',
  };
}
