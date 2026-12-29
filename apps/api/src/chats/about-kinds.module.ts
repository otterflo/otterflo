import { Module } from '@nestjs/common';
import { AboutKindsService } from './services/about-kinds.service.js';

/**
 * What a message can be about (contracts/product-api.md, "What a message is about"), on its own: the
 * modules that own a kind import it to register their rules, the chats and runs modules to use them.
 */
@Module({ providers: [AboutKindsService], exports: [AboutKindsService] })
export class AboutKindsModule {}
