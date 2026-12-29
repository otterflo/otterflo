import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChangeEventsConsumer } from './services/change-events.consumer.js';
import { SecondLookService } from './services/second-look.service.js';
import { Activity } from './entities/activity.entity.js';
import { SearchModule } from '../search/search.module.js';
import { SeatsModule } from '../seats/seats.module.js';
import { SkillsModule } from '../skills/skills.module.js';
import { TasksModule } from '../tasks/tasks.module.js';

/**
 * The activity log, fed by storage change events. Files Home and History read it (files-home/,
 * history/). And a second look at the folders' moves in it, after an update (SecondLookService).
 */
@Module({
  imports: [TypeOrmModule.forFeature([Activity]), SeatsModule, SearchModule, TasksModule, SkillsModule],
  providers: [ChangeEventsConsumer, SecondLookService],
})
export class ActivityModule {}
