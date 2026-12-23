/** Calendar arithmetic on YYYY-MM-DD, unaffected by daylight saving. */
export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Dates and times in one utility's time zone. Opower reports days in the utility's local time. */
export class LocalTime {
  private readonly dateFormat: Intl.DateTimeFormat;
  private readonly offsetFormat: Intl.DateTimeFormat;

  /** Throws a RangeError for a zone name the system does not know. */
  constructor(readonly zone: string) {
    this.dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    this.offsetFormat = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
  }

  /** The calendar day (YYYY-MM-DD) in this time zone. */
  date(epochSeconds: number): string {
    return this.dateFormat.format(new Date(epochSeconds * 1000));
  }

  /** Local midnight with its UTC offset, e.g. 2026-07-01T00:00:00-05:00. */
  midnight(date: string): string {
    const epoch = this.wallClock(date, '00:00:00');
    return `${date}T00:00:00${this.offset(epoch * 1000)}`;
  }

  /** Parse an Opower timestamp to epoch seconds; ones without an offset are in this time zone. */
  parse(value: string): number {
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) && value.includes('T')) {
      return Math.round(Date.parse(value) / 1000);
    }
    const [date = '', time = '00:00:00'] = value.split('T');
    return this.wallClock(date, time);
  }

  /** Epoch seconds for a local date and time. US clocks change at 2 AM, so midnight is never skipped or repeated. */
  private wallClock(date: string, time: string): number {
    const asUtc = Date.parse(`${date}T${time}Z`);
    const guess = asUtc - this.offsetMinutes(asUtc) * 60_000;
    return Math.round((asUtc - this.offsetMinutes(guess) * 60_000) / 1000);
  }

  /** "-05:00" style offset at an instant. */
  private offset(epochMs: number): string {
    const parts = this.offsetFormat.formatToParts(new Date(epochMs));
    return parts.find((part) => part.type === 'timeZoneName')?.value.replace('GMT', '') || '+00:00';
  }

  private offsetMinutes(epochMs: number): number {
    const match = this.offset(epochMs).match(/^([+-])(\d{2}):(\d{2})$/);
    if (!match) {
      return 0;
    }
    const minutes = Number(match[2]) * 60 + Number(match[3]);
    return match[1] === '-' ? -minutes : minutes;
  }
}
