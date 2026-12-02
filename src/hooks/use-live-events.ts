'use client';

import { useEffect, useRef, useState } from 'react';

import {
  subscribeLiveEvents,
  type LiveClientEvent,
} from '@/lib/live-events-client';

export function useLiveEvents(
  onEvent: (event: LiveClientEvent) => void,
  enabled = true,
): boolean {
  const callbackRef = useRef(onEvent);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    callbackRef.current = onEvent;
  });

  useEffect(() => {
    if (!enabled) return;
    return subscribeLiveEvents((event) => {
      if (event.type === 'connection') setIsConnected(event.connected);
      callbackRef.current(event);
    });
  }, [enabled]);

  return isConnected;
}
