/**
 * One-time copy of the usage history that homebridge-evergy saved, so people who switch from it
 * keep their history and energy total. homebridge-opower started as a copy of homebridge-evergy,
 * and both save each account in the same format, apart from two fields this plugin added.
 *
 * homebridge-evergy's files are only read, never changed or removed.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { writeAtomically } from './store.js';

/** homebridge-evergy's folder inside the Homebridge storage folder. */
export const EVERGY_DIRECTORY = 'homebridge-evergy';
/** Written once the copy has run, so it never runs twice. */
export const IMPORT_MARKER = 'evergy-import.json';
/** homebridge-evergy only served Evergy, which reports every read in Central time. */
const EVERGY_TIME_ZONE = 'America/Chicago';
/** A year of hourly reads is under 1 MB, so anything far larger is not a history file. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const ACCOUNT_FILE = /^account-[0-9a-f]+\.json$/;

export interface ImportLog {
  info(message: string): void;
  warn(message: string): void;
}

export interface ImportResult {
  imported: number;
  skipped: number;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isNumberOrNull = (value: unknown) => value === null || isNumber(value);

function isRead(row: unknown): boolean {
  return Array.isArray(row) && row.length === 4 && isNumber(row[0]) && isNumber(row[1]) && row[0] < row[1] &&
    isNumber(row[2]) && isNumberOrNull(row[3]);
}

function isForecast(value: unknown): boolean {
  return value === null || (isObject(value) && typeof value.periodStart === 'string' && typeof value.periodEnd === 'string' &&
    ['usageToDate', 'costToDate', 'projectedUsage', 'projectedCost'].every((key) => isNumberOrNull(value[key])));
}

/**
 * Check a homebridge-evergy account file field by field and turn it into this plugin's format.
 * Returns the reason when anything is not as expected.
 */
export function convertEvergyAccount(data: unknown): { data: Json; uuid: string; label: string } | { error: string } {
  if (!isObject(data) || data.version !== 1) {
    return { error: 'unknown format' };
  }
  const { account } = data;
  if (!isObject(account) || typeof account.uuid !== 'string' || account.uuid === '' || typeof account.customerUuid !== 'string' ||
    typeof account.label !== 'string' || typeof account.hourly !== 'boolean') {
    return { error: 'unknown account details' };
  }
  if (!Array.isArray(data.reads) || !data.reads.every(isRead)) {
    return { error: 'unknown usage rows' };
  }
  if (typeof data.active !== 'boolean' || !isNumberOrNull(data.counterStart) || !isNumber(data.countedKwh) || data.countedKwh < 0 ||
    !isNumber(data.backfillDays) || !isNumber(data.backfillAttempts) || !isForecast(data.forecast)) {
    return { error: 'unknown totals' };
  }
  return {
    uuid: account.uuid,
    label: account.label,
    data: {
      version: 1,
      account: { uuid: account.uuid, customerUuid: account.customerUuid, label: account.label, hourly: account.hourly },
      timeZone: EVERGY_TIME_ZONE,
      active: data.active,
      missingSince: null,
      reads: data.reads,
      counterStart: data.counterStart,
      countedKwh: data.countedKwh,
      backfillDays: data.backfillDays,
      backfillAttempts: data.backfillAttempts,
      // Zero makes the first start sign in at once, which shows that the new login works.
      lastSuccess: 0,
      forecast: data.forecast,
    },
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copy homebridge-evergy's saved accounts into this plugin's folder, once. An account this plugin
 * already has is left alone. Returns undefined when there was nothing to do.
 */
export async function importEvergyHistory(storagePath: string, directory: string, log: ImportLog): Promise<ImportResult | undefined> {
  const marker = join(directory, IMPORT_MARKER);
  if (await exists(marker)) {
    return undefined;
  }
  const source = join(storagePath, EVERGY_DIRECTORY);
  let files: string[];
  try {
    files = (await readdir(source)).filter((file) => ACCOUNT_FILE.test(file)).sort();
  } catch {
    // No homebridge-evergy history on this server.
    return undefined;
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const result: ImportResult = { imported: 0, skipped: 0 };
  for (const file of files) {
    try {
      const stats = await lstat(join(source, file));
      if (!stats.isFile() || stats.size > MAX_FILE_BYTES) {
        throw new Error('not a history file');
      }
      const converted = convertEvergyAccount(JSON.parse(await readFile(join(source, file), 'utf8')));
      if ('error' in converted) {
        throw new Error(converted.error);
      }
      // The same name this plugin's store gives the account.
      const id = createHash('sha256').update(converted.uuid).digest('hex').slice(0, 16);
      const target = join(directory, `account-${id}.json`);
      if (await exists(target) || await exists(`${target}.unreadable`)) {
        log.info(`Account ending ${converted.label} already has history here, so its homebridge-evergy history was not copied`);
        result.skipped++;
        continue;
      }
      await writeAtomically(target, JSON.stringify(converted.data));
      const rows = converted.data.reads as [number][];
      const since = rows.length > 0 ? ` since ${new Date(rows[0]![0] * 1000).toISOString().slice(0, 10)}` : '';
      log.info(`Copied the saved usage for account ending ${converted.label} from homebridge-evergy (${rows.length} reads${since})`);
      result.imported++;
    } catch (error) {
      log.warn(`Did not copy homebridge-evergy history file ${file}: ${(error as Error).message}. It was left as it is.`);
      result.skipped++;
    }
  }
  await writeFile(marker, JSON.stringify({ time: Math.floor(Date.now() / 1000), ...result }), { mode: 0o600 });
  return result;
}
