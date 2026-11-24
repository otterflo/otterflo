import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ApproveAccessRequestDto, CreateAccessRequestDto, DenyAccessRequestDto } from '../access-requests.dto.js';

const problems = (cls: new () => object, body: Record<string, unknown>) =>
  validateSync(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true }).flatMap((error) => Object.values(error.constraints ?? {}));

describe('access request bodies', () => {
  it('take view or reply, and an optional short note', () => {
    expect(problems(CreateAccessRequestDto, { access: 'view' })).toEqual([]);
    expect(problems(CreateAccessRequestDto, { access: 'reply', note: 'Picking up the Q4 review.' })).toEqual([]);
    expect(problems(CreateAccessRequestDto, { access: 'owner' })).not.toEqual([]);
    expect(problems(CreateAccessRequestDto, {})).not.toEqual([]);
  });

  it('trim the note before checking it, so 280 characters fit with spaces around them', () => {
    const dto = plainToInstance(CreateAccessRequestDto, { access: 'view', note: `  ${'a'.repeat(280)}  ` });
    expect(validateSync(dto)).toEqual([]);
    expect(dto.note).toBe('a'.repeat(280));
    expect(problems(CreateAccessRequestDto, { access: 'view', note: 'a'.repeat(281) })).not.toEqual([]);
  });

  it('refuse notes with newlines, control characters or bidirectional controls', () => {
    for (const note of ['line one\nline two', 'tab\there', 'bell\u0007', 'escape\u001b[31m', 'flip‮it', 'isolate⁦x⁩']) {
      expect(problems(CreateAccessRequestDto, { access: 'view', note })).toEqual([
        'note must be one line of plain text: no newlines, tabs, control characters or bidirectional controls',
      ]);
      expect(problems(DenyAccessRequestDto, { note })).not.toEqual([]);
    }
  });

  it('take an approval with or without an access', () => {
    expect(problems(ApproveAccessRequestDto, {})).toEqual([]);
    expect(problems(ApproveAccessRequestDto, { access: 'view' })).toEqual([]);
    expect(problems(ApproveAccessRequestDto, { access: 'admin' })).not.toEqual([]);
  });
});
