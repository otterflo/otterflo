import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudModule } from '../cloud/cloud.module.js';
import { ServerSignupsController } from './controllers/server-signups.controller.js';
import { SignupAllowlistEntry } from './entities/signup-allowlist-entry.entity.js';
import { SignupAllowlistService } from './services/signup-allowlist.service.js';

/**
 * Who may sign up (contracts/product-api.md, "Sign-ups"): the list server admins keep for
 * SIGNUP_MODE=invite. The gate itself is Better Auth's (AuthModule's SIGNUP_GATE); CloudModule says
 * who the server admins are.
 */
@Module({
  imports: [TypeOrmModule.forFeature([SignupAllowlistEntry]), CloudModule],
  controllers: [ServerSignupsController],
  providers: [SignupAllowlistService],
})
export class SignupsModule {}
