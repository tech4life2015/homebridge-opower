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

const NET_USAGE_QUERY = `query OpowerNetUsageReads($customerUrn: ID, $timeInterval: TimeInterval, $resolution: ReadResolution) {
  billingAccountByAuthContext(singlePremise: $customerUrn) {
    serviceAgreementsConnection(first: 25, onlyActive: true) {
      edges { node { utilityId mappedUtilityAccounts { uuid }
        servicePointsConnection(first: 25) { edges { node {
          readStreams(timeInterval: $timeInterval, readResolution: $resolution) {
            netUsage { reads { timeInterval measuredAmount { value } monetaryAmount { value } } }
          }
        } } }
      } }
    }
  }
}`;

/** The GraphQL API refuses sub-day ranges over 720 hours and stops pricing day ranges from 364 days. */
const GRAPHQL_HOUR_WINDOW_DAYS = 30;
const GRAPHQL_DAY_WINDOW_DAYS = 363;

/** DSS portals list services, not accounts. */
const DSS_ELECTRIC = new Set(['ELECTRIC', 'ELEC', 'ELECTRICITY']);

export class OpowerClient {
  private readonly root: string;
  /** For utilities with a token per account, keyed by customer UUID. */
  private readonly customerTokens = new Map<string, string>();
  /** The full account number, only for matching GraphQL service agreements. Never saved. */
  private readonly accountNumbers = new Map<string, string>();
  private dssAccountId?: string;
  /** True when some of the login's accounts could not be opened this time, so the list may be short. */
  partial = false;

  constructor(
    private readonly http: HttpSession,
    private readonly session: OpowerSession,
    private readonly time: LocalTime,
  ) {
    this.root = session.dss
      ? `https://dss-${session.subdomain}.opower.com/webcenter/edge/apis`
      : `https://${session.subdomain}.opower.com/ei/edge/apis`;
  }

  /** Electric accounts only. */
  async getAccounts(): Promise<Account[]> {
    const accounts: Account[] = [];
    for (const customer of await this.getCustomers()) {
      for (const account of asList(customer.utilityAccounts)) {
        if (account.meterType === 'ELEC') {
          const number = String(account.preferredUtilityAccountId ?? '');
          this.accountNumbers.set(String(account.uuid), number);
          accounts.push({
            uuid: String(account.uuid),
            customerUuid: String(customer.uuid),
            label: number.slice(-4),
            hourly: !['BILLING', 'DAY'].includes(String(account.readResolution ?? 'HOUR')),
          });
        }
      }
    }
    return accounts;
  }

  private customersUrl(): string {
    return `${this.root}/multi-account-v1/cws/${this.session.utilityCode}/customers?offset=0&batchSize=100&addressFilter=`;
  }

  private async getCustomers(): Promise<Json[]> {
    if (this.session.accountTokens) {
      const customers: Json[] = [];
      let failed = 0;
      for await (const token of this.session.accountTokens()) {
        if (!token) {
          failed++;
          continue;
        }
        try {
          // Opower ties a token to an account on first use, before the next token is issued.
          const data = await this.http.json(this.customersUrl(), { headers: { authorization: `Bearer ${token}` } });
          for (const customer of asList(data.customers)) {
            const uuid = String(customer.uuid);
            if (!this.customerTokens.has(uuid)) {
              this.customerTokens.set(uuid, token);
              customers.push(customer);
            }
          }
        } catch (error) {
          if (!(error instanceof ServiceError)) {
            throw error;
          }
          failed++;
        }
      }
      if (customers.length === 0 && failed > 0) {
        throw new ServiceError('Could not open any of this login\'s accounts at Opower');
      }
      this.partial = failed > 0;
      if (this.customerTokens.size > 0) {
        return customers;
      }
    }
    if (this.session.dss) {
      const connected = await this.http.json(
        `${this.root}/dss-invite-v1/cws/v1/utilities/connectedaccounts?pageOffset=0&pageLimit=100`,
        { headers: this.headers() },
      );
      const list = asList(connected.accounts);
      const chosen = list.find((item) => Array.isArray(item.premises) && item.premises.length > 0) ?? list[0];
      if (!chosen?.accountId) {
        throw new ServiceError('Opower lists no account for this login');
      }
      this.dssAccountId = String(chosen.accountId);
      try {
        const data = await this.http.json(this.customersUrl(), { headers: this.headers() });
        if (Array.isArray(data.customers)) {
          return asList(data.customers);
        }
      } catch (error) {
        if (!(error instanceof ServiceError) || error.status === 401) {
          throw error;
        }
      }
      return this.getDssServices();
    }
    const data = await this.http.json(this.customersUrl(), { headers: this.headers() });
    if (!Array.isArray(data.customers)) {
      // An empty list would read as every account having left the login.
      throw new ServiceError('Opower returned no account list');
    }
    return asList(data.customers);
  }

  /** Older portals: one customer whose accounts are the account's services. */
  private async getDssServices(): Promise<Json[]> {
    const data = await this.http.json(`${this.root}/bill-trends-v1/cws/serviceAgreements`, { headers: this.headers() });
    const accounts = asList(data.serviceAgreements)
      .filter((agreement) => DSS_ELECTRIC.has(String(agreement.serviceType ?? '').toUpperCase()))
      .map((agreement) => ({
        uuid: agreement.saId, preferredUtilityAccountId: this.dssAccountId, meterType: 'ELEC', readResolution: 'DAY',
      }));
    return [{ uuid: this.session.dss?.customerUuid ?? this.dssAccountId, utilityAccounts: accounts }];
  }

