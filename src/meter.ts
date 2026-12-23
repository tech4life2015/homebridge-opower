import type { API, Logging, MatterAccessory } from 'homebridge';

import type { OpowerConfig } from './config.js';
import type { UsageRead } from './opower/client.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';
import type { AccountStore } from './store.js';

/** Average power over a read, never negative. */
function averageWatts(read: UsageRead): number {
  return Math.max(0, (read.kwh * 3_600_000) / (read.end - read.start));
}

/** A Matter electricity meter, which Apple Home's Energy view understands from iOS 27. */
export class MatterMeters {
  private readonly restored = new Map<string, MatterAccessory>();
  private readonly registered = new Set<string>();

  constructor(
    private readonly api: API,
    private readonly log: Logging,
    private readonly config: OpowerConfig,
  ) {}

  restore(accessory: MatterAccessory): void {
    this.restored.set(accessory.UUID, accessory);
  }

  async sync(stores: AccountStore[]): Promise<void> {
    const matter = this.api.matter;
    if (!matter) {
      return;
    }
    const wanted = new Set<string>();
    // Homebridge before 2.5 has no whole-home meter type, only the generic sensor.
    const kind = matter.deviceTypes.ElectricalMeter ? 'ElectricalMeter' : 'ElectricalSensor';
    const deviceType = matter.deviceTypes[kind];

    for (const store of deviceType ? stores : []) {
      const last = store.reads.at(-1);
      if (!last) {
        continue;
      }
      // The type is part of the identity: Apple Home drops a device that changes type.
      const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:${store.id}:matter:${kind}`);
      wanted.add(uuid);
      // Matter counts in milliwatt-hours and milliwatts.
      const energy = {
        cumulativeEnergyImported: { energy: Math.round(store.meterKwh * 1_000_000), endTimestamp: last.end },
      };
      const power = {
        activePower: this.config.matterEstimatedPower ? Math.round(averageWatts(last) * 1000) : null,
      };
      if (this.registered.has(uuid)) {
        await matter.updateAccessoryState(uuid, 'electricalEnergyMeasurement', energy);
        await matter.updateAccessoryState(uuid, 'electricalPowerMeasurement', power);
        continue;
      }
      const { utility } = this.config;
      const name = stores.length > 1 ? `${utility.shortName} Meter ${store.account.label}` : `${utility.shortName} Meter`;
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
      this.registered.add(uuid);
      if (this.restored.delete(uuid)) {
        // Homebridge brings a restored accessory back with its old readings.
        await matter.updateAccessoryState(uuid, 'electricalEnergyMeasurement', energy);
        await matter.updateAccessoryState(uuid, 'electricalPowerMeasurement', power);
      } else {
        this.log.info(`Added ${name} (Matter)`);
      }
    }

    for (const [uuid, accessory] of this.restored) {
      if (!wanted.has(uuid)) {
        await matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.restored.delete(uuid);
      }
    }
    for (const uuid of this.registered) {
      if (!wanted.has(uuid)) {
        await matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [{ UUID: uuid } as MatterAccessory]);
        this.registered.delete(uuid);
      }
    }
  }
}
