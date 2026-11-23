import { Module } from '@nestjs/common';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { MeController } from './controllers/me.controller.js';
import { DevicesService } from './services/devices.service.js';
import { UsersService } from './services/users.service.js';

/**
 * People: the signed-in person (`GET /v1/me`) and where they are signed in
 * (`GET /v1/me/devices`). The User entity is Better Auth's table, so AuthModule registers it
 * with TypeORM.
 */
@Module({
  imports: [WorkspacesModule],
  controllers: [MeController],
  providers: [UsersService, DevicesService],
})
export class UsersModule {}
