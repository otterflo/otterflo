import { SetMetadata } from '@nestjs/common';

export const ALLOWED_WHILE_SUSPENDED = 'otterflo:allowed-while-suspended';

/**
 * A change that still goes through while its workspace is suspended (contracts/product-api.md,
 * "Suspended workspaces"): sync, stopping a run, a read sent as a POST, and taking access away
 * (a member leaving or removed, a key revoked, an account or agent disconnected).
 */
export const AllowedWhileSuspended = () => SetMetadata(ALLOWED_WHILE_SUSPENDED, true);
