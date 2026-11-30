import { Module } from '@nestjs/common';
import { HealthController } from './controllers/health.controller.js';
import { ReadinessService } from './services/readiness.service.js';

/** `/health` (the process answers) and `/ready` (it can serve: its database, Better Auth, Redis, storage). */
@Module({ controllers: [HealthController], providers: [ReadinessService] })
export class HealthModule {}
