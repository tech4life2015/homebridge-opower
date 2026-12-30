import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkLogin } from '../src/check.js';
import { collect } from '../src/collector.js';
import { parseConfig } from '../src/config.js';
import { AuthError, ServiceError } from '../src/opower/errors.js';
import { AccountStore, loadSignIn, saveSignIn } from '../src/store.js';
import { LocalTime } from '../src/time.js';
import { parseWidget } from '../src/utilities/evergy.js';
import { fakeEvergy, type FakeOptions } from './fakeUtility.js';

const central = new LocalTime('America/Chicago');
const parseTimestamp = (value: string) => central.parse(value);

const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;
const PUBLISHED = parseTimestamp('2026-07-14T00:00:00'); // Everything through July 13, local time.
const log = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const config = (extra = {}) => parseConfig({ platform: 'Opower', utility: 'evergy', username: 'user', password: 'pass', historyDays: 60, ...extra });

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opower-test-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const run = (options: Partial<FakeOptions> = {}, known: AccountStore[] = [], extra = {}, now = NOW) => {
  const fake = fakeEvergy({ publishedUntil: PUBLISHED, ...options });
  return { fake, result: collect(config(extra), known, directory, log, fake.fetch, now) };
};

describe('time', () => {
  it('uses Central offsets on both sides of daylight saving', () => {
    expect(central.midnight('2026-07-01')).toBe('2026-07-01T00:00:00-05:00');
    expect(central.midnight('2026-12-01')).toBe('2026-12-01T00:00:00-06:00');
    expect(central.midnight('2026-03-08')).toBe('2026-03-08T00:00:00-06:00');
    expect(central.midnight('2026-11-01')).toBe('2026-11-01T00:00:00-05:00');
    expect(parseTimestamp('2026-07-01T00:00:00.000-05:00')).toBe(parseTimestamp('2026-07-01'));
    expect(central.date(parseTimestamp('2026-07-01') - 1)).toBe('2026-06-30');
  });

  it.each([
    ['America/Los_Angeles', '2026-03-08', '-08:00', '2026-07-01', '-07:00'],
    ['America/New_York', '2026-11-01', '-04:00', '2026-12-01', '-05:00'],
    ['America/Indiana/Indianapolis', '2026-03-08', '-05:00', '2026-03-09', '-04:00'],
    ['America/Phoenix', '2026-03-08', '-07:00', '2026-07-01', '-07:00'],
  ])('finds midnight in %s', (zone, day1, offset1, day2, offset2) => {
    const time = new LocalTime(zone);
    expect(time.midnight(day1)).toBe(`${day1}T00:00:00${offset1}`);
    expect(time.midnight(day2)).toBe(`${day2}T00:00:00${offset2}`);
    expect(time.date(time.parse(day2))).toBe(day2);
    expect(time.date(time.parse(day2) - 1)).not.toBe(day2);
  });

  it('reads local times after the clocks change at their real offset', () => {
    expect(new Date(central.parse('2026-03-08T03:00:00') * 1000).toISOString()).toBe('2026-03-08T08:00:00.000Z');
    expect(new Date(central.parse('2026-03-08T01:00:00') * 1000).toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });
});

describe('sign-in', () => {
  it.each([[false], [true]])('works with the legacy flow set to %s', async (legacyFlow) => {
    expect(await run({ legacyFlow }).result).toHaveLength(1);
  });

  it('reports wrong credentials as permanent', async () => {
    await expect(run({ password: 'different' }).result).rejects.toThrow(AuthError);
    await expect(run({}, [], { username: 'nobody' }).result).rejects.toThrow('does not recognise');
  });

  it('answers No to the MFA offer, whatever an older config says', async () => {
    const { fake, result } = run({ mfaPrompt: true }, [], { declineMfaPrompt: false });
    expect(await result).toHaveLength(1);
    expect(JSON.stringify(fake.calls)).toContain('"secure-account-option":"No"');
  });

  it('sends the password to the sign-in service only', async () => {
    const { fake, result } = run();
    await result;
    const withPassword = fake.calls.filter((call) => JSON.stringify(call.body).includes('pass"'));
    expect(withPassword.map((call) => call.url.host)).toEqual(['auth.pingone.com']);
  });

  it.each(['https://pingone.example', 'https://auth.pingone.com.example', 'https://auth.pingone.com@bad.example', 'http://auth.pingone.com', 'nonsense'])(
    'refuses a login page that names %s as the sign-in service', (root) => {
      const settings = ['company-id', 'sk-api-key', 'policy-id', 'post-processing-api', 'datasource-item-id']
        .map((name) => `data-davinci-${name}="x"`).join(' ');
      const page = (address: string) => `<div class="davinci-widget-wrapper" ${settings} data-davinci-api-root="${address}">`;
      expect(parseWidget(page('https://auth.pingone.com')).apiRoot).toBe('https://auth.pingone.com');
      expect(() => parseWidget(page(root))).toThrow('unexpected sign-in service');
    });
});

describe('sign-in result', () => {
  it('is remembered for the settings page', async () => {
    expect(await loadSignIn(directory)).toBeUndefined();
    await saveSignIn(directory, 'Evergy rejected this password', true);
    expect(await loadSignIn(directory)).toMatchObject({ error: 'Evergy rejected this password', refused: true });
    await saveSignIn(directory, null);
    expect(await loadSignIn(directory)).toMatchObject({ error: null, refused: false });
  });
});

describe('usage', () => {
  it.each([[false], [true]])('collects history without gaps or unpublished zeros (inclusive end: %s)', async (inclusiveEnd) => {
    const [store] = await run({ inclusiveEnd }).result;
    expect(store!.reads[0]!.start).toBe(parseTimestamp('2026-05-16'));
    expect(store!.reads.at(-1)!.end).toBe(PUBLISHED);
    expect(store!.reads).toHaveLength(59 * 24);
    expect(store!.reads.every((read, index) => index === 0 || read.start === store!.reads[index - 1]!.end)).toBe(true);
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-07-13', kwh: 36, cost: expect.closeTo(5.04) });
    expect(store!.meterKwh).toBeCloseTo(59 * 36);
    expect(store!.forecast).toMatchObject({ usageToDate: 410.5, projectedCost: 180, periodStart: '2026-07-01' });
  });

  it('fills in usage that has no cost yet', async () => {
    const [store] = await run({ costUntil: PUBLISHED - 48 * 3600 }).result;
    expect(store!.reads).toHaveLength(59 * 24);
    expect(store!.reads.at(-1)!.cost).toBeNull();
    expect(store!.latestCompleteDay()!.cost).toBeNull();
    expect(store!.reads[0]!.cost).toBeCloseTo(0.21);
  });

  it('works when the cost endpoint fails and there is no forecast', async () => {
    const [store] = await run({ failCost: true, noForecast: true }).result;
    expect(store!.reads).toHaveLength(59 * 24);
    expect(store!.forecast).toBeNull();
  });

  it('ignores a partly published day', async () => {
    const [store] = await run({ publishedUntil: PUBLISHED + 5 * 3600 }).result;
    expect(store!.latestCompleteDay()!.date).toBe('2026-07-13');
  });

  it('counts daylight saving days as complete', async () => {
    const now = Date.parse('2026-03-10T15:00:00Z') / 1000;
    const [store] = await run({ publishedUntil: parseTimestamp('2026-03-09') }, [], {}, now).result;
    expect(store!.latestCompleteDay()).toMatchObject({ date: '2026-03-08', kwh: 23 * 1.5 });
  });

  it('keeps the meter monotonic across restarts, new data, corrections and longer backfills', async () => {
    const [first] = await run().result;
    const before = first!.meterKwh;

    const reload = async () => AccountStore.loadAll(directory, (message) => expect.fail(message));
    const next = run({ publishedUntil: PUBLISHED + 24 * 3600 }, await reload(), {}, NOW + 86400);
    const [second] = await next.result;
    expect(second!.meterKwh).toBeCloseTo(before + 36);
    // Only the last days are fetched again.
    expect(next.fake.calls.filter((call) => call.url.pathname.includes('/cost/'))).toHaveLength(1);

    const [corrected] = await run({ publishedUntil: PUBLISHED + 24 * 3600, kwhPerHour: 1 }, await reload(), {}, NOW + 86400).result;
    expect(corrected!.meterKwh).toBe(second!.meterKwh);

    const [longer] = await run({ publishedUntil: PUBLISHED + 24 * 3600 }, await reload(), { historyDays: 200 }, NOW + 86400).result;
    expect(longer!.reads.length).toBeGreaterThan(190 * 24);
    expect(longer!.meterKwh).toBeCloseTo(second!.meterKwh);
  });

  it('stops at the start of service', async () => {
    const [store] = await run({ oldest: '2026-07-01' }).result;
    expect(store!.reads).toHaveLength(13 * 24);
  });
});

describe('login test', () => {
  it('summarises a working login and explains a broken one', async () => {
    const { fetch } = fakeEvergy({ publishedUntil: Math.floor(Date.now() / 1000) - 36 * 3600 });
    const [account] = await checkLogin({ utility: 'evergy', username: 'user', password: 'pass' }, undefined, fetch);
    expect(account).toMatchObject({ label: '6789', latestDay: { kwh: expect.any(Number) } });
    await expect(checkLogin({ utility: 'evergy', username: 'user', password: 'wrong' }, undefined, fetch)).rejects.toThrow('rejected this password');
    await expect(checkLogin({ utility: 'evergy' }, undefined, fetch)).rejects.toThrow('username and password');
    await expect(checkLogin({}, undefined, fetch)).rejects.toThrow('Choose your utility');
  });
});

describe('storage', () => {
  it('writes a CSV and sets a corrupt file aside', async () => {
    const [store] = await run().result;
    const csv = (await readFile(store!.csvPath, 'utf8')).split('\n');
    expect(csv[0]).toBe('start,end,kwh,cost_usd');
    expect(csv).toHaveLength(59 * 24 + 2);

    await writeFile(join(directory, 'account-abc.json'), '{broken');
    const messages: string[] = [];
    expect(await AccountStore.loadAll(directory, (message) => messages.push(message))).toHaveLength(1);
    expect(messages[0]).toContain('account-abc.json');
  });

  it('carries on from the total Apple Home already had when the history was lost', async () => {
    const [fresh] = await run().result;
    const total = fresh!.meterKwh;
    // As if the history file had been lost: a new store, but Homebridge still has the meter at 5,000 kWh.
    await rm(join(directory, `account-${fresh!.id}.json`));
    const shown = (id: string) => (id === fresh!.id ? 5000 : undefined);
    const [rebuilt] = await collect(config(), [], directory, log, fakeEvergy({ publishedUntil: PUBLISHED }).fetch, NOW, shown);
    expect(total).toBeLessThan(5000);
    expect(rebuilt!.meterKwh).toBe(5000);
    // New usage adds to it.
    const sum = (store: AccountStore) => store.reads.reduce((kwh, read) => kwh + Math.max(0, read.kwh), 0);
    const before = sum(rebuilt!);
    const later = PUBLISHED + 24 * 3600;
    const [next] = await collect(config(), [rebuilt!], directory, log, fakeEvergy({ publishedUntil: later }).fetch, NOW + 24 * 3600, shown);
    const added = sum(next!) - before;
    expect(added).toBeGreaterThan(0);
    expect(next!.meterKwh).toBeCloseTo(5000 + added);
  });

  it('leaves no temporary files behind', async () => {
    await run().result;
    expect((await readdir(directory)).filter((file) => file.endsWith('.tmp'))).toEqual([]);
  });

  it('changes nothing on disk when the settings page reads the history', async () => {
    await writeFile(join(directory, 'account-abc.json'), '{broken');
    const messages: string[] = [];
    expect(await AccountStore.loadAll(directory, (message) => messages.push(message), { readOnly: true })).toHaveLength(0);
    expect(messages[0]).toContain('account-abc.json');
    expect(await readdir(directory)).toEqual(['account-abc.json']);
  });
});

describe('http', () => {
  it('turns network failures into retryable errors', async () => {
    const offline = () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }));
    await expect(collect(config(), [], directory, log, offline)).rejects.toThrow(ServiceError);
  });
});

