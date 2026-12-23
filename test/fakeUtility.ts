import type { FetchLike } from '../src/opower/http.js';
import { addDays, LocalTime } from '../src/time.js';

const central = new LocalTime('America/Chicago');
const parseTimestamp = (value: string) => central.parse(value);

const API = 'https://auth.pingone.com/widget';
const ORCHESTRATE = 'https://orchestrate-api.pingone.com/widget';

export interface FakeOptions {
  password?: string;
  mfaPrompt?: boolean;
  legacyFlow?: boolean;
  /** Epoch seconds: hours ending after this are padded with zeros, as Opower does. */
  publishedUntil: number;
  /** Cost is published only up to here. */
  costUntil?: number;
  oldest?: string;
  kwhPerHour?: number;
  failCost?: boolean;
  noForecast?: boolean;
  /** Whether the cost endpoint includes the day endDate falls on. */
  inclusiveEnd?: boolean;
}

export interface FakeEvergy {
  fetch: FetchLike;
  calls: { url: URL; body: Record<string, unknown>; headers: Headers }[];
}

/** An in-memory Evergy + Opower with the reply shapes that tronikos/opower documents. */
export function fakeEvergy(options: FakeOptions): FakeEvergy {
  const calls: FakeEvergy['calls'] = [];
  const json = (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data), init);
  let submitted = false;
  let answeredMfa = false;

  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const headers = new Headers(init.headers);
    calls.push({ url, body, headers });
    const at = url.origin + url.pathname;

    if (at === 'https://www.evergy.com/log-in') {
      return new Response(`<html><div id="x" class="davinci-widget-wrapper" data-davinci-company-id="co"
        data-davinci-sk-api-key="key" data-davinci-api-root="${API}" data-davinci-policy-id="pol"
        data-davinci-post-processing-api="/api/post?a=1&amp;b=2" data-davinci-datasource-item-id="{DS}"></div></html>`);
    }
    if (at === `${ORCHESTRATE}/v1/company/co/sdktoken`) {
      return headers.get('x-sk-api-key') === 'key' ? json({ access_token: 'sdk' }) : json({}, { status: 401 });
    }
    if (at === `${API}/co/davinci/policy/pol/start`) {
      return json({ id: 'id0', connectionId: 'c0', interactionId: 'int', flowId: 'flow' });
    }
    if (at.startsWith(`${API}/co/davinci/connections/`)) {
      const parameters = body.parameters ?? {};
      if (at.endsWith('setCookieWithoutUser')) {
        return json(body.id === 'id5' ? { id: 'id6', access_token: 'davinci' } : { id: 'id5' });
      }
      if (parameters.username) {
        if (parameters.username !== 'user') {
          return json({ id: 'id9', flowId: 'other' });
        }
        if (parameters.password !== (options.password ?? 'pass')) {
          return json({ id: body.id, flowId: 'flow' });
        }
        submitted = true;
        return json({ id: 'id2', flowId: 'flow' });
      }
      if (parameters['secure-account-option'] === 'No') {
        answeredMfa = true;
      }
      if (!submitted) {
        return json({ id: 'id1' });
      }
      if (options.mfaPrompt && !answeredMfa) {
        return json({
          id: 'id3', connectionId: 'c3',
          screen: { properties: { formFieldsList: { value: [{ propertyName: 'secure-account-option' }] } } },
        });
      }
      return json({ id: 'id4', connectionId: 'c4', ...(options.legacyFlow ? {} : { access_token: 'davinci' }) });
    }
    if (at === 'https://www.evergy.com/api/post') {
      return body.Token === 'davinci' && url.search === '?a=1&b=2'
        ? json({}, { headers: { 'set-cookie': 'session=ok; Path=/; Secure; HttpOnly' } })
        : json({}, { status: 400 });
    }
    if (at === 'https://www.evergy.com/api/sso/jwt') {
      return new Response('', headers.get('cookie')?.includes('session=ok') ? { headers: { jwt: 'Bearer opower' } } : { status: 401 });
    }
    if (at === 'https://www.evergy.com/sc-api/account/getaccountpremiseselector') {
      return json([{ accountNumber: 123456789, oPowerDomain: 'kcpl.opower.com' }]);
    }

    if (url.host !== 'kcpl.opower.com' || headers.get('authorization') !== 'Bearer opower') {
      return json({}, { status: 401 });
    }
    if (url.pathname.endsWith('/customers')) {
      return json({ customers: [{ uuid: 'cust', utilityAccounts: [
        { uuid: 'acct', preferredUtilityAccountId: '123456789', meterType: 'ELEC', readResolution: 'QUARTER_HOUR' },
        { uuid: 'gas', preferredUtilityAccountId: '5', meterType: 'GAS', readResolution: 'DAY' },
      ] }] });
    }
    if (url.pathname.endsWith('/graphql')) {
      return options.noForecast ? json({ errors: [{ message: 'no' }] }) : json({ data: { billingAccountsConnection: { edges: [{ node: { billForecast: {
        timeInterval: '2026-07-01T00:00:00-05:00/2026-07-31T00:00:00-05:00',
        segments: [{
          serviceAgreement: { uuid: 'acct' }, soFarUsage: { value: 410.5 }, soFarUsageCharges: { value: 61.2 },
          estimatedUsage: { value: 1200, unit: 'KWH' }, estimatedUsageCharges: { value: 180 },
        }],
      } } }] } } });
    }
    const cost = url.pathname.endsWith('/cost/utilityAccount/acct');
    if (cost || url.pathname.endsWith('/utilities/kcpl/utilityAccounts/acct/reads')) {
      if (cost && options.failCost) {
        return json({}, { status: 500 });
      }
      const from = url.searchParams.get('startDate')!;
      const to = url.searchParams.get('endDate')!;
      if (cost !== from.includes('T')) {
        return json({}, { status: 400 });
      }
      const reads = [];
      const oldest = parseTimestamp(options.oldest ?? '2000-01-01');
      const until = cost ? options.costUntil ?? options.publishedUntil : options.publishedUntil;
      const windowEnd = parseTimestamp(cost && !options.inclusiveEnd ? to : addDays(to.slice(0, 10), 1));
      for (let start = Math.max(oldest, parseTimestamp(from)); start < windowEnd; start += 3600) {
        const published = start + 3600 <= until;
        const kwh = published ? options.kwhPerHour ?? 1.5 : 0;
        const times = { startTime: new Date(start * 1000).toISOString(), endTime: new Date((start + 3600) * 1000).toISOString() };
        reads.push(cost ? { ...times, value: kwh, providedCost: kwh * 0.14 } : { ...times, consumption: { value: kwh, type: 'ACTUAL' } });
      }
      return json({ reads });
    }
    throw new Error(`Unexpected request to ${address}`);
  };
  return { fetch, calls };
}
