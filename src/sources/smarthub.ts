/**
 * NISC SmartHub, the account site many electric co-ops share. Each co-op has its own address
 * (yourcoop.smarthub.coop) running the same software. The requests follow the MIT-licensed Home
 * Assistant integration gagata/ha-smarthub-energy-sensor; see NOTICE.
 */
import type { Account, UsageRead } from '../opower/client.js';
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import { addDays, type LocalTime } from '../time.js';
import { TOTP_STEP_SECONDS, totp } from '../utilities/totp.js';
import type { SourceContext, UsageSource } from '../utilities/types.js';

/** A co-op's SmartHub address. The password goes nowhere else. */
export const SMARTHUB_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.smarthub\.coop$/;

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** SmartHub names the electric service ELEC, 1ELEC and the like, or says "Electric Service". */
const ELECTRIC_KEYS = ['ELEC', '1ELEC', 'VELEC', 'GELEC'];
const WINDOW_DAYS = 30;
const POLL_TRIES = 6;
/** How long to wait between asks while SmartHub prepares usage. Tests shorten it. */
export const smartHubTiming = { waitMs: 5000 };

interface Location {
  id: string;
  account: string;
}

/** The electric service locations of a SmartHub login. Water, gas and other services are left out. */
export function electricLocations(userData: unknown): Location[] {
  const found = new Map<string, Location>();
  for (const raw of asList(userData)) {
    const entry = asObject(raw);
    if (entry.inactive === true) {
      continue;
    }
    const keys = new Set<string>();
    for (const [key, description] of Object.entries(asObject(entry.serviceToServiceDescription))) {
      if (typeof description === 'string' && /electric/i.test(description)) {
        keys.add(key);
      }
    }
    for (const key of asList(entry.services)) {
      if (typeof key === 'string' && ELECTRIC_KEYS.includes(key)) {
        keys.add(key);
      }
    }
    for (const [id, summaries] of Object.entries(asObject(entry.serviceLocationToUserDataServiceLocationSummaries))) {
      const electric = asList(summaries).some((summary) => asList(asObject(summary).services).some((service) => keys.has(String(service))));
      if (electric && entry.account !== undefined && !found.has(id)) {
        found.set(id, { id, account: String(entry.account) });
      }
    }
  }
  return [...found.values()];
}

/**
 * SmartHub gives each reading's time as the co-op's wall clock written as if it were UTC. Readings
 * finer than an hour are added up into hours, as Apple Home and the history keep hours.
 */
export function parseUsage(reply: unknown, time: LocalTime): UsageRead[] {
  const hours = new Map<number, number>();
  for (const raw of asList(asObject(asObject(reply).data).ELECTRIC)) {
    const entry = asObject(raw);
    if (entry.type !== 'USAGE') {
      continue;
    }
    const names: Record<string, string> = {};
    for (const meter of asList(entry.meters).map(asObject)) {
      const direction = String(meter.flowDirection ?? 'FORWARD');
      const role = direction === 'NET' ? 'net' : ['RETURN', 'REVERSE'].includes(direction) ? 'return' : 'forward';
      names[role] ??= String(meter.seriesId);
    }
    const series = (name: string | undefined) =>
      name === undefined ? [] : asList(asObject(asList(entry.series).find((item) => asObject(item).name === name)).data).map(asObject);
    const add = (points: Json[], value: (y: number) => number) => {
      for (const point of points) {
        const x = Number(point.x);
        const y = Number(point.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          continue;
        }
        const wall = new Date(x).toISOString().slice(0, 13);
        const start = time.parse(`${wall}:00:00`);
        hours.set(start, (hours.get(start) ?? 0) + value(y));
      }
    };
    if (names.net !== undefined) {
      // A net meter already subtracts what solar sent back, so it can go below zero.
      add(series(names.net), (y) => y);
    } else {
      add(series(names.forward), (y) => Math.max(0, y));
      // Some co-ops report what solar sent back as negative numbers, others as positive.
      add(series(names.return), (y) => -Math.abs(y));
    }
  }
  return [...hours.entries()].sort(([a], [b]) => a - b).map(([start, kwh]) => ({ start, end: start + 3600, kwh, cost: null }));
}

export class SmartHubSource implements UsageSource {
  private readonly accounts = new Map<string, Location>();

