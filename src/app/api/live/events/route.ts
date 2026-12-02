import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { filterDatabaseLiveEvent } from '@/lib/live-events';
import { subscribeToLiveEvents } from '@/lib/postgres/live-events';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 20_000;
const REAUTHENTICATE_MS = 60_000;
const encoder = new TextEncoder();

function frame(event: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function GET(request: Request) {
  let unsubscribe: (() => void) | undefined;

  try {
    const context = await requirePostgresRole('viewer', request.headers);
    const pendingPayloads: (string | null)[] = [];
    let handleNotification: ((payload: string | null) => void) | undefined;
    unsubscribe = await subscribeToLiveEvents((payload) => {
      if (handleNotification) handleNotification(payload);
      else pendingPayloads.push(payload);
    });

    if (request.signal.aborted) {
      unsubscribe();
      unsubscribe = undefined;
      return new Response(null, { status: 204 });
    }

    let closeStream: (() => void) | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let checkingSession = false;

        const close = () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          clearInterval(reauthenticate);
          request.signal.removeEventListener('abort', onAbort);
          handleNotification = undefined;
          unsubscribe?.();
          unsubscribe = undefined;
          try {
            controller.close();
          } catch {
            // A cancelled reader has already closed the stream.
          }
        };

        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(frame(event, data));
          } catch {
            close();
          }
        };

        const onNotification = (payload: string | null) => {
          if (payload === null) {
            send('reset', {});
            return;
          }
          const change = filterDatabaseLiveEvent(
            payload,
            context.accountId,
            context.userId,
          );
          if (change) send('change', change);
        };

        const onAbort = () => close();
        const heartbeat = setInterval(
          () => send('heartbeat', {}),
          HEARTBEAT_MS,
        );
        const reauthenticate = setInterval(() => {
          if (checkingSession || closed) return;
          checkingSession = true;
          void requirePostgresRole('viewer', request.headers)
            .then((current) => {
              if (
                current.userId !== context.userId ||
                current.accountId !== context.accountId
              ) {
                close();
              }
            })
            .catch((error: unknown) => {
              console.error('[live-events] subscriber authorization expired', {
                name: error instanceof Error ? error.name : 'UnknownError',
              });
              close();
            })
            .finally(() => {
              checkingSession = false;
            });
        }, REAUTHENTICATE_MS);

        closeStream = close;
        handleNotification = onNotification;
        request.signal.addEventListener('abort', onAbort, { once: true });
        if (request.signal.aborted) close();
        for (const payload of pendingPayloads.splice(0)) {
          onNotification(payload);
        }
      },
      cancel() {
        closeStream?.();
      },
    });

    return new Response(stream, {
      headers: {
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Content-Type': 'text/event-stream; charset=utf-8',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error) {
    unsubscribe?.();
    return toErrorResponse(error);
  }
}
