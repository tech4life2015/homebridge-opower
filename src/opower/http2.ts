import http2 from 'node:http2';
import zlib from 'node:zlib';

import type { FetchInit } from './http.js';

/** An idle connection closes after this long, so Homebridge keeps no sockets open between updates. */
const IDLE_MS = 30_000;

const sessions = new Map<string, http2.ClientHttp2Session>();

/** Headers HTTP/2 forbids: the protocol carries these itself. */
const CONNECTION_HEADERS = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'host'];

function session(origin: string): http2.ClientHttp2Session {
  const open = sessions.get(origin);
  if (open && !open.closed && !open.destroyed) {
    return open;
  }
  const created = http2.connect(origin);
  created.unref();
  created.setTimeout(IDLE_MS, () => created.close());
  // A failed connection is reported through the request that was waiting on it.
  created.on('error', () => undefined);
  created.on('close', () => {
    if (sessions.get(origin) === created) {
      sessions.delete(origin);
    }
  });
  sessions.set(origin, created);
  return created;
}

function decode(body: Buffer, encoding: string | undefined): Buffer {
  switch (encoding?.trim().toLowerCase()) {
  case 'gzip':
  case 'x-gzip':
    return zlib.gunzipSync(body);
  case 'deflate':
    return zlib.inflateSync(body);
  case 'br':
    return zlib.brotliDecompressSync(body);
  default:
    return body;
  }
}

/** Shaped like fetch's own network error, so callers read the cause's code the same way. */
function failed(error: unknown): TypeError {
  // A connection that never opened cancels its streams; the connection's own error says why.
  const cancelled = error as { code?: string; cause?: unknown };
  return new TypeError('fetch failed', { cause: cancelled?.code === 'ERR_HTTP2_STREAM_CANCEL' && cancelled.cause ? cancelled.cause : error });
}

/**
 * A fetch that speaks HTTP/2. Node's fetch only speaks HTTP/1.1, and some utilities' bot protection
 * turns every HTTP/1.1 request away. Like fetch with redirect 'manual', it returns redirects unfollowed.
 */
export function http2Fetch(address: string, init: FetchInit = {}): Promise<Response> {
  const url = new URL(address);
  const body = init.body === undefined || init.body === null ? undefined : Buffer.from(String(init.body));
  const headers: http2.OutgoingHttpHeaders = {
    ':method': (init.method ?? 'GET').toUpperCase(),
    ':path': `${url.pathname}${url.search}`,
  };
  for (const [name, value] of new Headers(init.headers)) {
    if (!CONNECTION_HEADERS.includes(name)) {
      headers[name] = value;
    }
  }
  if (body !== undefined) {
    headers['content-length'] = body.length;
  }

  return new Promise<Response>((resolve, reject) => {
    const signal = init.signal ?? undefined;
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    let stream: http2.ClientHttp2Stream;
    try {
      stream = session(url.origin).request(headers);
    } catch (error) {
      reject(failed(error));
      return;
    }
    const onAbort = () => {
      stream.close(http2.constants.NGHTTP2_CANCEL);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => signal?.removeEventListener('abort', onAbort);

    let status = 0;
    const replyHeaders = new Headers();
    let encoding: string | undefined;
    const chunks: Buffer[] = [];
    stream.on('response', (received) => {
      status = Number(received[':status']);
      for (const [name, value] of Object.entries(received)) {
        if (name.startsWith(':') || value === undefined) {
          continue;
        }
        for (const one of Array.isArray(value) ? value : [String(value)]) {
          replyHeaders.append(name, one);
        }
      }
      encoding = replyHeaders.get('content-encoding') ?? undefined;
    });
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.on('error', (error) => {
      done();
      reject(failed(error));
    });
    stream.on('end', () => {
      done();
      let data: Buffer;
      try {
        data = decode(Buffer.concat(chunks), encoding);
      } catch (error) {
        reject(failed(error));
        return;
      }
      if (encoding) {
        replyHeaders.delete('content-encoding');
        replyHeaders.delete('content-length');
      }
      if (status < 200 || status > 599) {
        reject(failed(new Error(`${url.host} sent no usable reply`)));
        return;
      }
      const empty = [101, 103, 204, 205, 304].includes(status);
      resolve(new Response(empty ? null : new Uint8Array(data), { status, headers: replyHeaders }));
    });
    stream.end(body);
  });
}
