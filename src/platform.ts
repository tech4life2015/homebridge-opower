import { join } from 'node:path';

import type { API, DynamicPlatformPlugin, Logging, MatterAccessory, PlatformAccessory, PlatformConfig } from 'homebridge';

import { collect } from './collector.js';
import { importEvergyHistory } from './evergyImport.js';
import { parseConfig, type OpowerConfig } from './config.js';
import { MatterMeters } from './meter.js';
import { buildReport, loginSecrets, SignInTrace } from './report.js';
import { AuthError } from './opower/errors.js';
import { DATA_DIRECTORY, PLATFORM_NAME, PLUGIN_NAME, UNTESTED_REPORTS } from './settings.js';
import { AccountStore, loadLoginData, loadSignIn, sameRefusedLogin, saveSignIn, type LoginParts } from './store.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FIRST_RETRY = 15 * MINUTE;
/** A restart does not need a new sign-in when the data is this fresh. */
const FRESH = HOUR;
/** A login that was refused is tried again by a restart only once it has changed, or after this long. */
const REFUSED_RETRY = 24 * HOUR;

export class OpowerPlatform implements DynamicPlatformPlugin {
  private readonly config?: OpowerConfig;
  private readonly matter?: MatterMeters;
  private readonly directory: string;
  private readonly oldTiles: PlatformAccessory[] = [];
  private known: AccountStore[] = [];
  private failures = 0;
  private timer?: NodeJS.Timeout;
  private stopped = false;
  /** Updates wait for a restart after a refused sign-in. */
  private paused = false;

  constructor(private readonly log: Logging, rawConfig: PlatformConfig, private readonly api: API) {
    this.directory = join(api.user.storagePath(), DATA_DIRECTORY);
    try {
      this.config = parseConfig(rawConfig);
    } catch (error) {
      log.error((error as Error).message);
      // Keep offering the meters Apple Home already has, so a typo in the settings does not cost
      // their rooms and automations. Nothing updates until the settings are fixed.
      this.matter = new MatterMeters(api, log);
      api.on('didFinishLaunching', () => {
        void this.publish();
      });
      return;
    }
    this.matter = new MatterMeters(api, log, this.config);
    const { utility } = this.config;
    if (utility.tested) {
      log.info(`Using ${utility.name}`);
    } else {
      log.warn(`Using ${utility.name}, which nobody has reported working yet. ` +
        `Once it signs in, the plugin's settings page lets you tell others whether it works: ${UNTESTED_REPORTS}`);
    }
    api.on('didFinishLaunching', () => {
      this.start().catch((error) => log.error('Could not start:', (error as Error).message));
    });
    api.on('shutdown', () => {
      this.stopped = true;
      clearTimeout(this.timer);
    });
  }

  /** This plugin makes only Matter accessories, so any HomeKit accessory cached under its name is removed at startup. */
  configureAccessory(accessory: PlatformAccessory): void {
    this.oldTiles.push(accessory);
  }

  configureMatterAccessory(accessory: MatterAccessory): void {
    this.matter?.restore(accessory);
  }

