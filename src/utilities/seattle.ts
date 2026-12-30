/**
 * Seattle City Light: the city's own login (Oracle Identity Cloud), a SAML hand-off to its account
 * site, then a usage token from that site. Follows the SCL module of
 * https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import { parseForms } from './html.js';
import type { OpowerUtility } from './types.js';

const ACCOUNT_SITE = 'https://myutilities.seattle.gov';
const LOGIN_SITE = 'https://login.seattle.gov';
const IDCS = 'https://idcs-3359adb31e35415e8c1729c5c8098c6d.identity.oraclecloud.com';
const SSO_FORM = `${LOGIN_SITE}/#/login?appName=EPORTAL_PROD`;
const SAML_RESPONSE = `${ACCOUNT_SITE}/rest/auth/samlresp`;

type Json = Record<string, unknown>;

function firstForm(html: string): { action: string; hidden: Record<string, string> } {
  const form = parseForms(html)[0];
  return { action: form?.action ?? '', hidden: form?.hidden ?? {} };
}

function sameKeys(fields: Record<string, string>, expected: string[]): boolean {
  const keys = Object.keys(fields).sort();
  return keys.length === expected.length && [...expected].sort().every((key, index) => keys[index] === key);
}

function where(action: string): string {
  return action ? (URL.parse(action)?.host ?? 'an unreadable address') : 'no form';
}

async function cityLogin(http: HttpSession, username: string, password: string, fields: Record<string, string>) {
  if (!sameKeys(fields, ['signature', 'state', 'loginCtx'])) {
    throw new ServiceError('The Seattle login page has changed (unexpected sign-in form)');
  }
  const page = await http.text(SSO_FORM, { form: fields });
  const storage: Record<string, string> = {};
  for (const match of page.matchAll(/sessionStorage\.setItem\("(.*?)",\s*['"](.*)['"]\)/g)) {
    storage[match[1]!] = match[2]!;
  }
  if (!storage.initialState || !storage.signinAT) {
    throw new ServiceError('The Seattle login page has changed (sign-in state not found)');
  }
  let initialState: unknown;
  try {
    initialState = JSON.parse(storage.initialState);
  } catch {
    throw new ServiceError('The Seattle login page has changed (unreadable sign-in state)');
  }
  const response = await http.request(`${LOGIN_SITE}/authenticate`, {
    json: { credentials: { username, password }, initialState, signinAT: storage.signinAT },
    headers: { origin: LOGIN_SITE, referer: `${LOGIN_SITE}/` },
    allowErrors: true,
  });
  if (response.status === 400 || response.status === 401) {
    await response.body?.cancel();
    throw new AuthError('Seattle City Light rejected this username or password');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ServiceError(`Seattle's sign-in answered HTTP ${response.status}`, response.status);
  }
  const result = (await response.json().catch(() => ({}))) as Json;
  if (typeof result.error_description === 'string') {
    throw new AuthError(`Seattle City Light: ${result.error_description}`);
  }
  if (typeof result.authnToken !== 'string' || !result.authnToken) {
    throw new AuthError('Seattle City Light did not accept this login');
  }
  const sessionPage = await http.text(`${IDCS}/sso/v1/sdk/session`, { form: { authnToken: result.authnToken } });
  const session = firstForm(sessionPage);
  if (session.action !== `${IDCS}/fed/v1/user/response/login` || !sameKeys(session.hidden, ['OCIS_REQ'])) {
    throw new ServiceError(`Seattle's sign-in service changed (session form went to ${where(session.action)})`);
  }
  return firstForm(await http.text(session.action, { form: session.hidden }));
}

export const seattleCityLight: OpowerUtility = {
  id: 'scl',
  name: 'Seattle City Light',
  shortName: 'Seattle City Light',
  website: 'myutilities.seattle.gov',
  timeZone: 'America/Los_Angeles',
  tested: false,
  passwordNote: 'Sent only to login.seattle.gov, the City of Seattle\'s sign-in service.',
  async login({ http, username, password }) {
    let step = firstForm(await http.text(`${ACCOUNT_SITE}/rest/auth/ssologin`));
    if (step.action === SSO_FORM) {
      step = await cityLogin(http, username, password, step.hidden);
    }
    if (step.action !== SAML_RESPONSE || !sameKeys(step.hidden, ['RelayState', 'SAMLResponse'])) {
      throw new ServiceError(`Seattle's sign-in changed (hand-off went to ${where(step.action)})`);
    }
    const landing = await http.request(SAML_RESPONSE, { form: step.hidden });
    await landing.body?.cancel();
    const userToken = http.lastUrl.match(/^https:\/\/myutilities\.seattle\.gov\/eportal\/#\/ssohome\/(.+)$/)?.[1];
    if (!userToken) {
      throw new ServiceError('Seattle\'s account site did not finish the sign-in');
    }
    const auth = await http.json(`${ACCOUNT_SITE}/rest/auth/token`, {
      form: { grant_type: 'authorization_code', logintype: 'sso', usertoken: userToken },
    });
    const accessToken = auth.access_token;
    const customerId = (auth.user as Json | undefined)?.customerId;
    if (typeof accessToken !== 'string' || !accessToken || customerId === undefined) {
      throw new ServiceError('Seattle\'s account site did not issue a token');
    }
    const bearer = { authorization: `Bearer ${accessToken}` };
    const list = await http.json(`${ACCOUNT_SITE}/rest/account/list/some`, {
      headers: bearer,
      json: { customerId, companyCode: 'SCL', page: '1', account: [], sortColumn: 'DUED', sortOrder: 'DESC' },
    });
    const account = Array.isArray(list.account) ? (list.account[0] as Json | undefined) : undefined;
    if (!account) {
      throw new ServiceError('This Seattle City Light login has no accounts');
    }
    const accountContext = Object.fromEntries(
      ['accountNumber', 'personId', 'companyCd', 'serviceAddress'].map((key) => [key, account[key]]),
    );
    const usage = await http.json(`${ACCOUNT_SITE}/rest/usage/token`, { headers: bearer, json: { customerId, accountContext } });
    if (typeof usage.token !== 'string' || !usage.token) {
      throw new ServiceError('Seattle\'s account site did not issue a usage-data token');
    }
    return { subdomain: 'scl', utilityCode: 'scl', token: usage.token };
  },
};
