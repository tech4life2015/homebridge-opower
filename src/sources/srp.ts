/**
 * Salt River Project's My Account site. The requests follow the MIT-licensed srpenergy library
 * (lamoreauxlab/srpenergy-api-client-python), which Home Assistant's SRP Energy integration uses;
 * see NOTICE. SRP needs the account number besides the login.
 */
import type { Account, UsageRead } from '../opower/client.js';
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import { addDays, type LocalTime } from '../time.js';
import type { SourceContext, UsageSource } from '../utilities/types.js';

const API = 'https://myaccount.srpnet.com/myaccountapi/api';
const WINDOW_DAYS = 30;

/**
 * SRP's site answers 403 "Access Denied" to requests that don't carry the headers its own web app
 * sends. Node's fetch alone says it accepts any language ("*") and any type, with no referer, which
 * SRP turns away. These match the headers the srpenergy library sends.
 */
const SRP_HEADERS: Record<string, string> = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US,en;q=0.9',
  referer: `${API}/`,
};

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function srpDate(date: string): string {
  const [year, month, day] = date.split('-');
  return `${month}-${day}-${year}`;
}

/** SRP's hourly rows. Time-of-use plans split each hour into peak buckets and leave the total at zero. */
export function parseHourlyDetail(reply: Json, time: LocalTime): UsageRead[] {
  const reads: UsageRead[] = [];
  for (const row of asList(reply.hourlyUsageList).map(asObject)) {
    const sum = (total: string, parts: string[]) => {
      const value = Number(row[total] ?? 0);
      return value !== 0 ? value : parts.reduce((all, part) => all + (Number(row[part]) || 0), 0);
    };
    if (typeof row.date !== 'string') {
      continue;
    }
    // Written like 2026-07-01T13:00:00-7:00. Arizona has no daylight saving, so the wall clock is enough.
    const start = time.parse(row.date.slice(0, 19));
    const kwh = sum('totalKwh', ['onPeakKwh', 'offPeakKwh', 'shoulderKwh', 'superOffPeakKwh']);
    const cost = sum('totalCost', ['onPeakCost', 'offPeakCost', 'shoulderCost', 'superOffPeakCost']);
    if (Number.isFinite(start) && Number.isFinite(kwh)) {
      reads.push({ start, end: start + 3600, kwh, cost: Number.isFinite(cost) ? cost : null });
    }
  }
  return reads.sort((a, b) => a.start - b.start);
}

export class SrpSource implements UsageSource {
  private constructor(
    private readonly http: HttpSession, private readonly account: string, private readonly xsrf: string, private readonly time: LocalTime,
  ) {}

  static async signIn({ http, username, password, accountNumber, time }: SourceContext): Promise<SrpSource> {
    if (!accountNumber || !/^\d{9}$/.test(accountNumber)) {
      throw new AuthError('Set your 9-digit SRP account number in the plugin settings');
    }
    const response = await http.request(`${API}/login/authorize`, { form: { username, password }, headers: SRP_HEADERS, allowErrors: true });
    if (response.status === 403) {
      await response.body?.cancel();
      throw new ServiceError('SRP turned the sign-in away, which it sometimes does to automated requests', 403);
    }
    if ([400, 401].includes(response.status)) {
      await response.body?.cancel();
      throw new AuthError('SRP rejected this username or password');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceError(`SRP sign-in answered HTTP ${response.status}`, response.status);
    }
    const reply = asObject(await response.json().catch(() => undefined));
    if (reply.message !== 'Log in successful.') {
      throw new AuthError('SRP rejected this username or password');
    }
    const tokenResponse = await http.request(`${API}/login/antiforgerytoken`, { headers: SRP_HEADERS });
    await tokenResponse.body?.cancel();
    const xsrf = await http.cookie(`${API}/`, 'xsrf-token');
    if (!xsrf) {
      throw new ServiceError('SRP signed in but gave no request token');
    }
    return new SrpSource(http, accountNumber, decodeURIComponent(xsrf), time);
  }

  async getAccounts(): Promise<Account[]> {
    return [{ uuid: `srp:${this.account}`, customerUuid: '', label: this.account.slice(-4), hourly: true }];
  }

  async getReads(_account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    const byStart = new Map<number, UsageRead>();
    let complete = true;
    let end = to;
    while (end >= from) {
      const windowStart = addDays(end, -(WINDOW_DAYS - 1));
      const start = windowStart > from ? windowStart : from;
      let reply: Json;
      try {
        reply = await this.http.json(`${API}/usage/hourlydetail?${new URLSearchParams({
          billaccount: this.account, beginDate: srpDate(start), endDate: srpDate(end),
        })}`, { headers: { ...SRP_HEADERS, 'x-xsrf-token': this.xsrf } });
      } catch (error) {
        if (byStart.size > 0 && error instanceof ServiceError) {
          complete = false;
          break;
        }
        throw error;
      }
      const batch = parseHourlyDetail(reply, this.time);
      if (batch.length === 0) {
        break; // Nothing older exists.
      }
      for (const read of batch) {
        byStart.set(read.start, read);
      }
      end = addDays(start, -1);
    }
    return { reads: [...byStart.values()].sort((a, b) => a.start - b.start), complete };
  }
}
