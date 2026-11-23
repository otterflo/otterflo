import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChatMember } from '../chats/entities/chat-member.entity.js';
import { Chat } from '../chats/entities/chat.entity.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { ChatReadersService } from './services/chat-readers.service.js';
import { ShareRootsService } from './services/share-roots.service.js';

/**
 * Who reads a shared chat, and which folders (share roots) its parts used, for the hidden parts
 * of contracts/chat-sharing.md. Runs and chats both build on it, so it depends on neither.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Chat, ChatMember]), TasksModule],
  providers: [ShareRootsService, ChatReadersService],
  exports: [ShareRootsService, ChatReadersService],
})
export class SharingModule {}
