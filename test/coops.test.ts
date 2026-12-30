import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { collect } from '../src/collector.js';
import { parseConfig } from '../src/config.js';
import { AuthError } from '../src/opower/errors.js';
import { HttpSession, type FetchLike } from '../src/opower/http.js';
import { formFields, parseUsageCsv } from '../src/sources/myMeter.js';
import { parseIntervals } from '../src/sources/smartMeterTexas.js';
import { electricLocations, parseUsage, SmartHubSource, smartHubTiming } from '../src/sources/smarthub.js';
import { LocalTime } from '../src/time.js';
import { findUtility } from '../src/utilities/index.js';

const log = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;
const central = new LocalTime('America/Chicago');
const json = (data: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(data), init);

smartHubTiming.waitMs = 0;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opower-coops-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

interface Call { url: URL; body: string; headers: Headers }

/** SmartHub's wall clock written as UTC milliseconds. */
const wall = (local: string) => Date.parse(`${local}Z`);

const USER_DATA = [
  {
    account: '1001', inactive: false, services: ['ELEC', 'WATER'],
    serviceToServiceDescription: { ELEC: 'Electric Service', WATER: 'Water Service' },
    serviceLocationToUserDataServiceLocationSummaries: {
      555001: [{ services: ['ELEC'], description: 'Home' }],
      555002: [{ services: ['WATER'], description: 'Well' }],
    },
  },
  { account: '1002', inactive: true, services: ['ELEC'], serviceLocationToUserDataServiceLocationSummaries: { 555003: [{ services: ['ELEC'] }] } },
];

function fakeSmartHub(options: { password?: string; pending?: number } = {}) {
  const calls: Call[] = [];
  let pending = options.pending ?? 1;
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = String(init.body ?? '');
    const headers = new Headers(init.headers);
    calls.push({ url, body, headers });
    if (url.host !== 'pec.smarthub.coop') {
      throw new Error(`Unexpected host ${url.host}`);
    }
    if (url.pathname === '/services/oauth/auth/v2') {
      const form = new URLSearchParams(body);
      return form.get('userId') === 'me@example.com' && form.get('password') === (options.password ?? 'pass')
        ? json({ authorizationToken: 'tok', primaryUsername: 'me@example.com' })
        : json({ error: 'bad' }, { status: 401 });
    }
    if (headers.get('authorization') !== 'Bearer tok') {
      return json({}, { status: 401 });
    }
    if (url.pathname === '/services/secured/user-data') {
      return json(USER_DATA);
    }
    if (url.pathname === '/services/secured/utility-usage/poll') {
      if (pending-- > 0) {
        return json({ status: 'PENDING' });
      }
      const request = JSON.parse(body);
      expect(request).toMatchObject({ timeFrame: 'HOURLY', serviceLocationNumber: '555001', accountNumber: '1001', industries: ['ELECTRIC'] });
      const from = Number(request.startDateTime) / 1000;
      const to = Math.min(Number(request.endDateTime) / 1000, central.parse('2026-07-14'));
      const data = [];
      for (let start = Math.max(from, central.parse('2026-07-01')); start < to; start += 900) {
        // 15-minute points: 0.5 kWh each, so 2 kWh an hour.
        const local = new Date((start - 5 * 3600) * 1000).toISOString().slice(0, 19);
        data.push({ x: wall(local), y: 0.5 });
      }
      return json({
        status: 'COMPLETE',
        data: { ELECTRIC: [{ type: 'USAGE', meters: [{ seriesId: 'm1', flowDirection: 'FORWARD' }], series: [{ name: 'm1', data }] }] },
      });
    }
    throw new Error(`Unexpected request to ${address}`);
  };
  return { fetch, calls };
}

