import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChangeEventsConsumer } from './services/change-events.consumer.js';
import { Activity } from './entities/activity.entity.js';
import { SeatsModule } from '../seats/seats.module.js';

/** The activity log, fed by storage change events. No endpoint yet; the UI will read it later. */
@Module({
  imports: [TypeOrmModule.forFeature([Activity]), SeatsModule],
  providers: [ChangeEventsConsumer],
})
export class ActivityModule {}
