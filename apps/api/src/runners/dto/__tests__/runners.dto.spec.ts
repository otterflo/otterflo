import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { UpdateRunnerDto } from '../runners.dto.js';

const problems = async (body: Record<string, unknown>) => (await validate(plainToInstance(UpdateRunnerDto, body), { whitelist: true, forbidNonWhitelisted: true })).map((error) => error.property);

describe('PATCH /v1/runners/:runnerId', () => {
  it("takes a Mac's keepAwake, one of its four values", async () => {
    for (const keepAwake of ['running_on_power', 'running', 'on_power', 'never']) expect(await problems({ keepAwake })).toEqual([]);
    expect(await problems({ keepAwake: 'sometimes' })).toEqual(['keepAwake']);
    expect(await problems({ keepAwake: true })).toEqual(['keepAwake']);
  });

  it('still takes a name, whenAway and members', async () => {
    expect(await problems({ name: 'Studio Mac', whenAway: 'wait', members: true })).toEqual([]);
    expect(await problems({ members: 'yes' })).toEqual(['members']);
  });
});
