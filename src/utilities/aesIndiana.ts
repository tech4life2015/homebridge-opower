/**
 * AES Indiana: Opower sends the browser to myaccount.aesindiana.com to sign in, and SAML forms
 * bring it back with an Opower session cookie. Follows the AES Indiana module of
 * https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import { parseForms } from './html.js';
import type { OpowerUtility } from './types.js';

const OPOWER_HOST = 'aesi.opower.com';
const START = `https://${OPOWER_HOST}/ei/x/dashboard`;

/** Where a sign-in form may be sent. */
function allowed(url: URL): boolean {
  return url.protocol === 'https:' && (
    url.hostname === 'myaccount.aesindiana.com'
    || url.hostname.endsWith('.identity.oraclecloud.com')
    || url.hostname === OPOWER_HOST
  );
}

function target(action: string | null, page: string): URL {
  const url = new URL(action || page, page);
  if (!allowed(url)) {
    throw new ServiceError(`AES Indiana's sign-in sent a form to an unexpected site (${url.hostname})`);
  }
  return url;
}

/** Submit the pages' automatic SAML forms until the browser is back on Opower. */
async function finishHandOff(http: HttpSession, page: string, html: string): Promise<void> {
  for (let step = 0; step < 5; step++) {
    if (new URL(page).hostname === OPOWER_HOST) {
      return;
    }
    const forms = parseForms(html);
    const form = forms.find((item) => 'SAMLResponse' in item.inputs || 'OCIS_REQ_SP' in item.inputs);
    if (!form) {
      if (forms.some((item) => item.hasPassword)) {
        throw new AuthError('AES Indiana rejected this username or password');
      }
      throw new ServiceError(`AES Indiana's sign-in stopped on an unexpected page (${new URL(page).hostname})`);
    }
    html = await http.text(target(form.action, page).href, { form: form.inputs });
    page = http.lastUrl;
  }
  if (new URL(page).hostname !== OPOWER_HOST) {
    throw new ServiceError('AES Indiana\'s sign-in did not reach Opower');
  }
}

export const aesIndiana: OpowerUtility = {
  id: 'aesindiana',
  name: 'AES Indiana',
  shortName: 'AES Indiana',
  website: 'aesindiana.com',
  timeZone: 'America/Indiana/Indianapolis',
  tested: false,
  passwordNote: 'Sent only to myaccount.aesindiana.com.',
  async login({ http, username, password }) {
    let html = await http.text(START);
    let page = http.lastUrl;
    if (new URL(page).hostname !== 'myaccount.aesindiana.com') {
      throw new ServiceError(`AES Indiana's usage page sent the sign-in to an unexpected site (${new URL(page).hostname})`);
    }
    const loginForm = parseForms(html).find((form) => form.hasPassword);
    if (loginForm) {
      const filled = new Set<string>();
      for (const name of Object.keys(loginForm.inputs)) {
        if (name.toLowerCase().includes('username')) {
          loginForm.inputs[name] = username;
          filled.add('username');
        } else if (name.toLowerCase().includes('password')) {
          loginForm.inputs[name] = password;
          filled.add('password');
        }
      }
      if (filled.size !== 2) {
        throw new ServiceError('The AES Indiana login page has changed (username or password box not found)');
      }
      const response = await http.request(target(loginForm.action, page).href, {
        form: loginForm.inputs, headers: { referer: page }, allowErrors: true,
      });
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel();
        throw new AuthError('AES Indiana rejected this username or password');
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new ServiceError(`AES Indiana sign-in answered HTTP ${response.status}`, response.status);
      }
      html = await response.text();
      page = http.lastUrl;
    }
    await finishHandOff(http, page, html);
    return { subdomain: 'aesi', utilityCode: 'aesi', token: null };
  },
};
