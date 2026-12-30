/**
 * SMUD: the myaccount.smud.org login, then Okta and Oracle Identity Cloud hand the session to
 * Opower, which keeps it in a cookie. Follows the SMUD module of
 * https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import { parseForms } from './html.js';
import type { OpowerUtility } from './types.js';

const ACCOUNT_SITE = 'https://myaccount.smud.org';
const IDCS = 'https://idcs-8d184356671642c58ea38b42e6420ed2.identity.oraclecloud.com';

function input(html: string, name: string): string | undefined {
  for (const form of parseForms(html)) {
    if (form.inputs[name]) {
      return form.inputs[name];
    }
  }
  return undefined;
}

export const smud: OpowerUtility = {
  id: 'smud',
  name: 'Sacramento Municipal Utility District',
  shortName: 'SMUD',
  website: 'smud.org',
  timeZone: 'America/Los_Angeles',
  tested: false,
  passwordNote: 'Sent only to myaccount.smud.org.',
  async login({ http, username, password }) {
    const loginPage = await http.text(`${ACCOUNT_SITE}/`);
    const verification = input(loginPage, '__RequestVerificationToken');
    if (!verification) {
      throw new ServiceError('The SMUD login page has changed (verification token not found)');
    }
    const signedIn = await http.text(`${ACCOUNT_SITE}/`, {
      form: { Lang: 'en', UserID: username, Password: password, __RequestVerificationToken: verification },
    });
    if (signedIn.includes('could not be authenticated')) {
      throw new AuthError('SMUD rejected this username or password');
    }
    const usage = await http.request(`${ACCOUNT_SITE}/manage/opowerresidential/energyusage`);
    await usage.body?.cancel();
    // The last redirect names the Okta page to open next.
    const lastRedirect = http.lastChain.at(-2);
    const oktaUrl = lastRedirect ? new URL(lastRedirect).searchParams.get('redirectUrl') : null;
    const okta = oktaUrl ? URL.parse(oktaUrl) : null;
    if (okta?.protocol !== 'https:' || okta.hostname !== 'smud.okta.com') {
      throw new ServiceError('SMUD\'s usage page did not lead to its sign-in service');
    }
    const samlResponse = input(await http.text(okta.href), 'SAMLResponse');
    if (!samlResponse) {
      throw new ServiceError('SMUD\'s sign-in service did not hand over the session');
    }
    const transition = await http.request(`${ACCOUNT_SITE}/signin/ssotransition`);
    await transition.body?.cancel();
    const sso = await http.text(`${IDCS}/fed/v1/sp/sso`, {
      form: { SAMLResponse: samlResponse, RelayState: 'https://smud.opower.com/ei/app/myEnergyUse' },
    });
    const ocis = input(sso, 'OCIS_REQ_SP');
    if (!ocis) {
      throw new ServiceError('Opower\'s sign-in service for SMUD changed (session form not found)');
    }
    // This ends on Opower with its session cookie set.
    const done = await http.request(`${IDCS}/sso/v1/user/login`, { form: { OCIS_REQ_SP: ocis } });
    await done.body?.cancel();
    return { subdomain: 'smud', utilityCode: 'smud', token: null };
  },
};
