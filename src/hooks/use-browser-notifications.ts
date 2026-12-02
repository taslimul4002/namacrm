"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import { useLiveEvents } from "@/hooks/use-live-events";
import type { LiveClientEvent } from "@/lib/live-events-client";
import {
  DEFAULT_NOTIFICATION_LABELS,
  buildNotificationContent,
  conversationHref,
  getNotificationPermission,
  pickContactDisplayName,
  readBrowserNotifyPref,
  shouldNotifyForMessage,
  subscribeBrowserNotifyPref,
  viewedConversationFromLocation,
  type NotifiableMessage,
  type NotificationLabels,
} from "@/lib/notifications/browser-notify";

const serverSnapshot = () => false;

/**
 * The device-scoped "browser notifications" opt-in, kept in sync with
 * localStorage across this tab (settings toggle) and other tabs.
 */
export function useBrowserNotifyPref(): boolean {
  return useSyncExternalStore(
    subscribeBrowserNotifyPref,
    readBrowserNotifyPref,
    serverSnapshot,
  );
}

/**
 * Desktop notifications for new inbound customer messages. Mount ONCE
 * per signed-in dashboard tab (the dashboard shell does this via
 * <BrowserNotificationsListener />) so alerts fire on any page.
 *
 * Listens for account-scoped PostgreSQL message invalidations and loads
 * the message through the authorized inbox API. Only live INSERTs are
 * considered: a reconnect never replays old messages as desktop alerts.
 *
 * Fires only while a dashboard tab is open — there is no service worker
 * or Web Push here, so a closed browser stays quiet.
 */
export function useBrowserNotifications(): void {
  const enabled = useBrowserNotifyPref();
  const router = useRouter();
  const { accountId } = useAuth();
  const t = useTranslations("Settings.browserNotifications.labels");
  const activeRef = useRef(false);
  useEffect(() => {
    activeRef.current = enabled && !!accountId;
    return () => {
      activeRef.current = false;
    };
  }, [enabled, accountId]);

  // Translated labels, read inside the async live-event callback. Kept in
  // a ref (assigned in an effect, not during render) so a locale change
  // doesn't tear down and re-open the channel.
  const labelsRef = useRef<NotificationLabels>(DEFAULT_NOTIFICATION_LABELS);
  useEffect(() => {
    labelsRef.current = {
      fallbackTitle: t("fallbackTitle"),
      image: t("image"),
      audio: t("audio"),
      video: t("video"),
      document: t("document"),
      location: t("location"),
      template: t("template"),
    };
  });

  // Message ids already handled, for replay dedupe. Survives re-renders,
  // pruned by shouldNotifyForMessage.
  const seenRef = useRef<Map<string, number>>(new Map());

  const handleLiveEvent = async (
    event: LiveClientEvent,
  ) => {
    if (
      event.type !== "change" ||
      event.change.table !== "messages" ||
      event.change.operation !== "INSERT" ||
      !event.change.id ||
      !activeRef.current ||
      getNotificationPermission() !== "granted"
    ) {
      return;
    }

    try {
      const response = await fetch(
        `/api/crm/inbox/messages/${encodeURIComponent(event.change.id)}`,
        { cache: "no-store" },
      );
      if (!activeRef.current || response.status === 404) return;
      if (!response.ok) {
        throw new Error(`Message request failed with HTTP ${response.status}`);
      }
      const body = (await response.json()) as {
        message?: NotifiableMessage;
        contact?: {
          name?: string | null;
          wa_username?: string | null;
          phone?: string | null;
        };
      };
      const message = body.message;
      if (!message) throw new Error("Message response was incomplete");

      const shouldNotify = shouldNotifyForMessage(message, {
        documentVisible: document.visibilityState === "visible",
        viewingConversationId: viewedConversationFromLocation(
          window.location.pathname,
          window.location.search,
        ),
        seen: seenRef.current,
      });
      if (!shouldNotify) return;

      const { title, body: notificationBody } = buildNotificationContent(
        message,
        pickContactDisplayName(body.contact),
        labelsRef.current,
      );
      const notification = new Notification(title, {
        body: notificationBody,
        tag: message.conversation_id,
        icon: "/icon",
      });
      notification.onclick = () => {
        window.focus();
        router.push(conversationHref(message.conversation_id));
        notification.close();
      };
    } catch (error) {
      if (activeRef.current) {
        console.error("[useBrowserNotifications] message alert failed:", {
          name: error instanceof Error ? error.name : "UnknownError",
        });
      }
    }
  };

  useLiveEvents(handleLiveEvent, enabled && !!accountId);
}
