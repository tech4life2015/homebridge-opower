import type { API, Logging, MatterAccessory } from 'homebridge';

import type { OpowerConfig } from './config.js';
import type { UsageRead } from './opower/client.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import type { AccountStore } from './store.js';

/** Average power is only shown while the latest read is newer than this. Utilities publish about a day late. */
export const POWER_SHOWN_FOR = 3 * 24 * 3600;

const KINDS = ['ElectricalMeter', 'ElectricalSensor'] as const;
type Kind = typeof KINDS[number];

/** The energy reading Homebridge saved with a cached meter. */
function cachedEnergy(accessory: MatterAccessory): { energy?: unknown; endTimestamp?: unknown } | undefined {
  return (accessory.clusters?.electricalEnergyMeasurement as { cumulativeEnergyImported?: { energy?: unknown; endTimestamp?: unknown } } | undefined)
    ?.cumulativeEnergyImported;
}

/** Average power over a read, never negative. */
function averageWatts(read: UsageRead): number {
  return Math.max(0, (read.kwh * 3_600_000) / (read.end - read.start));
}

export interface SyncOptions {
  /** Epoch seconds. */
  now: number;
  /** False while updates are paused, so the last average is not shown as current. */
  updating: boolean;
}

/**
 * A Matter electricity meter, which Apple Home's Energy view understands from iOS 27.
 *
 * Apple Home drops a meter, with its room and automations, as soon as the bridge stops offering
 * it. So a meter is only removed once its account is retired; until then it stays, with its last
 * reading, even when the utility or the internet is away.
 */
export class MatterMeters {
  private readonly restored = new Map<string, MatterAccessory>();
  /** Registered this session, with the account id each one belongs to. */
  private readonly registered = new Map<string, string>();

  constructor(
    private readonly api: API,
    private readonly log: Logging,
    /** Missing when the settings are incomplete: then the cached meters are only offered again. */
    private readonly config?: OpowerConfig,
  ) {}

  /** The energy each cached meter last showed, in kWh, by account id. */
  private readonly shown = new Map<string, number>();

  restore(accessory: MatterAccessory): void {
    this.restored.set(accessory.UUID, accessory);
    const energy = cachedEnergy(accessory)?.energy;
    const id = accessory.serialNumber;
    if (id && typeof energy === 'number' && Number.isFinite(energy)) {
      this.shown.set(id, Math.max(this.shown.get(id) ?? 0, energy / 1_000_000));
    }
  }

  /** What Apple Home was last shown for an account, so a rebuilt history can carry on from it. */
  shownKwh(id: string): number | undefined {
    return this.shown.get(id);
  }

  private uuid(id: string, kind: Kind): string {
    // The type is part of the identity: Apple Home drops a device that changes type.
    return this.api.hap.uuid.generate(`${PLUGIN_NAME}:${id}:matter:${kind}`);
  }

