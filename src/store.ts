import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { Account, BillForecast, UsageRead } from './opower/client.js';
import type { SignInReport } from './report.js';
import { addDays, LocalTime } from './time.js';

const VERSION = 1;
const MAX_BACKFILL_ATTEMPTS = 3;
const HOUR = 3600;
/** An account must be missing from every sign-in this long before its meter is removed. */
export const RETIRE_AFTER = 7 * 24 * HOUR;

interface StoreData {
  version: number;
  account: Account;
  /** The utility's time zone, which decides where each day starts. */
  timeZone: string;
  /** False once the account has been missing from the login for RETIRE_AFTER. */
  active: boolean;
  /** When a sign-in first stopped listing the account. Missing in files from before 0.2.1. */
  missingSince?: number | null;
  /** Rows of [start, end, kWh, cost], oldest first. */
  reads: [number, number, number, number | null][];
  /** Energy before this moment is history from before the plugin was installed. */
  counterStart: number | null;
  /** Highest total ever reported: a meter must never run backwards. */
  countedKwh: number;
  /** Energy counted before these reads, such as a total Apple Home already had when the history was lost. */
  counterOffset?: number;
  backfillDays: number;
  backfillAttempts: number;
  lastSuccess: number;
  forecast: BillForecast | null;
}

export interface DayUsage {
  date: string;
  kwh: number;
  cost: number | null;
}

/**
 * Replace a file in one step. The temporary name is unique, because the settings page runs in its
 * own process and can write the same file, and the data reaches the disk before the rename, so a
 * power cut cannot leave an empty file in place of the history.
 */
