import { describe, expect, it } from 'vitest';

import { AuthError, MfaRequired, ServiceError } from '../src/opower/errors.js';
import type { FetchLike } from '../src/opower/http.js';
import { madeUpLogin, smokeTestUtility } from '../src/smoke.js';
import { findUtility } from '../src/utilities/index.js';
import type { Utility } from '../src/utilities/types.js';

const login = { username: 'opower-smoke-test@example.com', password: 'Smoke-secret-123' };
const bwp = findUtility('bwp')!;
const answer = (response: () => Response): FetchLike => async () => response();
const fake = (behaviour: Utility['login']): Utility => ({ ...bwp, id: 'fake', name: 'Fake Utility', login: behaviour });

describe('smokeTestUtility', () => {
  it('calls a cleanly refused made-up login healthy', async () => {
    const result = await smokeTestUtility(bwp, answer(() => new Response('', { status: 401 })), 5_000, login);
    expect(result.outcome).toBe('healthy');
    expect(result.detail).toContain('rejected this username or password');
    expect(result.visited).toEqual(['POST bwp.opower.com/ei/edge/apis/user-account-control-v1/cws/v1/bwp/account/signin']);
  });

  it('calls a sign-in code request healthy', async () => {
    const handler = { options: async () => ({}), select: async () => undefined, submit: async () => ({}) };
    const result = await smokeTestUtility(fake(async () => {
      throw new MfaRequired('Fake wants a sign-in code', handler);
    }), undefined, 5_000, login);
    expect(result.outcome).toBe('healthy');
  });

  it('calls a moved sign-in address changed', async () => {
    const result = await smokeTestUtility(bwp, answer(() => new Response('', { status: 404 })), 5_000, login);
    expect(result.outcome).toBe('changed');
    expect(result.detail).toContain('HTTP 404');
  });

  it('calls an accepted made-up login changed', async () => {
    const result = await smokeTestUtility(bwp, answer(() => new Response('{}', { status: 200 })), 5_000, login);
    expect(result.outcome).toBe('changed');
    expect(result.detail).toContain('accepted a made-up login');
  });

  it('calls a crash in the sign-in code changed', async () => {
    const result = await smokeTestUtility(fake(async () => {
      throw new TypeError('Cannot read properties of undefined');
    }), undefined, 5_000, login);
    expect(result.outcome).toBe('changed');
    expect(result.detail).toContain('TypeError');
  });

  it('calls an address that cannot be reached unreachable', async () => {
    const fetchImpl: FetchLike = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    };
    const result = await smokeTestUtility(bwp, fetchImpl, 5_000, login);
    expect(result.outcome).toBe('unreachable');
    expect(result.detail).toContain('ENOTFOUND');
  });

  it('calls a bot check blocked, even where the plugin would read the reply as a refused login', async () => {
    const page = '<html><head><title>Just a moment...</title></head><body><div id="challenge-platform"></div></body></html>';
    const fetchImpl = answer(() => new Response(page, { status: 403, headers: { 'content-type': 'text/html' } }));
    const result = await smokeTestUtility(bwp, fetchImpl, 5_000, login);
    expect(result.outcome).toBe('blocked');
  });

  it('calls a refusal page that mentions a CAPTCHA blocked', async () => {
    const fetchImpl = answer(() => new Response('<html><body>Please complete the captcha</body></html>', { status: 403, headers: { 'content-type': 'text/html' } }));
    const result = await smokeTestUtility(bwp, fetchImpl, 5_000, login);
    expect(result.outcome).toBe('blocked');
    expect(result.detail).toContain('rejected this username or password');
  });

  it('ignores a CAPTCHA widget on a page that answered normally', async () => {
    const result = await smokeTestUtility(fake(async ({ http }) => {
      await http.text('https://login.example.com/');
      throw new AuthError('Fake rejected this username or password');
    }), answer(() => new Response('<script src="https://www.google.com/recaptcha/api.js"></script><div class="g-recaptcha"></div>', { headers: { 'content-type': 'text/html' } })), 5_000, login);
    expect(result.outcome).toBe('healthy');
  });

  it('keeps the plugin\'s own error when a bot check came first', async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => (calls++ === 0
      ? new Response('<title>Just a moment...</title>', { status: 403, headers: { 'content-type': 'text/html' } })
      : new Response('', { status: 404 }));
    const result = await smokeTestUtility(fake(async ({ http }) => {
      await http.request('https://login.example.com/', { allowErrors: true });
      await http.text('https://login.example.com/next');
      throw new Error('not reached');
    }), fetchImpl, 5_000, login);
    expect(result.outcome).toBe('blocked');
    expect(result.detail).toContain('HTTP 404');
  });

  it('calls a rate limit blocked', async () => {
    const result = await smokeTestUtility(bwp, answer(() => new Response('', { status: 429 })), 5_000, login);
    expect(result.outcome).toBe('blocked');
  });

  it('gives up on a sign-in that never ends', async () => {
    const result = await smokeTestUtility(fake(() => new Promise(() => undefined)), undefined, 50, login);
    expect(result.outcome).toBe('unreachable');
    expect(result.detail).toContain('longer than');
  });

  it('keeps the made-up login out of the report', async () => {
    const result = await smokeTestUtility(fake(async ({ username, password }) => {
      throw new AuthError(`No account for ${username} with ${password}`);
    }), undefined, 5_000, login);
    expect(result.detail).not.toContain(login.username);
    expect(result.detail).not.toContain(login.password);
  });

  it('reads a ServiceError about a changed page as changed', async () => {
    const result = await smokeTestUtility(fake(async () => {
      throw new ServiceError('The Fake login page has changed (password box not found)');
    }), undefined, 5_000, login);
    expect(result.outcome).toBe('changed');
  });
});

describe('madeUpLogin', () => {
  it('uses an example.com address and a fresh password each time', () => {
    const first = madeUpLogin();
    const second = madeUpLogin();
    expect(first.username).toMatch(/@example\.com$/);
    expect(first.password).not.toBe(second.password);
  });
});
