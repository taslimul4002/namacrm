import { getAppPool } from './app-pool';
import {
  PostgresLiveEventHub,
  type LiveNotificationHandler,
} from './live-event-hub';

const hub = new PostgresLiveEventHub(() => getAppPool().connect());

export function subscribeToLiveEvents(
  handler: LiveNotificationHandler,
): Promise<() => void> {
  return hub.subscribe(handler);
}
