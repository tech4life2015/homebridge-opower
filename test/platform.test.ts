import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { API, Logging, PlatformConfig } from 'homebridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OpowerPlatform } from '../src/platform.js';
import { DATA_DIRECTORY } from '../src/settings.js';
import { loadSignIn, sameRefusedLogin, saveLoginData, saveSignIn, type LoginParts } from '../src/store.js';

let storage: string;
let directory: string;
beforeEach(async () => {
  storage = await mkdtemp(join(tmpdir(), 'opower-platform-'));
  directory = join(storage, DATA_DIRECTORY);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(storage, { recursive: true, force: true });
});

const raw = { platform: 'Opower', utility: 'evergy', username: 'user', password: 'pass' } as PlatformConfig;
const parts = (extra: Partial<LoginParts> = {}): LoginParts => ({ utility: 'evergy', username: 'user', password: 'pass', loginData: {}, ...extra });

function start(config: PlatformConfig) {
  const handlers: Record<string, () => void> = {};
  const api = {
    user: { storagePath: () => storage },
    on: (event: string, handler: () => void) => {
      handlers[event] = handler;
    },
    unregisterPlatformAccessories: vi.fn(),
    hap: { uuid: { generate: (value: string) => value } },
  } as unknown as API;
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  new OpowerPlatform(log as unknown as Logging, config, api);
  handlers.didFinishLaunching!();
  return { log, stop: () => handlers.shutdown!() };
}

describe('refused logins', () => {
  it('keeps only a salted fingerprint of the login, never the password', async () => {
    await saveSignIn(directory, 'Evergy rejected this username or password', true, parts({ password: 'hunter2-secret' }));
    const saved = await readFile(join(directory, 'sign-in.json'), 'utf8');
    expect(saved).not.toContain('hunter2-secret');
    const result = (await loadSignIn(directory))!;
    expect(sameRefusedLogin(result, parts({ password: 'hunter2-secret' }))).toBe(true);
    expect(sameRefusedLogin(result, parts({ password: 'corrected' }))).toBe(false);
    expect(sameRefusedLogin(result, parts({ password: 'hunter2-secret', loginData: { token: 'after a code' } }))).toBe(false);
  });

  it('does not try the same refused login again on restart', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('no network in tests');
    });
    vi.stubGlobal('fetch', fetch);
    await saveSignIn(directory, 'Evergy rejected this username or password', true, parts());
    const { log, stop } = start(raw);
    await vi.waitFor(() => expect(log.error).toHaveBeenCalledWith(expect.stringContaining('updates stay paused')));
    await new Promise((resolve) => setTimeout(resolve, 50));
    stop();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('signs in again at once when the login was corrected or a code was entered', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('no network in tests');
    });
    vi.stubGlobal('fetch', fetch);
    await saveSignIn(directory, 'Evergy rejected this username or password', true, parts({ password: 'old' }));
    const first = start(raw);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    first.stop();

    fetch.mockClear();
    await saveSignIn(directory, 'Evergy wants a sign-in code', true, parts());
    await saveLoginData(directory, 'evergy', 'user', { device: 'remembered' });
    const second = start(raw);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    second.stop();
  });
});
