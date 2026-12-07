import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { MeController } from './controllers/me.controller.js';
import { UserSettings } from './entities/user-settings.entity.js';
import { AccountSettingsService } from './services/account-settings.service.js';
import { DevicesService } from './services/devices.service.js';
import { UsersService } from './services/users.service.js';

/**
 * People: the signed-in person (`GET /v1/me`) and where they are signed in
 * (`GET /v1/me/devices`). The User entity is Better Auth's table, so AuthModule registers it
 * with TypeORM.
 */
@Module({
  // CloudModule: whether the person is one of the server's admins (`serverAdmin`).
  imports: [WorkspacesModule, CloudModule, TypeOrmModule.forFeature([UserSettings])],
  controllers: [MeController],
  // AccountSettingsService: GET and PATCH /v1/me/settings (contracts/product-api.md, "Settings · Account").
  providers: [UsersService, DevicesService, AccountSettingsService],
})
export class UsersModule {}
