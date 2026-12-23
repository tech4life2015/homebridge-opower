import type { HttpSession } from '../opower/http.js';

/** What the shared Opower client needs after a utility's sign-in. */
export interface OpowerSession {
  /** The opower.com subdomain that holds the account, e.g. "kcpl" for kcpl.opower.com. */
  subdomain: string;
  /** Opower's code for the utility in API paths. Usually the subdomain, but not always (NIPSCO is "nie"). */
  utilityCode: string;
  /** Bearer token for Opower, or null when the sign-in left a session cookie instead. */
  token: string | null;
}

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
  /** Sign in and return what Opower needs. Throws AuthError for a refused login, ServiceError otherwise. */
  login(http: HttpSession, username: string, password: string): Promise<OpowerSession>;
}
