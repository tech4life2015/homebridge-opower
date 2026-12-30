import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { collect } from '../src/collector.js';
import { parseConfig } from '../src/config.js';
import { AuthError, ServiceError } from '../src/opower/errors.js';
import type { FetchLike } from '../src/opower/http.js';
import { LocalTime } from '../src/time.js';
import { findUtility, UTILITIES } from '../src/utilities/index.js';

const log = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opower-utilities-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

describe('utility list', () => {
  it('has unique ids and time zones the system knows', () => {
    const ids = UTILITIES.map((utility) => utility.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const utility of UTILITIES) {
      expect(utility.id).toMatch(/^[a-z0-9]+$/);
      expect(() => new LocalTime(utility.timeZone)).not.toThrow();
    }
    expect(findUtility('evergy')?.tested).toBe(true);
    expect(findUtility('nope')).toBeUndefined();
  });

  it('explains a missing or unknown utility', () => {
    expect(() => parseConfig({ platform: 'Opower', username: 'u', password: 'p' })).toThrow('Choose your utility');
    expect(() => parseConfig({ platform: 'Opower', utility: 'nope', username: 'u', password: 'p' })).toThrow('not a utility');
    expect(() => parseConfig({ platform: 'Opower', utility: 'nipsco' })).toThrow('nipsco.com username');
  });
});

/** Opower's own login page and data, as NIPSCO uses them: a session cookie, no token. */
function fakeOpowerDirect(options: { password?: string; status?: number } = {}) {
  const calls: { url: URL; body: Record<string, unknown>; headers: Headers }[] = [];
  const json = (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data), init);
  const time = new LocalTime('America/Indiana/Indianapolis');
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    const headers = new Headers(init.headers);
    calls.push({ url, body, headers });
    if (url.host !== 'nipsco.opower.com') {
      throw new Error(`Unexpected host ${url.host}`);
    }
    if (url.pathname === '/ei/edge/apis/user-account-control-v1/cws/v1/nie/account/signin') {
      if (options.status) {
        return json({}, { status: options.status });
      }
      return body.username === 'user' && body.password === (options.password ?? 'pass')
        ? json({}, { headers: { 'set-cookie': 'opower=ok; Path=/; Secure; HttpOnly' } })
        : json({ error: 'bad' }, { status: 401 });
    }
    if (!headers.get('cookie')?.includes('opower=ok') || headers.has('authorization')) {
      return json({}, { status: 401 });
    }
    if (url.pathname === '/ei/edge/apis/multi-account-v1/cws/nie/customers') {
      return json({ customers: [{ uuid: 'cust', utilityAccounts: [
        { uuid: 'acct', preferredUtilityAccountId: '99887766', meterType: 'ELEC', readResolution: 'HOUR' },
      ] }] });
    }
    if (url.pathname.endsWith('/graphql')) {
      return json({ errors: [{ message: 'no forecast' }] });
    }
    if (url.pathname.endsWith('/cost/utilityAccount/acct')) {
      const from = time.parse(url.searchParams.get('startDate')!);
      const to = Math.min(time.parse(url.searchParams.get('endDate')!), time.parse('2026-07-14'));
      const reads = [];
      for (let start = Math.max(from, time.parse('2026-07-01')); start < to; start += 3600) {
        reads.push({ startTime: new Date(start * 1000).toISOString(), endTime: new Date((start + 3600) * 1000).toISOString(), value: 2, providedCost: 0.3 });
      }
      return json({ reads });
    }
    throw new Error(`Unexpected request to ${address}`);
  };
  return { fetch, calls };
}

describe('sign-in on Opower itself', () => {
  const config = (extra = {}) => parseConfig({ platform: 'Opower', utility: 'nipsco', username: 'user', password: 'pass', historyDays: 30, ...extra });

  it('keeps the session cookie, uses the utility code and counts days in local time', async () => {
    const fake = fakeOpowerDirect();
    const [store] = await collect(config(), [], directory, log, fake.fetch, NOW);
    expect(store!.timeZone).toBe('America/Indiana/Indianapolis');
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-13', kwh: 48 });
    expect(store!.reads[0]!.start).toBe(new LocalTime('America/Indiana/Indianapolis').parse('2026-07-01'));
    const withPassword = fake.calls.filter((call) => JSON.stringify(call.body).includes('pass'));
    expect(withPassword.map((call) => call.url.href)).toEqual([
      'https://nipsco.opower.com/ei/edge/apis/user-account-control-v1/cws/v1/nie/account/signin',
    ]);
  });

  it('reports a refused login as permanent and an outage as retryable', async () => {
    await expect(collect(config({ password: 'wrong' }), [], directory, log, fakeOpowerDirect().fetch, NOW)).rejects.toThrow(AuthError);
    await expect(collect(config(), [], directory, log, fakeOpowerDirect({ status: 503 }).fetch, NOW)).rejects.toThrow(ServiceError);
  });
});

describe('config schema', () => {
  it('offers exactly the supported utilities', async () => {
    const { readFile } = await import('node:fs/promises');
    const schema = JSON.parse(await readFile(new URL('../config.schema.json', import.meta.url), 'utf8'));
    const offered = schema.schema.properties.utility.oneOf.map((option: { enum: string[] }) => option.enum[0]);
    expect(offered).toEqual(UTILITIES.map((utility) => utility.id));
    expect(schema.pluginAlias).toBe('Opower');
    // Homebridge's checks want required fields as a list, not "required": true on each field.
    expect(schema.schema.required).toEqual(['name', 'utility', 'username', 'password']);
    expect(JSON.stringify(schema)).not.toContain('"required":true');
  });
});

describe('issue forms', () => {
  it.each(['utility-works.yml', 'utility-problem.yml'])('%s lists every utility', async (file) => {
    const { readFile } = await import('node:fs/promises');
    const form = await readFile(new URL(`../.github/ISSUE_TEMPLATE/${file}`, import.meta.url), 'utf8');
    const options = [...form.matchAll(/^ {8}- (.+)$/gm)].map((match) => match[1]);
    for (const utility of UTILITIES) {
      expect(options).toContain(utility.name);
    }
  });
});
