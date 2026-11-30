import { SwaggerModule } from '@nestjs/swagger';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/lib/env.js';
import { setupOpenApi } from '../openapi.js';

describe('setupOpenApi', () => {
  afterEach(() => vi.restoreAllMocks());

  it('serves no /docs in production', () => {
    const setup = vi.spyOn(SwaggerModule, 'setup');
    const create = vi.spyOn(SwaggerModule, 'createDocument');
    setupOpenApi({} as never, { NODE_ENV: 'production' } as Env);
    expect(create).not.toHaveBeenCalled();
    expect(setup).not.toHaveBeenCalled();
  });
});
