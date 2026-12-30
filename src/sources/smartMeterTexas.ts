/**
 * Smart Meter Texas, the state's shared site for the meters of Oncor, CenterPoint, TNMP and AEP
 * Texas. It has its own free account, separate from an electricity retailer's. The requests follow
 * the MIT-licensed smart-meter-texas library by Graham Wetzler, which Home Assistant uses; see NOTICE.
 */
import type { Account, UsageRead } from '../opower/client.js';
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import { addDays, type LocalTime } from '../time.js';
import type { SourceContext, UsageSource } from '../utilities/types.js';

const SITE = 'https://www.smartmetertexas.com';

/** The site turns away requests that do not look like they come from its own pages. */
const PAGE_HEADERS = {
  accept: 'application/json, text/plain, */*',
  'accept-language': 'en-US,en;q=0.9',
  'cache-control': 'no-cache',
  origin: SITE,
  referer: `${SITE}/home`,
};

/** What the site says for a day it has no readings for yet. */
const NO_DATA = 'No Energy Data received';

type Json = Record<string, unknown>;
const asObject = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** MM/DD/YYYY, as the site writes dates. */
function siteDate(date: string): string {
  const [year, month, day] = date.split('-');
  return `${month}/${day}/${year}`;
}

/**
 * One day's 15-minute reads, as comma-separated kWh. On 100-slot days, slots 8 to 11 hold the
 * repeated 1 AM hour when daylight saving ends and are blank on other days, so each slot's time
 * comes from its position.
 */
export function parseIntervals(dayText: string, reads: string, time: LocalTime): { start: number; kwh: number }[] {
  const [month, day, year] = dayText.split('/');
  const date = `${year}-${month}-${day}`;
  const midnight = time.parse(date);
  const fallBack = time.parse(addDays(date, 1)) - midnight === 25 * 3600;
  const slots = reads.split(',');
  const result: { start: number; kwh: number }[] = [];
  slots.forEach((read, slot) => {
    const value = Number(read.split('-')[0]);
    if (!read || !Number.isFinite(value)) {
      return;
    }
    if (slots.length === 100 && fallBack) {
      // The day really has 25 hours, and the slots run in real time.
      result.push({ start: midnight + slot * 900, kwh: value });
      return;
    }
    const minutes = slots.length === 100 && slot >= 8 ? (slot - 4) * 15 : slot * 15;
    const clock = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`;
    result.push({ start: time.parse(`${date}T${clock}`), kwh: value });
  });
  return result;
}

export class SmartMeterTexasSource implements UsageSource {
  private readonly meters = new Map<string, { esiid: string; meter: string }>();

  private constructor(private readonly http: HttpSession, private token: string, private readonly login: SourceContext) {}

  private get time(): LocalTime {
    return this.login.time;
  }

  static async signIn(context: SourceContext): Promise<SmartMeterTexasSource> {
    return new SmartMeterTexasSource(context.http, await SmartMeterTexasSource.token(context), context);
  }

  private static async token({ http, username, password }: SourceContext): Promise<string> {
    const response = await http.request(`${SITE}/commonapi/user/authenticate`, {
      json: { username, password, rememberMe: 'true' }, headers: PAGE_HEADERS, allowErrors: true,
    });
    if (response.status === 400 || response.status === 401) {
      await response.body?.cancel();
      throw new AuthError('Smart Meter Texas rejected this username or password');
    }
    if (response.status === 403) {
      await response.body?.cancel();
      throw new ServiceError('Smart Meter Texas is limiting sign-ins for now', 403);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceError(`Smart Meter Texas sign-in answered HTTP ${response.status}`, response.status);
    }
    const token = asObject(await response.json().catch(() => undefined)).token;
    if (typeof token !== 'string' || !token) {
      throw new ServiceError('Smart Meter Texas signed in but gave no token');
    }
    return token;
  }

  /** Tokens last about 15 minutes, so a long download signs in again once when one runs out. */
  private async api(path: string, body: unknown): Promise<Json> {
    for (let attempt = 0; ; attempt++) {
      const response = await this.http.request(`${SITE}/api${path}`, {
        json: body, headers: { ...PAGE_HEADERS, authorization: `Bearer ${this.token}` }, allowErrors: true,
      });
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel();
        this.token = await SmartMeterTexasSource.token(this.login);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new ServiceError(`Smart Meter Texas answered HTTP ${response.status}`, response.status);
      }
      try {
        return asObject(await response.json());
      } catch {
        throw new ServiceError('Smart Meter Texas did not return valid JSON');
      }
    }
  }

  async getAccounts(): Promise<Account[]> {
    const reply = await this.api('/meter', { esiid: '*' });
    if (!Array.isArray(reply.data)) {
      throw new ServiceError('Smart Meter Texas returned no meter list');
    }
    return reply.data.map(asObject).filter((meter) => meter.esiid).map((meter) => {
      const esiid = String(meter.esiid);
      const uuid = `smt:${esiid}`;
      this.meters.set(uuid, { esiid, meter: String(meter.meterNumber ?? '') });
      return { uuid, customerUuid: '', label: esiid.slice(-4), hourly: true };
    });
  }

  /** One request per day: that is the form the site's own interval report is known to answer. */
  async getReads(account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    const meter = this.meters.get(account.uuid);
    if (!meter) {
      throw new ServiceError('Smart Meter Texas meter not found');
    }
    const hours = new Map<number, number>();
    let complete = true;
    let empty = 0;
    for (let day = to; day >= from; day = addDays(day, -1)) {
      let reply: Json;
      try {
        reply = await this.api('/adhoc/intervalsynch', {
          startDate: siteDate(day), endDate: siteDate(day), reportFormat: 'JSON', ESIID: [meter.esiid],
          versionDate: null, readDate: null, versionNum: null, dataType: null,
        });
      } catch (error) {
        if (hours.size > 0 && error instanceof ServiceError) {
          complete = false;
          break;
        }
        throw error;
      }
      const data = asObject(reply.data);
      const energy = asList(data.energyData).map(asObject);
      if (energy.length === 0) {
        const message = String(data.errorMessage ?? '');
        if (message && !message.includes(NO_DATA)) {
          throw new ServiceError(`Smart Meter Texas could not give the usage: ${message.slice(0, 120)}`);
        }
        // The newest days are often not published yet. A long run of empty days means no older history.
        if (hours.size > 0 && ++empty >= 7) {
          break;
        }
        continue;
      }
      empty = 0;
      for (const entry of energy) {
        // C is what the home took from the grid, G what solar sent back to it.
        const sign = entry.RT === 'C' ? 1 : entry.RT === 'G' ? -1 : 0;
        if (!sign) {
          continue;
        }
        for (const read of parseIntervals(String(entry.DT ?? ''), String(entry.RD ?? ''), this.time)) {
          // US clocks change by whole hours, so an hour starts a whole number of hours after midnight.
          const hour = read.start - ((read.start - this.time.parse(this.time.date(read.start))) % 3600);
          hours.set(hour, (hours.get(hour) ?? 0) + sign * read.kwh);
        }
      }
    }
    const reads = [...hours.entries()].sort(([a], [b]) => a - b).map(([start, kwh]) => ({ start, end: start + 3600, kwh, cost: null }));
    return { reads, complete };
  }
}
