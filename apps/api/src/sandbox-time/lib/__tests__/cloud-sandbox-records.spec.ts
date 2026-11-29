import { describe, expect, it } from 'vitest';
import { readCloudAnswer, toCloudRecord } from '../cloud-sandbox-records.js';

const WS = '7f9960ff-e52b-4b34-ba58-cd3443f9d027';
const RUN = '318715EE-D95E-4A1A-BD51-5CCFCBC1A18C';

describe("sandbox time records, as Otterflo Cloud's billing takes them", () => {
  it('flattens the sandbox size, and keeps the minute and its ref', () => {
    const row = {
      id: 'a1',
      workspace_id: WS,
      meter: 'sandbox_seconds' as const,
      quantity: '60.000',
      dimensions: { kind: 'run', size: { vcpus: 2, memoryMb: 2048 }, provider: 'e2b', region: 'us-east-1', sessionId: 'b3e1c2a4-0000-4000-8000-000000000001', runId: RUN },
      at: new Date('2026-11-28T09:59:00.000Z'),
      ref: 'isbx_a:29765212',
    };
    expect(toCloudRecord(row)).toEqual({
      workspaceId: WS,
      meter: 'sandbox_seconds',
      quantity: 60,
      dimensions: { kind: 'run', vcpus: 2, memoryMb: 2048, provider: 'e2b', region: 'us-east-1', sessionId: 'b3e1c2a4-0000-4000-8000-000000000001', runId: RUN.toLowerCase() },
      at: '2026-11-28T09:59:00.000Z',
      ref: 'isbx_a:29765212',
    });
  });

  it('leaves out a dimension the wire would refuse, rather than the record', () => {
    const row = {
      id: 'a2',
      workspace_id: WS,
      meter: 'paused_gib_hours' as const,
      quantity: 1.5,
      dimensions: { kind: 'warm_pool', size: { vcpus: 0 }, region: 'US East (Ohio)', machineId: 'mch 1' },
      at: new Date('2026-11-28T00:00:00.000Z'),
      ref: 'isbx_a:20261128',
    };
    expect(toCloudRecord(row).dimensions).toEqual({});
  });

  it("reads the cloud's answer", () => {
    expect(readCloudAnswer({ accepted: 3, duplicates: 0 })).toEqual({ accepted: 3, duplicates: 0 });
    expect(readCloudAnswer({ accepted: '3' })).toBeNull();
    expect(readCloudAnswer(null)).toBeNull();
  });
});
