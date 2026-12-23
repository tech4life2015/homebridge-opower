import { CookieJar } from 'tough-cookie';

import { ServiceError } from './errors.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 10;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface RequestOptions {
  headers?: Record<string, string>;
  /** Sent as JSON; its presence makes the request a POST. */
  json?: unknown;
  /** Return error responses instead of throwing. */
  allowErrors?: boolean;
}

/** Paths carry account UUIDs, so keep them out of logs that people paste into bug reports. */
function describePath(url: URL): string {
  return url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>');
}

/** A small cookie-keeping HTTP session: Node's fetch has no cookie jar of its own. */
export class HttpSession {
  private readonly jar = new CookieJar();

  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async request(url: string, options: RequestOptions = {}): Promise<Response> {
    let target = new URL(url);
    let method = options.json === undefined ? 'GET' : 'POST';
    let body = options.json === undefined ? undefined : JSON.stringify(options.json);
    const headers: Record<string, string> = { 'user-agent': USER_AGENT };
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
    }

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await this.send(target, method, headers, body);
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        const next = new URL(location, target);
        if (next.protocol !== 'https:') {
          throw new ServiceError(`${target.host} redirected to an insecure address`);
        }
        if (next.origin !== target.origin) {
          // Never hand a bearer token or API key to a different site.
          delete headers.authorization;
          delete headers['x-sk-api-key'];
        }
        if (method === 'POST' && response.status !== 307 && response.status !== 308) {
          method = 'GET';
          body = undefined;
          delete headers['content-type'];
        } else if (body !== undefined && next.origin !== target.origin) {
          throw new ServiceError(`${target.host} tried to redirect a form to ${next.host}`);
        }
        target = next;
        continue;
      }
      if (!response.ok && !options.allowErrors) {
        await response.body?.cancel();
        throw new ServiceError(`${target.host}${describePath(target)} answered HTTP ${response.status}`, response.status);
      }
      return response;
    }
    throw new ServiceError(`${target.host} redirected too many times`);
  }

  async json(url: string, options: RequestOptions = {}): Promise<Record<string, unknown>> {
    const data = await this.anyJson(url, options);
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new ServiceError(`${new URL(url).host} returned an unexpected reply`);
    }
    return data as Record<string, unknown>;
  }

  async anyJson(url: string, options: RequestOptions = {}): Promise<unknown> {
    const response = await this.request(url, options);
    try {
      return await response.json();
    } catch {
      throw new ServiceError(`${new URL(url).host} did not return valid JSON`);
    }
  }

  private async send(url: URL, method: string, headers: Record<string, string>, body?: string): Promise<Response> {
    const cookie = await this.jar.getCookieString(url.href);
    let response: Response;
    try {
      response = await this.fetchImpl(url.href, {
        method,
        body,
        headers: cookie ? { ...headers, cookie } : headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      throw new ServiceError(`Could not reach ${url.host}: ${cause ?? (error as Error).message}`);
    }
    for (const value of response.headers.getSetCookie()) {
      await this.jar.setCookie(value, url.href, { ignoreError: true });
    }
    return response;
  }
}
