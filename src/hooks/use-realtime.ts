"use client";

import { useEffect, useRef } from "react";

import type { LiveChange } from "@/lib/live-events";
import { useLiveEvents } from "@/hooks/use-live-events";

interface UseRealtimeOptions {
  onChange?: (event: LiveChange) => void;
  onReconnect?: () => void;
  enabled?: boolean;
}

export function useRealtime({
  onChange,
  onReconnect,
  enabled = true,
}: UseRealtimeOptions) {
  const onChangeRef = useRef(onChange);
  const onReconnectRef = useRef(onReconnect);
  useEffect(() => {
    onChangeRef.current = onChange;
    onReconnectRef.current = onReconnect;
  });

  const isConnected = useLiveEvents((event) => {
    if (event.type === "change") onChangeRef.current?.(event.change);
    if (event.type === "ready" || event.type === "reset") {
      onReconnectRef.current?.();
    }
  }, enabled);

  return { isConnected };
}
