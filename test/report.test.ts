import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { checkLogin } from '../src/check.js';
import { AuthError, ServiceError } from '../src/opower/errors.js';
import { HttpSession } from '../src/opower/http.js';
import { buildReport, MAX_URL_LENGTH, redact, reportLink, reportText, SignInTrace, sourceLabel, type SignInReport } from '../src/report.js';
import { hideOffer, loadHiddenOffers, loadSignIn, saveSignIn } from '../src/store.js';
import { LocalTime } from '../src/time.js';
import { findUtility } from '../src/utilities/index.js';
import { fakeEvergy } from './fakeUtility.js';

const evergy = findUtility('evergy')!;
const smarthub = findUtility('pec') ?? findUtility('smarthub-other') ?? evergy;
const secrets = ['person@example.com', 'hunter2-Secret!', 'JBSWY3DPEHPK3PXP'];

describe('redact', () => {
  it('removes the login by value, also when it was sent URL-encoded', () => {
    const text = redact('POST /login user=person@example.com&pass=hunter2-Secret%21 for person@example.com', secrets);
    expect(text).not.toContain('person@example.com');
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('Secret');
  });

  it('removes emails, phone numbers and street addresses it was never told about', () => {
    const text = redact('Contact jane.doe+bills@mail.co.uk or (816) 555-1234 about 1200 Main Street.');
    expect(text).not.toMatch(/jane|555-1234|Main Street/);
    expect(text).toContain('[email removed]');
    expect(text).toContain('[phone removed]');
    expect(text).toContain('[address removed]');
  });

  it('removes tokens, cookies, codes and query strings', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const text = redact([
      `Authorization: Bearer ${jwt}`,
      'Set-Cookie: SESSIONID=abc123def456; Path=/',
      'GET https://example.com/oauth/callback?code=998877&state=xyz -> 302',
      '{"accountNumber":"4400112233","access_token":"zzTopSecretToken"}',
      'otp=123456',
      'opaque a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8',
    ].join('\n'));
    expect(text).not.toMatch(/eyJ|abc123def456|998877|xyz|4400112233|zzTopSecretToken|123456|a1b2c3d4e5f6/);
    expect(text).toContain('https://example.com/oauth/callback -> 302');
  });

  it('removes account numbers, ids and the last digits of an account', () => {
    const text = redact('Account ending 1234 (id 3f2504e0-4f89-11d3-9a0c-0305e82c3301) premise 77665544');
    expect(text).not.toMatch(/1234|3f2504e0|77665544/);
  });

  it('keeps what a reader needs: sites, paths, statuses and versions', () => {
    const line = 'POST pec.smarthub.coop/services/oauth/auth/v2 -> 401 on Node 24.11.1';
    expect(redact(line)).toBe(line);
  });
});

describe('SignInTrace', () => {
  it('records each request without its query string, ids or numbers', async () => {
    const trace = new SignInTrace();
    const http = new HttpSession(async () => new Response('{}', { status: 200 }));
    http.onExchange = trace.request;
    await http.request('https://kcpl.opower.com/ei/edge/apis/cws-real-time-ami-v1/cws/kcpl/accounts/3f2504e0-4f89-11d3-9a0c-0305e82c3301/reads?token=secret');
    expect(trace.exchanges).toEqual([{ method: 'GET', host: 'kcpl.opower.com', path: '/ei/edge/apis/cws-real-time-ami-v1/cws/kcpl/accounts/<id>/reads', status: 200, error: undefined }]);
  });

  it('marks where a failure happened and leaves later steps unreached', () => {
    const trace = new SignInTrace();
    trace.stage('signin');
    trace.pass();
    trace.stage('meters');
    trace.fail('broke');
    expect(trace.steps()).toEqual([
      { step: 'signin', ok: true, detail: undefined },
      { step: 'meters', ok: false, detail: 'broke' },
      { step: 'usage', ok: null },
      { step: 'check', ok: null },
    ]);
  });
});

const NOW = Date.parse('2026-07-15T15:00:00Z') / 1000;
const PUBLISHED = new LocalTime('America/Chicago').parse('2026-07-14T00:00:00');

