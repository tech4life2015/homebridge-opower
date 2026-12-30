import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collect } from '../src/collector.js';
import { parseConfig } from '../src/config.js';
import { convertEvergyAccount, EVERGY_DIRECTORY, IMPORT_MARKER, importEvergyHistory } from '../src/evergyImport.js';
import { AccountStore } from '../src/store.js';
import { LocalTime } from '../src/time.js';
import { fakeEvergy } from './fakeUtility.js';

const central = new LocalTime('America/Chicago');
const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;
const PUBLISHED = central.parse('2026-07-14T00:00:00');
const HOUR = 3600;
const config = (extra = {}) => parseConfig({ platform: 'Opower', utility: 'evergy', username: 'user', password: 'pass', historyDays: 60, ...extra });
const quiet = { info: () => undefined, warn: () => undefined, debug: () => undefined };

let storage: string;
let evergy: string;
let opower: string;
let log: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };

beforeEach(async () => {
  storage = await mkdtemp(join(tmpdir(), 'opower-import-'));
  evergy = join(storage, EVERGY_DIRECTORY);
  opower = join(storage, 'homebridge-opower');
  log = { info: vi.fn(), warn: vi.fn() };
});
afterEach(() => rm(storage, { recursive: true, force: true }));

/** An account file in homebridge-evergy 0.2.1's format. */
function evergyAccount(uuid = 'acct', extra: Record<string, unknown> = {}) {
  const start = central.parse('2026-07-01T00:00:00');
  return {
    version: 1,
    account: { uuid, customerUuid: 'cust', label: '6789', hourly: true },
    active: true,
    reads: Array.from({ length: 48 }, (_, hour) => [start + hour * HOUR, start + (hour + 1) * HOUR, 1.5, 0.2]),
    counterStart: start,
    countedKwh: 72,
    backfillDays: 60,
    backfillAttempts: 0,
    lastSuccess: NOW - HOUR,
    forecast: { periodStart: '2026-07-01', periodEnd: '2026-07-31', usageToDate: 72, costToDate: 9.6, projectedUsage: 900, projectedCost: 120 },
    ...extra,
  };
}

async function writeEvergy(name: string, content: unknown): Promise<string> {
  await mkdir(evergy, { recursive: true });
  const path = join(evergy, name);
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

const loadOpower = () => AccountStore.loadAll(opower, (message) => expect.fail(message));
// The name homebridge-evergy and this plugin both give account 'acct'.
const ACCT_FILE = 'account-def0b17f603285ef.json';

describe('homebridge-evergy history import', () => {
  it('copies an account, keeping its history and meter total, and leaves the original alone', async () => {
    const id = (await AccountStore.create(opower, evergyAccount().account, 'America/Chicago')).id;
    const path = await writeEvergy(`account-${id}.json`, evergyAccount());
    const original = await readFile(path, 'utf8');

    expect(await importEvergyHistory(storage, opower, log)).toEqual({ imported: 1, skipped: 0 });

    const [store] = await loadOpower();
    expect(store!.id).toBe(id);
    expect(store!.timeZone).toBe('America/Chicago');
    expect(store!.reads).toHaveLength(48);
    expect(store!.meterKwh).toBe(72);
    expect(store!.lastSuccess).toBe(0);
    expect(store!.forecast).toMatchObject({ projectedCost: 120 });
    expect(store!.dailyUsage()).toEqual([
      { date: '2026-07-01', kwh: 36, cost: expect.closeTo(4.8) },
      { date: '2026-07-02', kwh: 36, cost: expect.closeTo(4.8) },
    ]);
    expect(await readFile(path, 'utf8')).toBe(original);
    expect(await readdir(evergy)).toEqual([`account-${id}.json`]);
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining('account ending 6789'));
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('runs only once', async () => {
    await writeEvergy(ACCT_FILE, evergyAccount());
    await importEvergyHistory(storage, opower, log);
    await rm(join(opower, ACCT_FILE));
    expect(await importEvergyHistory(storage, opower, log)).toBeUndefined();
    expect(await readdir(opower)).toEqual([IMPORT_MARKER]);
  });

  it('does nothing when homebridge-evergy never ran here', async () => {
    expect(await importEvergyHistory(storage, opower, log)).toBeUndefined();
    await expect(readdir(opower)).rejects.toThrow();
  });

  it('never replaces history this plugin already has', async () => {
    await writeEvergy(ACCT_FILE, evergyAccount());
    await mkdir(opower, { recursive: true });
    await writeFile(join(opower, ACCT_FILE), 'mine');

    expect(await importEvergyHistory(storage, opower, log)).toEqual({ imported: 0, skipped: 1 });
    expect(await readFile(join(opower, ACCT_FILE), 'utf8')).toBe('mine');
  });

  it('skips files it does not recognise and copies the rest', async () => {
    await writeEvergy(ACCT_FILE, evergyAccount());
    await writeEvergy('account-aaaa.json', '{ not json');
    await writeEvergy('account-bbbb.json', evergyAccount('b', { version: 2 }));
    await writeEvergy('account-cccc.json', evergyAccount('c', { reads: [[2, 1, 1, null]] }));
    await writeEvergy('account-dddd.json', evergyAccount('d', { countedKwh: -1 }));
    await symlink(join(evergy, ACCT_FILE), join(evergy, 'account-eeee.json'));
    await writeEvergy('sign-in.json', { time: 1, error: null, refused: false });

    expect(await importEvergyHistory(storage, opower, log)).toEqual({ imported: 1, skipped: 5 });
    expect(log.warn).toHaveBeenCalledTimes(5);
    expect((await readdir(opower)).sort()).toEqual([ACCT_FILE, IMPORT_MARKER]);
  });

  it('rejects fields of the wrong kind', () => {
    expect(convertEvergyAccount(null)).toEqual({ error: 'unknown format' });
    expect(convertEvergyAccount(evergyAccount('a', { account: { uuid: 'a' } }))).toEqual({ error: 'unknown account details' });
    expect(convertEvergyAccount(evergyAccount('a', { reads: [[1, 2, 'x', null]] }))).toEqual({ error: 'unknown usage rows' });
    expect(convertEvergyAccount(evergyAccount('a', { forecast: 'soon' }))).toEqual({ error: 'unknown totals' });
    expect(convertEvergyAccount(evergyAccount())).toMatchObject({ uuid: 'acct', data: { timeZone: 'America/Chicago', missingSince: null } });
  });

  it('carries on from the copied history at the next sign-in', async () => {
    // Make realistic history with the shared download code, then save it the way homebridge-evergy does.
    const made = join(storage, 'made');
    await mkdir(made);
    const [first] = await collect(config(), [], made, quiet, fakeEvergy({ publishedUntil: PUBLISHED }).fetch, NOW);
    const saved = JSON.parse(await readFile(join(made, `account-${first!.id}.json`), 'utf8')) as Record<string, unknown>;
    delete saved.timeZone;
    delete saved.missingSince;
    await writeEvergy(`account-${first!.id}.json`, saved);

    await importEvergyHistory(storage, opower, log);
    const fake = fakeEvergy({ publishedUntil: PUBLISHED + 24 * HOUR });
    const [next] = await collect(config(), await loadOpower(), opower, quiet, fake.fetch, NOW + 24 * HOUR);

    expect(next!.reads[0]).toEqual(first!.reads[0]);
    expect(next!.meterKwh).toBeCloseTo(first!.meterKwh + 36);
    // Only the last week is downloaded again, not the whole history.
    expect(fake.calls.filter((call) => call.url.pathname.includes('/cost/'))).toHaveLength(1);
  });
});