export async function writeAtomically(path: string, content: string): Promise<void> {
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(content);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** How the latest try to reach the utility went, for the settings page. */
export interface SignInResult {
  /** Epoch seconds. */
  time: number;
  error: string | null;
  /** True when the login itself was refused, not just a failed connection. */
  refused: boolean;
  /** For a refused login: a salted fingerprint of what was tried, so a restart can tell whether anything changed. */
  login?: { salt: string; hash: string };
  /** What the settings page can offer to send, with personal details already removed. */
  report?: SignInReport;
}

const SIGN_IN_FILE = 'sign-in.json';

/** What a sign-in is made of: the login in the settings and what a code entry saved. */
export interface LoginParts {
  utility: string;
  username: string;
  password: string;
  totpSecret?: string;
  loginData: Record<string, unknown>;
  /** A co-op address, share link or account number, for utilities that need one. */
  extra?: string;
}

function fingerprint(parts: LoginParts, salt: string): string {
  const { utility, username, password, totpSecret, loginData, extra } = parts;
  // Logins without an extra setting keep the fingerprint they had before it existed.
  const values = [utility, username, password, totpSecret ?? '', loginData, ...(extra ? [extra] : [])];
  return createHmac('sha256', salt).update(JSON.stringify(values)).digest('hex');
}

export async function saveSignIn(
  directory: string, error: string | null, refused = false, login?: LoginParts, report?: SignInReport,
): Promise<void> {
  const result: SignInResult = { time: Math.floor(Date.now() / 1000), error, refused, ...(report ? { report } : {}) };
  if (refused && login) {
    const salt = randomBytes(16).toString('hex');
    result.login = { salt, hash: fingerprint(login, salt) };
  }
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeAtomically(join(directory, SIGN_IN_FILE), JSON.stringify(result));
}

/** True when this login is the one that was last refused. */
export function sameRefusedLogin(result: SignInResult, login: LoginParts): boolean {
  return result.refused && Boolean(result.login) && fingerprint(login, result.login!.salt) === result.login!.hash;
}

/** Undefined before the first try. */
export async function loadSignIn(directory: string): Promise<SignInResult | undefined> {
  try {
    return JSON.parse(await readFile(join(directory, SIGN_IN_FILE), 'utf8')) as SignInResult;
  } catch {
    return undefined;
  }
}

const REPORTS_FILE = 'reports.json';

/** Utilities whose "let others know it works" offer someone already sent or turned down. */
export async function loadHiddenOffers(directory: string): Promise<string[]> {
  try {
    const { hidden } = JSON.parse(await readFile(join(directory, REPORTS_FILE), 'utf8')) as { hidden?: unknown };
    return Array.isArray(hidden) ? hidden.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export async function hideOffer(directory: string, utility: string): Promise<void> {
  const hidden = new Set(await loadHiddenOffers(directory));
  hidden.add(utility);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeAtomically(join(directory, REPORTS_FILE), JSON.stringify({ hidden: [...hidden] }));
}

const LOGIN_DATA_FILE = 'login-data.json';

interface SavedLoginData {
  utility: string;
  username: string;
  data: Record<string, unknown>;
}

/** What a code entry saved for this utility and username, so later sign-ins skip the code. */
export async function loadLoginData(directory: string, utility: string, username: string): Promise<Record<string, unknown>> {
  try {
    const saved = JSON.parse(await readFile(join(directory, LOGIN_DATA_FILE), 'utf8')) as SavedLoginData;
    return saved.utility === utility && saved.username === username && typeof saved.data === 'object' && saved.data ? saved.data : {};
  } catch {
    return {};
  }
}

export async function saveLoginData(directory: string, utility: string, username: string, data: Record<string, unknown>): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const saved: SavedLoginData = { utility, username, data };
  await writeAtomically(join(directory, LOGIN_DATA_FILE), JSON.stringify(saved));
}

/** Everything known about one electric account, kept on disk between restarts. */
export class AccountStore {
  private readonly byStart = new Map<number, UsageRead>();
  private readonly time: LocalTime;
  private sorted: UsageRead[] = [];

  private constructor(
    private readonly directory: string,
    private readonly data: StoreData,
  ) {
    this.time = new LocalTime(data.timeZone);
    for (const [start, end, kwh, cost] of data.reads) {
      this.byStart.set(start, { start, end, kwh, cost });
    }
    this.sort();
  }

  static create(directory: string, account: Account, timeZone: string): AccountStore {
    return new AccountStore(directory, {
      version: VERSION, account, timeZone, active: true, reads: [], counterStart: null, countedKwh: 0,
      backfillDays: 0, backfillAttempts: 0, lastSuccess: 0, forecast: null,
    });
  }

  /**
   * Load every saved account. Unreadable files are set aside, not deleted. With readOnly, as for the
   * settings page, nothing on disk changes: unreadable files are only reported.
   */
  static async loadAll(directory: string, onError: (message: string) => void, options: { readOnly?: boolean } = {}): Promise<AccountStore[]> {
    if (options.readOnly) {
      const files = await readdir(directory).catch(() => [] as string[]);
      return AccountStore.loadFiles(directory, files, onError, true);
    }
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return AccountStore.loadFiles(directory, await readdir(directory), onError, false);
  }

  private static async loadFiles(directory: string, files: string[], onError: (message: string) => void, readOnly: boolean): Promise<AccountStore[]> {
    const stores: AccountStore[] = [];
    for (const file of files) {
      if (!/^account-[0-9a-f]+\.json$/.test(file)) {
        continue;
      }
      const path = join(directory, file);
      try {
        const data = JSON.parse(await readFile(path, 'utf8')) as StoreData;
        if (data.version !== VERSION || !data.account?.uuid || !Array.isArray(data.reads) || typeof data.timeZone !== 'string') {
          throw new Error('unknown format');
        }
        stores.push(new AccountStore(directory, data));
      } catch (error) {
        if (readOnly) {
          onError(`Could not read history file ${file}: ${(error as Error).message}`);
          continue;
        }
        onError(`Setting aside unreadable history file ${file}: ${(error as Error).message}`);
        await rename(path, `${path}.unreadable`).catch(() => undefined);
      }
    }
    return stores;
  }

  /** Stable identifier that does not reveal the account. */
  get id(): string {
    return createHash('sha256').update(this.data.account.uuid).digest('hex').slice(0, 16);
  }

  get account(): Account {
    return this.data.account;
  }

  get timeZone(): string {
    return this.data.timeZone;
  }

  get active(): boolean {
    return this.data.active;
  }

  get lastSuccess(): number {
    return this.data.lastSuccess;
  }

  get forecast(): BillForecast | null {
    return this.data.forecast;
  }

  get reads(): readonly UsageRead[] {
    return this.sorted;
  }

  /** Lifetime energy for the Matter meter, in kWh. Never decreases. */
  get meterKwh(): number {
    return this.data.countedKwh;
  }

  get csvPath(): string {
    return join(this.directory, `usage-${this.id}.csv`);
  }

  /**
   * A sign-in worked but did not list this account. Utilities sometimes leave an account out of
   * one answer, so the account is only retired once it has been missing for RETIRE_AFTER.
   * Returns true when it was retired now.
   */
  markMissing(now: number): boolean {
    if (!this.data.active) {
      return false;
    }
    this.data.missingSince ??= now;
    if (now - this.data.missingSince < RETIRE_AFTER) {
      return false;
    }
    this.data.active = false;
    return true;
  }

  /** First day the next request should cover. */
  nextFetchStart(today: string, historyDays: number): string {
    const last = this.sorted.at(-1);
    if (!last || (historyDays > this.data.backfillDays && this.data.backfillAttempts < MAX_BACKFILL_ATTEMPTS)) {
      return addDays(today, -historyDays);
    }
    // Look back a week: utilities fill gaps and correct estimates after first publishing them.
    return addDays(this.time.date(last.start), -7);
  }

  /** Merge freshly fetched data. */
  update(account: Account, reads: UsageRead[], options: { from: string; today: string; historyDays: number; complete: boolean; now: number }): void {
    this.data.account = account;
    this.data.active = true;
    this.data.missingSince = null;
    for (const read of reads) {
      const known = this.byStart.get(read.start);
      // A usage-only answer must not erase a cost that was already published.
      this.byStart.set(read.start, { ...read, cost: read.cost ?? known?.cost ?? null });
    }
    this.sort();
    this.data.lastSuccess = options.now;

    if (options.from <= addDays(options.today, -options.historyDays)) {
      if (options.complete) {
        this.data.backfillDays = options.historyDays;
        this.data.backfillAttempts = 0;
      } else {
        this.data.backfillAttempts++;
      }
    }

    const first = this.sorted[0];
    if (first) {
      this.data.counterStart ??= first.start;
      this.data.countedKwh = Math.max(this.data.countedKwh, (this.data.counterOffset ?? 0) + this.readsTotal());
    }
  }

  /**
   * The meter already showed this total, for example before a history file was lost. Keep counting
   * from it, so the meter never runs backwards and new usage still adds to it.
   */
  carryOver(kwh: number): boolean {
    if (!Number.isFinite(kwh) || kwh <= this.data.countedKwh) {
      return false;
    }
    this.data.counterOffset = kwh - this.readsTotal();
    this.data.countedKwh = kwh;
    return true;
  }

  /** Energy in the saved reads since the counter started. */
  private readsTotal(): number {
    let total = 0;
    for (const read of this.sorted) {
      if (this.data.counterStart !== null && read.start >= this.data.counterStart) {
        total += Math.max(0, read.kwh);
      }
    }
    return total;
  }

  setForecast(forecast: BillForecast | undefined): void {
    this.data.forecast = forecast ?? null;
  }

  /** Totals for every fully published day, oldest first. */
  dailyUsage(): DayUsage[] {
    const days = new Map<string, DayUsage & { covered: number }>();
    for (const read of this.sorted) {
      const date = this.time.date(read.start);
      const day = days.get(date) ?? { date, kwh: 0, cost: 0, covered: 0 };
      day.kwh += read.kwh;
      // A day with any unpriced hour has no meaningful total cost.
      day.cost = day.cost === null || read.cost === null ? null : day.cost + read.cost;
      day.covered += read.end - read.start;
      days.set(date, day);
    }
    // 23 hours is a whole day when daylight saving starts.
    return [...days.values()].filter((day) => day.covered >= 23 * HOUR).map(({ date, kwh, cost }) => ({ date, kwh, cost }));
  }

  /** The most recent day whose usage is fully published. */
  latestCompleteDay(): DayUsage | undefined {
    return this.dailyUsage().at(-1);
  }

  async save(): Promise<void> {
    this.data.reads = this.sorted.map((read) => [read.start, read.end, read.kwh, read.cost]);
    await writeAtomically(join(this.directory, `account-${this.id}.json`), JSON.stringify(this.data));
    const rows = this.sorted.map((read) =>
      [new Date(read.start * 1000).toISOString(), new Date(read.end * 1000).toISOString(), read.kwh, read.cost ?? ''].join(','));
    await writeAtomically(this.csvPath, `${['start,end,kwh,cost_usd', ...rows].join('\n')}\n`);
  }

  private sort(): void {
    this.sorted = [...this.byStart.values()].sort((a, b) => a.start - b.start);
  }
}
