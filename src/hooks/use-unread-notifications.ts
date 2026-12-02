"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { subscribeLiveEvents } from "@/lib/live-events-client";

/**
 * Count of unread notifications for the current user. Used by the
 * sidebar to surface a badge on the Notifications nav entry.
 */
export function useUnreadNotifications(): number {
  const { accountId } = useAuth();
  const [snapshot, setSnapshot] = useState<{
    accountId: string | null;
    count: number;
  }>({ accountId: null, count: 0 });

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;

    const loadCount = async () => {
      try {
        const response = await fetch("/api/notifications/unread-count", {
          cache: "no-store",
        });
        const body = (await response.json()) as { count?: unknown };
        if (
          cancelled ||
          !response.ok ||
          typeof body.count !== "number" ||
          !Number.isSafeInteger(body.count)
        ) {
          return;
        }
        setSnapshot({ accountId, count: body.count });
      } catch (error) {
        if (!cancelled) {
          console.error("[notifications] unread count failed", {
            name: error instanceof Error ? error.name : "UnknownError",
          });
        }
      }
    };

    void loadCount();
    window.addEventListener("notifications:changed", loadCount);
    const unsubscribe = subscribeLiveEvents((event) => {
      if (
        event.type === "ready" ||
        event.type === "reset" ||
        (event.type === "change" &&
          event.change.table === "notifications")
      ) {
        void loadCount();
      }
    });

    return () => {
      cancelled = true;
      window.removeEventListener("notifications:changed", loadCount);
      unsubscribe();
    };
  }, [accountId]);

  return accountId && snapshot.accountId === accountId ? snapshot.count : 0;
}
