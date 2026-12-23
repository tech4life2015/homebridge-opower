/** Client for the parts of Opower's API that hold electric usage. Response shapes follow tronikos/opower. */
import { addDays, type LocalTime } from '../time.js';
import type { OpowerSession } from '../utilities/types.js';
import { ServiceError } from './errors.js';
import type { HttpSession } from './http.js';

export interface Account {
  uuid: string;
  customerUuid: string;
  /** Last digits of the account number, to tell accounts apart without revealing them. */
  label: string;
  hourly: boolean;
}

export interface UsageRead {
  /** Epoch seconds. */
  start: number;
  end: number;
  /** Net kWh; negative when a solar home sent more to the grid than it used. */
  kwh: number;
  cost: number | null;
}

export interface BillForecast {
  periodStart: string;
  periodEnd: string;
  usageToDate: number | null;
  costToDate: number | null;
  projectedUsage: number | null;
  projectedCost: number | null;
}

type Json = Record<string, unknown>;

const HOUR_WINDOW_DAYS = 26;
const DAY_WINDOW_DAYS = 362;

const FORECAST_QUERY = `query GetBillForecast {
  billingAccountsConnection(first: 100) {
    edges { node { billForecast {
      timeInterval
      segments {
        serviceAgreement { uuid }
        estimatedUsage { value, unit }
        estimatedUsageCharges { value }
        soFarUsage { value }
        soFarUsageCharges { value }
      }
    } } }
  }
}`;

function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
}

