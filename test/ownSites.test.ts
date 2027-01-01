import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { collect } from '../src/collector.js';
import { parseConfig } from '../src/config.js';
import { AuthError } from '../src/opower/errors.js';
import type { FetchLike } from '../src/opower/http.js';
import { FPL_DAYS_PER_UPDATE } from '../src/sources/fpl.js';
import { parseGreenButton } from '../src/sources/greenButton.js';
import { addDays, LocalTime } from '../src/time.js';

const log = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;
const json = (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data), init);
const LINK = 'https://usagedata.dteenergy.com/link/0f8b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opower-own-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

interface Call { url: URL; body: string; headers: Headers; http2?: boolean }

function fakeFpl(options: { territory?: string } = {}) {
  const calls: Call[] = [];
  const eastern = new LocalTime('America/New_York');
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = String(init.body ?? '');
    const headers = new Headers(init.headers);
    calls.push({ url, body, headers });
    if (url.host !== 'www.fpl.com') {
      throw new Error(`Unexpected host ${url.host}`);
    }
    if (url.pathname.endsWith('/territory')) {
      return json({ data: { territory: [options.territory ?? 'FL01'] } });
    }
    if (url.pathname.endsWith('/loginAndUseMigration')) {
      return headers.get('authorization') === `Basic ${Buffer.from('me@example.com:pass').toString('base64')}`
        ? new Response('{}', { headers: { jwttoken: 'jwt' } })
        : json({ messageCode: 'FAILEDPASSWORD' }, { status: 401 });
    }
    if (headers.get('jwttoken') !== 'jwt') {
      return json({}, { status: 401 });
    }
    if (url.pathname === '/cs/customer/v1/resources/account') {
      return json({ data: [{ accountNumber: '1234567890', statusCategory: 'OPEN' }, { accountNumber: '999', statusCategory: 'CLOSED' }], hasMore: false });
    }
    if (url.pathname.endsWith('/select')) {
      return json({ data: { premiseNumber: 12345, meterNo: 'M1' } });
    }
    if (url.pathname.endsWith('/mobile-hourly-usage')) {
      const request = JSON.parse(body);
      expect(request.premiseNumber).toBe('000012345');
      const [month, day, year] = request.startDate.split('-');
      const date = `${year}-${month}-${day}`;
      if (date > '2026-07-13') {
        return json({ data: { HourlyUsage: { data: [] } } });
      }
      const rows = [];
      for (let hour = 1; hour <= 24; hour++) {
        rows.push({ hour, readTime: new Date((eastern.parse(date) + hour * 3600) * 1000).toISOString(), kwhActual: 1.5, billingCharged: 0.2 });
      }
      return json({ data: { HourlyUsage: { data: rows } } });
    }
    throw new Error(`Unexpected request to ${address}`);
  };
  return { fetch, calls };
}

describe('FPL', () => {
  it('reads the latest days hour by hour, gently, and sends the password only to its sign-in', async () => {
    const fake = fakeFpl();
    const config = parseConfig({ platform: 'Opower', utility: 'fpl', username: 'Me@Example.com', password: 'pass', historyDays: 90 });
    const [store] = await collect(config, [], directory, log, fake.fetch, NOW);
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-13', kwh: 36 });
    expect(store!.latestCompleteDay()!.cost).toBeCloseTo(4.8, 6);
    expect(store!.account.label).toBe('7890');
    expect(fake.calls.filter((call) => call.url.pathname.endsWith('/mobile-hourly-usage'))).toHaveLength(FPL_DAYS_PER_UPDATE);
    expect(store!.dailyUsage()[0]!.date).toBe(addDays('2026-07-15', 1 - FPL_DAYS_PER_UPDATE));
    const withPassword = fake.calls.filter((call) => call.headers.get('authorization')?.startsWith('Basic'));
    expect(withPassword.map((call) => call.url.pathname)).toEqual(['/cs/customer/v1/registration/loginAndUseMigration']);
  });

  it('reports a refused login and an unsupported territory as permanent', async () => {
    const config = (extra = {}) => parseConfig({ platform: 'Opower', utility: 'fpl', username: 'me@example.com', password: 'pass', ...extra });
    await expect(collect(config({ password: 'wrong' }), [], directory, log, fakeFpl().fetch, NOW)).rejects.toThrow(AuthError);
    await expect(collect(config(), [], directory, log, fakeFpl({ territory: 'FL02' }).fetch, NOW)).rejects.toThrow('Northwest');
  });
});

