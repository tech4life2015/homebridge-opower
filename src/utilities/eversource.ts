/**
 * Eversource: eversource.com checks the login and may ask for a code by text or email, which it
 * then remembers; Okta issues a token through a PKCE flow; the account site hands out the Opower
 * token. Follows the Eversource module of https://github.com/tronikos/opower (Apache-2.0).
 */
import { createHash, randomBytes } from 'node:crypto';

import { AuthError, MfaRequired, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import type { MfaHandler, OpowerUtility } from './types.js';

const SITE = 'https://www.eversource.com';
const LOGIN_PAGE = `${SITE}/security/account/Login`;
const OKTA = 'https://eversource-external.okta.com';
const ISSUER = `${OKTA}/oauth2/ausrjxam6icWYMIj41t7`;
const CLIENT_ID = '0oarjx5m8i3r1586a1t7';
const PAGE_SIZE = 5;
const MAX_ACCOUNTS = 50;

type Json = Record<string, unknown>;

function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

function mask(value: string): string {
  if (value.includes('@')) {
    const [local = '', domain = ''] = value.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
  }
  const digits = value.replace(/\D/g, '');
  return digits.length >= 4 ? `***-***-${digits.slice(-4)}` : '***';
}

/** Undo the JavaScript string escapes the authorize page puts in the code. */
function unescapeJs(value: string): string {
  return value
    .replace(/\\x([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\(.)/g, '$1');
}

function codeHandler(http: HttpSession, userId: string, factors: Json[], headers: Record<string, string>): MfaHandler {
  let factorId = '';
  return {
    async options() {
      const options: Record<string, string> = {};
      for (const factor of factors) {
        if (factor.status !== 'ACTIVE' || !factor.id) {
          continue;
        }
        const profile = asObject(factor.profile);
        if (factor.factorType === 'sms') {
          options[String(factor.id)] = `Text to ${mask(String(profile.phoneNumber ?? factor.value ?? ''))}`;
        } else if (factor.factorType === 'email') {
          options[String(factor.id)] = `Email to ${mask(String(factor.value ?? profile.email ?? ''))}`;
        }
      }
      return options;
    },
    async select(optionId) {
      factorId = optionId;
      const reply = await http.json(`${SITE}/security/api/OktaMFA/IssueMFAFactor`, { json: { userId, factorId }, headers });
      if (reply.factorResult !== 'CHALLENGE') {
        throw new ServiceError('Eversource did not send a code');
      }
    },
    async submit(code) {
      const reply = await http.json(`${SITE}/security/api/OktaMFA/VerifyMFAFactor`, {
        json: { userId, factorId, passCode: code.trim(), mfaRememberMe: true },
        headers,
      });
      if (reply.invalidPasscode || reply.factorResult !== 'SUCCESS') {
        throw new AuthError('Eversource did not accept that code');
      }
      if (!reply.mfaRememberMeData) {
        throw new ServiceError('Eversource accepted the code but did not remember this server');
      }
      return { mfa_remember_me_data: reply.mfaRememberMeData };
    },
  };
}

async function accountIds(http: HttpSession, bearer: Record<string, string>): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; ids.length < MAX_ACCOUNTS; page++) {
    const response = await http.request(`${SITE}/cg/customer/api/account?pageNumber=${page}&pageSize=${PAGE_SIZE}`, {
      headers: bearer, allowErrors: true,
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (ids.length === 0) {
        throw new ServiceError(`Eversource would not list this login's accounts (HTTP ${response.status})`, response.status);
      }
      break;
    }
    const raw = asObject(await response.json().catch(() => ({}))).Accounts;
    const accounts = (Array.isArray(raw) ? raw : []).map(asObject);
    const fresh = accounts
      .map((account) => String(account.BillingAccountIdentifier ?? ''))
      .filter((id) => id && !ids.includes(id));
    if (fresh.length === 0) {
      break;
    }
    ids.push(...fresh);
    if (accounts.length < PAGE_SIZE) {
      break;
    }
  }
  return ids;
}

export const eversource: OpowerUtility = {
  id: 'eversource',
  name: 'Eversource',
  shortName: 'Eversource',
  website: 'eversource.com',
  timeZone: 'America/New_York',
  tested: false,
  codes: 'remembered',
  passwordNote: 'Sent only to eversource.com and its Okta sign-in service.',
  async login({ http, username, password, loginData }) {
    const loginHtml = await http.text(LOGIN_PAGE);
    const formToken = loginHtml.match(/&quot;formToken&quot;:&quot;([^&]+)&quot;/)?.[1];
    const headers: Record<string, string> = {
      accept: 'application/json, text/plain, */*', origin: SITE, referer: LOGIN_PAGE,
      ...(formToken ? { __RequestVerificationToken: formToken } : {}),
    };
    const response = await http.request(`${SITE}/security/account/MSLogin`, {
      json: {
        WebId: username, Password: password, RememberID: false, ReturnUrl: '/cg/customer/accountoverview',
        MfaRememberMeData: loginData.mfa_remember_me_data ?? '',
      },
      headers,
      noRedirect: true,
      allowErrors: true,
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new AuthError(`Eversource did not accept this login (HTTP ${response.status})`);
    }
    const reply = asObject(await response.json().catch(() => {
      throw new ServiceError('Eversource\'s sign-in returned an unexpected reply');
    }));
    if (!reply.IsSuccess) {
      const first = Object.values(asObject(reply.Errors))[0];
      throw new AuthError(`Eversource: ${typeof first === 'string' ? first.replace(/<[^>]+>/g, '') : 'login failed'}`);
    }
    if ((reply.status === 'MFA_REQUIRED' || reply.status === 'MFA_CHALLENGE') && !reply.ValidMfaRememberMeData) {
      if (typeof reply.token !== 'string' || !reply.token) {
        throw new ServiceError('Eversource asked for a code but did not say for which user');
      }
      const factors = (Array.isArray(reply.factors) ? reply.factors : []).map(asObject);
      throw new MfaRequired('Eversource wants a sign-in code', codeHandler(http, reply.token, factors, headers));
    }
    const oktaUsername = reply.OktaUsername;
    if (typeof oktaUsername !== 'string' || !oktaUsername) {
      throw new ServiceError('Eversource\'s sign-in did not name the account');
    }

    const authn = await http.request(`${OKTA}/api/v1/authn`, {
      json: { username: oktaUsername, password },
      headers: { accept: 'application/json', origin: SITE, referer: `${SITE}/` },
      allowErrors: true,
    });
    const authnReply = asObject(await authn.json().catch(() => ({})));
    if (!authn.ok || authnReply.status !== 'SUCCESS' || typeof authnReply.sessionToken !== 'string') {
      throw new AuthError(`Eversource's sign-in service refused the login (${String(authnReply.status ?? authn.status)})`);
    }

    const verifier = randomBytes(32).toString('base64url');
    const params = new URLSearchParams({
      client_id: CLIENT_ID,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      nonce: randomBytes(32).toString('base64url'),
      prompt: 'none',
      redirect_uri: LOGIN_PAGE,
      response_mode: 'okta_post_message',
      response_type: 'code',
      sessionToken: authnReply.sessionToken,
      state: randomBytes(32).toString('base64url'),
      scope: 'openid email',
    });
    const authorize = await http.text(`${ISSUER}/v1/authorize?${params}`, { headers: { accept: 'text/html', referer: `${SITE}/` } });
    const code = authorize.match(/data\.code\s*=\s*'([^']+)'/)?.[1];
    if (!code) {
      throw new ServiceError('Eversource\'s sign-in service did not issue an authorization code');
    }
    const token = await http.json(`${ISSUER}/v1/token`, {
      form: { client_id: CLIENT_ID, redirect_uri: LOGIN_PAGE, grant_type: 'authorization_code', code_verifier: verifier, code: unescapeJs(code) },
      headers: { accept: 'application/json', origin: SITE, referer: `${SITE}/` },
    });
    if (typeof token.access_token !== 'string' || !token.access_token) {
      throw new ServiceError('Eversource\'s sign-in service did not issue a token');
    }
    const bearer = { authorization: `Bearer ${token.access_token}`, accept: 'application/json' };

    const ids = await accountIds(http, bearer);
    if (ids.length === 0) {
      throw new AuthError('This Eversource login has no accounts');
    }
    let failures = 0;
    for (const id of ids) {
      const widget = await http.request(`${SITE}/cg/customer/api/accountbilling/getOpowerWidgetData/${encodeURIComponent(id)}`, {
        headers: bearer, allowErrors: true,
      }).catch(() => undefined);
      if (!widget?.ok) {
        await widget?.body?.cancel();
        failures++;
        continue;
      }
      const jwt = asObject(await widget.json().catch(() => ({}))).jwtToken;
      if (typeof jwt === 'string' && jwt) {
        return { subdomain: 'ever', utilityCode: 'ever', token: jwt };
      }
    }
    if (failures > 0) {
      throw new ServiceError('Eversource did not hand out usage data for any account');
    }
    throw new AuthError('None of this Eversource login\'s accounts has usage data');
  },
};
