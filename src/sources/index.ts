import type { OpowerConfig } from '../config.js';
import { OpowerClient } from '../opower/client.js';
import type { HttpSession } from '../opower/http.js';
import { LocalTime } from '../time.js';
import type { LoginData, OpowerUtility, SourceContext, UsageSource, Utility } from '../utilities/types.js';

export function isOpowerUtility(utility: Utility): utility is OpowerUtility {
  return utility.platform === undefined || utility.platform === 'opower';
}

/** True for the platforms this release adds next to Opower. The settings page marks them as a beta. */
export function isBetaPlatform(utility: Utility): boolean {
  return !isOpowerUtility(utility);
}

/** What a sign-in needs from the settings. */
export function sourceContext(config: OpowerConfig, http: HttpSession, loginData: LoginData): SourceContext {
  return {
    http,
    username: config.username,
    password: config.password,
    loginData,
    totpSecret: config.totpSecret,
    host: config.host,
    link: config.link,
    accountNumber: config.accountNumber,
    time: new LocalTime(config.utility.timeZone),
  };
}

/**
 * Sign in to a utility and return what reads its usage. Opower utilities sign in with their own
 * module and share one client; every other platform brings its own source.
 */
export async function openSource(utility: Utility, context: SourceContext): Promise<UsageSource> {
  if (isOpowerUtility(utility)) {
    const session = await utility.login(context);
    return new OpowerClient(context.http, session, context.time);
  }
  return utility.connect(context);
}
