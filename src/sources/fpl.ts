/**
 * Florida Power & Light's own account site. The requests follow the MIT-licensed Home Assistant
 * integration dotKrad/hass-fpl; see NOTICE. Only FPL's main territory is covered: FPL Northwest
 * Florida (formerly Gulf Power) uses a different site.
 */
import type { Account, UsageRead } from '../opower/client.js';
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import { addDays, type LocalTime } from '../time.js';
import type { SourceContext, UsageSource } from '../utilities/types.js';

const SITE = 'https://www.fpl.com';
const MAIN_TERRITORY = 'FL01';
/**
 * FPL hands out hourly usage one day per request, and its bot protection is known to block a client
 * that asks for more than about 15 days at once. So the history starts with the latest 15 days, and
 * each update after that asks only for the days since the last one.
 */
export const FPL_DAYS_PER_UPDATE = 15;

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function fplDate(date: string): string {
  const [year, month, day] = date.split('-');
  return `${month}-${day}-${year}`;
}

/** One day's hourly rows. Each row's readTime is the end of its hour. */
export function parseHourly(reply: Json, time: LocalTime): UsageRead[] {
  const block = asObject(reply.data).HourlyUsage;
  const rows = Array.isArray(block) ? block : asList(asObject(block).data);
  const reads: UsageRead[] = [];
  for (const row of rows.map(asObject)) {
    const kwh = Number(row.kwhActual);
    if (typeof row.readTime !== 'string' || row.kwhActual === null || row.kwhActual === undefined || !Number.isFinite(kwh)) {
      continue;
    }
    const end = time.parse(row.readTime);
    const cost = Number(row.billingCharged);
    reads.push({ start: end - 3600, end, kwh, cost: row.billingCharged === null || row.billingCharged === undefined || !Number.isFinite(cost) ? null : cost });
  }
  return reads;
}

export class FplSource implements UsageSource {
  private readonly premises = new Map<string, { account: string; premise: string }>();

  private constructor(private readonly http: HttpSession, private readonly token: string, private readonly time: LocalTime) {}

  static async signIn({ http, username, password, time }: SourceContext): Promise<FplSource> {
    const user = username.trim().toLowerCase();
    const territory = await http.json(`${SITE}/cs/customer/v1/territoryid/public/territory`, { headers: { userid: user, channel: 'WEB' } })
      .catch(() => ({}));
    const region = asList(asObject(asObject(territory).data).territory)[0];
    if (region !== undefined && region !== MAIN_TERRITORY) {
      throw new AuthError('This FPL account is in FPL Northwest Florida (formerly Gulf Power), which the plugin cannot read yet');
    }
    const response = await http.request(`${SITE}/cs/customer/v1/registration/loginAndUseMigration?migrationToggle=Y&view=LoginMini`, {
      headers: { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` }, allowErrors: true,
    });
    await response.body?.cancel();
    if (response.status === 401) {
      throw new AuthError('FPL rejected this username or password');
    }
    if (!response.ok) {
      throw new ServiceError(`FPL sign-in answered HTTP ${response.status}`, response.status);
    }
    const token = response.headers.get('jwttoken');
    if (!token) {
      throw new ServiceError('FPL signed in but gave no session token');
    }
    return new FplSource(http, token, time);
  }

  private headers(): Record<string, string> {
    return { jwttoken: this.token };
  }

  async getAccounts(): Promise<Account[]> {
    const numbers: string[] = [];
    for (let start = 1, page = 0; page < 20; page++) {
      const query = new URLSearchParams({ sortBy: 'status', count: '10', start: String(start) });
      const reply = await this.http.json(`${SITE}/cs/customer/v1/resources/account?${query}`, { headers: this.headers() });
      const rows = asList(reply.data).map(asObject);
      if (rows.length === 0) {
        break;
      }
      for (const row of rows) {
        if (row.statusCategory === 'OPEN' && row.accountNumber) {
          numbers.push(String(row.accountNumber));
        }
      }
      if (!reply.hasMore) {
        break;
      }
      start += Number(reply.count) || rows.length;
    }
    const accounts: Account[] = [];
    for (const account of numbers) {
      const details = asObject((await this.http.json(
        `${SITE}/cs/customer/v1/accountservices/resources/account/${encodeURIComponent(account)}/select?view=account-lander`, { headers: this.headers() },
      )).data);
      if (!details.premiseNumber) {
        continue;
      }
      const uuid = `fpl:${account}`;
      this.premises.set(uuid, { account, premise: String(details.premiseNumber).padStart(9, '0') });
      accounts.push({ uuid, customerUuid: '', label: account.slice(-4), hourly: true });
    }
    return accounts;
  }

  /** Newest days first, at most FPL_DAYS_PER_UPDATE of them. Older days are left out on purpose, so the range counts as read. */
  async getReads(account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    const premise = this.premises.get(account.uuid);
    if (!premise) {
      throw new ServiceError('FPL account not found');
    }
    const reads: UsageRead[] = [];
    let complete = true;
    let asked = 0;
    for (let day = to; day >= from; day = addDays(day, -1)) {
      if (asked++ >= FPL_DAYS_PER_UPDATE) {
        break;
      }
      try {
        const reply = await this.http.json(
          `${SITE}/cs/customer/v1/energydashboard/resources/energy-usage/account/${encodeURIComponent(premise.account)}/mobile-hourly-usage`,
          { headers: this.headers(), json: { premiseNumber: premise.premise, startDate: fplDate(day) } },
        );
        reads.push(...parseHourly(reply, this.time));
      } catch (error) {
        if (reads.length > 0 && error instanceof ServiceError) {
          complete = false;
          break;
        }
        throw error;
      }
    }
    return { reads: reads.sort((a, b) => a.start - b.start), complete };
  }
}
