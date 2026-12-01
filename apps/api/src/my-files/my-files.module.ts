import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PersonRoot } from './entities/person-root.entity.js';
import { MyFilesService } from './services/my-files.service.js';

/** Each person's My files (contracts/product-api.md, "My files and From chats"). */
@Module({
  imports: [TypeOrmModule.forFeature([PersonRoot])],
  providers: [MyFilesService],
  exports: [MyFilesService],
})
export class MyFilesModule {}
