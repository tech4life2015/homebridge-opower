/**
 * Evergy sign-in. evergy.com embeds a PingOne DaVinci widget; this walks the same steps a
 * browser does and ends with a bearer token for Opower, which hosts Evergy's usage data.
 *
 * The sequence follows the Evergy module of https://github.com/tronikos/opower (Apache-2.0).
 */
import { AuthError, ServiceError } from '../opower/errors.js';
import type { HttpSession } from '../opower/http.js';
import type { OpowerSession, OpowerUtility } from './types.js';

const SITE = 'https://www.evergy.com';
/** The only service that may receive the password. */
const SIGN_IN_DOMAIN = '.pingone.com';
const MFA_FIELD = 'secure-account-option';

type Json = Record<string, unknown>;

interface Widget {
  companyId: string;
  apiKey: string;
  apiRoot: string;
  policyId: string;
  postProcessingApi: string;
  datasourceItemId: string;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, '\'')
    .replace(/&#x2F;|&#47;/gi, '/')
    .replace(/&amp;/g, '&');
}

/** Read the widget's settings out of the login page. */
export function parseWidget(html: string): Widget {
  const tag = html.match(/<div\b[^>]*\bdavinci-widget-wrapper\b[^>]*>/i)?.[0];
  if (!tag) {
    throw new ServiceError('The Evergy login page has changed or is unavailable (sign-in widget not found)');
  }
  const read = (name: string): string => {
    const match = tag.match(new RegExp(`\\sdata-davinci-${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
    const value = match?.[1] ?? match?.[2];
    if (!value) {
      throw new ServiceError(`The Evergy login page has changed (missing ${name})`);
    }
    return decodeEntities(value);
  };
  const widget = {
    companyId: read('company-id'),
    apiKey: read('sk-api-key'),
    apiRoot: read('api-root').replace(/\/+$/, ''),
    policyId: read('policy-id'),
    postProcessingApi: read('post-processing-api'),
    datasourceItemId: read('datasource-item-id'),
  };
  const root = URL.parse(widget.apiRoot);
  if (root?.protocol !== 'https:' || !root.hostname.endsWith(SIGN_IN_DOMAIN)) {
    throw new ServiceError('The Evergy login page has changed (unexpected sign-in service)');
  }
  return widget;
}

function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null ? (value as Json) : {};
}

function text(data: Json, key: string): string {
  const value = data[key];
  if (typeof value !== 'string' || !value) {
    throw new ServiceError(`Evergy sign-in returned an unexpected reply (missing ${key})`);
  }
  return value;
}

/** True for the "do you want to set up multifactor authentication?" screen. */
export function isMfaEnrollmentPrompt(data: Json): boolean {
  const properties = asObject(asObject(data.screen).properties);
  const fields = asObject(properties.formFieldsList).value;
  if (Array.isArray(fields) && fields.some((field) => asObject(field).propertyName === MFA_FIELD)) {
    return true;
  }
  const html = asObject(properties.customHTML).value;
  return typeof html === 'string' && html.includes(`name="${MFA_FIELD}"`);
}

async function login(http: HttpSession, username: string, password: string): Promise<OpowerSession> {
  const widget = parseWidget(await (await http.request(`${SITE}/log-in`)).text());

  const sdk = await http.json(
    `${widget.apiRoot.replace('auth', 'orchestrate-api')}/v1/company/${widget.companyId}/sdktoken`,
    { headers: { 'x-sk-api-key': widget.apiKey } },
  );

  const flow = await http.json(`${widget.apiRoot}/${widget.companyId}/davinci/policy/${widget.policyId}/start`, {
    headers: { authorization: `Bearer ${text(sdk, 'access_token')}` },
  });
  const flowId = text(flow, 'flowId');
  let id = text(flow, 'id');
  let connectionId = text(flow, 'connectionId');

  const step = (capability: string, json: Json, headers: Record<string, string> = {}) =>
    http.json(`${widget.apiRoot}/${widget.companyId}/davinci/connections/${connectionId}/capabilities/${capability}`, {
      headers: { origin: SITE, ...headers },
      json,
    });

  const form = await step('customHTMLTemplate', { id, eventName: 'continue' }, { interactionId: text(flow, 'interactionId') });
  id = text(form, 'id');

  const submitted = await step('customHTMLTemplate', {
    id,
    nextEvent: { constructType: 'skEvent', eventName: 'continue', params: [], eventType: 'post', postProcess: {} },
    parameters: { buttonType: 'form-submit', buttonValue: 'submit', username, password },
    eventName: 'continue',
  });
  // Evergy signals both failures by where the flow goes next, not with an HTTP error.
  if (text(submitted, 'flowId') !== flowId) {
    throw new AuthError('Evergy does not recognise this username');
  }
  if (text(submitted, 'id') === id) {
    throw new AuthError('Evergy rejected this password');
  }
  id = text(submitted, 'id');

  let next = await step('customHTMLTemplate', { id, eventName: 'continue' });
  id = text(next, 'id');
  connectionId = text(next, 'connectionId');

  if (isMfaEnrollmentPrompt(next)) {
    // This only turns down an offer. The plugin has no way to enter a code, so "Yes" would lock it out.
    next = await step('customHTMLTemplate', {
      id,
      eventName: 'continue',
      parameters: { buttonType: 'form-submit', buttonValue: 'Next', [MFA_FIELD]: 'No' },
    });
    if (isMfaEnrollmentPrompt(next)) {
      throw new ServiceError('Evergy kept asking to set up multifactor authentication');
    }
    id = typeof next.id === 'string' ? next.id : id;
    connectionId = typeof next.connectionId === 'string' ? next.connectionId : connectionId;
  }

  let accessToken = next.access_token;
  if (typeof accessToken !== 'string' || !accessToken) {
    // Older form of the flow: two more round trips before the token appears.
    try {
      const cookie = await step('setCookieWithoutUser', { id, eventName: 'complete', parameters: {} });
      const final = await step('setCookieWithoutUser', { id: text(cookie, 'id'), eventName: 'complete', parameters: {} });
      accessToken = text(final, 'access_token');
    } catch (error) {
      if (error instanceof ServiceError && error.status === 400) {
        throw new AuthError(
          'Evergy wants another sign-in step after the password. Sign in at evergy.com to see what it asks for. ' +
            'Accounts with multifactor authentication turned on are not supported',
        );
      }
      throw error;
    }
  }

  const postProcess = new URL(widget.postProcessingApi, SITE);
  if (postProcess.origin !== SITE) {
    throw new ServiceError('The Evergy login page has changed (unexpected sign-in address)');
  }
  await http.request(postProcess.href, { json: { Token: accessToken, DataSourceItemId: widget.datasourceItemId } });

  const sso = await http.request(`${SITE}/api/sso/jwt`, { allowErrors: true });
  await sso.body?.cancel();
  const token = (sso.headers.get('jwt') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) {
    throw new ServiceError(`Evergy did not issue a usage-data token (HTTP ${sso.status})`);
  }

  const premises = await http.anyJson(`${SITE}/sc-api/account/getaccountpremiseselector?isWidgetPage=false&hasNoSelector=false`);
  const domain = Array.isArray(premises) ? asObject(premises[0]).oPowerDomain : undefined;
  const subdomain = typeof domain === 'string' ? domain.match(/^([a-z0-9-]+)\.opower\.com$/i)?.[1] : undefined;
  if (!subdomain) {
    throw new ServiceError('Evergy did not say where this account\'s usage data is kept');
  }
  return { token, subdomain, utilityCode: subdomain };
}

export const evergy: OpowerUtility = {
  id: 'evergy',
  name: 'Evergy',
  shortName: 'Evergy',
  website: 'evergy.com',
  // Evergy serves Kansas and Missouri, and reports every read in Central time.
  timeZone: 'America/Chicago',
  tested: true,
  passwordNote: 'Sent only to PingOne, the sign-in service Evergy uses.',
  login: ({ http, username, password }) => login(http, username, password),
};
