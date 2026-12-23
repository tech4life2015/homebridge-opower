import type { OpowerConfig } from './config.js';
import { OpowerClient } from './opower/client.js';
import { HttpSession, type FetchLike } from './opower/http.js';
import { AccountStore } from './store.js';
import { LocalTime } from './time.js';

export interface CollectorLog {
  info(message: string): void;
  debug(message: string): void;
}

/** Sign in once, fetch what is new for every electric account, and save it. */
export async function collect(
  config: OpowerConfig,
  known: AccountStore[],
  directory: string,
  log: CollectorLog,
  fetchImpl?: FetchLike,
  now = Math.floor(Date.now() / 1000),
): Promise<AccountStore[]> {
  const { utility } = config;
  const time = new LocalTime(utility.timeZone);
  const http = new HttpSession(fetchImpl);
  const client = new OpowerClient(http, await utility.login(http, config.username, config.password), time);
  const accounts = await client.getAccounts();
  log.debug(`Signed in; ${accounts.length} electric account(s)`);

  const today = time.date(now);
  const stores: AccountStore[] = [];
  for (const account of accounts) {
    const store = known.find((item) => item.account.uuid === account.uuid) ?? AccountStore.create(directory, account, utility.timeZone);
    const from = store.nextFetchStart(today, config.historyDays);
    const { reads, complete } = await client.getReads(account, from, today);
    store.update(account, reads, { from, today, historyDays: config.historyDays, complete, now });
    try {
      store.setForecast(await client.getForecast(account));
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
  for (const store of known) {
    if (!stores.includes(store) && store.active) {
      store.deactivate();
      await store.save();
    }
  }
  return stores;
}
