import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { API, Logging, MatterAccessory } from 'homebridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { parseConfig } from '../src/config.js';
import { MatterMeters, POWER_SHOWN_FOR } from '../src/meter.js';
import { AccountStore, RETIRE_AFTER } from '../src/store.js';

const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;
const HOUR = 3600;
const config = (extra = {}) => parseConfig({ platform: 'Opower', utility: 'evergy', username: 'user', password: 'pass', ...extra });
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logging;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'opower-meter-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

function fakeApi(kinds = ['ElectricalMeter', 'ElectricalSensor']) {
  const matter = {
    deviceTypes: Object.fromEntries(kinds.map((kind) => [kind, { name: kind }])),
    registerPlatformAccessories: vi.fn(async () => undefined),
    unregisterPlatformAccessories: vi.fn(async () => undefined),
    updateAccessoryState: vi.fn(async () => undefined),
  };
  const api = { matter, hap: { uuid: { generate: (value: string) => `uuid:${value}` } } } as unknown as API;
  return { api, matter };
}

function store(uuid: string, lastEnd = NOW - 20 * HOUR): AccountStore {
  const account = { uuid, customerUuid: 'c', label: uuid.slice(-4), hourly: true };
  const created = AccountStore.create(directory, account, 'America/Chicago');
  created.update(account, [{ start: lastEnd - HOUR, end: lastEnd, kwh: 1.5, cost: null }],
    { from: '2026-07-01', today: '2026-07-15', historyDays: 7, complete: true, now: NOW });
  return created;
}

const uuidOf = (item: AccountStore, kind = 'ElectricalMeter') => `uuid:homebridge-opower:${item.id}:matter:${kind}`;

function cached(item: AccountStore, kind = 'ElectricalMeter'): MatterAccessory {
  return {
    UUID: uuidOf(item, kind), displayName: 'Evergy Meter', serialNumber: item.id, manufacturer: 'Evergy', model: 'Electric account',
    context: {}, deviceType: { name: kind },
    clusters: { electricalEnergyMeasurement: { cumulativeEnergyImported: { energy: 42_000_000, endTimestamp: NOW - 2 * 86400 } } },
  } as unknown as MatterAccessory;
}