/** A Green Button file with an electric and a gas usage point, as DTE serves it. */
function greenButtonFile(): string {
  const detroit = new LocalTime('America/Detroit');
  const readings = [];
  for (let start = detroit.parse('2026-07-01'); start < detroit.parse('2026-07-14'); start += 3600) {
    readings.push(`<espi:IntervalReading><espi:timePeriod><espi:duration>3600</espi:duration><espi:start>${start}</espi:start></espi:timePeriod><espi:value>1250</espi:value></espi:IntervalReading>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:espi="http://naesb.org/espi">
  <entry><link rel="self" href="https://x/RetailCustomer/9/UsagePoint/EL4321"/><content><espi:UsagePoint><espi:ServiceCategory><espi:kind>0</espi:kind></espi:ServiceCategory></espi:UsagePoint></content></entry>
  <entry><link rel="self" href="https://x/RetailCustomer/9/UsagePoint/GAS77"/><content><espi:UsagePoint><espi:ServiceCategory><espi:kind>1</espi:kind></espi:ServiceCategory></espi:UsagePoint></content></entry>
  <entry><link rel="self" href="https://x/ReadingType/1"/><content><espi:ReadingType><espi:commodity>1</espi:commodity><espi:powerOfTenMultiplier>0</espi:powerOfTenMultiplier></espi:ReadingType></content></entry>
  <entry><link rel="self" href="https://x/RetailCustomer/9/UsagePoint/EL4321/MeterReading/1/IntervalBlock/1"/><content><espi:IntervalBlock>${readings.join('')}</espi:IntervalBlock></content></entry>
  <entry><link rel="self" href="https://x/RetailCustomer/9/UsagePoint/GAS77/MeterReading/1/IntervalBlock/1"/><content><espi:IntervalBlock>
    <espi:IntervalReading><espi:timePeriod><espi:duration>86400</espi:duration><espi:start>${detroit.parse('2026-07-13')}</espi:start></espi:timePeriod>
    <espi:value>999999</espi:value></espi:IntervalReading></espi:IntervalBlock></content></entry>
</feed>`;
}

describe('DTE Green Button link', () => {
  it('reads only the electric usage point, in kWh', () => {
    const feed = parseGreenButton(greenButtonFile());
    expect(feed.usagePoint).toBe('EL4321');
    expect(feed.reads).toHaveLength(13 * 24);
    expect(feed.reads[0]!.kwh).toBe(1.25);
  });

  it('downloads the file from the link alone, with no password', async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (address) => {
      calls.push(address);
      return address === LINK ? new Response(greenButtonFile(), { headers: { 'content-type': 'application/xml' } }) : new Response('', { status: 404 });
    };
    const config = parseConfig({ platform: 'Opower', utility: 'dte', link: LINK, historyDays: 30 });
    expect(config.username).toBe('');
    const [store] = await collect(config, [], directory, log, fetch, NOW);
    expect(store!.latestCompleteDay()).toEqual({ date: '2026-07-13', kwh: 30, cost: null });
    expect(store!.account.label).toBe('4321');
    expect(calls).toEqual([LINK]);
  });

  it('refuses links to other sites and reports an expired link as permanent', async () => {
    expect(() => parseConfig({ platform: 'Opower', utility: 'dte', link: 'https://evil.example/link/0f8b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d' })).toThrow('usagedata.dteenergy.com');
    expect(() => parseConfig({ platform: 'Opower', utility: 'dte' })).toThrow('usage data link');
    const gone: FetchLike = async () => new Response('', { status: 410 });
    await expect(collect(parseConfig({ platform: 'Opower', utility: 'dte', link: LINK }), [], directory, log, gone, NOW)).rejects.toThrow(AuthError);
  });
});

function fakeSrp() {
  const calls: Call[] = [];
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = String(init.body ?? '');
    const headers = new Headers(init.headers);
    calls.push({ url, body, headers, http2: init.http2 });
    if (url.host !== 'myaccount.srpnet.com') {
      throw new Error(`Unexpected host ${url.host}`);
    }
    if (url.pathname === '/myaccountapi/api/login/authorize') {
      const form = new URLSearchParams(body);
      return form.get('username') === 'sun' && form.get('password') === 'pass'
        ? json({ message: 'Log in successful.' }, { headers: { 'set-cookie': 'session=ok; Path=/; Secure' } })
        : json({ message: 'Log in failed.' });
    }
    if (url.pathname === '/myaccountapi/api/login/antiforgerytoken') {
      return json({}, { headers: { 'set-cookie': 'xsrf-token=abc%3D; Path=/; Secure' } });
    }
    if (url.pathname === '/myaccountapi/api/usage/hourlydetail') {
      expect(headers.get('x-xsrf-token')).toBe('abc=');
      expect(url.searchParams.get('billaccount')).toBe('123456789');
      const [bm, bd, by] = url.searchParams.get('beginDate')!.split('-');
      const [em, ed, ey] = url.searchParams.get('endDate')!.split('-');
      const rows = [];
      for (let date = `${by}-${bm}-${bd}`; date <= `${ey}-${em}-${ed}`; date = addDays(date, 1)) {
        if (date < '2026-07-01' || date > '2026-07-13') {
          continue;
        }
        for (let hour = 0; hour < 24; hour++) {
          // A time-of-use plan: the totals are zero and the buckets carry the usage.
          rows.push({
            date: `${date}T${String(hour).padStart(2, '0')}:00:00-7:00`, totalKwh: 0, onPeakKwh: hour >= 16 && hour < 19 ? 3 : 0,
            offPeakKwh: hour >= 16 && hour < 19 ? 0 : 1, shoulderKwh: 0, superOffPeakKwh: 0,
            totalCost: 0, onPeakCost: 0, offPeakCost: 0.1, shoulderCost: 0, superOffPeakCost: 0,
          });
        }
      }
      return json({ hourlyUsageList: rows });
    }
    throw new Error(`Unexpected request to ${address}`);
  };
  return { fetch, calls };
}