  /**
   * Reads between two local calendar days, both inclusive. `complete` is false when an older
   * window failed after newer ones succeeded: the newer reads are still returned.
   */
  async getReads(account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    if (this.session.reads === 'graphql') {
      // The read streams carry each read's cost, so there is no separate usage endpoint to fill in from.
      const result = await this.walkWindows(account, from, to, true, (start, end) => this.fetchGraphqlWindow(account, start, end));
      return { reads: trimUnpublished(result.reads), complete: result.complete };
    }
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

  private getWindowedReads(account: Account, from: string, to: string, withCost: boolean) {
    return this.walkWindows(account, from, to, false, (start, end) => this.fetchWindow(account, start, end, withCost));
  }

  /** Opower caps the range of one request, so walk backwards from the newest day. */
  private async walkWindows(
    account: Account, from: string, to: string, graphql: boolean,
    fetchWindow: (start: string, end: string) => Promise<UsageRead[]>,
  ) {
    const span = graphql
      ? (account.hourly ? GRAPHQL_HOUR_WINDOW_DAYS : GRAPHQL_DAY_WINDOW_DAYS)
      : (account.hourly ? HOUR_WINDOW_DAYS : DAY_WINDOW_DAYS);
    const byStart = new Map<number, UsageRead>();
    let end = addDays(to, 1);
    let complete = true;
    while (end > from) {
      const windowStart = addDays(end, -span);
      const start = windowStart > from ? windowStart : from;
      let batch: UsageRead[];
      try {
        batch = await fetchWindow(start, end);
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

  /** One window of reads from Opower's GraphQL API, from local midnight on start to local midnight on end. */
  private async fetchGraphqlWindow(account: Account, start: string, end: string): Promise<UsageRead[]> {
    const result = await this.http.json(`${this.root}/dsm-graphql-v1/cws/graphql`, {
      headers: this.headers(account.customerUuid),
      json: {
        query: NET_USAGE_QUERY,
        variables: {
          customerUrn: `urn:opower:customer:uuid:${account.customerUuid}`,
          timeInterval: `${this.time.midnight(start)}/${this.time.midnight(end)}`,
          resolution: account.hourly ? 'HOUR' : 'DAY',
        },
      },
    });
    if (result.errors) {
      throw new ServiceError('Opower rejected the usage request');
    }
    const byInterval = new Map<string, UsageRead>();
    const billing = asObject(asObject(result.data).billingAccountByAuthContext);
    for (const edge of asList(asObject(billing.serviceAgreementsConnection).edges)) {
      const agreement = asObject(edge.node);
      const mapped = asList(agreement.mappedUtilityAccounts).map((item) => String(item.uuid));
      const matches = mapped.length > 0
        ? mapped.includes(account.uuid)
        : String(agreement.utilityId ?? '') === this.accountNumbers.get(account.uuid);
      if (!matches) {
        continue;
      }
      for (const point of asList(asObject(agreement.servicePointsConnection).edges)) {
        const streams = asObject(asObject(asObject(point.node).readStreams));
        const entries = Array.isArray(streams.netUsage) ? streams.netUsage : [streams.netUsage];
        for (const entry of entries.map(asObject)) {
          for (const read of asList(entry.reads)) {
            const [startTime, endTime] = String(read.timeInterval ?? '').split('/');
            const kwh = asNumber(asObject(read.measuredAmount).value);
            if (!startTime || !endTime || kwh === null) {
              continue;
            }
            const interval = { start: this.time.parse(startTime), end: this.time.parse(endTime) };
            const cost = asNumber(asObject(read.monetaryAmount).value);
            const key = `${interval.start}/${interval.end}`;
            const known = byInterval.get(key);
            // Several meters behind one account add up. One unpriced part leaves the total unpriced.
            byInterval.set(key, known
              ? { ...interval, kwh: known.kwh + kwh, cost: known.cost === null || cost === null ? null : known.cost + cost }
              : { ...interval, kwh, cost });
          }
        }
      }
    }
    return [...byInterval.values()].filter((read) => read.end > read.start).sort((a, b) => a.start - b.start);
  }

  private headers(customerUuid?: string): Record<string, string> {
    const headers: Record<string, string> = {};
    // Utilities that sign in on Opower itself have a session cookie and no token.
    const token = (customerUuid && this.customerTokens.get(customerUuid)) || this.session.token;
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }
    const entities: string[] = [];
    if (this.session.dss) {
      if (this.dssAccountId) {
        entities.push(`urn:session:account:${this.dssAccountId}`);
      }
      entities.push('urn:session:account:provider:dsst');
    }
    // A DSS portal takes only a real UUID here, not a numeric account id.
    if (customerUuid && (!this.session.dss || customerUuid.includes('-'))) {
      entities.push(`urn:opower:customer:uuid:${customerUuid}`);
    }
    if (entities.length > 0) {
      headers['Opower-Selected-Entities'] = JSON.stringify(entities);
    }
    return headers;
  }
}
