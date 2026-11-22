import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { SandboxError } from '../../errors.js';
import { DockerEngine, demuxStream, dockerTarget } from '../engine.js';

function frame(stream: number, text: string): Buffer {
  const payload = Buffer.from(text);
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe('demuxStream', () => {
  it('splits stdout and stderr, across chunk boundaries', async () => {
    const stream = new PassThrough();
    const result = demuxStream(stream, 1024);
    const bytes = Buffer.concat([frame(1, 'hello '), frame(2, 'oops'), frame(1, 'world')]);
    for (let i = 0; i < bytes.length; i += 3) stream.write(bytes.subarray(i, i + 3));
    stream.end();
    const { stdout, stderr, truncated } = await result;
    expect(stdout.toString()).toBe('hello world');
    expect(stderr.toString()).toBe('oops');
    expect(truncated).toBe(false);
  });

  it('keeps at most maxBytes of each stream', async () => {
    const stream = new PassThrough();
    const result = demuxStream(stream, 5);
    stream.end(Buffer.concat([frame(1, 'abcdefgh'), frame(1, 'ijk'), frame(2, 'xy')]));
    const { stdout, stderr, truncated } = await result;
    expect(stdout.toString()).toBe('abcde');
    expect(stderr.toString()).toBe('xy');
    expect(truncated).toBe(true);
  });
});

describe('dockerTarget', () => {
  it('reads DOCKER_HOST', () => {
    expect(dockerTarget({ DOCKER_HOST: 'unix:///run/user/1000/docker.sock' })).toEqual({ socketPath: '/run/user/1000/docker.sock' });
    expect(dockerTarget({ DOCKER_HOST: 'tcp://10.0.0.5:2375' })).toEqual({ host: 'tcp://10.0.0.5:2375' });
    expect(dockerTarget({})).toEqual({ socketPath: '/var/run/docker.sock' });
  });
});

describe('DockerEngine', () => {
  it('says plainly when Docker is not there', async () => {
    const engine = new DockerEngine({ socketPath: '/nonexistent/otterflo/docker.sock' });
    expect(await engine.ping()).toBe(false);
    const error = await engine.json('GET', '/info').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SandboxError);
    expect(error).toMatchObject({ code: 'docker_unavailable' });
    expect((error as Error).message).toMatch(/Can't reach Docker at unix:\/\/\/nonexistent\/otterflo\/docker\.sock/);
  });
});
