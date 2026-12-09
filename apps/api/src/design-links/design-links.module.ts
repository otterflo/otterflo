import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DesignModule } from '../design/design.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TokensModule } from '../tokens/tokens.module.js';
import { DesignLinksController } from './controllers/design-links.controller.js';
import { TaskDesignLink } from './entities/task-design-link.entity.js';
import { DesignLinksService } from './services/design-links.service.js';
import { ItemRefsConsumer } from './services/item-refs.consumer.js';

/**
 * Task design links (contracts/icons-and-design-links.md): a task linked to designs by ID, the
 * routes, the task tools' part (TaskDesignLinks), and ItemRefsConsumer, which keeps task design
 * links and item icons following their nodes through renames, moves and deletes (`api-item-refs`).
 */
@Module({
  imports: [TypeOrmModule.forFeature([TaskDesignLink]), TasksModule, DesignModule, TokensModule],
  controllers: [DesignLinksController],
  providers: [DesignLinksService, ItemRefsConsumer],
  exports: [DesignLinksService],
})
export class DesignLinksModule {}
