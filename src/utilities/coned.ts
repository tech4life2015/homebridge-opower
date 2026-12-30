/**
 * ConEd and Orange & Rockland: the coned.com (or oru.com) login, then Okta. Accounts with two-step
 * sign-in turned on need an authenticator app's secret key, from which the plugin makes each code.
 * A device cookie lets a remembered server skip the code. Follows the ConEd module of
 * https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import { TOTP_STEP_SECONDS, totp } from './totp.js';
import type { OpowerUtility } from './types.js';

const RETURN_PATH = '/en/accounts-billing/my-account/energy-use';
const DEVICE_COOKIE = 'CE_DEVICE_ID';

type Json = Record<string, unknown>;

interface ConEdDetails {
  id: string;
  name: string;
  shortName: string;
  hostname: string;
  subdomain: string;
}

function conEd(details: ConEdDetails, wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))): OpowerUtility {
  const base = `https://www.${details.hostname}`;
  const api = `${base}/sitecore/api/ssc/ConEdWeb-Foundation-Login-Areas-LoginAPI/User/0`;
  const referer = { referer: `${base}/en/login` };

  async function verify(http: HttpSession, code: string): Promise<Json> {
    return http.json(`${api}/VerifyFactor`, {
      headers: referer, json: { MFACode: code, ReturnUrl: '', FromURI: '', OpenIdRelayState: '' },
    });
  }

  return {
    id: details.id,
    name: details.name,
    shortName: details.shortName,
    website: details.hostname,
    timeZone: 'America/New_York',
    tested: false,
    codes: 'totp',
    passwordNote: `Sent only to ${details.hostname}.`,
    async login({ http, username, password, loginData, totpSecret }) {
      if (typeof loginData.device === 'string' && loginData.device) {
        await http.setCookie(`${base}/`, `${DEVICE_COOKIE}=${loginData.device}; Path=/; Secure`);
      }
      await (await http.request(`${base}/en/login`)).body?.cancel();
      const result = await http.json(`${api}/Login`, {
        headers: referer,
        json: { LoginEmail: username, LoginPassword: password, LoginRememberMe: false, ReturnUrl: '', FromURI: '', OpenIdRelayState: '' },
      });
      if (!result.login) {
        throw new AuthError(`${details.shortName} rejected this username or password`);
      }
      let redirect: unknown = result.authRedirectUrl;
      if (!redirect && result.newDevice) {
        if (!result.noMfa) {
          if (!totpSecret) {
            throw new AuthError(`${details.shortName} asks for a code at every sign-in. Add your authenticator app's secret key in the plugin settings`);
          }
          let step = Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS);
          let code: string;
          try {
            code = totp(totpSecret, step);
          } catch {
            throw new AuthError('The authenticator secret key is not valid. It is the Base32 key shown when you set up the app');
          }
          let reply = await verify(http, code);
          if (!reply.code) {
            // The code may have expired in transit. Wait for the next one and try once more.
            const now = Date.now() / 1000;
            await wait(Math.min((Math.floor(now / TOTP_STEP_SECONDS) + 1) * TOTP_STEP_SECONDS - now + 1, TOTP_STEP_SECONDS + 1) * 1000);
            step = Math.max(step + 1, Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS));
            reply = await verify(http, totp(totpSecret, step));
          }
          if (!reply.code) {
            throw new AuthError(`${details.shortName} did not accept the code. Check the authenticator secret key`);
          }
          redirect = reply.authRedirectUrl;
        }
      } else if (!redirect) {
        throw new AuthError(`${details.shortName} did not accept this login`);
      }
      const next = typeof redirect === 'string' ? URL.parse(redirect, base) : null;
      if (next?.protocol !== 'https:') {
        throw new ServiceError(`${details.shortName}'s sign-in did not say where to go next`);
      }
      await (await http.request(next.href)).body?.cancel();
      await (await http.request(`${base}${RETURN_PATH}`)).body?.cancel();
      if (new URL(http.lastUrl).pathname.includes('/login')) {
        throw new ServiceError(`${details.shortName}'s account site did not finish the sign-in`);
      }
      const device = await http.cookie(`${base}/`, DEVICE_COOKIE);
      if (device) {
        loginData.device = device;
      }
      const token = await http.anyJson(`${base}/sitecore/api/ssc/ConEd-Cms-Services-Controllers-Opower/OpowerService/0/GetOPowerToken`, {
        headers: { referer: `${base}${RETURN_PATH}` },
      });
      if (typeof token !== 'string' || !token) {
        throw new ServiceError(`${details.shortName} did not issue a usage-data token`);
      }
      return { subdomain: details.subdomain, utilityCode: details.subdomain, token };
    },
  };
}

export const conEdison = conEd({ id: 'coned', name: 'Con Edison', shortName: 'Con Edison', hostname: 'coned.com', subdomain: 'cned' });
export const orangeRockland = conEd({
  id: 'oru', name: 'Orange and Rockland', shortName: 'O&R', hostname: 'oru.com', subdomain: 'oru',
});
