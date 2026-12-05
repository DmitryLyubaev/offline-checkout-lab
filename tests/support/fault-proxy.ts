import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FaultProxy {
  /** The port the proxy listens on (useful when started with port 0). */
  port: number;
  /** Drop the reply to the next request whose path starts with pathPrefix, after the target has answered. */
  dropNextResponse(pathPrefix: string): void;
  /** The upstream reply the proxy most recently swallowed, or null when none yet. */
  lastDropped(): { status: number; body: string } | null;
  close(): Promise<void>;
}

/**
 * A test-only HTTP proxy that can make a committed request look like a network failure: it lets the
 * request reach the API, waits for the full reply, then destroys the client socket instead of
 * relaying it. Nothing in the app knows this exists.
 */
export async function startFaultProxy(opts: { port: number; target: string }): Promise<FaultProxy> {
  const target = new URL(opts.target);
  let armed: string | null = null;
  let dropped: { status: number; body: string } | null = null;

  const server = http.createServer((req, res) => {
    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: target.host },
      },
      (up) => {
        const chunks: Buffer[] = [];
        up.on('data', (c: Buffer) => chunks.push(c));
        up.on('end', () => {
          const body = Buffer.concat(chunks);
          if (armed !== null && (req.url ?? '').startsWith(armed)) {
            armed = null;
            dropped = { status: up.statusCode ?? 0, body: body.toString('utf8') };
            req.socket.destroy();
            return;
          }
          res.writeHead(up.statusCode ?? 502, up.headers);
          res.end(body);
        });
      },
    );
    upstream.on('error', () => {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad_gateway' }));
    });
    req.pipe(upstream);
  });

  await new Promise<void>((resolve) => server.listen(opts.port, resolve));
  const port = (server.address() as AddressInfo).port;

  return {
    port,
    dropNextResponse(pathPrefix) {
      armed = pathPrefix;
    },
    lastDropped: () => dropped,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
