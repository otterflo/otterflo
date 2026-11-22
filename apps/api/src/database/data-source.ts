// Entry point for the TypeORM CLI (`pnpm db:migrate`, `pnpm db:generate`).
// The CLI script loads apps/api/.env with `node --env-file-if-exists`; values already in
// the environment (Docker) win.
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from './lib/database.config.js';

// Entity files must only use relative imports, so the CLI can load them on its own.
const src = `${import.meta.dirname}/..`;

export default new DataSource({
  ...buildDataSourceOptions(process.env.DATABASE_URL),
  entities: [`${src}/**/*.entity.{ts,js}`],
  migrations: [`${import.meta.dirname}/migrations/*.{ts,js}`],
});
