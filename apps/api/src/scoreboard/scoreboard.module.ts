import { Module } from '@nestjs/common';
import { CloudModule } from '../cloud/cloud.module.js';
import { ServerScoreboardController } from './controllers/server-scoreboard.controller.js';
import { ScoreboardService } from './services/scoreboard.service.js';

/**
 * The alpha's scoreboard for the people who run the deployment (contracts/product-api.md, "Scoreboard (server
 * admins)"). Read only. CloudModule says who the server's admins are.
 */
@Module({
  imports: [CloudModule],
  controllers: [ServerScoreboardController],
  providers: [ScoreboardService],
})
export class ScoreboardModule {}
