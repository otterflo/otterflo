import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity.js';
import { DesktopSignInController } from './controllers/desktop-sign-in.controller.js';
import { DesktopGrant } from './entities/desktop-grant.entity.js';
import { DesktopRateLimitService } from './services/desktop-rate-limit.service.js';
import { DesktopSignInService } from './services/desktop-sign-in.service.js';

/**
 * The desktop app's sign-in (contracts/desktop.md, "Signing in"): grants from the browser and
 * the token exchange. Its sessions work as bearer tokens through desktop/lib/desktop-bearer.ts,
 * which the Better Auth options add.
 */
@Module({
  imports: [TypeOrmModule.forFeature([DesktopGrant, User])],
  controllers: [DesktopSignInController],
  providers: [DesktopSignInService, DesktopRateLimitService],
})
export class DesktopModule {}