function asList(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(asObject) : [];
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseReads(raw: unknown, time: LocalTime): UsageRead[] {
  const reads: UsageRead[] = [];
  for (const read of asList(raw)) {
    const kwh = asNumber('value' in read ? read.value : asObject(read.consumption).value);
    const start = time.parse(String(read.startTime));
    const end = time.parse(String(read.endTime));
    if (kwh !== null && end > start) {
      reads.push({ start, end, kwh, cost: asNumber(read.providedCost) });
    }
  }
  return reads.sort((a, b) => a.start - b.start);
}

/** Opower pads the unpublished end of a window with zeros; those are not real usage. */
export function trimUnpublished(reads: UsageRead[]): UsageRead[] {
  let length = reads.length;
  while (length > 0 && !reads[length - 1]!.kwh && !reads[length - 1]!.cost) {
    length--;
  }
  return reads.slice(0, length);
}

export class OpowerClient {
  private readonly root: string;

  constructor(
    private readonly http: HttpSession,
    private readonly session: OpowerSession,
    private readonly time: LocalTime,
  ) {
    this.root = `https://${session.subdomain}.opower.com/ei/edge/apis`;
  }

  /** Electric accounts only. */
  async getAccounts(): Promise<Account[]> {
    const data = await this.http.json(
      `${this.root}/multi-account-v1/cws/${this.session.utilityCode}/customers?offset=0&batchSize=100&addressFilter=`,
      { headers: this.headers() },
    );
    const accounts: Account[] = [];
    for (const customer of asList(data.customers)) {
      for (const account of asList(customer.utilityAccounts)) {
        if (account.meterType === 'ELEC') {
          accounts.push({
            uuid: String(account.uuid),
            customerUuid: String(customer.uuid),
            label: String(account.preferredUtilityAccountId ?? '').slice(-4),
            hourly: !['BILLING', 'DAY'].includes(String(account.readResolution ?? 'HOUR')),
          });
        }
      }
    }
    return accounts;
  }

  /**
   * Reads between two local calendar days, both inclusive. `complete` is false when an older
   * window failed after newer ones succeeded: the newer reads are still returned.
   */
  async getReads(account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    let priced: { reads: UsageRead[]; complete: boolean } = { reads: [], complete: true };
    try {
      priced = await this.getWindowedReads(account, from, to, true);
    } catch (error) {
      // Some accounts have no hourly cost. The usage endpoint below still works for them.
      if (!(error instanceof ServiceError) || error.status === undefined || error.status === 401) {
        throw error;
      }
    }
    const reads = trimUnpublished(priced.reads);
    const last = reads.at(-1);
    if (last && this.time.date(last.end) >= addDays(to, 1)) {
      return { reads, complete: priced.complete };
    }
    // Usage is often published before its cost, so fill the newest part from the usage endpoint.
    try {
      const usage = await this.getWindowedReads(account, last ? this.time.date(last.end) : from, to, false);
      const newer = trimUnpublished(usage.reads).filter((read) => !last || read.start >= last.end);
      return { reads: [...reads, ...newer], complete: priced.complete && usage.complete };
    } catch (error) {
      if (last && error instanceof ServiceError) {
        return { reads, complete: priced.complete };
      }
      throw error;
    }
  }

  /** The current bill, or undefined when Opower has no forecast (common early in a cycle). */
  async getForecast(account: Account): Promise<BillForecast | undefined> {
    const result = await this.http.json(`${this.root}/dsm-graphql-v1/cws/graphql`, {
      headers: this.headers(account.customerUuid),
      json: { query: FORECAST_QUERY },
    });
    if (result.errors) {
      throw new ServiceError('Opower rejected the bill forecast request');
    }
    const connection = asObject(asObject(result.data).billingAccountsConnection);
    for (const edge of asList(connection.edges)) {
      const forecast = asObject(asObject(edge.node).billForecast);
      const [start, end] = String(forecast.timeInterval ?? '').split('/');
      if (!start || !end) {
        continue;
      }
      const segments = Array.isArray(forecast.segments) ? forecast.segments : [forecast.segments];
      const segment = segments.map(asObject).find((item) => asObject(item.serviceAgreement).uuid === account.uuid);
      if (segment) {
        return {
          periodStart: start.slice(0, 10),
          periodEnd: end.slice(0, 10),
          usageToDate: asNumber(asObject(segment.soFarUsage).value),
          costToDate: asNumber(asObject(segment.soFarUsageCharges).value),
          projectedUsage: asNumber(asObject(segment.estimatedUsage).value),
          projectedCost: asNumber(asObject(segment.estimatedUsageCharges).value),
        };
      }
    }
    return undefined;
  }

  /** Opower caps the range of one request, so walk backwards from the newest day. */
  private async getWindowedReads(account: Account, from: string, to: string, withCost: boolean) {
    const span = account.hourly ? HOUR_WINDOW_DAYS : DAY_WINDOW_DAYS;
    const byStart = new Map<number, UsageRead>();
    let end = addDays(to, 1);
    let complete = true;
    while (end > from) {
      const windowStart = addDays(end, -span);
      const start = windowStart > from ? windowStart : from;
      let batch: UsageRead[];
      try {
        batch = await this.fetchWindow(account, start, end, withCost);
      } catch (error) {
        if (byStart.size > 0 && error instanceof ServiceError && error.status !== 401) {
          complete = false;
          break;
        }
        throw error;
      }
      if (batch.length === 0) {
        break; // Nothing older exists.
      }
      for (const read of batch) {
        // Windows share a boundary day, because Opower's end date is inclusive for some requests.
        if (!byStart.has(read.start)) {
          byStart.set(read.start, read);
        }
      }
      end = start;
    }
    return { reads: [...byStart.values()].sort((a, b) => a.start - b.start), complete };
  }

  private async fetchWindow(account: Account, start: string, end: string, withCost: boolean): Promise<UsageRead[]> {
    const path = withCost
      ? `cost/utilityAccount/${account.uuid}`
      : `utilities/${this.session.utilityCode}/utilityAccounts/${account.uuid}/reads`;
    const params = new URLSearchParams({
      aggregateType: account.hourly ? 'hour' : 'day',
      startDate: withCost ? this.time.midnight(start) : start,
      endDate: withCost ? this.time.midnight(end) : end,
    });
    const data = await this.http.json(`${this.root}/DataBrowser-v1/cws/${path}?${params}`, {
      headers: this.headers(account.customerUuid),
    });
    return parseReads(data.reads, this.time);
  }

  private headers(customerUuid?: string): Record<string, string> {
    const headers: Record<string, string> = {};
    // Utilities that sign in on Opower itself have a session cookie and no token.
    if (this.session.token) {
      headers.authorization = `Bearer ${this.session.token}`;
    }
    if (customerUuid) {
      headers['Opower-Selected-Entities'] = JSON.stringify([`urn:opower:customer:uuid:${customerUuid}`]);
    }
    return headers;
  }
}