describe('SmartHub', () => {
  it('lists only active electric locations', () => {
    expect(electricLocations(USER_DATA)).toEqual([{ id: '555001', account: '1001' }]);
  });

  it('adds 15-minute readings into hours and subtracts solar sent back', () => {
    const reply = {
      data: { ELECTRIC: [{
        type: 'USAGE',
        meters: [{ seriesId: 'in', flowDirection: 'FORWARD' }, { seriesId: 'out', flowDirection: 'RETURN' }],
        series: [
          { name: 'in', data: [{ x: wall('2026-07-01T10:00:00'), y: 1 }, { x: wall('2026-07-01T10:30:00'), y: 1.5 }] },
          { name: 'out', data: [{ x: wall('2026-07-01T10:00:00'), y: -0.5 }] },
        ],
      }] },
    };
    expect(parseUsage(reply, central)).toEqual([
      { start: central.parse('2026-07-01T10:00:00'), end: central.parse('2026-07-01T11:00:00'), kwh: 2, cost: null },
    ]);
  });

  it('waits out PENDING answers, reads usage in the co-op\'s time and sends the password only to the co-op', async () => {
    const fake = fakeSmartHub();
    const config = parseConfig({ platform: 'Opower', utility: 'pec', username: 'me@example.com', password: 'pass', historyDays: 30 });
    const [store] = await collect(config, [], directory, log, fake.fetch, NOW);
    expect(store!.latestCompleteDay()).toEqual({ date: '2026-07-13', kwh: 48, cost: null });
    expect(store!.account.label).toBe('5001');
    const withPassword = fake.calls.filter((call) => call.body.includes('pass'));
    expect(withPassword.map((call) => call.url.href)).toEqual(['https://pec.smarthub.coop/services/oauth/auth/v2']);
  });

  it('reports a refused login as permanent', async () => {
    const config = parseConfig({ platform: 'Opower', utility: 'pec', username: 'me@example.com', password: 'wrong' });
    await expect(collect(config, [], directory, log, fakeSmartHub().fetch, NOW)).rejects.toThrow(AuthError);
  });

  it('checks an unlisted co-op\'s address before using it', async () => {
    const raw = { platform: 'Opower', utility: 'smarthub', username: 'me@example.com', password: 'pass' };
    expect(parseConfig({ ...raw, host: 'https://PEC.smarthub.coop/ui/#/login' }).host).toBe('pec.smarthub.coop');
    expect(() => parseConfig({ ...raw, host: 'pec.smarthub.coop.evil.example' })).toThrow('yourcoop.smarthub.coop');
    expect(() => parseConfig(raw)).toThrow('Set the smarthub address');
    const context = { http: new HttpSession(fakeSmartHub().fetch), username: 'me@example.com', password: 'pass', loginData: {}, time: central };
    await expect(SmartHubSource.signIn(context, 'evil.example')).rejects.toThrow(AuthError);
  });
});

function fakeSmartMeterTexas(options: { expireOnce?: boolean } = {}) {
  const calls: Call[] = [];
  let tokens = 0;
  let expired = !options.expireOnce;
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = String(init.body ?? '');
    const headers = new Headers(init.headers);
    calls.push({ url, body, headers });
    if (url.host !== 'www.smartmetertexas.com') {
      throw new Error(`Unexpected host ${url.host}`);
    }
    if (url.pathname === '/commonapi/user/authenticate') {
      const login = JSON.parse(body);
      return login.username === 'tx' && login.password === 'pass' ? json({ token: `t${++tokens}` }) : json({}, { status: 400 });
    }
    if (!headers.get('authorization')?.startsWith('Bearer t')) {
      return json({}, { status: 401 });
    }
    if (url.pathname === '/api/meter') {
      return json({ data: [{ esiid: '10443720001234567', meterNumber: '123456789LG', address: '1 Main St' }] });
    }
    if (url.pathname === '/api/adhoc/intervalsynch') {
      if (!expired) {
        expired = true;
        return json({}, { status: 401 });
      }
      const request = JSON.parse(body);
      const [month, day, year] = request.startDate.split('/');
      if (`${year}-${month}-${day}` > '2026-07-13' || `${year}-${month}-${day}` < '2026-07-01') {
        return json({ data: { errorMessage: 'No Energy Data received from the respective TDSP', energyData: [] } });
      }
      return json({ data: { energyData: [
        { DT: request.startDate, RT: 'C', RD: Array(96).fill('0.5-A').join(',') },
        { DT: request.startDate, RT: 'G', RD: Array(96).fill('0.25-A').join(',') },
      ] } });
    }
    throw new Error(`Unexpected request to ${address}`);
  };
  return { fetch, calls };
}