  /** Publish every active account, and remove only the meters of retired accounts. */
  async sync(stores: AccountStore[], options: SyncOptions): Promise<void> {
    const matter = this.api.matter;
    if (!matter) {
      return;
    }
    // Homebridge before 2.5 has no whole-home meter type, only the generic sensor.
    const kind: Kind = matter.deviceTypes.ElectricalMeter ? 'ElectricalMeter' : 'ElectricalSensor';
    const deviceType = matter.deviceTypes[kind];
    const active = stores.filter((store) => store.active);
    const retired = new Set(stores.filter((store) => !store.active).map((store) => store.id));
    const published = new Set<string>();

    for (const store of deviceType && this.config ? active : []) {
      const last = store.reads.at(-1);
      if (!last) {
        continue;
      }
      const uuid = this.uuid(store.id, kind);
      published.add(uuid);
      try {
        await this.offer(store, uuid, kind, last, active.length > 1, options);
      } catch (error) {
        // One meter that fails must not keep the others from being offered.
        this.log.error(`Could not update the meter for account ending ${store.account.label}:`, (error as Error).message);
      }
    }


    // Cached meters with nothing new to show: keep offering them with their last reading.
    for (const [uuid, accessory] of this.restored) {
      const id = accessory.serialNumber ?? '';
      // The same account now has a meter of the other type, which replaces this one.
      const replaced = published.has(this.uuid(id, kind)) && uuid !== this.uuid(id, kind);
      try {
        if (retired.has(id) || replaced) {
          await matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
          this.restored.delete(uuid);
          if (retired.has(id)) {
            this.log.info(`Removed ${accessory.displayName}: its account is no longer on this login`);
          }
          continue;
        }
        await this.republish(uuid, id, accessory);
      } catch (error) {
        this.log.error(`Could not offer ${accessory.displayName} again:`, (error as Error).message);
      }
    }

    for (const [uuid, id] of this.registered) {
      if (retired.has(id)) {
        try {
          await matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [{ UUID: uuid } as MatterAccessory]);
          this.registered.delete(uuid);
          this.log.info('Removed a meter: its account is no longer on this login');
        } catch (error) {
          this.log.error('Could not remove a retired meter:', (error as Error).message);
        }
      }
    }
  }

  /** Add or update the meter of one account. */
  private async offer(store: AccountStore, uuid: string, kind: Kind, last: UsageRead, several: boolean, options: SyncOptions): Promise<void> {
    const matter = this.api.matter!;
    const config = this.config!;
    const deviceType = matter.deviceTypes[kind]!;
    // Matter counts in milliwatt-hours and milliwatts.
    const energy = {
      cumulativeEnergyImported: { energy: Math.round(store.meterKwh * 1_000_000), endTimestamp: last.end },
    };
    const showPower = config.matterEstimatedPower && options.updating && options.now - last.end < POWER_SHOWN_FOR;
    const power = { activePower: showPower ? Math.round(averageWatts(last) * 1000) : null };
    if (this.registered.has(uuid)) {
      await matter.updateAccessoryState(uuid, 'electricalEnergyMeasurement', energy);
      await matter.updateAccessoryState(uuid, 'electricalPowerMeasurement', power);
      return;
    }
    const { utility } = config;
    const name = several ? `${utility.shortName} Meter ${store.account.label}` : `${utility.shortName} Meter`;
    await matter.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [{
      UUID: uuid,
      displayName: name,
      deviceType,
      manufacturer: utility.name,
      model: 'Electric account',
      serialNumber: store.id,
      context: {},
      clusters: { electricalEnergyMeasurement: energy, electricalPowerMeasurement: power },
    }]);
    this.registered.set(uuid, store.id);
    if (this.restored.delete(uuid)) {
      // Homebridge brings a restored accessory back with its old readings.
      await matter.updateAccessoryState(uuid, 'electricalEnergyMeasurement', energy);
      await matter.updateAccessoryState(uuid, 'electricalPowerMeasurement', power);
    } else {
      this.log.info(`Added ${name} (Matter)`);
    }
  }

  /** Offer a cached meter again as Homebridge saved it, without an average power that may be old. */
  private async republish(uuid: string, id: string, accessory: MatterAccessory): Promise<void> {
    const matter = this.api.matter!;
    const kind = KINDS.find((item) => this.uuid(id, item) === uuid);
    const deviceType = kind && matter.deviceTypes[kind];
    if (!deviceType) {
      // Not one this Homebridge can offer. Leave it in the cache rather than delete it.
      return;
    }
    const cached = cachedEnergy(accessory);
    const energy = {
      cumulativeEnergyImported: typeof cached?.energy === 'number'
        ? { energy: cached.energy, endTimestamp: typeof cached.endTimestamp === 'number' ? cached.endTimestamp : undefined }
        : null,
    };
    await matter.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [{
      UUID: uuid,
      displayName: accessory.displayName,
      deviceType,
      manufacturer: accessory.manufacturer,
      model: accessory.model,
      serialNumber: id,
      context: accessory.context ?? {},
      clusters: { electricalEnergyMeasurement: energy, electricalPowerMeasurement: { activePower: null } },
    }]);
    this.registered.set(uuid, id);
    this.restored.delete(uuid);
  }
}
