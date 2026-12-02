'use client';

import { isLiveChange, type LiveChange } from './live-events';

export type LiveClientEvent =
  | { type: 'connection'; connected: boolean }
  | { type: 'ready' | 'reset' }
  | { type: 'change'; change: LiveChange };

type Listener = (event: LiveClientEvent) => void;

const listeners = new Set<Listener>();
let source: EventSource | null = null;
let connected = false;

function publish(event: LiveClientEvent): void {
  for (const listener of listeners) listener(event);
}

function start(): void {
  if (source) return;
  if (typeof EventSource === 'undefined') {
    console.error('[live-events] EventSource is unavailable in this browser');
    return;
  }

  source = new EventSource('/api/live/events');
  source.onopen = () => {
    connected = true;
    publish({ type: 'connection', connected: true });
    publish({ type: 'ready' });
  };
  source.onerror = () => {
    if (!connected) return;
    connected = false;
    publish({ type: 'connection', connected: false });
  };
  source.addEventListener('change', (event) => {
    try {
      const change: unknown = JSON.parse((event as MessageEvent<string>).data);
      if (isLiveChange(change)) publish({ type: 'change', change });
    } catch (error) {
      console.error('[live-events] invalid server event', {
        name: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  });
  source.addEventListener('reset', () => publish({ type: 'reset' }));
}

export function subscribeLiveEvents(listener: Listener): () => void {
  listeners.add(listener);
  if (connected) listener({ type: 'connection', connected: true });
  start();

  return () => {
    listeners.delete(listener);
    if (listeners.size !== 0 || !source) return;
    source.close();
    source = null;
    connected = false;
  };
}
