import { Module } from '@nestjs/common';
import { MailCapsService } from './services/mail-caps.service.js';
import { MailService } from './services/mail.service.js';

@Module({
  providers: [MailService, MailCapsService],
  exports: [MailService, MailCapsService],
})
export class MailModule {}
