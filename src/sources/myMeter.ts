/**
 * MyMeter, VertexOne's account site (formerly Accelerated Innovations), which each utility runs at
 * its own address. It is a web site, not an API: the client signs in through the login form and
 * downloads the same hourly CSV as the site's "Download Usage Data" page. The steps follow the
 * MIT-licensed Home Assistant integration schubydoo/ha-snopud; see NOTICE.
 */
import type { Account, UsageRead } from '../opower/client.js';
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import type { LocalTime } from '../time.js';
import { attributes, decodeEntities } from '../utilities/html.js';
import type { SourceContext, UsageSource } from '../utilities/types.js';

const XHR = { 'x-requested-with': 'XMLHttpRequest' };
const ELECTRIC = '1';
const HOURLY = '5';
const CSV = '2';
const CONSUMPTION = '1';

type Field = [string, string];

/** The fields of the form posting to `action`, or of every form, the way a browser would send them. */
export function formFields(html: string, action?: string): Field[] {
  const fields: Field[] = [];
  for (const form of html.matchAll(/<form\b[^>]*>[\s\S]*?(?:<\/form>|$)/gi)) {
    const open = attributes(form[0].match(/^<form\b[^>]*>/i)![0]);
    if (action && (open.action ?? '').toLowerCase() !== action.toLowerCase()) {
      continue;
    }
    for (const match of form[0].matchAll(/<select\b[^>]*>([\s\S]*?)<\/select>|<input\b[^>]*>/gi)) {
      const attrs = attributes(match[0].match(/^<[^>]*>/)![0]);
      if (!attrs.name) {
        continue;
      }
      if (match[1] !== undefined) {
        const options = [...match[1].matchAll(/<option\b[^>]*>/gi)].map((option) => attributes(option[0]));
        const chosen = options.find((option) => 'selected' in option) ?? options[0];
        fields.push([attrs.name, chosen?.value ?? '']);
        continue;
      }
      const type = (attrs.type ?? 'text').toLowerCase();
      if (['submit', 'button', 'file', 'image', 'reset'].includes(type)) {
        continue;
      }
      if (['checkbox', 'radio'].includes(type) && !('checked' in attrs)) {
        continue;
      }
      fields.push([attrs.name, attrs.value ?? (type === 'checkbox' ? 'on' : '')]);
    }
  }
  return fields;
}

function setField(fields: Field[], name: string, value: string): void {
  const field = fields.find(([key]) => key === name);
  if (field) {
    field[1] = value;
  } else {
    fields.push([name, value]);
  }
}

function getField(fields: Field[], name: string): string | undefined {
  return fields.find(([key]) => key === name)?.[1];
}

/** The site wraps HTML in JSON: {"AjaxResults": [{"Action": "Replace", "Value": "<html>"}], "Data": {...}}. */
export function parseAjax(text: string): { html: string; redirect?: string; data: Record<string, unknown> } {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { html: text, data: {} };
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { html: text, data: {} };
  }
  const reply = body as { AjaxResults?: { Action?: string; Value?: string }[]; Data?: Record<string, unknown> };
  let html = '';
  let redirect: string | undefined;
  for (const result of reply.AjaxResults ?? []) {
    if (result.Action === 'Redirect') {
      redirect = result.Value;
    } else {
      html += result.Value ?? '';
    }
  }
  return { html, redirect, data: reply.Data ?? {} };
}

/** "07/14/2026 01:00:00 PM" in the utility's time zone. */
function parseStart(value: string, time: LocalTime): number | undefined {
  const match = value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) ([AP]M)$/i);
  if (!match) {
    return undefined;
  }
  const [, month, day, year, hour, minute, second, half] = match;
  let hours = Number(hour) % 12;
  if (half!.toUpperCase() === 'PM') {
    hours += 12;
  }
  const pad = (value: string | number) => String(value).padStart(2, '0');
  return time.parse(`${year}-${pad(month!)}-${pad(day!)}T${pad(hours)}:${minute}:${second}`);
}

/** Split one CSV line, keeping quoted commas. */
function csvLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!;
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        cell += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      cells.push(cell);
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

/**
 * The hourly usage CSV. Rows that share a start time, one per meter, are added up. Only kWh rows
 * count: a file in cubic feet is water or gas and never reaches the energy meter.
 */
export function parseUsageCsv(text: string, time: LocalTime): UsageRead[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  const header = csvLine(lines.shift() ?? '');
  const startColumn = header.indexOf('Start');
  const kwhColumn = header.indexOf('kWh');
  const costColumn = header.indexOf('$');
  if (startColumn < 0) {
    throw new ServiceError('The usage download has an unexpected layout');
  }
  if (kwhColumn < 0) {
    throw new ServiceError('The usage download has no kWh column, so it is not electric usage');
  }
  const number = (value: string | undefined) => {
    const clean = (value ?? '').replace(/[$,]/g, '').trim();
    return clean === '' || !Number.isFinite(Number(clean)) ? null : Number(clean);
  };
  const byStart = new Map<number, UsageRead>();
  for (const line of lines) {
    const cells = csvLine(line);
    const start = parseStart(cells[startColumn] ?? '', time);
    const kwh = number(cells[kwhColumn]);
    if (start === undefined || kwh === null) {
      continue;
    }
    const cost = costColumn >= 0 ? number(cells[costColumn]) : null;
    const known = byStart.get(start);
    byStart.set(start, known
      ? { ...known, kwh: known.kwh + kwh, cost: known.cost === null || cost === null ? null : known.cost + cost }
      : { start, end: start + 3600, kwh, cost });
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start);
}

export class MyMeterSource implements UsageSource {
  private constructor(
    private readonly http: HttpSession, private readonly base: string, private readonly host: string, private readonly time: LocalTime,
    /** The property the site has selected, which is the one its download covers. */
    private readonly property: string | undefined,
  ) {}