describe('Matter meter', () => {
  it('offers a cached meter again with its last reading when there is no saved usage', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    const item = store('acct-1111');
    meters.restore(cached(item));

    await meters.sync([], { now: NOW, updating: true });

    expect(matter.unregisterPlatformAccessories).not.toHaveBeenCalled();
    expect(matter.registerPlatformAccessories).toHaveBeenCalledTimes(1);
    const [, , [accessory]] = matter.registerPlatformAccessories.mock.calls[0] as unknown as [string, string, MatterAccessory[]];
    expect(accessory.UUID).toBe(uuidOf(item));
    expect(accessory.clusters).toEqual({
      electricalEnergyMeasurement: { cumulativeEnergyImported: { energy: 42_000_000, endTimestamp: NOW - 2 * 86400 } },
      electricalPowerMeasurement: { activePower: null },
    });

    // Once usage arrives, the same meter is updated, not added again.
    await meters.sync([item], { now: NOW, updating: true });
    expect(matter.registerPlatformAccessories).toHaveBeenCalledTimes(1);
    expect(matter.updateAccessoryState).toHaveBeenCalledWith(uuidOf(item), 'electricalPowerMeasurement', { activePower: 1_500_000 });
  });

  it('keeps a meter whose account is still active but has no reads', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    const account = { uuid: 'acct-2222', customerUuid: 'c', label: '2222', hourly: true };
    const empty = AccountStore.create(directory, account, 'America/Chicago');
    meters.restore(cached(empty));

    await meters.sync([empty], { now: NOW, updating: true });

    expect(matter.unregisterPlatformAccessories).not.toHaveBeenCalled();
    expect(matter.registerPlatformAccessories).toHaveBeenCalledTimes(1);
  });

  it('removes a meter only once its account is retired', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    const kept = store('acct-3333');
    const gone = store('acct-4444');
    meters.restore(cached(gone));

    await meters.sync([kept, gone], { now: NOW, updating: true });
    expect(matter.unregisterPlatformAccessories).not.toHaveBeenCalled();

    expect(gone.markMissing(NOW)).toBe(false);
    await meters.sync([kept, gone], { now: NOW, updating: true });
    expect(matter.unregisterPlatformAccessories).not.toHaveBeenCalled();

    expect(gone.markMissing(NOW + RETIRE_AFTER)).toBe(true);
    await meters.sync([kept, gone], { now: NOW, updating: true });
    expect(matter.unregisterPlatformAccessories).toHaveBeenCalledTimes(1);
    expect(matter.unregisterPlatformAccessories.mock.calls[0]).toEqual(['homebridge-opower', 'Opower', [{ UUID: uuidOf(gone) }]]);
  });

  it('removes a cached meter of a retired account', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    const gone = store('acct-5555');
    gone.markMissing(NOW - RETIRE_AFTER);
    gone.markMissing(NOW);
    meters.restore(cached(gone));

    await meters.sync([gone], { now: NOW, updating: true });

    expect(matter.registerPlatformAccessories).not.toHaveBeenCalled();
    expect(matter.unregisterPlatformAccessories).toHaveBeenCalledTimes(1);
  });

  it('replaces a cached meter of the other type', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    const item = store('acct-6666');
    meters.restore(cached(item, 'ElectricalSensor'));

    await meters.sync([item], { now: NOW, updating: true });

    const [, , [removed]] = matter.unregisterPlatformAccessories.mock.calls[0] as unknown as [string, string, MatterAccessory[]];
    expect(removed.UUID).toBe(uuidOf(item, 'ElectricalSensor'));
    const [, , [added]] = matter.registerPlatformAccessories.mock.calls[0] as unknown as [string, string, MatterAccessory[]];
    expect(added.UUID).toBe(uuidOf(item));
  });

  it.each([
    ['fresh', NOW - 20 * HOUR, true, 1_500_000],
    ['old', NOW - POWER_SHOWN_FOR - HOUR, true, null],
    ['paused', NOW - 20 * HOUR, false, null],
  ])('shows average power only when the reading is %s enough to be current', async (_name, lastEnd, updating, expected) => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    await meters.sync([store('acct-7777', lastEnd)], { now: NOW, updating });
    const [, , [accessory]] = matter.registerPlatformAccessories.mock.calls[0] as unknown as [string, string, MatterAccessory[]];
    expect(accessory.clusters?.electricalPowerMeasurement).toEqual({ activePower: expected });
  });

  it('leaves average power off when the setting is off', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config({ matterEstimatedPower: false }));
    await meters.sync([store('acct-8888')], { now: NOW, updating: true });
    const [, , [accessory]] = matter.registerPlatformAccessories.mock.calls[0] as unknown as [string, string, MatterAccessory[]];
    expect(accessory.clusters?.electricalPowerMeasurement).toEqual({ activePower: null });
  });

  it('keeps offering cached meters while the settings are incomplete', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log);
    const item = store('acct-1111');
    meters.restore(cached(item));

    await meters.sync([item], { now: NOW, updating: false });

    expect(matter.unregisterPlatformAccessories).not.toHaveBeenCalled();
    expect(matter.registerPlatformAccessories).toHaveBeenCalledTimes(1);
    const [, , [accessory]] = matter.registerPlatformAccessories.mock.calls[0] as unknown as [string, string, MatterAccessory[]];
    expect(accessory.UUID).toBe(uuidOf(item));
  });

  it('still offers the other meters when one fails', async () => {
    const { api, matter } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    const first = store('acct-1111');
    const second = store('acct-2222');
    matter.registerPlatformAccessories.mockRejectedValueOnce(new Error('bridge busy'));

    await meters.sync([first, second], { now: NOW, updating: true });

    expect(matter.registerPlatformAccessories).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledWith('Could not update the meter for account ending 1111:', 'bridge busy');
  });

  it('remembers the total each cached meter last showed', () => {
    const { api } = fakeApi();
    const meters = new MatterMeters(api, log, config());
    const item = store('acct-1111');
    meters.restore(cached(item));
    expect(meters.shownKwh(item.id)).toBe(42);
    expect(meters.shownKwh('other')).toBeUndefined();
  });
});
