import http2 from 'node:http2';
import type { AddressInfo } from 'node:net';
import zlib from 'node:zlib';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HttpSession } from '../src/opower/http.js';
import { http2Fetch } from '../src/opower/http2.js';

// A plain-text HTTP/2 server stands in for a utility: the client code is the same as over TLS.
let server: http2.Http2Server;
let origin: string;
const open = new Set<http2.ServerHttp2Session>();
const seen: Array<{ method: string; path: string; headers: http2.IncomingHttpHeaders; body: string }> = [];

beforeAll(async () => {
  server = http2.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      seen.push({ method: request.method, path: request.url, headers: request.headers, body });
      if (request.url === '/login') {
        response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': ['a=1; Path=/', 'b=2; Path=/'] });
        response.end(JSON.stringify({ got: body }));
      } else if (request.url === '/moved') {
        response.writeHead(302, { location: '/login' });
        response.end();
      } else if (request.url === '/gzip') {
        response.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'text/plain' });
        response.end(zlib.gzipSync('squeezed'));
      } else if (request.url === '/empty') {
        response.writeHead(204);
        response.end();
      } else if (request.url === '/cookies') {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end(request.headers.cookie ?? '');
      } else if (request.url === '/slow') {
        // Never answers.
      } else {
        response.writeHead(404);
        response.end('nope');
      }
    });
  });
  server.on('session', (session) => open.add(session));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => {
  // The client keeps idle connections for a while; end them so the server can close.
  for (const session of open) {
    session.destroy();
  }
  server.close(() => resolve());
}));

describe('http2Fetch', () => {
  it('sends the method, headers and body, and keeps every cookie', async () => {
    const response = await http2Fetch(`${origin}/login`, {
      method: 'POST', body: 'username=me', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'test', connection: 'keep-alive' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ got: 'username=me' });
    expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    const request = seen.at(-1)!;
    expect(request.method).toBe('POST');
    expect(request.headers['user-agent']).toBe('test');
    expect(request.headers['content-length']).toBe('11');
    expect(request.headers.connection).toBeUndefined();
  });

  it('returns redirects unfollowed, unpacks gzip and allows empty replies', async () => {
    const moved = await http2Fetch(`${origin}/moved`);
    expect(moved.status).toBe(302);
    expect(moved.headers.get('location')).toBe('/login');
    const squeezed = await http2Fetch(`${origin}/gzip`);
    expect(await squeezed.text()).toBe('squeezed');
    expect(squeezed.headers.get('content-encoding')).toBeNull();
    expect((await http2Fetch(`${origin}/empty`)).status).toBe(204);
  });

  it('gives up when the signal says so', async () => {
    await expect(http2Fetch(`${origin}/slow`, { signal: AbortSignal.timeout(100) })).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('fails like fetch when nothing answers', async () => {
    const error = await http2Fetch('http://127.0.0.1:1/').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TypeError);
    expect((error as { cause?: { code?: string } }).cause?.code).toBe('ECONNREFUSED');
  });
});

describe('HttpSession over HTTP/2', () => {
  it('keeps cookies when a request asks for HTTP/2', async () => {
    const http = new HttpSession();
    const reply = await http.json(`${origin}/login`, { http2: true, form: { username: 'me' } });
    expect(reply).toEqual({ got: 'username=me' });
    expect(await http.text(`${origin}/cookies`, { http2: true })).toBe('a=1; b=2');
  });
});
