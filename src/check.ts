import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PlatformConfig } from 'homebridge';

import { collect, type CollectorLog } from './collector.js';
import { parseConfig } from './config.js';
import type { BillForecast } from './opower/client.js';
import type { FetchLike } from './opower/http.js';
import type { SignInTrace } from './report.js';
import { saveLoginData, type DayUsage } from './store.js';

export interface CheckedAccount {
  label: string;
  latestDay: DayUsage | null;
  forecast: BillForecast | null;
}

const silent: CollectorLog = { info: () => undefined, warn: () => undefined, debug: () => undefined };

/** Sign in and download one week of usage without keeping anything. Throws if the login does not work. */
export async function checkLogin(
  raw: Partial<PlatformConfig>, log = silent, fetchImpl?: FetchLike, loginData?: Record<string, unknown>, trace?: SignInTrace,
): Promise<CheckedAccount[]> {
  const config = parseConfig({ ...raw, platform: 'Opower', historyDays: 7 });
  const directory = await mkdtemp(join(tmpdir(), 'opower-check-'));
  try {
    if (loginData) {
      await saveLoginData(directory, config.utility.id, config.username, loginData);
    }
    const stores = await collect(config, [], directory, log, fetchImpl, undefined, undefined, trace);
    trace?.checkUsage(stores);
    return stores.map((store) => ({
      label: store.account.label,
      latestDay: store.latestCompleteDay() ?? null,
      forecast: store.forecast,
    }));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
