import { readFileSync } from 'node:fs';
import { arch, platform as osPlatform } from 'node:os';

import { AuthError } from './opower/errors.js';
import { describePath } from './opower/http.js';
import type { AccountStore } from './store.js';
import { PLATFORM_LABELS, platformOf, type Utility } from './utilities/types.js';

/** Where the reports go. They open as a prefilled GitHub issue that the person submits themselves. */
export const REPORT_REPO = 'https://github.com/tech4life2015/homebridge-opower';

/** GitHub cuts off longer addresses, so a report that would pass this is shortened. */
export const MAX_URL_LENGTH = 7500;

/** Request lines kept in a report: enough to see where it stopped, short enough for the address. */
const MAX_LOG_LINES = 40;

/** Usage older than this does not count as looking right. */
const FRESH_DAYS = 7;

export type StepName = 'signin' | 'meters' | 'usage' | 'check';

const STEP_LABELS: Record<StepName, string> = {
  signin: 'Signed in',
  meters: 'Found meters',
  usage: 'Downloaded usage',
  check: 'Usage looks right',
};
const STEPS = Object.keys(STEP_LABELS) as StepName[];

export interface ReportStep {
  step: StepName;
  /** null when the step was never reached. */
  ok: boolean | null;
  detail?: string;
}

interface Exchange {
  method: string;
  host: string;
  path: string;
  status?: number;
  error?: string;
}

/**
 * Follows one sign-in and download: which step it reached and which sites it asked, never what
 * was sent or received. Kept in memory only, and redacted again before anything is saved.
 */
export class SignInTrace {
  private readonly results = new Map<StepName, { ok: boolean; detail?: string }>();
  private current?: StepName;
  readonly exchanges: Exchange[] = [];
  readings = 0;

  stage(step: StepName): void {
    this.current = step;
  }

  pass(detail?: string): void {
    if (this.current) {
      this.results.set(this.current, { ok: true, detail });
      this.current = undefined;
    }
  }

  /** Marks the step in progress as the one that failed. */
  fail(detail: string): void {
    const step = this.current ?? STEPS.find((name) => !this.results.has(name)) ?? 'check';
    this.results.set(step, { ok: false, detail });
    this.current = undefined;
  }

  /** Records one request: its method, site, path without ids or numbers, and the answer's status. */
  readonly request = (method: string, url: URL, status?: number, error?: string): void => {
    this.exchanges.push({ method, host: url.host, path: describePath(url), status, error });
    if (this.exchanges.length > MAX_LOG_LINES * 2) {
      this.exchanges.shift();
    }
  };

  steps(): ReportStep[] {
    return STEPS.map((step) => {
      const result = this.results.get(step);
      return result ? { step, ...result } : { step, ok: null };
    });
  }

  /** After a download that went through: whether any meter has recent usage. */
  checkUsage(stores: AccountStore[], now = Math.floor(Date.now() / 1000)): void {
    if (stores.length === 0) {
      // The meters step already failed, so there is nothing to check.
      return;
    }
    this.stage('check');
    const ends = stores.flatMap((store) => store.reads.map((read) => read.end));
    if (ends.length === 0) {
      this.fail('no usage published yet');
      return;
    }
    const hours = Math.max(0, Math.round((now - Math.max(...ends)) / 3600));
    if (hours > FRESH_DAYS * 24) {
      this.fail(`newest reading is ${Math.round(hours / 24)} days old`);
    } else {
      this.pass(`newest reading is ${hours} hours old`);
    }
  }
}

export interface Versions {
  plugin: string;
  homebridge: string;
  node: string;
  os: string;
}

/** What the plugin saw, with personal details already removed. Saved for the settings page. */
export interface SignInReport {
  outcome: 'works' | 'failed';
  utility: string;
  utilityName: string;
  source: string;
  /** Where the result was found: the settings page's Save and connect, or a regular update. */
  found: 'connect' | 'update';
  /** Epoch seconds. */
  time: number;
  steps: ReportStep[];
  /** True when the utility turned down the login itself. */
  refused: boolean;
  error?: string;
  sites: string[];
  log: string[];
  /** Epoch seconds of the last update that worked, for a report found during a regular update. */
  lastGood?: number;
  versions: Versions;
}

