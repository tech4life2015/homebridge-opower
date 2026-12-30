/**
 * A no-login smoke test for a utility's sign-in. It runs the plugin's real sign-in code with a
 * made-up login and reads how it ends: a utility that still works as the plugin expects refuses the
 * login cleanly. It cannot show that usage downloads work, since that needs a real account.
 *
 * Used by scripts/smoke-logins.mjs. Nothing here runs in the unit tests or CI against real sites.
 */
import { randomBytes } from 'node:crypto';

import { AuthError, MfaRequired, ServiceError } from './opower/errors.js';
import { describePath, HttpSession, type FetchLike } from './opower/http.js';
import type { Utility } from './utilities/types.js';

export type SmokeOutcome =
  /** The sign-in pages answered as the plugin expects and the made-up login was refused, or a code was asked for. */
  | 'healthy'
  /** The sign-in answered in a way the plugin does not expect: a moved page, a missing form, a crash, or a made-up login accepted. */
  | 'changed'
  /** A sign-in address could not be reached at all: a name that no longer resolves, a TLS error, a timeout. */
  | 'unreachable'
  /** A bot check, CAPTCHA or rate limit stood in the way, so the sign-in itself was not tested. */
  | 'blocked';

export interface SmokeResult {
  id: string;
  name: string;
  outcome: SmokeOutcome;
  /** What happened, in a line. Never holds the made-up login. */
  detail: string;
  /** Each address visited, host and path only. */
  visited: string[];
  milliseconds: number;
}

/** Signs that a page is a bot check or block page rather than the utility's own answer. */
const BOT_PAGE = new RegExp([
  'captcha', 'cf-chl', 'challenge-platform', 'cf_chl_opt', 'Attention Required! \\| Cloudflare', 'Just a moment\\.\\.\\.',
  '_Incapsula_Resource', 'Incapsula incident', 'px-captcha', 'perimeterx', 'Pardon Our Interruption',
  'datadome', '_sec/cp_challenge', 'Access Denied</title>', 'errors\\.edgesuite\\.net', 'Request Rejected</title>',
  'The requested URL was rejected',
].join('|'), 'i');

const MAX_PEEK = 200_000;

interface Seen {
  visited: string[];
  /** Why the last bot check or block was suspected, if any was. */
  bot?: string;
}

/** Wraps fetch to note every address and look at error and HTML replies for bot checks. */
function watching(fetchImpl: FetchLike, seen: Seen): FetchLike {
  return async (address, init) => {
    const url = new URL(address);
    seen.visited.push(`${init.method ?? 'GET'} ${url.host}${describePath(url)}`);
    const response = await fetchImpl(address, init);
    const headers = response.headers;
    if (response.status === 429) {
      seen.bot = `${url.host} answered HTTP 429 (too many requests)`;
    } else if (headers.get('cf-mitigated') === 'challenge') {
      seen.bot = `${url.host} showed a Cloudflare challenge`;
    } else if (headers.has('x-datadome') && response.status === 403) {
      seen.bot = `${url.host} was blocked by DataDome`;
    }
    const type = headers.get('content-type') ?? '';
    if (!seen.bot && (type.includes('html') || response.status === 403 || response.status === 503)) {
      try {
        const text = (await response.clone().text()).slice(0, MAX_PEEK);
        const match = BOT_PAGE.exec(text);
        if (match) {
          seen.bot = `${url.host} answered HTTP ${response.status} with a bot-check page ("${match[0]}")`;
        }
      } catch {
        // An unreadable body is the sign-in code's business, not a bot check.
      }
    }
    return response;
  };
}

/** A login no real account has: an example.com address and a random password. */
export function madeUpLogin(): { username: string; password: string } {
  return {
    username: `opower-smoke-${randomBytes(4).toString('hex')}@example.com`,
    password: `Smoke-${randomBytes(12).toString('base64url')}`,
  };
}

/** Keep the made-up login out of reports, in case a site echoes it back. */
function hide(text: string, login: { username: string; password: string }): string {
  return text.split(login.username).join('<username>').split(login.password).join('<password>');
}

/** Run one utility's sign-in once with a made-up login. Never throws. */
export async function smokeTestUtility(
  utility: Utility, fetchImpl: FetchLike = fetch, timeoutMs = 120_000, login = madeUpLogin(),
): Promise<SmokeResult> {
  const seen: Seen = { visited: [] };
  const http = new HttpSession(watching(fetchImpl, seen));
  const started = Date.now();
  const result = (outcome: SmokeOutcome, detail: string): SmokeResult => ({
    id: utility.id, name: utility.name, outcome, detail: hide(detail, login), visited: seen.visited, milliseconds: Date.now() - started,
  });

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  try {
    const attempt = utility.login({ http, username: login.username, password: login.password, loginData: {} });
    attempt.catch(() => undefined);
    const ended = await Promise.race([attempt, timeout]);
    if (ended === 'timeout') {
      return result(seen.bot ? 'blocked' : 'unreachable', seen.bot ?? `The sign-in took longer than ${Math.round(timeoutMs / 1000)} seconds`);
    }
    return result(seen.bot ? 'blocked' : 'changed', seen.bot ?? 'The sign-in accepted a made-up login, so the plugin cannot tell a wrong password apart');
  } catch (error) {
    if (seen.bot) {
      return result('blocked', seen.bot);
    }
    if (error instanceof MfaRequired) {
      return result('healthy', `Asked for a sign-in code: ${error.message}`);
    }
    if (error instanceof AuthError) {
      return result('healthy', `Refused the made-up login: ${error.message}`);
    }
    if (error instanceof ServiceError) {
      if (error.message.startsWith('Could not reach')) {
        return result('unreachable', error.message);
      }
      return result('changed', error.message);
    }
    return result('changed', `The sign-in code failed with ${(error as Error).name ?? 'an error'}: ${(error as Error).message ?? String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}
