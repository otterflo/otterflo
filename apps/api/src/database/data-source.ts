// Entry point for the TypeORM CLI (`pnpm db:migrate`, `pnpm db:generate`).
// The CLI script preloads src/config/lib/env-files.ts (the root .env, then apps/api/.env); values
// already in the environment (Docker) win.
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { iamAuthFromEnvironment } from './lib/database-connection.js';
import { buildDataSourceOptions } from './lib/database.config.js';

// Entity files must only use relative imports, so the CLI can load them on its own.
const src = `${import.meta.dirname}/..`;

export default new DataSource({
  // IAM database auth too (DATABASE_IAM_AUTH): the migrate image signs its tokens like the API.
  ...buildDataSourceOptions(process.env.DATABASE_URL, iamAuthFromEnvironment(process.env)),
  entities: [`${src}/**/*.entity.{ts,js}`],
  migrations: [`${import.meta.dirname}/migrations/*.{ts,js}`],
});