describe('Salt River Project', () => {
  it('adds up time-of-use buckets and sends the password only to its sign-in', async () => {
    const fake = fakeSrp();
    const config = parseConfig({ platform: 'Opower', utility: 'srp', username: 'sun', password: 'pass', accountNumber: '123-456-789', historyDays: 30 });
    expect(config.accountNumber).toBe('123456789');
    const [store] = await collect(config, [], directory, log, fake.fetch, NOW);
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-13', kwh: 21 * 1 + 3 * 3 });
    expect(store!.timeZone).toBe('America/Phoenix');
    const withPassword = fake.calls.filter((call) => call.body.includes('pass'));
    expect(withPassword.map((call) => call.url.pathname)).toEqual(['/myaccountapi/api/login/authorize']);
    // SRP turns away HTTP/1.1, so every request asks for HTTP/2.
    expect(fake.calls.length).toBeGreaterThan(2);
    expect(fake.calls.every((call) => call.http2 === true)).toBe(true);
  });

  it('needs the account number and reports a refused login as permanent', async () => {
    expect(() => parseConfig({ platform: 'Opower', utility: 'srp', username: 'sun', password: 'pass', accountNumber: '12' })).toThrow('9 digits');
    const config = parseConfig({ platform: 'Opower', utility: 'srp', username: 'sun', password: 'wrong', accountNumber: '123456789' });
    await expect(collect(config, [], directory, log, fakeSrp().fetch, NOW)).rejects.toThrow(AuthError);
  });
});
