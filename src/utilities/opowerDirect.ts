/**
 * Utilities whose customers sign in on Opower's own login page, with no other sign-in service.
 * The request follows those utilities' modules in https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import type { Utility } from './types.js';

interface DirectUtility {
  id: string;
  name: string;
  shortName: string;
  website: string;
  timeZone: string;
  subdomain: string;
  /** Defaults to the subdomain. */
  utilityCode?: string;
}

/** Opower keeps the session in a cookie, which HttpSession sends with later requests. */
export function opowerDirect(details: DirectUtility): Utility {
  const subdomain = details.subdomain;
  const utilityCode = details.utilityCode ?? subdomain;
  return {
    id: details.id,
    name: details.name,
    shortName: details.shortName,
    website: details.website,
    timeZone: details.timeZone,
    tested: false,
    passwordNote: `Sent only to ${subdomain}.opower.com, the usage service ${details.shortName} uses.`,
    async login(http: HttpSession, username: string, password: string) {
      const response = await http.request(
        `https://${subdomain}.opower.com/ei/edge/apis/user-account-control-v1/cws/v1/${utilityCode}/account/signin`,
        { json: { username, password }, headers: { 'x-requested-with': 'XMLHttpRequest' }, allowErrors: true },
      );
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) {
        throw new AuthError(`${details.shortName} rejected this username or password`);
      }
      if (!response.ok) {
        throw new ServiceError(`${details.shortName} sign-in answered HTTP ${response.status}`, response.status);
      }
      return { subdomain, utilityCode, token: null };
    },
  };
}
