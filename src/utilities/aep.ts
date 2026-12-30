/**
 * American Electric Power's utilities share one website design and sign-in. Since October 2026
 * their Opower portals serve usage only through the GraphQL API.
 * Follows the AEP modules of https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import { attributes, decodeEntities } from './html.js';
import type { OpowerUtility } from './types.js';

/** AEP issues the Opower token a moment after sign-in, so its token page can answer empty at first. */
const TOKEN_ATTEMPTS = 5;
const TOKEN_RETRY_MS = 2000;

interface AepDetails {
  id: string;
  name: string;
  shortName: string;
  hostname: string;
  timeZone: string;
}

/** The fields of the login form, with the username and password in the boxes the page names that way. */
function loginFields(html: string, username: string, password: string): { fields: Record<string, string>; found: boolean } {
  const fields: Record<string, string> = {};
  let found = false;
  for (const input of html.matchAll(/<input\b[^>]*>/gi)) {
    const attrs = attributes(input[0]);
    const name = attrs.name ?? '';
    let value = attrs.value ?? '';
    if (name.includes('UserID')) {
      value = username;
    }
    if (name.includes('Password')) {
      value = password;
      found = true;
    }
    fields[name] = value;
  }
  return { fields, found };
}

function aep(details: AepDetails, wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): OpowerUtility {
  const site = `https://www.${details.hostname}`;
  return {
    id: details.id,
    name: details.name,
    shortName: details.shortName,
    website: details.hostname,
    timeZone: details.timeZone,
    tested: false,
    passwordNote: `Sent only to ${details.hostname}.`,
    async login({ http, username, password }) {
      const usageUrl = `${site}/account/usage/`;
      const page = await http.text(usageUrl);
      const { fields, found } = loginFields(page, username, password);
      if (!found) {
        throw new ServiceError(`The ${details.shortName} login page has changed (password box not found)`);
      }
      // The form posts back to the page it is on.
      const html = await http.text(usageUrl, { form: fields, headers: { referer: usageUrl } });
      const error = html.match(/<[^>]*?class="error"[^>]*?>[\s\S]*?<p>([\s\S]*?)<\/p>/);
      if (error) {
        throw new AuthError(`${details.shortName}: ${decodeEntities(error[1]!.replace(/<[^>]+>/g, '').trim())}`);
      }
      const subdomain = html.match(/https:\/\/([a-z0-9-]+)\.opower\.com/i)?.[1];
      if (!subdomain) {
        throw new ServiceError(`The ${details.shortName} usage page did not say where the usage is kept`);
      }
      for (let attempt = 1; attempt <= TOKEN_ATTEMPTS; attempt++) {
        const reply = await http.anyJson(`${site}/account/oauth/ValidToken`, {
          headers: {
            accept: 'application/json, text/javascript, */*; q=0.01',
            'x-requested-with': 'XMLHttpRequest',
            referer: usageUrl,
          },
        });
        const data = Array.isArray(reply) ? (reply[0] as { data?: { AccessToken?: unknown } } | undefined)?.data : undefined;
        if (typeof data?.AccessToken === 'string' && data.AccessToken) {
          return { subdomain, utilityCode: subdomain, token: data.AccessToken, reads: 'graphql' };
        }
        if (attempt < TOKEN_ATTEMPTS) {
          await wait(TOKEN_RETRY_MS);
        }
      }
      throw new ServiceError(`${details.shortName} signed in but did not issue a usage-data token`);
    },
  };
}

export const aepUtilities: OpowerUtility[] = [
  { id: 'aepohio', name: 'AEP Ohio', shortName: 'AEP Ohio', hostname: 'aepohio.com', timeZone: 'America/New_York' },
  { id: 'aeptexas', name: 'AEP Texas', shortName: 'AEP Texas', hostname: 'aeptexas.com', timeZone: 'America/Chicago' },
  {
    id: 'appalachianpower', name: 'Appalachian Power', shortName: 'Appalachian Power',
    hostname: 'appalachianpower.com', timeZone: 'America/New_York',
  },
  {
    id: 'imp', name: 'Indiana Michigan Power', shortName: 'I&M',
    hostname: 'indianamichiganpower.com', timeZone: 'America/New_York',
  },
  { id: 'kentuckypower', name: 'Kentucky Power', shortName: 'Kentucky Power', hostname: 'kentuckypower.com', timeZone: 'America/New_York' },
  {
    id: 'pso', name: 'Public Service Company of Oklahoma', shortName: 'PSO',
    hostname: 'psoklahoma.com', timeZone: 'America/Chicago',
  },
  {
    id: 'swepco', name: 'Southwestern Electric Power Company', shortName: 'SWEPCO',
    hostname: 'swepco.com', timeZone: 'America/Chicago',
  },
].map((details) => aep(details));

/** For tests: the same sign-in without the waits. */
export function aepForTest(hostname: string): OpowerUtility {
  return aep({ id: 'test', name: 'Test', shortName: 'Test', hostname, timeZone: 'America/New_York' }, async () => undefined);
}