describe('a report from a real sign-in', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'opower-report-'));
  });
  afterEach(() => rm(directory, { recursive: true, force: true }));

  it('says it works when every step passes, with nothing of the login in it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW * 1000);
    const fake = fakeEvergy({ publishedUntil: PUBLISHED });
    const trace = new SignInTrace();
    await checkLogin({ utility: 'evergy', username: 'user', password: 'pass' }, undefined, fake.fetch, undefined, trace);
    vi.useRealTimers();
    const report = buildReport({ utility: evergy, trace, found: 'connect', secrets: ['user', 'pass'], homebridge: '2.6.0', now: NOW });
    expect(report.steps.map((step) => step.ok)).toEqual([true, true, true, true]);
    expect(report.outcome).toBe('works');
    expect(report.sites).toContain('www.evergy.com');
    expect(report.log.length).toBeGreaterThan(0);
    const saved = JSON.stringify(report);
    expect(saved).not.toMatch(/"pass"|davinci"|sdk"|access_token/);
  });

  it('says where it stopped when the password is turned down', async () => {
    const fake = fakeEvergy({ publishedUntil: PUBLISHED });
    const trace = new SignInTrace();
    let error: Error | undefined;
    try {
      await checkLogin({ utility: 'evergy', username: 'user', password: 'wrong' }, undefined, fake.fetch, undefined, trace);
    } catch (caught) {
      error = caught as Error;
    }
    const report = buildReport({ utility: evergy, trace, found: 'connect', error, secrets: ['user', 'wrong'] });
    expect(report.outcome).toBe('failed');
    expect(report.refused).toBe(true);
    expect(report.steps[0]).toMatchObject({ step: 'signin', ok: false });
    expect(report.steps.slice(1).every((step) => step.ok === null)).toBe(true);
    const text = reportText(report);
    expect(text).toContain('Result: Couldn\'t connect');
    expect(text).toContain('Log (last');
    expect(text).not.toContain('wrong');
  });
});

const sample = (changes: Partial<SignInReport> = {}): SignInReport => ({
  outcome: 'failed', utility: 'evergy', utilityName: 'Evergy', source: 'Opower', found: 'connect', time: NOW,
  steps: [{ step: 'signin', ok: false, detail: 'Evergy rejected this username or password' }, { step: 'meters', ok: null }, { step: 'usage', ok: null }, { step: 'check', ok: null }],
  refused: true, error: 'Evergy rejected this username or password', sites: ['www.evergy.com'],
  log: ['GET www.evergy.com/log-in -> 200', 'POST auth.pingone.com/widget/co/davinci/connections/x -> 200'],
  versions: { plugin: '0.4.0-beta.2', homebridge: '2.6.0', node: '24.11.1', os: 'linux arm64' },
  ...changes,
});

describe('reportText', () => {
  it('calls a failure during a regular update after good ones "stopped working"', () => {
    const text = reportText(sample({ found: 'update', lastGood: NOW - 86400 }));
    expect(text).toContain('Result: Stopped working');
    expect(text).toContain('Last good update:');
  });

  it('leaves the log out of a works report', () => {
    const text = reportText(sample({
      outcome: 'works', refused: false, error: undefined,
      steps: [{ step: 'signin', ok: true }, { step: 'meters', ok: true, detail: '1 electric' }, { step: 'usage', ok: true, detail: '24 readings' }, { step: 'check', ok: true, detail: 'newest reading is 26 hours old' }],
    }));
    expect(text).toContain('Result: Works');
    expect(text).toContain('Found meters .......... OK (1 electric)');
    expect(text).not.toContain('Log (');
  });
});

