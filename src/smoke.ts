/**
 * A no-login smoke test for a utility's sign-in. It runs the plugin's real sign-in code with a
 * made-up login and reads how it ends: a utility that still works as the plugin expects refuses the
 * login cleanly. It cannot show that usage downloads work, since that needs a real account.
 *
 * Used by scripts/smoke-logins.mjs. Nothing here runs in the unit tests or CI against real sites.
 */
import { randomBytes, randomInt, randomUUID } from 'node:crypto';

import { AuthError, MfaRequired, ServiceError } from './opower/errors.js';
import { defaultFetch, describePath, HttpSession, type FetchLike } from './opower/http.js';
import { openSource } from './sources/index.js';
import { LocalTime } from './time.js';
import type { SourceContext, Utility } from './utilities/types.js';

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

/**
 * Signs that a page is a bot check or block page rather than the utility's own answer. Many login
 * pages carry a CAPTCHA widget that only appears when needed, so the bare word counts only on a
 * refusal (HTTP 403, 429 or 503).
 */
const BOT_PAGE = new RegExp([
  'cf-chl', 'challenge-platform', 'cf_chl_opt', 'Attention Required! \\| Cloudflare', '<title>Just a moment\\.\\.\\.',
  '_Incapsula_Resource', 'Incapsula incident', 'px-captcha', 'Pardon Our Interruption',
  'captcha-delivery\\.com', '_sec/cp_challenge', 'errors\\.edgesuite\\.net', 'Request Rejected</title>',
  'The requested URL was rejected',
].join('|'), 'i');
const REFUSED_WITH_CAPTCHA = /captcha|Access Denied/i;

const MAX_PEEK = 200_000;

interface Seen {
  visited: string[];
  /** Why the first bot check or block was suspected, if any was. */
  bot?: string;
  /** Whether the last reply, the one the sign-in code acted on, looked like a bot check. */
  lastWasBot: boolean;
}

/** Wraps fetch to note every address and look at error and HTML replies for bot checks. */
function watching(fetchImpl: FetchLike, seen: Seen): FetchLike {
  return async (address, init) => {
    const url = new URL(address);
    seen.visited.push(`${init.method ?? 'GET'} ${url.host}${describePath(url)}`);
    const response = await fetchImpl(address, init);
    const headers = response.headers;
    const refused = [403, 429, 503].includes(response.status);
    let bot: string | undefined;
    if (response.status === 429) {
      bot = `${url.host} answered HTTP 429 (too many requests)`;
    } else if (headers.get('cf-mitigated') === 'challenge') {
      bot = `${url.host} showed a Cloudflare challenge`;
    } else if (headers.has('x-datadome') && response.status === 403) {
      bot = `${url.host} was blocked by DataDome`;
    } else if ((headers.get('content-type') ?? '').includes('html') || refused) {
      try {
        const text = (await response.clone().text()).slice(0, MAX_PEEK);
        const match = BOT_PAGE.exec(text) ?? (refused ? REFUSED_WITH_CAPTCHA.exec(text) : null);
        if (match) {
          bot = `${url.host} answered HTTP ${response.status} with a bot-check page ("${match[0]}")`;
        }
      } catch {
        // An unreadable body is the sign-in code's business, not a bot check.
      }
    }
    seen.lastWasBot = bot !== undefined;
    seen.bot ??= bot;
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

/** Made-up values for the settings some utilities need besides a login. */
function madeUpExtras(utility: Utility): Pick<SourceContext, 'time' | 'link' | 'accountNumber'> {
  const extras: Pick<SourceContext, 'time' | 'link' | 'accountNumber'> = { time: new LocalTime(utility.timeZone) };
  if (utility.extraField?.key === 'link') {
    extras.link = `https://usagedata.dteenergy.com/link/${randomUUID()}`;
  } else if (utility.extraField?.key === 'accountNumber') {
    extras.accountNumber = String(randomInt(100_000_000, 999_999_999));
  }
  return extras;
}

/** Run one utility's sign-in once with a made-up login. Never throws. */
export async function smokeTestUtility(
  utility: Utility, fetchImpl: FetchLike = defaultFetch, timeoutMs = 120_000, login = madeUpLogin(),
): Promise<SmokeResult> {
  const seen: Seen = { visited: [], lastWasBot: false };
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
    const attempt = openSource(utility, { http, username: login.username, password: login.password, loginData: {}, ...madeUpExtras(utility) });
    attempt.catch(() => undefined);
    const ended = await Promise.race([attempt, timeout]);
    if (ended === 'timeout') {
      return result(seen.bot ? 'blocked' : 'unreachable', seen.bot ?? `The sign-in took longer than ${Math.round(timeoutMs / 1000)} seconds`);
    }
    return result(seen.bot ? 'blocked' : 'changed', seen.bot ?? 'The sign-in accepted a made-up login, so the plugin cannot tell a wrong password apart');
  } catch (error) {
    const message = (error as Error).message ?? String(error);
    if (error instanceof MfaRequired || error instanceof AuthError) {
      // A refusal read from a bot-check page is not the utility refusing the login.
      if (seen.lastWasBot) {
        return result('blocked', `${seen.bot}. The plugin read it as: ${message}`);
      }
      return result('healthy', error instanceof MfaRequired ? `Asked for a sign-in code: ${message}` : `Refused the made-up login: ${message}`);
    }
    if (seen.bot) {
      return result('blocked', `${seen.bot}. The sign-in then stopped with: ${message}`);
    }
    if (error instanceof ServiceError) {
      return result(message.startsWith('Could not reach') ? 'unreachable' : 'changed', message);
    }
    return result('changed', `The sign-in code failed with ${(error as Error).name ?? 'an error'}: ${message}`);
  } finally {
    clearTimeout(timer);
  }
}
