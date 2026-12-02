"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/use-auth";

/**
 * Count of unread notifications for the current user. Used by the
 * sidebar to surface a badge on the Notifications nav entry.
 */
export function useUnreadNotifications(): number {
  const { accountId } = useAuth();
  const [count, setCount] = useState(0);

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
        setCount(body.count);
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
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadCount();
    }, 30_000);

    return () => {
      cancelled = true;
      window.removeEventListener("notifications:changed", loadCount);
      window.clearInterval(timer);
    };
  }, [accountId]);

  return accountId ? count : 0;
}
