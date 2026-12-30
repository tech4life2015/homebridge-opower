/**
 * PG&E: its Salesforce account site signs in, asks for a code by email or text on a new device,
 * and then remembers this server with a pair of cookies. The usage token comes from the account
 * site's usage page. Follows the PG&E module of https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, MfaRequired, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import type { MfaHandler, OpowerUtility } from './types.js';

const SITE = 'https://myaccount.pge.com';

type Json = Record<string, unknown>;

function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

/** Salesforce's page actions take each JSON part as its own form field. */
async function apex(http: HttpSession, body: Json): Promise<Json> {
  const form = Object.fromEntries(Object.entries(body).map(([key, value]) => [
    key, typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value),
  ]));
  return asObject(await http.anyJson(`${SITE}/myaccount/s/sfsites/aura?aura.ApexAction.execute=1`, {
    form, headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
  }));
}

function loginAction(classname: string, method: string, params: Json): Json {
  return {
    message: { actions: [{ descriptor: 'aura://ApexActionController/ACTION$execute', params: { classname, method, params } }] },
    'aura.context': { app: 'siteforce:loginApp2' },
    'aura.pageURI': '/myaccount/s/login/',
    'aura.token': 'null',
  };
}

async function dashboardAction(http: HttpSession, auraToken: string, classname: string, method: string, params?: Json): Promise<Json> {
  const reply = await apex(http, {
    message: {
      actions: [{
        descriptor: 'aura://ApexActionController/ACTION$execute',
        params: { classname, method, ...(params ? { params } : {}) },
      }],
    },
    'aura.context': { app: 'siteforce:communityApp' },
    'aura.pageURI': '/myaccount/s/',
    'aura.token': auraToken,
  });
  const action = asObject((Array.isArray(reply.actions) ? reply.actions : [])[0]);
  if (action.state !== 'SUCCESS') {
    throw new ServiceError(`PG&E's account site refused ${method}`);
  }
  return action;
}

function returnValue(reply: Json): Json {
  const action = asObject((Array.isArray(reply.actions) ? reply.actions : [])[0]);
  return asObject(asObject(action.returnValue).returnValue);
}

async function opowerToken(http: HttpSession): Promise<string> {
  const page = await http.text(`${SITE}/myaccount/apex/MyAcct_VF_BillInsights_OpowerDataBrowser`);
  const token = page.match(/let tokenFromApex = '([^']*)'/)?.[1];
  if (!token) {
    throw new ServiceError('PG&E\'s usage page did not include a usage-data token');
  }
  return token;
}

function codeHandler(http: HttpSession, password: string, challenge: Json): MfaHandler {
  let choice = '';
  return {
    async options() {
      const options: Record<string, string> = {};
      if (challenge.EmailVal) {
        options.Email = `Email to ${String(challenge.EmailVal)}`;
      }
      if (challenge.PhoneVal) {
        options.Phone = `Text to ${String(challenge.PhoneVal)}`;
      }
      return options;
    },
    async select(optionId) {
      choice = optionId;
      const reply = await apex(http, loginAction('MyAcct_Apex_CustomMFAController', 'handleChoiceofMFA', {
        username: challenge.retencrUsrname, selectedChoice: optionId, isforgotpassword: false,
      }));
      const result = returnValue(reply);
      if (String(result.retMessage ?? '').toLowerCase() !== 'success') {
        throw new ServiceError(`PG&E could not send the code: ${String(result.retMessage ?? 'no reason given')}`);
      }
    },
    async submit(code) {
      const reply = await apex(http, loginAction('MyAcct_Apex_CustomMFAController', 'verifySignInCode', {
        input: {
          authCode: code, password, encToken: challenge.encryptedTFT, usernameVal: challenge.retencrUsrname,
          isForgotPasswordFlow: false, otpType: choice,
        },
      }));
      const result = returnValue(reply);
      if (String(result.returnResponse ?? '').toLowerCase() !== 'success') {
        throw new AuthError('PG&E did not accept that code');
      }
      const wrapper = asObject(result.wrapperObj);
      if (!wrapper.encryptedKey) {
        throw new ServiceError('PG&E accepted the code but did not remember this server');
      }
      return { browsercookie: wrapper.retencrUsrname, validationCookie: wrapper.encryptedKey, expiryDateTime: wrapper.expiryDateTime };
    },
  };
}

export const pge: OpowerUtility = {
  id: 'pge',
  name: 'Pacific Gas and Electric',
  shortName: 'PG&E',
  website: 'pge.com',
  timeZone: 'America/Los_Angeles',
  tested: false,
  codes: 'remembered',
  passwordNote: 'Sent only to myaccount.pge.com.',
  async login({ http, username, password, loginData }) {
    const reply = await apex(http, loginAction('MyAcct_customLoginLWCController', 'login', {
      username,
      password,
      browsercookie: loginData.browsercookie ?? 'null',
      validationCookie: loginData.validationCookie ?? 'null',
    }));
    const action = asObject((Array.isArray(reply.actions) ? reply.actions : [])[0]);
    if (action.state !== 'SUCCESS') {
      throw new AuthError('PG&E rejected this username or password');
    }
    const result = returnValue(reply);
    const message = String(result.retMessage ?? '');
    if (message === 'verifymfa :' || message === 'missedyou') {
      throw new MfaRequired('PG&E wants a sign-in code', codeHandler(http, password, result));
    }
    const next = URL.parse(message);
    if (next?.protocol !== 'https:' || !next.hostname.endsWith('.pge.com')) {
      // An address can carry session details, so only its site goes into the log and the settings page.
      const detail = next?.hostname ? ` (it sent the sign-in to ${next.hostname})` : message ? `: ${message}` : '';
      throw new AuthError(`PG&E did not accept this login${detail}`);
    }
    await (await http.request(next.href)).body?.cancel();
    await (await http.request(`${SITE}/myaccount/s/`)).body?.cancel();
    const auraToken = await http.cookie(`${SITE}/myaccount/s/`, /^__Host-ERIC_PROD/);
    if (!auraToken) {
      throw new ServiceError('PG&E\'s account site did not finish the sign-in');
    }
    for (const [classname, method] of [
      ['MyAcct_OneTrustIntegrationController', 'generateToken'],
      ['MyAcct_AccountCacheHandler', 'copyToSessionCacheForUser'],
    ] as const) {
      await dashboardAction(http, auraToken, classname, method);
    }
    const token = await opowerToken(http);

    /** The first token covers the account picked on the dashboard. Pick each in turn for the others. */
    async function* accountTokens(): AsyncGenerator<string | null> {
      let numbers: string[];
      try {
        const cache = asObject(asObject((await dashboardAction(http, auraToken!, 'MyAcct_AccountCacheHandler', 'getSessionCacheVarLWC'))
          .returnValue).returnValue);
        numbers = [...new Set((JSON.parse(String(cache.userAccounts ?? '[]')) as Json[]).map((item) => String(item.value)))];
      } catch {
        yield null;
        return;
      }
      if (numbers.length < 2) {
        return;
      }
      for (const number of numbers) {
        try {
          await dashboardAction(http, auraToken!, 'MyAcct_AccountCacheHandler', 'setBillingAccountSelection', {
            ccspAccountId: number, isContinuation: false,
          });
          yield await opowerToken(http);
        } catch {
          yield null;
        }
      }
    }
    return { subdomain: 'pge', utilityCode: 'pge', token, accountTokens };
  },
};