describe('accounts missing from a sign-in', () => {
  it('keep their meter for a week before they are retired', async () => {
    const other = { uuid: 'other-account', customerUuid: 'c', label: '9999', hourly: true };
    const missing = AccountStore.create(directory, other, 'America/Chicago');
    missing.update(other, [{ start: PUBLISHED - 3600, end: PUBLISHED, kwh: 1, cost: null }],
      { from: '2026-07-01', today: '2026-07-15', historyDays: 60, complete: true, now: NOW });

    await run({}, [missing]).result;
    expect(missing.active).toBe(true);
    await run({}, [missing], {}, NOW + 6 * 86400).result;
    expect(missing.active).toBe(true);
    await run({}, [missing], {}, NOW + 7 * 86400).result;
    expect(missing.active).toBe(false);
  });

  it('start the week again when the account comes back', async () => {
    const other = { uuid: 'other-account', customerUuid: 'c', label: '9999', hourly: true };
    const store = AccountStore.create(directory, other, 'America/Chicago');
    expect(store.markMissing(NOW)).toBe(false);
    store.update(other, [], { from: '2026-07-14', today: '2026-07-15', historyDays: 60, complete: true, now: NOW });
    expect(store.markMissing(NOW + 6 * 86400)).toBe(false);
    expect(store.markMissing(NOW + 12 * 86400)).toBe(false);
    expect(store.markMissing(NOW + 13 * 86400)).toBe(true);
  });
});
