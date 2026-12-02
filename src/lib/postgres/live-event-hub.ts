import type { PoolClient } from 'pg';

const CHANNEL = 'app_live_events';
const INITIAL_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

export type LiveNotificationHandler = (payload: string | null) => void;

export class PostgresLiveEventHub {
  private readonly handlers = new Set<LiveNotificationHandler>();
  private client: PoolClient | null = null;
  private connecting: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  private stopping = false;

  constructor(private readonly connect: () => Promise<PoolClient>) {}

  async subscribe(handler: LiveNotificationHandler): Promise<() => void> {
    this.handlers.add(handler);
    this.stopping = false;
    try {
      await this.ensureConnected();
    } catch (error) {
      this.handlers.delete(handler);
      throw error;
    }

    return () => {
      this.handlers.delete(handler);
      if (this.handlers.size === 0) void this.stop();
    };
  }

  private ensureConnected(): Promise<void> {
    if (this.client) return Promise.resolve();
    if (this.connecting) return this.connecting;

    this.connecting = this.connectClient().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connectClient(): Promise<void> {
    const client = await this.connect();
    try {
      await client.query(`LISTEN ${CHANNEL}`);
    } catch (error) {
      client.release(true);
      throw error;
    }

    this.client = client;
    this.retryAttempt = 0;
    client.on('notification', (notification: { channel?: string; payload?: string }) => {
      if (
        notification.channel !== CHANNEL ||
        typeof notification.payload !== 'string'
      ) {
        return;
      }
      this.publish(notification.payload);
    });
    client.on('error', (error: Error) => this.handleClientError(client, error));
    if (this.handlers.size === 0) void this.stop();
  }

  private handleClientError(client: PoolClient, error: Error): void {
    if (this.client !== client) return;
    console.error('[live-events] PostgreSQL listener disconnected', {
      name: error.name,
      code:
        'code' in error && typeof error.code === 'string'
          ? error.code
          : undefined,
    });
    this.client = null;
    client.release(true);
    this.publish(null);
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.handlers.size === 0 || this.retryTimer) return;
    const delay = Math.min(
      INITIAL_RETRY_MS * 2 ** this.retryAttempt,
      MAX_RETRY_MS,
    );
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.ensureConnected()
        .then(() => this.publish(null))
        .catch((error: unknown) => {
          console.error('[live-events] PostgreSQL listener reconnect failed', {
            name: error instanceof Error ? error.name : 'UnknownError',
          });
          this.scheduleReconnect();
        });
    }, delay);
  }

  private publish(payload: string | null): void {
    for (const handler of this.handlers) handler(payload);
  }

  private async stop(): Promise<void> {
    this.stopping = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    const client = this.client;
    if (!client) return;
    this.client = null;
    try {
      await client.query(`UNLISTEN ${CHANNEL}`);
      client.release();
    } catch {
      client.release(true);
    }
  }
}
