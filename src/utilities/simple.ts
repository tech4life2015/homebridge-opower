/**
 * Utilities with a short sign-in and no codes. Each follows its module in
 * https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import { findInScripts, parseForms } from './html.js';
import type { OpowerUtility } from './types.js';

const BROWSER_PAGE = {
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.5',
};

export const duquesneLight: OpowerUtility = {
  id: 'duquesne',
  name: 'Duquesne Light',
  shortName: 'Duquesne Light',
  website: 'duquesnelight.com',
  timeZone: 'America/New_York',
  tested: false,
  passwordNote: 'Sent only to auth.duquesnelight.com, Duquesne Light\'s sign-in service.',
  async login({ http, username, password }) {
    const response = await http.request('https://auth.duquesnelight.com/oauth/authorize/login', {
      form: { grant_type: 'password', remember_username: 'true', username, password },
      headers: BROWSER_PAGE,
      allowErrors: true,
    });
    await response.body?.cancel();
    if (response.status === 400 || response.status === 401) {
      throw new AuthError('Duquesne Light rejected this username or password');
    }
    if (!response.ok) {
      throw new ServiceError(`Duquesne Light sign-in answered HTTP ${response.status}`, response.status);
    }
    const page = await http.text('https://www.duquesnelight.com/energy-money-savings/my-electric-use', { headers: BROWSER_PAGE });
    const token = findInScripts(page, /"OPowerToken": "([^"]+)"/)?.[1];
    if (!token) {
      throw new AuthError('Duquesne Light signed in but gave no usage-data token. Check the login at duquesnelight.com');
    }
    return { subdomain: 'duq', utilityCode: 'duq', token };
  },
};

/**
 * PSE's site sends any request whose Accept-Language is "*" to its error page. Node's fetch adds
 * exactly that when a request names no language, so every PSE request names one.
 */
const PSE_HEADERS = { 'accept-language': 'en-US,en;q=0.9' };

export const pugetSoundEnergy: OpowerUtility = {
  id: 'pse',
  name: 'Puget Sound Energy',
  shortName: 'PSE',
  website: 'pse.com',
  timeZone: 'America/Los_Angeles',
  tested: false,
  passwordNote: 'Sent only to pse.com.',
  async login({ http, username, password }) {
    const loginPage = await http.text('https://www.pse.com/en/login', { headers: PSE_HEADERS });
    const verification = parseForms(loginPage)
      .map((form) => form.inputs.__RequestVerificationToken)
      .find((value) => value);
    if (!verification) {
      throw new ServiceError('The PSE login page has changed (verification token not found)');
    }
    const signIn = await http.request('https://www.pse.com/api/pseauthentication/AsyncSignIn', {
      form: {
        __RequestVerificationToken: verification,
        GenericMessage: 'Incorrect username or password',
        LockedMessage: 'Account is locked',
        ReturnUrl: '',
        OtherPageUrl: 'False',
        Username: username,
        Password: password,
        RememberMe: 'true',
      },
      headers: PSE_HEADERS,
    });
    await signIn.body?.cancel();
    const accounts = await http.text('https://www.pse.com/api/AccountSelector/GetContractAccountJson', { headers: PSE_HEADERS });
    if (accounts.trim().length === 0) {
      throw new AuthError('PSE rejected this username or password');
    }
    const page = await http.text('https://www.pse.com/en/account-and-billing/my-usage/view-my-usage', { headers: PSE_HEADERS });
    const token = findInScripts(page, /var accessToken\s+=\s+["']([^"']+)["']/)?.[1];
    if (!token) {
      throw new ServiceError('The PSE usage page has changed (usage-data token not found)');
    }
    return { subdomain: 'pse', utilityCode: 'pse', token };
  },
};

interface DssDetails {
  id: string;
  name: string;
  shortName: string;
  website: string;
  timeZone: string;
  subdomain: string;
}

/** Utilities on Opower's older self-service portal, which take the login on Opower itself. */
function opowerDss(details: DssDetails): OpowerUtility {
  const { subdomain } = details;
  return {
    id: details.id,
    name: details.name,
    shortName: details.shortName,
    website: details.website,
    timeZone: details.timeZone,
    tested: false,
    passwordNote: `Sent only to dss-${subdomain}.opower.com, the usage service ${details.shortName} uses.`,
    async login({ http, username, password }) {
      const response = await http.request(
        `https://dss-${subdomain}.opower.com/webcenter/edge/apis/identity-management-v1/cws/v1/${subdomain}/login`,
        { form: { username, password, rememberMe: 'true' }, allowErrors: true },
      );
      if ([400, 401, 403].includes(response.status)) {
        await response.body?.cancel();
        throw new AuthError(`${details.shortName} rejected this username or password`);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new ServiceError(`${details.shortName} sign-in answered HTTP ${response.status}`, response.status);
      }
      let token: unknown;
      try {
        token = ((await response.json()) as { sessionToken?: unknown }).sessionToken;
      } catch {
        token = undefined;
      }
      if (typeof token !== 'string' || !token) {
        throw new ServiceError(`${details.shortName} sign-in returned an unexpected reply`);
      }
      // Selects the self-service version of the portal, as the site's own script does.
      await http.setCookie(`https://dss-${subdomain}.opower.com/`, 'dssPortalCW=1; Path=/; Secure');
      return { subdomain, utilityCode: subdomain, token, dss: {} };
    },
  };
}

export const lafayetteUtilities = opowerDss({
  id: 'lus', name: 'Lafayette Utilities System', shortName: 'LUS', website: 'lus.org',
  timeZone: 'America/Chicago', subdomain: 'lus',
});

export const smeco = opowerDss({
  id: 'smeco', name: 'Southern Maryland Electric Cooperative', shortName: 'SMECO', website: 'smeco.coop',
  timeZone: 'America/New_York', subdomain: 'smcc',
});
