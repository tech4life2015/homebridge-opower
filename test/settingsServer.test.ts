import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { loadHiddenOffers, loadSignIn } from '../src/store.js';
import { LocalTime } from '../src/time.js';
import { fakeEvergy } from './fakeUtility.js';

type Handler = (body?: unknown) => Promise<unknown> | unknown;
const state = vi.hoisted(() => ({ storage: '', handlers: new Map<string, (body?: unknown) => unknown>() }));

// The settings page server talks to Homebridge's UI through this package; stand in for it.
vi.mock('@homebridge/plugin-ui-utils', () => ({
  HomebridgePluginUiServer: class {
    get homebridgeStoragePath() {
      return state.storage;
    }
    get homebridgeConfigPath() {
      return join(state.storage, 'config.json');
    }
    onRequest(path: string, handler: (body?: unknown) => unknown) {
      state.handlers.set(path, handler);
    }
    ready() {}
  },
}));

const NOW = Date.parse('2026-07-15T15:00:00Z');
const PUBLISHED = new LocalTime('America/Chicago').parse('2026-07-14T00:00:00');
const call = (path: string, body?: unknown) => (state.handlers.get(path) as Handler)(body) as Promise<Record<string, unknown> | null>;
const directory = () => join(state.storage, 'homebridge-opower');

beforeAll(async () => {
  state.storage = await mkdtemp(join(tmpdir(), 'opower-ui-'));
  await writeFile(join(state.storage, 'config.json'), JSON.stringify({
    bridge: {}, platforms: [{ platform: 'Opower', utility: 'evergy', username: 'user', password: 'pass' }],
  }));
  // @ts-expect-error The server is plain JavaScript that runs from the built plugin.
  await import('../homebridge-ui/server.js');
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await rm(state.storage, { recursive: true, force: true });
});

describe('settings page reports', () => {
  it('asks for missing settings without making a report', async () => {
    const result = await call('/connect', { utility: 'evergy', username: 'user' });
    expect(result).toMatchObject({ ok: false, report: null });
    expect(await loadSignIn(directory())).toBeUndefined();
  });

  it('offers a problem report after a refused sign-in, with nothing of the login in it', async () => {
    vi.stubGlobal('fetch', fakeEvergy({ publishedUntil: PUBLISHED }).fetch);
    const result = await call('/connect', { utility: 'evergy', username: 'user', password: 'wrong' });
    expect(result).toMatchObject({ ok: false });
    const report = result!.report as Record<string, unknown>;
    expect(report).toMatchObject({ outcome: 'failed', refused: true, failedStep: 'signin', offer: true });
    const saved = await loadSignIn(directory());
    expect(saved).toMatchObject({ refused: true });
    expect(saved?.login).toBeDefined();
    expect(JSON.stringify(saved?.report)).not.toContain('wrong');

    const link = await call('/report/link', { note: 'Same login works for user on the website' });
    const params = new URL(String(link!.url)).searchParams;
    expect(params.get('template')).toBe('utility-problem.yml');
    // The saved login is removed from the note too.
    expect(params.get('log')).toContain('Note: Same login works for [removed] on the website');
  });

  it('does not offer a works report for a utility already confirmed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.stubGlobal('fetch', fakeEvergy({ publishedUntil: PUBLISHED }).fetch);
    const result = await call('/connect', { utility: 'evergy', username: 'user', password: 'pass' });
    vi.useRealTimers();
    expect(result).toMatchObject({ ok: true });
    expect(result!.report).toMatchObject({ outcome: 'works', offer: false });
    expect(await call('/sign-in')).toMatchObject({ error: null, refused: false, report: { outcome: 'works', offer: false } });
  });

  it('offers a works report once for a utility nobody has confirmed', async () => {
    const { saveSignIn } = await import('../src/store.js');
    await saveSignIn(directory(), null, false, undefined, {
      outcome: 'works', utility: 'pge', utilityName: 'Pacific Gas and Electric', source: 'Opower', found: 'update', time: NOW / 1000,
      steps: [{ step: 'signin', ok: true }, { step: 'meters', ok: true }, { step: 'usage', ok: true }, { step: 'check', ok: true }],
      refused: false, sites: [], log: [], versions: { plugin: 'x', homebridge: 'x', node: 'x', os: 'x' },
    });
    expect(await call('/sign-in')).toMatchObject({ report: { outcome: 'works', offer: true } });
    await call('/report/hide');
    expect(await loadHiddenOffers(directory())).toEqual(['pge']);
    expect(await call('/sign-in')).toMatchObject({ report: { outcome: 'works', offer: false } });
  });
});