describe('Smart Meter Texas', () => {
  it('reads each slot\'s time from its position, including the repeated hour in November', () => {
    const normal = parseIntervals('07/01/2026', ['1', '', '', '', '', '', '', '', '', '', '', '', '2'].join(','), central);
    expect(normal.map((read) => read.start)).toEqual([central.parse('2026-07-01T00:00:00'), central.parse('2026-07-01T03:00:00')]);
    const hundred = Array(100).fill('');
    hundred[12] = '1';
    expect(parseIntervals('07/01/2026', hundred.join(','), central)[0]!.start).toBe(central.parse('2026-07-01T02:00:00'));
    // November 1, 2026 has 25 hours: slot 8 is the second 1 AM.
    expect(parseIntervals('11/01/2026', hundred.join(','), central)[0]!.start).toBe(central.parse('2026-11-01') + 3 * 3600);
  });

  it('takes what solar sent back off what the home used, and signs in again when a token runs out', async () => {
    const fake = fakeSmartMeterTexas({ expireOnce: true });
    const config = parseConfig({ platform: 'Opower', utility: 'oncor', username: 'tx', password: 'pass', historyDays: 14 });
    const [store] = await collect(config, [], directory, log, fake.fetch, NOW);
    // 96 slots of 0.5 kWh used and 0.25 kWh sent back.
    expect(store!.latestCompleteDay()).toEqual({ date: '2026-07-13', kwh: 24, cost: null });
    expect(store!.account.label).toBe('4567');
    expect(fake.calls.filter((call) => call.url.pathname === '/commonapi/user/authenticate')).toHaveLength(2);
    expect(fake.calls.every((call) => call.url.host === 'www.smartmetertexas.com')).toBe(true);
  });

  it('reports a refused login as permanent', async () => {
    const config = parseConfig({ platform: 'Opower', utility: 'oncor', username: 'tx', password: 'wrong' });
    await expect(collect(config, [], directory, log, fakeSmartMeterTexas().fetch, NOW)).rejects.toThrow(AuthError);
  });
});

const LOGIN_PAGE = '<form action="/Home/Login" method="post"><input name="__RequestVerificationToken" type="hidden" value="anti"><input name="LoginEmail"><input name="LoginPassword" type="password"></form>';
const DOWNLOAD_FORM = (service: string) => `<form action="/Usage/Download" method="post">
  <select name="SelectedServiceType"><option value="1"${service === '1' ? ' selected' : ''}>Electric</option><option value="2"${service === '2' ? ' selected' : ''}>Water</option></select>
  <input type="hidden" name="Meters[0].Value" value="E1"><input type="checkbox" name="Meters[0].Selected" value="true">
  <input type="hidden" name="Meters[1].Value" value="E2"><input type="checkbox" name="Meters[1].Selected" value="true">
  <select name="SelectedInterval"><option value="7" selected>Billing</option><option value="5">Hourly</option></select>
  <input name="Start" value=""><input name="End" value=""><input type="submit" value="Download"></form>`;

