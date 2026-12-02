"use client";

import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import { subscribeLiveEvents } from "@/lib/live-events-client";
import { fetchInboxConversations } from "@/lib/inbox/api";

/**
 * Count of conversations with at least one unread inbound message for
 * the current user. Used by the sidebar to surface a green dot on the
 * Inbox nav entry when the user is elsewhere in the app.
 *
 * Refreshes from the authorized PostgreSQL inbox API after live
 * invalidations; the browser never receives row contents over the stream.
 */
export function useTotalUnread(): number {
  const { accountId } = useAuth();
  const [snapshot, setSnapshot] = useState<{
    accountId: string | null;
    total: number;
  }>({ accountId: null, total: 0 });

  useEffect(() => {
    let cancelled = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;

    const refresh = async () => {
      try {
        const conversations = await fetchInboxConversations();
        if (cancelled) return;
        setSnapshot({
          accountId,
          total: conversations.filter((conversation) => conversation.unread_count > 0)
            .length,
        });
      } catch (error) {
        if (!cancelled) {
          console.error("[inbox] unread count refresh failed", {
            name: error instanceof Error ? error.name : "UnknownError",
          });
        }
      }
    };

    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => void refresh(), 100);
    };

    const unsubscribe = accountId
      ? subscribeLiveEvents((event) => {
          if (
            event.type === "ready" ||
            event.type === "reset" ||
            (event.type === "change" &&
              event.change.table === "conversations")
          ) {
            scheduleRefresh();
          }
        })
      : undefined;
    if (accountId) void refresh();

    return () => {
      cancelled = true;
      if (refreshTimer) clearTimeout(refreshTimer);
      unsubscribe?.();
    };
  }, [accountId]);

  return accountId && snapshot.accountId === accountId ? snapshot.total : 0;
}
