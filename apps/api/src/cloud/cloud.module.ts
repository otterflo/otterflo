import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudInternalController } from './controllers/cloud-internal.controller.js';
import { ServerCloudController, ServerCloudReturnController } from './controllers/server-cloud.controller.js';
import { StorageKeyController } from './controllers/storage-key.controller.js';
import { CloudLinkRequest } from './entities/cloud-link-request.entity.js';
import { CloudLink } from './entities/cloud-link.entity.js';
import { ServerIdentity } from './entities/server-identity.entity.js';
import { StorageKeyEvent } from './entities/storage-key-event.entity.js';
import { CloudEventsService } from './services/cloud-events.service.js';
import { CloudLinkService } from './services/cloud-link.service.js';
import { CloudService } from './services/cloud.service.js';
import { StorageKeyService } from './services/storage-key.service.js';

/**
 * Otterflo Cloud (contracts/cloud-services.md): the server's identity, its link (sign-in and
 * return, a pasted key, the key from the environment, hosted's service token), the base client
 * every cloud service uses (`CloudService.client`), the events reader with its handlers' registry
 * (`CloudEventsService.on`, `.onFloor`), the storage service's credentials, the storage key's
 * versions and backup for server admins, and the fake cloud.
 */
@Module({
  imports: [TypeOrmModule.forFeature([ServerIdentity, CloudLink, CloudLinkRequest, StorageKeyEvent])],
  controllers: [ServerCloudReturnController, ServerCloudController, StorageKeyController, CloudInternalController],
  providers: [CloudService, CloudLinkService, CloudEventsService, StorageKeyService],
  exports: [CloudService, CloudLinkService, CloudEventsService],
})
export class CloudModule {}
