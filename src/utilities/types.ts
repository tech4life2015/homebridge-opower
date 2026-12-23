import type { HttpSession } from '../opower/http.js';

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

/** One utility: how to sign in, and the facts Opower needs about it. */
export interface Utility {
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
  /** True once someone reports that it works with a real account. Until then the plugin calls it untested. */
  tested: boolean;
  /** One sentence about where the password goes, for the settings page. */
  passwordNote: string;
  /** Defaults to 'none'. */
  codes?: CodePolicy;
  /**
   * Sign in and return what Opower needs. Throws AuthError for a refused login, MfaRequired when
   * the person has to enter a code, and ServiceError otherwise.
   */
  login(context: LoginContext): Promise<OpowerSession>;
}
