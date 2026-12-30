/**
 * Green Button usage files (NAESB ESPI, an Atom feed) fetched from a share link, as DTE offers. No
 * password is involved: the link alone gives the file. The reading follows the MIT-licensed Home
 * Assistant integration anthonysecco/dte-stats; see NOTICE.
 */
import type { Account, UsageRead } from '../opower/client.js';
import { AuthError, ServiceError } from '../opower/errors.js';
import { addDays, type LocalTime } from '../time.js';
import type { SourceContext, UsageSource } from '../utilities/types.js';

/** DTE's share links. Nothing else is ever opened. */
export const DTE_LINK = /^https:\/\/usagedata\.dteenergy\.com\/link\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/i;

const ELECTRIC_KIND = '0';
const ELECTRIC_COMMODITY = '1';

/** The text of the first element with this local name, whatever its namespace prefix. */
function text(xml: string, name: string): string | undefined {
  const match = xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>([^<]*)</(?:[\\w.-]+:)?${name}>`));
  return match ? match[1]!.trim() : undefined;
}

function elements(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>[\\s\\S]*?</(?:[\\w.-]+:)?${name}>`, 'g'))].map((match) => match[0]);
}

export interface GreenButtonFeed {
  /** The electric usage point's id, from the feed's links. */
  usagePoint: string;
  reads: UsageRead[];
}

/**
 * The electric readings of a Green Button file, in kWh. Gas and water usage points are left out.
 * Throws AuthError when the reply is not a usage file, which is what an expired link returns.
 */
export function parseGreenButton(xml: string): GreenButtonFeed {
  if (!/<(?:[\w.-]+:)?feed\b/.test(xml)) {
    throw new AuthError('DTE no longer answers this link with a usage file. Create a new link in your DTE account');
  }
  const kinds = new Map<string, string>();
  let power = 0;
  const blocks: { point: string; xml: string }[] = [];
  for (const entry of elements(xml, 'entry')) {
    const self = entry.match(/<(?:[\w.-]+:)?link\b[^>]*rel="self"[^>]*>/)?.[0] ?? '';
    const point = self.match(/UsagePoint\/([^/"]+)/)?.[1];
    const usagePoint = elements(entry, 'UsagePoint')[0];
    if (usagePoint && point) {
      kinds.set(point, text(usagePoint, 'kind') ?? '');
    }
    const readingType = elements(entry, 'ReadingType')[0];
    if (readingType && text(readingType, 'commodity') === ELECTRIC_COMMODITY) {
      power = Number(text(readingType, 'powerOfTenMultiplier') ?? 0) || 0;
    }
    if (point && /<(?:[\w.-]+:)?IntervalBlock\b/.test(entry)) {
      blocks.push({ point, xml: entry });
    }
  }
  const byStart = new Map<number, UsageRead>();
  let usagePoint = '';
  for (const block of blocks) {
    if (kinds.get(block.point) !== ELECTRIC_KIND) {
      continue;
    }
    usagePoint ||= block.point;
    for (const reading of elements(block.xml, 'IntervalReading')) {
      const start = Number(text(reading, 'start'));
      const seconds = Number(text(reading, 'duration'));
      const value = Number(text(reading, 'value'));
      if (!Number.isFinite(start) || !(seconds > 0) || !Number.isFinite(value) || text(reading, 'value') === undefined) {
        continue;
      }
      // Values are watt-hours times a power of ten.
      byStart.set(start, { start, end: start + seconds, kwh: value * 10 ** power / 1000, cost: null });
    }
  }
  if (!usagePoint) {
    throw new ServiceError('The Green Button file has no electric usage');
  }
  return { usagePoint, reads: [...byStart.values()].sort((a, b) => a.start - b.start) };
}

export class GreenButtonSource implements UsageSource {
  private constructor(private readonly feed: GreenButtonFeed, private readonly time: LocalTime) {}

  /** Fetches the whole file once per update: it holds about 13 months. */
  static async fetch({ http, link, time }: SourceContext): Promise<GreenButtonSource> {
    if (!link || !DTE_LINK.test(link)) {
      throw new AuthError('The usage data link should start with https://usagedata.dteenergy.com/link/');
    }
    const response = await http.request(link, { headers: { accept: 'application/xml, text/xml' }, allowErrors: true });
    if ([401, 403, 404, 410].includes(response.status)) {
      await response.body?.cancel();
      throw new AuthError('DTE no longer accepts this usage data link. Create a new link in your DTE account');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceError(`DTE answered HTTP ${response.status}`, response.status);
    }
    return new GreenButtonSource(parseGreenButton(await response.text()), time);
  }

  async getAccounts(): Promise<Account[]> {
    const id = this.feed.usagePoint;
    return [{ uuid: `greenbutton:dte:${id}`, customerUuid: '', label: id.slice(-4), hourly: true }];
  }

  async getReads(_account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }> {
    const start = this.time.parse(from);
    const end = this.time.parse(addDays(to, 1));
    return { reads: this.feed.reads.filter((read) => read.start >= start && read.start < end), complete: true };
  }
}