  private constructor(
    private readonly http: HttpSession,
    private readonly host: string,
    private readonly email: string,
    private readonly token: string,
    private readonly userId: string,
    private readonly time: LocalTime,
    private readonly wait: (ms: number) => Promise<void>,
  ) {}

  static async signIn(
    context: SourceContext, host: string, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ): Promise<SmartHubSource> {
    if (!SMARTHUB_HOST.test(host)) {
      throw new AuthError(`${host} is not a SmartHub address. It should end in .smarthub.coop`);
    }
    const form: Record<string, string> = { userId: context.username, password: context.password };
    if (context.totpSecret) {
      form.twoFactorCode = totp(context.totpSecret, Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS));
    }
    const response = await context.http.request(`https://${host}/services/oauth/auth/v2`, { form, allowErrors: true });
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      throw new AuthError(`${host} rejected this email or password${context.totpSecret ? ' or authenticator key' : ''}`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceError(`${host} sign-in answered HTTP ${response.status}`, response.status);
    }
    const reply = asObject(await response.json().catch(() => undefined));
    const token = typeof reply.authorizationToken === 'string' ? reply.authorizationToken : '';
    if (!token) {
      throw new AuthError(`${host} did not sign in. If your co-op asks for a code, add your authenticator app's secret key in the plugin settings`);
    }
    const userId = typeof reply.primaryUsername === 'string' && reply.primaryUsername ? reply.primaryUsername : context.username;
    return new SmartHubSource(context.http, host, context.username, token, userId, context.time, wait);
  }

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.token}`, 'x-nisc-smarthub-username': this.email };
  }

  async getAccounts(): Promise<Account[]> {
    const data = await this.http.anyJson(`https://${this.host}/services/secured/user-data?${new URLSearchParams({ userId: this.userId })}`, {
      headers: this.headers(),
    });
    if (!Array.isArray(data)) {
      throw new ServiceError(`${this.host} returned no account list`);
    }
    return electricLocations(data).map((location) => {
      const uuid = `smarthub:${this.host}:${location.account}:${location.id}`;
      this.accounts.set(uuid, location);
      return { uuid, customerUuid: '', label: location.id.slice(-4), hourly: true };
    });
  }

  async getReads(account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    const location = this.accounts.get(account.uuid);
    if (!location) {
      throw new ServiceError('SmartHub account not found');
    }
    const byStart = new Map<number, UsageRead>();
    let complete = true;
    let end = addDays(to, 1);
    while (end > from) {
      const windowStart = addDays(end, -WINDOW_DAYS);
      const start = windowStart > from ? windowStart : from;
      let batch: UsageRead[];
      try {
        batch = await this.poll(location, start, end);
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
        byStart.set(read.start, read);
      }
      end = start;
    }
    return { reads: [...byStart.values()].sort((a, b) => a.start - b.start), complete };
  }

  /** SmartHub prepares usage in the background: the first answers often say PENDING. */
  private async poll(location: Location, start: string, end: string): Promise<UsageRead[]> {
    const body = {
      timeFrame: 'HOURLY',
      userId: this.email,
      screen: 'USAGE_EXPLORER',
      includeDemand: false,
      serviceLocationNumber: location.id,
      accountNumber: location.account,
      industries: ['ELECTRIC'],
      startDateTime: String(this.time.parse(start) * 1000),
      endDateTime: String(this.time.parse(end) * 1000),
    };
    for (let attempt = 1; attempt <= POLL_TRIES; attempt++) {
      const reply = await this.http.json(`https://${this.host}/services/secured/utility-usage/poll`, { headers: this.headers(), json: body });
      if (reply.status === 'COMPLETE') {
        return parseUsage(reply, this.time).filter((read) => read.end <= this.time.parse(end));
      }
      if (reply.status !== 'PENDING') {
        throw new ServiceError(`${this.host} answered the usage request with ${String(reply.status ?? 'no status')}`);
      }
      if (attempt < POLL_TRIES) {
        await this.wait(smartHubTiming.waitMs);
      }
    }
    throw new ServiceError(`${this.host} was still preparing the usage after ${(POLL_TRIES - 1) * smartHubTiming.waitMs / 1000} seconds`);
  }
}
