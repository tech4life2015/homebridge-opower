import type { OpowerConfig } from './config.js';
import { CodeNeededError, MfaRequired } from './opower/errors.js';
import { HttpSession, type FetchLike } from './opower/http.js';
import type { SignInTrace } from './report.js';
import { openSource, sourceContext } from './sources/index.js';
import { AccountStore, loadLoginData, saveLoginData } from './store.js';
import { LocalTime } from './time.js';

export interface CollectorLog {
  info(message: string): void;
  warn(message: string): void;
  debug(message: string): void;
}

/** Sign in once, fetch what is new for every electric account, and save it. Works the same for every platform. */
export async function collect(
  config: OpowerConfig,
  known: AccountStore[],
  directory: string,
  log: CollectorLog,
  fetchImpl?: FetchLike,
  now = Math.floor(Date.now() / 1000),
  /** What Apple Home was last shown for an account, in kWh, so the meter never runs backwards. */
  shownKwh: (id: string) => number | undefined = () => undefined,
  /** Follows the steps for a sign-in report. */
  trace?: SignInTrace,
): Promise<AccountStore[]> {
  const { utility } = config;
  const time = new LocalTime(utility.timeZone);
  const http = new HttpSession(fetchImpl);
  http.onExchange = trace?.request;
  trace?.stage('signin');
  const loginData = await loadLoginData(directory, utility.id, config.username);
  const before = JSON.stringify(loginData);
  let client;
  try {
    client = await openSource(utility, { ...sourceContext(config, http, loginData), time });
  } catch (error) {
    if (error instanceof MfaRequired) {
      throw new CodeNeededError(`${utility.shortName} wants a sign-in code. Open the plugin settings and select Send code`, error.handler);
    }
    throw error;
  }
  // A utility can refresh what it saved, such as a trusted-device cookie.
  if (JSON.stringify(loginData) !== before) {
    await saveLoginData(directory, utility.id, config.username, loginData)
      .catch((error) => log.warn(`Could not save the sign-in data, so the next sign-in may ask for a code again: ${(error as Error).message}`));
  }
  trace?.pass();
  trace?.stage('meters');
  const accounts = await client.getAccounts();
  log.debug(`Signed in; ${accounts.length} electric account(s)`);
  if (accounts.length > 0) {
    trace?.pass(`${accounts.length} electric`);
  } else {
    trace?.fail('no electric account on this login');
  }
  if (accounts.length > 0) {
    trace?.stage('usage');
  }

  const today = time.date(now);
  const stores: AccountStore[] = [];
  for (const account of accounts) {
    const store = known.find((item) => item.account.uuid === account.uuid) ?? AccountStore.create(directory, account, utility.timeZone);
    const from = store.nextFetchStart(today, config.historyDays);
    const { reads, complete } = await client.getReads(account, from, today);
    if (trace) {
      trace.readings += reads.length;
    }
    store.update(account, reads, { from, today, historyDays: config.historyDays, complete, now });
    const shown = shownKwh(store.id);
    if (shown !== undefined && store.carryOver(shown)) {
      log.info(`Account ending ${account.label}: the saved history was shorter than the meter's total, so the meter carries on from ${shown.toFixed(1)} kWh`);
    }
    try {
      if (client.getForecast) {
        store.setForecast(await client.getForecast(account));
      }
    } catch (error) {
      // Optional: keep the previous forecast rather than losing the usage just fetched.
      log.debug(`Bill forecast unavailable: ${(error as Error).message}`);
    }
    await store.save();
    stores.push(store);

    const day = store.latestCompleteDay();
    log.info(day
      ? `Account ending ${account.label}: ${day.kwh.toFixed(1)} kWh on ${day.date}, the latest complete day`
      : `Account ending ${account.label}: no complete day of usage published yet`);
  }
  if (accounts.length > 0) {
    trace?.pass(`${trace.readings} readings`);
  }
  for (const store of known) {
    if (!stores.includes(store) && store.active) {
      if (client.partial) {
        // Some accounts could not be opened, so a missing one may just have failed this time.
        log.info(`Account ending ${store.account.label} could not be read this time; keeping its meter`);
        continue;
      }
      // Keep the meter, with its rooms and automations, unless the account stays gone.
      log.info(store.markMissing(now)
        ? `Account ending ${store.account.label} has not been listed for a week, so its meter is being removed`
        : `Account ending ${store.account.label} was not listed this time; keeping its meter`);
      await store.save();
    }
  }
  return stores;
}