export function pluginVersion(): string {
  try {
    return (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
  } catch {
    return 'unknown';
  }
}

export function versions(homebridge = 'unknown'): Versions {
  return { plugin: pluginVersion(), homebridge, node: process.versions.node, os: `${osPlatform()} ${arch()}` };
}

/** A setting or field that holds something personal, written as name=value or "name": "value". */
const KEY_VALUE = new RegExp(
  '\\b((?:set-)?cookie|[\\w-]*token|[\\w-]*session[\\w-]*|password|passwd|pwd|secret|code|otp|ssn|' +
  'account(?:Number|Id)?|meter(?:Number|Id)?|premise\\w*|address|phone|email|user(?:name)?)' +
  '(["\']?\\s*[:=]\\s*["\']?)(?!\\[)([^\\s"\',;&}\\]]+)', 'gi');

/** A house number and street, such as 1200 Main Street. */
const STREET_ADDRESS = new RegExp(
  '\\b\\d{1,6}\\s+(?:[A-Za-z0-9.\']+\\s){1,4}(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Boulevard|Ct|Court|' +
  'Way|Pl|Place|Cir|Circle|Pkwy|Parkway|Hwy|Highway|Ter|Terrace|Trl|Trail)\\b\\.?', 'gi');

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Removes anything personal from text that goes into a report. The login itself is removed by
 * value; everything else by shape, so details the plugin never knew about are caught too.
 */
export function redact(text: string, secrets: (string | undefined)[] = []): string {
  let result = text;
  const values = secrets
    .filter((value): value is string => typeof value === 'string' && value.trim().length >= 3)
    .flatMap((value) => [value, encodeURIComponent(value), new URLSearchParams({ v: value }).toString().slice(2)])
    .sort((a, b) => b.length - a.length);
  for (const value of new Set(values)) {
    result = result.replace(new RegExp(escapeRegExp(value), 'gi'), '[removed]');
  }
  return result
    // Query strings carry codes, tokens and account numbers.
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, '$1')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token removed]')
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, '$1 [token removed]')
    .replace(KEY_VALUE, '$1$2[removed]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email removed]')
    .replace(/(?<![\w.])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[phone removed]')
    .replace(STREET_ADDRESS, '[address removed]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b(ending|ends in)\s+\d{3,}/gi, '$1 [removed]')
    .replace(/\b[A-Za-z0-9_-]*\d[A-Za-z0-9_-]*[A-Za-z][A-Za-z0-9_-]*\b/g, (match) => (match.length >= 24 ? '[token removed]' : match))
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[token removed]')
    .replace(/\d{5,}/g, '<number>');
}

/** The settings that could appear in an error message, for redact(). */
export function loginSecrets(config: { username?: string; password?: string; totpSecret?: string; link?: string; accountNumber?: string }): string[] {
  return [config.username, config.password, config.totpSecret, config.link, config.accountNumber].filter((value): value is string => Boolean(value));
}

/** The service a utility's usage comes from, as the report names it. */
export function sourceLabel(utility: Utility): string {
  return PLATFORM_LABELS[platformOf(utility)] ?? utility.shortName;
}

export interface ReportInput {
  utility: Utility;
  trace: SignInTrace;
  found: SignInReport['found'];
  error?: Error;
  secrets: string[];
  homebridge?: string;
  lastGood?: number;
  now?: number;
}

/** Turns what a sign-in saw into a report with nothing personal left in it. */
export function buildReport({ utility, trace, found, error, secrets, homebridge, lastGood, now }: ReportInput): SignInReport {
  if (error) {
    trace.fail(redact(error.message, secrets));
  }
  const steps = trace.steps().map((step) => (step.detail ? { ...step, detail: redact(step.detail, secrets) } : step));
  const sites = [...new Set(trace.exchanges.map(({ host }) => host))];
  const log = trace.exchanges.slice(-MAX_LOG_LINES).map(({ method, host, path, status, error: failure }) =>
    redact(`${method} ${host}${path} -> ${status ?? failure ?? 'no answer'}`, secrets));
  return {
    outcome: steps.every((step) => step.ok === true) ? 'works' : 'failed',
    utility: utility.id,
    utilityName: utility.name,
    source: sourceLabel(utility),
    found,
    time: now ?? Math.floor(Date.now() / 1000),
    steps,
    refused: error instanceof AuthError,
    error: error ? redact(error.message, secrets) : undefined,
    sites,
    log,
    lastGood: found === 'update' ? lastGood : undefined,
    versions: versions(homebridge),
  };
}

function dateTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

/** The report as people see it before they send it, and as it appears in the issue. */
export function reportText(report: SignInReport, logLines = report.log.length): string {
  const { versions: v } = report;
  const result = report.outcome === 'works'
    ? 'Works'
    : report.found === 'update' && report.lastGood ? 'Stopped working' : 'Couldn\'t connect';
  const lines = [
    `Result: ${result}`,
    `Utility: ${report.utilityName}`,
    `Source: ${report.source}`,
    `Plugin ${v.plugin} · Homebridge ${v.homebridge} · Node ${v.node} · ${v.os}`,
  ];
  if (report.lastGood) {
    lines.push(`Last good update: ${dateTime(report.lastGood)}`);
  }
  lines.push('', 'What happened');
  report.steps.forEach(({ step, ok, detail }, index) => {
    const status = ok === null ? 'not reached' : ok ? `OK${detail ? ` (${detail})` : ''}` : `failed${detail ? `: ${detail}` : ''}`;
    lines.push(`${index + 1}. ${STEP_LABELS[step]} ${'.'.repeat(Math.max(2, 22 - STEP_LABELS[step].length))} ${status}`);
  });
  if (report.sites.length > 0) {
    lines.push('', `Sites visited: ${report.sites.join(', ')}`);
  }
  const log = logLines > 0 ? report.log.slice(-logLines) : [];
  if (report.outcome === 'failed' && log.length > 0) {
    lines.push('', `Log (last ${log.length} lines, personal details removed)`, ...log);
  }
  return lines.join('\n');
}

/** Picks the "What goes wrong?" answer in the problem template. */
function problemKind(report: SignInReport): string {
  const failed = report.steps.find((step) => step.ok === false)?.step;
  if (failed === 'signin') {
    return report.refused ? 'The sign-in is rejected' : 'The sign-in fails with another error';
  }
  if (failed === 'meters') {
    return 'It signs in but finds no electric account';
  }
  return 'Usage is missing or doesn\'t match my utility\'s usage page';
}

export interface ReportLink {
  url: string;
  title: string;
  text: string;
  /** True when even a short report did not fit, so the page asks people to paste the copied text. */
  tooLong: boolean;
}

/**
 * The address of a new GitHub issue with the report filled in, using the repo's issue templates.
 * Nothing is sent: the person reads it on GitHub and decides whether to submit it.
 */
export function reportLink(report: SignInReport, note = '', secrets: string[] = []): ReportLink {
  const works = report.outcome === 'works';
  const title = `${works ? 'Works' : 'Not working'}: ${report.utilityName} (${report.source})`;
  const cleanNote = redact(note.trim(), secrets).slice(0, 1000);
  const { versions: v } = report;
  const build = (logLines: number, withText = true) => {
    const text = reportText(report, logLines);
    const body = withText
      ? `${text}${cleanNote ? `\n\nNote: ${cleanNote}` : ''}\n\nSent from the homebridge-opower settings page. Personal details were removed before review.`
      : 'The report was too long for a link. Paste it here from Copy report on the plugin\'s settings page.';
    const params = new URLSearchParams({
      template: works ? 'utility-works.yml' : 'utility-problem.yml',
      title,
      utility: report.utilityName,
      ...(works ? { how: 'In Homebridge' } : { where: problemKind(report) }),
      log: body,
      versions: `Plugin ${v.plugin}, Homebridge ${v.homebridge}, Node ${v.node}`,
    });
    return { url: `${REPORT_REPO}/issues/new?${params.toString()}`, text };
  };
  let lines = report.log.length;
  let link = build(lines);
  while (link.url.length > MAX_URL_LENGTH && lines > 0) {
    lines = Math.max(0, lines - 5);
    link = build(lines);
  }
  const full = reportText(report);
  if (link.url.length > MAX_URL_LENGTH) {
    return { url: build(0, false).url, title, text: full, tooLong: true };
  }
  return { url: link.url, title, text: full, tooLong: false };
}