  private async start(): Promise<void> {
    if (this.oldTiles.length > 0) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, this.oldTiles.splice(0));
    }
    if (!this.api.matter) {
      this.log.warn('Matter is off for this bridge, so usage will not reach Apple Home\'s Energy view. ' +
        'Turn on Matter in the bridge settings to add it.');
    }
    if (this.config!.utility.id === 'evergy') {
      // People switching from homebridge-evergy keep their saved usage. Runs once.
      await importEvergyHistory(this.api.user.storagePath(), this.directory, this.log)
        .catch((error) => this.log.warn('Could not copy the homebridge-evergy history:', (error as Error).message));
    }
    try {
      this.known = await AccountStore.loadAll(this.directory, (message) => this.log.warn(message));
    } catch (error) {
      this.log.warn('Could not read the saved usage, so it will be downloaded again:', (error as Error).message);
    }
    const active = this.known.filter((store) => store.active);
    // Offer the meters at once, before any network: Apple Home drops one the bridge leaves out.
    await this.publish();
    const age = active.length > 0 ? Date.now() - Math.min(...active.map((store) => store.lastSuccess)) * 1000 : Infinity;
    const last = await loadSignIn(this.directory).catch(() => undefined);
    if (last?.refused) {
      // After a refused login, a restart usually means the login was just corrected. If nothing
      // changed, trying the same login on every restart could lock the utility account.
      const since = Date.now() - last.time * 1000;
      if (since >= 0 && since < REFUSED_RETRY && sameRefusedLogin(last, await this.loginParts())) {
        this.paused = true;
        await this.publish();
        this.log.error(`${last.error ?? 'The last sign-in was refused'}. The login has not changed since, so updates stay paused. ` +
          'Correct the login in the plugin settings, or enter a sign-in code there, and restart Homebridge. ' +
          `With the same login, a restart tries again ${Math.ceil((REFUSED_RETRY - since) / HOUR)} hours from now.`);
        return;
      }
      this.schedule(0);
      return;
    }
    this.schedule(age >= 0 && age < FRESH ? FRESH - age : 0);
  }

  /** What the next sign-in will use, to tell whether a refused login has changed. */
  private async loginParts(): Promise<LoginParts> {
    const { utility, username, password, totpSecret, host, link, accountNumber } = this.config!;
    return {
      utility: utility.id, username, password, totpSecret, extra: host ?? link ?? accountNumber,
      loginData: await loadLoginData(this.directory, utility.id, username),
    };
  }

  private schedule(delay: number): void {
    if (!this.stopped) {
      this.timer = setTimeout(() => void this.poll(), delay);
    }
  }

  private async poll(): Promise<void> {
    const interval = this.config!.refreshHours * HOUR;
    const login = await this.loginParts();
    const trace = new SignInTrace();
    const lastGood = this.lastGood();
    try {
      const stores = await collect(this.config!, this.known, this.directory, this.log, undefined, undefined, (id) => this.matter!.shownKwh(id), trace);
      this.known = [...stores, ...this.known.filter((store) => !stores.includes(store))];
      this.failures = 0;
      if (stores.length === 0) {
        this.log.warn(`Signed in, but this ${this.config!.utility.shortName} login has no electric accounts`);
      }
      trace.checkUsage(stores);
      this.schedule(interval);
      await this.recordSignIn(undefined, undefined, trace, lastGood);
    } catch (error) {
      await this.recordSignIn(error as Error, login, trace, lastGood);
      this.log.info('A problem report with personal details removed is ready on the plugin\'s settings page, if you\'d like to send one.');
      if (error instanceof AuthError) {
        // Repeating a bad sign-in could lock the account, so wait for a restart.
        this.paused = true;
        this.log.error(`${error.message}. Updates are paused until Homebridge restarts.`);
      } else {
        const delay = Math.min(interval, FIRST_RETRY * 2 ** this.failures++);
        this.log.warn(`Update failed: ${(error as Error).message}. Trying again in ${Math.round(delay / MINUTE)} minutes.`);
        this.schedule(delay);
      }
    }
    // Keeps the meters offered, with their last reading, even when this update failed.
    await this.publish();
  }

  /** When usage last came through, so a report can say when it stopped. */
  private lastGood(): number | undefined {
    const times = this.known.filter((store) => store.active).map((store) => store.lastSuccess).filter((time) => time > 0);
    return times.length > 0 ? Math.max(...times) : undefined;
  }

  private async recordSignIn(error?: Error, login?: LoginParts, trace?: SignInTrace, lastGood?: number): Promise<void> {
    const report = trace && buildReport({
      utility: this.config!.utility, trace, found: 'update', error, secrets: loginSecrets(this.config!),
      homebridge: this.api.serverVersion, lastGood,
    });
    await saveSignIn(this.directory, error?.message ?? null, error instanceof AuthError, login, report)
      .catch((reason) => this.log.warn('Could not save the sign-in result for the settings page:', (reason as Error).message));
  }

  private async publish(): Promise<void> {
    if (this.stopped) {
      return;
    }
    try {
      await this.matter!.sync(this.known, { now: Math.floor(Date.now() / 1000), updating: !this.paused });
    } catch (error) {
      this.log.error('Could not update the Matter meter:', (error as Error).message);
    }
  }
}
