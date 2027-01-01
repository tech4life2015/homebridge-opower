import { CookieJar } from 'tough-cookie';

import { ServiceError } from './errors.js';
import { http2Fetch } from './http2.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
const TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 10;

export interface FetchInit extends RequestInit {
  /** Ask for HTTP/2. Node's fetch ignores this; defaultFetch honours it. */
  http2?: boolean;
}

export type FetchLike = (url: string, init: FetchInit) => Promise<Response>;

/** Node's fetch, or HTTP/2 for a request that asks for it. */
export const defaultFetch: FetchLike = (url, init) => (init.http2 ? http2Fetch(url, init) : fetch(url, init));

export interface RequestOptions {
  headers?: Record<string, string>;
  /** Sent as JSON; its presence makes the request a POST. */
  json?: unknown;
  /** Sent as an HTML form; its presence makes the request a POST. */
  form?: Record<string, string>;
  /** Overrides the method a body implies, e.g. PUT. */
  method?: string;
  /** Return error responses instead of throwing. */
  allowErrors?: boolean;
  /** Return a redirect instead of following it, e.g. to read a code from its address. */
  noRedirect?: boolean;
  /** Speak HTTP/2, for a site whose bot protection turns away HTTP/1.1, the only kind Node's fetch speaks. */
  http2?: boolean;
}

/** Headers that only the site they were meant for may see. */
const SECRET_HEADERS = ['authorization', 'x-sk-api-key', 'x-csrf-token', '__requestverificationtoken'];

/** Paths carry account UUIDs and numbers, so keep them out of logs that people paste into bug reports. */
export function describePath(url: URL): string {
  return url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<id>').replace(/\d{5,}/g, '<number>');
}

/** A small cookie-keeping HTTP session: Node's fetch has no cookie jar of its own. */
export class HttpSession {
  private readonly jar = new CookieJar();
  /** Where the last request ended up after redirects, with any #fragment the last redirect named. */
  lastUrl = '';
  /** Every address the last request visited, the redirects first and lastUrl at the end. */
  lastChain: string[] = [];
  /** Told the method, address and status of every request, for a sign-in report. Never the body or headers. */
  onExchange?: (method: string, url: URL, status?: number, error?: string) => void;

  constructor(private readonly fetchImpl: FetchLike = defaultFetch) {}

  async request(url: string, options: RequestOptions = {}): Promise<Response> {
    let target = new URL(url);
    let body = options.json !== undefined
      ? JSON.stringify(options.json)
      : options.form !== undefined ? new URLSearchParams(options.form).toString() : undefined;
    let method = options.method ?? (body === undefined ? 'GET' : 'POST');
    const headers: Record<string, string> = { 'user-agent': USER_AGENT };
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    if (body !== undefined && !headers['content-type']) {
      headers['content-type'] = options.json !== undefined ? 'application/json' : 'application/x-www-form-urlencoded';
    }

    this.lastChain = [];
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      this.lastChain.push(target.href);
      const response = await this.send(target, method, headers, body, options.http2);
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location && !options.noRedirect) {
        await response.body?.cancel();
        const next = new URL(location, target);
        if (next.protocol !== 'https:') {
          throw new ServiceError(`${target.host} redirected to an insecure address`);
        }
        if (next.origin !== target.origin) {
          // Never hand a bearer token, API key or form token to a different site.
          for (const name of SECRET_HEADERS) {
            delete headers[name];
          }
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
      this.lastUrl = target.href;
      const redirect = options.noRedirect && response.status >= 300 && response.status < 400;
      if (!response.ok && !redirect && !options.allowErrors) {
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

  async text(url: string, options: RequestOptions = {}): Promise<string> {
    return (await this.request(url, options)).text();
  }

  /** Set a cookie as a page's script would. */
  async setCookie(url: string, cookie: string): Promise<void> {
    await this.jar.setCookie(cookie, url, { ignoreError: true });
  }

  /** Cookies this session would send to a URL, for flows that read one back. */
  async cookie(url: string, name: string | RegExp): Promise<string | undefined> {
    const cookies = await this.jar.getCookies(url);
    return cookies.find((cookie) => (typeof name === 'string' ? cookie.key === name : name.test(cookie.key)))?.value;
  }

  async anyJson(url: string, options: RequestOptions = {}): Promise<unknown> {
    const response = await this.request(url, options);
    try {
      return await response.json();
    } catch {
      throw new ServiceError(`${new URL(url).host} did not return valid JSON`);
    }
  }

  private async send(url: URL, method: string, headers: Record<string, string>, body?: string, http2?: boolean): Promise<Response> {
    const cookie = await this.jar.getCookieString(url.href);
    let response: Response;
    try {
      response = await this.fetchImpl(url.href, {
        method,
        body,
        headers: cookie ? { ...headers, cookie } : headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(http2 ? { http2 } : {}),
      });
    } catch (error) {
      const cause = (error as { cause?: { code?: string } }).cause?.code;
      this.onExchange?.(method, url, undefined, cause ?? 'no answer');
      throw new ServiceError(`Could not reach ${url.host}: ${cause ?? (error as Error).message}`);
    }
    this.onExchange?.(method, url, response.status);
    for (const value of response.headers.getSetCookie()) {
      await this.jar.setCookie(value, url.href, { ignoreError: true });
    }
    return response;
  }
}
