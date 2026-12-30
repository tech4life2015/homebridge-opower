import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CodeEntry } from '../src/codeEntry.js';
import { collect } from '../src/collector.js';
import { parseConfig } from '../src/config.js';
import { AuthError, CodeNeededError } from '../src/opower/errors.js';
import type { FetchLike } from '../src/opower/http.js';
import { AccountStore, loadLoginData } from '../src/store.js';
import { LocalTime } from '../src/time.js';
import { aepForTest } from '../src/utilities/aep.js';
import { findUtility } from '../src/utilities/index.js';
import { totp } from '../src/utilities/totp.js';
import type { Utility } from '../src/utilities/types.js';

const log = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opower-signins-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

type Handler = (url: URL, body: string, headers: Headers) => Response | Promise<Response> | undefined;
const json = (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data), init);
const html = (text: string, init: ResponseInit = {}) => new Response(text, { headers: { 'content-type': 'text/html' }, ...init });

/** A fake web: each handler answers what it knows, and anything else fails the test. */
function web(handlers: Handler[]) {
  const calls: { url: URL; body: string; headers: Headers }[] = [];
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = init.body ? String(init.body) : '';
    const headers = new Headers(init.headers);
    calls.push({ url, body, headers });
    for (const handler of handlers) {
      const response = await handler(url, body, headers);
      if (response) {
        return response;
      }
    }
    throw new Error(`Unexpected request to ${url.href}`);
  };
  return { fetch, calls, hostsWith: (secret: string) => [...new Set(calls.filter((call) => call.body.includes(secret)).map((call) => call.url.host))] };
}

/** Opower with one hourly electric account, answering REST reads. */
function opower(host: string, check: (headers: Headers) => boolean, options: { root?: string; zone?: string } = {}): Handler {
  const root = options.root ?? '/ei/edge/apis';
  const time = new LocalTime(options.zone ?? 'America/New_York');
  return (url, _body, headers) => {
    if (url.host !== host || !url.pathname.startsWith(root)) {
      return undefined;
    }
    if (!check(headers)) {
      return json({}, { status: 401 });
    }
    if (url.pathname.endsWith('/customers')) {
      return json({ customers: [{ uuid: 'cust-1', utilityAccounts: [{ uuid: 'acct', preferredUtilityAccountId: '55554444', meterType: 'ELEC', readResolution: 'HOUR' }] }] });
    }
    if (url.pathname.endsWith('/graphql')) {
      return json({ errors: [{ message: 'none' }] });
    }
    if (url.pathname.includes('/cost/utilityAccount/acct')) {
      const reads = [];
      const to = Math.min(time.parse(url.searchParams.get('endDate')!), time.parse('2026-07-14'));
      for (let start = Math.max(time.parse(url.searchParams.get('startDate')!), time.parse('2026-07-10')); start < to; start += 3600) {
        reads.push({ startTime: new Date(start * 1000).toISOString(), endTime: new Date((start + 3600) * 1000).toISOString(), value: 1, providedCost: 0.2 });
      }
      return json({ reads });
    }
    return undefined;
  };
}

const configFor = (utility: string, extra = {}) =>
  parseConfig({ platform: 'Opower', utility, username: 'user@example.com', password: 's3cret-pw', historyDays: 7, ...extra });