function fakeMyMeter(options: { password?: string } = {}) {
  const calls: Call[] = [];
  let loggedIn = false;
  const ajax = (html: string) => json({ AjaxResults: [{ Action: 'Replace', Value: html }], Data: null });
  const fetch: FetchLike = async (address, init) => {
    const url = new URL(address);
    const body = String(init.body ?? '');
    calls.push({ url, body, headers: new Headers(init.headers) });
    if (url.host !== 'my.snopud.com') {
      throw new Error(`Unexpected host ${url.host}`);
    }
    if (url.pathname === '/') {
      return new Response(LOGIN_PAGE);
    }
    if (url.pathname === '/Home/Login') {
      const form = new URLSearchParams(body);
      if (form.get('__RequestVerificationToken') !== 'anti' || form.get('LoginPassword') !== (options.password ?? 'pass')) {
        return json({ AjaxResults: [], Data: { LoginErrorMessage: 'Invalid' } });
      }
      loggedIn = true;
      return json({ AjaxResults: [{ Action: 'Redirect', Value: '/Integration/LoginActions' }], Data: {} });
    }
    if (!loggedIn) {
      return new Response(LOGIN_PAGE);
    }
    if (url.pathname === '/Dashboard') {
      return new Response('<ul><li data-property-id="88001234" class="current"><h2>Home</h2></li></ul>');
    }
    if (url.pathname === '/Usage/InitializeDownloadSettings') {
      return ajax(DOWNLOAD_FORM('2'));
    }
    if (url.pathname === '/Usage/UpdateDownloadSettings') {
      return ajax(DOWNLOAD_FORM('1'));
    }
    if (url.pathname === '/Usage/PresentDownloadErrors') {
      return ajax('');
    }
    if (url.pathname === '/Usage/Download') {
      const form = new URLSearchParams(body);
      expect(Object.fromEntries(form)).toMatchObject({
        SelectedServiceType: '1', SelectedInterval: '5', 'Meters[0].Selected': 'true', 'Meters[1].Selected': 'true',
      });
      const rows = ['Meter,Start,End,kWh,$'];
      for (let day = 1; day <= 13; day++) {
        for (let hour = 0; hour < 24; hour++) {
          const twelve = hour % 12 === 0 ? 12 : hour % 12;
          const stamp = `07/${String(day).padStart(2, '0')}/2026 ${String(twelve).padStart(2, '0')}:00:00 ${hour < 12 ? 'AM' : 'PM'}`;
          rows.push(`E1,${stamp},,1.5,0.15`, `E2,${stamp},,0.5,0.05`);
        }
      }
      return new Response(rows.join('\r\n'), { headers: { 'content-type': 'text/csv' } });
    }
    throw new Error(`Unexpected request to ${address}`);
  };
  return { fetch, calls };
}

describe('MyMeter', () => {
  it('reads a form the way a browser sends it', () => {
    expect(formFields(DOWNLOAD_FORM('2'), '/Usage/Download')).toEqual([
      ['SelectedServiceType', '2'], ['Meters[0].Value', 'E1'], ['Meters[1].Value', 'E2'], ['SelectedInterval', '7'], ['Start', ''], ['End', ''],
    ]);
  });

  it('keeps only electric usage', () => {
    expect(() => parseUsageCsv('Start,End,CF\n07/01/2026 01:00:00 AM,,5', central)).toThrow('not electric');
  });

  it('switches the download to hourly electric usage for every meter and adds the meters up', async () => {
    const fake = fakeMyMeter();
    const config = parseConfig({ platform: 'Opower', utility: 'snopud', username: 'me@example.com', password: 'pass', historyDays: 14 });
    const [store] = await collect(config, [], directory, log, fake.fetch, NOW);
    expect(store!.latestCompleteDay()).toEqual({ date: '2026-07-13', kwh: 48, cost: expect.closeTo(4.8, 6) });
    expect(store!.timeZone).toBe('America/Los_Angeles');
    expect(store!.account.label).toBe('1234');
    const withPassword = fake.calls.filter((call) => call.body.includes('pass'));
    expect(withPassword.map((call) => call.url.href)).toEqual(['https://my.snopud.com/Home/Login']);
  });

  it('reports a refused login as permanent', async () => {
    const config = parseConfig({ platform: 'Opower', utility: 'snopud', username: 'me@example.com', password: 'wrong' });
    await expect(collect(config, [], directory, log, fakeMyMeter().fetch, NOW)).rejects.toThrow(AuthError);
  });
});

describe('the new utilities', () => {
  it('are on their platforms and untested', () => {
    for (const id of ['pec', 'smarthub', 'oncor', 'centerpoint', 'tnmp', 'snopud', 'connexus']) {
      const utility = findUtility(id)!;
      expect(utility.platform).toBeDefined();
      expect(utility.tested).toBe(false);
    }
  });
});
