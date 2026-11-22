import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { MeController } from './controllers/me.controller.js';
import { UsersService } from './services/users.service.js';

/**
 * People: the signed-in person (`GET /v1/me`). The User entity is Better Auth's table, so
 * AuthModule registers it with TypeORM.
 */
@Module({
  imports: [WorkspacesModule],
  controllers: [MeController],
  providers: [UsersService],
})
export class UsersModule {}
