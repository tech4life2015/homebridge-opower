import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';

import { CodeEntry } from '../dist/codeEntry.js';
import { DATA_DIRECTORY, PLATFORM_NAME, PLUGIN_NAME } from '../dist/settings.js';
import { AccountStore, loadSignIn } from '../dist/store.js';
import { UTILITIES } from '../dist/utilities/index.js';

/** Backs the settings page: lists utilities and shows saved usage and the Matter setup. */
class OpowerUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.codes = new CodeEntry(join(this.homebridgeStoragePath, DATA_DIRECTORY));
    this.onRequest('/utilities', () => this.utilities());
    // Sign-in codes: start a sign-in, send the code where the person picks, then enter it.
    this.onRequest('/code/start', (login) => this.codes.start(login ?? {}));
    this.onRequest('/code/send', ({ option } = {}) => this.codes.send(String(option ?? '')));
    this.onRequest('/code/verify', ({ code } = {}) => this.codes.verify(String(code ?? '')));
    this.onRequest('/usage', () => this.usage());
    this.onRequest('/sign-in', () => this.signIn());
    this.onRequest('/matter', () => this.matter());
    this.ready();
  }

  /** Whether the main bridge already offers Matter, a Matter port that no other bridge is set to use, and whether the meter is paired. */
  async matter() {
    const config = JSON.parse(await readFile(this.homebridgeConfigPath, 'utf8'));
    const { bridge, platforms = [], accessories = [], matterPorts } = config;
    const blocks = [...platforms, ...accessories];
    const taken = new Set([
      bridge?.port, bridge?.matter?.port,
      ...blocks.flatMap((block) => [block.port, block._bridge?.port, block._bridge?.matter?.port]),
    ].map(Number));
    // Homebridge's own default range.
    let port = matterPorts?.start ?? 5530;
    while (taken.has(port)) {
      port++;
    }
    const { matter } = bridge ?? {};
    return { mainBridge: Boolean(matter) && matter.enabled !== false && !matter.externalsOnly, port, paired: await this.paired(config) };
  }

  /** True once the bridge that carries the meter has been added to Apple Home, or to another Matter app. */
  async paired({ bridge, platforms = [] }) {
    const own = platforms.find(({ platform }) => [PLATFORM_NAME, `${PLUGIN_NAME}.${PLATFORM_NAME}`].includes(platform));
    const username = (own?._bridge ?? bridge)?.username ?? '';
    const read = async (file) => JSON.parse(await readFile(join(this.homebridgeStoragePath, 'matter', username.replaceAll(':', ''), file), 'utf8'));
    try {
      const [{ commissioned }, accessories] = await Promise.all([read('commissioning.json'), read('accessories.json')]);
      return commissioned === true && accessories.some(({ plugin }) => plugin === PLUGIN_NAME);
    } catch {
      // Homebridge writes these files once the bridge has run. Without them, show the instructions.
      return false;
    }
  }

  utilities() {
    return UTILITIES.map(({ id, name, website, tested, passwordNote, codes }) => ({ id, name, website, tested, passwordNote, codes: codes ?? 'none' }));
  }

  async signIn() {
    const result = await loadSignIn(join(this.homebridgeStoragePath, DATA_DIRECTORY));
    // The login fingerprint is only for the plugin itself.
    return result ? { time: result.time, error: result.error, refused: result.refused } : null;
  }

  async usage() {
    const directory = join(this.homebridgeStoragePath, DATA_DIRECTORY);
    const stores = await AccountStore.loadAll(directory, (message) => console.warn(message), { readOnly: true });
    return stores.filter((store) => store.active).map((store) => ({
      label: store.account.label,
      updated: store.lastSuccess,
      forecast: store.forecast,
      days: store.dailyUsage(),
      csvPath: store.csvPath,
    }));
  }
}

new OpowerUiServer();
