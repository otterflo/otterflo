import { Global, Module } from '@nestjs/common';
import { StorageInternalClient } from './services/storage-internal.client.js';
import { StoragePublicClient } from './services/storage-public.client.js';

@Global()
@Module({
  providers: [StorageInternalClient, StoragePublicClient],
  exports: [StorageInternalClient, StoragePublicClient],
})
export class StorageModule {}
