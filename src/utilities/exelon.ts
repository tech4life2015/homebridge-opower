/**
 * Exelon's utilities (ComEd, BGE, PECO, Pepco, Delmarva, Atlantic City Electric) sign in through
 * Azure AD B2C, as their mobile apps do, and always ask for a code sent by email or text. After the
 * code, a refresh token lets later sign-ins skip it until Exelon asks again.
 * Follows the Exelon modules of https://github.com/tronikos/opower (Apache-2.0).
 */
import { createHash, randomBytes } from 'node:crypto';

import { AuthError, MfaRequired, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import type { MfaHandler, OpowerSession, OpowerUtility } from './types.js';

type Json = Record<string, unknown>;

/** Exelon's own domain, which hosts the shared sign-in of its Pepco Holdings utilities. */
const EXELON_DOMAIN = 'exeloncorp.com';

interface ExelonDetails {
  id: string;
  name: string;
  shortName: string;
  timeZone: string;
  loginDomain: string;
  euDomain: string;
  clientId: string;
  mobileId: string;
  /** Pepco and Delmarva keep Maryland homes on one subdomain and the rest on another. */
  subdomain: string | { maryland: string; other: string };
}

function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

function readVariable(html: string, name: string): Json | undefined {
  // Each variable sits on its own line, closed by ; and the end of the line or script.
  const match = html.match(new RegExp(`var ${name} = ({.*?});\\s*(?:<\\/script>|$)`, 'm'));
  if (!match) {
    return undefined;
  }
  try {
    return asObject(JSON.parse(match[1]!));
  } catch {
    return undefined;
  }
}

/** One B2C conversation: the address it is on, its page settings, and the PKCE secret. */
class B2c {
  base: string;
  settings: Json = {};
  refreshToken: string;
  private bearer = '';
  private activeAccounts?: Json[];
  private readonly verifier = randomBytes(32).toString('base64url');
  private readonly challenge = createHash('sha256').update(this.verifier).digest('base64url');

  constructor(
    private readonly http: HttpSession,
    private readonly details: ExelonDetails,
    base: string,
    refreshToken: string,
  ) {
    this.base = base;
    this.refreshToken = refreshToken;
  }

  private get policy(): string {
    return String(asObject(this.settings.hosts).policy ?? '');
  }

  /** Mobile apps get a refresh token, so start the sign-in as the mobile app does. */
  async loadMobile(authorizePath: string): Promise<void> {
    const params = new URLSearchParams({
      p: 'B2C_1A_SignIn_Mobile',
      client_id: this.details.clientId,
      nonce: 'defaultNonce',
      redirect_uri: `${this.details.mobileId}://auth`,
      scope: 'openid offline_access',
      response_type: 'code',
      code_challenge: this.challenge,
      code_challenge_method: 'S256',
      prompt: 'login',
    });
    const settings = readVariable(await this.http.text(`https://${authorizePath}?${params}`), 'SETTINGS');
    if (!settings) {
      throw new ServiceError(`${this.details.shortName}'s sign-in page has changed (settings not found)`);
    }
    this.settings = { ...settings, api: 'SelfAsserted' };
  }

  /** A page of the B2C flow. With follow false, returns the address it redirects to. */
  async get(path: string, follow = true): Promise<{ html: string; path: string; host: string; location?: string }> {
    let url = `https://${this.base}/${path}`;
    if (Object.keys(this.settings).length > 0) {
      const params = new URLSearchParams({
        csrf_token: String(this.settings.csrf ?? ''),
        tx: String(this.settings.transId ?? ''),
        p: this.policy,
        diags: JSON.stringify({ pageViewId: this.settings.pageViewId ?? '', pageId: this.settings.api ?? '', trace: [] }),
      });
      url = `https://${this.base}/api/${String(this.settings.api ?? '')}/${path}?${params}`;
    }
    const response = await this.http.request(url, { noRedirect: !follow });
    if (!follow) {
      await response.body?.cancel();
      return { html: '', path: '', host: '', location: response.headers.get('location') ?? '' };
    }
    const html = await response.text();
    const settings = readVariable(html, 'SETTINGS');
    if (!settings) {
      throw new ServiceError(`${this.details.shortName}'s sign-in returned an unexpected page`);
    }
    this.settings = settings;
    const final = new URL(this.http.lastUrl);
    return { html, path: final.pathname, host: final.host };
  }

  /** A form step of the B2C flow. B2C reports errors in the reply, not with HTTP status. */
  async post(path: string, form: Record<string, string>, step: string): Promise<Json> {
    const api = String(this.settings.api ?? '');
    const params = new URLSearchParams({ tx: String(this.settings.transId ?? ''), p: this.policy });
    const reply = asObject(await this.http.anyJson(`https://${this.base}/${path ? `${api}/${path}` : api}?${params}`, {
      form,
      headers: { 'x-csrf-token': String(this.settings.csrf ?? ''), 'x-requested-with': 'XMLHttpRequest' },
    }));
    const status = String(reply.status ?? '');
    if (status !== '200') {
      const message = typeof reply.message === 'string' ? reply.message : 'no reason given';
      if (['400', '401', '403'].includes(status)) {
        throw new AuthError(`${this.details.shortName} refused the ${step}: ${message}`);
      }
      throw new ServiceError(`${this.details.shortName} answered ${status} during the ${step}: ${message}`);
    }
    return reply;
  }

  /** Empty when B2C refused the refresh token, so the caller asks for a new code. */
  private async token(form: Record<string, string>): Promise<Json> {
    const response = await this.http.request(`https://${this.base}/oauth2/v2.0/token`, { form, allowErrors: true });
    if ([400, 401, 403].includes(response.status)) {
      await response.body?.cancel();
      return {};
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceError(`${this.details.shortName} could not refresh its sign-in (HTTP ${response.status})`, response.status);
    }
    return asObject(await response.json().catch(() => ({})));
  }

  async opowerToken(accountNumber: string): Promise<string> {
    const scope = this.base.match(/\/(.*)\.onmicrosoft\.com\//)?.[1] ?? this.details.euDomain.replace('eudapi.', 'euazure');
    const reply = await this.token({
      grant_type: 'refresh_token',
      response_type: 'token',
      scope: `https://${scope}.onmicrosoft.com/opower/opower_connect`,
      client_id: this.details.clientId,
      refresh_token: this.refreshToken,
      nonce: accountNumber,
    });
    return typeof reply.access_token === 'string' ? reply.access_token : '';
  }

  /** A new access token from the refresh token, or from the code the sign-in redirect carried. */
  async signIn(redirect?: string): Promise<boolean> {
    let reply: Json;
    if (redirect) {
      const code = redirect.replace(`${this.details.mobileId}://auth/?code=`, '');
      reply = await this.token({
        grant_type: 'authorization_code',
        scope: `openid offline_access ${this.details.clientId}`,
        client_id: this.details.clientId,
        code,
        code_verifier: this.verifier,
        redirect_uri: this.details.mobileId,
      });
    } else {
      reply = await this.token({
        grant_type: 'refresh_token',
        response_type: 'token',
        scope: `openid offline_access ${this.details.clientId}`,
        client_id: this.details.clientId,
        refresh_token: this.refreshToken,
      });
    }
    if (typeof reply.access_token !== 'string' || !reply.access_token) {
      return false;
    }
    this.bearer = reply.access_token;
    if (typeof reply.refresh_token === 'string' && reply.refresh_token) {
      this.refreshToken = reply.refresh_token;
    }
    return true;
  }

  /** Active accounts, as the mobile app lists them. Accounts left behind after a move are inactive. */
  async accounts(): Promise<Json[]> {
    if (this.activeAccounts) {
      return this.activeAccounts;
    }
    const reply = await this.http.json(`https://${this.details.euDomain}/mobile/custom/auth/accounts`, {
      headers: { authorization: `Bearer ${this.bearer}` },
    });
    if (reply.success !== true) {
      throw new AuthError(`${this.details.shortName} would not list this login's accounts`);
    }
    this.activeAccounts = (Array.isArray(reply.data) ? reply.data : []).map(asObject).filter((account) => account.status === 'Active');
    return this.activeAccounts;
  }

  async defaultAccount(): Promise<Json> {
    const accounts = await this.accounts();
    if (accounts.length === 0) {
      throw new AuthError(`This ${this.details.shortName} login has no active accounts`);
    }
    return accounts.find((account) => account.isDefaultProfile === true) ?? accounts[0]!;
  }
}

/**
 * Only what a later sign-in needs: the number that asks for an Opower token, and what picks the
 * Opower subdomain. The full record also holds the service address, which stays out of the file.
 */
function savedAccount(account: Json): Json {
  const premise = asObject((Array.isArray(account.PremiseInfo) ? account.PremiseInfo : [])[0]);
  const state = asObject(asObject(premise.mainAddress).townDetail).stateOrProvince;
  return {
    accountNumber: account.accountNumber,
    isResidential: account.isResidential,
    PremiseInfo: [{ mainAddress: { townDetail: { stateOrProvince: state } } }],
  };
}

function codeHandler(b2c: B2c, fields: Json, details: ExelonDetails): MfaHandler {
  const targets: Record<string, string> = {};
  let choice = 'Unknown';
  return {
    async options() {
      let phoneOff = false;
      let emailOnly = false;
      for (const field of (Array.isArray(fields.AttributeFields) ? fields.AttributeFields : []).map(asObject)) {
        if (field.ID === 'extension_isMFAEnabled' && field.PRE === 'False') {
          phoneOff = true;
        }
        if (field.ID === 'emailVerificationControl') {
          for (const display of (Array.isArray(field.DISPLAY_FIELDS) ? field.DISPLAY_FIELDS : []).map(asObject)) {
            if (display.ID === 'displayEmailAddress') {
              targets.Email = String(display.PRE ?? '');
              emailOnly = true;
            }
          }
        }
        if (field.ID === 'displayEmailAddress') {
          targets.Email = String(field.PRE ?? '');
        }
        if (field.ID === 'displayPhoneNumber') {
          targets.Text = String(field.PRE ?? '');
        }
      }
      if (phoneOff && emailOnly) {
        choice = 'Bypass';
      }
      return Object.fromEntries(Object.entries(targets).map(([id, where]) => [id, `${id === 'Text' ? 'Text to' : 'Email to'} ${where}`]));
    },
    async select(optionId) {
      if (choice !== 'Bypass') {
        choice = optionId;
        await b2c.post('', {
          displayEmailAddress: targets.Email ?? '',
          displayPhoneNumber: targets.Text ?? '',
          mfaEnabledRadio: choice,
          request_type: 'RESPONSE',
        }, 'code setup');
        await b2c.get('confirmed');
      }
      if (choice === 'Text') {
        await b2c.post('DisplayControlAction/vbeta/textVerificationControl/SendCode', { displayPhoneNumber: targets.Text ?? '' }, 'code request');
      } else {
        await b2c.post('DisplayControlAction/vbeta/emailVerificationControl/SendCode', { displayEmailAddress: targets.Email ?? '' }, 'code request');
      }
    },
    async submit(code) {
      const control = choice === 'Text' ? 'textVerificationControl' : 'emailVerificationControl';
      const form: Record<string, string> = choice === 'Text'
        ? { displayPhoneNumber: targets.Text ?? '', verificationCode: code }
        : { displayEmailAddress: targets.Email ?? '', verificationCode: code };
      await b2c.post(`DisplayControlAction/vbeta/${control}/VerifyCode`, form, 'code');
      await b2c.post('', { ...form, request_type: 'RESPONSE' }, 'code');
      const { location } = await b2c.get('confirmed', false);
      if (!location || !(await b2c.signIn(location))) {
        throw new AuthError(`${details.shortName} did not finish the sign-in after the code`);
      }
      const account = await b2c.defaultAccount();
      return { token: b2c.refreshToken, account: savedAccount(account), base_url: b2c.base };
    },
  };
}

/** Tokens for the login's other active accounts on the same subdomain, for people with more than one home. */
async function* otherAccounts(b2c: B2c, subdomain: string, subdomainFor: (account: Json) => string): AsyncGenerator<string | null> {
  let accounts: Json[];
  try {
    accounts = await b2c.accounts();
  } catch {
    yield null;
    return;
  }
  if (accounts.length < 2) {
    return;
  }
  const seen = new Set<string>();
  for (const account of accounts) {
    const number = String(account.accountNumber ?? '');
    if (!number || seen.has(number) || subdomainFor(account) !== subdomain) {
      continue;
    }
    seen.add(number);
    try {
      yield (await b2c.opowerToken(number)) || null;
    } catch {
      yield null;
    }
  }
}

function exelon(details: ExelonDetails): OpowerUtility {
  const subdomainFor = (account: Json): string => {
    if (typeof details.subdomain === 'string') {
      return details.subdomain;
    }
    const premise = asObject((Array.isArray(account.PremiseInfo) ? account.PremiseInfo : [])[0]);
    const state = asObject(asObject(asObject(premise.mainAddress).townDetail)).stateOrProvince;
    return account.isResidential === true && state === 'MD' ? details.subdomain.maryland : details.subdomain.other;
  };

  return {
    id: details.id,
    name: details.name,
    shortName: details.shortName,
    website: details.loginDomain.replace(/^secure\./, ''),
    timeZone: details.timeZone,
    tested: false,
    codes: 'remembered',
    passwordNote: `Sent only to ${details.shortName}'s sign-in service.`,
    async login({ http, username, password, loginData }): Promise<OpowerSession> {
      const saved = asObject(loginData.account);
      const b2c = new B2c(http, details, String(loginData.base_url ?? details.loginDomain), String(loginData.token ?? ''));

      if (saved.accountNumber && b2c.refreshToken && (await b2c.signIn())) {
        const opower = await b2c.opowerToken(String(saved.accountNumber));
        if (opower) {
          // B2C hands out a new refresh token each time. Keep it, so the next sign-in skips the code too.
          loginData.token = b2c.refreshToken;
          const subdomain = subdomainFor(saved);
          return {
            subdomain,
            utilityCode: subdomain,
            token: opower,
            accountTokens: () => otherAccounts(b2c, subdomain, subdomainFor),
          };
        }
      }

      b2c.base = details.loginDomain;
      const start = await b2c.get('Pages/Login.aspx?/login');
      if (!start.path.endsWith('/authorize') || !start.host) {
        throw new ServiceError(`${details.shortName}'s sign-in is down or has changed`);
      }
      // The password goes to this host next, so it has to be the utility's own, Exelon's (Pepco, Delmarva
      // and ACE share secure.exeloncorp.com), or Microsoft's B2C service.
      const site = details.loginDomain.replace(/^secure\./, '');
      const host = start.host.toLowerCase();
      const allowed = [site, EXELON_DOMAIN];
      if (!(allowed.some((domain) => host === domain || host.endsWith(`.${domain}`)) || host.endsWith('.b2clogin.com'))) {
        throw new ServiceError(`${details.shortName}'s sign-in moved to an unexpected site (${host})`);
      }
      const hosts = asObject(b2c.settings.hosts);
      b2c.base = `${start.host}${String(hosts.tenant ?? '')}`.replace(String(hosts.policy ?? ''), 'B2C_1A_SignIn_Mobile');
      // The tenant path comes from the page, so check where the password will really go once it is added.
      if (URL.parse(`https://${b2c.base}/`)?.host.toLowerCase() !== host) {
        throw new ServiceError(`${details.shortName}'s sign-in moved to an unexpected site`);
      }
      await b2c.loadMobile(`${start.host}${start.path}`);
      await b2c.post('', { request_type: 'RESPONSE', signInName: username, password }, 'sign-in');
      const confirmed = await b2c.get('confirmed');
      const fields = readVariable(confirmed.html, 'SA_FIELDS');
      if (!fields) {
        throw new AuthError(`${details.shortName} did not offer a sign-in code, which this plugin needs`);
      }
      throw new MfaRequired(`${details.shortName} wants a sign-in code`, codeHandler(b2c, fields, details));
    },
  };
}

export const exelonUtilities: OpowerUtility[] = [
  {
    id: 'comed', name: 'ComEd', shortName: 'ComEd', timeZone: 'America/Chicago', subdomain: 'cec',
    loginDomain: 'secure.comed.com', euDomain: 'eudapi.comed.com',
    clientId: 'b587ed2d-28a5-462c-8c1f-835f9d73f7c3', mobileId: 'msauth.com.comed.mobile',
  },
  {
    id: 'bge', name: 'Baltimore Gas and Electric', shortName: 'BGE', timeZone: 'America/New_York', subdomain: 'bgec',
    loginDomain: 'secure.bge.com', euDomain: 'eudapi.bge.com',
    clientId: '202e1b60-9ba3-4e49-ab43-a1ebd438aa97', mobileId: 'msauth.com.exelon.mobile.bge',
  },
  {
    id: 'peco', name: 'PECO', shortName: 'PECO', timeZone: 'America/New_York', subdomain: 'peco',
    loginDomain: 'secure.peco.com', euDomain: 'eudapi.peco.com',
    clientId: 'e555f5eb-b9ec-48b8-9452-fa0ed2ddeeda', mobileId: 'msauth.com.exelon.mobile.peco',
  },
  {
    id: 'pepco', name: 'Pepco', shortName: 'Pepco', timeZone: 'America/New_York', subdomain: { maryland: 'pep', other: 'pepd' },
    loginDomain: 'secure.pepco.com', euDomain: 'eudapi.pepco.com',
    clientId: 'bb13a5b0-c61c-4194-960b-c44cebe992c2', mobileId: 'msauth.com.ifactorconsulting.pepco',
  },
  {
    id: 'delmarva', name: 'Delmarva Power', shortName: 'Delmarva Power', timeZone: 'America/New_York',
    subdomain: { maryland: 'dpl', other: 'dpld' },
    loginDomain: 'secure.delmarva.com', euDomain: 'eudapi.delmarva.com',
    clientId: '571ee0e4-c2cc-4d39-b784-6395571cb077', mobileId: 'msauth.com.ifactorconsulting.delmarva',
  },
  {
    id: 'ace', name: 'Atlantic City Electric', shortName: 'ACE', timeZone: 'America/New_York', subdomain: 'ace',
    loginDomain: 'secure.atlanticcityelectric.com', euDomain: 'eudapi.atlanticcityelectric.com',
    clientId: '64930d53-e888-45f9-9b02-aeed39ba48ca', mobileId: 'msauth.com.ifactorconsulting.acelectric',
  },
].map(exelon);

