import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/lib/env.js';
import { iamAuthOf } from './lib/database-connection.js';
import { buildDataSourceOptions } from './lib/database.config.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ENV],
      useFactory: (env: Env) => ({
        ...buildDataSourceOptions(env.DATABASE_URL, iamAuthOf(env)),
        // Entities are registered by each module's TypeOrmModule.forFeature().
        autoLoadEntities: true,
      }),
    }),
  ],
})
export class DatabaseModule {}