  static async signIn(context: SourceContext, host: string): Promise<MyMeterSource> {
    const base = `https://${host}`;
    const { http } = context;
    const home = await http.text(`${base}/`);
    if (new URL(http.lastUrl).hostname !== host) {
      throw new ServiceError(`${host} sent its sign-in page to another site`);
    }
    const token = getField(formFields(home), '__RequestVerificationToken');
    if (!token) {
      throw new ServiceError(`${host} has no sign-in form the plugin recognizes`);
    }
    const response = await http.request(`${base}/Home/Login`, {
      form: {
        RedirectUrl: '', LoginErrorMessage: '', LoginEmail: context.username, LoginPassword: context.password,
        ExternalLogin: 'False', TwoFactorRendered: 'False', SecretQuestionRendered: 'False', __RequestVerificationToken: token,
      },
      headers: { ...XHR, referer: `${base}/` },
    });
    const { redirect, data } = parseAjax(await response.text());
    if (typeof data.LoginErrorMessage === 'string' && data.LoginErrorMessage) {
      throw new AuthError(`${host} rejected this email or password`);
    }
    if (redirect === undefined) {
      throw new AuthError(`${host} asked for another sign-in step, such as a code or security question, which the plugin cannot answer`);
    }
    const page = await http.text(`${base}/Dashboard`);
    if (new URL(http.lastUrl).pathname.replace(/\/$/, '').toLowerCase() !== '/dashboard' || page.includes('LoginPassword')) {
      throw new ServiceError(`${host} signed in but did not open the dashboard`);
    }
    // The dashboard lists the account's properties; the selected one comes first in the download.
    const properties = [...page.matchAll(/<li\b[^>]*data-property-id="([^"]+)"[^>]*>/gi)].map((match) => ({
      id: match[1]!, current: /\bclass="[^"]*\bcurrent\b/i.test(match[0]),
    }));
    const property = (properties.find((item) => item.current) ?? properties[0])?.id;
    return new MyMeterSource(http, base, host, context.time, property);
  }

  /** The selected property, with every electric meter on it added up. */
  async getAccounts(): Promise<Account[]> {
    const id = this.property ?? 'main';
    return [{ uuid: `mymeter:${this.host}:${id}`, customerUuid: '', label: this.property ? id.slice(-4) : 'on file', hourly: true }];
  }

  /** An XHR request to the site. A redirect to the start page means the session ended. */
  private async ajax(path: string, fields?: Field[]): Promise<string> {
    const response = await this.http.request(`${this.base}${path}`, {
      headers: XHR, ...(fields ? { form: Object.fromEntries(fields) } : {}), allowErrors: true,
    });
    const text = await response.text();
    if (response.status === 400) {
      throw new ServiceError(`${this.host} refused the usage settings`, 400);
    }
    if (!response.ok) {
      throw new ServiceError(`${this.host}${path} answered HTTP ${response.status}`, response.status);
    }
    const { html, redirect } = parseAjax(text);
    if (redirect !== undefined && ['', '/'].includes(new URL(redirect, this.base).pathname)) {
      throw new ServiceError(`${this.host} ended the session`);
    }
    return html;
  }

  /** The site's "Download Usage Data" form, set to hourly electric usage for every meter, as CSV. */
  async getReads(_account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    let html = await this.ajax('/Usage/InitializeDownloadSettings');
    let fields = formFields(html, '/Usage/Download');
    if (fields.length === 0) {
      throw new ServiceError(`${this.host} has no usage download form the plugin recognizes`);
    }
    if (getField(fields, 'SelectedServiceType') !== ELECTRIC) {
      setField(fields, 'SelectedServiceType', ELECTRIC);
      try {
        html = await this.ajax('/Usage/UpdateDownloadSettings', fields);
      } catch (error) {
        if (error instanceof ServiceError && error.status === 400) {
          // The site answers 400 for a service the account does not have.
          throw new ServiceError(`${this.host} lists no electric service for this login`);
        }
        throw error;
      }
      fields = formFields(html, '/Usage/Download');
      if (fields.length === 0) {
        fields = formFields(html);
      }
      setField(fields, 'SelectedServiceType', ELECTRIC);
    }
    // The site remembers the last settings, so set every one that matters. Every meter is chosen:
    // a replaced meter simply has no data after it was removed.
    for (const [name] of [...fields]) {
      const meter = name.match(/^Meters\[(\d+)\]\.Value$/);
      if (meter) {
        setField(fields, `Meters[${meter[1]}].Selected`, 'true');
      }
    }
    for (const [name, value] of [
      ['FileFormat', 'download-usage-csv'], ['SelectedFormat', CSV], ['SelectedInterval', HOURLY],
      ['SelectedUsageType', CONSUMPTION], ['Start', from], ['End', to],
    ] as Field[]) {
      setField(fields, name, value);
    }
    const problems = decodeEntities((await this.ajax('/Usage/PresentDownloadErrors', fields)).replace(/<[^>]*>/g, ' ')).trim();
    if (problems) {
      throw new ServiceError(`${this.host} refused the usage download: ${problems.slice(0, 160)}`);
    }
    const response = await this.http.request(`${this.base}/Usage/Download`, {
      form: Object.fromEntries(fields), headers: { origin: this.base, referer: `${this.base}/Dashboard` },
    });
    const text = await response.text();
    if (!(response.headers.get('content-type') ?? '').includes('csv')) {
      throw new ServiceError(text.includes('LoginPassword') ? `${this.host} ended the session` : `${this.host} sent something other than a CSV file`);
    }
    return { reads: parseUsageCsv(text, this.time), complete: true };
  }
}
