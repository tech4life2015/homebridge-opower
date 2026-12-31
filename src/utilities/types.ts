import type { Account, BillForecast, UsageRead } from '../opower/client.js';
import type { HttpSession } from '../opower/http.js';
import type { LocalTime } from '../time.js';

/** What the shared Opower client needs after a utility's sign-in. */
export interface OpowerSession {
  /** The opower.com subdomain that holds the account, e.g. "kcpl" for kcpl.opower.com. */
  subdomain: string;
  /** Opower's code for the utility in API paths. Usually the subdomain, but not always (NIPSCO is "nie"). */
  utilityCode: string;
  /** Bearer token for Opower, or null when the sign-in left a session cookie instead. */
  token: string | null;
  /**
   * Older "DSS" portals live at dss-<subdomain>.opower.com under /webcenter, and need the account
   * named in every request. customerUuid is one the sign-in learned, when Opower lists none.
   */
  dss?: { customerUuid?: string };
  /** Where usage comes from. AEP's portals stopped serving the REST data browser in October 2026. */
  reads?: 'rest' | 'graphql';
  /**
   * For utilities whose token covers one account at a time (Exelon, PG&E): one token per account,
   * each used once for that account's customers before the next is issued. Called after sign-in.
   */
  accountTokens?: () => AsyncIterable<string | null>;
}

/** Saved between sign-ins so a utility can skip a code it already asked for, e.g. a trusted-device cookie. */
export type LoginData = Record<string, unknown>;

export interface LoginContext {
  http: HttpSession;
  username: string;
  password: string;
  /** What an earlier code entry saved. Empty when there is none. */
  loginData: LoginData;
  /** An authenticator app's secret key, for utilities that accept one (ConEd). */
  totpSecret?: string;
}

/** Where a utility's usage comes from. Opower is the original; the others each have their own sign-in and requests. */
export type Platform = 'opower' | 'smarthub' | 'smartmetertexas' | 'mymeter' | 'fpl' | 'greenbutton' | 'srp';

/** Shown beside a utility in the settings list, for platforms that several utilities share. */
export const PLATFORM_LABELS: Partial<Record<Platform, string>> = {
  opower: 'Opower',
  smarthub: 'SmartHub',
  smartmetertexas: 'Smart Meter Texas',
  mymeter: 'MyMeter',
  greenbutton: 'Green Button',
};

/** A setting some utilities need besides a username and password. */
export interface ExtraField {
  /** Where it is stored in config.json. */
  key: 'host' | 'link' | 'accountNumber';
  label: string;
  /** One sentence under the box. */
  help: string;
  placeholder?: string;
  /** Checked before anything is sent anywhere, so a typo cannot send the login to another site. */
  pattern: RegExp;
  /** Said when the value does not match. */
  invalid: string;
  /** Hidden like a password, for values that give access by themselves (a share link). */
  secret?: boolean;
}

/** Everything a non-Opower source needs to sign in and read usage. */
export interface SourceContext extends LoginContext {
  /** The utility's time zone, or the server's for a co-op the plugin does not list. */
  time: LocalTime;
  host?: string;
  link?: string;
  accountNumber?: string;
}

/** Reads one sign-in's electric accounts and their usage. The Opower client is one; each other platform has its own. */
export interface UsageSource {
  /** Electric accounts only: water and gas must never add to the energy meter. */
  getAccounts(): Promise<Account[]>;
  /**
   * Reads between two local calendar days, both inclusive. `complete` is false when only the newer
   * part could be read this time.
   */
  getReads(account: Account, from: string, to: string): Promise<{ reads: UsageRead[]; complete: boolean }>;
  /** The current bill, where the platform offers one. */
  getForecast?(account: Account): Promise<BillForecast | undefined>;
  /** True when some of the login's accounts could not be opened this time, so the list may be short. */
  readonly partial?: boolean;
}

/** One step of a sign-in that needs a code from the person. */
export interface MfaHandler {
  /** Where the code can be sent, by id, e.g. { sms_1: 'Text to ***-***-1234' }. Empty when the code is already on its way. */
  options(): Promise<Record<string, string>>;
  /** Ask the utility to send the code. */
  select(optionId: string): Promise<void>;
  /** Enter the code. Returns what to save so later sign-ins skip it. Throws AuthError for a wrong code. */
  submit(code: string): Promise<LoginData>;
}

/** How a utility treats codes at sign-in. */
export type CodePolicy =
  /** Never asks. */
  | 'none'
  /** Asks once, then remembers this server for a while. */
  | 'remembered'
  /** Needs an authenticator app's secret key to sign in unattended, when two-step sign-in is on. */
  | 'totp';

/** What every utility has, whatever platform it is on. */
interface UtilityBase {
  /** Stored in config.json. Never change one after release. */
  id: string;
  /** Full name for the settings page. */
  name: string;
  /** Short name for the Home app, e.g. "Evergy Meter". */
  shortName: string;
  /** The website where people manage their account, without https://. */
  website: string;
  /** Opower reports days in this IANA time zone. */
  timeZone: string;
  /**
   * True once someone reports that it works with a real account. Until then the plugin calls it untested,
   * and the settings page offers people a report that it works. Set in a release as reports come in.
   */
  tested: boolean;
  /** One sentence about where the password goes, for the settings page. */
  passwordNote: string;
  /** Defaults to 'none'. */
  codes?: CodePolicy;
  /** Words people search the list with besides the name, such as a city or an old company name. */
  aliases?: string[];
  /** Replaces "Use the same username and password as <website>" on the settings page. */
  signInHint?: string;
  /** Defaults to "Username". */
  usernameLabel?: string;
  /** True when the plugin signs in with a link alone, with no username or password. */
  noPassword?: boolean;
  extraField?: ExtraField;
}

/** A utility whose usage pages Opower runs. */
export interface OpowerUtility extends UtilityBase {
  platform?: 'opower';
  /**
   * Sign in and return what Opower needs. Throws AuthError for a refused login, MfaRequired when
   * the person has to enter a code, and ServiceError otherwise.
   */
  login(context: LoginContext): Promise<OpowerSession>;
}

/** A utility on another platform. */
export interface SourceUtility extends UtilityBase {
  platform: Exclude<Platform, 'opower'>;
  /**
   * Sign in and return the source to read from. Signs in before returning, so a refused login shows
   * at once. Throws AuthError for a refused login, MfaRequired for a code, and ServiceError otherwise.
   */
  connect(context: SourceContext): Promise<UsageSource>;
}

export type Utility = OpowerUtility | SourceUtility;

export function platformOf(utility: Utility): Platform {
  return utility.platform ?? 'opower';
}
