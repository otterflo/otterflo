import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'otterflo:public';

/** Skips authentication for a route or controller. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
