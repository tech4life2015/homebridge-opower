import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { HomebridgePluginUiServer } from '@homebridge/plugin-ui-utils';

import { checkLogin } from '../dist/check.js';
import { CodeEntry } from '../dist/codeEntry.js';
import { parseConfig } from '../dist/config.js';
import { AuthError, CodeNeededError } from '../dist/opower/errors.js';
import { buildReport, loginSecrets, reportLink, reportText, SignInTrace } from '../dist/report.js';
import { DATA_DIRECTORY, PLATFORM_NAME, PLUGIN_NAME } from '../dist/settings.js';
import { isBetaPlatform } from '../dist/sources/index.js';
import { AccountStore, hideOffer, loadHiddenOffers, loadLoginData, loadSignIn, saveSignIn } from '../dist/store.js';
import { findUtility, PLATFORM_LABELS, platformOf, UTILITIES } from '../dist/utilities/index.js';

/** Backs the settings page: lists utilities and shows saved usage and the Matter setup. */
class OpowerUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.codes = new CodeEntry(join(this.homebridgeStoragePath, DATA_DIRECTORY));
    this.onRequest('/utilities', () => this.utilities());
    this.onRequest('/about', () => this.about());
    // Sign-in codes: start a sign-in, send the code where the person picks, then enter it.
    this.onRequest('/code/start', (login) => this.codes.start(login ?? {}));
    this.onRequest('/code/send', ({ option } = {}) => this.codes.send(String(option ?? '')));
    this.onRequest('/code/verify', ({ code } = {}) => this.codes.verify(String(code ?? '')));
    this.onRequest('/usage', () => this.usage());
    this.onRequest('/sign-in', () => this.signIn());
    // Save and connect: check the login now, and keep the result for the report.
    this.onRequest('/connect', (login) => this.connect(login ?? {}));
    this.onRequest('/report/link', ({ note } = {}) => this.link(String(note ?? '')));
    this.onRequest('/report/hide', () => this.hide());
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
    return UTILITIES.map((utility) => {
      const { id, name, shortName, website, tested, passwordNote, codes, aliases, signInHint, usernameLabel, noPassword, extraField } = utility;
      return {
        id, name, shortName, website, tested, passwordNote, codes: codes ?? 'none', aliases: aliases ?? [], signInHint,
        usernameLabel: usernameLabel ?? 'Username', noPassword: Boolean(noPassword),
        platformLabel: PLATFORM_LABELS[platformOf(utility)] ?? null, beta: isBetaPlatform(utility),
        // The pattern stays on the server: the plugin checks the value again before using it.
        extraField: extraField && {
          key: extraField.key, label: extraField.label, help: extraField.help, placeholder: extraField.placeholder, secret: Boolean(extraField.secret),
        },
      };
    });
  }

  /** The installed version, so the page can say when it is a beta. */
  async about() {
    const { version } = JSON.parse(await readFile(join(import.meta.dirname, '..', 'package.json'), 'utf8'));
    return { version };
  }

  get directory() {
    return join(this.homebridgeStoragePath, DATA_DIRECTORY);
  }

  async signIn() {
    const result = await loadSignIn(this.directory);
    if (!result) {
      return null;
    }
    // The login fingerprint is only for the plugin itself.
    return { time: result.time, error: result.error, refused: result.refused, report: await this.reportView(result.report) };
  }

  /** What the page shows about a saved report: the text to check, and whether to offer it. */
  async reportView(report) {
    if (!report) {
      return null;
    }
    const utility = findUtility(report.utility);
    const hidden = await loadHiddenOffers(this.directory);
    return {
      outcome: report.outcome, found: report.found, utility: report.utility, utilityName: report.utilityName,
      lastGood: report.lastGood ?? null, error: report.error ?? null, refused: report.refused,
      failedStep: report.steps.find((step) => step.ok === false)?.step ?? null,
      failedDetail: report.steps.find((step) => step.ok === false)?.detail ?? null,
      text: reportText(report),
      // Problem reports are always offered. Works reports only for utilities nobody has confirmed yet.
      offer: report.outcome === 'failed' || (!utility?.tested && !hidden.includes(report.utility)),
    };
  }

  /** The plugin's own settings block in config.json, for the login to remove from a note. */
  async savedLogin() {
    try {
      const { platforms = [] } = JSON.parse(await readFile(this.homebridgeConfigPath, 'utf8'));
      return platforms.find(({ platform }) => [PLATFORM_NAME, `${PLUGIN_NAME}.${PLATFORM_NAME}`].includes(platform)) ?? {};
    } catch {
      return {};
    }
  }

  /** Homebridge's version, for the report. The plugin's last regular update knows it for sure. */
  async homebridgeVersion(saved) {
    try {
      const require = createRequire(join(this.homebridgeStoragePath, 'node_modules', 'x.js'));
      return JSON.parse(await readFile(require.resolve('homebridge/package.json'), 'utf8')).version;
    } catch {
      return saved?.report?.versions?.homebridge ?? 'unknown';
    }
  }

  /** Sign in and download a week of usage with the login on the page, then keep the result for the report. */
  async connect(login) {
    const raw = {
      utility: login.utility, username: login.username, password: login.password, totpSecret: login.totpSecret,
      host: login.host, link: login.link, accountNumber: login.accountNumber,
    };
    let config;
    try {
      config = parseConfig({ platform: PLATFORM_NAME, ...raw });
    } catch (error) {
      // Something is missing from the form, which is not worth a report.
      return { ok: false, message: error.message, report: null };
    }
    const saved = await loadSignIn(this.directory);
    const trace = new SignInTrace();
    let failure;
    try {
      await checkLogin(raw, undefined, undefined, await loadLoginData(this.directory, config.utility.id, config.username), trace);
    } catch (error) {
      failure = error;
    }
    if (failure instanceof CodeNeededError) {
      // Not a problem: the code steps on the page handle it.
      const message = `${config.utility.shortName} wants a sign-in code. Use Send code below, then Save and connect again.`;
      return { ok: false, needsCode: true, message, report: null };
    }
    const report = buildReport({
      utility: config.utility, trace, found: 'connect', error: failure, secrets: loginSecrets(config),
      homebridge: await this.homebridgeVersion(saved),
    });
    const refused = failure instanceof AuthError;
    const parts = {
      utility: config.utility.id, username: config.username, password: config.password, totpSecret: config.totpSecret,
      extra: config.host ?? config.link ?? config.accountNumber, loginData: await loadLoginData(this.directory, config.utility.id, config.username),
    };
    // The same record the plugin keeps, so a refused login is not tried again on every restart.
    await saveSignIn(this.directory, failure ? report.error : null, refused, refused ? parts : undefined, report);
    return { ok: !failure, message: report.error ?? null, report: await this.reportView(report) };
  }

  /** The address of the prefilled GitHub issue, with the person's note in it. */
  async link(note) {
    const result = await loadSignIn(this.directory);
    if (!result?.report) {
      return null;
    }
    return reportLink(result.report, note, loginSecrets(await this.savedLogin()));
  }

  /** Someone sent or turned down the works report, so it is not offered again for this utility. */
  async hide() {
    const result = await loadSignIn(this.directory);
    if (result?.report) {
      await hideOffer(this.directory, result.report.utility);
    }
    return true;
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
