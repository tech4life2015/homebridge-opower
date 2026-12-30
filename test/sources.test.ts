import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { collect } from '../src/collector.js';
import type { OpowerConfig } from '../src/config.js';
import type { Account, UsageRead } from '../src/opower/client.js';
import { AuthError } from '../src/opower/errors.js';
import { isBetaPlatform, openSource } from '../src/sources/index.js';
import { LocalTime } from '../src/time.js';
import { findUtility } from '../src/utilities/index.js';
import type { SourceContext, SourceUtility } from '../src/utilities/types.js';

const log = { info: () => undefined, warn: () => undefined, debug: () => undefined };
const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;
const zone = new LocalTime('America/Chicago');

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opower-sources-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

/** A made-up platform with one electric account and two kWh every hour until July 14. */
function fakeSource(seen: SourceContext[] = []): SourceUtility {
  const account: Account = { uuid: 'fake:1', customerUuid: '', label: '0001', hourly: true };
  return {
    id: 'fake', name: 'Fake Co-op', shortName: 'Fake', website: 'fake.example', timeZone: 'America/Chicago', tested: false,
    passwordNote: 'Sent nowhere.', platform: 'smarthub',
    extraField: { key: 'host', label: 'Address', help: '', pattern: /^[a-z]+\.example$/, invalid: 'Not an example address' },
    async connect(context) {
      seen.push(context);
      if (context.password !== 'pass') {
        throw new AuthError('Fake Co-op rejected this login');
      }
      return {
        getAccounts: async () => [account],
        async getReads(_account, from, to) {
          const reads: UsageRead[] = [];
          const end = Math.min(zone.parse(to) + 86400, zone.parse('2026-07-14'));
          for (let start = zone.parse(from); start < end; start += 3600) {
            reads.push({ start, end: start + 3600, kwh: 2, cost: null });
          }
          return { reads, complete: true };
        },
      };
    },
  };
}

function config(utility: SourceUtility, extra: Partial<OpowerConfig> = {}): OpowerConfig {
  return {
    utility, username: 'user', password: 'pass', host: 'coop.example', refreshHours: 6, historyDays: 30, matterEstimatedPower: true, ...extra,
  };
}

describe('data sources', () => {
  it('collects from a platform other than Opower the same way', async () => {
    const seen: SourceContext[] = [];
    const [store] = await collect(config(fakeSource(seen)), [], directory, log, undefined, NOW);
    expect(store!.latestCompleteDay()).toEqual({ date: '2026-07-13', kwh: 48, cost: null });
    expect(store!.forecast).toBeNull();
    expect(seen[0]!.host).toBe('coop.example');
    expect(seen[0]!.time.zone).toBe('America/Chicago');
  });

  it('reports a refused login as permanent', async () => {
    await expect(collect(config(fakeSource(), { password: 'wrong' }), [], directory, log, undefined, NOW)).rejects.toThrow(AuthError);
  });

  it('keeps Opower utilities on the Opower client and out of the beta', async () => {
    const evergy = findUtility('evergy')!;
    expect(isBetaPlatform(evergy)).toBe(false);
    expect(isBetaPlatform(fakeSource())).toBe(true);
    const source = await openSource(fakeSource(), {
      http: undefined as never, username: 'user', password: 'pass', loginData: {}, time: zone,
    });
    expect(await source.getAccounts()).toHaveLength(1);
  });
});
