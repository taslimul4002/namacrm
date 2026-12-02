import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';

import { PostgresLiveEventHub } from './live-event-hub';

class FakeClient extends EventEmitter {
  query = vi.fn(async () => ({ rows: [] }));
  release = vi.fn();
}

function asPoolClient(client: FakeClient): PoolClient {
  return client as unknown as PoolClient;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('PostgresLiveEventHub', () => {
  it('shares one dedicated LISTEN connection among subscribers', async () => {
    const client = new FakeClient();
    const connect = vi.fn(async () => asPoolClient(client));
    const hub = new PostgresLiveEventHub(connect);
    const first = vi.fn();
    const second = vi.fn();

    const unsubscribeFirst = await hub.subscribe(first);
    const unsubscribeSecond = await hub.subscribe(second);
    client.emit('notification', {
      channel: 'app_live_events',
      payload: '{"table":"messages"}',
    });

    expect(connect).toHaveBeenCalledOnce();
    expect(client.query).toHaveBeenCalledWith('LISTEN app_live_events');
    expect(first).toHaveBeenCalledWith('{"table":"messages"}');
    expect(second).toHaveBeenCalledWith('{"table":"messages"}');

    unsubscribeFirst();
    unsubscribeSecond();
    await vi.waitFor(() =>
      expect(client.query).toHaveBeenLastCalledWith('UNLISTEN app_live_events'),
    );
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('reconnects the listener and signals subscribers to refresh snapshots', async () => {
    vi.useFakeTimers();
    const first = new FakeClient();
    const second = new FakeClient();
    const connect = vi
      .fn<() => Promise<PoolClient>>()
      .mockResolvedValueOnce(asPoolClient(first))
      .mockResolvedValueOnce(asPoolClient(second));
    const hub = new PostgresLiveEventHub(connect);
    const subscriber = vi.fn();

    const unsubscribe = await hub.subscribe(subscriber);
    first.emit('error', new Error('connection lost'));
    await vi.advanceTimersByTimeAsync(1_000);

    expect(connect).toHaveBeenCalledTimes(2);
    expect(second.query).toHaveBeenCalledWith('LISTEN app_live_events');
    expect(subscriber).toHaveBeenCalledWith(null);

    unsubscribe();
    await Promise.resolve();
  });
});