describe('reportLink', () => {
  it('fills in the problem template, with the right answer to what went wrong', () => {
    const { url, title, tooLong } = reportLink(sample());
    const params = new URL(url).searchParams;
    expect(url.startsWith('https://github.com/tech4life2015/homebridge-opower/issues/new?')).toBe(true);
    expect(params.get('template')).toBe('utility-problem.yml');
    expect(params.get('where')).toBe('The sign-in is rejected');
    expect(params.get('utility')).toBe('Evergy');
    expect(params.get('versions')).toBe('Plugin 0.4.0-beta.2, Homebridge 2.6.0, Node 24.11.1');
    expect(title).toBe('Not working: Evergy (Opower)');
    expect(tooLong).toBe(false);
  });

  it('fills in the works template for a utility that works', () => {
    const params = new URL(reportLink(sample({ outcome: 'works' })).url).searchParams;
    expect(params.get('template')).toBe('utility-works.yml');
    expect(params.get('how')).toBe('In Homebridge');
    expect(params.get('title')).toBe('Works: Evergy (Opower)');
  });

  it('removes the login from the person\'s note too', () => {
    const params = new URL(reportLink(sample(), 'My login person@example.com works on the website', secrets).url).searchParams;
    expect(params.get('log')).toContain('Note: My login [removed] works on the website');
  });

  it('shortens the log to fit GitHub\'s address limit, and says so when even that is too long', () => {
    const long = sample({ log: Array.from({ length: 40 }, (_, index) => `GET www.evergy.com/${'segment/'.repeat(20)}${index} -> 500`) });
    const link = reportLink(long);
    expect(link.url.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
    expect(link.tooLong).toBe(false);
    expect(link.text).toContain(long.log[0]);
    const huge = reportLink(long, 'x '.repeat(400) + 'y'.repeat(3000));
    expect(huge.url.length).toBeLessThanOrEqual(MAX_URL_LENGTH + 2000);
  });
});

describe('buildReport', () => {
  it('names each kind of failure', () => {
    const trace = new SignInTrace();
    trace.stage('signin');
    const report = buildReport({ utility: evergy, trace, found: 'update', error: new ServiceError('Could not reach www.evergy.com: ECONNRESET'), secrets: [], lastGood: NOW - 3600 });
    expect(report.refused).toBe(false);
    expect(report.lastGood).toBe(NOW - 3600);
    expect(new URL(reportLink(report).url).searchParams.get('where')).toBe('The sign-in fails with another error');

    const usage = new SignInTrace();
    usage.stage('signin');
    usage.pass();
    usage.stage('meters');
    usage.pass('1 electric');
    usage.stage('usage');
    const failed = buildReport({ utility: evergy, trace: usage, found: 'connect', error: new ServiceError('kcpl.opower.com/x answered HTTP 500', 500), secrets: [] });
    expect(failed.steps[2]).toMatchObject({ step: 'usage', ok: false });
    expect(new URL(reportLink(failed).url).searchParams.get('where')).toBe('Usage is missing or doesn\'t match my utility\'s usage page');

    const none = new SignInTrace();
    none.stage('signin');
    none.pass();
    none.stage('meters');
    none.fail('no electric account on this login');
    none.checkUsage([]);
    const empty = buildReport({ utility: evergy, trace: none, found: 'connect', secrets: [] });
    expect(empty.outcome).toBe('failed');
    expect(new URL(reportLink(empty).url).searchParams.get('where')).toBe('It signs in but finds no electric account');
  });

  it('marks a refused login and removes the username from the error', () => {
    const trace = new SignInTrace();
    trace.stage('signin');
    const report = buildReport({ utility: evergy, trace, found: 'connect', error: new AuthError('Evergy rejected person@example.com'), secrets });
    expect(report.refused).toBe(true);
    expect(report.error).toBe('Evergy rejected [removed]');
  });

  it('names the service a utility uses', () => {
    expect(sourceLabel(evergy)).toBe('Opower');
    expect(sourceLabel(smarthub)).toBeTruthy();
  });
});

describe('saved reports', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'opower-report-'));
  });
  afterEach(() => rm(directory, { recursive: true, force: true }));

  it('keeps the report with the sign-in result', async () => {
    await saveSignIn(directory, 'Evergy rejected this username or password', true, undefined, sample());
    expect((await loadSignIn(directory))?.report).toMatchObject({ utility: 'evergy', outcome: 'failed' });
  });

  it('remembers which works offers were sent or turned down', async () => {
    expect(await loadHiddenOffers(directory)).toEqual([]);
    await hideOffer(directory, 'pec');
    await hideOffer(directory, 'pec');
    await hideOffer(directory, 'cobb');
    expect(await loadHiddenOffers(directory)).toEqual(['pec', 'cobb']);
  });
});
