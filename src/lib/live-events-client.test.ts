import { afterEach, describe, expect, it, vi } from 'vitest';

import { subscribeLiveEvents } from './live-events-client';

class FakeEventSource {
  static instances: FakeEventSource[] = [];

  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  readonly close = vi.fn();
  private readonly eventListeners = new Map<
    string,
    ((event: MessageEvent<string>) => void)[]
  >();

  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(
    type: string,
    listener: (event: MessageEvent<string>) => void,
  ) {
    const listeners = this.eventListeners.get(type) ?? [];
    listeners.push(listener);
    this.eventListeners.set(type, listeners);
  }

  emit(type: string, data = '') {
    for (const listener of this.eventListeners.get(type) ?? []) {
      listener(new MessageEvent(type, { data }));
    }
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeEventSource.instances = [];
});

describe('shared live event connection', () => {
  it('shares the SSE connection and requests a snapshot again after reconnect', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const firstListener = vi.fn();
    const secondListener = vi.fn();
    const unsubscribeFirst = subscribeLiveEvents(firstListener);
    const unsubscribeSecond = subscribeLiveEvents(secondListener);
    const source = FakeEventSource.instances[0];

    expect(source.url).toBe('/api/live/events');
    expect(FakeEventSource.instances).toHaveLength(1);

    source.onopen?.(new Event('open'));
    source.emit(
      'change',
      JSON.stringify({
        table: 'messages',
        operation: 'INSERT',
        id: 'message-id',
        conversationId: 'conversation-id',
      }),
    );
    source.onerror?.(new Event('error'));
    source.onopen?.(new Event('open'));

    expect(firstListener.mock.calls.filter(([event]) => event.type === 'ready'))
      .toHaveLength(2);
    expect(secondListener.mock.calls.filter(([event]) => event.type === 'ready'))
      .toHaveLength(2);
    expect(firstListener).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'change' }),
    );
    expect(firstListener).toHaveBeenCalledWith({
      type: 'connection',
      connected: false,
    });

    unsubscribeFirst();
    expect(source.close).not.toHaveBeenCalled();
    unsubscribeSecond();
    expect(source.close).toHaveBeenCalledOnce();
  });
});