describe('authenticator codes', () => {
  it('match the RFC 6238 test vectors', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
    expect(totp(secret, 1)).toBe('287082');
    expect(totp(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(() => totp('not base32!', 1)).toThrow();
  });
});

describe('Duquesne Light', () => {
  it('reads the usage token from the usage page and sends the password only to its sign-in service', async () => {
    const fake = web([
      (url, body) => (url.href === 'https://auth.duquesnelight.com/oauth/authorize/login'
        ? (body.includes('password=s3cret-pw') ? html('ok') : html('no', { status: 400 })) : undefined),
      (url) => (url.href === 'https://www.duquesnelight.com/energy-money-savings/my-electric-use'
        ? html('<script src="x.js"></script><script>var c = { "OPowerToken": "duq-token" };</script>') : undefined),
      opower('duq.opower.com', (headers) => headers.get('authorization') === 'Bearer duq-token'),
    ]);
    const [store] = await collect(configFor('duquesne'), [], directory, log, fake.fetch, NOW);
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-13', kwh: 24 });
    expect(fake.hostsWith('s3cret-pw')).toEqual(['auth.duquesnelight.com']);
    await expect(collect(configFor('duquesne', { password: 'wrong' }), [], directory, log, fake.fetch, NOW)).rejects.toThrow(AuthError);
  });
});

describe('Puget Sound Energy', () => {
  it('names a language on every request, since PSE sends "*" to its error page', async () => {
    const languages: (string | null)[] = [];
    const errorPage = () => html('Object moved', { status: 302, headers: { location: '/servererrorpage?aspxerrorpath=/login' } });
    const fake = web([
      (url, _body, headers) => {
        if (url.host !== 'www.pse.com') {
          return undefined;
        }
        languages.push(headers.get('accept-language'));
        const language = headers.get('accept-language');
        if (!language || language === '*') {
          return url.pathname === '/servererrorpage' ? html('error', { status: 500 }) : errorPage();
        }
        return undefined;
      },
      (url) => (url.href === 'https://www.pse.com/en/login'
        ? html('<form><input name="__RequestVerificationToken" type="hidden" value="form-token"></form>') : undefined),
      (url, body) => (url.href === 'https://www.pse.com/api/pseauthentication/AsyncSignIn'
        ? (body.includes('Password=s3cret-pw') && body.includes('__RequestVerificationToken=form-token')
          ? json({}, { headers: { 'set-cookie': 'pse-session=ok; Path=/; Secure' } }) : json({}))
        : undefined),
      (url, _body, headers) => (url.href === 'https://www.pse.com/api/AccountSelector/GetContractAccountJson'
        ? html(headers.get('cookie')?.includes('pse-session=ok') ? '[{"ContractAccount":"1"}]' : '') : undefined),
      (url) => (url.href === 'https://www.pse.com/en/account-and-billing/my-usage/view-my-usage'
        ? html('<script>var accessToken = "pse-token";</script>') : undefined),
      opower('pse.opower.com', (headers) => headers.get('authorization') === 'Bearer pse-token', { zone: 'America/Los_Angeles' }),
    ]);
    const [store] = await collect(configFor('pse'), [], directory, log, fake.fetch, NOW);
    expect(store!.latestCompleteDay()?.kwh).toBe(24);
    expect(languages.length).toBeGreaterThanOrEqual(4);
    expect(languages.every((language) => language && language !== '*')).toBe(true);
    expect(fake.hostsWith('s3cret-pw')).toEqual(['www.pse.com']);
    await expect(collect(configFor('pse', { password: 'wrong' }), [], directory, log, fake.fetch, NOW)).rejects.toThrow(AuthError);
  });
});

describe('older Opower self-service portals', () => {
  it('signs in on Opower, names the account in each request, and falls back to the service list', async () => {
    const fake = web([
      (url, body) => (url.href === 'https://dss-lus.opower.com/webcenter/edge/apis/identity-management-v1/cws/v1/lus/login'
        ? (body.includes('password=s3cret-pw') ? json({ sessionToken: 'lus-token' }) : json({}, { status: 401 })) : undefined),
      (url, _body, headers) => {
        if (url.host !== 'dss-lus.opower.com') {
          return undefined;
        }
        const entities = headers.get('opower-selected-entities') ?? '';
        if (headers.get('authorization') !== 'Bearer lus-token' || !entities.includes('urn:session:account:provider:dsst')) {
          return json({}, { status: 401 });
        }
        if (url.pathname.endsWith('/connectedaccounts')) {
          return json({ accounts: [{ accountId: '111', premises: [] }, { accountId: '222', premises: [{}] }] });
        }
        if (url.pathname.endsWith('/customers')) {
          return json({}, { status: 403 });
        }
        if (url.pathname.endsWith('/serviceAgreements')) {
          expect(entities).toContain('urn:session:account:222');
          return json({ serviceAgreements: [{ saId: 'sa-e', serviceType: 'ELECTRIC' }, { saId: 'sa-w', serviceType: 'WATER' }] });
        }
        if (url.pathname.endsWith('/graphql')) {
          return json({ errors: [{ message: 'none' }] });
        }
        if (url.pathname.includes('/cost/utilityAccount/sa-e')) {
          expect(url.pathname.startsWith('/webcenter/')).toBe(true);
          return json({ reads: [{ startTime: '2026-07-12T00:00:00-05:00', endTime: '2026-07-13T00:00:00-05:00', value: 30, providedCost: 4 }] });
        }
        return undefined;
      },
    ]);
    const [store] = await collect(configFor('lus'), [], directory, log, fake.fetch, NOW);
    expect(store!.account).toMatchObject({ uuid: 'sa-e', hourly: false });
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-12', kwh: 30, cost: 4 });
  });
});

describe('AEP', () => {
  it('finds its Opower subdomain, waits for the token, and reads usage through GraphQL', async () => {
    let tokenAsks = 0;
    const time = new LocalTime('America/New_York');
    const fake = web([
      (url, body) => {
        if (url.href !== 'https://www.example-aep.com/account/usage/') {
          return undefined;
        }
        if (!body) {
          return html('<form><input name="__VIEWSTATE" value="vs"><input name="ctl00$UserID"><input name="ctl00$Password" type="password"></form>');
        }
        return body.includes('ctl00%24Password=s3cret-pw') && body.includes('__VIEWSTATE=vs')
          ? html('<script>var u = "https://aepo.opower.com/ei/x";</script>')
          : html('<div class="error"><p>Wrong password</p></div>');
      },
      (url) => (url.pathname === '/account/oauth/ValidToken'
        ? json(++tokenAsks < 2 ? [{ data: {} }] : [{ data: { AccessToken: 'aep-token' } }]) : undefined),
      (url, body, headers) => {
        if (url.host !== 'aepo.opower.com' || headers.get('authorization') !== 'Bearer aep-token') {
          return undefined;
        }
        if (url.pathname.endsWith('/customers')) {
          return json({ customers: [{ uuid: 'c', utilityAccounts: [{ uuid: 'acct', preferredUtilityAccountId: '987', meterType: 'ELEC', readResolution: 'HOUR' }] }] });
        }
        if (url.pathname.includes('DataBrowser')) {
          return json({}, { status: 403 });
        }
        if (url.pathname.endsWith('/graphql')) {
          const request = JSON.parse(body) as { query: string; variables?: { timeInterval: string } };
          if (!request.variables) {
            return json({ errors: [{ message: 'no forecast' }] });
          }
          const [from, to] = request.variables.timeInterval.split('/').map((value) => time.parse(value));
          const reads = [];
          for (let start = Math.max(from!, time.parse('2026-07-12')); start < Math.min(to!, time.parse('2026-07-14')); start += 3600) {
            reads.push({
              timeInterval: `${new Date(start * 1000).toISOString()}/${new Date((start + 3600) * 1000).toISOString()}`,
              measuredAmount: { value: 2 }, monetaryAmount: { value: 0.3 },
            });
          }
          return json({ data: { billingAccountByAuthContext: { serviceAgreementsConnection: { edges: [
            { node: { utilityId: 'other', mappedUtilityAccounts: [{ uuid: 'someone-else' }], servicePointsConnection: { edges: [] } } },
            { node: { mappedUtilityAccounts: [{ uuid: 'acct' }], servicePointsConnection: { edges: [{ node: { readStreams: { netUsage: [{ reads }] } } }] } } },
          ] } } } });
        }
        return undefined;
      },
    ]);
    const utility = aepForTest('example-aep.com');
    const config = { ...configFor('evergy'), utility };
    const [store] = await collect(config, [], directory, log, fake.fetch, NOW);
    expect(tokenAsks).toBe(2);
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-13', kwh: 48, cost: expect.closeTo(7.2) });
    await expect(collect({ ...config, password: 'nope' }, [], directory, log, fake.fetch, NOW)).rejects.toThrow('Wrong password');
  });
});

/** Exelon's B2C flow, as the mobile app sees it. */
function fakeExelon(state: { refreshAccepted: boolean; codes: string[]; verified?: boolean; settingsTenant?: string; b2cHost?: string }) {
  const b2c = state.b2cHost ?? 'secure2.comed.com';
  const tenant = '/euazurecomed.onmicrosoft.com/B2C_1A_SignIn';
  const settings = (api: string) => `<script>var SETTINGS = {"api":"${api}","csrf":"csrf1","transId":"tx1","pageViewId":"pv","hosts":{"tenant":"${state.settingsTenant ?? tenant}","policy":"B2C_1A_SignIn"}};</script>`;
  return web([
    (url) => (url.href === 'https://secure.comed.com/Pages/Login.aspx?/login'
      ? new Response('', { status: 302, headers: { location: `https://${b2c}${tenant}/oauth2/v2.0/authorize?x=1` } }) : undefined),
    (url) => (url.host === b2c && url.pathname === `${tenant}/oauth2/v2.0/authorize` ? html(settings('CombinedSigninAndSignup')) : undefined),
    (url, body) => {
      if (url.host !== b2c || !url.pathname.startsWith('/euazurecomed.onmicrosoft.com/B2C_1A_SignIn_Mobile/')) {
        return undefined;
      }
      const path = url.pathname.replace('/euazurecomed.onmicrosoft.com/B2C_1A_SignIn_Mobile/', '');
      if (path === 'SelfAsserted') {
        if (body.includes('signInName')) {
          return json({ status: body.includes('password=s3cret-pw') ? '200' : '400', message: 'Your password is incorrect' });
        }
        return json({ status: '200' });
      }
      if (path === 'api/SelfAsserted/confirmed' && state.verified) {
        state.verified = false;
        return new Response('', { status: 302, headers: { location: 'msauth.com.comed.mobile://auth/?code=auth-code' } });
      }
      if (path === 'api/SelfAsserted/confirmed') {
        return html(`${settings('SelfAsserted')}<script>var SA_FIELDS = {"AttributeFields":[{"ID":"displayEmailAddress","PRE":"u***@example.com"},{"ID":"displayPhoneNumber","PRE":"***-1234"}]};</script>`);
      }
      if (path.includes('/SendCode')) {
        state.codes.push(path.includes('text') ? 'Text' : 'Email');
        return json({ status: '200' });
      }
      if (path.includes('/VerifyCode')) {
        state.verified = body.includes('verificationCode=123456');
        return json({ status: state.verified ? '200' : '400', message: 'Wrong code' });
      }
      if (path === 'oauth2/v2.0/token') {
        const form = new URLSearchParams(body);
        if (form.get('grant_type') === 'authorization_code') {
          return form.get('code') === 'auth-code' && form.get('code_verifier') ? json({ access_token: 'b2c-access', refresh_token: 'refresh-1' }) : json({}, { status: 400 });
        }
        if (!state.refreshAccepted || !form.get('refresh_token')?.startsWith('refresh-')) {
          return json({}, { status: 400 });
        }
        if (form.get('scope')?.includes('opower_connect')) {
          return json({ access_token: `opower-${form.get('nonce')}` });
        }
        return json({ access_token: 'b2c-access', refresh_token: 'refresh-2' });
      }
      return undefined;
    },
    (url, _body, headers) => (url.href === 'https://eudapi.comed.com/mobile/custom/auth/accounts' && headers.get('authorization') === 'Bearer b2c-access'
      ? json({ success: true, data: [{ accountNumber: '7001', status: 'Active', isDefaultProfile: true }, { accountNumber: '7002', status: 'Inactive' }] })
      : undefined),
    opower('cec.opower.com', (headers) => headers.get('authorization') === 'Bearer opower-7001', { zone: 'America/Chicago' }),
  ]);
}

describe('codes at sign-in (Exelon)', () => {
  it('asks for a code, saves what Exelon returns, then signs in without one', async () => {
    const state = { refreshAccepted: true, codes: [] as string[] };
    const fake = fakeExelon(state);
    const config = configFor('comed');

    const error = await collect(config, [], directory, log, fake.fetch, NOW).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(CodeNeededError);
    expect(fake.hostsWith('s3cret-pw')).toEqual(['secure2.comed.com']);

    const entry = new CodeEntry(directory, fake.fetch);
    const login = { utility: 'comed', username: 'user@example.com', password: 's3cret-pw' };
    expect(await entry.start(login)).toEqual({ status: 'choose', options: { Email: 'Email to u***@example.com', Text: 'Text to ***-1234' } });
    expect(await entry.send('Text')).toEqual({ status: 'enter-code' });
    expect(state.codes).toEqual(['Text']);
    expect(await entry.verify('000000')).toMatchObject({ status: 'refused' });
    expect(await entry.verify('123456')).toEqual({ status: 'saved' });
    expect(await loadLoginData(directory, 'comed', 'user@example.com')).toMatchObject({ token: 'refresh-1', account: { accountNumber: '7001' } });

    const [store] = await collect(config, [], directory, log, fake.fetch, NOW);
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-13', kwh: 24 });
    // B2C rotates the refresh token, so the newest one is kept.
    expect(await loadLoginData(directory, 'comed', 'user@example.com')).toMatchObject({ token: 'refresh-2' });

    state.refreshAccepted = false;
    await expect(collect(config, [], directory, log, fake.fetch, NOW)).rejects.toThrow('wants a sign-in code');
  });

  it('saves only the account number and state, not the service address', async () => {
    const fake = fakeExelon({ refreshAccepted: true, codes: [] });
    const entry = new CodeEntry(directory, fake.fetch);
    await entry.start({ utility: 'comed', username: 'user@example.com', password: 's3cret-pw' });
    await entry.send('Email');
    expect(await entry.verify('123456')).toEqual({ status: 'saved' });
    const saved = await loadLoginData(directory, 'comed', 'user@example.com');
    expect(saved.account).toEqual({ accountNumber: '7001', PremiseInfo: [{ mainAddress: { townDetail: {} } }] });
  });

  it('accepts the sign-in that Pepco, Delmarva and ACE share on secure.exeloncorp.com', async () => {
    const fake = fakeExelon({ refreshAccepted: true, codes: [], b2cHost: 'secure.exeloncorp.com' });
    await expect(collect(configFor('comed'), [], directory, log, fake.fetch, NOW)).rejects.toBeInstanceOf(CodeNeededError);
    expect(fake.hostsWith('s3cret-pw')).toEqual(['secure.exeloncorp.com']);
  });

  it.each(['secure.exeloncorp.com.evil.example', 'notexeloncorp.com'])('never sends the password to a look-alike of Exelon\'s domain (%s)', async (b2cHost) => {
    const fake = fakeExelon({ refreshAccepted: true, codes: [], b2cHost });
    await expect(collect(configFor('comed'), [], directory, log, fake.fetch, NOW)).rejects.toThrow('unexpected site');
    expect(fake.hostsWith('s3cret-pw')).toEqual([]);
  });

  it.each(['.evil.example/x', '@evil.example/x'])('never sends the password to a site that the page names (%s)', async (settingsTenant) => {
    const fake = fakeExelon({ refreshAccepted: true, codes: [], settingsTenant });
    await expect(collect(configFor('comed'), [], directory, log, fake.fetch, NOW)).rejects.toThrow('unexpected site');
    expect(fake.hostsWith('s3cret-pw')).toEqual([]);
  });
});

describe('PG&E sign-in errors', () => {
  it('names only the site of an unexpected sign-in address, never its session details', async () => {
    const fake = web([
      (url) => (url.href === 'https://myaccount.pge.com/myaccount/s/sfsites/aura?aura.ApexAction.execute=1'
        ? json({ actions: [{ state: 'SUCCESS', returnValue: { returnValue: { retMessage: 'https://pge.my.site.com/secur/frontdoor.jsp?sid=SESSION123' } } }] })
        : undefined),
    ]);
    const error = await collect(configFor('pge'), [], directory, log, fake.fetch, NOW).catch((reason: unknown) => reason as Error);
    expect(error).toBeInstanceOf(AuthError);
    expect(error.message).toContain('pge.my.site.com');
    expect(error.message).not.toContain('SESSION123');
  });
});

describe('codes at sign-in (PG&E)', () => {
  it('sends the remembered-device cookies with the login', async () => {
    const actions: string[] = [];
    const fake = web([
      (url, body) => {
        if (url.href !== 'https://myaccount.pge.com/myaccount/s/sfsites/aura?aura.ApexAction.execute=1') {
          return undefined;
        }
        const form = new URLSearchParams(body);
        const action = JSON.parse(form.get('message')!).actions[0].params;
        actions.push(action.method);
        if (action.method === 'login') {
          if (action.params.validationCookie === 'null') {
            return json({ actions: [{ state: 'SUCCESS', returnValue: { returnValue: {
              retMessage: 'verifymfa :', EmailVal: 'u***@example.com', retencrUsrname: 'enc-user', encryptedTFT: 'tft',
            } } }] });
          }
          return json({ actions: [{ state: 'SUCCESS', returnValue: { returnValue: { retMessage: 'https://myaccount.pge.com/landing' } } }] });
        }
        if (action.method === 'handleChoiceofMFA') {
          return json({ actions: [{ returnValue: { returnValue: { retMessage: 'Success' } } }] });
        }
        if (action.method === 'verifySignInCode') {
          const ok = action.params.input.authCode === '654321' && action.params.input.otpType === 'Email';
          return json({ actions: [{ returnValue: { returnValue: ok
            ? { returnResponse: 'Success', wrapperObj: { retencrUsrname: 'browser', encryptedKey: 'validation' } }
            : { returnResponse: 'Invalid' } } }] });
        }
        return json({ actions: [{ state: 'SUCCESS', returnValue: { returnValue: {} } }] });
      },
      (url) => (url.href === 'https://myaccount.pge.com/landing' ? html('', { headers: { 'set-cookie': '__Host-ERIC_PROD123=aura; Path=/; Secure' } }) : undefined),
      (url) => (url.href === 'https://myaccount.pge.com/myaccount/s/' ? html('dashboard') : undefined),
      (url) => (url.pathname === '/myaccount/apex/MyAcct_VF_BillInsights_OpowerDataBrowser' ? html('<script>let tokenFromApex = \'pge-token\';</script>') : undefined),
      opower('pge.opower.com', (headers) => headers.get('authorization') === 'Bearer pge-token', { zone: 'America/Los_Angeles' }),
    ]);
    const entry = new CodeEntry(directory, fake.fetch);
    expect(await entry.start({ utility: 'pge', username: 'user@example.com', password: 's3cret-pw' }))
      .toEqual({ status: 'choose', options: { Email: 'Email to u***@example.com' } });
    await entry.send('Email');
    expect(await entry.verify('654321')).toEqual({ status: 'saved' });
    const [store] = await collect(configFor('pge'), [], directory, log, fake.fetch, NOW);
    expect(store!.account.uuid).toBe('acct');
    expect(actions).toContain('copyToSessionCacheForUser');
  });
});

describe('authenticator secret (Con Edison)', () => {
  it('makes a code from the secret key and remembers the device', async () => {
    let verified = '';
    const fake = web([
      (url) => (url.href === 'https://www.coned.com/en/login' ? html('login') : undefined),
      (url, body) => {
        if (!url.pathname.startsWith('/sitecore/api/ssc/ConEdWeb-Foundation-Login-Areas-LoginAPI/User/0/')) {
          return undefined;
        }
        const data = JSON.parse(body);
        if (url.pathname.endsWith('/Login')) {
          return json(data.LoginPassword === 's3cret-pw' ? { login: true, newDevice: true, noMfa: false } : { login: false });
        }
        verified = data.MFACode;
        return json({ code: true, authRedirectUrl: 'https://www.coned.com/okta-done' });
      },
      (url) => (url.href === 'https://www.coned.com/okta-done'
        ? html('', { headers: { 'set-cookie': 'CE_DEVICE_ID=device-1; Path=/; Secure' } }) : undefined),
      (url) => (url.pathname === '/en/accounts-billing/my-account/energy-use' ? html('usage') : undefined),
      (url) => (url.pathname.endsWith('/GetOPowerToken') ? json('coned-token') : undefined),
      opower('cned.opower.com', (headers) => headers.get('authorization') === 'Bearer coned-token'),
    ]);
    await expect(collect(configFor('coned'), [], directory, log, fake.fetch, NOW)).rejects.toThrow('secret key');
    const [store] = await collect(configFor('coned', { totpSecret: 'GEZD GNBV GY3T QOJQ' }), [], directory, log, fake.fetch, NOW);
    expect(verified).toMatch(/^\d{6}$/);
    expect(store!.latestCompleteDay()?.kwh).toBe(24);
    expect(await loadLoginData(directory, 'coned', 'user@example.com')).toEqual({ device: 'device-1' });
  });
});

describe('every utility', () => {
  it('has a sign-in and a time zone', () => {
    for (const id of ['duquesne', 'pse', 'lus', 'smeco', 'aepohio', 'swepco', 'scl', 'smud', 'aesindiana', 'comed', 'pepco', 'pge', 'eversource', 'coned', 'oru']) {
      const utility = findUtility(id);
      expect(utility, id).toBeDefined();
      expect(utility!.tested).toBe(false);
    }
  });
});

describe('page reading', () => {
  it('reads a number that is not a character as the replacement character', async () => {
    const { decodeEntities } = await import('../src/utilities/html.js');
    expect(decodeEntities('a&#99999999;b&#x110000;c&#65;')).toBe('a\uFFFDb\uFFFDcA');
  });
});

describe('logins with a token per account', () => {
  const utility = (tokens: (string | null)[]): Utility => ({
    id: 'evergy', name: 'Test', shortName: 'Test', website: 'example.com', timeZone: 'America/New_York', tested: true, passwordNote: '',
    login: async () => ({
      subdomain: 'test', utilityCode: 'test', token: null,
      accountTokens: async function* () {
        yield* tokens;
      },
    }),
  });
  const customers = (body: unknown): Handler => (url) => (url.host === 'test.opower.com' && url.pathname.endsWith('/customers') ? json(body) : undefined);

  it('keeps the meter of an account that could not be opened this time', async () => {
    const fake = web([opower('test.opower.com', (headers) => headers.get('authorization') === 'Bearer tok-a')]);
    const other = AccountStore.create(directory, { uuid: 'acct-b', customerUuid: 'cust-b', label: '9999', hourly: true }, 'America/New_York');
    const config = { ...configFor('evergy'), utility: utility(['tok-a', null]) };
    // Already missing for far longer than the week after which an account is retired.
    other.markMissing(NOW - 30 * 86400);
    await collect(config, [other], directory, log, fake.fetch, NOW);
    expect(other.active).toBe(true);
    // Once every account opens again, a missing one counts as missing.
    await collect({ ...config, utility: utility(['tok-a']) }, [other], directory, log, fake.fetch, NOW);
    expect(other.active).toBe(false);
  });

  it('treats a reply with no account list as a failure, not as every account leaving', async () => {
    const fake = web([customers({ error: 'maintenance' })]);
    const known = AccountStore.create(directory, { uuid: 'acct', customerUuid: 'cust-1', label: '4444', hourly: true }, 'America/New_York');
    const config = { ...configFor('evergy'), utility: { ...utility([]), login: async () => ({ subdomain: 'test', utilityCode: 'test', token: 't' }) } };
    await expect(collect(config, [known], directory, log, fake.fetch, NOW)).rejects.toThrow('no account list');
    expect(known.active).toBe(true);
  });
});

describe('http safety', () => {
  it('keeps tokens and passwords on the site they were meant for', async () => {
    const { HttpSession, describePath } = await import('../src/opower/http.js');
    const seen: Headers[] = [];
    const fetch: FetchLike = async (address, init) => {
      seen.push(new Headers(init.headers));
      const url = new URL(address);
      if (url.host === 'a.example.com' && url.pathname === '/get') {
        return new Response('', { status: 302, headers: { location: 'https://b.example.com/next' } });
      }
      if (url.host === 'a.example.com' && url.pathname === '/post') {
        return new Response('', { status: 307, headers: { location: 'https://b.example.com/steal' } });
      }
      return new Response('ok');
    };
    const http = new HttpSession(fetch);
    await http.request('https://a.example.com/get', { headers: { authorization: 'Bearer t', 'x-csrf-token': 'c', __RequestVerificationToken: 'v' } });
    expect([...seen[1]!.keys()]).not.toEqual(expect.arrayContaining(['authorization']));
    expect(seen[1]!.has('x-csrf-token') || seen[1]!.has('__requestverificationtoken')).toBe(false);
    await expect(http.request('https://a.example.com/post', { form: { password: 'p' } })).rejects.toThrow('tried to redirect a form');
    expect(describePath(new URL('https://x.example.com/api/getOpowerWidgetData/123456789/acct/0f8fad5b-d9cb-469f-a165-70867728950e')))
      .toBe('/api/getOpowerWidgetData/<number>/acct/<id>');
  });
});
